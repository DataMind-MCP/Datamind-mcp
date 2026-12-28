import type { McpToolName } from '../../domain/policies/rbac.policy.js';

/** Syntactically valid analytics query (shape already checked by the presentation layer). */
export interface AnalyticsQueryInput {
  readonly prompt: string;
  readonly dateRange?: { readonly startDate: string; readonly endDate: string } | undefined;
  readonly limit?: number | undefined;
  readonly tools?: readonly McpToolName[] | undefined;
  /** 'internal' (or absent) or the UUID of an external source (REST 1.2.0). */
  readonly dataSourceId?: string | undefined;
}
