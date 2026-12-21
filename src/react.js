import { useCallback, useEffect, useRef, useState } from 'react';
import { createGeminiLiveAssistant } from './index.js';

const NEUTRAL_VISEMES = Object.freeze({
  mouthOpen: 0,
  jawOpen: 0,
  viseme_sil: 1,
  viseme_aa: 0,
  viseme_O: 0,
  viseme_E: 0,
});

/**
 * React hook wrapping `createGeminiLiveAssistant()` with reactive state,
 * live ARKit/Oculus viseme weights, safe unmount cleanup, and stable actions.
 *
 * Set `updateVisemeState: false` if you drive a 3D/2.5D avatar directly via
 * `onVisemeFrame` at 60 FPS and want to avoid React re-renders per audio slice.
 */
export function useGeminiLiveAssistant(options = {}) {
  const {
    updateVisemeState = true,
    onVisemeFrame,
    onStateChange,
    onText,
    onError,
    ...assistantConfig
  } = options;

  const callbacksRef = useRef({
    onVisemeFrame,
    onStateChange,
    onText,
    onError,
    updateVisemeState,
  });
  callbacksRef.current = {
    onVisemeFrame,
    onStateChange,
    onText,
    onError,
    updateVisemeState,
  };

  const assistantRef = useRef(null);
  const [state, setState] = useState('idle');
  const [isMicActive, setIsMicActive] = useState(false);
  const [visemes, setVisemes] = useState(NEUTRAL_VISEMES);
  const [amplitude, setAmplitude] = useState(0);
  const [error, setError] = useState(null);

  if (!assistantRef.current) {
    assistantRef.current = createGeminiLiveAssistant({
      ...assistantConfig,
      onVisemeFrame(weights, amp) {
        if (callbacksRef.current.updateVisemeState) {
          setVisemes(weights);
          setAmplitude(amp);
        }
        callbacksRef.current.onVisemeFrame?.(weights, amp);
      },
      onStateChange(nextState, detail) {
        setState(nextState);
        if (nextState === 'connected' || nextState === 'idle') {
          setError(null);
        }
        if (nextState === 'closed' || nextState === 'idle') {
          setIsMicActive(false);
        }
        callbacksRef.current.onStateChange?.(nextState, detail);
      },
      onText(text) {
        callbacksRef.current.onText?.(text);
      },
      onError(err) {
        setError(err);
        callbacksRef.current.onError?.(err);
      },
    });
  }

  useEffect(() => {
    const instance = assistantRef.current;
    return () => {
      void instance?.disconnect();
    };
  }, []);

  const connect = useCallback(async (overrideApiKey) => {
    setError(null);
    await assistantRef.current.connect(overrideApiKey);
  }, []);

  const disconnect = useCallback(async () => {
    await assistantRef.current.disconnect();
    setIsMicActive(false);
    if (callbacksRef.current.updateVisemeState) {
      setVisemes(NEUTRAL_VISEMES);
      setAmplitude(0);
    }
  }, []);

  const sendText = useCallback((text) => {
    assistantRef.current.sendText(text);
  }, []);

  const startMic = useCallback(async () => {
    await assistantRef.current.startMic();
    setIsMicActive(true);
  }, []);

  const stopMic = useCallback(() => {
    assistantRef.current.stopMic();
    setIsMicActive(false);
  }, []);

  const interrupt = useCallback(() => {
    assistantRef.current.interrupt();
    if (callbacksRef.current.updateVisemeState) {
      setVisemes(NEUTRAL_VISEMES);
      setAmplitude(0);
    }
  }, []);

  const isConnected =
    state === 'connected' ||
    state === 'speaking' ||
    state === 'listening' ||
    state === 'interrupted';

  return {
    state,
    isConnected,
    isSpeaking: state === 'speaking',
    isListening: state === 'listening',
    isMicActive,
    visemes,
    amplitude,
    error,
    connect,
    disconnect,
    sendText,
    startMic,
    stopMic,
    interrupt,
    assistant: assistantRef.current,
  };
}
