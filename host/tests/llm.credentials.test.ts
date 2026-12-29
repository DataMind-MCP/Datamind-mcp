/**
 * BYOK persistence, unit level: the LLM_CREDENTIALS_KEYS keyring, the
 * AES-256-GCM credential cipher and the admin audit row validation
 * (docs/architecture/AI_PROVIDER_MANAGEMENT.md section 5). No database.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { dumpSafeConfig, parseEnv, type ConfigIssue } from '../src/infrastructure/config/env.js';
import {
  credentialAad,
  CredentialCipher,
  CredentialDecryptError,
  CredentialKeyUnknownError,
  type SealedCredential,
} from '../src/infrastructure/security/credentialCipher.js';
import {
  createCredentialKeyring,
  keyringFromEnvValue,
  parseCredentialKeys,
} from '../src/infrastructure/security/credentialKeyring.js';
import { toAdminAuditRow } from '../src/repository/adminAudit.repository.js';
import { AdminAuditValidationError } from '../src/domain/interfaces/IAdminAuditRepository.js';
import { BASE_ENV } from './helpers.js';

const { MCP_SERVER_URL: _legacy, ...ENV } = BASE_ENV;
const b64 = (bytes = 32) => randomBytes(bytes).toString('base64');
const API_KEY = 'sk-test-0f9e8d7c6b5a-never-printed';
const ctx = { configId: randomUUID(), provider: 'openai' };

const issuesOf = (source: Record<string, string | undefined>): ConfigIssue[] => {
  const result = parseEnv(source);
  if (result.success) throw new Error('expected validation to fail');
  return [...result.issues];
};

describe('LLM_CREDENTIALS_KEYS keyring parsing', () => {
  it('parses versions in order; the first entry is current; the key bytes are not enumerable', () => {
    const [k1, k2] = [b64(), b64()];
    const keyring = keyringFromEnvValue(` v2:${k2} , v1:${k1}`);
    expect(keyring.currentVersion).toBe('v2');
    expect(keyring.versions).toEqual(['v2', 'v1']);
    expect(keyring.keyFor('v1')?.toString('base64')).toBe(k1);
    expect(keyring.keyFor('v3')).toBeUndefined();
    const visible = JSON.stringify(keyring) + JSON.stringify(Object.entries(keyring));
    expect(visible).not.toContain(k1);
    expect(visible).not.toContain(k2);
    expect(Object.isFrozen(keyring)).toBe(true);
  });

  it.each([
    ['a key of 16 bytes', () => `v1:${b64(16)}`, 'exactly 32 bytes'],
    ['a key of 33 bytes', () => `v1:${b64(33)}`, 'exactly 32 bytes'],
    ['non-base64 text', () => 'v1:not*base64*at*all', 'standard base64'],
    ['a missing colon', () => b64(), 'must look like'],
    ['an empty version', () => `:${b64()}`, 'invalid key version'],
    ['a version with spaces', () => `v 1:${b64()}`, 'invalid key version'],
    ['a version over 32 characters', () => `${'v'.repeat(33)}:${b64()}`, 'invalid key version'],
    ['duplicate versions', () => `v1:${b64()},v1:${b64()}`, 'unique'],
    ['an empty trailing entry', () => `v1:${b64()},`, 'entry 2'],
  ])('refuses %s with a message naming the variable, not the value', (_label, make, fragment) => {
    const raw = make();
    const parsed = parseCredentialKeys(raw);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.message).toContain('LLM_CREDENTIALS_KEYS');
    expect(parsed.message).toContain(fragment);
    for (const part of raw.split(/[,:]/).filter((p) => p.length > 3)) expect(parsed.message).not.toContain(part);
  });

  it('env: optional; when set it is validated and reported under its own name without the value', () => {
    expect(parseEnv(ENV).success).toBe(true);
    const ok = parseEnv({ ...ENV, LLM_CREDENTIALS_KEYS: `v1:${b64()}` });
    expect(ok.success && ok.config.llm.credentialKeyring?.currentVersion).toBe('v1');
    const unset = parseEnv(ENV);
    expect(unset.success && unset.config.llm.credentialKeyring).toBeUndefined();

    const bad = `v1:${b64(31)}`;
    const result = parseEnv({ ...ENV, LLM_CREDENTIALS_KEYS: bad });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.issues.map((i) => i.key)).toContain('LLM_CREDENTIALS_KEYS');
    expect(JSON.stringify(result)).not.toContain(bad.slice(3));
  });

  it('env: refuses a value or key equal to JWT_ACCESS_SECRET, JWT_REFRESH_SECRET or INTERNAL_SERVICE_SECRET', () => {
    // A 32-character secret is also 32 bytes: the same text used as the raw key bytes is refused too.
    const secret32 = 'abcdefghijklmnopqrstuvwxyz012345';
    const asKey = Buffer.from(secret32, 'utf8').toString('base64');
    const cases: Record<string, string>[] = [
      { JWT_ACCESS_SECRET: secret32, LLM_CREDENTIALS_KEYS: `v1:${asKey}` },
      { JWT_REFRESH_SECRET: secret32, LLM_CREDENTIALS_KEYS: `v1:${b64()},v0:${asKey}` },
      { INTERNAL_SERVICE_SECRET: asKey, LLM_CREDENTIALS_KEYS: `v1:${asKey}` },
    ];
    for (const overrides of cases) {
      const issues = issuesOf({ ...ENV, ...overrides });
      const issue = issues.find((i) => i.key === 'LLM_CREDENTIALS_KEYS');
      expect(issue?.message).toBe(
        'LLM_CREDENTIALS_KEYS must differ from JWT_ACCESS_SECRET, JWT_REFRESH_SECRET and INTERNAL_SERVICE_SECRET',
      );
      expect(JSON.stringify(issues)).not.toContain(asKey);
      expect(JSON.stringify(issues)).not.toContain(secret32);
    }
  });

  it('dumpSafeConfig masks the whole keyring', () => {
    const key = b64();
    const result = parseEnv({ ...ENV, LLM_CREDENTIALS_KEYS: `v1:${key}` });
    if (!result.success) throw new Error(result.report);
    const dump = dumpSafeConfig(result.config) as Record<string, Record<string, unknown>>;
    expect(dump['llm']?.['credentialKeyring']).toBe('******');
    expect(JSON.stringify(dump)).not.toContain(key);
    // The frozen config still hands the keyring to its owner.
    expect(result.config.llm.credentialKeyring?.keyFor('v1')?.toString('base64')).toBe(key);
  });
});

describe('CredentialCipher (AES-256-GCM)', () => {
  const keyring = keyringFromEnvValue(`v1:${b64()}`);
  const cipher = new CredentialCipher(keyring);

  it('round-trips with a 12-byte nonce, a 16-byte tag and the current key version; nonces are random', () => {
    const sealed = cipher.encrypt(API_KEY, ctx);
    expect(sealed.nonce).toHaveLength(12);
    expect(sealed.tag).toHaveLength(16);
    expect(sealed.keyVersion).toBe('v1');
    expect(Buffer.from(sealed.ciphertext).toString('utf8')).not.toContain(API_KEY);
    expect(cipher.decrypt(sealed, ctx)).toBe(API_KEY);
    const again = cipher.encrypt(API_KEY, ctx);
    expect(Buffer.from(again.nonce).equals(Buffer.from(sealed.nonce))).toBe(false);
    expect(credentialAad(ctx).toString('utf8')).toBe(`datamind-llm-key:v1|${ctx.configId}|openai`);
  });

  it.each([
    ['another configuration id', { ...ctx, configId: randomUUID() }],
    ['another provider', { ...ctx, provider: 'groq' }],
  ])('fails with the wrong AAD (%s)', (_label, other) => {
    const sealed = cipher.encrypt(API_KEY, ctx);
    expect(() => cipher.decrypt(sealed, other)).toThrow(CredentialDecryptError);
  });

  const flip = (bytes: Uint8Array): Uint8Array => {
    const copy = Uint8Array.from(bytes);
    copy[0] = copy[0]! ^ 0x01;
    return copy;
  };

  it.each([
    ['ciphertext', (s: SealedCredential) => ({ ...s, ciphertext: flip(s.ciphertext) })],
    ['tag', (s: SealedCredential) => ({ ...s, tag: flip(s.tag) })],
    ['nonce', (s: SealedCredential) => ({ ...s, nonce: flip(s.nonce) })],
    ['short tag', (s: SealedCredential) => ({ ...s, tag: s.tag.slice(0, 12) })],
  ])('fails when the %s is tampered with', (_label, tamper) => {
    expect(() => cipher.decrypt(tamper(cipher.encrypt(API_KEY, ctx)), ctx)).toThrow(CredentialDecryptError);
  });

  it('fails with another key of the same version', () => {
    const sealed = cipher.encrypt(API_KEY, ctx);
    const other = new CredentialCipher(keyringFromEnvValue(`v1:${b64()}`));
    expect(() => other.decrypt(sealed, ctx)).toThrow(CredentialDecryptError);
  });

  it('reports an unknown key version', () => {
    const sealed = cipher.encrypt(API_KEY, ctx);
    expect(() => cipher.decrypt({ ...sealed, keyVersion: 'v9' }, ctx)).toThrow(CredentialKeyUnknownError);
  });

  it('rotation: keyring [new, old] opens old ciphertexts and reseals them with the new key', () => {
    const oldKey = b64();
    const oldCipher = new CredentialCipher(keyringFromEnvValue(`old:${oldKey}`));
    const sealedOld = oldCipher.encrypt(API_KEY, ctx);
    const rotated = new CredentialCipher(keyringFromEnvValue(`new:${b64()},old:${oldKey}`));
    expect(rotated.decrypt(sealedOld, ctx)).toBe(API_KEY);
    const resealed = rotated.reseal(sealedOld, ctx);
    expect(resealed.keyVersion).toBe('new');
    expect(rotated.decrypt(resealed, ctx)).toBe(API_KEY);
    // After the old key is removed, only the resealed value still opens.
    const newOnly = new CredentialCipher(createCredentialKeyring(parseOk(`new:${keyringKey(rotated, 'new')}`)));
    expect(newOnly.decrypt(resealed, ctx)).toBe(API_KEY);
    expect(() => newOnly.decrypt(sealedOld, ctx)).toThrow(CredentialKeyUnknownError);
  });

  it('errors are fixed and never contain the key, the plaintext or the ciphertext', () => {
    const key = b64();
    const local = new CredentialCipher(keyringFromEnvValue(`v1:${key}`));
    const sealed = local.encrypt(API_KEY, ctx);
    const messages: string[] = [];
    for (const attempt of [
      () => local.decrypt({ ...sealed, keyVersion: 'nope' }, ctx),
      () => local.decrypt({ ...sealed, tag: flip(sealed.tag) }, ctx),
      () => local.decrypt(sealed, { ...ctx, provider: 'xai' }),
    ]) {
      try {
        attempt();
      } catch (error) {
        messages.push(`${String(error)} ${JSON.stringify(error)} ${(error as Error).stack ?? ''}`);
      }
    }
    expect(messages).toHaveLength(3);
    const text = messages.join('\n');
    for (const secret of [key, API_KEY, Buffer.from(sealed.ciphertext).toString('base64'), Buffer.from(sealed.ciphertext).toString('hex')]) {
      expect(text).not.toContain(secret);
    }
    expect(new CredentialDecryptError().message).toBe('Credential could not be decrypted');
    expect(new CredentialKeyUnknownError().message).toBe('Credential key version is not configured');
  });
});

describe('admin audit row validation', () => {
  const base = {
    actorId: randomUUID(),
    action: 'llm_provider.activated',
    targetType: 'llm_provider',
    targetId: randomUUID(),
    provider: 'anthropic',
    outcome: 'success',
    code: 'ok',
    traceId: 'trace-0123456789',
  } as const;

  it('accepts the fixed sets and cuts a long correlation id to the 64-character column', () => {
    expect(toAdminAuditRow(base)).toMatchObject({ action: 'llm_provider.activated', outcome: 'success', provider: 'anthropic' });
    expect(toAdminAuditRow({ ...base, traceId: 'a'.repeat(128) }).traceId).toHaveLength(64);
    expect(toAdminAuditRow({ ...base, actorId: null, targetId: null, provider: null, code: null })).toMatchObject({ actorId: null });
  });

  it.each([
    ['action', { action: 'llm_provider.exported' }],
    ['outcome', { outcome: 'maybe' }],
    ['targetType', { targetType: 'user' }],
    ['provider', { provider: 'openrouter' }],
    ['code', { code: 'Upstream said: invalid key sk-123' }],
    ['traceId', { traceId: 'has spaces in it' }],
    ['actorId', { actorId: 'not-a-uuid' }],
  ])('refuses an invalid %s, naming only the field', (field, override) => {
    let caught: unknown;
    try {
      toAdminAuditRow({ ...base, ...(override as object) } as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AdminAuditValidationError);
    expect((caught as Error).message).toBe(`Invalid admin audit event field: ${field}`);
  });
});

// ---- helpers ------------------------------------------------------------------

function parseOk(raw: string) {
  const parsed = parseCredentialKeys(raw);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.entries;
}

/** Test-only: reads a key back out of a cipher's keyring (to rebuild a keyring without the old key). */
function keyringKey(cipher: CredentialCipher, version: string): string {
  const keyring = (cipher as unknown as { keyring: { keyFor(v: string): Buffer | undefined } }).keyring;
  return keyring.keyFor(version)!.toString('base64');
}
