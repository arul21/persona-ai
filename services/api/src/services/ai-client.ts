export interface AiReply {
  reply: string;
  correlationId: string;
}

export class AiServiceError extends Error {
  constructor() {
    super('AI service is temporarily unavailable');
    this.name = 'AiServiceError';
  }
}

export class AiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 5000,
  ) {}

  async respond(input: {
    tenantId: string;
    sessionId: string;
    content: string;
    idempotencyKey: string;
    correlationId: string;
  }): Promise<AiReply> {
    const { correlationId, ...payload } = input;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(
          new URL('/internal/v1/respond', this.baseUrl),
          {
            method: 'POST',
            headers: {
              authorization: `Bearer ${this.token}`,
              'content-type': 'application/json',
              'x-correlation-id': correlationId,
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(this.timeoutMs),
          },
        );
      } catch {
        if (attempt === 0) continue;
        throw new AiServiceError();
      }
      if (!response.ok) {
        if (response.status >= 500 && attempt === 0) continue;
        throw new AiServiceError();
      }
      try {
        const result = (await response.json()) as AiReply;
        if (
          result.correlationId !== correlationId ||
          typeof result.reply !== 'string'
        )
          throw new AiServiceError();
        return result;
      } catch {
        throw new AiServiceError();
      }
    }
    throw new AiServiceError();
  }
}
