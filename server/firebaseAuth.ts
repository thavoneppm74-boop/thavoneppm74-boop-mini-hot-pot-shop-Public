import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { IncomingMessage } from 'http';
import type { NextFunction, Request, Response } from 'express';

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
}

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache | null = null;
let cachedConfigProjectId: string | null = null;

function readConfigProjectId(): string {
  if (cachedConfigProjectId !== null) return cachedConfigProjectId;
  const candidates = [
    path.join(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '..', 'firebase-applet-config.json'),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { projectId?: string };
        cachedConfigProjectId = (parsed.projectId || '').trim();
        return cachedConfigProjectId;
      }
    } catch {
      // Ignore unreadable config file and try next candidate
    }
  }
  cachedConfigProjectId = '';
  return cachedConfigProjectId;
}

export function getFirebaseProjectId(): string {
  return (process.env.FIREBASE_PROJECT_ID || readConfigProjectId() || '').trim();
}

export function isFirebaseAuthRequired(): boolean {
  const flag = (process.env.REQUIRE_FIREBASE_AUTH || '').trim().toLowerCase();
  return flag === 'true' || flag === '1' || flag === 'yes';
}

export function getAuthMode(): 'firebase-required' | 'firebase-optional' {
  return isFirebaseAuthRequired() ? 'firebase-required' : 'firebase-optional';
}

function base64UrlDecode(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }
  const resp = await fetch(FIREBASE_CERTS_URL, { method: 'GET' });
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase public keys (HTTP ${resp.status})`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) : 3600;
  certCache = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser> {
  const projectId = getFirebaseProjectId();
  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID is not configured on backend');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid Firebase ID token algorithm or key ID');
  }

  let certs = await fetchGooglePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await fetchGooglePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new Error('Unknown Firebase ID token signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = base64UrlDecode(signatureB64);
  if (!verifier.verify(cert, signature)) {
    throw new Error('Invalid Firebase ID token signature');
  }

  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId) {
    throw new Error('Firebase ID token audience mismatch');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Firebase ID token issuer mismatch');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Firebase ID token missing valid subject');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase ID token expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Firebase ID token issued-at time is invalid');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: payload.email_verified,
    name: payload.name,
  };
}

export function extractBearerToken(req: Pick<Request, 'headers'>): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    return token || null;
  }
  return null;
}

function extractFirstHeaderValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value.split(',')[0]?.trim() || undefined;
  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0].split(',')[0]?.trim() || undefined;
  }
  return undefined;
}

export function isAllowedOriginHeader(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  forwardedHostHeader?: string | string[] | undefined
): boolean {
  if (!originHeader) return true;
  try {
    const originUrl = new URL(originHeader);
    const originHost = originUrl.host.toLowerCase();
    if (hostHeader && originHost === hostHeader.toLowerCase()) {
      return true;
    }
    const forwardedHost = extractFirstHeaderValue(forwardedHostHeader);
    if (forwardedHost && originHost === forwardedHost.toLowerCase()) {
      return true;
    }
    if (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1') {
      return true;
    }
    const extraAllowed = (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (extraAllowed.includes(originUrl.origin.toLowerCase())) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface AuthedRequest extends Request {
  firebaseUser?: VerifiedFirebaseUser;
}

/**
 * Express middleware verifying Firebase ID tokens on protected voice/AI routes.
 * - When REQUIRE_FIREBASE_AUTH=true, valid Bearer token is strictly required (401 otherwise).
 * - Otherwise, if a Bearer token IS supplied it is still verified; unauthenticated local/preview calls proceed.
 */
export function firebaseVoiceAuthMiddleware(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);
  if (!token) {
    if (isFirebaseAuthRequired()) {
      res.status(401).json({
        error: 'ກະລຸນາເຂົ້າສູ່ລະບົບ Firebase ກ່ອນໃຊ້ຜູ້ຊ່ວຍສຽງ',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    next();
    return;
  }

  verifyFirebaseIdToken(token)
    .then((user) => {
      req.firebaseUser = user;
      next();
    })
    .catch((err) => {
      if (isFirebaseAuthRequired()) {
        res.status(401).json({
          error: 'ສິດການເຂົ້າໃຊ້ໝົດອາຍຸ ຫຼື ບໍ່ຖືກຕ້ອງ — ກະລຸນາເຂົ້າສູ່ລະບົບໃໝ່',
          code: 'INVALID_ID_TOKEN',
          detail: err instanceof Error ? err.message : undefined,
        });
        return;
      }
      // Local Electron / optional-auth mode: do not block offline POS voice commands when
      // FIREBASE_PROJECT_ID is absent or the machine is temporarily offline / token expired.
      console.warn(
        '[firebaseAuth] Optional-mode token check skipped:',
        err instanceof Error ? err.message : String(err)
      );
      next();
    });
}

export async function authenticateWsUpgrade(
  req: IncomingMessage
): Promise<{ ok: true; user?: VerifiedFirebaseUser } | { ok: false; code: number; reason: string }> {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : undefined;
  const forwardedHostHeader = req.headers['x-forwarded-host'];
  if (!isAllowedOriginHeader(originHeader, hostHeader, forwardedHostHeader)) {
    return { ok: false, code: 403, reason: 'Origin not allowed' };
  }

  const reqUrl = new URL(req.url || '/api/live-voice', 'http://localhost');
  const queryToken = reqUrl.searchParams.get('token')?.trim() || '';
  const bearerToken = extractBearerToken({ headers: req.headers });
  const token = bearerToken || queryToken;

  if (!token) {
    if (isFirebaseAuthRequired()) {
      return { ok: false, code: 401, reason: 'Firebase ID token required' };
    }
    return { ok: true };
  }

  try {
    const user = await verifyFirebaseIdToken(token);
    return { ok: true, user };
  } catch (err) {
    if (isFirebaseAuthRequired()) {
      return {
        ok: false,
        code: 401,
        reason: err instanceof Error ? err.message : 'Invalid Firebase ID token',
      };
    }
    console.warn(
      '[firebaseAuth] Optional-mode WS token check skipped:',
      err instanceof Error ? err.message : String(err)
    );
    return { ok: true };
  }
}
