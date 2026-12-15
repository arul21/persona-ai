declare global {
  namespace Express {
    interface Request {
      tenantId?: string;
      correlationId?: string;
    }
  }
}

export {};
