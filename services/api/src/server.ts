import { createApp } from './app.js';
import { connectDatabase } from './db/connection.js';
import { MessageModel, SessionModel } from './db/models.js';
import {
  MessageRepository,
  SessionRepository,
} from './db/conversation-repositories.js';
import { AiClient } from './services/ai-client.js';

const port = Number(process.env.API_PORT ?? 3000);
const tenantSecret = process.env.TENANT_CONTEXT_SECRET;
const aiToken = process.env.AI_SERVICE_TOKEN;
const configuredOrigins = process.env.KIOSK_ALLOWED_ORIGINS?.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
if (!tenantSecret || tenantSecret.length < 32)
  throw new Error('TENANT_CONTEXT_SECRET must contain at least 32 characters');
if (!aiToken || aiToken.length < 32)
  throw new Error('AI_SERVICE_TOKEN must contain at least 32 characters');
await connectDatabase();
const app = createApp({
  sessions: new SessionRepository(SessionModel),
  messages: new MessageRepository(MessageModel),
  ai: new AiClient(
    process.env.AI_SERVICE_URL ?? 'http://127.0.0.1:8000',
    aiToken,
  ),
  tenantSecret,
  ...(configuredOrigins?.length ? { allowedOrigins: configuredOrigins } : {}),
});
app.listen(port, '0.0.0.0', () => console.info(`API listening on ${port}`));
