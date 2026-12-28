/**
 * TanStack Query hooks over the typed endpoints. Rules:
 * - every key starts with `dm` and holds only filter values (no tokens, no
 *   emails); the whole cache is cleared when the session ends (services.ts);
 * - the query's AbortSignal is passed to fetch, so leaving a screen cancels
 *   its requests;
 * - retries follow `retryOnce` (queryClient.ts): one retry for transient
 *   failures only.
 * Screens (P6-12..P6-18) use these hooks; nothing here fabricates data.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Role } from './schemas/common';
import type {
  AiProviderCreateBody,
  AiProviderTestBody,
  AiProviderUpdateBody,
} from './schemas/aiProviders';
import type {
  ActivateBody,
  ConnectionVersionBody,
  CreateMappingBody,
  DataSourceCreateBody,
  PreviewBody,
  SourceGrants,
} from './schemas/dataSources';
import { useApi } from '../app/ServicesProvider';
import type {
  AdminUserListQuery,
  CursorQuery,
  CustomerActivityQuery,
  CustomerListQuery,
  OverviewQuery,
} from './endpoints';

export const queryKeys = {
  all: ['dm'] as const,
  capabilities: () => ['dm', 'capabilities'] as const,
  overview: (query: OverviewQuery) => ['dm', 'overview', query] as const,
  customers: (query: CustomerListQuery) => ['dm', 'customers', 'list', query] as const,
  customer: (customerId: string) => ['dm', 'customers', 'detail', customerId] as const,
  customerActivity: (customerId: string, query: CustomerActivityQuery) =>
    ['dm', 'customers', 'activity', customerId, query] as const,
  churnOverview: (top: number | undefined) => ['dm', 'churn', 'overview', top ?? null] as const,
  modelMetrics: () => ['dm', 'churn', 'model-metrics'] as const,
  sessions: (query: CursorQuery) => ['dm', 'sessions', 'list', query] as const,
  session: (sessionId: string) => ['dm', 'sessions', 'detail', sessionId] as const,
  sessionTrace: (sessionId: string) => ['dm', 'sessions', 'trace', sessionId] as const,
  systemStatus: () => ['dm', 'system', 'status'] as const,
  adminUsers: (query: AdminUserListQuery) => ['dm', 'admin', 'users', query] as const,
  aiProviders: () => ['dm', 'admin', 'ai-providers'] as const,
  dataSources: () => ['dm', 'admin', 'data-sources'] as const,
  dataSource: (sourceId: string) => ['dm', 'admin', 'data-sources', sourceId] as const,
  discovery: (sourceId: string, discoveryId: string) =>
    ['dm', 'admin', 'data-sources', sourceId, 'discovery', discoveryId] as const,
  selectableSources: () => ['dm', 'selectable-sources'] as const,
};

/**
 * A session the Host still reports as running is read again every 2 s until
 * it ends. After a cancel, the workspace refreshes the list before the Host has
 * closed the run, so without this Query History kept showing "Running" (P6-18).
 */
export const RUNNING_POLL_MS = 2_000;
const pollWhileRunning = (running: boolean) => (running ? RUNNING_POLL_MS : false);

interface Enabled {
  /** False for roles that may not call the endpoint (the Host would answer 403). */
  readonly enabled?: boolean;
}

export function useCapabilities() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.capabilities(),
    queryFn: ({ signal }) => api.capabilities(signal),
    staleTime: 5 * 60_000,
  });
}

export function useOverview(query: OverviewQuery = {}) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.overview(query),
    queryFn: ({ signal }) => api.overview(query, signal),
  });
}

export function useCustomers(query: CustomerListQuery = {}) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.customers(query),
    queryFn: ({ signal }) => api.customers(query, signal),
    // Keep the current page on screen while the next one loads.
    placeholderData: keepPreviousData,
  });
}

export function useCustomer(customerId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.customer(customerId),
    queryFn: ({ signal }) => api.customer(customerId, signal),
  });
}

export function useCustomerActivity(
  customerId: string,
  query: CustomerActivityQuery = {},
  { enabled = true }: Enabled = {},
) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.customerActivity(customerId, query),
    queryFn: ({ signal }) => api.customerActivity(customerId, query, signal),
    enabled,
  });
}

export function useChurnOverview(top?: number) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.churnOverview(top),
    queryFn: ({ signal }) => api.churnOverview(top === undefined ? {} : { top }, signal),
  });
}

export function useModelMetrics() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.modelMetrics(),
    queryFn: ({ signal }) => api.modelMetrics(signal),
  });
}

export function useSessions(query: CursorQuery = {}) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.sessions(query),
    queryFn: ({ signal }) => api.sessions(query, signal),
    placeholderData: keepPreviousData,
    refetchInterval: (q) =>
      pollWhileRunning(q.state.data?.items.some((s) => s.status === 'running') ?? false),
  });
}

export function useQuerySession(sessionId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.session(sessionId),
    queryFn: ({ signal }) => api.session(sessionId, signal),
    refetchInterval: (q) => pollWhileRunning(q.state.data?.status === 'running'),
  });
}

export function useSessionTrace(sessionId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.sessionTrace(sessionId),
    queryFn: ({ signal }) => api.sessionTrace(sessionId, signal),
    refetchInterval: (q) => pollWhileRunning(q.state.data?.status === 'running'),
  });
}

/** `POST /churn/predict` (ADMIN, DATA_ANALYST): scores on request; nothing is stored, so no cache entry. */
export function usePredictChurn() {
  const api = useApi();
  return useMutation({
    mutationFn: (customerIds: readonly string[]) => api.predictChurn(customerIds),
  });
}

/**
 * User administration mutations (ADMIN; the Host checks the role again).
 * Each success refetches the user lists, so the table shows the Host's state.
 */
export function useAdminUserMutations() {
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['dm', 'admin', 'users'] });
  return {
    create: useMutation({
      mutationFn: (body: {
        readonly email: string;
        readonly password: string;
        readonly role: Role;
      }) => api.createUser(body),
      onSuccess: refresh,
    }),
    setRole: useMutation({
      mutationFn: ({ userId, role }: { readonly userId: string; readonly role: Role }) =>
        api.setUserRole(userId, role),
      onSuccess: refresh,
    }),
    deactivate: useMutation({
      mutationFn: (userId: string) => api.deactivateUser(userId),
      onSuccess: refresh,
    }),
    reactivate: useMutation({
      mutationFn: (userId: string) => api.reactivateUser(userId),
      onSuccess: refresh,
    }),
  };
}

/** Every call runs fresh checks on the Host; `refetchInterval` re-checks while the caller is mounted. */
export function useSystemStatus({
  enabled = true,
  refetchInterval,
}: Enabled & { readonly refetchInterval?: number } = {}) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.systemStatus(),
    queryFn: ({ signal }) => api.systemStatus(signal),
    enabled,
    ...(refetchInterval === undefined ? {} : { refetchInterval }),
  });
}

export function useAdminUsers(query: AdminUserListQuery = {}, { enabled = true }: Enabled = {}) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.adminUsers(query),
    queryFn: ({ signal }) => api.adminUsers(query, signal),
    enabled,
  });
}

/**
 * `GET /admin/ai-providers` (ADMIN). Reads the Host database only: opening the
 * screen never contacts a provider. Short stale time, because activation on
 * another tab or Host instance changes it.
 */
export function useAiProviders({ enabled = true }: Enabled = {}) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.aiProviders(),
    queryFn: ({ signal }) => api.aiProviders(signal),
    enabled,
    staleTime: 10_000,
  });
}

/**
 * AI provider administration (ADMIN; the Host checks the role again). Rules:
 * - `gcTime: 0` on every mutation, so a settled mutation (whose variables may
 *   hold an API key) leaves the mutation cache as soon as no component observes
 *   it; callers that send a key also `reset()` after the call settles
 *   (features/settings/AiProviders.tsx), and nothing renders `variables`;
 * - no key is ever part of a query key or of cached query data (responses never
 *   carry one);
 * - every success refetches the list; activation also refetches capabilities
 *   and the system status, which report the active provider.
 */
export function useAiProviderMutations() {
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.aiProviders() });
  const refreshActive = () =>
    Promise.all([
      refresh(),
      queryClient.invalidateQueries({ queryKey: queryKeys.capabilities() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus() }),
    ]);
  const gcTime = 0;
  return {
    testCandidate: useMutation({
      mutationFn: (body: AiProviderTestBody) => api.testAiProvider(body),
      gcTime,
    }),
    createConfig: useMutation({
      mutationFn: (body: AiProviderCreateBody) => api.createAiProvider(body),
      onSuccess: refresh,
      gcTime,
    }),
    updateConfig: useMutation({
      mutationFn: ({
        configId,
        body,
      }: {
        readonly configId: string;
        readonly body: AiProviderUpdateBody;
      }) => api.updateAiProvider(configId, body),
      onSettled: refresh,
      gcTime,
    }),
    refreshModels: useMutation({
      mutationFn: (configId: string) => api.refreshAiProviderModels(configId),
      // The Host records the check result on the configuration.
      onSettled: refresh,
      gcTime,
    }),
    inferenceTest: useMutation({
      mutationFn: (configId: string) => api.inferenceTestAiProvider(configId),
      onSettled: refresh,
      gcTime,
    }),
    activate: useMutation({
      mutationFn: (configId: string) => api.activateAiProvider(configId),
      onSuccess: (data) => {
        queryClient.setQueryData(queryKeys.aiProviders(), data);
        return refreshActive();
      },
      // A failed activation records the failed check; the active provider is unchanged.
      onError: refresh,
      gcTime,
    }),
    disable: useMutation({
      mutationFn: (configId: string) => api.disableAiProvider(configId),
      onSettled: refresh,
      gcTime,
    }),
    enable: useMutation({
      mutationFn: (configId: string) => api.enableAiProvider(configId),
      onSettled: refresh,
      gcTime,
    }),
    remove: useMutation({
      mutationFn: (configId: string) => api.removeAiProvider(configId),
      onSettled: refresh,
      gcTime,
    }),
  };
}

// ---- REST 1.2.0 External Data Sources Extension ---------------------------

export function useDataSources(options: Enabled = {}) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.dataSources(),
    queryFn: ({ signal }) => api.dataSources(signal),
    staleTime: 10_000,
    enabled: options.enabled ?? true,
  });
}

export function useDataSource(sourceId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.dataSource(sourceId),
    queryFn: ({ signal }) => api.dataSource(sourceId, signal),
    staleTime: 5_000,
  });
}

export function useDiscovery(sourceId: string, discoveryId: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.discovery(sourceId, discoveryId ?? 'none'),
    queryFn: ({ signal }) => api.discovery(sourceId, discoveryId ?? '', signal),
    enabled: discoveryId !== null,
    staleTime: Infinity,
  });
}

/** Sources the caller may select in the AI Workspace (internal first). */
export function useSelectableSources() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.selectableSources(),
    queryFn: ({ signal }) => api.selectableSources(signal),
    staleTime: 30_000,
  });
}

/**
 * Data-source mutations. Password-carrying variables (create, new connection
 * version) are never cached: `gcTime: 0`, and the components reset the
 * mutation once it settles. Previews are never cached either (masked rows of
 * a real database).
 */
export function useDataSourceMutations() {
  const api = useApi();
  const queryClient = useQueryClient();
  const refreshList = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.dataSources() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.selectableSources() }),
    ]);
  const refreshOne = (sourceId: string) =>
    Promise.all([
      refreshList(),
      queryClient.invalidateQueries({ queryKey: queryKeys.dataSource(sourceId) }),
    ]);
  const gcTime = 0;
  return {
    create: useMutation({
      mutationFn: (body: DataSourceCreateBody) => api.createDataSource(body),
      onSuccess: refreshList,
      gcTime,
    }),
    addConnectionVersion: useMutation({
      mutationFn: ({
        sourceId,
        body,
      }: {
        readonly sourceId: string;
        readonly body: ConnectionVersionBody;
      }) => api.addConnectionVersion(sourceId, body),
      onSettled: (_d, _e, v) => refreshOne(v.sourceId),
      gcTime,
    }),
    test: useMutation({
      mutationFn: (sourceId: string) => api.testDataSource(sourceId),
      onSettled: (_d, _e, sourceId) => refreshOne(sourceId),
      gcTime,
    }),
    disable: useMutation({
      mutationFn: (sourceId: string) => api.disableDataSource(sourceId),
      onSettled: (_d, _e, sourceId) => refreshOne(sourceId),
      gcTime,
    }),
    enable: useMutation({
      mutationFn: (sourceId: string) => api.enableDataSource(sourceId),
      onSettled: (_d, _e, sourceId) => refreshOne(sourceId),
      gcTime,
    }),
    remove: useMutation({
      mutationFn: (sourceId: string) => api.removeDataSource(sourceId),
      onSettled: refreshList,
      gcTime,
    }),
    setGrants: useMutation({
      mutationFn: ({
        sourceId,
        grants,
      }: {
        readonly sourceId: string;
        readonly grants: SourceGrants;
      }) => api.setDataSourceGrants(sourceId, grants),
      onSettled: (_d, _e, v) => refreshOne(v.sourceId),
      gcTime,
    }),
    setAiProcessing: useMutation({
      mutationFn: ({ sourceId, allow }: { readonly sourceId: string; readonly allow: boolean }) =>
        api.setDataSourceAiProcessing(sourceId, allow),
      onSettled: (_d, _e, v) => refreshOne(v.sourceId),
      gcTime,
    }),
    discover: useMutation({
      mutationFn: (sourceId: string) => api.discoverDataSource(sourceId),
      gcTime,
    }),
    preview: useMutation({
      mutationFn: ({ sourceId, body }: { readonly sourceId: string; readonly body: PreviewBody }) =>
        api.previewDataSource(sourceId, body),
      gcTime,
    }),
    createMapping: useMutation({
      mutationFn: ({
        sourceId,
        body,
      }: {
        readonly sourceId: string;
        readonly body: CreateMappingBody;
      }) => api.createMapping(sourceId, body),
      onSettled: (_d, _e, v) => refreshOne(v.sourceId),
      gcTime,
    }),
    validateMapping: useMutation({
      mutationFn: ({
        sourceId,
        version,
      }: {
        readonly sourceId: string;
        readonly version: number;
      }) => api.validateMapping(sourceId, version),
      onSettled: (_d, _e, v) => refreshOne(v.sourceId),
      gcTime,
    }),
    testMapping: useMutation({
      mutationFn: ({
        sourceId,
        version,
      }: {
        readonly sourceId: string;
        readonly version: number;
      }) => api.testMapping(sourceId, version),
      onSettled: (_d, _e, v) => refreshOne(v.sourceId),
      gcTime,
    }),
    activate: useMutation({
      mutationFn: ({
        sourceId,
        body,
      }: {
        readonly sourceId: string;
        readonly body: ActivateBody;
      }) => api.activateDataSource(sourceId, body),
      onSettled: (_d, _e, v) => refreshOne(v.sourceId),
      gcTime,
    }),
  };
}
