/**
 * Key rotation for admin-saved provider keys (AI_PROVIDER_MANAGEMENT.md section 5):
 * re-encrypt every keyed row with the keyring's current key in one transaction.
 *
 * A row sealed with a key version the keyring does not hold, or one that fails
 * authentication, is left untouched and reported by id. Nothing is deleted.
 * The result carries ids and counts only.
 */
import { endpointBinding } from '../../domain/analytics/llmProviders.js';
import type { ILlmProviderConfigRepository } from '../../domain/interfaces/ILlmProviderConfigRepository.js';
import { CredentialCipher, CredentialDecryptError, CredentialKeyUnknownError } from './credentialCipher.js';

export interface RekeyReport {
  readonly total: number;
  readonly resealed: number;
  readonly unknownKeyVersionIds: readonly string[];
  readonly undecryptableIds: readonly string[];
}

export async function rekeyCredentials(
  repository: Pick<ILlmProviderConfigRepository, 'resealAll'>,
  cipher: CredentialCipher,
): Promise<RekeyReport> {
  const unknownKeyVersionIds: string[] = [];
  const undecryptableIds: string[] = [];
  const result = await repository.resealAll((row) => {
    try {
      return cipher.reseal(row.sealed, { configId: row.id, provider: row.provider, endpoint: endpointBinding(row.endpoint) });
    } catch (error) {
      if (error instanceof CredentialKeyUnknownError) unknownKeyVersionIds.push(row.id);
      else if (error instanceof CredentialDecryptError) undecryptableIds.push(row.id);
      else throw error;
      return null;
    }
  });
  return { total: result.total, resealed: result.resealed, unknownKeyVersionIds, undecryptableIds };
}
