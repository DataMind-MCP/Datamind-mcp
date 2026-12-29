/**
 * Outbound policy for Anthropic-format gateways (the only LLM URL an ADMIN can
 * choose). Same address rules as the external-source egress resolver
 * (server/app/datasources/egress.py), stricter because an LLM gateway is always
 * a public service: no private allowlist and no loopback mode.
 *
 * Every request:
 * 1. URL: https, default port, a DNS host name on the effective allowlist
 *    (built-ins plus LLM_GATEWAY_ALLOWED_HOSTS), no credentials, no fragment.
 * 2. DNS: the name is resolved on every request (no cache) and EVERY address
 *    must be public unicast. Loopback, private (RFC 1918, 100.64/10,
 *    198.18/15, fc00::/7), link-local, cloud metadata, unspecified,
 *    multicast, broadcast, documentation and reserved ranges are refused;
 *    IPv4-mapped and NAT64 IPv6 addresses are judged by their IPv4 address.
 * 3. Connect: the socket is opened to a checked address (pinned, so a second
 *    DNS answer cannot change the destination), TLS verifies the certificate
 *    for the host name, and the connected peer address is checked again
 *    before one byte of the request (or the key) is written.
 * 4. Redirects are never followed: any 3xx fails the request.
 * 5. A new connection per request (no pooling), an idle timeout, the caller's
 *    abort signal, and a response size cap.
 *
 * Errors carry a fixed reason code only, never the host name or an address.
 */
import { promises as dns } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { isIP, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { BUILT_IN_GATEWAY_HOSTS, isGatewayHostname } from '../../domain/analytics/llmProviders.js';

export type GatewayRefusalReason =
  | 'invalid_url'
  | 'host_not_allowed'
  | 'unresolvable'
  | 'address_refused'
  | 'peer_refused'
  | 'redirect_refused'
  | 'response_too_large'
  | 'connect_failed'
  | 'timeout';

/** Refusals that must not be retried (policy decisions, not network trouble). */
export const POLICY_REFUSALS: ReadonlySet<GatewayRefusalReason> = new Set([
  'invalid_url',
  'host_not_allowed',
  'address_refused',
  'peer_refused',
  'redirect_refused',
]);

export class GatewayRequestError extends Error {
  constructor(readonly reason: GatewayRefusalReason) {
    super(`gateway request refused (${reason})`);
    this.name = 'GatewayRequestError';
  }
}

// ---------------------------------------------------------------------------
// Address classification
// ---------------------------------------------------------------------------

type Cidr = readonly [bigint, number];

function ipv4ToBigInt(text: string): bigint {
  return text.split('.').reduce((acc, part) => (acc << 8n) | BigInt(Number(part)), 0n);
}

function ipv6ToBigInt(text: string): bigint {
  let value = text.toLowerCase();
  // Embedded dotted IPv4 tail (::ffff:1.2.3.4, 64:ff9b::1.2.3.4).
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (dotted?.[1]) {
    const v4 = ipv4ToBigInt(dotted[1]);
    value = `${value.slice(0, -dotted[1].length)}${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
  }
  const [head = '', tail] = value.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = tail === undefined ? [] : tail ? tail.split(':') : [];
  const missing = tail === undefined ? 0 : 8 - headParts.length - tailParts.length;
  const parts = [...headParts, ...Array<string>(missing).fill('0'), ...tailParts];
  return parts.reduce((acc, part) => (acc << 16n) | BigInt(parseInt(part || '0', 16)), 0n);
}

const v4 = (text: string): Cidr => {
  const [base = '', bits = '32'] = text.split('/');
  return [ipv4ToBigInt(base), Number(bits)];
};
const v6 = (text: string): Cidr => {
  const [base = '', bits = '128'] = text.split('/');
  return [ipv6ToBigInt(base), Number(bits)];
};
const within = (address: bigint, [base, bits]: Cidr, width: number): boolean => {
  const shift = BigInt(width - bits);
  return address >> shift === base >> shift;
};

/** Cloud metadata endpoints (refused even if a range rule changed). */
const METADATA_V4 = ['169.254.169.254', '169.254.170.2', '100.100.100.200'].map(ipv4ToBigInt);
const METADATA_V6 = ['fd00:ec2::254'].map(ipv6ToBigInt);

/** Every IPv4 range that is not public unicast (IANA special-purpose registry). */
const REFUSED_V4: readonly Cidr[] = [
  '0.0.0.0/8', // "this network", unspecified
  '10.0.0.0/8', // private
  '100.64.0.0/10', // shared address space (CGNAT; includes 100.100.100.200)
  '127.0.0.0/8', // loopback
  '169.254.0.0/16', // link-local, cloud metadata
  '172.16.0.0/12', // private
  '192.0.0.0/24', // IETF protocol assignments
  '192.0.2.0/24', // documentation
  '192.88.99.0/24', // 6to4 relay anycast
  '192.168.0.0/16', // private
  '198.18.0.0/15', // benchmarking
  '198.51.100.0/24', // documentation
  '203.0.113.0/24', // documentation
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved, broadcast
].map(v4);

/** IPv6: only global unicast 2000::/3 is reachable, minus its special ranges. */
const GLOBAL_UNICAST_V6 = v6('2000::/3');
const REFUSED_V6: readonly Cidr[] = [
  '2001::/23', // IETF protocol assignments (Teredo, ORCHID, benchmarking)
  '2001:db8::/32', // documentation
  '2002::/16', // 6to4 (can embed any IPv4 address)
  '3fff::/20', // documentation
].map(v6);
const MAPPED_V4 = v6('::ffff:0:0/96');
const NAT64 = v6('64:ff9b::/96');

/** Canonical comparable form: IPv4-mapped / NAT64 IPv6 become their IPv4 text. */
export function normalizeAddress(address: string): string {
  const bare = address.replace(/^\[|\]$/g, '').split('%', 1)[0] ?? '';
  if (isIP(bare) === 6) {
    const value = ipv6ToBigInt(bare);
    if (within(value, MAPPED_V4, 128) || within(value, NAT64, 128)) {
      const low = value & 0xffffffffn;
      return [24n, 16n, 8n, 0n].map((s) => ((low >> s) & 0xffn).toString()).join('.');
    }
    return value.toString(16);
  }
  return bare;
}

/** True only for a public unicast address an LLM gateway may live on. */
export function isPublicGatewayAddress(address: string): boolean {
  const normalized = normalizeAddress(address);
  const family = isIP(normalized);
  if (family === 4) {
    const value = ipv4ToBigInt(normalized);
    if (METADATA_V4.includes(value)) return false;
    return !REFUSED_V4.some((cidr) => within(value, cidr, 32));
  }
  if (family === 0 && /^[0-9a-f]+$/.test(normalized)) {
    const value = BigInt(`0x${normalized}`);
    if (METADATA_V6.includes(value)) return false;
    if (!within(value, GLOBAL_UNICAST_V6, 128)) return false;
    return !REFUSED_V6.some((cidr) => within(value, cidr, 128));
  }
  return false;
}

// ---------------------------------------------------------------------------
// Guarded fetch
// ---------------------------------------------------------------------------

export const GATEWAY_PORT = 443;
export const MAX_RESOLVED_ADDRESSES = 16;
const MAX_CONNECT_ATTEMPTS = 3;
const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
/** Above the transport's 2,000,000-character cap even for multi-byte text. */
const DEFAULT_MAX_RESPONSE_BYTES = 8_000_000;
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

export interface GatewayFetchOptions {
  /** Effective exact-match allowlist (config.llm.gatewayAllowedHosts). */
  readonly allowedHosts: readonly string[];
  /** All addresses of a name; default dns.lookup({ all: true }). */
  readonly resolve?: (hostname: string) => Promise<readonly string[]>;
  /** Opens a connected socket to one checked address; default TLS to port 443 verifying the host name. */
  readonly connect?: (address: string, hostname: string, timeoutMs: number) => Promise<Socket>;
  /** Address rule; tests substitute it to reach a local server. */
  readonly isAllowedAddress?: (address: string) => boolean;
  readonly idleTimeoutMs?: number;
  readonly connectTimeoutMs?: number;
  readonly maxResponseBytes?: number;
}

const systemResolve = async (hostname: string): Promise<readonly string[]> =>
  (await dns.lookup(hostname, { all: true, verbatim: true })).map((entry) => entry.address);

function tlsSocket(address: string, hostname: string, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = tlsConnect({
      host: address,
      port: GATEWAY_PORT,
      servername: hostname, // SNI and certificate check against the name, not the address
      ALPNProtocols: ['http/1.1'],
      rejectUnauthorized: true,
    });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new GatewayRequestError('timeout'));
    }, timeoutMs);
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** Validated target of one request; throws before any DNS lookup when the URL is not acceptable. */
export function gatewayTarget(input: string, allowedHosts: readonly string[]): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new GatewayRequestError('invalid_url');
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password || url.hash) {
    throw new GatewayRequestError('invalid_url');
  }
  if (!isGatewayHostname(url.hostname)) throw new GatewayRequestError('invalid_url');
  if (!allowedHosts.includes(url.hostname)) throw new GatewayRequestError('host_not_allowed');
  return url;
}

/** Resolves the name now and checks every address; one refused address refuses the request. */
export async function resolveChecked(
  hostname: string,
  resolve: (hostname: string) => Promise<readonly string[]>,
  isAllowedAddress: (address: string) => boolean,
): Promise<readonly string[]> {
  let raw: readonly string[];
  try {
    raw = await resolve(hostname);
  } catch {
    throw new GatewayRequestError('unresolvable');
  }
  const listed = raw.slice(0, MAX_RESOLVED_ADDRESSES * 4);
  if (listed.length === 0) throw new GatewayRequestError('unresolvable');
  // Only IP literals, and every one must pass (a mixed answer is a rebinding attempt).
  if (!listed.every((address) => isIP(address.split('%', 1)[0] ?? '') !== 0 && isAllowedAddress(address))) {
    throw new GatewayRequestError('address_refused');
  }
  return [...new Set(listed)].slice(0, MAX_RESOLVED_ADDRESSES);
}

function headerRecord(headers: HeadersInit | undefined, hostname: string): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(headers).forEach((value, name) => {
    out[name] = value;
  });
  out.host = hostname;
  out.connection = 'close';
  return out;
}

function responseHeaders(message: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(message.headers)) {
    if (value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  return headers;
}

/**
 * A fetch for gateway URLs only. Body must be a string (the transports send
 * JSON); there is no redirect following, cookie jar or connection reuse.
 */
export function createGatewayFetch(options: GatewayFetchOptions): typeof fetch {
  const resolve = options.resolve ?? systemResolve;
  const connect = options.connect ?? tlsSocket;
  const isAllowedAddress = options.isAllowedAddress ?? isPublicGatewayAddress;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const allowedHosts = Object.freeze([...options.allowedHosts]);

  const openChecked = async (addresses: readonly string[], hostname: string, signal: AbortSignal | null | undefined) => {
    let lastError: unknown = new GatewayRequestError('connect_failed');
    for (const address of addresses.slice(0, MAX_CONNECT_ATTEMPTS)) {
      if (signal?.aborted) throw signal.reason;
      let socket: Socket;
      try {
        socket = await connect(address, hostname, connectTimeoutMs);
      } catch (error) {
        lastError = error;
        continue;
      }
      // The peer actually connected must be the checked address, and allowed (before any write).
      const peer = socket.remoteAddress;
      if (peer === undefined || normalizeAddress(peer) !== normalizeAddress(address) || !isAllowedAddress(peer)) {
        socket.destroy();
        throw new GatewayRequestError('peer_refused');
      }
      return socket;
    }
    throw lastError instanceof GatewayRequestError ? lastError : new GatewayRequestError('connect_failed');
  };

  const gatewayFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = gatewayTarget(href, allowedHosts);
    const signal = init?.signal;
    if (signal?.aborted) throw signal.reason;
    if (init?.body !== undefined && init.body !== null && typeof init.body !== 'string') {
      throw new TypeError('gateway fetch sends string bodies only');
    }
    const body = init?.body ?? undefined;
    const addresses = await resolveChecked(url.hostname, resolve, isAllowedAddress);
    const socket = await openChecked(addresses, url.hostname, signal);

    return new Promise<Response>((resolveResponse, reject) => {
      let settled = false;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        req.destroy();
        socket.destroy();
        reject(error);
      };
      const onAbort = () => fail(signal?.reason ?? new Error('aborted'));
      const headers = headerRecord(init?.headers, url.hostname);
      if (typeof body === 'string') headers['content-length'] = String(Buffer.byteLength(body));
      const req = httpRequest({
        method: init?.method ?? 'GET',
        path: `${url.pathname}${url.search}`,
        headers,
        setHost: false,
        createConnection: () => socket,
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      req.setTimeout(idleTimeoutMs, () => fail(new GatewayRequestError('timeout')));
      req.on('error', fail);
      req.on('response', (message) => {
        if (message.statusCode !== undefined && message.statusCode >= 300 && message.statusCode < 400) {
          fail(new GatewayRequestError('redirect_refused'));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        message.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxResponseBytes) {
            fail(new GatewayRequestError('response_too_large'));
            return;
          }
          chunks.push(chunk);
        });
        message.on('error', fail);
        message.on('end', () => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          socket.destroy();
          const status = message.statusCode ?? 502;
          resolveResponse(
            new Response(NULL_BODY_STATUSES.has(status) ? null : Buffer.concat(chunks), {
              status,
              statusText: message.statusMessage ?? '',
              headers: responseHeaders(message),
            }),
          );
        });
      });
      req.end(body);
    });
  };
  return gatewayFetch as typeof fetch;
}

/** Default for adapters built without configuration: the built-in gateways only. */
export const BUILT_IN_GATEWAY_FETCH: typeof fetch = createGatewayFetch({ allowedHosts: BUILT_IN_GATEWAY_HOSTS });
