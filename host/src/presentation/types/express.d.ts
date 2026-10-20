import type { Logger } from 'pino';
import type { Principal } from '../../domain/entities/principal.js';

declare global {
  namespace Express {
    interface Locals {
      /** Set by correlationId.middleware (first middleware in the chain). */
      traceId: string;
      /** Set by instanceId.middleware when EXPOSE_INSTANCE_ID=true. */
      instanceId?: string;
      /** Set by requestContext.middleware; aborted on client disconnect or timeout. */
      signal: AbortSignal;
      /** Request-scoped logger already bound to traceId. */
      log: Logger;
      /** Set by authenticate.middleware. */
      principal?: Principal;
      /** Set by validateRequest(): parsed params/query/body. */
      validated?: Readonly<Record<string, unknown>>;
    }
  }
}

export {};
