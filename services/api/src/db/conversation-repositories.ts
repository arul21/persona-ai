import type { Model } from 'mongoose';
import { TenantRepository } from './tenant-repository.js';
import type { MessageRecord, SessionRecord } from './models.js';

export class SessionRepository extends TenantRepository<SessionRecord> {
  constructor(model: Model<SessionRecord>) {
    super(model);
  }

  findActive(tenantId: string, sessionId: string) {
    if (!tenantId || !tenantId.trim()) throw new Error('tenantId is required');
    return this.model.findOne({
      _id: sessionId,
      tenantId,
      status: 'active',
      expiresAt: { $gt: new Date() },
    });
  }

  createSession(tenantId: string, expiresAt: Date) {
    if (!tenantId || !tenantId.trim()) throw new Error('tenantId is required');
    return this.model.create({ tenantId, status: 'active', expiresAt });
  }
}

export class MessageRepository extends TenantRepository<MessageRecord> {
  constructor(model: Model<MessageRecord>) {
    super(model);
  }

  findByIdempotencyKey(tenantId: string, sessionId: string, key: string) {
    if (!tenantId || !tenantId.trim()) throw new Error('tenantId is required');
    return this.model.findOne({ tenantId, sessionId, idempotencyKey: key });
  }

  findAssistantByIdempotencyKey(
    tenantId: string,
    sessionId: string,
    key: string,
  ) {
    if (!tenantId || !tenantId.trim()) throw new Error('tenantId is required');
    return this.model.findOne({
      tenantId,
      sessionId,
      idempotencyKey: key,
      role: 'assistant',
    });
  }

  createMessage(input: MessageRecord) {
    if (!input.tenantId || !input.tenantId.trim())
      throw new Error('tenantId is required');
    return this.model.create(input);
  }
}
