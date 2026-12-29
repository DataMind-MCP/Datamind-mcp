import { QueryClientProvider } from '@tanstack/react-query';
import { createContext, use, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { DataMindApi } from '../api/endpoints';
import type { PublicUser } from '../api/schemas/auth';
import type { SessionManager, SessionState } from '../api/session';
import type { Services } from './services';

const ServicesContext = createContext<Services | null>(null);

/**
 * Provides the API client, the session and the query cache, and restores a
 * session from the refresh cookie once on mount (StrictMode's second effect
 * shares the same in-flight refresh).
 */
export function ServicesProvider({
  services,
  children,
}: {
  readonly services: Services;
  readonly children: ReactNode;
}) {
  useEffect(() => {
    void services.session.restore();
  }, [services]);
  return (
    <ServicesContext value={services}>
      <QueryClientProvider client={services.queryClient}>{children}</QueryClientProvider>
    </ServicesContext>
  );
}

export function useServices(): Services {
  const services = use(ServicesContext);
  if (!services) throw new Error('useServices must be used inside <ServicesProvider>');
  return services;
}

export const useApi = (): DataMindApi => useServices().api;
export const useSessionManager = (): SessionManager => useServices().session;

/** The session state; re-renders on sign-in, refresh, expiry and sign-out. */
export function useSession(): SessionState {
  const { session } = useServices();
  return useSyncExternalStore(session.subscribe, session.getState, session.getState);
}

/** The signed-in user (only inside RequireAuth, where it is always set). */
export function useCurrentUser(): PublicUser {
  const { user } = useSession();
  if (!user) throw new Error('useCurrentUser must be used inside <RequireAuth>');
  return user;
}
