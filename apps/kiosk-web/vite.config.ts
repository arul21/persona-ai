import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const modelRevision = '2c3b3e2fc45b9fddf8ef8ad03a63ca874458add6';
const modelUrl = `https://huggingface.co/litert-community/MediaPipe-ObjectDetector-EfficientDet-Lite0/resolve/${modelRevision}/efficientdet_lite0_float32.tflite?download=true`;
const modelSha256 =
  '40338edf5ec70d43e318b0a716a84d4564cd1802759a7a07170c7e43796dbf58';
const expectedModelBytes = 13_836_895;

type ModelProxyError = Error & { code: string; status?: number };

let cachedModel: Buffer | null = null;
let modelLoad: Promise<Buffer> | null = null;

async function fetchVerifiedModel(): Promise<Buffer> {
  if (cachedModel) return cachedModel;
  if (!modelLoad) {
    modelLoad = (async () => {
      let response: Response;
      try {
        response = await fetch(modelUrl, {
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        throw Object.assign(new Error('Model source request failed'), {
          code: 'MODEL_UPSTREAM_FETCH_FAILED',
          status: 502,
        }) satisfies ModelProxyError;
      }

      if (!response.ok) {
        throw Object.assign(
          new Error('Pinned model source returned HTTP error'),
          {
            code: 'MODEL_UPSTREAM_HTTP_ERROR',
            status: response.status,
          },
        ) satisfies ModelProxyError;
      }

      const contentType =
        response.headers.get('content-type')?.toLowerCase() ?? '';
      if (!contentType.includes('application/octet-stream')) {
        throw Object.assign(new Error('Unexpected model source MIME type'), {
          code: 'MODEL_UPSTREAM_INVALID_MIME',
          status: 502,
        }) satisfies ModelProxyError;
      }

      const bytes = Buffer.from(await response.arrayBuffer());
      const checksum = createHash('sha256').update(bytes).digest('hex');
      if (bytes.length !== expectedModelBytes || checksum !== modelSha256) {
        throw Object.assign(new Error('Pinned model integrity check failed'), {
          code: 'MODEL_INTEGRITY_CHECK_FAILED',
          status: 502,
        }) satisfies ModelProxyError;
      }
      cachedModel = bytes;
      return bytes;
    })().catch((error: unknown) => {
      modelLoad = null;
      throw error;
    });
  }
  return modelLoad;
}

function sendJsonError(
  response: ServerResponse,
  status: number,
  code: string,
): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.end(JSON.stringify({ code }));
}

function presenceDevAssetsPlugin(): Plugin {
  return {
    name: 'avbp-presence-dev-assets',
    apply: 'serve',
    configureServer(server) {
      const wasmDirectory = resolve(
        server.config.root,
        'node_modules/@mediapipe/tasks-vision/wasm',
      );
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url ?? '/', 'http://vite.local')
          .pathname;
        const isModel = pathname === '/__dev/presence/model.tflite';
        const wasmMatch = pathname.match(
          /^\/__dev\/presence\/wasm\/(vision_wasm_(?:module_)?internal\.(?:js|wasm))$/,
        );
        if (!isModel && !wasmMatch) {
          next();
          return;
        }

        if (request.method !== 'GET' && request.method !== 'HEAD') {
          sendJsonError(response, 405, 'METHOD_NOT_ALLOWED');
          return;
        }

        if (isModel) {
          void fetchVerifiedModel()
            .then((bytes) => {
              response.statusCode = 200;
              response.setHeader('Content-Type', 'application/octet-stream');
              response.setHeader('Content-Length', bytes.length);
              response.setHeader('Cache-Control', 'public, max-age=3600');
              response.setHeader('X-Content-Type-Options', 'nosniff');
              if (request.method === 'HEAD') response.end();
              else response.end(bytes);
            })
            .catch((error: unknown) => {
              const modelError = error as Partial<ModelProxyError>;
              const code = modelError.code ?? 'MODEL_UPSTREAM_FETCH_FAILED';
              const status = modelError.status ?? 502;
              server.config.logger.error(
                `[presence-assets] ${code} (HTTP ${status})`,
              );
              sendJsonError(response, status, code);
            });
          return;
        }

        const filename = wasmMatch?.[1];
        if (!filename) {
          sendJsonError(response, 404, 'WASM_ASSET_NOT_FOUND');
          return;
        }
        const assetPath = resolve(wasmDirectory, filename);
        try {
          const size = statSync(assetPath).size;
          response.statusCode = 200;
          response.setHeader(
            'Content-Type',
            filename.endsWith('.wasm')
              ? 'application/wasm'
              : 'application/javascript; charset=utf-8',
          );
          response.setHeader('Content-Length', size);
          response.setHeader('Cache-Control', 'public, max-age=3600');
          response.setHeader('X-Content-Type-Options', 'nosniff');
          if (request.method === 'HEAD') response.end();
          else createReadStream(assetPath).pipe(response);
        } catch {
          sendJsonError(response, 404, 'WASM_ASSET_NOT_FOUND');
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), presenceDevAssetsPlugin()],
  envDir: '../..',
  server: {
    proxy: {
      '/v1': 'http://127.0.0.1:3000',
      '/health': 'http://127.0.0.1:3000',
    },
  },
});
