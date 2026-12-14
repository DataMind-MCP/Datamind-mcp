import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// ---------------------------------------------------------------------------
// PII masking
// ---------------------------------------------------------------------------

export const MASK = '[REDACTED]';

/** Exact key names (compared lowercase, without "_" and "-"). */
const SENSITIVE_KEYS = new Set([
  'password',
  'passwd',
  'secret',
  'token',
  'apikey',
  'ssn',
  'socialsecuritynumber',
  'authorization',
  'cookie',
  'privatekey',
  'cardnumber',
  'creditcard',
  'cvv',
  'cvc',
  'pin',
]);
/** Suffixes catch accessToken, refresh_token, clientSecret, dbPassword, x-api-key... */
const SENSITIVE_SUFFIXES = ['password', 'secret', 'token', 'apikey'];

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[_-]/g, '');

export const isSensitiveKey = (key: string): boolean => {
  const normalized = normalizeKey(key);
  return SENSITIVE_KEYS.has(normalized) || SENSITIVE_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
};

const EMAIL_RE = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
/** 13-19 digits, optionally grouped by spaces or dashes. Confirmed with Luhn below. */
const CARD_CANDIDATE_RE = /\b\d(?:[ -]?\d){12,18}\b/g;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
/** +1 555-123-4567, (555) 123 4567, 555.123.4567. ISO dates (2025-01-05) do not match. */
const PHONE_RE = /(?<![\w-])(?:\+\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\w-])/g;

/** Luhn checksum: separates real card numbers from order ids and timestamps. */
function passesLuhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Mask PII inside free text. Order matters: cards before phones (a card contains phone-like runs). */
export function maskPIIInText(text: string): string {
  return text
    .replace(EMAIL_RE, (_match, first: string, domain: string) => `${first}***@${domain}`)
    .replace(CARD_CANDIDATE_RE, (match) => {
      const digits = match.replace(/\D/g, '');
      return passesLuhn(digits) ? `[CARD ****${digits.slice(-4)}]` : match;
    })
    .replace(SSN_RE, '[SSN]')
    .replace(PHONE_RE, '[PHONE]');
}

/**
 * Recursively mask PII before data reaches the LLM or the UI.
 * - values under sensitive keys are replaced entirely;
 * - every other string is scanned for emails, cards, SSNs and phone numbers;
 * - returns a new structure (input untouched); handles cycles and Dates.
 */
export function maskPII(data: unknown, maxDepth = 20): unknown {
  const seen = new WeakMap<object, unknown>();

  const walk = (value: unknown, depth: number): unknown => {
    if (typeof value === 'string') return maskPIIInText(value);
    if (value === null || typeof value !== 'object') return value;
    if (value instanceof Date) return new Date(value.getTime());
    if (depth > maxDepth) return MASK;
    if (seen.has(value)) return seen.get(value);

    if (Array.isArray(value)) {
      const out: unknown[] = [];
      seen.set(value, out);
      for (const item of value) out.push(walk(item, depth + 1));
      return out;
    }

    const out: Record<string, unknown> = {};
    seen.set(value, out);
    for (const key of Object.keys(value)) {
      const child = (value as Record<string, unknown>)[key];
      const masked = isSensitiveKey(key) && child !== null && child !== undefined ? MASK : walk(child, depth + 1);
      Object.defineProperty(out, key, { value: masked, enumerable: true, writable: true, configurable: true });
    }
    return out;
  };

  return walk(data, 0);
}

// ---------------------------------------------------------------------------
// Secret redaction (upstream error text, before it reaches logs or errors)
// ---------------------------------------------------------------------------

/** Credential shapes that commonly appear in provider error bodies and network errors. */
const SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
  // Authorization header values: "Bearer abc...", "Basic abc..."
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${MASK}`],
  // OpenAI / OpenRouter style keys (sk-..., sk-proj-..., sk-or-...)
  [/\bsk-[A-Za-z0-9_-]{8,}/g, MASK],
  // Groq keys
  [/\bgsk_[A-Za-z0-9]{8,}/g, MASK],
  // Google API keys
  [/\bAIza[0-9A-Za-z_-]{20,}/g, MASK],
  // Credentials in query strings: ?key=..., &api_key=..., &access_token=...
  [/([?&](?:api[_-]?key|key|token|access_token)=)[^&\s"']+/gi, `$1${MASK}`],
  // Header or JSON pairs: "authorization": "...", x-api-key: ...
  [/("?(?:authorization|x-api-key|api[_-]?key)"?\s*[:=]\s*"?)[^"\s,}]+/gi, `$1${MASK}`],
];

/**
 * Remove credentials from free text. Known secrets (e.g. the configured API
 * key) are replaced exactly first, then common key/token shapes.
 */
export function redactSecretsInText(text: string, knownSecrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 8) out = out.split(secret).join(MASK);
  }
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

/**
 * Mask a user's question before it leaves the host (LLM provider) or is stored
 * (QuerySession, audit): emails, card numbers, SSNs, phone numbers and
 * credential-shaped strings. The prompt firewall still runs on the original.
 */
export function maskUserQuestion(text: string): string {
  return redactSecretsInText(maskPIIInText(text));
}

// ---------------------------------------------------------------------------
// Timing-safe comparison
// ---------------------------------------------------------------------------

/** Per-process random key: digests are useless outside this process. */
const COMPARE_KEY = randomBytes(32);

/**
 * Constant-time string comparison for secrets (API keys, CSRF tokens, hashes).
 *
 * crypto.timingSafeEqual throws when lengths differ, and an early length
 * check would leak the secret's length. Both inputs are therefore HMAC'd to
 * fixed 32-byte digests first, so the comparison always takes the same time
 * regardless of where or whether the strings differ.
 */
export function timingSafeCompare(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const digestA = createHmac('sha256', COMPARE_KEY).update(a, 'utf8').digest();
  const digestB = createHmac('sha256', COMPARE_KEY).update(b, 'utf8').digest();
  return timingSafeEqual(digestA, digestB);
}
