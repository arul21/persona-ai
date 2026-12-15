import mongoose from 'mongoose';

const indexes = {
  organizations: [[{ slug: 1 }, { unique: true }]],
  branches: [[{ tenantId: 1, code: 1 }, { unique: true }]],
  kiosks: [[{ tenantId: 1, branchId: 1, kioskCode: 1 }, { unique: true }]],
  ai_personas: [[{ tenantId: 1, personaKey: 1 }, { unique: true }]],
  sessions: [
    [{ tenantId: 1, createdAt: -1 }, {}],
    [{ tenantId: 1, kioskId: 1, status: 1 }, {}],
  ],
  messages: [
    [{ tenantId: 1, sessionId: 1, createdAt: 1 }, {}],
    [
      { tenantId: 1, sessionId: 1, role: 1, idempotencyKey: 1 },
      {
        unique: true,
        partialFilterExpression: { idempotencyKey: { $type: 'string' } },
      },
    ],
  ],
  knowledge_documents: [[{ tenantId: 1, status: 1, updatedAt: -1 }, {}]],
  knowledge_chunks: [
    [{ tenantId: 1, documentId: 1, chunkIndex: 1 }, { unique: true }],
  ],
  service_requests: [[{ tenantId: 1, sessionId: 1, createdAt: -1 }, {}]],
  authentication_events: [[{ tenantId: 1, occurredAt: -1 }, {}]],
  handover_events: [[{ tenantId: 1, sessionId: 1, occurredAt: -1 }, {}]],
  audit_logs: [[{ tenantId: 1, occurredAt: -1 }, {}]],
} as const;

async function ensureIndexes(): Promise<void> {
  const uri = process.env.MONGO;
  if (!uri) throw new Error('MONGO is required');
  await mongoose.connect(uri, { autoIndex: false });
  const database = mongoose.connection.db;
  if (!database)
    throw new Error('MongoDB connection did not select a database');

  for (const [collectionName, collectionIndexes] of Object.entries(indexes)) {
    const collection = database.collection(collectionName);
    if (collectionName !== 'organizations') {
      await collection.createIndex({ tenantId: 1 });
    }
    for (const [keys, options] of collectionIndexes) {
      await collection.createIndex(keys, options);
    }
  }
  await mongoose.disconnect();
}

ensureIndexes().catch(async () => {
  console.error('MongoDB index setup failed');
  await mongoose.disconnect();
  process.exitCode = 1;
});
