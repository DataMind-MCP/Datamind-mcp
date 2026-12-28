/**
 * Host -> FastMCP service-to-service token.
 *
 * Every MCP tool call carries a 60-second token that proves the call came
 * from the host and says on whose behalf (sub + role), so the Python server
 * can reject direct tool execution and re-check RBAC itself.
 *
 * Format: compact JWS, HS256, built with crypto.createHmac:
 *   base64url(header) . base64url(payload) . base64url(HMAC-SHA256(secret, h.p))
 * Any JWT library (PyJWT on the Python side) can verify it.
 *
 * `aud`/`iss` are fixed and differ from user access tokens, so even when the
 * dev-only fallback key (JWT_ACCESS_SECRET) is in use, an internal token is
 * never accepted as an access token and vice versa.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import { isRole, type Role } from '../../domain/policies/rbac.policy.js';

export const INTERNAL_TOKEN_TTL_SECONDS = 60;
export const INTERNAL_TOKEN_ISSUER = 'datamind-host';
export const INTERNAL_TOKEN_AUDIENCE = 'datamind-mcp';
const CLOCK_SKEW_SECONDS = 5;
const HEADER = { alg: 'HS256', typ: 'JWT' } as const;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

export interface InternalTokenClaims {
  readonly sub: string;
  readonly role: Role;
  readonly iat: number;
  readonly exp: number;
  readonly iss: typeof INTERNAL_TOKEN_ISSUER;
  readonly aud: typeof INTERNAL_TOKEN_AUDIENCE;
  /** Unique id: lets the MCP server reject replays within the 60s window if it wants to. */
  readonly jti: string;
  /** MCP 1.3.0: the external source of this request (absent = internal stores). */
  readonly dms?: SourceClaim;
}

/** `dms`: data source id, connection version and mapping version, set only by the Host. */
export interface SourceClaim {
  readonly id: string;
  readonly cv: number;
  readonly mv: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_VERSION = 2_147_483_647;

const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_VERSION;

/** Exactly `{id, cv, mv}` with a lowercase UUID and versions >= 1; anything else is refused. */
export function isSourceClaim(value: unknown): value is SourceClaim {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value).sort();
  if (keys.join(',') !== 'cv,id,mv') return false;
  const { id, cv, mv } = value as Record<string, unknown>;
  return typeof id === 'string' && UUID_RE.test(id) && isVersion(cv) && isVersion(mv);
}

const encode = (value: object): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

export class InternalTokenService {
  private readonly key: Buffer;

  constructor(
    secret: string,
    private readonly now: () => number = Date.now,
  ) {
    if (secret.length < 32) throw new RangeError('Internal service secret must be at least 32 characters');
    this.key = Buffer.from(secret, 'utf8');
  }

  generateInternalMcpToken(userId: string, role: string, dms?: SourceClaim): string {
    if (typeof userId !== 'string' || userId.length === 0 || userId.length > 128) {
      throw new RangeError('userId must be a non-empty string');
    }
    if (!isRole(role)) throw new RangeError(`Unknown role '${role}'`);
    if (dms !== undefined && !isSourceClaim(dms)) throw new RangeError('dms must be {id, cv, mv}');

    const iat = Math.floor(this.now() / 1000);
    const claims: InternalTokenClaims = {
      sub: userId,
      role,
      iat,
      exp: iat + INTERNAL_TOKEN_TTL_SECONDS,
      iss: INTERNAL_TOKEN_ISSUER,
      aud: INTERNAL_TOKEN_AUDIENCE,
      jti: randomUUID(),
      ...(dms ? { dms: { id: dms.id, cv: dms.cv, mv: dms.mv } } : {}),
    };
    const signingInput = `${encode(HEADER)}.${encode(claims)}`;
    return `${signingInput}.${this.sign(signingInput).toString('base64url')}`;
  }

  /** Verifies signature (constant time), header, issuer, audience, lifetime and claim types. */
  verifyInternalMcpToken(token: string): InternalTokenClaims {
    const invalid = (): never => {
      throw new UnauthorizedError('Invalid internal service token');
    };
    if (typeof token !== 'string' || token.length > 2048) return invalid();
    const parts = token.split('.');
    if (parts.length !== 3 || !parts.every((part) => B64URL_RE.test(part))) return invalid();
    const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

    // Signature first: nothing from an unauthenticated payload is trusted or parsed before this.
    const expected = this.sign(`${headerPart}.${payloadPart}`);
    const actual = Buffer.from(signaturePart, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return invalid();

    let header: unknown;
    let payload: unknown;
    try {
      header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
      payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
    } catch {
      return invalid();
    }
    if (typeof header !== 'object' || header === null || (header as Record<string, unknown>)['alg'] !== 'HS256') {
      return invalid();
    }
    if (typeof payload !== 'object' || payload === null) return invalid();

    const claims = payload as Record<string, unknown>;
    const { sub, role, iat, exp, iss, aud, jti, dms } = claims;
    if (dms !== undefined && !isSourceClaim(dms)) return invalid();
    const nowSeconds = Math.floor(this.now() / 1000);
    if (
      typeof sub !== 'string' ||
      sub.length === 0 ||
      !isRole(role) ||
      typeof iat !== 'number' ||
      typeof exp !== 'number' ||
      typeof jti !== 'string' ||
      iss !== INTERNAL_TOKEN_ISSUER ||
      aud !== INTERNAL_TOKEN_AUDIENCE
    ) {
      return invalid();
    }
    if (exp - iat > INTERNAL_TOKEN_TTL_SECONDS || exp <= iat) return invalid();
    if (iat > nowSeconds + CLOCK_SKEW_SECONDS) return invalid();
    if (exp + CLOCK_SKEW_SECONDS <= nowSeconds) throw new UnauthorizedError('Internal service token expired');

    return {
      sub,
      role,
      iat,
      exp,
      iss: INTERNAL_TOKEN_ISSUER,
      aud: INTERNAL_TOKEN_AUDIENCE,
      jti,
      ...(dms === undefined ? {} : { dms: { id: dms.id, cv: dms.cv, mv: dms.mv } }),
    };
  }

  private sign(input: string): Buffer {
    return createHmac('sha256', this.key).update(input, 'utf8').digest();
  }
}
