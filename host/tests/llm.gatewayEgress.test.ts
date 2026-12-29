/**
 * Outbound policy for Anthropic-format gateways: exact host allowlist, every
 * resolved address public unicast (checked again on each request), the
 * connected peer equal to a checked address before any byte is written, no
 * redirects, a response cap, abort. A local HTTP server stands in for the
 * gateway: the tests inject the socket opener and let only that server's
 * loopback address through; every other address goes through the real rule.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect as netConnect, type AddressInfo, type Socket } from 'node:net';
import { BUILT_IN_GATEWAY_HOSTS, gatewayAllowlist, gatewayHostAllowed } from '../src/domain/analytics/llmProviders.js';
import {
  createGatewayFetch,
  gatewayTarget,
  GatewayRequestError,
  isPublicGatewayAddress,
  normalizeAddress,
} from '../src/infrastructure/llm/gatewayEgress.js';
import { AnthropicProvider } from '../src/infrastructure/llm/providers/AnthropicProvider.js';
import { ANTHROPIC_KEY } from './fakes/providerFetch.js';

const HOSTS = BUILT_IN_GATEWAY_HOSTS;
const MODELS_URL = 'https://api.fableaiapi.com/v1/models?limit=1';
const FABLE = { baseUrl: 'https://api.fableaiapi.com', authScheme: 'bearer' } as const;

const refusal = (reason: string) => expect.objectContaining({ name: 'GatewayRequestError', reason });

describe('isPublicGatewayAddress', () => {
  it.each(['93.184.216.34', '8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8'])(
    'allows public unicast %s',
    (address) => expect(isPublicGatewayAddress(address)).toBe(true),
  );
  it.each([
    '127.0.0.1',
    '127.255.0.9',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.1',
    '100.64.0.1',
    '100.100.100.200',
    '169.254.169.254',
    '169.254.170.2',
    '169.254.1.1',
    '0.0.0.0',
    '198.18.0.1',
    '192.0.2.10',
    '203.0.113.5',
    '224.0.0.1',
    '255.255.255.255',
    '240.0.0.1',
    '::',
    '::1',
    'fe80::1',
    'fe80::1%12',
    'fc00::1',
    'fd00:ec2::254',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:10.1.2.3',
    '64:ff9b::a9fe:a9fe',
    '64:ff9b::10.0.0.1',
    '2001:db8::1',
    '2002:c0a8:101::1',
    '2001::1',
    'not-an-address',
  ])('refuses %s', (address) => expect(isPublicGatewayAddress(address)).toBe(false));

  it('compares IPv4-mapped peers by their IPv4 address', () => {
    expect(normalizeAddress('::ffff:93.184.216.34')).toBe('93.184.216.34');
    expect(normalizeAddress('93.184.216.34')).toBe('93.184.216.34');
  });
});

describe('gateway allowlist', () => {
  it('has the built-in gateways and adds operator host names by exact match only', () => {
    expect(gatewayAllowlist(undefined)).toEqual(['api.anthropic.com', 'api.fableaiapi.com']);
    const hosts = gatewayAllowlist(' gw.example.com , api.fableaiapi.com ');
    expect(hosts).toEqual(['api.anthropic.com', 'api.fableaiapi.com', 'gw.example.com']);
    expect(gatewayHostAllowed('https://gw.example.com', hosts)).toBe(true);
    expect(gatewayHostAllowed('https://evil.gw.example.com', hosts)).toBe(false);
    expect(gatewayHostAllowed('https://gw.example.com.evil.net', hosts)).toBe(false);
    expect(gatewayHostAllowed('https://gw.example.com', HOSTS)).toBe(false);
  });
  it.each(['https://gw.example.com', '10.0.0.1', '*.example.com', 'gw.example.com:8443', 'localhost', 'GW.example.com'])(
    'refuses the operator entry %s',
    (entry) => expect(() => gatewayAllowlist(entry)).toThrow(RangeError),
  );
  it('refuses more than 20 operator entries', () => {
    const many = Array.from({ length: 21 }, (_, i) => `gw${i}.example.com`).join(',');
    expect(() => gatewayAllowlist(many)).toThrow(/at most 20/);
  });
});

describe('gatewayTarget', () => {
  it('accepts an allowlisted https URL with a path and query', () => {
    expect(gatewayTarget(MODELS_URL, HOSTS).hostname).toBe('api.fableaiapi.com');
  });
  it.each([
    ['http://api.fableaiapi.com/v1/models', 'invalid_url'],
    ['https://api.fableaiapi.com:8443/v1/models', 'invalid_url'],
    ['https://user:pw@api.fableaiapi.com/v1/models', 'invalid_url'],
    ['https://api.fableaiapi.com/v1/models#x', 'invalid_url'],
    ['https://169.254.169.254/latest/meta-data', 'invalid_url'],
    ['https://[::1]/v1/models', 'invalid_url'],
    ['https://gw.example.com/v1/models', 'host_not_allowed'],
    ['https://api.fableaiapi.com.evil.net/v1/models', 'host_not_allowed'],
    ['not a url', 'invalid_url'],
  ])('refuses %s (%s)', (url, reason) => {
    expect(() => gatewayTarget(url, HOSTS)).toThrow(refusal(reason));
  });
});

// ---- Local stand-in gateway ----

interface Stand {
  server: Server;
  port: number;
  requests: { method?: string; url?: string; headers: IncomingMessage['headers']; body: string }[];
  connections: number;
}

async function stand(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<Stand> {
  const state: Stand = { server: createServer(), port: 0, requests: [], connections: 0 };
  state.server.on('connection', () => {
    state.connections += 1;
  });
  state.server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    req.on('end', () => {
      state.requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, res);
    });
  });
  await new Promise<void>((resolve) => state.server.listen(0, '127.0.0.1', resolve));
  state.port = (state.server.address() as AddressInfo).port;
  return state;
}
const close = (s: Stand) => new Promise<void>((resolve) => s.server.close(() => resolve()));

/** Opens a plain socket to the stand-in (TLS is the production default). */
const plainConnect =
  (port: number, forceHost?: string) =>
  (address: string): Promise<Socket> =>
    new Promise((resolve, reject) => {
      const socket = netConnect({ host: forceHost ?? address, port });
      socket.once('connect', () => resolve(socket));
      socket.once('error', reject);
    });
/** Only the stand-in's loopback address is let through; everything else uses the real rule. */
const standOrPublic = (address: string) => address === '127.0.0.1' || isPublicGatewayAddress(address);

describe('createGatewayFetch', () => {
  let s: Stand;
  afterEach(async () => {
    if (s) await close(s);
  });

  it('a host outside the allowlist is refused before any DNS lookup', async () => {
    const resolve = jest.fn(async () => ['93.184.216.34']);
    const gatewayFetch = createGatewayFetch({ allowedHosts: HOSTS, resolve });
    await expect(gatewayFetch('https://gw.example.com/v1/models')).rejects.toEqual(refusal('host_not_allowed'));
    expect(resolve).not.toHaveBeenCalled();
  });

  it.each([
    [['10.0.0.5']],
    [['127.0.0.1']],
    [['169.254.169.254']],
    [['::ffff:169.254.169.254']],
    [['fd00:ec2::254']],
    [['::1']],
    [['93.184.216.34', '192.168.0.10']],
    [['not-an-ip']],
  ])('an allowlisted name resolving to %j is refused and never connected', async (addresses) => {
    const connect = jest.fn();
    const gatewayFetch = createGatewayFetch({ allowedHosts: HOSTS, resolve: async () => addresses, connect });
    await expect(gatewayFetch(MODELS_URL)).rejects.toEqual(refusal('address_refused'));
    expect(connect).not.toHaveBeenCalled();
  });

  it('a resolution failure or empty answer is unresolvable', async () => {
    const failing = createGatewayFetch({ allowedHosts: HOSTS, resolve: async () => Promise.reject(new Error('ENOTFOUND')) });
    await expect(failing(MODELS_URL)).rejects.toEqual(refusal('unresolvable'));
    const empty = createGatewayFetch({ allowedHosts: HOSTS, resolve: async () => [] });
    await expect(empty(MODELS_URL)).rejects.toEqual(refusal('unresolvable'));
  });

  it('sends to the checked address with the gateway Host header, and re-resolves on every request (DNS rebinding)', async () => {
    s = await stand((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"data":[]}');
    });
    const answers = [['127.0.0.1'], ['10.0.0.7']];
    const resolve = jest.fn(async () => answers.shift() ?? []);
    const gatewayFetch = createGatewayFetch({
      allowedHosts: HOSTS,
      resolve,
      connect: plainConnect(s.port),
      isAllowedAddress: standOrPublic,
    });
    const first = await gatewayFetch(MODELS_URL, {
      method: 'POST',
      headers: { authorization: 'Bearer test-key', 'content-type': 'application/json' },
      body: '{"a":1}',
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ data: [] });
    expect(s.requests[0]).toMatchObject({ method: 'POST', url: '/v1/models?limit=1', body: '{"a":1}' });
    expect(s.requests[0]?.headers.host).toBe('api.fableaiapi.com');

    // Same name, new answer pointing inside the network: refused, nothing sent.
    await expect(gatewayFetch(MODELS_URL)).rejects.toEqual(refusal('address_refused'));
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(s.requests).toHaveLength(1);
  });

  it('a connected peer other than the checked address is refused before the request is written', async () => {
    s = await stand((_req, res) => res.end('should not be reached'));
    const gatewayFetch = createGatewayFetch({
      allowedHosts: HOSTS,
      resolve: async () => ['127.0.0.2'],
      // The opener lands on 127.0.0.1 although 127.0.0.2 was checked.
      connect: plainConnect(s.port, '127.0.0.1'),
      isAllowedAddress: (address) => address === '127.0.0.2',
    });
    await expect(gatewayFetch(MODELS_URL, { headers: { authorization: 'Bearer test-key' } })).rejects.toEqual(
      refusal('peer_refused'),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(s.requests).toHaveLength(0);
  });

  it.each([301, 302, 307, 308])('a %i redirect is never followed', async (status) => {
    s = await stand((_req, res) => {
      res.writeHead(status, { location: 'http://169.254.169.254/latest/meta-data' });
      res.end();
    });
    const resolve = jest.fn(async () => ['127.0.0.1']);
    const gatewayFetch = createGatewayFetch({ allowedHosts: HOSTS, resolve, connect: plainConnect(s.port), isAllowedAddress: standOrPublic });
    await expect(gatewayFetch(MODELS_URL)).rejects.toEqual(refusal('redirect_refused'));
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(s.requests).toHaveLength(1);
  });

  it('caps the response size', async () => {
    s = await stand((_req, res) => res.end('x'.repeat(5_000)));
    const gatewayFetch = createGatewayFetch({
      allowedHosts: HOSTS,
      resolve: async () => ['127.0.0.1'],
      connect: plainConnect(s.port),
      isAllowedAddress: standOrPublic,
      maxResponseBytes: 1_000,
    });
    await expect(gatewayFetch(MODELS_URL)).rejects.toEqual(refusal('response_too_large'));
  });

  it('honours the caller abort and the idle timeout', async () => {
    s = await stand(() => undefined); // never answers
    const base = { allowedHosts: HOSTS, resolve: async () => ['127.0.0.1'], connect: plainConnect(s.port), isAllowedAddress: standOrPublic };
    const controller = new AbortController();
    const pending = createGatewayFetch(base)(MODELS_URL, { signal: controller.signal });
    setTimeout(() => controller.abort(new Error('caller gone')), 50);
    await expect(pending).rejects.toThrow('caller gone');
    await expect(createGatewayFetch({ ...base, idleTimeoutMs: 100 })(MODELS_URL)).rejects.toEqual(refusal('timeout'));
  });

  it('passes non-2xx answers through for the transport to classify', async () => {
    s = await stand((_req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end('{"type":"error","error":{"type":"authentication_error","message":"bad key"}}');
    });
    const gatewayFetch = createGatewayFetch({ allowedHosts: HOSTS, resolve: async () => ['127.0.0.1'], connect: plainConnect(s.port), isAllowedAddress: standOrPublic });
    const response = await gatewayFetch(MODELS_URL);
    expect(response.status).toBe(401);
    expect(await response.text()).toContain('authentication_error');
  });
});

describe('Anthropic gateway calls use the guarded fetch', () => {
  let s: Stand;
  afterEach(async () => {
    if (s) await close(s);
  });

  it('a gateway resolving to a private address fails the check once (no retry), with no address in the result', async () => {
    const resolve = jest.fn(async () => ['10.20.30.40']);
    const plainFetch = jest.fn();
    const adapter = new AnthropicProvider({
      fetch: plainFetch as unknown as typeof fetch,
      gatewayFetch: createGatewayFetch({ allowedHosts: HOSTS, resolve }),
      retryBackoffMs: 1,
    });
    const result = await adapter.listModels(ANTHROPIC_KEY, { signal: new AbortController().signal, timeoutMs: 5_000, endpoint: FABLE });
    expect(result.status).toBe('error');
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(plainFetch).not.toHaveBeenCalled();
    const text = JSON.stringify(result);
    expect(text).not.toContain('10.20.30.40');
    expect(text).not.toContain(ANTHROPIC_KEY);
  });

  it('a gateway removed from the operator allowlist is refused for a stored endpoint', async () => {
    const resolve = jest.fn(async () => ['93.184.216.34']);
    const adapter = new AnthropicProvider({ gatewayFetch: createGatewayFetch({ allowedHosts: ['api.anthropic.com'], resolve }) });
    const result = await adapter.testInference(ANTHROPIC_KEY, 'claude-test', { signal: new AbortController().signal, timeoutMs: 5_000, endpoint: FABLE });
    expect(result.status).toBe('error');
    expect(resolve).not.toHaveBeenCalled();
  });

  it('models and messages reach the gateway through the policy end to end (Bearer)', async () => {
    s = await stand((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        req.url?.startsWith('/v1/models')
          ? '{"data":[{"id":"claude-test","display_name":"Claude test"}],"has_more":false}'
          : '{"id":"m","type":"message","role":"assistant","model":"claude-test","content":[{"type":"text","text":"OK"}],"usage":{"input_tokens":3,"output_tokens":1}}',
      );
    });
    const adapter = new AnthropicProvider({
      gatewayFetch: createGatewayFetch({ allowedHosts: HOSTS, resolve: async () => ['127.0.0.1'], connect: plainConnect(s.port), isAllowedAddress: standOrPublic }),
    });
    const opts = { signal: new AbortController().signal, timeoutMs: 5_000, endpoint: FABLE };
    expect(await adapter.listModels(ANTHROPIC_KEY, opts)).toMatchObject({ status: 'ok', models: [{ id: 'claude-test' }] });
    expect(await adapter.testInference(ANTHROPIC_KEY, 'claude-test', opts)).toMatchObject({ status: 'ok' });
    expect(s.requests.map((r) => r.url?.split('?')[0])).toEqual(['/v1/models', '/v1/messages']);
    expect(s.requests.every((r) => r.headers.authorization === `Bearer ${ANTHROPIC_KEY}`)).toBe(true);
    expect(s.requests.every((r) => r.headers['anthropic-version'] === '2023-06-01')).toBe(true);
    expect(s.requests.every((r) => r.headers['x-api-key'] === undefined)).toBe(true);
  });

  it('the official API (no endpoint) keeps the plain fetch', async () => {
    const gatewayFetch = jest.fn();
    const plainFetch = jest.fn(
      async () => new Response('{"data":[{"id":"claude-test"}],"has_more":false}', { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const adapter = new AnthropicProvider({
      fetch: plainFetch as unknown as typeof fetch,
      gatewayFetch: gatewayFetch as unknown as typeof fetch,
    });
    const result = await adapter.listModels(ANTHROPIC_KEY, { signal: new AbortController().signal, timeoutMs: 5_000 });
    expect(result.status).toBe('ok');
    expect(gatewayFetch).not.toHaveBeenCalled();
    expect(String((plainFetch.mock.calls[0] as unknown[] | undefined)?.[0])).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/models/);
  });
});

// GatewayRequestError messages never contain a host or address.
it('refusal messages carry only the reason code', () => {
  expect(new GatewayRequestError('address_refused').message).toBe('gateway request refused (address_refused)');
});
