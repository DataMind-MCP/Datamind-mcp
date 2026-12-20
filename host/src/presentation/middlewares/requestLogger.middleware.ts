import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { pinoHttp } from 'pino-http';
import type { Logger } from '../../infrastructure/logging/logger.js';
import { maskPIIInText, redactSecretsInText } from '../../infrastructure/security/security.utils.js';
import { CORRELATION_HEADER } from './correlationId.middleware.js';

const isProbe = (url: string | undefined): boolean => url !== undefined && url.includes('/health/');

/** Percent-decode so "%40" is seen as "@" by the masking; malformed escapes are kept as is. */
const decodeSafely = (url: string): string => {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
};

/**
 * One structured access-log line per request, bound to the trace id.
 * Must run after correlationIdMiddleware.
 */
export function requestLoggerMiddleware(logger: Logger): RequestHandler {
  const httpLogger = pinoHttp<IncomingMessage, ServerResponse>({
    logger,
    genReqId: (_req, res) => {
      const id = res.getHeader(CORRELATION_HEADER);
      return typeof id === 'string' ? id : randomUUID();
    },
    customAttributeKeys: { reqId: 'traceId' },
    // Health probes hit every few seconds; logging them only adds noise.
    autoLogging: { ignore: (req) => isProbe(req.url) },
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    serializers: {
      req: (req: { method?: string; url?: string; remoteAddress?: string; headers?: Record<string, unknown> }) => ({
        method: req.method,
        // The URL is user-controlled (query strings): mask PII and credentials, cap the length.
        url: req.url === undefined ? undefined : maskPIIInText(redactSecretsInText(decodeSafely(req.url))).slice(0, 512),
        remoteAddress: req.remoteAddress,
        userAgent: req.headers?.['user-agent'],
      }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
    },
  });

  return (req, res, next) => {
    httpLogger(req, res);
    res.locals.log = req.log;
    next();
  };
}
