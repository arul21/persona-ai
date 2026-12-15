import type { Schema } from 'mongoose';

export function tenantPlugin(schema: Schema): void {
  schema.add({ tenantId: { type: String, required: true, index: true } });
  schema.index({ tenantId: 1, createdAt: -1 });
}
