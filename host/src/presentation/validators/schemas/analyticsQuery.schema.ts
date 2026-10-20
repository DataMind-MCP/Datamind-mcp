import { z } from 'zod';
import { MCP_TOOLS } from '../../../domain/policies/rbac.policy.js';
import { isoDate, safeText } from '../validateRequest.js';

/**
 * Shape only. Business limits (window <= 365 days, limit <= 50, token budget,
 * injection firewall) are enforced by the application-layer semantic validator,
 * so the same rules apply to any future transport (WebSocket, queue, CLI).
 * The bounds here are generous outer walls that stop absurd payloads early.
 */
export const analyticsQuerySchemas = {
  body: z.strictObject({
    prompt: safeText(8_000),
    dateRange: z.strictObject({ startDate: isoDate, endDate: isoDate }).optional(),
    limit: z.number().int().optional(),
    tools: z
      .array(z.enum(MCP_TOOLS))
      .min(1)
      .max(MCP_TOOLS.length)
      .refine((tools) => new Set(tools).size === tools.length, { message: 'Duplicate tools' })
      .optional(),
  }),
};
