// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertConnectOrigin, buildCsp, buildSecurityHeaders } from './security-headers';

const directives = (csp: string) =>
  new Map(
    csp.split('; ').map((part) => {
      const [name = '', ...values] = part.split(' ');
      return [name, values] as const;
    }),
  );

describe('production CSP', () => {
  const csp = buildCsp({ mode: 'production' });
  const d = directives(csp);

  it('allows no inline code, eval, wildcards or plain-http sources', () => {
    expect(csp).not.toMatch(/'unsafe-|\*|http:|'strict-dynamic'/);
  });

  it('denies by default and locks framing, plugins and <base>', () => {
    expect(d.get('default-src')).toEqual(["'none'"]);
    expect(d.get('frame-ancestors')).toEqual(["'none'"]);
    expect(d.get('object-src')).toEqual(["'none'"]);
    expect(d.get('base-uri')).toEqual(["'none'"]);
    expect(d.get('script-src')).toEqual(["'self'"]);
    expect(d.get('connect-src')).toEqual(["'self'"]);
  });

  it('enforces Trusted Types without allowing any policy', () => {
    expect(d.get('require-trusted-types-for')).toEqual(["'script'"]);
    expect(d.get('trusted-types')).toEqual(["'none'"]);
  });

  it('adds upgrade-insecure-requests only over HTTPS', () => {
    expect(d.has('upgrade-insecure-requests')).toBe(false);
    expect(
      directives(buildCsp({ mode: 'production', https: true })).has('upgrade-insecure-requests'),
    ).toBe(true);
  });

  it('adds an absolute API origin to connect-src', () => {
    const withApi = directives(
      buildCsp({ mode: 'production', connectSrc: ['https://api.example.com'] }),
    );
    expect(withApi.get('connect-src')).toEqual(["'self'", 'https://api.example.com']);
  });
});

describe('connect-src entries', () => {
  it.each([
    'http://api.example.com',
    'https://api.example.com/api/v1',
    'https://*.example.com',
    'javascript:x',
  ])('rejects %s', (value) => {
    expect(() => assertConnectOrigin(value)).toThrow();
  });

  it('accepts https origins and http on localhost', () => {
    expect(assertConnectOrigin('https://api.example.com/')).toBe('https://api.example.com');
    expect(assertConnectOrigin('http://localhost:4000')).toBe('http://localhost:4000');
  });
});

describe('development CSP', () => {
  const d = directives(buildCsp({ mode: 'development', devServerOrigin: 'http://localhost:5173' }));

  it('opens only what hot reload needs and keeps the framing rules', () => {
    expect(d.get('script-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(d.get('connect-src')).toEqual(["'self'", 'ws://localhost:5173']);
    expect(d.get('frame-ancestors')).toEqual(["'none'"]);
    expect(d.has('trusted-types')).toBe(false);
  });
});

describe('security headers', () => {
  it('sends the hardening headers in both modes', () => {
    for (const mode of ['production', 'development'] as const) {
      const headers = buildSecurityHeaders({ mode });
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
      expect(headers['X-Frame-Options']).toBe('DENY');
      expect(headers['Referrer-Policy']).toBe('no-referrer');
      expect(headers['Cross-Origin-Opener-Policy']).toBe('same-origin');
    }
  });

  it('matches the documented values in docs/frontend/SECURITY_HEADERS.md', () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed path inside the repo
    const doc = readFileSync(
      new URL('../../docs/frontend/SECURITY_HEADERS.md', import.meta.url),
      'utf8',
    );
    expect(doc).toContain(buildCsp({ mode: 'production', https: true }));
    for (const [name, value] of Object.entries(buildSecurityHeaders({ mode: 'production' }))) {
      if (name !== 'Content-Security-Policy') expect(doc).toContain(`| \`${name}\` | \`${value}\``);
    }
  });
});
