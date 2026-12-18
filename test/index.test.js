import assert from 'node:assert/strict';
import test from 'node:test';

import {
    GeminiLiveLipSyncBridge,
    base64ToUint8Array,
    computeRmsAmplitude,
    computeZeroCrossingRate,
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
