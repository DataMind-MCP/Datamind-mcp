/**
 * Content Security Policy and security headers for the dashboard, in one place.
 *
 * - `vite preview` sends the production set, so end-to-end tests run the real
 *   policy against the real build.
 * - `vite` (dev) sends a looser policy: hot reload injects inline scripts and
 *   styles and uses a WebSocket.
 * - The production reverse proxy must send the production set itself
 *   (docs/frontend/SECURITY_HEADERS.md); `frame-ancestors` only works as a header.
 */

export type HeaderMode = 'development' | 'production';

export interface SecurityHeaderOptions {
  readonly mode: HeaderMode;
  /** Extra origins the app calls, e.g. the origin of an absolute VITE_API_BASE_URL. */
  readonly connectSrc?: readonly string[];
  /** Served over HTTPS: adds `upgrade-insecure-requests`. Never on plain-http localhost. */
  readonly https?: boolean;
  /** Dev server origin for the hot-reload WebSocket. */
  readonly devServerOrigin?: string;
}

type Directives = Record<string, readonly string[]>;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
// Plain DNS names and IPv4 only: no wildcards (`*.example.com` parses as a URL host).
const HOSTNAME = /^[a-z0-9.-]+$/;

/** Only bare https origins (or http on loopback) may be added to `connect-src`. */
export function assertConnectOrigin(value: string): string {
  const url = new URL(value);
  const loopback = LOOPBACK.has(url.hostname);
  const allowed =
    (HOSTNAME.test(url.hostname) || loopback) &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && loopback));
  if (!allowed || url.origin !== value.replace(/\/$/, '')) {
    throw new Error(
      `connect-src entry must be a bare https origin (or http on localhost): ${value}`,
    );
  }
  return url.origin;
}

function productionDirectives(options: SecurityHeaderOptions): Directives {
  return {
    'default-src': ["'none'"],
    'script-src': ["'self'"],
    'style-src': ["'self'"],
    'img-src': ["'self'", 'data:'],
    'font-src': ["'self'"],
    'connect-src': ["'self'", ...(options.connectSrc ?? []).map(assertConnectOrigin)],
    'manifest-src': ["'self'"],
    'base-uri': ["'none'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    'object-src': ["'none'"],
    // DOM XSS sinks (innerHTML, script.src = string ...) only accept Trusted
    // Types, and no policy may be created: React never needs one.
    'require-trusted-types-for': ["'script'"],
    'trusted-types': ["'none'"],
    ...(options.https ? { 'upgrade-insecure-requests': [] } : {}),
  };
}

function developmentDirectives(options: SecurityHeaderOptions): Directives {
  const ws = (options.devServerOrigin ?? 'http://localhost:5173').replace(/^http/, 'ws');
  return {
    ...productionDirectives({ ...options, https: false }),
    // Vite's React refresh preamble is an inline script; CSS arrives as <style> tags.
    'script-src': ["'self'", "'unsafe-inline'"],
    'style-src': ["'self'", "'unsafe-inline'"],
    'connect-src': ["'self'", ws, ...(options.connectSrc ?? []).map(assertConnectOrigin)],
    // The Vite error overlay writes innerHTML, so Trusted Types are off in dev.
    'require-trusted-types-for': [],
    'trusted-types': [],
  };
}

export function buildCsp(options: SecurityHeaderOptions): string {
  const directives =
    options.mode === 'production' ? productionDirectives(options) : developmentDirectives(options);
  return Object.entries(directives)
    .filter(([name, values]) => values.length > 0 || name === 'upgrade-insecure-requests')
    .map(([name, values]) => [name, ...values].join(' '))
    .join('; ');
}

export function buildSecurityHeaders(options: SecurityHeaderOptions): Record<string, string> {
  return {
    'Content-Security-Policy': buildCsp(options),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  };
}
