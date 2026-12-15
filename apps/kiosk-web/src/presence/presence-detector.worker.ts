import {
  FilesetResolver,
  ObjectDetector,
  type Detection,
} from '@mediapipe/tasks-vision';
import type { PresenceDetection } from './presence-machine';
import type {
  PresenceWorkerDiagnostic,
  PresenceWorkerRequest,
  PresenceWorkerResponse,
} from './presence-protocol';

interface WorkerScope {
  location: Location;
  onmessage: ((event: MessageEvent<PresenceWorkerRequest>) => void) | null;
  postMessage(message: PresenceWorkerResponse): void;
}

const scope = self as unknown as WorkerScope;
let detector: ObjectDetector | null = null;
const wasmBaseUrl = new URL(
  '/__dev/presence/wasm/',
  scope.location.origin,
).toString();
const modelUrl = new URL(
  '/__dev/presence/model.tflite',
  scope.location.origin,
).toString();

function safeDetail(error: unknown): string {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : 'Unknown error';
  return message
    .replace(/https?:\/\/[^\s"'`]+/gi, (rawUrl) => {
      try {
        // Keep only the local asset path for useful diagnostics. Drop origins,
        // query strings, fragments, and any accidental credentials.
        return new URL(rawUrl).pathname;
      } catch {
        return '[asset URL]';
      }
    })
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 240);
}

function reportError(
  code: PresenceWorkerDiagnostic['code'],
  stage: PresenceWorkerDiagnostic['stage'],
  message: string,
  errorOrDetail: unknown,
  httpStatus?: number,
): void {
  scope.postMessage({
    type: 'error',
    message,
    diagnostic: {
      code,
      stage,
      detail:
        typeof errorOrDetail === 'string'
          ? errorOrDetail.slice(0, 240)
          : safeDetail(errorOrDetail),
      ...(httpStatus === undefined ? {} : { httpStatus }),
    },
  });
}

async function verifyWasmAssets(): Promise<void> {
  const assets = [
    {
      name: 'vision_wasm_module_internal.js',
      contentType: 'javascript',
    },
    {
      name: 'vision_wasm_module_internal.wasm',
      contentType: 'application/wasm',
    },
  ];

  for (const asset of assets) {
    let response: Response;
    try {
      response = await fetch(new URL(asset.name, wasmBaseUrl), {
        method: 'HEAD',
        credentials: 'same-origin',
      });
    } catch (error) {
      reportError(
        'WASM_FETCH_FAILED',
        'WASM',
        'File runtime WASM tidak dapat diambil dari server development.',
        error,
      );
      throw error;
    }

    if (!response.ok) {
      reportError(
        'WASM_HTTP_ERROR',
        'WASM',
        'HTTP error saat memeriksa file runtime WASM.',
        `HTTP ${response.status}`,
        response.status,
      );
      throw new Error('WASM asset check failed');
    }

    const contentType =
      response.headers.get('content-type')?.toLowerCase() ?? '';
    if (!contentType.includes(asset.contentType)) {
      reportError(
        'WASM_INVALID_MIME',
        'WASM',
        'MIME type file runtime WASM tidak sesuai.',
        `content-type=${contentType || 'missing'}`,
      );
      throw new Error('WASM MIME check failed');
    }
  }
}

async function loadModelBuffer(): Promise<Uint8Array | null> {
  let response: Response;
  try {
    response = await fetch(modelUrl, {
      credentials: 'same-origin',
      cache: 'force-cache',
    });
  } catch (error) {
    reportError(
      'MODEL_FETCH_FAILED',
      'MODEL',
      'Model gagal diambil dari endpoint development lokal.',
      error,
    );
    return null;
  }

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const body: unknown = await response.json();
      if (
        body &&
        typeof body === 'object' &&
        'code' in body &&
        typeof body.code === 'string'
      ) {
        detail = `${body.code}; HTTP ${response.status}`;
      }
    } catch {
      // Keep the diagnostic limited to the status when there is no JSON body.
    }
    reportError(
      'MODEL_HTTP_ERROR',
      'MODEL',
      'Server model membalas dengan HTTP error.',
      detail,
      response.status,
    );
    return null;
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('application/octet-stream')) {
    reportError(
      'MODEL_INVALID_MIME',
      'MODEL',
      'MIME type model bukan application/octet-stream.',
      `content-type=${contentType || 'missing'}`,
    );
    return null;
  }

  try {
    const buffer = new Uint8Array(await response.arrayBuffer());
    const magic = new TextDecoder().decode(buffer.subarray(4, 8));
    if (magic !== 'TFL3') {
      reportError(
        'MODEL_INVALID_ARTIFACT',
        'MODEL',
        'File yang diterima bukan artefak TensorFlow Lite yang valid.',
        `TFLite identifier=${magic || 'missing'}`,
      );
      return null;
    }
    return buffer;
  } catch (error) {
    reportError(
      'MODEL_FETCH_FAILED',
      'MODEL',
      'Isi model tidak dapat dibaca.',
      error,
    );
    return null;
  }
}

function toPersonDetection(
  detections: Detection[],
  frameWidth: number,
  frameHeight: number,
): PresenceDetection | null {
  const people = detections.flatMap((detection) => {
    const personCategory = detection.categories.find(
      (category) => category.categoryName?.toLowerCase() === 'person',
    );
    const box = detection.boundingBox;
    if (!personCategory || !box) return [];
    return [
      {
        score: personCategory.score,
        x: box.originX,
        y: box.originY,
        width: box.width,
        height: box.height,
        frameWidth,
        frameHeight,
      },
    ];
  });

  return (
    people.sort(
      (left, right) => right.width * right.height - left.width * left.height,
    )[0] ?? null
  );
}

scope.onmessage = async ({ data }) => {
  if (data.type === 'dispose') {
    detector?.close();
    detector = null;
    return;
  }

  if (data.type === 'initialize') {
    try {
      await verifyWasmAssets();
    } catch {
      return;
    }

    let fileset;
    try {
      // This worker is an ES module. Select MediaPipe's module-compatible
      // loader explicitly so it can initialize without importScripts().
      // FilesetResolver appends `/vision_wasm...` itself; passing a trailing
      // slash here would create a `//` URL that can miss the dev asset route.
      fileset = await FilesetResolver.forVisionTasks(
        wasmBaseUrl.replace(/\/$/, ''),
        true,
      );
    } catch (error) {
      reportError(
        'WASM_INITIALIZATION_FAILED',
        'WASM',
        'File WASM tersedia, tetapi runtime MediaPipe gagal diinisialisasi.',
        error,
      );
      return;
    }

    const modelBuffer = await loadModelBuffer();
    if (!modelBuffer) return;

    try {
      detector = await ObjectDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: modelBuffer, delegate: 'CPU' },
        runningMode: 'VIDEO',
        scoreThreshold: 0.2,
        maxResults: 5,
      });
    } catch (error) {
      const detail = safeDetail(error);
      const wasmModuleImportFailed =
        /failed to fetch dynamically imported module/i.test(detail);
      const looksLikeModelConfigurationError =
        /model|metadata|tensor|flat.?buffer|tflite/i.test(detail);
      reportError(
        wasmModuleImportFailed
          ? 'WASM_MODULE_IMPORT_FAILED'
          : looksLikeModelConfigurationError
            ? 'MODEL_CONFIGURATION_INVALID'
            : 'DETECTOR_INITIALIZATION_FAILED',
        wasmModuleImportFailed ? 'WASM' : 'DETECTOR',
        wasmModuleImportFailed
          ? 'Loader modul runtime WASM gagal diambil oleh worker.'
          : looksLikeModelConfigurationError
            ? 'Artefak model diterima, tetapi konfigurasi atau metadata model ditolak.'
            : 'WASM dan model berhasil dimuat, tetapi ObjectDetector gagal diinisialisasi.',
        detail,
      );
      return;
    }

    scope.postMessage({ type: 'ready' });
    return;
  }

  if (data.type === 'frame') {
    try {
      if (!detector) throw new Error('ObjectDetector is not initialized');
      const { bitmap, timestamp } = data;
      const result = detector.detectForVideo(bitmap, timestamp);
      const person = toPersonDetection(
        result.detections,
        bitmap.width,
        bitmap.height,
      );
      bitmap.close();
      scope.postMessage({ type: 'detection', person });
    } catch (error) {
      if (data.bitmap.width) data.bitmap.close();
      reportError(
        'WORKER_RUNTIME_ERROR',
        'WORKER',
        'Pemrosesan frame lokal gagal.',
        error,
      );
    }
  }
};
