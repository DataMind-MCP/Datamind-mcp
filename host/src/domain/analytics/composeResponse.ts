/**
 * The one place that turns an agent run into the canonical
 * StructuredAnalyticsResponse (AgentRunResult is an alias of it).
 *
 * Ownership is split on purpose:
 *   summary        <- the LLM, after every figure is checked against the data
 *   tableData      <- deterministic rules over validated tool outputs
 *   chartConfig    <- deterministic rules over validated tool outputs
 *   executionTrace <- recorded by the host while it executed the tools
 *   meta           <- host facts (demo data or live, which LLM adapter)
 */
import {
  MAX_SUMMARY_CHARS,
  structuredAnalyticsResponseSchema,
  type AnalyticsResponseMeta,
  type ExecutionTraceStep,
  type StructuredAnalyticsResponse,
} from './analytics.schemas.js';
import { selectPrimaryVisuals, type ToolOutputRecord } from './deterministicVisuals.js';
import { collectDerivedValues, collectNumericValues, verifySummaryNumbersAgainstData } from './numberVerification.js';

export const EMPTY_SUMMARY = 'No summary was produced for this question.';

export interface ComposeAnalyticsResponseInput {
  readonly summary: string;
  /** Successful tool outputs, in execution order. */
  readonly toolOutputs: readonly ToolOutputRecord[];
  readonly executionTrace: readonly ExecutionTraceStep[];
  readonly meta: AnalyticsResponseMeta;
  /** Numbers that are legitimate without being in the data, e.g. ones the user typed. */
  readonly extraSupportedNumbers?: readonly number[];
  readonly numberCheckMode?: 'flag' | 'strip';
}

export interface ComposedAnalyticsResponse {
  readonly response: StructuredAnalyticsResponse;
  /** Figures in the LLM summary that no tool output supports (for logs and evaluation). */
  readonly unsupportedFigures: readonly string[];
}

/** Build and validate the final response. Throws (a bug, so a 500) if the result breaks the schema. */
export function composeAnalyticsResponse(input: ComposeAnalyticsResponseInput): ComposedAnalyticsResponse {
  const visuals = selectPrimaryVisuals(input.toolOutputs);
  const supported = [
    ...collectNumericValues(input.toolOutputs.map((record) => record.output)),
    // Simple figures derived inside ONE result (shares, column sums/means...); see collectDerivedValues.
    ...input.toolOutputs.flatMap((record) => collectDerivedValues(record.output)),
    ...collectNumericValues(visuals.tableData?.rows ?? []),
    ...(input.extraSupportedNumbers ?? []),
  ];

  const draft = input.summary.trim().slice(0, MAX_SUMMARY_CHARS) || EMPTY_SUMMARY;
  const checked = verifySummaryNumbersAgainstData(draft, supported, { mode: input.numberCheckMode ?? 'flag' });

  const response = structuredAnalyticsResponseSchema.parse({
    // Flags add a few characters; keep the result inside the schema limit.
    summary: checked.summary.slice(0, MAX_SUMMARY_CHARS),
    tableData: visuals.tableData,
    chartConfig: visuals.chartConfig,
    executionTrace: input.executionTrace,
    meta: input.meta,
  });
  return { response, unsupportedFigures: checked.unsupportedFigures };
}
