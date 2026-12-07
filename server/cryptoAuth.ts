import crypto from 'crypto';
import type { UserRole } from '../src/types/mess.ts';

// Runtime-generated fallback secret when MESS_SESSION_SECRET is not set in env
const RUNTIME_FALLBACK_SECRET = crypto.randomBytes(32);

function getSigningKey(): Buffer {
  const envSecret = process.env.MESS_SESSION_SECRET;
  if (envSecret && envSecret.trim().length >= 16) {
    return crypto.createHash('sha256').update(envSecret.trim()).digest();
  }
  return RUNTIME_FALLBACK_SECRET;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash || !storedHash.startsWith('scrypt:')) {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 3) {
    return false;
  }
  const [, salt, hexKey] = parts;
  if (!salt || !hexKey) {
    return false;
  }
  const expectedBuf = Buffer.from(hexKey, 'hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  if (derived.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function hashOneTimeToken(token: string): string {
  return crypto.createHash('sha256').update(token.trim().toUpperCase()).digest('hex');
}

export function generateOneTimeResetCode(): string {
  return crypto.randomBytes(5).toString('hex').toUpperCase();
}

export interface SignedSessionPayload {
  jti: string;
  username: string;
  role: UserRole;
  iat: number;
  lastActiveAt: number;
  expiresAt: number;
}

const revokedJtis = new Map<string, number>();
const userRevokedBefore = new Map<string, number>();
const userLatestIssuedAt = new Map<string, number>();

function pruneRevokedTokens() {
  const now = Date.now();
  for (const [jti, exp] of revokedJtis.entries()) {
    if (exp <= now) {
      revokedJtis.delete(jti);
    }
  }
}

export function signSessionToken(
  username: string,
  role: UserRole,
  ttlMinutes: number
): { token: string; expiresAt: number } {
  const revokedCutoff = userRevokedBefore.get(username) || 0;
  const latestIssued = userLatestIssuedAt.get(username) || 0;
  const now = Math.max(Date.now(), revokedCutoff + 1, latestIssued + 1);
  userLatestIssuedAt.set(username, now);

  const safeTtlMs = Math.max(5, Math.min(ttlMinutes || 480, 1440)) * 60 * 1000;
  const expiresAt = Date.now() + safeTtlMs;
  const payload: SignedSessionPayload = {
    jti: crypto.randomUUID(),
    username,
    role,
    iat: now,
    lastActiveAt: now,
    expiresAt,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');
  return {
    token: `${encodedPayload}.${signature}`,
    expiresAt,
  };
}

export function verifySessionToken(token: string | undefined): SignedSessionPayload | null {
  if (!token || typeof token !== 'string') {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) {
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(encodedPayload)
    .digest('base64url');

  const sigBufA = Buffer.from(providedSig, 'utf8');
  const sigBufB = Buffer.from(expectedSig, 'utf8');
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as SignedSessionPayload;
    if (!parsed || !parsed.username || !parsed.role || !parsed.expiresAt || !parsed.jti) {
      return null;
    }
    if (Date.now() > parsed.expiresAt) {
      return null;
    }
    pruneRevokedTokens();
    if (revokedJtis.has(parsed.jti)) {
      return null;
    }
    const revokedBefore = userRevokedBefore.get(parsed.username);
    if (revokedBefore && parsed.iat <= revokedBefore) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string | undefined): void {
  const parsed = verifySessionToken(token);
  if (parsed) {
    revokedJtis.set(parsed.jti, parsed.expiresAt);
  }
}

export function revokeAllUserSessions(username: string): void {
  if (username) {
    const latestIssued = userLatestIssuedAt.get(username) || 0;
    const prevRevoked = userRevokedBefore.get(username) || 0;
    userRevokedBefore.set(username, Math.max(Date.now(), latestIssued, prevRevoked));
  }
}

interface AttemptRecord {
  count: number;
  windowStart: number;
  lockedUntil: number;
}

const attemptMap = new Map<string, AttemptRecord>();

export function checkLoginThrottle(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const rec = attemptMap.get(key);
  if (!rec) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (rec.lockedUntil > now) {
    return { allowed: false, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  if (now - rec.windowStart > 15 * 60 * 1000) {
    attemptMap.delete(key);
    return { allowed: true, retryAfterSec: 0 };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordLoginFailure(
  key: string,
  maxAttempts = 5,
  lockMinutes = 15
): {
  locked: boolean;
  attemptsRemaining: number;
  retryAfterSec: number;
} {
  const now = Date.now();
  const lockMs = Math.max(1, lockMinutes) * 60 * 1000;
  let rec = attemptMap.get(key);
  if (!rec || now - rec.windowStart > 15 * 60 * 1000) {
    rec = { count: 0, windowStart: now, lockedUntil: 0 };
  }
  rec.count += 1;
  if (rec.count >= maxAttempts) {
    rec.lockedUntil = now + lockMs;
    attemptMap.set(key, rec);
    return { locked: true, attemptsRemaining: 0, retryAfterSec: Math.ceil(lockMs / 1000) };
  }
  attemptMap.set(key, rec);
  return {
    locked: false,
    attemptsRemaining: Math.max(0, maxAttempts - rec.count),
    retryAfterSec: 0,
  };
}

export function clearLoginFailures(key: string): void {
  attemptMap.delete(key);
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 10) {
    return 'Password must be at least 10 characters long.';
  }
  if (password.length > 128) {
    return 'Password must be 128 characters or fewer.';
  }
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /\d/.test(password);
  if (!hasUpper || !hasLower || !hasDigit) {
    return 'Password must include uppercase, lowercase, and numeric characters.';
  }
  return null;
}

export function normalizeLoginId(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

export function generateUniqueLoginId(baseName: string, existingLoginIds: Set<string>): string {
  const cleanBase =
    String(baseName || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 14) || 'USER';
  for (let i = 1; i <= 999; i++) {
    const suffix = String(i).padStart(3, '0');
    const candidate = `${cleanBase}${suffix}`;
    if (!existingLoginIds.has(candidate)) {
      return candidate;
    }
  }
  return `${cleanBase}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

export function generateStrongTempPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%&*!?';
  const all = upper + lower + digits + symbols;

  const chars: string[] = [
    upper[crypto.randomInt(upper.length)],
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];

  const targetLen = Math.max(10, Math.min(length, 24));
  while (chars.length < targetLen) {
    chars.push(all[crypto.randomInt(all.length)]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}
