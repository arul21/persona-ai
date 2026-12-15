import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import type { Model } from 'mongoose';
import { createApp } from '../src/app.js';
import type { AppDependencies } from '../src/app.js';
import type { MessageRecord, SessionRecord } from '../src/db/models.js';
import {
  MessageRepository,
  SessionRepository,
} from '../src/db/conversation-repositories.js';
import { TenantRepository } from '../src/db/tenant-repository.js';
import { signTenantToken } from '../src/security/tenant-context.js';
import { AiClient, AiServiceError } from '../src/services/ai-client.js';

const tenantSecret = 'test-tenant-context-secret-which-is-long-enough';
const now = new Date();

function claims(tenantId: string) {
  return `Bearer ${signTenantToken({ tenantId, exp: Math.floor(Date.now() / 1000) + 60 }, tenantSecret)}`;
}

function fixtures(overrides: Partial<AppDependencies> = {}) {
  const sessions = new Map<string, SessionRecord>([
    [
      'session-a',
      {
        tenantId: 'tenant-a',
        status: 'active',
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: now,
        updatedAt: now,
      },
    ],
    [
      'session-b',
      {
        tenantId: 'tenant-b',
        status: 'active',
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);
  const messages: MessageRecord[] = [];
  const deps: AppDependencies = {
    tenantSecret,
    sessions: {
      async createSession(tenantId, expiresAt) {
        const _id = `new-${sessions.size}`;
        sessions.set(_id, {
          tenantId,
          status: 'active',
          expiresAt,
          createdAt: now,
          updatedAt: now,
        });
        return { _id, expiresAt };
      },
      async findActive(tenantId, id) {
        const session = sessions.get(id);
        return session?.tenantId === tenantId &&
          session.status === 'active' &&
          session.expiresAt > new Date()
          ? session
          : null;
      },
    },
    messages: {
      async findByIdempotencyKey(tenantId, sessionId, key) {
        return (
          messages.find(
            (x) =>
              x.tenantId === tenantId &&
              x.sessionId === sessionId &&
              x.idempotencyKey === key,
          ) ?? null
        );
      },
      async findAssistantByIdempotencyKey(tenantId, sessionId, key) {
        return (
          messages.find(
            (x) =>
              x.tenantId === tenantId &&
              x.sessionId === sessionId &&
              x.idempotencyKey === key &&
              x.role === 'assistant',
          ) ?? null
        );
      },
      async createMessage(message) {
        messages.push(message);
      },
    },
    ai: {
      async respond(input) {
        return { reply: 'Mock response', correlationId: input.correlationId };
      },
    },
    ...overrides,
  };
  return { deps, sessions, messages };
}

async function withServer(
  deps: AppDependencies,
  run: (base: string) => Promise<void>,
) {
  const server = createApp(deps).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('health endpoint is public and returns service status', async () => {
  const { deps } = fixtures();
  await withServer(deps, async (base) => {
    const response = await fetch(`${base}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok', service: 'api' });
  });
});

test('CORS preflight allows only the configured kiosk origins', async () => {
  const { deps } = fixtures();
  await withServer(deps, async (base) => {
    const allowed = await fetch(`${base}/v1/sessions`, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'POST',
      },
    });
    assert.equal(allowed.status, 204);
    assert.equal(
      allowed.headers.get('access-control-allow-origin'),
      'http://localhost:5173',
    );
    const denied = await fetch(`${base}/v1/sessions`, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://untrusted.invalid',
        'access-control-request-method': 'POST',
      },
    });
    assert.equal(denied.status, 403);
  });
});

test('tenant context rejects missing, invalid, and expired signatures', async () => {
  const { deps } = fixtures();
  await withServer(deps, async (base) => {
    for (const authorization of ['', 'Bearer invalid']) {
      const response = await fetch(`${base}/v1/sessions`, {
        method: 'POST',
        headers: { authorization },
      });
      assert.equal(response.status, 401);
    }
    const expired = signTenantToken(
      { tenantId: 'tenant-a', exp: Math.floor(Date.now() / 1000) - 1 },
      tenantSecret,
    );
    const expiredResponse = await fetch(`${base}/v1/sessions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${expired}` },
    });
    assert.equal(expiredResponse.status, 401);
  });
});

test('unexpected repository errors return safe structured responses', async () => {
  const { deps } = fixtures({
    sessions: {
      async createSession() {
        throw new Error('private database detail');
      },
      async findActive() {
        return null;
      },
    } as never,
  });
  await withServer(deps, async (base) => {
    const response = await fetch(`${base}/v1/sessions`, {
      method: 'POST',
      headers: { authorization: claims('tenant-a') },
    });
    const body = await response.text();
    assert.equal(response.status, 500);
    assert.ok(body.includes('INTERNAL_ERROR'));
    assert.ok(!body.includes('private database detail'));
  });
});

test('conversation validates content and idempotency keys', async () => {
  const { deps } = fixtures();
  await withServer(deps, async (base) => {
    const response = await fetch(`${base}/v1/sessions/session-a/messages`, {
      method: 'POST',
      headers: {
        authorization: claims('tenant-a'),
        'content-type': 'application/json',
        'idempotency-key': 'short',
      },
      body: JSON.stringify({ content: '   ' }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'VALIDATION_ERROR');
  });
});

test('Tenant A and B access only their own sessions; cross-tenant session returns 404', async () => {
  const { deps } = fixtures();
  await withServer(deps, async (base) => {
    for (const [tenant, session] of [
      ['tenant-a', 'session-a'],
      ['tenant-b', 'session-b'],
    ]) {
      const response = await fetch(`${base}/v1/sessions/${session}/messages`, {
        method: 'POST',
        headers: {
          authorization: claims(tenant),
          'content-type': 'application/json',
          'idempotency-key': `request-${tenant}`,
        },
        body: JSON.stringify({ content: 'Halo' }),
      });
      assert.equal(response.status, 200);
    }
    const cross = await fetch(`${base}/v1/sessions/session-b/messages`, {
      method: 'POST',
      headers: {
        authorization: claims('tenant-a'),
        'content-type': 'application/json',
        'idempotency-key': 'request-cross-tenant',
      },
      body: JSON.stringify({ content: 'Halo' }),
    });
    assert.equal(cross.status, 404);
  });
});

test('conversation persists customer and deterministic assistant message once', async () => {
  const { deps, messages } = fixtures();
  await withServer(deps, async (base) => {
    const headers = {
      authorization: claims('tenant-a'),
      'content-type': 'application/json',
      'idempotency-key': 'request-12345678',
      'x-correlation-id': 'corr-test-01',
    };
    const path = `${base}/v1/sessions/session-a/messages`;
    const first = await fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'Halo' }),
    });
    const body = await first.json();
    assert.equal(first.status, 200);
    assert.equal(body.reply, 'Mock response');
    assert.equal(body.correlationId, 'corr-test-01');
    assert.equal(first.headers.get('x-correlation-id'), 'corr-test-01');
    assert.deepEqual(
      messages.map((x) => x.role),
      ['customer', 'assistant'],
    );
    const retry = await fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'Halo' }),
    });
    assert.equal(retry.status, 200);
    assert.equal(messages.length, 2);
  });
});

test('AI failure returns a structured safe error and does not expose internals', async () => {
  const { deps, messages } = fixtures({
    ai: {
      async respond() {
        throw new AiServiceError();
      },
    },
  });
  await withServer(deps, async (base) => {
    const response = await fetch(`${base}/v1/sessions/session-a/messages`, {
      method: 'POST',
      headers: {
        authorization: claims('tenant-a'),
        'content-type': 'application/json',
        'idempotency-key': 'request-ai-failure-01',
      },
      body: JSON.stringify({ content: 'Halo' }),
    });
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error.code, 'AI_UNAVAILABLE');
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.role, 'customer');
  });
});

test('expired session is rejected without writing messages', async () => {
  const { deps, sessions, messages } = fixtures();
  sessions.set('expired', {
    tenantId: 'tenant-a',
    status: 'active',
    expiresAt: new Date(Date.now() - 1),
    createdAt: now,
    updatedAt: now,
  });
  await withServer(deps, async (base) => {
    const response = await fetch(`${base}/v1/sessions/expired/messages`, {
      method: 'POST',
      headers: {
        authorization: claims('tenant-a'),
        'content-type': 'application/json',
        'idempotency-key': 'request-expired-01',
      },
      body: JSON.stringify({ content: 'Halo' }),
    });
    assert.equal(response.status, 404);
    assert.equal(messages.length, 0);
  });
});

test('repository scopes reads, updates, and deletes by tenant and rejects missing tenant', async () => {
  const rows = [
    { _id: 'a', tenantId: 'tenant-a' },
    { _id: 'b', tenantId: 'tenant-b' },
  ];
  const model = {
    findOne: async (filter: Record<string, unknown>) =>
      rows.find(
        (x) => x._id === filter._id && x.tenantId === filter.tenantId,
      ) ?? null,
    find: async (filter: Record<string, unknown>) =>
      rows.filter(
        (x) =>
          x.tenantId === filter.tenantId &&
          (!filter._id || x._id === filter._id),
      ),
    findOneAndUpdate: async (filter: Record<string, unknown>) =>
      rows.find(
        (x) => x._id === filter._id && x.tenantId === filter.tenantId,
      ) ?? null,
    findOneAndDelete: async (filter: Record<string, unknown>) =>
      rows.find(
        (x) => x._id === filter._id && x.tenantId === filter.tenantId,
      ) ?? null,
  } as unknown as Model<(typeof rows)[number]>;
  const repository = new TenantRepository(model);
  assert.equal(
    (await repository.findById('tenant-a', 'a'))?.tenantId,
    'tenant-a',
  );
  assert.equal(
    (await repository.findById('tenant-b', 'b'))?.tenantId,
    'tenant-b',
  );
  assert.equal(await repository.findById('tenant-a', 'b'), null);
  assert.equal(
    await repository.updateById('tenant-a', 'b', { $set: { value: 1 } }),
    null,
  );
  assert.equal(await repository.deleteById('tenant-a', 'b'), null);
  assert.deepEqual(
    await repository.findMany('tenant-a', { tenantId: 'tenant-b' } as never),
    [rows[0]],
  );
  assert.throws(() => repository.findById('', 'a'), /tenantId is required/);
  assert.throws(
    () =>
      repository.updateById('tenant-a', 'a', {
        $set: { tenantId: 'tenant-b' },
      } as never),
    /tenantId cannot be changed/,
  );
});

test('session and message repositories include tenant and expiry in their filters', async () => {
  const filters: Record<string, unknown>[] = [];
  const model = {
    findOne: async (filter: Record<string, unknown>) => {
      filters.push(filter);
      return null;
    },
    create: async (document: unknown) => document,
    find: async () => [],
    findOneAndUpdate: async () => null,
    findOneAndDelete: async () => null,
  } as unknown as Model<SessionRecord & MessageRecord>;
  const sessions = new SessionRepository(model as Model<SessionRecord>);
  const messages = new MessageRepository(model as Model<MessageRecord>);
  await sessions.findActive('tenant-a', 'session-a');
  await messages.findByIdempotencyKey(
    'tenant-b',
    'session-b',
    'request-12345678',
  );
  assert.equal(filters[0]?.tenantId, 'tenant-a');
  assert.equal(filters[0]?.status, 'active');
  assert.equal(filters[1]?.tenantId, 'tenant-b');
  assert.equal(filters[1]?.sessionId, 'session-b');
});

test('AI client propagates auth/correlation and retries a transient failure once', async () => {
  let calls = 0;
  const client = new AiClient(
    'http://ai.local',
    'service-token-not-logged',
    async (_url, init) => {
      calls += 1;
      assert.equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer service-token-not-logged',
      );
      assert.equal(
        new Headers(init?.headers).get('x-correlation-id'),
        'corr-123',
      );
      return calls === 1
        ? new Response('', { status: 503 })
        : Response.json({ reply: 'Ok', correlationId: 'corr-123' });
    },
  );
  const result = await client.respond({
    tenantId: 'tenant-a',
    sessionId: 's1',
    content: 'hi',
    idempotencyKey: 'request-12345678',
    correlationId: 'corr-123',
  });
  assert.equal(result.reply, 'Ok');
  assert.equal(calls, 2);
});

test('AI client maps repeated failures to a safe error', async () => {
  const client = new AiClient(
    'http://ai.local',
    'token',
    async () => new Response('', { status: 400 }),
  );
  await assert.rejects(
    () =>
      client.respond({
        tenantId: 'a',
        sessionId: 's',
        content: 'hi',
        idempotencyKey: 'request-12345678',
        correlationId: 'corr',
      }),
    AiServiceError,
  );
});
