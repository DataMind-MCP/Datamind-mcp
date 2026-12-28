/**
 * AES-256-GCM sealing of admin-saved LLM provider keys
 * (docs/architecture/AI_PROVIDER_MANAGEMENT.md section 5).
 *
 * - A random 12-byte nonce per encryption, a 16-byte tag.
 * - Additional authenticated data `datamind-llm-key:v1|<configId>|<provider>`,
 *   so a ciphertext cannot be moved to another row or provider.
 * - Sealed with the keyring's current key; opened with the key its version names.
 *
 * Errors are fixed and carry no data (no plaintext, ciphertext, key or version).
 * This module never logs.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { CredentialKeyring } from './credentialKeyring.js';

export const CREDENTIAL_NONCE_BYTES = 12;
export const CREDENTIAL_TAG_BYTES = 16;
const ALGORITHM = 'aes-256-gcm';
const AAD_PREFIX = 'datamind-llm-key:v1';

/** Binds a ciphertext to one configuration row and its provider (and its custom endpoint, if any). */
export interface CredentialContext {
  readonly configId: string;
  readonly provider: string;
  readonly endpoint?: string | undefined;
}

export interface SealedCredential {
  readonly ciphertext: Uint8Array;
  readonly nonce: Uint8Array;
  readonly tag: Uint8Array;
  readonly keyVersion: string;
}

/** The sealed key names a key version the keyring does not hold. */
export class CredentialKeyUnknownError extends Error {
  constructor() {
    super('Credential key version is not configured');
    this.name = 'CredentialKeyUnknownError';
  }
}

/** Authentication failed: wrong key, wrong context, or tampered ciphertext, nonce or tag. */
export class CredentialDecryptError extends Error {
  constructor() {
    super('Credential could not be decrypted');
    this.name = 'CredentialDecryptError';
  }
}

/** Without an endpoint the AAD is unchanged, so every existing ciphertext still opens. */
export const credentialAad = (context: CredentialContext): Buffer =>
  Buffer.from(
    `${AAD_PREFIX}|${context.configId}|${context.provider}${context.endpoint ? `|${context.endpoint}` : ''}`,
    'utf8',
  );

export class CredentialCipher {
  constructor(private readonly keyring: CredentialKeyring) {}

  /** Version new ciphertexts are sealed with. */
  get currentKeyVersion(): string {
    return this.keyring.currentVersion;
  }

  hasKeyVersion(version: string): boolean {
    return this.keyring.versions.includes(version);
  }

  encrypt(plaintext: string, context: CredentialContext): SealedCredential {
    const keyVersion = this.keyring.currentVersion;
    const key = this.keyring.keyFor(keyVersion);
    if (!key) throw new CredentialKeyUnknownError();
    const nonce = randomBytes(CREDENTIAL_NONCE_BYTES);
    try {
      const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: CREDENTIAL_TAG_BYTES });
      cipher.setAAD(credentialAad(context));
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return { ciphertext, nonce, tag: cipher.getAuthTag(), keyVersion };
    } finally {
      key.fill(0);
    }
  }

  decrypt(sealed: SealedCredential, context: CredentialContext): string {
    const key = this.keyring.keyFor(sealed.keyVersion);
    if (!key) throw new CredentialKeyUnknownError();
    try {
      if (sealed.nonce.length !== CREDENTIAL_NONCE_BYTES || sealed.tag.length !== CREDENTIAL_TAG_BYTES) {
        throw new CredentialDecryptError();
      }
      const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(sealed.nonce), { authTagLength: CREDENTIAL_TAG_BYTES });
      decipher.setAAD(credentialAad(context));
      decipher.setAuthTag(Buffer.from(sealed.tag));
      return Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext)), decipher.final()]).toString('utf8');
    } catch {
      // Node's message ("Unsupported state or unable to authenticate data") is replaced by a fixed one.
      throw new CredentialDecryptError();
    } finally {
      key.fill(0);
    }
  }

  /** Re-seals with the current key (rotation). Throws the same fixed errors as decrypt. */
  reseal(sealed: SealedCredential, context: CredentialContext): SealedCredential {
    return this.encrypt(this.decrypt(sealed, context), context);
  }
}
