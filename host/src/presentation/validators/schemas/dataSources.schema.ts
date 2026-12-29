/**
 * admin.dataSources.* and analytics.dataSources request schemas (REST 1.2.0),
 * strict everywhere. `password` is never trimmed, transformed or logged.
 */
import { z } from 'zod';
import {
  activateBodySchema,
  aiProcessingBodySchema,
  connectionVersionBodySchema,
  createMappingBodySchema,
  dataSourceCreateBodySchema,
  previewBodySchema,
  sourceGrantsSchema,
} from '../../../domain/rest/dataSources.schemas.js';
import { emptyBodySchema, uuid } from '../../../domain/rest/restContract.schemas.js';

const noQuery = z.strictObject({});
const sourcePath = z.strictObject({ sourceId: uuid });
const discoveryPath = z.strictObject({ sourceId: uuid, discoveryId: uuid });
const versionPath = z.strictObject({
  sourceId: uuid,
  version: z
    .string()
    .regex(/^[1-9][0-9]{0,9}$/)
    .transform(Number)
    .refine((n) => n <= 2147483647),
});

export const listDataSourcesSchemas = { query: noQuery };
export const createDataSourceSchemas = { query: noQuery, body: dataSourceCreateBodySchema };
export const dataSourceDetailSchemas = { params: sourcePath, query: noQuery };
export const connectionVersionSchemas = { params: sourcePath, query: noQuery, body: connectionVersionBodySchema };
export const dataSourceActionSchemas = { params: sourcePath, query: noQuery, body: emptyBodySchema.optional() };
export const removeDataSourceSchemas = { params: sourcePath, query: noQuery };
export const setGrantsSchemas = { params: sourcePath, query: noQuery, body: sourceGrantsSchema };
export const setAiProcessingSchemas = { params: sourcePath, query: noQuery, body: aiProcessingBodySchema };
export const discoverySchemas = { params: discoveryPath, query: noQuery };
export const previewSchemas = { params: sourcePath, query: noQuery, body: previewBodySchema };
export const createMappingSchemas = { params: sourcePath, query: noQuery, body: createMappingBodySchema };
export const mappingActionSchemas = { params: versionPath, query: noQuery, body: emptyBodySchema.optional() };
export const activateSchemas = { params: sourcePath, query: noQuery, body: activateBodySchema };
export const selectableSourcesSchemas = { query: noQuery };
