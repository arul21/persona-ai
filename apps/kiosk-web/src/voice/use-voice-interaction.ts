import { useCallback, useEffect, useRef, useState } from 'react';
import { createBrowserGreetingSpeechPort } from '../presence/greeting-controller';
import {
  createLocalSpeechRecognition,
  VoiceInteractionController,
  type VoiceInteractionSnapshot,
} from './voice-interaction-controller';

const initialSnapshot: VoiceInteractionSnapshot = {
  state: 'IDLE',
  microphoneActive: false,
  interimTranscript: '',
  finalTranscript: '',
  transcriptSubmitted: false,
  recognitionAvailable: false,
  speechOutputAvailable: false,
  selectedVoiceName: 'Memeriksa suara browser…',
  selectedVoiceLanguage: 'id-ID',
  usingFallbackVoice: true,
  muted: false,
  error: null,
  errorKind: null,
};

export function useVoiceInteraction() {
  const controllerRef = useRef<VoiceInteractionController | null>(null);
  const [snapshot, setSnapshot] = useState(initialSnapshot);

  useEffect(() => {
    const controller = new VoiceInteractionController({
      createRecognition: createLocalSpeechRecognition,
      speech: createBrowserGreetingSpeechPort(),
    });
    controllerRef.current = controller;
    const unsubscribe = controller.subscribe(setSnapshot);
    return () => {
      unsubscribe();
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, []);

  const startListening = useCallback(() => {
    controllerRef.current?.startListening();
  }, []);
  const stopListening = useCallback(() => {
    controllerRef.current?.stopListening();
  }, []);
  const takeFinalTranscript = useCallback(() => {
    return controllerRef.current?.takeFinalTranscript() ?? null;
  }, []);
  const setProcessing = useCallback((processing: boolean) => {
    controllerRef.current?.setProcessing(processing);
  }, []);
  const speakResponse = useCallback((text: string, isGreeting = false) => {
    controllerRef.current?.speakResponse(text, isGreeting);
  }, []);
  const setMuted = useCallback((muted: boolean) => {
    controllerRef.current?.setMuted(muted);
  }, []);
  const stopSpeech = useCallback(() => {
    controllerRef.current?.stopSpeech();
  }, []);
  const setConversationError = useCallback((message: string | null) => {
    controllerRef.current?.setConversationError(message);
  }, []);
  const handlePresenceDeparture = useCallback(() => {
    controllerRef.current?.handlePresenceDeparture();
  }, []);

  return {
    snapshot,
    startListening,
    stopListening,
    takeFinalTranscript,
    setProcessing,
    speakResponse,
    setMuted,
    stopSpeech,
    setConversationError,
    handlePresenceDeparture,
  };
}
