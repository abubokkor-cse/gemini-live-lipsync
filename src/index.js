/**
 * Reusable zero-dependency Gemini Live PCM16 -> 3D Avatar Lip-Sync Bridge.
 *
 * Converts little-endian 16-bit PCM chunks (24 kHz from Gemini Live API) into
 * normalized Float32 audio, smoothed RMS amplitude, and ARKit/Oculus viseme
 * blendshape weights, while coordinating TalkingHead / custom avatar streaming
 * lifecycle (start, chunk buffering, barge-in interruption, and turn end).
 */

/**
 * Decode a standard or URL-safe base64 PCM16 string into raw bytes.
 * Works in both browser (atob) and Node.js (Buffer) environments.
 *
 * @param {string} base64
 * @returns {Uint8Array}
 */
export function base64ToUint8Array(base64) {
    if (typeof base64 !== 'string') {
        throw new TypeError('base64ToUint8Array expects a string');
    }
    const normalized = base64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (normalized.length === 0) {
        return new Uint8Array(0);
    }
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');

    if (typeof globalThis.Buffer === 'function') {
        const buf = globalThis.Buffer.from(padded, 'base64');
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
    }
    if (typeof globalThis.atob === 'function') {
        const binary = globalThis.atob(padded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }
    throw new Error('No base64 decoder available in this runtime');
}

/**
 * Normalize an ArrayBuffer or ArrayBufferView into a standalone Uint8Array.
 *
 * @param {ArrayBuffer | ArrayBufferView} input
 * @returns {Uint8Array}
 */
function toStandaloneUint8Array(input) {
    if (input instanceof Uint8Array) {
        if (input.byteOffset === 0 && input.byteLength === input.buffer.byteLength) {
            return input;
        }
        return input.slice();
    }
    if (ArrayBuffer.isView(input)) {
        return new Uint8Array(input.buffer, input.byteOffset, input.byteLength).slice();
    }
    if (input instanceof ArrayBuffer) {
        return new Uint8Array(input);
    }
    throw new TypeError('PCM16 input must be an ArrayBuffer or ArrayBufferView');
}

/**
 * Decode little-endian signed 16-bit PCM bytes into normalized Float32 samples in [-1, 1].
 *
 * @param {ArrayBuffer | ArrayBufferView} pcmInput
 * @returns {Float32Array}
 */
export function pcm16ToFloat32(pcmInput) {
    const bytes = toStandaloneUint8Array(pcmInput);
    const sampleCount = Math.floor(bytes.byteLength / 2);
    const out = new Float32Array(sampleCount);
    const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
    for (let i = 0; i < sampleCount; i += 1) {
        out[i] = view.getInt16(i * 2, true) / 32768;
    }
    return out;
}

/**
 * Compute scaled RMS amplitude in [0, 1] from normalized Float32 audio samples.
 *
 * @param {Float32Array | number[]} samples
 * @param {number} [gain=4]
 * @returns {number}
 */
export function computeRmsAmplitude(samples, gain = 4) {
    if (!samples || samples.length === 0) {
        return 0;
    }
    const safeGain = Number.isFinite(gain) && gain >= 0 ? gain : 4;
    let sumSquares = 0;
    for (let i = 0; i < samples.length; i += 1) {
        const s = samples[i];
        sumSquares += s * s;
    }
    const rms = Math.sqrt(sumSquares / samples.length);
    return Math.min(1, Math.max(0, rms * safeGain));
}

/**
 * Compute zero-crossing rate in [0, 1] from normalized audio samples.
 * Higher ZCR indicates fricative/sibilant energy; lower ZCR indicates vowels.
 *
 * @param {Float32Array | number[]} samples
 * @returns {number}
 */
export function computeZeroCrossingRate(samples) {
    if (!samples || samples.length <= 1) {
        return 0;
    }
    let zeroCrossings = 0;
    for (let i = 1; i < samples.length; i += 1) {
        if (
            (samples[i - 1] >= 0 && samples[i] < 0) ||
            (samples[i - 1] < 0 && samples[i] >= 0)
        ) {
            zeroCrossings += 1;
        }
    }
    return zeroCrossings / (samples.length - 1);
}

/**
 * Map a normalized speech amplitude [0, 1] and optional zero-crossing rate [0, 1]
 * to ARKit/Oculus morph target weights for real-time 3D avatar lip sync.
 *
 * @param {number} amplitude - Clamped RMS amplitude in [0, 1]
 * @param {number} [zeroCrossingRate=0.15] - High ZCR favors narrower/fricative mouth shapes
 * @returns {{ mouthOpen: number, jawOpen: number, viseme_sil: number, viseme_aa: number, viseme_O: number, viseme_E: number }}
 */
export function mapAmplitudeToVisemes(amplitude, zeroCrossingRate = 0.15) {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(amplitude) ? amplitude : 0));
    const zcr = Math.min(1, Math.max(0, Number.isFinite(zeroCrossingRate) ? zeroCrossingRate : 0.15));

    if (clamped < 0.04) {
        return {
            mouthOpen: 0,
            jawOpen: 0,
            viseme_sil: 1,
            viseme_aa: 0,
            viseme_O: 0,
            viseme_E: 0,
        };
    }

    const vowelWeight = 1 - Math.min(0.7, zcr * 1.4);
    const fricativeWeight = 1 - vowelWeight;

    return {
        mouthOpen: Number((clamped * 0.85).toFixed(4)),
        jawOpen: Number((clamped * 0.65 * vowelWeight).toFixed(4)),
        viseme_sil: 0,
        viseme_aa: Number((clamped * 0.8 * vowelWeight).toFixed(4)),
        viseme_O: Number((clamped * 0.35 * vowelWeight).toFixed(4)),
        viseme_E: Number((clamped * 0.7 * fricativeWeight).toFixed(4)),
    };
}

/**
 * Coordinates Gemini Live API audio events with a TalkingHead-compatible avatar
 * or custom morph-target renderer, handling async stream startup buffering,
 * deferred end-of-turn draining, and immediate barge-in interruption cleanup.
 */
export class GeminiLiveLipSyncBridge {
    /**
     * @param {object} [options]
     * @param {number} [options.sampleRate=24000]
     * @param {string} [options.lipsyncLang='en']
     * @param {number} [options.smoothing=0.3] - Exponential smoothing factor in [0, 1]
     * @param {number} [options.gain=4] - RMS amplitude gain multiplier
     * @param {object | null} [options.avatar=null] - TalkingHead-compatible adapter
     * @param {(weights: ReturnType<typeof mapAmplitudeToVisemes>, amplitude: number) => void | null} [options.onVisemeFrame]
     */
    constructor(options = {}) {
        this.sampleRate = options.sampleRate ?? 24000;
        this.lipsyncLang = options.lipsyncLang ?? 'en';
        const rawSmoothing = options.smoothing ?? 0.3;
        this.smoothing = Math.min(1, Math.max(0, Number.isFinite(rawSmoothing) ? rawSmoothing : 0.3));
        const rawGain = options.gain ?? 4;
        this.gain = Number.isFinite(rawGain) && rawGain >= 0 ? rawGain : 4;
        this.avatar = options.avatar ?? null;
        this.onVisemeFrame = options.onVisemeFrame ?? null;

        this.streamStarted = false;
        this.streamReady = false;
        this.pendingChunks = [];
        this._smoothedAmplitude = 0;
        this._generation = 0;
        this._endTurnPending = false;
    }

    /**
     * Feed a base64-encoded PCM16 audio chunk directly from Gemini Live API
     * (`serverContent.modelTurn.parts[].inlineData.data`).
     *
     * @param {string} base64Chunk
     * @returns {Promise<void>}
     */
    async pushBase64Pcm16(base64Chunk) {
        const bytes = base64ToUint8Array(base64Chunk);
        if (bytes.byteLength === 0) {
            return;
        }
        return this.pushPcm16(bytes);
    }

    /**
     * Feed a raw PCM16 chunk received from Gemini Live API.
     * Buffers chunks arriving while `avatar.streamStart()` is initializing,
     * drops stale chunks if an interruption occurs mid-startup, and drains
     * queued chunks before finalizing if `endTurn()` arrived during startup.
     *
     * @param {ArrayBuffer | ArrayBufferView} pcmChunk
     * @returns {Promise<void>}
     */
    async pushPcm16(pcmChunk) {
        const bytes = toStandaloneUint8Array(pcmChunk);
        if (bytes.byteLength === 0) {
            return;
        }

        if (!this.streamStarted) {
            this.streamStarted = true;
            this.streamReady = false;
            this._endTurnPending = false;
            this.pendingChunks = [bytes];
            const gen = this._generation;

            try {
                if (this.avatar && typeof this.avatar.streamStart === 'function') {
                    await this.avatar.streamStart({
                        sampleRate: this.sampleRate,
                        lipsyncLang: this.lipsyncLang,
                    });
                }
            } catch (err) {
                if (gen === this._generation) {
                    this.streamStarted = false;
                    this.streamReady = false;
                    this._endTurnPending = false;
                    this.pendingChunks = [];
                }
                throw err;
            }

            // If interrupted while awaiting streamStart, discard buffered audio.
            if (gen !== this._generation) {
                this.pendingChunks = [];
                return;
            }

            this.streamReady = true;
            const queued = this.pendingChunks;
            this.pendingChunks = [];
            for (const chunk of queued) {
                if (gen !== this._generation) {
                    return;
                }
                this._emitChunk(chunk);
            }

            if (this._endTurnPending && gen === this._generation) {
                this._endTurnPending = false;
                this._finalizeTurn();
            }
            return;
        }

        if (!this.streamReady) {
            this.pendingChunks.push(bytes);
            return;
        }

        this._emitChunk(bytes);
    }

    _emitChunk(bytes) {
        if (this.avatar && typeof this.avatar.streamAudio === 'function') {
            this.avatar.streamAudio({ audio: bytes });
        }

        if (this.onVisemeFrame) {
            const samples = pcm16ToFloat32(bytes);
            const rawAmp = computeRmsAmplitude(samples, this.gain);
            this._smoothedAmplitude =
                this._smoothedAmplitude * this.smoothing +
                rawAmp * (1 - this.smoothing);

            const zcr = computeZeroCrossingRate(samples);
            const weights = mapAmplitudeToVisemes(this._smoothedAmplitude, zcr);
            this.onVisemeFrame(weights, this._smoothedAmplitude);
        }
    }

    _finalizeTurn() {
        this.streamStarted = false;
        this.streamReady = false;
        this.pendingChunks = [];
        this._smoothedAmplitude = 0;
        if (this.avatar && typeof this.avatar.streamNotifyEnd === 'function') {
            this.avatar.streamNotifyEnd();
        }
        if (this.onVisemeFrame) {
            this.onVisemeFrame(mapAmplitudeToVisemes(0), 0);
        }
    }

    /**
     * Signal end of the current Gemini Live turn so buffered audio drains cleanly.
     * If `avatar.streamStart()` is still initializing, draining completes automatically
     * once startup resolves instead of dropping short utterances.
     */
    endTurn() {
        if (this.streamStarted && !this.streamReady) {
            this._endTurnPending = true;
            return;
        }
        this._endTurnPending = false;
        this._finalizeTurn();
    }

    /**
     * Immediately interrupt playback & lip sync on user barge-in.
     */
    interrupt() {
        this._generation += 1;
        this._endTurnPending = false;
        this.streamStarted = false;
        this.streamReady = false;
        this.pendingChunks = [];
        this._smoothedAmplitude = 0;
        if (this.avatar && typeof this.avatar.streamInterrupt === 'function') {
            this.avatar.streamInterrupt();
        }
        if (this.onVisemeFrame) {
            this.onVisemeFrame(mapAmplitudeToVisemes(0), 0);
        }
    }
}

/**
 * Create a ready-to-use `@livliv-dev/player` driver that smoothly animates
 * `frame.params.mouthOpen` and `frame.params.vowel` from `GeminiLiveLipSyncBridge`
 * viseme frames.
 *
 * @param {object} [options]
 * @param {number} [options.order=10] - LivLiv driver execution order
 * @param {number} [options.responseSpeed=18] - Per-second interpolation responsiveness
 * @param {number} [options.vowelGain=2] - Multiplier mapping (viseme_E - viseme_O) into [-1, 1]
 */
export function createLivLivDriver(options = {}) {
    const order = options.order ?? 10;
    const responseSpeed = Number.isFinite(options.responseSpeed) && options.responseSpeed > 0
        ? options.responseSpeed
        : 18;
    const vowelGain = Number.isFinite(options.vowelGain) && options.vowelGain >= 0
        ? options.vowelGain
        : 2;

    let targetMouthOpen = 0;
    let targetVowel = 0;
    let liveMouthOpen = 0;
    let liveVowel = 0;

    function onVisemeFrame(weights) {
        const mouth = Number.isFinite(weights?.mouthOpen) ? weights.mouthOpen : 0;
        const visemeE = Number.isFinite(weights?.viseme_E) ? weights.viseme_E : 0;
        const visemeO = Number.isFinite(weights?.viseme_O) ? weights.viseme_O : 0;
        targetMouthOpen = Math.min(1, Math.max(0, mouth));
        targetVowel = Math.max(-1, Math.min(1, (visemeE - visemeO) * vowelGain));
    }

    function reset() {
        targetMouthOpen = 0;
        targetVowel = 0;
        liveMouthOpen = 0;
        liveVowel = 0;
    }

    const driver = {
        order,
        update(frame) {
            const dt = Number.isFinite(frame?.dt) && frame.dt >= 0 ? frame.dt : 1 / 60;
            const alpha = Math.min(1, dt * responseSpeed);
            liveMouthOpen += (targetMouthOpen - liveMouthOpen) * alpha;
            liveVowel += (targetVowel - liveVowel) * alpha;
            if (frame && frame.params) {
                frame.params.mouthOpen = Math.max(frame.params.mouthOpen ?? 0, liveMouthOpen);
                frame.params.vowel = liveVowel;
            }
        },
        dispose: reset,
    };

    return {
        driver,
        onVisemeFrame,
        reset,
        getState() {
            return { targetMouthOpen, targetVowel, liveMouthOpen, liveVowel };
        },
    };
}

/**
 * Create a gapless Web Audio PCM16 player that keeps `GeminiLiveLipSyncBridge`
 * viseme frames synchronized with actual speaker playback time.
 *
 * @param {object} [options]
 * @param {GeminiLiveLipSyncBridge | null} [options.bridge=null]
 * @param {number} [options.sampleRate=24000]
 * @param {number} [options.sliceDurationMs=40] - Lip-sync update granularity in ms
 * @param {number} [options.leadTimeSeconds=0.02] - Small scheduling buffer to avoid audio glitches
 * @param {typeof AudioContext | null} [options.AudioContext] - Custom AudioContext constructor (for DI/tests)
 * @param {(fn: () => void, ms: number) => any} [options.setTimer]
 * @param {(id: any) => void} [options.clearTimer]
 */
export function createPcm16Player(options = {}) {
    const bridge = options.bridge ?? null;
    const sampleRate = options.sampleRate ?? 24000;
    const sliceDurationMs = Number.isFinite(options.sliceDurationMs) && options.sliceDurationMs > 0
        ? options.sliceDurationMs
        : 40;
    const leadTimeSeconds = Number.isFinite(options.leadTimeSeconds) && options.leadTimeSeconds >= 0
        ? options.leadTimeSeconds
        : 0.02;
    const AudioContextCtor = options.AudioContext !== undefined
        ? options.AudioContext
        : (globalThis.AudioContext || globalThis.webkitAudioContext || null);
    const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = options.clearTimer ?? ((id) => clearTimeout(id));

    let audioCtx = null;
    let nextPlayTime = 0;
    let activeSources = [];
    let scheduledTimers = [];

    function ensureContext() {
        if (!audioCtx && typeof AudioContextCtor === 'function') {
            audioCtx = new AudioContextCtor({ sampleRate });
        }
        if (audioCtx && audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
            audioCtx.resume();
        }
        return audioCtx;
    }

    function clearScheduled() {
        for (const id of scheduledTimers) {
            clearTimer(id);
        }
        scheduledTimers = [];
        for (const src of activeSources) {
            try {
                src.stop();
            } catch {
                // Source may have already finished playing
            }
        }
        activeSources = [];
        nextPlayTime = 0;
    }

    function pushPcm16(pcmChunk) {
        const bytes = toStandaloneUint8Array(pcmChunk);
        if (bytes.byteLength < 2) {
            return;
        }
        const samples = pcm16ToFloat32(bytes);
        if (samples.length === 0) {
            return;
        }

        const ctx = ensureContext();
        let startAt = 0;
        let now = 0;

        if (ctx) {
            now = ctx.currentTime;
            const buf = ctx.createBuffer(1, samples.length, sampleRate);
            if (typeof buf.copyToChannel === 'function') {
                buf.copyToChannel(samples, 0);
            } else if (typeof buf.getChannelData === 'function') {
                buf.getChannelData(0).set(samples);
            }
            const src = ctx.createBufferSource();
            src.buffer = buf;
            src.connect(ctx.destination);

            startAt = Math.max(now + leadTimeSeconds, nextPlayTime);
            src.start(startAt);
            activeSources.push(src);
            src.onended = () => {
                activeSources = activeSources.filter((s) => s !== src);
            };
            const duration = Number.isFinite(buf.duration) ? buf.duration : samples.length / sampleRate;
            nextPlayTime = startAt + duration;
        } else {
            // Fallback when Web Audio is unavailable: still drive lip-sync slices
            now = 0;
            startAt = nextPlayTime;
            nextPlayTime = startAt + samples.length / sampleRate;
        }

        if (bridge) {
            const sliceBytes = Math.max(2, Math.floor((sampleRate * (sliceDurationMs / 1000))) * 2);
            for (let offset = 0; offset < bytes.byteLength; offset += sliceBytes) {
                const sub = bytes.subarray(offset, Math.min(bytes.byteLength, offset + sliceBytes));
                const subStartSec = startAt + (offset / 2) / sampleRate;
                const delayMs = Math.max(0, (subStartSec - now) * 1000);
                const id = setTimer(() => {
                    bridge.pushPcm16(sub);
                }, delayMs);
                scheduledTimers.push(id);
            }
        }
    }

    function pushBase64Pcm16(base64Chunk) {
        const bytes = base64ToUint8Array(base64Chunk);
        if (bytes.byteLength === 0) {
            return;
        }
        pushPcm16(bytes);
    }

    function endTurn(onComplete) {
        const now = audioCtx ? audioCtx.currentTime : 0;
        const remainingMs = nextPlayTime > now ? (nextPlayTime - now) * 1000 : 0;
        const delayMs = Math.max(40, remainingMs + 40);
        const id = setTimer(() => {
            nextPlayTime = 0;
            if (bridge) {
                bridge.endTurn();
            }
            if (typeof onComplete === 'function') {
                onComplete();
            }
        }, delayMs);
        scheduledTimers.push(id);
    }

    function interrupt() {
        clearScheduled();
        if (bridge) {
            bridge.interrupt();
        }
    }

    async function dispose() {
        clearScheduled();
        if (audioCtx && typeof audioCtx.close === 'function') {
            await audioCtx.close();
        }
        audioCtx = null;
    }

    return {
        ensureContext,
        pushPcm16,
        pushBase64Pcm16,
        endTurn,
        interrupt,
        dispose,
    };
}

/**
 * Encode raw bytes to standard base64 in both browser and Node.js runtimes.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function uint8ArrayToBase64(bytes) {
    if (typeof globalThis.Buffer === 'function') {
        return globalThis.Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) {
        bin += String.fromCharCode(bytes[i]);
    }
    return globalThis.btoa(bin);
}

/**
 * High-level all-in-one Gemini Live Voice + Lip-Sync Assistant client.
 *
 * Handles the Gemini Live WebSocket handshake (`BidiGenerateContent`),
 * gapless 24 kHz PCM16 playback, audio-synced avatar lip-sync visemes,
 * barge-in interruption, and optional 16 kHz live microphone streaming —
 * so any web app can drop in a talking AI assistant in ~10 lines with zero dependencies.
 *
 * @param {object} options
 * @param {string} [options.apiKey] - Gemini API key (or provide `wsUrl` for a secure backend proxy)
 * @param {string} [options.wsUrl] - Custom WebSocket URL (overrides default Gemini Live endpoint)
 * @param {string} [options.model='models/gemini-2.5-flash-native-audio-preview-12-2025']
 * @param {string} [options.systemInstruction] - Optional system prompt defining the assistant persona
 * @param {string} [options.voiceName] - Optional Gemini prebuilt voice name (e.g. 'Puck', 'Kore', 'Aoede')
 * @param {number} [options.sampleRate=24000]
 * @param {number} [options.inputSampleRate=16000]
 * @param {number} [options.smoothing=0.25]
 * @param {number} [options.gain=3.8]
 * @param {number} [options.sliceDurationMs=40]
 * @param {object | null} [options.avatar=null]
 * @param {(weights: ReturnType<typeof mapAmplitudeToVisemes>, amplitude: number) => void | null} [options.onVisemeFrame]
 * @param {(state: string, detail?: any) => void} [options.onStateChange]
 * @param {(text: string) => void} [options.onText]
 * @param {(error: Error) => void} [options.onError]
 * @param {typeof WebSocket} [options.WebSocket]
 * @param {typeof AudioContext | null} [options.AudioContext]
 * @param {(fn: () => void, ms: number) => any} [options.setTimer]
 * @param {(id: any) => void} [options.clearTimer]
 */
export function createGeminiLiveAssistant(options = {}) {
    const model = options.model ?? 'models/gemini-2.5-flash-native-audio-preview-12-2025';
    const sampleRate = options.sampleRate ?? 24000;
    const inputSampleRate = options.inputSampleRate ?? 16000;
    const WebSocketCtor = options.WebSocket ?? globalThis.WebSocket;

    const bridge = new GeminiLiveLipSyncBridge({
        sampleRate,
        smoothing: options.smoothing ?? 0.25,
        gain: options.gain ?? 3.8,
        avatar: options.avatar ?? null,
        onVisemeFrame: options.onVisemeFrame ?? null,
    });

    const audioPlayer = createPcm16Player({
        bridge,
        sampleRate,
        sliceDurationMs: options.sliceDurationMs ?? 40,
        AudioContext: options.AudioContext,
        setTimer: options.setTimer,
        clearTimer: options.clearTimer,
    });

    let ws = null;
    let connected = false;
    let micStream = null;
    let micCtx = null;
    let micProcessor = null;

    function notifyState(state, detail) {
        if (typeof options.onStateChange === 'function') {
            options.onStateChange(state, detail);
        }
    }

    function notifyError(err) {
        const error = err instanceof Error ? err : new Error(String(err));
        if (typeof options.onError === 'function') {
            options.onError(error);
        }
        return error;
    }

    function resolveWsUrl(overrideApiKey) {
        if (options.wsUrl) {
            return options.wsUrl;
        }
        const key = (overrideApiKey ?? options.apiKey ?? '').trim();
        if (!key) {
            throw new Error('createGeminiLiveAssistant requires `apiKey` or `wsUrl`');
        }
        return `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`;
    }

    function buildSetupPayload() {
        const generationConfig = { responseModalities: ['AUDIO'] };
        if (options.voiceName) {
            generationConfig.speechConfig = {
                voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voiceName } },
            };
        }
        const setup = { model, generationConfig };
        if (options.systemInstruction) {
            setup.systemInstruction = {
                parts: [{ text: String(options.systemInstruction) }],
            };
        }
        return { setup };
    }

    function connect(overrideApiKey) {
        if (typeof WebSocketCtor !== 'function') {
            return Promise.reject(new Error('WebSocket is not available in this runtime'));
        }
        let url;
        try {
            url = resolveWsUrl(overrideApiKey);
        } catch (err) {
            return Promise.reject(notifyError(err));
        }

        if (ws) {
            try {
                ws.close();
            } catch {
                // Ignore close error on stale socket
            }
            ws = null;
            connected = false;
        }

        audioPlayer.ensureContext();
        notifyState('connecting');

        return new Promise((resolve, reject) => {
            let settled = false;
            const socket = new WebSocketCtor(url);
            ws = socket;

            socket.addEventListener('open', () => {
                socket.send(JSON.stringify(buildSetupPayload()));
            });

            socket.addEventListener('message', async (ev) => {
                try {
                    const raw = typeof ev.data === 'string'
                        ? ev.data
                        : typeof ev.data?.text === 'function'
                            ? await ev.data.text()
                            : String(ev.data);
                    const msg = JSON.parse(raw);

                    if (msg.setupComplete) {
                        connected = true;
                        notifyState('connected');
                        if (!settled) {
                            settled = true;
                            resolve();
                        }
                        return;
                    }

                    const sc = msg.serverContent;
                    if (!sc) return;

                    if (sc.interrupted) {
                        audioPlayer.interrupt();
                        notifyState('interrupted');
                        return;
                    }

                    for (const part of sc.modelTurn?.parts || []) {
                        if (part.inlineData?.data && (part.inlineData.mimeType || '').startsWith('audio/pcm')) {
                            notifyState('speaking');
                            audioPlayer.pushBase64Pcm16(part.inlineData.data);
                        } else if (typeof part.text === 'string' && typeof options.onText === 'function') {
                            options.onText(part.text);
                        }
                    }

                    if (sc.turnComplete) {
                        audioPlayer.endTurn(() => {
                            if (connected) {
                                notifyState(micStream ? 'listening' : 'connected');
                            }
                        });
                    }
                } catch (err) {
                    notifyError(err);
                }
            });

            socket.addEventListener('error', () => {
                const err = notifyError(new Error('Gemini Live WebSocket error'));
                notifyState('error', err);
                if (!settled) {
                    settled = true;
                    reject(err);
                }
            });

            socket.addEventListener('close', (ev) => {
                const wasConnected = connected;
                connected = false;
                stopMic();
                if (ws === socket) {
                    ws = null;
                }
                const detail = { code: ev?.code, reason: ev?.reason || '' };
                notifyState('closed', detail);
                if (!settled && !wasConnected) {
                    settled = true;
                    reject(new Error(`Gemini Live closed before setup (code=${detail.code}${detail.reason ? `, ${detail.reason}` : ''})`));
                }
            });
        });
    }

    function sendText(text) {
        const trimmed = String(text ?? '').trim();
        if (!trimmed) return;
        if (!ws || !connected) {
            throw new Error('Gemini Live assistant is not connected');
        }
        audioPlayer.ensureContext();
        audioPlayer.interrupt();
        ws.send(JSON.stringify({
            clientContent: {
                turns: [{ role: 'user', parts: [{ text: trimmed }] }],
                turnComplete: true,
            },
        }));
    }

    async function startMic() {
        if (micStream) return;
        if (!ws || !connected) {
            throw new Error('Connect the Gemini Live assistant before starting the microphone');
        }
        if (!globalThis.navigator?.mediaDevices?.getUserMedia) {
            throw new Error('navigator.mediaDevices.getUserMedia is unavailable in this environment');
        }
        const AudioContextCtor = options.AudioContext !== undefined
            ? options.AudioContext
            : (globalThis.AudioContext || globalThis.webkitAudioContext);
        micStream = await globalThis.navigator.mediaDevices.getUserMedia({ audio: true });
        micCtx = new AudioContextCtor({ sampleRate: inputSampleRate });
        const source = micCtx.createMediaStreamSource(micStream);
        micProcessor = micCtx.createScriptProcessor(2048, 1, 1);
        micProcessor.onaudioprocess = (e) => {
            if (!ws || !connected) return;
            const floats = e.inputBuffer.getChannelData(0);
            const bytes = new Uint8Array(floats.length * 2);
            const view = new DataView(bytes.buffer);
            for (let i = 0; i < floats.length; i += 1) {
                const c = Math.max(-1, Math.min(1, floats[i]));
                view.setInt16(i * 2, Math.round(c * 32767), true);
            }
            ws.send(JSON.stringify({
                realtimeInput: {
                    mediaChunks: [{
                        mimeType: `audio/pcm;rate=${inputSampleRate}`,
                        data: uint8ArrayToBase64(bytes),
                    }],
                },
            }));
        };
        source.connect(micProcessor);
        micProcessor.connect(micCtx.destination);
        notifyState('listening');
    }

    function stopMic() {
        if (micProcessor) {
            try { micProcessor.disconnect(); } catch {}
            micProcessor = null;
        }
        if (micStream) {
            for (const track of micStream.getTracks()) {
                try { track.stop(); } catch {}
            }
            micStream = null;
        }
        if (micCtx && typeof micCtx.close === 'function') {
            micCtx.close().catch(() => {});
            micCtx = null;
        }
    }

    function interrupt() {
        audioPlayer.interrupt();
        notifyState('interrupted');
    }

    async function disconnect() {
        stopMic();
        audioPlayer.interrupt();
        connected = false;
        if (ws) {
            try { ws.close(); } catch {}
            ws = null;
        }
        await audioPlayer.dispose();
        notifyState('idle');
    }

    return {
        bridge,
        audioPlayer,
        connect,
        sendText,
        startMic,
        stopMic,
        interrupt,
        disconnect,
        isConnected: () => connected,
        isMicActive: () => Boolean(micStream),
    };
}
