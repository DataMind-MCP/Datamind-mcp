/**
 * Database-backed tests (real PostgreSQL, migrations applied): npm run test:db
 * Not part of `npm test`, which must pass without any database.
 * Requires DATABASE_URL pointing at a database whose name ends in "_test".
 */
/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests-db'],
  testMatch: ['**/*.db.test.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }],
  },
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  clearMocks: true,
  testTimeout: 30_000,
};