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

export interface LivLivFrame {
  readonly dt: number;
  readonly params: {
    mouthOpen: number;
    vowel: number;
    [key: string]: number;
  };
}

export interface LivLivDriver {
  order: number;
  update(frame: LivLivFrame): void;
  dispose(): void;
}

export interface LivLivDriverOptions {
  /** Driver execution order inside `@livliv-dev/player` (default: 10). */
  order?: number;
  /** Interpolation responsiveness per second (default: 18). */
  responseSpeed?: number;
  /** Multiplier mapping `(viseme_E - viseme_O)` into LivLiv vowel `[-1, 1]` (default: 2). */
  vowelGain?: number;
}

export interface LivLivDriverState {
  targetMouthOpen: number;
  targetVowel: number;
  liveMouthOpen: number;
  liveVowel: number;
}

export interface LivLivDriverHandle {
  driver: LivLivDriver;
  onVisemeFrame(weights: VisemeWeights): void;
  reset(): void;
  getState(): LivLivDriverState;
}

export function createLivLivDriver(options?: LivLivDriverOptions): LivLivDriverHandle;

export interface Pcm16PlayerOptions {
  /** Optional `GeminiLiveLipSyncBridge` to synchronize with audio playback. */
  bridge?: GeminiLiveLipSyncBridge | null;
  /** Input PCM sample rate in Hz (default: 24000). */
  sampleRate?: number;
  /** Lip-sync sub-slice interval in ms (default: 40). */
  sliceDurationMs?: number;
  /** Small scheduling buffer in seconds to keep playback gapless (default: 0.02). */
  leadTimeSeconds?: number;
  /** Optional custom `AudioContext` constructor (for dependency injection or tests). */
  AudioContext?: (new (options?: { sampleRate?: number }) => AudioContext) | null;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

export interface Pcm16PlayerHandle {
  ensureContext(): AudioContext | null;
  pushPcm16(pcmChunk: ArrayBuffer | ArrayBufferView): void;
  pushBase64Pcm16(base64Chunk: string): void;
  endTurn(onComplete?: () => void): void;
  interrupt(): void;
  dispose(): Promise<void>;
}

export function createPcm16Player(options?: Pcm16PlayerOptions): Pcm16PlayerHandle;

export type GeminiLiveAssistantState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'speaking'
  | 'listening'
  | 'interrupted'
  | 'error'
  | 'closed';

export interface GeminiLiveAssistantOptions {
  /** Gemini API key (or pass `wsUrl` to route through your own backend proxy). */
  apiKey?: string;
  /** Custom WebSocket URL overriding the default Gemini Live endpoint. */
  wsUrl?: string;
  /** Gemini Live native-audio model name. */
  model?: string;
  /** Optional system prompt defining your AI assistant's personality. */
  systemInstruction?: string;
  /** Optional prebuilt Gemini voice name (e.g. 'Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede'). */
  voiceName?: string;
  /** Output PCM sample rate in Hz (default: 24000). */
  sampleRate?: number;
  /** Microphone input PCM sample rate in Hz (default: 16000). */
  inputSampleRate?: number;
  /** Exponential smoothing factor in [0, 1] (default: 0.25). */
  smoothing?: number;
  /** RMS amplitude gain multiplier (default: 3.8). */
  gain?: number;
  /** Lip-sync sub-slice granularity in ms (default: 40). */
  sliceDurationMs?: number;
  /** Optional TalkingHead-compatible streaming avatar adapter. */
  avatar?: AvatarStreamAdapter | null;
  /** Callback invoked with real-time ARKit/Oculus viseme weights. */
  onVisemeFrame?: ((weights: VisemeWeights, amplitude: number) => void) | null;
  /** Lifecycle status callback. */
  onStateChange?: (state: GeminiLiveAssistantState, detail?: unknown) => void;
  /** Optional callback for any text parts returned alongside audio. */
  onText?: (text: string) => void;
  /** Optional error callback. */
  onError?: (error: Error) => void;
  WebSocket?: typeof WebSocket;
  AudioContext?: (new (options?: { sampleRate?: number }) => AudioContext) | null;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

export interface GeminiLiveAssistantHandle {
  bridge: GeminiLiveLipSyncBridge;
  audioPlayer: Pcm16PlayerHandle;
  connect(overrideApiKey?: string): Promise<void>;
  sendText(text: string): void;
  startMic(): Promise<void>;
  stopMic(): void;
  interrupt(): void;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  isMicActive(): boolean;
}

export function createGeminiLiveAssistant(
  options?: GeminiLiveAssistantOptions
): GeminiLiveAssistantHandle;
