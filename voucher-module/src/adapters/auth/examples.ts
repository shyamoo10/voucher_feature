import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import type { AuthActor } from '../../core/types';
import type { GetUser } from '../http/express';

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64');
}

function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

interface JwtPayload {
  sub?: unknown;
  [claim: string]: unknown;
}

function verifyHs256Jwt(token: string, secret: string): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) return null;

  let header: { alg?: unknown };
  try {
    header = JSON.parse(base64UrlDecode(headerPart).toString('utf8')) as { alg?: unknown };
  } catch {
    return null;
  }
  if (header.alg !== 'HS256') return null;

  const expected = createHmac('sha256', secret)
    .update(`${headerPart}.${payloadPart}`)
    .digest();
  if (!safeEqual(base64UrlDecode(signaturePart), expected)) return null;

  let payload: JwtPayload;
  try {
    payload = JSON.parse(base64UrlDecode(payloadPart).toString('utf8')) as JwtPayload;
  } catch {
    return null;
  }

  if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) return null;
  if (typeof payload.nbf === 'number' && payload.nbf * 1000 > Date.now()) return null;
  return payload;
}

export interface JwtAuthOptions {
  /** Shared secret for HS256 tokens. Replace this with the host's own verifier. */
  secret: string;
  /** Claim that marks a user as admin. Defaults to `isAdmin`. */
  adminClaim?: string;
}

/**
 * EXAMPLE ONLY — verifies a bearer JWT with HMAC-SHA256 and Node crypto.
 * If your backend already verifies tokens (passport, jose, jsonwebtoken,
 * a gateway header, ...), write the equivalent four-line function instead.
 */
export function createJwtAuth(options: JwtAuthOptions): GetUser {
  const adminClaim = options.adminClaim ?? 'isAdmin';
  return (req: Request): AuthActor | null => {
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
    const payload = verifyHs256Jwt(header.slice('Bearer '.length).trim(), options.secret);
    if (!payload || typeof payload.sub !== 'string' || payload.sub.length === 0) return null;
    return { userId: payload.sub, isAdmin: payload[adminClaim] === true };
  };
}

export interface SessionShape {
  userId?: string;
  isAdmin?: boolean;
  user?: { id?: string; isAdmin?: boolean };
}

export interface SessionAuthOptions {
  /** Read the host's session, e.g. from `req.session`, a cookie or Redis. */
  getSession: (req: Request) => SessionShape | null | Promise<SessionShape | null>;
}

/** EXAMPLE ONLY — adapt the body of getSession to your session library. */
export function createSessionAuth(options: SessionAuthOptions): GetUser {
  return async (req: Request): Promise<AuthActor | null> => {
    const session = await options.getSession(req);
    if (!session) return null;
    const userId = session.userId ?? session.user?.id;
    if (!userId) return null;
    return {
      userId,
      isAdmin: session.isAdmin === true || session.user?.isAdmin === true,
    };
  };
}

export interface ApiKeyAuthOptions {
  keys: Array<{ key: string; userId: string; isAdmin?: boolean }>;
  /** Defaults to `x-api-key`. */
  headerName?: string;
}

/** EXAMPLE ONLY — constant-time API key lookup for server-to-server calls. */
export function createApiKeyAuth(options: ApiKeyAuthOptions): GetUser {
  const headerName = (options.headerName ?? 'x-api-key').toLowerCase();
  return (req: Request): AuthActor | null => {
    const raw = req.headers[headerName];
    const provided = Array.isArray(raw) ? raw[0] : raw;
    if (typeof provided !== 'string' || provided.length === 0) return null;

    const providedBuffer = Buffer.from(provided);
    let match: ApiKeyAuthOptions['keys'][number] | null = null;
    for (const candidate of options.keys) {
      if (safeEqual(Buffer.from(candidate.key), providedBuffer)) match = candidate;
    }
    if (!match) return null;
    return { userId: match.userId, isAdmin: match.isAdmin === true };
  };
}
