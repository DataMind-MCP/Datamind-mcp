/**
 * Keyring for the LLM provider credential cipher (AI_PROVIDER_MANAGEMENT.md section 5).
 *
 * LLM_CREDENTIALS_KEYS = comma-separated `<keyVersion>:<base64 of 32 random bytes>`;
 * the first entry is the current (encrypting) key, the others only decrypt
 * during a rotation. Pure: no I/O. Error messages name the variable and the
 * entry position, never a value.
 *
 * The key bytes live in a closure: they are not enumerable properties, so a
 * config dump, JSON.stringify or a logger sees only the key versions.
 */
export const CREDENTIAL_KEYS_ENV = 'LLM_CREDENTIALS_KEYS';
export const CREDENTIAL_KEY_BYTES = 32;
export const KEY_VERSION_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;
/** Standard base64 with padding; the decoded length is checked separately. */
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export interface CredentialKeyring {
  /** Version of the key new ciphertexts are sealed with (the first entry). */
  readonly currentVersion: string;
  /** Every configured version, current first. */
  readonly versions: readonly string[];
  /** A copy of the key for `version`, or undefined when it is not configured. */
  keyFor(version: string): Buffer | undefined;
}

export interface KeyringEntry {
  readonly version: string;
  /** The base64 text as configured (used only for the distinct-secret check). */
  readonly encoded: string;
  readonly key: Buffer;
}

export type KeyringParseResult =
  | { readonly ok: true; readonly entries: readonly KeyringEntry[] }
  | { readonly ok: false; readonly message: string };

const fail = (message: string): KeyringParseResult => ({ ok: false, message: `${CREDENTIAL_KEYS_ENV} ${message}` });

/** Parses and validates the raw variable. Never echoes any part of the value. */
export function parseCredentialKeys(raw: string): KeyringParseResult {
  const parts = raw.split(',').map((part) => part.trim());
  if (parts.length === 0 || parts.every((part) => part === '')) return fail('must contain at least one <keyVersion>:<base64 key> entry');
  const entries: KeyringEntry[] = [];
  const seen = new Set<string>();
  for (const [index, part] of parts.entries()) {
    const position = `entry ${index + 1}`;
    const colon = part.indexOf(':');
    if (colon < 0) return fail(`${position} must look like <keyVersion>:<base64 key>`);
    const version = part.slice(0, colon).trim();
    const encoded = part.slice(colon + 1).trim();
    if (!KEY_VERSION_PATTERN.test(version)) {
      return fail(`${position} has an invalid key version (1-32 characters of A-Z a-z 0-9 _ -)`);
    }
    if (seen.has(version)) return fail(`${position} repeats a key version; versions must be unique`);
    seen.add(version);
    if (!BASE64_PATTERN.test(encoded)) return fail(`${position} key must be standard base64`);
    const key = Buffer.from(encoded, 'base64');
    if (key.length !== CREDENTIAL_KEY_BYTES || key.toString('base64') !== encoded) {
      return fail(`${position} key must be the base64 of exactly ${CREDENTIAL_KEY_BYTES} bytes`);
    }
    entries.push({ version, encoded, key });
  }
  return { ok: true, entries };
}

/**
 * True when the variable, or any entry's key text or key bytes, equals one of
 * the other secrets (JWT secrets, internal service secret).
 */
export function reusesOtherSecret(raw: string, entries: readonly KeyringEntry[], otherSecrets: readonly (string | undefined)[]): boolean {
  const others = otherSecrets.filter((secret): secret is string => typeof secret === 'string' && secret.length > 0);
  return others.some((secret) => {
    if (raw.trim() === secret) return true;
    const secretBytes = Buffer.from(secret, 'utf8');
    return entries.some((entry) => entry.encoded === secret || entry.key.equals(secretBytes));
  });
}

/** Builds the keyring; the buffers are copied and held only in the closure. */
export function createCredentialKeyring(entries: readonly KeyringEntry[]): CredentialKeyring {
  if (entries.length === 0) throw new Error(`${CREDENTIAL_KEYS_ENV} has no keys`);
  const keys = new Map(entries.map((entry) => [entry.version, Buffer.from(entry.key)] as const));
  const versions = Object.freeze(entries.map((entry) => entry.version));
  const keyring: CredentialKeyring = {
    currentVersion: versions[0]!,
    versions,
    keyFor: (version) => {
      const key = keys.get(version);
      return key ? Buffer.from(key) : undefined;
    },
  };
  // A dump shows the versions only.
  Object.defineProperty(keyring, 'toJSON', { value: () => ({ currentVersion: keyring.currentVersion, versions }), enumerable: false });
  return Object.freeze(keyring);
}

/** Convenience for scripts and tests: parse + build, throwing a value-free error. */
export function keyringFromEnvValue(raw: string): CredentialKeyring {
  const parsed = parseCredentialKeys(raw);
  if (!parsed.ok) throw new Error(parsed.message);
  return createCredentialKeyring(parsed.entries);
}
