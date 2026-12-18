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
