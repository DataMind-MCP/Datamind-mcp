/**
 * Re-encrypt every saved LLM provider key with the current LLM_CREDENTIALS_KEYS key.
 *
 *   npm run llm:rekey
 *
 * Rotation (docs/architecture/AI_PROVIDER_MANAGEMENT.md section 5): put the new
 * key first in LLM_CREDENTIALS_KEYS (keep the old one after it), run this, then
 * remove the old key. One transaction. Rows sealed with a key version that is
 * not configured, or that fail authentication, are reported by id and left
 * untouched (exit 1). Prints counts and ids only: never a key, ciphertext or URL.
 *
 * Exit codes: 0 every keyed row re-encrypted, 1 some rows left untouched,
 * 2 LLM_CREDENTIALS_KEYS not set, 3 database or unexpected error.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { loadConfig } from '../src/infrastructure/config/config.service.js';
import { CredentialCipher } from '../src/infrastructure/security/credentialCipher.js';
import { rekeyCredentials } from '../src/infrastructure/security/credentialRekey.js';
import { PrismaClient } from '../src/repository/generated/prisma/client.js';
import { PrismaLlmProviderConfigRepository } from '../src/repository/llmProviderConfig.repository.js';

async function main(): Promise<number> {
  // Validates the whole environment (exits 1 with a value-free report when invalid).
  const config = loadConfig();
  const keyring = config.llm.credentialKeyring;
  if (!keyring) {
    console.error('llm:rekey: LLM_CREDENTIALS_KEYS is not set; nothing to do');
    return 2;
  }
  const pool = new pg.Pool({ connectionString: config.database.url, max: 1 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    const report = await rekeyCredentials(new PrismaLlmProviderConfigRepository(prisma), new CredentialCipher(keyring));
    console.log(`llm:rekey: keyed rows ${report.total}, re-encrypted ${report.resealed} with the current key version`);
    for (const id of report.unknownKeyVersionIds) console.error(`llm:rekey: row ${id} uses a key version that is not configured (left untouched)`);
    for (const id of report.undecryptableIds) console.error(`llm:rekey: row ${id} could not be decrypted (left untouched)`);
    return report.unknownKeyVersionIds.length + report.undecryptableIds.length === 0 ? 0 : 1;
  } catch (error) {
    // The error class only: driver messages can include connection details.
    console.error(`llm:rekey: failed (${error instanceof Error ? error.name : 'unknown error'}); no row was changed`);
    return 3;
  } finally {
    await prisma.$disconnect();
    if (!pool.ended) await pool.end();
  }
}

main().then(
  (code) => process.exit(code),
  () => process.exit(3),
);
