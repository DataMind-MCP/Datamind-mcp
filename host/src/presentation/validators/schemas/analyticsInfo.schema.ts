import { z } from 'zod';
import { MAX_SESSION_PAGE_SIZE } from '../../../domain/interfaces/IQuerySessionRepository.js';
import { queryInt } from '../validateRequest.js';

export const sessionListSchemas = {
  query: z.strictObject({
    limit: queryInt(1, MAX_SESSION_PAGE_SIZE).optional(),
    cursor: z.uuid().optional(),
  }),
};

/** GET /analytics/sessions/:sessionId and /:sessionId/trace (no query, no body). */
export const sessionDetailSchemas = {
  params: z.strictObject({ sessionId: z.uuid() }),
  query: z.strictObject({}),
};
