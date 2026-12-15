export interface ConversationSession {
  sessionId: string;
  expiresAt: string;
}

export interface ConversationReply {
  reply: string;
  correlationId: string;
}

interface ApiErrorBody {
  error?: { code?: string; message?: string };
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

const timeoutMs = 8_000;

function headers(correlationId: string): HeadersInit {
  const token = window.AVBP_CONFIG?.tenantToken;
  if (!token) throw new ApiClientError('Token kiosk tepercaya belum tersedia.');
  return {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
    'x-correlation-id': correlationId,
  };
}

async function parseResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ApiErrorBody;
    const friendlyMessage =
      response.status === 401
        ? 'Sesi kiosk belum terverifikasi. Silakan minta bantuan petugas.'
        : response.status === 404
          ? 'Sesi percakapan sudah berakhir. Silakan mulai kembali.'
          : response.status === 503
            ? 'Asisten sedang beristirahat sejenak. Silakan coba lagi.'
            : response.status >= 500
              ? 'Layanan sedang mengalami kendala. Silakan coba kembali.'
              : (body.error?.message ?? 'Permintaan belum dapat diproses.');
    throw new ApiClientError(
      friendlyMessage,
      response.status,
      body.error?.code,
    );
  }
  return (await response.json()) as T;
}

function endpoint(path: string): string {
  const base = import.meta.env.VITE_API_BASE_URL;
  return base ? new URL(path, base).toString() : path;
}

export const apiClient = {
  hasTrustedTenantContext(): boolean {
    return Boolean(window.AVBP_CONFIG?.tenantToken);
  },

  async createSession(): Promise<ConversationSession> {
    const correlationId = crypto.randomUUID();
    try {
      const response = await fetch(endpoint('/v1/sessions'), {
        method: 'POST',
        headers: headers(correlationId),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return await parseResponse<ConversationSession>(response);
    } catch (error) {
      if (error instanceof ApiClientError) throw error;
      throw new ApiClientError(
        'Tidak dapat terhubung ke layanan. Silakan coba kembali.',
      );
    }
  },

  async sendMessage(
    sessionId: string,
    content: string,
    idempotencyKey: string,
  ): Promise<ConversationReply> {
    const correlationId = crypto.randomUUID();
    try {
      const response = await fetch(
        endpoint(`/v1/sessions/${encodeURIComponent(sessionId)}/messages`),
        {
          method: 'POST',
          headers: {
            ...headers(correlationId),
            'idempotency-key': idempotencyKey,
          },
          body: JSON.stringify({ content }),
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      return await parseResponse<ConversationReply>(response);
    } catch (error) {
      if (error instanceof ApiClientError) throw error;
      throw new ApiClientError(
        'Pesan belum terkirim. Periksa koneksi lalu coba lagi.',
      );
    }
  },
};
