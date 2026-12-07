import crypto from 'node:crypto';

/**
 * Generate a collision-free UUID v4 identifier.
 */
export function generateId(): string {
  return crypto.randomUUID();
}

function getSigningSecret(): string {
  return (
    process.env.EPISTEME_SIGNING_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.GEMINI_API_KEY ||
    'episteme-dev-only-signing-key'
  );
}

/**
 * Create a deterministic HMAC-SHA256 verification digest.
 */
export function signVerificationDigest(payload: string): string {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(payload)
    .digest('hex')
    .slice(0, 32)
    .toUpperCase();
}

/**
 * Create a SHA-256 hex digest for reproducible audit manifests.
 */
export function sha256Hex(payload: string, length = 32): string {
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, length);
}
