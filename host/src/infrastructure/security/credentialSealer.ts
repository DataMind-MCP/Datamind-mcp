/**
 * ICredentialSealer over CredentialCipher: maps the cipher's fixed errors to
 * the port's CredentialUnavailableError (reason only, no data).
 */
import {
  CredentialUnavailableError,
  type CredentialBinding,
  type ICredentialSealer,
} from '../../domain/interfaces/ICredentialSealer.js';
import type { SealedKey } from '../../domain/interfaces/ILlmProviderConfigRepository.js';
import { CredentialCipher, CredentialDecryptError, CredentialKeyUnknownError } from './credentialCipher.js';
import type { CredentialKeyring } from './credentialKeyring.js';

export function createCredentialSealer(source: CredentialCipher | CredentialKeyring): ICredentialSealer {
  const cipher = source instanceof CredentialCipher ? source : new CredentialCipher(source);
  return {
    seal: (plaintext: string, binding: CredentialBinding): SealedKey => cipher.encrypt(plaintext, binding),
    open: (sealed: SealedKey, binding: CredentialBinding): string => {
      try {
        return cipher.decrypt(sealed, binding);
      } catch (error) {
        if (error instanceof CredentialKeyUnknownError) throw new CredentialUnavailableError('key_unknown');
        if (error instanceof CredentialDecryptError) throw new CredentialUnavailableError('decrypt_failed');
        throw error;
      }
    },
  };
}
