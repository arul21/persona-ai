import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface TenantClaims {
  tenantId: string;
  exp: number;
}

export function signTenantToken(claims: TenantClaims, secret: string): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = createHmac('sha256', secret)
    .update(payload)
    .digest('base64url');
  return `${payload}.${signature}`;
}

export function verifyTenantToken(
  token: string,
  secret: string,
): TenantClaims | null {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const expected = createHmac('sha256', secret).update(payload).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (
    expected.length !== provided.length ||
    !timingSafeEqual(expected, provided)
  )
    return null;
  try {
    const claims = JSON.parse(
      Buffer.from(payload, 'base64url').toString(),
    ) as TenantClaims;
    if (
      typeof claims.tenantId !== 'string' ||
      claims.tenantId.length < 1 ||
      claims.tenantId.length > 128 ||
      !Number.isInteger(claims.exp) ||
      claims.exp <= Math.floor(Date.now() / 1000)
    )
      return null;
    return claims;
  } catch {
    return null;
  }
}

export function tenantContext(secret: string) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const authorization = request.header('authorization') ?? '';
    const token = authorization.startsWith('Bearer ')
      ? authorization.slice(7)
      : '';
    const claims = token ? verifyTenantToken(token, secret) : null;
    if (!claims) {
      response.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Valid tenant context required',
        },
      });
      return;
    }
    request.tenantId = claims.tenantId;
    next();
  };
}
