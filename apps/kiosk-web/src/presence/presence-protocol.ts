import type { PresenceDetection } from './presence-machine';

export type PresenceWorkerErrorCode =
  | 'WASM_HTTP_ERROR'
  | 'WASM_INVALID_MIME'
  | 'WASM_FETCH_FAILED'
  | 'WASM_INITIALIZATION_FAILED'
  | 'WASM_MODULE_IMPORT_FAILED'
  | 'MODEL_HTTP_ERROR'
  | 'MODEL_INVALID_MIME'
  | 'MODEL_FETCH_FAILED'
  | 'MODEL_INVALID_ARTIFACT'
  | 'MODEL_CHECKSUM_MISMATCH'
  | 'MODEL_CONFIGURATION_INVALID'
  | 'DETECTOR_INITIALIZATION_FAILED'
  | 'WORKER_RUNTIME_ERROR';

export type PresenceWorkerStage = 'WASM' | 'MODEL' | 'DETECTOR' | 'WORKER';

export interface PresenceWorkerDiagnostic {
  code: PresenceWorkerErrorCode;
  stage: PresenceWorkerStage;
  detail: string;
  httpStatus?: number;
}

export type PresenceWorkerRequest =
  | { type: 'initialize' }
  | { type: 'frame'; bitmap: ImageBitmap; timestamp: number }
  | { type: 'dispose' };

export type PresenceWorkerResponse =
  | { type: 'ready' }
  | { type: 'detection'; person: PresenceDetection | null }
  | {
      type: 'error';
      message: string;
      diagnostic: PresenceWorkerDiagnostic;
    };
