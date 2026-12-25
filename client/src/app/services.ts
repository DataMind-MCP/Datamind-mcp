import type { QueryClient } from '@tanstack/react-query';
import { createApi, type DataMindApi } from '../api/endpoints';
import { ApiClient, type ApiClientOptions } from '../api/http';
import { SessionManager } from '../api/session';
import { createQueryClient } from './queryClient';

/** Everything that talks to the Host, created once per page load (or per test). */
export interface Services {
  readonly client: ApiClient;
  readonly session: SessionManager;
  readonly api: DataMindApi;
  readonly queryClient: QueryClient;
}

export interface ServicesOptions extends Partial<Pick<ApiClientOptions, 'fetch' | 'origin'>> {
  /** Same-origin API prefix from the validated env (`/api/v1`). */
  readonly baseUrl: string;
  readonly queryClient?: QueryClient;
}

export function createServices(options: ServicesOptions): Services {
  const client = new ApiClient({
    baseUrl: options.baseUrl,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.origin ? { origin: options.origin } : {}),
  });
  const session = new SessionManager(client);
  const queryClient = options.queryClient ?? createQueryClient();
  // Cached server data belongs to the user who fetched it: drop it on every
  // sign-out, expiry or reuse detection, so the next user never sees it.
  session.onSessionEnd(() => {
    queryClient.cancelQueries().catch(() => undefined);
    queryClient.clear();
  });
  return { client, session, api: createApi(client), queryClient };
}
