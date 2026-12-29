/**
 * Port for sealing admin-saved AI provider keys (AI_PROVIDER_MANAGEMENT.md
 * section 5). The infrastructure implementation is AES-256-GCM with the
 * configuration id and provider in the additional authenticated data.
 *
 * Errors are fixed and carry no data: no plaintext, ciphertext, key or version.
 */
import type { SealedKey } from './ILlmProviderConfigRepository.js';

/**
 * Binds a sealed key to one configuration row and its provider, and to its
 * custom endpoint when it has one (llmProviders.endpointBinding): a changed
 * base URL or auth scheme makes the key unreadable instead of sending it to
 * another server. Without an endpoint the AAD is exactly as before.
 */
export interface CredentialBinding {
  readonly configId: string;
  readonly provider: string;
  readonly endpoint?: string | undefined;
}

export type CredentialOpenFailure = 'key_unknown' | 'decrypt_failed';

/** A stored key cannot be opened: its key version is not configured, or authentication failed. */
export class CredentialUnavailableError extends Error {
  constructor(readonly reason: CredentialOpenFailure) {
    super(reason === 'key_unknown' ? 'Credential key version is not configured' : 'Credential could not be decrypted');
    this.name = 'CredentialUnavailableError';
  }
}

export interface ICredentialSealer {
  seal(plaintext: string, binding: CredentialBinding): SealedKey;
  /** Throws CredentialUnavailableError. */
  open(sealed: SealedKey, binding: CredentialBinding): string;
}
