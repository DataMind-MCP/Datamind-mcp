import type { Request, RequestHandler, Response } from 'express';
import type { LoggerPort } from '../../application/ports/logger.port.js';
import type { RateLimitDecision, RateLimitStore } from '../../application/ports/rateLimit.port.js';
import { RateLimitExceededError, UnauthorizedError } from '../../domain/errors/AppError.js';
import type { Role } from '../../domain/policies/rbac.policy.js';
import { clientIpKey } from '../http/clientIp.js';

export type RateLimitScope = 'global' | 'ip' | 'user';

export interface RateLimiterOptions {
  readonly store: RateLimitStore;
  readonly scope: RateLimitScope;
  readonly windowMs: number;
  /** Bucket key for this request; `undefined` means the request cannot be keyed. */
  readonly key: (req: Request, res: Response) => string | undefined;
  readonly limit: (req: Request, res: Response) => number;
  /**
   * Publish X-RateLimit-* on allowed responses. Off for the global tier:
   * the cluster-wide counter is operational data an attacker should not see.
   */
  readonly exposeHeaders: boolean;
  readonly logger: LoggerPort;
}

const seconds = (ms: number): number => Math.max(1, Math.ceil(ms / 1000));

function setHeaders(res: Response, decision: RateLimitDecision): void {
  res.setHeader('X-RateLimit-Limit', String(decision.limit));
  res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
  res.setHeader('X-RateLimit-Reset', String(seconds(decision.resetMs)));
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  return (req, res, next) => {
    const key = options.key(req, res);
    if (key === undefined) {
      // A per-user limiter mounted before authentication is a wiring bug: fail closed.
      next(new UnauthorizedError());
      return;
    }

    options.store
      .consume({ key: `${options.scope}:${key}`, limit: options.limit(req, res), windowMs: options.windowMs })
      .then((decision) => {
        if (options.exposeHeaders || !decision.allowed) setHeaders(res, decision);
        if (decision.allowed) {
          next();
          return;
        }
        const retryAfter = seconds(decision.resetMs);
        res.setHeader('Retry-After', String(retryAfter));
        options.logger.warn(
          { scope: options.scope, key: options.scope === 'global' ? 'global' : key, degraded: decision.degraded },
          'rate limit exceeded',
        );
        next(new RateLimitExceededError(retryAfter, options.scope));
      })
      .catch((error: unknown) => {
        // The resilient store already falls back to memory, so reaching this
        // is a bug. Fail open: availability matters more than one missed count.
        options.logger.error({ scope: options.scope, err: error }, 'rate limiter failed; allowing request');
        next();
      });
  };
}

// ---- The three tiers ----

export interface TierConfig {
  readonly store: RateLimitStore;
  readonly logger: LoggerPort;
}

/** Tier 1: one shared bucket for the whole cluster (flood brake). */
export const globalRateLimiter = (cfg: TierConfig & { readonly max: number; readonly windowMs: number }) =>
  createRateLimiter({
    ...cfg,
    scope: 'global',
    windowMs: cfg.windowMs,
    key: () => 'cluster',
    limit: () => cfg.max,
    exposeHeaders: false,
  });

/** Tier 2: per real client IP (brute force / credential stuffing on auth endpoints). */
export const ipRateLimiter = (
  cfg: TierConfig & { readonly max: number; readonly windowMs: number; readonly name: string },
) =>
  createRateLimiter({
    ...cfg,
    scope: 'ip',
    windowMs: cfg.windowMs,
    key: (req) => `${cfg.name}:${clientIpKey(req.ip)}`,
    limit: () => cfg.max,
    exposeHeaders: true,
  });

/** Tier 3: per authenticated user, budget depends on role (expensive LLM/MCP calls). */
export const userRateLimiter = (
  cfg: TierConfig & { readonly windowMs: number; readonly maxByRole: Readonly<Record<Role, number>> },
) =>
  createRateLimiter({
    ...cfg,
    scope: 'user',
    windowMs: cfg.windowMs,
    key: (_req, res) => res.locals.principal?.userId,
    limit: (_req, res) => (res.locals.principal ? cfg.maxByRole[res.locals.principal.role] : 0),
    exposeHeaders: true,
  });
