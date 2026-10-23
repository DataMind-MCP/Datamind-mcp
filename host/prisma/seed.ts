/**
 * Seed the three default accounts (idempotent).
 *
 *   npx prisma db seed
 *
 * Passwords come from SEED_ADMIN_PASSWORD / SEED_ANALYST_PASSWORD /
 * SEED_VIEWER_PASSWORD. Outside production, a missing password is replaced
 * by a random one that is printed once. In production all three are required,
 * so no guessable default credentials can ever exist.
 *
 * Existing accounts are never modified: re-running the seed cannot reset a
 * password that was changed after the first run.
 */
import 'dotenv/config';
import argon2 from 'argon2';
import pg from 'pg';
import { randomBytes } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Role } from '../src/repository/generated/prisma/client.js';

const ARGON2_OPTIONS = { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 4 } as const;

const ACCOUNTS: readonly { email: string; role: Role; envVar: string }[] = [
  { email: 'admin@datamind.com', role: 'ADMIN', envVar: 'SEED_ADMIN_PASSWORD' },
  { email: 'analyst@datamind.com', role: 'DATA_ANALYST', envVar: 'SEED_ANALYST_PASSWORD' },
  { email: 'viewer@datamind.com', role: 'VIEWER', envVar: 'SEED_VIEWER_PASSWORD' },
];

function resolvePassword(envVar: string, isProduction: boolean): { password: string; generated: boolean } {
  const fromEnv = process.env[envVar];
  if (fromEnv) {
    if (fromEnv.length < 12) throw new Error(`${envVar} must be at least 12 characters`);
    return { password: fromEnv, generated: false };
  }
  if (isProduction) throw new Error(`${envVar} is required when NODE_ENV=production`);
  return { password: randomBytes(18).toString('base64url'), generated: true };
}

async function main(): Promise<void> {
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL is not set');
  const isProduction = process.env['NODE_ENV'] === 'production';

  const pool = new pg.Pool({ connectionString: url, max: 2 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    for (const account of ACCOUNTS) {
      const existing = await prisma.user.findUnique({ where: { email: account.email }, select: { id: true } });
      if (existing) {
        console.log(`= ${account.email} already exists (unchanged)`);
        continue;
      }
      const { password, generated } = resolvePassword(account.envVar, isProduction);
      await prisma.user.upsert({
        where: { email: account.email },
        update: {},
        create: {
          email: account.email,
          role: account.role,
          passwordHash: await argon2.hash(password, ARGON2_OPTIONS),
        },
      });
      console.log(
        generated
          ? `+ ${account.email} (${account.role}) password: ${password}   <- store it now, it is not shown again`
          : `+ ${account.email} (${account.role}) password from ${account.envVar}`,
      );
    }
  } finally {
    await prisma.$disconnect();
    if (!pool.ended) await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
