import { QueryClient } from '@tanstack/react-query';
import { isApiError } from '../api/errors';

/**
 * At most one automatic retry, and only for failures that may pass on their
 * own (network, timeout, interrupted stream, 502/503/504). 400, 401, 403, 404,
 * 422 and 429 are final: 401 is already handled by the one shared refresh in
 * the API client, and 429 must wait for Retry-After.
 */
export function retryOnce(failureCount: number, error: unknown): boolean {
  return failureCount < 1 && isApiError(error) && error.retryable;
}

/** Server-state cache. Cleared whenever the session ends (services.ts). */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: retryOnce, staleTime: 30_000, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
}
