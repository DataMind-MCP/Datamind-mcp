import type { RequestHandler } from 'express';
import { InjectionDetectedError } from '../../domain/errors/AppError.js';
import { sanitizeAndDetectInjection } from '../../infrastructure/security/injection-guard.js';

export interface InjectionGuardOptions {
  /**
   * Keys whose values are not pattern-scanned. Defaults:
   * - password: a strong password may legitimately contain "--" or "' OR".
   * - prompt: scanned by the Prompt Injection Firewall (same SQL/NoSQL rules
   *   plus prompt-specific ones), which reports a more precise error.
   * Keys themselves ($ operators, __proto__) are checked everywhere.
   */
  readonly skipValueScanKeys?: readonly string[];
}

/**
 * Rejects (does not silently strip) requests whose body or query string
 * contains NoSQL operators, prototype-pollution keys or SQL injection syntax.
 * Silent stripping would hide attacks and can change what a query means.
 * Mount after the JSON parser.
 */
export function injectionGuard(options: InjectionGuardOptions = {}): RequestHandler {
  const skipValueScanKeys = new Set(options.skipValueScanKeys ?? ['password', 'prompt']);

  return (req, res, next) => {
    const findings = [
      ...sanitizeAndDetectInjection(req.query, { skipValueScanKeys }).findings.map((f) => ({
        ...f,
        path: `query.${f.path}`,
      })),
      ...sanitizeAndDetectInjection(req.body, { skipValueScanKeys }).findings.map((f) => ({
        ...f,
        path: `body.${f.path}`,
      })),
    ];
    if (findings.length > 0) {
      res.locals.log?.warn({ findings }, 'injection attempt blocked');
      next(new InjectionDetectedError(findings));
      return;
    }
    next();
  };
}
