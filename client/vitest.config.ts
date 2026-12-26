import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'config/**/*.test.ts'],
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    // tokens.test.ts reads tokens.css with ?raw; other CSS stays stubbed.
    css: { include: [/tokens\.css/] },
    // Screens are lazy chunks that pull in Recharts; their first import in a
    // test file takes several seconds under parallel load. Waiting longer does
    // not loosen any assertion.
    testTimeout: 30_000,
  },
});
