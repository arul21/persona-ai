import mongoose, { Schema } from 'mongoose';

export interface SessionRecord {
  tenantId: string;
  status: 'active' | 'closed';
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface MessageRecord {
  tenantId: string;
  sessionId: string;
  role: 'customer' | 'assistant';
  content: string;
  correlationId: string;
  idempotencyKey?: string;
  createdAt: Date;
}

const sessionSchema = new Schema<SessionRecord>(
  {
    tenantId: { type: String, required: true },
    status: { type: String, enum: ['active', 'closed'], required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'sessions', timestamps: true, autoIndex: false },
);
sessionSchema.index({ tenantId: 1, _id: 1, status: 1 });

const messageSchema = new Schema<MessageRecord>(
  {
    tenantId: { type: String, required: true },
    sessionId: { type: String, required: true },
    role: { type: String, enum: ['customer', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 4000 },
    correlationId: { type: String, required: true },
    idempotencyKey: { type: String },
  },
  {
    collection: 'messages',
    timestamps: { createdAt: true, updatedAt: false },
    autoIndex: false,
  },
);
messageSchema.index({ tenantId: 1, sessionId: 1, createdAt: 1 });
messageSchema.index(
  { tenantId: 1, sessionId: 1, role: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);

export const SessionModel =
  (mongoose.models.Session as mongoose.Model<SessionRecord> | undefined) ??
  mongoose.model<SessionRecord>('Session', sessionSchema);
export const MessageModel =
  (mongoose.models.Message as mongoose.Model<MessageRecord> | undefined) ??
  mongoose.model<MessageRecord>('Message', messageSchema);
