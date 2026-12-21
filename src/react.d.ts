import type {
  GeminiLiveAssistantHandle,
  GeminiLiveAssistantOptions,
  GeminiLiveAssistantState,
  VisemeWeights,
} from './index.js';

export interface UseGeminiLiveAssistantOptions extends GeminiLiveAssistantOptions {
  /**
   * Whether to mirror incoming viseme frames into React state (`visemes` /
   * `amplitude`). Set to `false` when driving a 3D/2.5D avatar directly inside
   * `onVisemeFrame` at 60 FPS to avoid per-frame React re-renders.
   * Defaults to `true`.
   */
  updateVisemeState?: boolean;
}

export interface UseGeminiLiveAssistantResult {
  state: GeminiLiveAssistantState;
  isConnected: boolean;
  isSpeaking: boolean;
  isListening: boolean;
  isMicActive: boolean;
  visemes: VisemeWeights;
  amplitude: number;
  error: Error | null;
  connect(overrideApiKey?: string): Promise<void>;
  disconnect(): Promise<void>;
  sendText(text: string): void;
  startMic(): Promise<void>;
  stopMic(): void;
  interrupt(): void;
  assistant: GeminiLiveAssistantHandle;
}

export function useGeminiLiveAssistant(
  options?: UseGeminiLiveAssistantOptions
): UseGeminiLiveAssistantResult;
