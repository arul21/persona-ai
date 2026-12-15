import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler } from 'express';
import { AiServiceError } from './services/ai-client.js';
import { tenantContext } from './security/tenant-context.js';
import type { MessageRecord, SessionRecord } from './db/models.js';

interface SessionStore {
  createSession(
    tenantId: string,
    expiresAt: Date,
  ): Promise<{ _id: unknown; expiresAt: Date }>;
  findActive(
    tenantId: string,
    sessionId: string,
  ): Promise<SessionRecord | null>;
}

interface MessageStore {
  findByIdempotencyKey(
    tenantId: string,
    sessionId: string,
    key: string,
  ): Promise<MessageRecord | null>;
  findAssistantByIdempotencyKey(
    tenantId: string,
    sessionId: string,
    key: string,
  ): Promise<MessageRecord | null>;
  createMessage(input: MessageRecord): Promise<unknown>;
}

interface AiResponder {
  respond(input: {
    tenantId: string;
    sessionId: string;
    content: string;
    idempotencyKey: string;
    correlationId: string;
  }): Promise<{ reply: string; correlationId: string }>;
}

export interface AppDependencies {
  sessions: SessionStore;
  messages: MessageStore;
  ai: AiResponder;
  tenantSecret: string;
  allowedOrigins?: string[];
}

export function createApp(deps: AppDependencies) {
  const app = express();
  app.disable('x-powered-by');
  const allowedOrigins = new Set(
    deps.allowedOrigins ?? ['http://localhost:5173', 'http://127.0.0.1:5173'],
  );
  app.use((request, response, next) => {
    const origin = request.header('origin');
    if (origin && allowedOrigins.has(origin)) {
      response.setHeader('access-control-allow-origin', origin);
      response.setHeader('vary', 'Origin');
      response.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
      response.setHeader(
        'access-control-allow-headers',
        'Authorization, Content-Type, Idempotency-Key, X-Correlation-ID',
      );
    }
    if (request.method === 'OPTIONS') {
      response.sendStatus(origin && allowedOrigins.has(origin) ? 204 : 403);
      return;
    }
    next();
  });
  app.use((request, response, next) => {
    const incoming = request.header('x-correlation-id') ?? '';
    request.correlationId = /^[A-Za-z0-9._:-]{1,128}$/.test(incoming)
      ? incoming
      : randomUUID();
    response.setHeader('x-correlation-id', request.correlationId);
    next();
  });
  app.use(express.json({ limit: '16kb' }));
  app.get('/health', (_request, response) =>
    response.json({ status: 'ok', service: 'api' }),
  );

  const tenantAuth = tenantContext(deps.tenantSecret);
  app.post('/v1/sessions', tenantAuth, async (request, response, next) => {
    try {
      const tenantId = request.tenantId;
      if (!tenantId)
        return response.status(401).json({
          error: {
            code: 'UNAUTHORIZED',
            message: 'Valid tenant context required',
          },
        });
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      const session = await deps.sessions.createSession(tenantId, expiresAt);
      return response.status(201).json({
        sessionId: String(session._id),
        expiresAt: expiresAt.toISOString(),
      });
    } catch (error) {
      return next(error);
    }
  });

  app.post(
    '/v1/sessions/:sessionId/messages',
    tenantAuth,
    async (request, response, next) => {
      try {
        const tenantId = request.tenantId;
        const { sessionId } = request.params;
        const content: unknown = request.body?.content;
        const key = request.header('idempotency-key') ?? '';
        if (!tenantId)
          return response.status(401).json({
            error: {
              code: 'UNAUTHORIZED',
              message: 'Valid tenant context required',
            },
          });
        if (
          typeof content !== 'string' ||
          content.trim().length < 1 ||
          content.length > 4000
        ) {
          return response.status(400).json({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'content must contain 1 to 4000 characters',
            },
          });
        }
        if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) {
          return response.status(400).json({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'A valid Idempotency-Key is required',
            },
          });
        }
        const session = await deps.sessions.findActive(tenantId, sessionId);
        if (!session)
          return response.status(404).json({
            error: {
              code: 'SESSION_NOT_FOUND',
              message: 'Session is unavailable',
            },
          });

        const previous = await deps.messages.findByIdempotencyKey(
          tenantId,
          sessionId,
          key,
        );
        if (previous) {
          const previousReply =
            await deps.messages.findAssistantByIdempotencyKey(
              tenantId,
              sessionId,
              key,
            );
          if (previousReply)
            return response.json({
              reply: previousReply.content,
              correlationId: previousReply.correlationId,
            });
        } else {
          await deps.messages.createMessage({
            tenantId,
            sessionId,
            role: 'customer',
            content: content.trim(),
            correlationId: request.correlationId!,
            idempotencyKey: key,
            createdAt: new Date(),
          });
        }

        const result = await deps.ai.respond({
          tenantId,
          sessionId,
          content: content.trim(),
          idempotencyKey: key,
          correlationId: request.correlationId!,
        });
        await deps.messages.createMessage({
          tenantId,
          sessionId,
          role: 'assistant',
          content: result.reply,
          correlationId: result.correlationId,
          idempotencyKey: key,
          createdAt: new Date(),
        });
        return response.status(200).json(result);
      } catch (error) {
        return next(error);
      }
    },
  );

  const errors: ErrorRequestHandler = (
    error: unknown,
    request,
    response,
    _next,
  ) => {
    void _next;
    if (error instanceof SyntaxError && 'status' in error) {
      response.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid JSON request',
          correlationId: request.correlationId,
        },
      });
      return;
    }
    const status = error instanceof AiServiceError ? 503 : 500;
    const code =
      error instanceof AiServiceError ? 'AI_UNAVAILABLE' : 'INTERNAL_ERROR';
    response.status(status).json({
      error: {
        code,
        message:
          status === 503 ? 'AI service unavailable' : 'Internal server error',
        correlationId: request.correlationId,
      },
    });
  };
  app.use(errors);
  return app;
}
