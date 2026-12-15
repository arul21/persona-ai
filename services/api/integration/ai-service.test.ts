import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { AiClient } from '../src/services/ai-client.js';
import { signTenantToken } from '../src/security/tenant-context.js';

const serviceToken = process.env.AI_SERVICE_TOKEN ?? '';
const tenantSecret = process.env.TENANT_CONTEXT_SECRET ?? '';

test(
  'API conversation reaches the authenticated live AI service and persists both messages in isolated memory',
  { skip: !serviceToken || !tenantSecret },
  async () => {
    const stored: Array<{ role: string; tenantId: string; content: string }> =
      [];
    const session = {
      tenantId: 'integration-tenant',
      status: 'active' as const,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const app = createApp({
      tenantSecret,
      sessions: {
        async createSession() {
          return { _id: 'integration-session', expiresAt: session.expiresAt };
        },
        async findActive(tenantId) {
          return tenantId === session.tenantId ? session : null;
        },
      },
      messages: {
        async findByIdempotencyKey(tenantId, sessionId, key) {
          return (
            (stored.find(
              (m) => m.tenantId === tenantId && m.content === key,
            ) as never) ?? null
          );
        },
        async findAssistantByIdempotencyKey() {
          return null;
        },
        async createMessage(message) {
          stored.push(message);
        },
      },
      ai: new AiClient(
        process.env.AI_SERVICE_URL ?? 'http://127.0.0.1:8000',
        serviceToken,
      ),
    });
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    try {
      const token = signTenantToken(
        { tenantId: session.tenantId, exp: Math.floor(Date.now() / 1000) + 60 },
        tenantSecret,
      );
      const response = await fetch(
        `http://127.0.0.1:${address.port}/v1/sessions/integration-session/messages`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            'idempotency-key': 'integration-request-1234',
            'x-correlation-id': 'integration-correlation-01',
          },
          body: JSON.stringify({
            content: 'Informasi tabungan dalam data demo',
          }),
        },
      );
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.match(body.reply, /simulasi/);
      assert.equal(body.correlationId, 'integration-correlation-01');
      assert.deepEqual(
        stored.map((message) => message.role),
        ['customer', 'assistant'],
      );
      assert.ok(
        stored.every((message) => message.tenantId === session.tenantId),
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
