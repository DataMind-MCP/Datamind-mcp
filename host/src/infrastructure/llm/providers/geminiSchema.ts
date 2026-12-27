/**
 * JSON Schema -> the subset Gemini function declarations accept (an OpenAPI
 * 3.0 style Schema object).
 *
 * Kept: type, description, enum (strings only), properties, required (only
 * names present in properties), items, minimum, maximum, minItems, maxItems,
 * nullable, and format when Gemini knows it for that type (string: enum,
 * date-time; integer: int32, int64; number: float, double).
 *
 * Dropped: $schema, $ref, $defs, additionalProperties, pattern, minLength,
 * maxLength, default, examples, title and anything else. Dropping a
 * constraint only loosens what the model is told; the Host's tool-argument
 * guard still validates every call against the full MCP schema.
 *
 * Approximations:
 * - `type: [T, "null"]` -> type T, nullable true.
 * - `const: v` (string)  -> enum [v].
 * - anyOf / oneOf        -> a "null" branch sets nullable; if every other branch
 *   is a string enum their values are merged; otherwise the FIRST non-null
 *   branch is used. MCP 1.2.0 tool schemas contain no unions, so this path
 *   only guards against future schemas.
 * - $ref is not resolved (MCP schemas are inline): the node keeps only its
 *   description.
 */

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

const KNOWN_FORMATS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  string: new Set(['enum', 'date-time']),
  integer: new Set(['int32', 'int64']),
  number: new Set(['float', 'double']),
});
const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object']);
const MAX_DEPTH = 32;

function resolveUnion(node: JsonObject): { node: JsonObject; nullable: boolean } {
  const union = Array.isArray(node['anyOf']) ? node['anyOf'] : Array.isArray(node['oneOf']) ? node['oneOf'] : undefined;
  if (!union) return { node, nullable: false };
  const branches = union.filter(isObject);
  const nonNull = branches.filter((branch) => branch['type'] !== 'null');
  const nullable = nonNull.length < branches.length;
  const { anyOf: _anyOf, oneOf: _oneOf, ...rest } = node;
  const first = nonNull[0];
  if (!first) return { node: rest, nullable };
  const stringEnums = nonNull.every((branch) => branch['type'] === 'string' && Array.isArray(branch['enum']));
  const merged: JsonObject = { ...first, ...rest };
  if (stringEnums) merged['enum'] = [...new Set(nonNull.flatMap((branch) => branch['enum'] as unknown[]))];
  return { node: merged, nullable };
}

export function toGeminiSchema(schema: unknown, depth = 0): JsonObject {
  if (!isObject(schema) || depth > MAX_DEPTH) return {};
  const { node, nullable: unionNullable } = resolveUnion(schema);
  const out: JsonObject = {};
  let nullable = unionNullable || node['nullable'] === true;

  if (typeof node['description'] === 'string') out['description'] = node['description'];
  if (typeof node['$ref'] === 'string') return out;

  let type: string | undefined;
  if (typeof node['type'] === 'string') type = node['type'];
  else if (Array.isArray(node['type'])) {
    const types = node['type'].filter((value): value is string => typeof value === 'string');
    if (types.includes('null')) nullable = true;
    type = types.find((value) => value !== 'null');
  }
  if (type !== undefined && TYPES.has(type)) out['type'] = type;
  else type = undefined;

  const enumValues = Array.isArray(node['enum'])
    ? node['enum']
    : typeof node['const'] === 'string'
      ? [node['const']]
      : undefined;
  if (enumValues && (type === 'string' || type === undefined) && enumValues.every((value) => typeof value === 'string')) {
    if (type === undefined) out['type'] = 'string';
    out['enum'] = [...enumValues];
  }

  if (typeof node['format'] === 'string' && type !== undefined && KNOWN_FORMATS[type]?.has(node['format'])) {
    out['format'] = node['format'];
  }
  for (const key of ['minimum', 'maximum'] as const) {
    if (typeof node[key] === 'number' && Number.isFinite(node[key])) out[key] = node[key];
  }
  for (const key of ['minItems', 'maxItems'] as const) {
    if (Number.isInteger(node[key]) && (node[key] as number) >= 0) out[key] = node[key];
  }

  if (isObject(node['properties'])) {
    const properties: JsonObject = {};
    for (const [name, child] of Object.entries(node['properties'])) properties[name] = toGeminiSchema(child, depth + 1);
    if (Object.keys(properties).length > 0) {
      out['properties'] = properties;
      if (Array.isArray(node['required'])) {
        const required = node['required'].filter((name): name is string => typeof name === 'string' && name in properties);
        if (required.length > 0) out['required'] = required;
      }
    }
  }
  if (isObject(node['items'])) out['items'] = toGeminiSchema(node['items'], depth + 1);
  if (nullable) out['nullable'] = true;
  return out;
}
