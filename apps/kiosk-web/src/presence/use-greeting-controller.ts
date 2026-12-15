import { useCallback, useEffect, useRef, useState } from 'react';
import type { InteractionZoneEvent, PresenceState } from './presence-machine';
import {
  createBrowserGreetingSpeechPort,
  GreetingController,
  type GreetingSnapshot,
} from './greeting-controller';

const initialSnapshot: GreetingSnapshot = {
  status: 'idle',
  selectedVoiceName: 'Memeriksa suara browser…',
  selectedVoiceLanguage: 'id-ID',
  usingFallbackVoice: true,
  triggerCount: 0,
  muted: false,
  activeSessionId: null,
  lastResult: null,
  error: null,
};

export function useGreetingController(cooldownMs: number) {
  const controllerRef = useRef<GreetingController | null>(null);
  const [snapshot, setSnapshot] = useState(initialSnapshot);

  useEffect(() => {
    const controller = new GreetingController({
      cooldownMs,
      speech: createBrowserGreetingSpeechPort(),
    });
    controllerRef.current = controller;
    const unsubscribe = controller.subscribe(setSnapshot);
    controller.start();

    return () => {
      unsubscribe();
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.setCooldownMs(cooldownMs);
  }, [cooldownMs]);

  const requestGreeting = useCallback((event: InteractionZoneEvent) => {
    return controllerRef.current?.requestGreeting(event) ?? 'UNAVAILABLE';
  }, []);

  const setMuted = useCallback((muted: boolean) => {
    controllerRef.current?.setMuted(muted);
  }, []);

  const stopGreeting = useCallback(() => {
    controllerRef.current?.stopGreeting();
  }, []);

  const resetSession = useCallback(() => {
    controllerRef.current?.resetSession();
  }, []);

  const syncPresenceLifecycle = useCallback(
    (state: PresenceState, cameraActive: boolean) => {
      controllerRef.current?.handlePresenceLifecycle(state, cameraActive);
    },
    [],
  );

  return {
    snapshot,
    requestGreeting,
    setMuted,
    stopGreeting,
    resetSession,
    syncPresenceLifecycle,
  };
}
