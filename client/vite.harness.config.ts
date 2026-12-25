import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { buildSecurityHeaders } from './config/security-headers.ts';

/**
 * Test-only build of harness/charts.html (chart and table wrappers with
 * contract-example fixtures) for e2e/charts.spec.ts. Separate output folder,
 * never deployed; served on port 4174 with the production security headers so
 * Recharts is exercised under the production CSP.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist-harness',
    emptyOutDir: true,
    sourcemap: false,
    rolldownOptions: { input: 'harness/charts.html' },
    assetsInlineLimit: (file: string) =>
      file.endsWith('.woff2') || file.endsWith('.woff') ? false : undefined,
  },
  preview: { port: 4174, strictPort: true, headers: buildSecurityHeaders({ mode: 'production' }) },
});
