import { useState } from 'react';
import { apiClient, type ConversationSession } from './api/client';
import { createMockResponse } from './api/mock-responses';
import {
  ConversationScreen,
  type ChatMessage,
} from './components/ConversationScreen';
import { SessionEndScreen } from './components/SessionEndScreen';
import { WelcomeScreen } from './components/WelcomeScreen';
import { PresenceDevelopmentPage } from './presence/PresenceDevelopmentPage';

type Screen = 'welcome' | 'conversation' | 'ended';
type Mode = 'api' | 'demo';

function assistantGreeting(): ChatMessage {
  return {
    id: crypto.randomUUID(),
    role: 'assistant',
    text: 'Halo, saya AVA. Saya bisa membantu memberikan informasi umum seputar tabungan, kartu debit, kredit, dan layanan cabang. Apa yang ingin Anda ketahui?',
    createdAt: new Date(),
  };
}

export function App() {
  if (import.meta.env.DEV && window.location.pathname === '/dev/presence') {
    return <PresenceDevelopmentPage />;
  }

  return <KioskApp />;
}

function KioskApp() {
  const [screen, setScreen] = useState<Screen>('welcome');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [session, setSession] = useState<ConversationSession | null>(null);
  const [mode, setMode] = useState<Mode>('demo');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryRequest, setRetryRequest] = useState<{
    content: string;
    key: string;
  } | null>(null);
  const [initialDraft, setInitialDraft] = useState('');

  async function startConversation(prompt?: string) {
    setBusy(true);
    setError(null);
    setMessages([]);
    setSession(null);
    setRetryRequest(null);
    setInitialDraft(prompt ?? '');
    try {
      if (apiClient.hasTrustedTenantContext()) {
        const created = await apiClient.createSession();
        setSession(created);
        setMode('api');
      } else {
        setMode('demo');
      }
      setMessages([assistantGreeting()]);
      setScreen('conversation');
    } catch {
      setError(
        'Percakapan belum dapat dimulai. Periksa koneksi layanan lalu coba kembali.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function sendMessage(
    content: string,
    idempotencyKey: string = crypto.randomUUID(),
    retry = false,
  ) {
    if (busy) return;
    setError(null);
    setBusy(true);
    setRetryRequest({ content, key: idempotencyKey });
    if (!retry) {
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: 'customer',
          text: content,
          createdAt: new Date(),
        },
      ]);
    }
    try {
      let reply: string;
      if (mode === 'api' && session) {
        const result = await apiClient.sendMessage(
          session.sessionId,
          content,
          idempotencyKey,
        );
        reply = result.reply;
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 320));
        reply = createMockResponse(content);
      }
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: reply,
          createdAt: new Date(),
        },
      ]);
      setRetryRequest(null);
    } catch {
      setError(
        'Maaf, jawaban belum tersedia. Pesan Anda tersimpan di layar ini; silakan coba lagi.',
      );
    } finally {
      setBusy(false);
    }
  }

  function endConversation() {
    setMessages([]);
    setSession(null);
    setRetryRequest(null);
    setInitialDraft('');
    setError(null);
    setScreen('ended');
  }

  function resetToWelcome() {
    setMessages([]);
    setSession(null);
    setRetryRequest(null);
    setInitialDraft('');
    setError(null);
    setScreen('welcome');
  }

  if (screen === 'ended')
    return <SessionEndScreen onRestart={resetToWelcome} />;
  if (screen === 'conversation') {
    return (
      <ConversationScreen
        messages={messages}
        busy={busy}
        error={error}
        mode={mode}
        initialDraft={initialDraft}
        onSend={(content) => void sendMessage(content)}
        onRetry={() =>
          retryRequest &&
          void sendMessage(retryRequest.content, retryRequest.key, true)
        }
        onEnd={endConversation}
      />
    );
  }
  return (
    <WelcomeScreen
      onStart={(prompt) => void startConversation(prompt)}
      busy={busy}
      error={error}
    />
  );
}
