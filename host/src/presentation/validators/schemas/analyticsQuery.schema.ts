import { z } from 'zod';
import { MCP_TOOLS } from '../../../domain/policies/rbac.policy.js';
import { sourceIdSchema } from '../../../domain/rest/dataSources.schemas.js';
import { isoDate, safeText } from '../validateRequest.js';

/**
 * Shape only. Business limits (window <= 365 days, limit <= 50, token budget,
 * injection firewall) are enforced by the application-layer semantic validator,
 * so the same rules apply to any future transport (WebSocket, queue, CLI).
 * The bounds here are generous outer walls that stop absurd payloads early.
 */
/** Hard cap on the question length (characters); the token budget is checked separately. */
export const MAX_QUESTION_CHARS = 8_000;

export const analyticsQuerySchemas = {
  body: z.strictObject({
    prompt: safeText(MAX_QUESTION_CHARS),
    dateRange: z.strictObject({ startDate: isoDate, endDate: isoDate }).optional(),
    limit: z.number().int().optional(),
    tools: z
      .array(z.enum(MCP_TOOLS))
      .min(1)
      .max(MCP_TOOLS.length)
      .refine((tools) => new Set(tools).size === tools.length, { message: 'Duplicate tools' })
      .optional(),
    /** REST 1.2.0: the session's source; absent or 'internal' = the internal stores. */
    dataSourceId: sourceIdSchema.optional(),
  }),
};
