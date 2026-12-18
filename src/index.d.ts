export interface VisemeWeights {
  mouthOpen: number;
  jawOpen: number;
  viseme_sil: number;
  viseme_aa: number;
  viseme_O: number;
  viseme_E: number;
}

export interface AvatarStreamAdapter {
  streamStart?(options: { sampleRate: number; lipsyncLang: string }): void | Promise<void>;
  streamAudio?(payload: { audio: Uint8Array }): void;
  streamNotifyEnd?(): void;
  streamInterrupt?(): void;
}

export interface GeminiLiveLipSyncBridgeOptions {
  /** Input PCM sample rate in Hz (default: 24000 for Gemini Live API). */
  sampleRate?: number;
  /** Lip-sync language code forwarded to `avatar.streamStart` (default: 'en'). */
  lipsyncLang?: string;
  /** Exponential smoothing factor in [0, 1] (default: 0.3). */
  smoothing?: number;
  /** RMS amplitude gain multiplier >= 0 (default: 4). */
  gain?: number;
  /** Optional TalkingHead-compatible streaming avatar adapter. */
  avatar?: AvatarStreamAdapter | null;
  /** Optional callback invoked with ARKit/Oculus viseme weights for each audio chunk. */
  onVisemeFrame?: ((weights: VisemeWeights, amplitude: number) => void) | null;
}

export function base64ToUint8Array(base64: string): Uint8Array;

export function pcm16ToFloat32(pcmInput: ArrayBuffer | ArrayBufferView): Float32Array;

export function computeRmsAmplitude(
  samples: Float32Array | readonly number[] | null | undefined,
  gain?: number
): number;

export function computeZeroCrossingRate(
  samples: Float32Array | readonly number[] | null | undefined
): number;

export function mapAmplitudeToVisemes(
  amplitude: number,
  zeroCrossingRate?: number
): VisemeWeights;

export class GeminiLiveLipSyncBridge {
  sampleRate: number;
  lipsyncLang: string;
  smoothing: number;
  gain: number;
  avatar: AvatarStreamAdapter | null;
  onVisemeFrame: ((weights: VisemeWeights, amplitude: number) => void) | null;
  streamStarted: boolean;
  streamReady: boolean;
  pendingChunks: Uint8Array[];

  constructor(options?: GeminiLiveLipSyncBridgeOptions);

  pushBase64Pcm16(base64Chunk: string): Promise<void>;
  pushPcm16(pcmChunk: ArrayBuffer | ArrayBufferView): Promise<void>;
  endTurn(): void;
  interrupt(): void;
}
