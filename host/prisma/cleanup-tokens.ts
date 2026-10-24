/**
 * One-off refresh-token retention cleanup, for an external cron / Kubernetes CronJob:
 *
 *   npm run db:cleanup-tokens            # uses TOKEN_RETENTION_DAYS (default 30)
 *   npm run db:cleanup-tokens -- 7       # override retention days
 */
import 'dotenv/config';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { CleanupExpiredTokensUseCase } from '../src/application/use-cases/cleanup-tokens.use-case.js';
import { isDatabaseUnavailableError } from '../src/infrastructure/database/dbErrors.js';
import { PrismaTokenRepository } from '../src/repository/token.repository.js';
import { PrismaClient } from '../src/repository/generated/prisma/client.js';

async function main(): Promise<void> {
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL is not set');
  const raw = process.argv[2] ?? process.env['TOKEN_RETENTION_DAYS'] ?? '30';
  const retentionDays = Number(raw);
  if (!Number.isInteger(retentionDays) || retentionDays < 0) throw new Error(`Invalid retention days: ${raw}`);

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  const logger = {
    info: (obj: object, msg?: string) => console.log(msg ?? '', JSON.stringify(obj)),
    warn: (obj: object, msg?: string) => console.warn(msg ?? '', JSON.stringify(obj)),
    error: (obj: object, msg?: string) => console.error(msg ?? '', JSON.stringify(obj)),
  };
  try {
    const result = await new CleanupExpiredTokensUseCase({
      tokens: new PrismaTokenRepository(prisma),
      logger,
      retentionDays,
      isDatabaseUnavailable: isDatabaseUnavailableError,
    }).execute();
    // Cron should see a skipped run as a failure so it can alert.
    if (result.skipped) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
    if (!pool.ended) await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('token cleanup failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
