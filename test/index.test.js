import assert from 'node:assert/strict';
import test from 'node:test';

import {
    GeminiLiveLipSyncBridge,
    base64ToUint8Array,
    computeRmsAmplitude,
    computeZeroCrossingRate,
    createGeminiLiveAssistant,
    createLivLivDriver,
    createPcm16Player,
    mapAmplitudeToVisemes,
    pcm16ToFloat32,
} from '../src/index.js';

function makePcm16(samples) {
    const buf = new ArrayBuffer(samples.length * 2);
    const view = new DataView(buf);
    for (let i = 0; i < samples.length; i += 1) {
        view.setInt16(i * 2, samples[i], true);
    }
    return new Uint8Array(buf);
}

test('base64ToUint8Array decodes standard, URL-safe, unpadded, and empty strings', () => {
    const raw = makePcm16([0, 16384, -16384, 32767]);
    const b64 = Buffer.from(raw).toString('base64');
    assert.deepEqual(base64ToUint8Array(b64), raw);

    // URL-safe without padding and with whitespace
    const urlSafe = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    assert.deepEqual(base64ToUint8Array(` ${urlSafe}\n`), raw);

    assert.equal(base64ToUint8Array('').byteLength, 0);
    assert.throws(() => base64ToUint8Array(123), TypeError);
});

test('pcm16ToFloat32 handles ArrayBuffer, Uint8Array, and sub-array slices with non-zero byteOffset', () => {
    const full = makePcm16([1000, 16384, -16384, -32768, 2000]);
    const slice = full.subarray(2, 8); // [16384, -16384, -32768]
    const floats = pcm16ToFloat32(slice);
    assert.equal(floats.length, 3);
    assert.ok(Math.abs(floats[0] - 0.5) < 1e-4);
    assert.ok(Math.abs(floats[1] - -0.5) < 1e-4);
    assert.ok(Math.abs(floats[2] - -1.0) < 1e-4);

    // Odd trailing byte is safely ignored
    const odd = new Uint8Array([0x00, 0x40, 0xff]);
    assert.equal(pcm16ToFloat32(odd).length, 1);

    assert.throws(() => pcm16ToFloat32('not-binary'), TypeError);
});

test('computeRmsAmplitude and computeZeroCrossingRate handle edge cases', () => {
    assert.equal(computeRmsAmplitude([]), 0);
    assert.equal(computeRmsAmplitude(null), 0);
    assert.equal(computeRmsAmplitude(new Float32Array([0.25, -0.25]), 2), 0.5);
    assert.equal(computeRmsAmplitude(new Float32Array([1, -1]), 4), 1);

    assert.equal(computeZeroCrossingRate([]), 0);
    assert.equal(computeZeroCrossingRate([0.5]), 0);
    assert.equal(computeZeroCrossingRate([0.5, 0.5, 0.5]), 0);
    assert.equal(computeZeroCrossingRate([0.5, -0.5, 0.5, -0.5]), 1);
});

test('mapAmplitudeToVisemes closes mouth on silence and distinguishes vowels vs fricatives', () => {
    const silent = mapAmplitudeToVisemes(0.01);
    assert.equal(silent.viseme_sil, 1);
    assert.equal(silent.mouthOpen, 0);
    assert.equal(silent.jawOpen, 0);

    const vowel = mapAmplitudeToVisemes(0.8, 0.05);
    const fricative = mapAmplitudeToVisemes(0.8, 0.6);
    assert.equal(vowel.viseme_sil, 0);
    assert.ok(vowel.viseme_aa > fricative.viseme_aa);
    assert.ok(vowel.jawOpen > fricative.jawOpen);
    assert.ok(fricative.viseme_E > vowel.viseme_E);
});

test('GeminiLiveLipSyncBridge buffers chunks during async streamStart and forwards in order', async () => {
    let resolveStart;
    const calls = [];
    const avatar = {
        streamStart(opts) {
            calls.push(['start', opts]);
            return new Promise((res) => {
                resolveStart = res;
            });
        },
        streamAudio({ audio }) {
            calls.push(['audio', Array.from(audio)]);
        },
        streamNotifyEnd() {
            calls.push(['end']);
        },
    };

    const frames = [];
    const bridge = new GeminiLiveLipSyncBridge({
        sampleRate: 24000,
        lipsyncLang: 'en',
        smoothing: 0,
        gain: 2,
        avatar,
        onVisemeFrame: (weights, amp) => frames.push({ weights, amp }),
    });

    const chunk1 = makePcm16([8192, 8192]);
    const chunk2 = makePcm16([16384, -16384]);

    const p1 = bridge.pushPcm16(chunk1);
    const p2 = bridge.pushPcm16(chunk2);
    assert.equal(bridge.streamStarted, true);
    assert.equal(bridge.streamReady, false);
    assert.equal(calls.length, 1); // only streamStart so far

    resolveStart();
    await Promise.all([p1, p2]);

    assert.equal(bridge.streamReady, true);
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[1], ['audio', Array.from(chunk1)]);
    assert.deepEqual(calls[2], ['audio', Array.from(chunk2)]);
    assert.equal(frames.length, 2);
    assert.ok(frames[1].amp > frames[0].amp);

    bridge.endTurn();
    assert.equal(bridge.streamStarted, false);
    assert.deepEqual(calls[3], ['end']);
    assert.equal(frames.at(-1).weights.viseme_sil, 1);
});

test('GeminiLiveLipSyncBridge drops buffered chunks if interrupted during async streamStart', async () => {
    let resolveStart;
    const audioCalls = [];
    let interruptCalls = 0;
    const avatar = {
        streamStart() {
            return new Promise((res) => {
                resolveStart = res;
            });
        },
        streamAudio({ audio }) {
            audioCalls.push(audio);
        },
        streamInterrupt() {
            interruptCalls += 1;
        },
    };

    const bridge = new GeminiLiveLipSyncBridge({ avatar });
    const p = bridge.pushPcm16(makePcm16([12000, -12000]));
    bridge.interrupt();
    resolveStart();
    await p;

    assert.equal(interruptCalls, 1);
    assert.equal(audioCalls.length, 0);
    assert.equal(bridge.streamStarted, false);
    assert.equal(bridge.streamReady, false);
});

test('GeminiLiveLipSyncBridge drains short utterance when endTurn arrives during streamStart', async () => {
    let resolveStart;
    const events = [];
    const avatar = {
        streamStart() {
            events.push('start');
            return new Promise((res) => {
                resolveStart = res;
            });
        },
        streamAudio() {
            events.push('audio');
        },
        streamNotifyEnd() {
            events.push('end');
        },
    };

    const bridge = new GeminiLiveLipSyncBridge({ avatar });
    const p = bridge.pushPcm16(makePcm16([10000, 10000]));
    // Turn completes before streamStart finishes resolving
    bridge.endTurn();
    assert.deepEqual(events, ['start']);

    resolveStart();
    await p;

    assert.deepEqual(events, ['start', 'audio', 'end']);
    assert.equal(bridge.streamStarted, false);
    assert.equal(bridge.streamReady, false);
});

test('GeminiLiveLipSyncBridge recovers cleanly if avatar.streamStart rejects', async () => {
    let attempt = 0;
    const audioCalls = [];
    const avatar = {
        async streamStart() {
            attempt += 1;
            if (attempt === 1) {
                throw new Error('AudioContext suspended');
            }
        },
        streamAudio({ audio }) {
            audioCalls.push(audio);
        },
    };

    const bridge = new GeminiLiveLipSyncBridge({ avatar });
    await assert.rejects(
        () => bridge.pushPcm16(makePcm16([8000, -8000])),
        /AudioContext suspended/
    );
    assert.equal(bridge.streamStarted, false);
    assert.equal(bridge.streamReady, false);

    // Subsequent chunk succeeds cleanly
    await bridge.pushPcm16(makePcm16([8000, -8000]));
    assert.equal(bridge.streamReady, true);
    assert.equal(audioCalls.length, 1);
});

test('GeminiLiveLipSyncBridge.pushBase64Pcm16 decodes Gemini Live inlineData directly', async () => {
    const frames = [];
    const bridge = new GeminiLiveLipSyncBridge({
        smoothing: 0,
        gain: 4,
        onVisemeFrame: (weights, amp) => frames.push({ weights, amp }),
    });

    const pcm = makePcm16([12000, 12000, 12000, 12000]);
    const b64 = Buffer.from(pcm).toString('base64');

    await bridge.pushBase64Pcm16('');
    assert.equal(frames.length, 0);

    await bridge.pushBase64Pcm16(b64);
    assert.equal(frames.length, 1);
    assert.equal(frames[0].weights.viseme_sil, 0);
    assert.ok(frames[0].weights.mouthOpen > 0.5);
});

test('createLivLivDriver smoothly interpolates mouthOpen and maps round/wide vowels', () => {
    const livliv = createLivLivDriver({ order: 12, responseSpeed: 20, vowelGain: 2 });
    assert.equal(livliv.driver.order, 12);

    // Wide fricative shape (viseme_E > viseme_O) -> positive vowel
    livliv.onVisemeFrame({ mouthOpen: 0.8, viseme_E: 0.6, viseme_O: 0.1 });
    const frame = { dt: 0.05, params: { mouthOpen: 0, vowel: 0 } };
    livliv.driver.update(frame);
    assert.ok(frame.params.mouthOpen > 0.7 && frame.params.mouthOpen <= 0.8);
    assert.ok(frame.params.vowel > 0.5 && frame.params.vowel <= 1);

    // Round vowel shape (viseme_O > viseme_E) -> negative vowel
    livliv.onVisemeFrame({ mouthOpen: 0.5, viseme_E: 0.05, viseme_O: 0.45 });
    const frame2 = { dt: 0.1, params: { mouthOpen: 0, vowel: 0 } };
    livliv.driver.update(frame2);
    assert.ok(frame2.params.vowel < 0);

    // Reset clears both targets and live values
    livliv.reset();
    assert.deepEqual(livliv.getState(), {
        targetMouthOpen: 0,
        targetVowel: 0,
        liveMouthOpen: 0,
        liveVowel: 0,
    });
});

test('createPcm16Player schedules gapless audio, drives lip-sync slices, and cancels on interrupt', async () => {
    const startedAt = [];
    const stoppedSources = [];
    let closed = false;

    class MockAudioContext {
        constructor({ sampleRate }) {
            this.sampleRate = sampleRate;
            this.currentTime = 1.0;
            this.state = 'running';
            this.destination = {};
        }
        createBuffer(_ch, len, rate) {
            const data = new Float32Array(len);
            return {
                duration: len / rate,
                copyToChannel(src) { data.set(src); },
                getChannelData() { return data; },
            };
        }
        createBufferSource() {
            const src = {
                buffer: null,
                onended: null,
                connect() {},
                start(t) { startedAt.push(t); },
                stop() { stoppedSources.push(src); },
            };
            return src;
        }
        async close() { closed = true; }
    }

    const scheduled = [];
    const cleared = [];
    let nextId = 1;
    const visemeCalls = [];
    const bridge = new GeminiLiveLipSyncBridge({
        smoothing: 0,
        onVisemeFrame: (w) => visemeCalls.push(w),
    });

    const player = createPcm16Player({
        bridge,
        sampleRate: 1000,
        sliceDurationMs: 50,
        leadTimeSeconds: 0.02,
        AudioContext: MockAudioContext,
        setTimer: (fn, ms) => {
            const id = nextId++;
            scheduled.push({ id, fn, ms, active: true });
            return id;
        },
        clearTimer: (id) => {
            cleared.push(id);
            const item = scheduled.find((t) => t.id === id);
            if (item) item.active = false;
        },
    });

    // 100 samples at 1000Hz = 100ms audio -> 2 lip-sync slices of 50ms each
    const samples = new Array(100).fill(12000);
    const b64 = Buffer.from(makePcm16(samples)).toString('base64');

    player.pushBase64Pcm16(b64);
    player.pushBase64Pcm16(b64);
    assert.equal(startedAt.length, 2);
    assert.ok(Math.abs(startedAt[0] - 1.02) < 1e-6);
    assert.ok(Math.abs(startedAt[1] - 1.12) < 1e-6); // gapless back-to-back!
    assert.equal(scheduled.length, 4);

    // Execute first scheduled slice timer -> bridge receives audio
    await scheduled[0].fn();
    assert.equal(visemeCalls.length, 1);
    assert.equal(visemeCalls[0].viseme_sil, 0);

    // Interrupt immediately stops active audio sources, clears timers, and closes mouth
    player.interrupt();
    assert.equal(stoppedSources.length, 2);
    assert.equal(cleared.length, 4);
    assert.equal(visemeCalls.at(-1).viseme_sil, 1);

    // End turn schedules bridge.endTurn + optional callback
    let completed = false;
    player.endTurn(() => { completed = true; });
    const endTimer = scheduled.at(-1);
    endTimer.fn();
    assert.equal(completed, true);

    await player.dispose();
    assert.equal(closed, true);
});

test('createGeminiLiveAssistant handles handshake, sendText, audio streaming, barge-in, and disconnect', async () => {
    const sent = [];
    let activeSocket = null;

    class MockWebSocket {
        constructor(url) {
            this.url = url;
            this.listeners = {};
            this.closed = false;
            activeSocket = this;
        }
        addEventListener(type, fn) {
            (this.listeners[type] ||= []).push(fn);
        }
        emit(type, ev = {}) {
            for (const fn of this.listeners[type] || []) fn(ev);
        }
        send(payload) {
            sent.push(JSON.parse(payload));
        }
        close() {
            if (!this.closed) {
                this.closed = true;
                this.emit('close', { code: 1000, reason: '' });
            }
        }
    }

    const states = [];
    const visemes = [];
    const timers = [];
    let tid = 1;

    const assistant = createGeminiLiveAssistant({
        apiKey: 'test-key-123',
        systemInstruction: 'You are a concise tutor.',
        voiceName: 'Aoede',
        smoothing: 0,
        WebSocket: MockWebSocket,
        AudioContext: null,
        onStateChange: (s) => states.push(s),
        onVisemeFrame: (w) => visemes.push(w),
        setTimer: (fn) => {
            const id = tid++;
            timers.push({ id, fn, active: true });
            return id;
        },
        clearTimer: (id) => {
            const t = timers.find((x) => x.id === id);
            if (t) t.active = false;
        },
    });

    const connectPromise = assistant.connect();
    assert.ok(activeSocket.url.includes('key=test-key-123'));

    // Open triggers setup payload with systemInstruction + voiceName
    activeSocket.emit('open');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].setup.systemInstruction.parts[0].text, 'You are a concise tutor.');
    assert.equal(sent[0].setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, 'Aoede');

    // setupComplete resolves connect()
    activeSocket.emit('message', { data: JSON.stringify({ setupComplete: {} }) });
    await connectPromise;
    assert.equal(assistant.isConnected(), true);

    // sendText sends clientContent turn
    assistant.sendText('Hello!');
    assert.equal(sent[1].clientContent.turns[0].parts[0].text, 'Hello!');
    assert.equal(sent[1].clientContent.turnComplete, true);

    // Server streams PCM16 audio + turnComplete
    const b64 = Buffer.from(makePcm16([14000, -14000, 14000, -14000])).toString('base64');
    activeSocket.emit('message', {
        data: JSON.stringify({
            serverContent: {
                modelTurn: {
                    parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: b64 } }],
                },
                turnComplete: true,
            },
        }),
    });

    // Run scheduled audio slice + endTurn timers
    for (const t of timers.filter((x) => x.active)) {
        await t.fn();
    }
    assert.ok(visemes.some((v) => v.viseme_sil === 0 && v.mouthOpen > 0.5));
    assert.equal(visemes.at(-1).viseme_sil, 1);

    // Server barge-in interrupt
    activeSocket.emit('message', { data: JSON.stringify({ serverContent: { interrupted: true } }) });
    assert.ok(states.includes('interrupted'));

    await assistant.disconnect();
    assert.equal(assistant.isConnected(), false);
});

test('createGeminiLiveAssistant rejects cleanly when closed before setupComplete', async () => {
    let sock = null;
    class FailingSocket {
        constructor() {
            this.listeners = {};
            sock = this;
        }
        addEventListener(type, fn) {
            (this.listeners[type] ||= []).push(fn);
        }
        send() {}
        close() {}
    }

    const assistant = createGeminiLiveAssistant({
        apiKey: 'expired-key',
        WebSocket: FailingSocket,
        AudioContext: null,
    });

    const p = assistant.connect();
    for (const fn of sock.listeners.close || []) {
        fn({ code: 1008, reason: 'Quota exceeded' });
    }
    await assert.rejects(p, /Quota exceeded/);
});
