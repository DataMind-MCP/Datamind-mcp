import { QueryClient } from '@tanstack/react-query';

/**
 * Server-state cache. Retries are off until the API client (next branch) can
 * tell retryable failures (network, 503 with Retry-After) from final ones
 * (400, 401, 403, 429). The cache is cleared on logout.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
}
