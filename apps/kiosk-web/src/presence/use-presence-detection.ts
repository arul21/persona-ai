import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cameraErrorMessage,
  cameraStatusFromError,
  type CameraStatus,
} from './camera-status';
import {
  PresenceStateMachine,
  defaultPresenceConfig,
  type GreetingDecision,
  type InteractionZoneEvent,
  type PresenceConfig,
  type PresenceDetection,
  type PresenceUpdate,
} from './presence-machine';
import type {
  PresenceWorkerDiagnostic,
  PresenceWorkerRequest,
  PresenceWorkerResponse,
} from './presence-protocol';
import { stopCameraTracks } from './presence-resource-cleanup';

type DetectorStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface PresenceEventHandlers {
  onInteractionZoneEntered?: (event: InteractionZoneEvent) => void;
  onGreetingRequested?: (event: InteractionZoneEvent) => void;
}

export interface UsePresenceDetectionOptions extends PresenceEventHandlers {
  config?: PresenceConfig;
  automaticGreetingEnabled: boolean;
}

const frameIntervalMs = 200;

export function usePresenceDetection({
  config = defaultPresenceConfig,
  automaticGreetingEnabled,
  onInteractionZoneEntered,
  onGreetingRequested,
}: UsePresenceDetectionOptions) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const framePendingRef = useRef(false);
  const lastFrameAtRef = useRef(0);
  const mountedRef = useRef(false);
  const callbacksRef = useRef<PresenceEventHandlers>({});
  const automaticGreetingRef = useRef(automaticGreetingEnabled);
  const machine = useMemo(() => new PresenceStateMachine(config), [config]);

  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('stopped');
  const [detectorStatus, setDetectorStatus] = useState<DetectorStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<PresenceWorkerDiagnostic | null>(
    null,
  );
  const [presence, setPresence] = useState<PresenceUpdate>(() =>
    machine.reset(),
  );
  const [detection, setDetection] = useState<PresenceDetection | null>(null);
  const [greetingDecision, setGreetingDecision] =
    useState<GreetingDecision>('DISABLED');

  callbacksRef.current = {
    ...(onInteractionZoneEntered ? { onInteractionZoneEntered } : {}),
    ...(onGreetingRequested ? { onGreetingRequested } : {}),
  };
  automaticGreetingRef.current = automaticGreetingEnabled;

  const clearFrameLoop = useCallback(() => {
    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    framePendingRef.current = false;
  }, []);

  const releaseResources = useCallback(() => {
    clearFrameLoop();
    const worker = workerRef.current;
    if (worker) {
      worker.postMessage({ type: 'dispose' } satisfies PresenceWorkerRequest);
      worker.terminate();
      workerRef.current = null;
    }
    const stream = streamRef.current;
    if (stream) {
      stopCameraTracks(stream);
      streamRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
  }, [clearFrameLoop]);

  const resetPresence = useCallback(() => {
    setPresence(machine.reset());
    setDetection(null);
    setGreetingDecision('DISABLED');
    setDiagnostic(null);
  }, [machine]);

  const stopCamera = useCallback(() => {
    releaseResources();
    resetPresence();
    if (mountedRef.current) {
      setCameraStatus('stopped');
      setDetectorStatus('idle');
      setErrorMessage(null);
    }
  }, [releaseResources, resetPresence]);

  const startFrameLoop = useCallback(() => {
    clearFrameLoop();
    const tick = (now: number) => {
      animationFrameRef.current = requestAnimationFrame(tick);
      const video = videoRef.current;
      const worker = workerRef.current;
      if (
        !video ||
        !worker ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        framePendingRef.current ||
        now - lastFrameAtRef.current < frameIntervalMs
      ) {
        return;
      }

      lastFrameAtRef.current = now;
      framePendingRef.current = true;
      void createImageBitmap(video)
        .then((bitmap) => {
          if (workerRef.current !== worker) {
            bitmap.close();
            framePendingRef.current = false;
            return;
          }
          worker.postMessage(
            {
              type: 'frame',
              bitmap,
              timestamp: now,
            } satisfies PresenceWorkerRequest,
            [bitmap],
          );
        })
        .catch(() => {
          framePendingRef.current = false;
          if (mountedRef.current) {
            setErrorMessage(
              'Frame kamera tidak dapat disiapkan untuk deteksi lokal.',
            );
          }
        });
    };
    animationFrameRef.current = requestAnimationFrame(tick);
  }, [clearFrameLoop]);

  const startCamera = useCallback(async () => {
    if (cameraStatus === 'requesting' || cameraStatus === 'running') return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('unavailable');
      setErrorMessage(
        'Browser ini tidak menyediakan akses kamera. Buka halaman melalui HTTPS atau localhost.',
      );
      return;
    }

    setCameraStatus('requesting');
    setDetectorStatus('idle');
    setErrorMessage(null);
    setDiagnostic(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 10, max: 15 },
        },
      });
      if (!mountedRef.current) {
        stopCameraTracks(stream);
        return;
      }
      streamRef.current = stream;
      for (const track of stream.getVideoTracks()) {
        track.addEventListener(
          'ended',
          () => {
            if (streamRef.current !== stream) return;
            releaseResources();
            if (mountedRef.current) {
              setCameraStatus('unavailable');
              setDetectorStatus('idle');
              setErrorMessage(
                'Aliran kamera terhenti. Periksa perangkat kamera.',
              );
            }
          },
          { once: true },
        );
      }
      const video = videoRef.current;
      if (!video) throw new Error('Video preview is unavailable');
      video.srcObject = stream;
      await video.play();

      const worker = new Worker(
        new URL('./presence-detector.worker.ts', import.meta.url),
        { type: 'module', name: 'avbp-presence-detector' },
      );
      workerRef.current = worker;
      worker.onmessage = (event: MessageEvent<PresenceWorkerResponse>) => {
        if (!mountedRef.current || workerRef.current !== worker) return;
        const message = event.data;
        if (message.type === 'ready') {
          setDetectorStatus('ready');
          startFrameLoop();
          return;
        }
        if (message.type === 'error') {
          framePendingRef.current = false;
          clearFrameLoop();
          setDetectorStatus('error');
          setErrorMessage(message.message);
          setDiagnostic(message.diagnostic);
          return;
        }

        framePendingRef.current = false;
        setDetection(message.person);
        const update = machine.observe(message.person, performance.now());
        setPresence(update);
        const zoneEvent = update.interactionZoneEvent;
        if (zoneEvent) {
          callbacksRef.current.onInteractionZoneEntered?.(zoneEvent);
          const decision = machine.decideGreeting(
            zoneEvent.occurredAt,
            automaticGreetingRef.current,
          );
          setGreetingDecision(decision);
          if (decision === 'TRIGGERED') {
            callbacksRef.current.onGreetingRequested?.(zoneEvent);
          }
        }
      };
      worker.onerror = (event) => {
        if (!mountedRef.current || workerRef.current !== worker) return;
        clearFrameLoop();
        setDetectorStatus('error');
        setErrorMessage(
          'Worker deteksi gagal sebelum mengirim hasil. Hentikan kamera lalu coba lagi.',
        );
        setDiagnostic({
          code: 'WORKER_RUNTIME_ERROR',
          stage: 'WORKER',
          detail: event.message
            .replace(/https?:\/\/[^\s"'`]+/gi, '[asset URL]')
            .slice(0, 240),
        });
      };
      worker.postMessage({
        type: 'initialize',
      } satisfies PresenceWorkerRequest);
      setCameraStatus('running');
      setDetectorStatus('loading');
    } catch (error) {
      releaseResources();
      const status = cameraStatusFromError(error);
      if (mountedRef.current) {
        setCameraStatus(status);
        setDetectorStatus('idle');
        setDiagnostic(null);
        setErrorMessage(
          cameraErrorMessage(status) ??
            'Kamera tidak dapat dimulai. Tutup aplikasi lain yang menggunakan kamera lalu coba lagi.',
        );
      }
    }
  }, [cameraStatus, clearFrameLoop, machine, releaseResources, startFrameLoop]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      releaseResources();
    };
  }, [releaseResources]);

  useEffect(() => {
    resetPresence();
  }, [machine, resetPresence]);

  return {
    videoRef,
    cameraStatus,
    detectorStatus,
    errorMessage,
    diagnostic,
    presence,
    detection,
    greetingDecision,
    startCamera,
    stopCamera,
    resetPresence,
  };
}
