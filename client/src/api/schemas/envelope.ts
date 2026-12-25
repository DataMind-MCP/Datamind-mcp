import { z } from 'zod';

/** `meta` of every Host envelope (docs/api/README.md section 1). */
export const metaSchema = z.strictObject({
  traceId: z.string().min(1).max(128),
  instanceId: z.string().max(200).optional(),
  timestamp: z.string(),
});

export const errorBodySchema = z.strictObject({
  code: z.string().min(1).max(64),
  message: z.string().max(2000),
  details: z.unknown().optional(),
});

/** `{ success: true, data, meta, error: null }` with a strict `data` schema. */
export function successEnvelope<T extends z.ZodType>(data: T) {
  return z.strictObject({
    success: z.literal(true),
    data,
    meta: metaSchema,
    error: z.null(),
  });
}

/** `{ success: false, data: null, meta, error }`. */
export const errorEnvelopeSchema = z.strictObject({
  success: z.literal(false),
  data: z.null(),
  meta: metaSchema,
  error: errorBodySchema,
});

export type ResponseMeta = z.infer<typeof metaSchema>;
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;
