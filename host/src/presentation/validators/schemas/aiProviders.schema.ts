/**
 * admin.aiProviders.* request schemas: the REST contract mirrors from
 * domain/rest/restContract.schemas.ts, strict everywhere (no query string,
 * unknown body keys refused). `apiKey` is never trimmed or transformed.
 */
import { z } from 'zod';
import {
  aiProviderConfigPathSchema,
  aiProviderCreateBodySchema,
  aiProviderInferenceTestBodySchema,
  aiProviderTestBodySchema,
  aiProviderUpdateBodySchema,
  emptyBodySchema,
} from '../../../domain/rest/restContract.schemas.js';

const noQuery = z.strictObject({});

export const listAiProvidersSchemas = { query: noQuery };

export const testAiProviderSchemas = { query: noQuery, body: aiProviderTestBodySchema };

export const createAiProviderSchemas = { query: noQuery, body: aiProviderCreateBodySchema };

export const updateAiProviderSchemas = { params: aiProviderConfigPathSchema, query: noQuery, body: aiProviderUpdateBodySchema };

/** refreshModels, activate, disable, enable: `$defs.EmptyBody` (`{}` or no body). */
export const aiProviderActionSchemas = { params: aiProviderConfigPathSchema, query: noQuery, body: emptyBodySchema.optional() };

export const inferenceTestSchemas = { params: aiProviderConfigPathSchema, query: noQuery, body: aiProviderInferenceTestBodySchema };

/** DELETE: no body at all. */
export const removeAiProviderSchemas = { params: aiProviderConfigPathSchema, query: noQuery };
