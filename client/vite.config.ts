import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type ProxyOptions } from 'vite';
import { buildSecurityHeaders } from './config/security-headers.ts';
import { parseEnv } from './src/config/env.ts';

/** Where the dev and preview servers forward `/api` (the Node.js Host). */
function hostProxyTarget(mode: string): string {
  // Only HOST_* variables are loaded here. They stay on the Node side and never
  // reach the browser bundle (only VITE_* variables do).
  const value = loadEnv(mode, process.cwd(), 'HOST_').HOST_PROXY_TARGET ?? 'http://localhost:4000';
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('HOST_PROXY_TARGET must be an http(s) URL');
  }
  return url.origin;
}

export default defineConfig(({ mode }) => {
  // Fail `vite`, `vite build` and `vite preview` early when a VITE_* setting is
  // invalid or looks like a secret; the same check runs again in the browser.
  const { apiBaseUrl } = parseEnv({
    ...loadEnv(mode, process.cwd(), 'VITE_'),
    MODE: mode,
    DEV: mode !== 'production',
    PROD: mode === 'production',
  });
  // An absolute API URL (cross-origin deployment) must be allowed in connect-src.
  const connectSrc = apiBaseUrl.startsWith('/') ? [] : [new URL(apiBaseUrl).origin];

  // Same-origin in development: the browser talks to :5173 only, so the
  // refresh cookie (path /api/v1/auth) and `connect-src 'self'` just work.
  const proxy: Record<string, ProxyOptions> = {
    '/api': { target: hostProxyTarget(mode), changeOrigin: false },
  };

  return {
    plugins: [react(), tailwindcss()],
    // The Host's CORS allow-list expects exactly http://localhost:5173.
    server: {
      port: 5173,
      strictPort: true,
      proxy,
      headers: buildSecurityHeaders({
        mode: 'development',
        connectSrc,
        devServerOrigin: 'http://localhost:5173',
      }),
    },
    // Preview serves the production build with the production headers.
    preview: {
      port: 4173,
      strictPort: true,
      proxy,
      headers: buildSecurityHeaders({ mode: 'production', connectSrc }),
    },
    build: { sourcemap: false },
  };
});
