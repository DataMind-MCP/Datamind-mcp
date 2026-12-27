import { z } from 'zod';
import {
  accountEmail,
  count,
  dataModeSchema,
  isoTimestamp,
  llmProviderSchema,
  mcpToolSchema,
  roleSchema,
  uuid,
} from './common';

export const publicUserSchema = z.strictObject({ id: uuid, email: accountEmail, role: roleSchema });

/** auth.login and auth.refresh. The refresh token is never in the body (HttpOnly cookie). */
export const authSessionDataSchema = z.strictObject({
  user: publicUserSchema,
  accessToken: z.string().min(20),
  tokenType: z.literal('Bearer'),
  accessTokenExpiresAt: isoTimestamp,
});

export const meDataSchema = z.strictObject({ user: publicUserSchema });
export const loggedOutDataSchema = z.strictObject({ loggedOut: z.literal(true) });

export const capabilitiesDataSchema = z.strictObject({
  role: roleSchema,
  allowedTools: z.array(mcpToolSchema),
  mode: dataModeSchema,
  demoFallbackMode: z.boolean(),
  llmProvider: llmProviderSchema,
  /** Optional since REST 1.1.0. */
  llmModel: z.string().max(200).nullable().optional(),
  contractVersion: z.string(),
  limits: z.strictObject({
    maxQuestionChars: count,
    maxQuestionTokens: count,
    maxAgentSteps: count,
    streamTimeoutMs: count,
    maxRows: count,
    maxDateRangeDays: count,
  }),
});

export type PublicUser = z.infer<typeof publicUserSchema>;
export type AuthSessionData = z.infer<typeof authSessionDataSchema>;
export type CapabilitiesData = z.infer<typeof capabilitiesDataSchema>;
