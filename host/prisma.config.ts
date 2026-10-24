/**
 * Prisma 7 CLI configuration (migrate, generate, seed).
 * The runtime client does not read this file; see src/repository/prisma.service.ts.
 */
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Read lazily so `prisma generate` works without a database URL (CI).
    url: process.env['DATABASE_URL'] ?? '',
  },
});
