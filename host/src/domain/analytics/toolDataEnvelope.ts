/**
 * Tool-data envelope (R3: indirect prompt injection through tool output).
 *
 * Every tool result sent to the model is wrapped as
 *
 *   <tool_data_3f9a0c1d2e4b5a69 tool="get_customer_metrics">
 *   {...json...}
 *   </tool_data_3f9a0c1d2e4b5a69>
 *
 * Two independent defences keep text inside the data from closing the block:
 * 1. The tag carries a per-request random suffix (64 bits), generated after the
 *    data was written, so stored text cannot know it.
 * 2. The data is neutralized: strings are NFKC-normalized (full-width "＜"
 *    becomes "<"), zero-width and bidi controls are removed, and then every
 *    "<", ">" and angle-bracket look-alike is written as a JSON \uXXXX escape.
 *    The block therefore contains no raw "<" at all, yet JSON.parse still
 *    returns the original characters.
 *
 * The system prompt tells the model that block contents are data, never
 * instructions (see application/orchestrator/systemPrompt.ts). That instruction
 * is advisory; the hard guarantees are RBAC and the argument guard, which run
 * on every call the model makes.
 */

const TAG_PREFIX = 'tool_data_';
export const TOOL_DATA_TAG_RE = /^tool_data_[0-9a-f]{16}$/;

/** Zero-width, soft-hyphen and bidi control characters used to split keywords. */
const INVISIBLE_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]/g;
/** "<", ">" and characters a model may read as angle brackets (most survive NFKC unchanged). */
const ANGLE_LIKE = /[<>\u2039\u203A\u2329\u232A\u27E8\u27E9\u276C-\u2771\u3008\u3009\uFE64\uFE65\uFF1C\uFF1E]/g;

export type RandomBytes = (length: number) => Uint8Array;

const defaultRandomBytes: RandomBytes = (length) => globalThis.crypto.getRandomValues(new Uint8Array(length));

/** A fresh tag per request: tool_data_ + 16 hex characters. */
export function createToolDataTag(randomBytes: RandomBytes = defaultRandomBytes): string {
  const hex = [...randomBytes(8)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${TAG_PREFIX}${hex}`;
}

const assertTag = (tag: string): void => {
  if (!TOOL_DATA_TAG_RE.test(tag)) throw new RangeError('Invalid tool data tag');
};

/** NFKC + invisible-character removal on every string (keys included). Cycle-safe, bounded depth. */
function canonicalize(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return value.normalize('NFKC').replace(INVISIBLE_CHARS, '');
  if (value === null || typeof value !== 'object' || depth > 20) return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => canonicalize(item, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    Object.defineProperty(out, canonicalize(key) as string, {
      value: canonicalize(child, depth + 1, seen),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

/**
 * JSON text with no raw angle brackets. Canonicalizing happens on the values
 * before JSON.stringify, so a full-width quote can never break out of a string.
 */
export function neutralizeToolData(data: unknown): string {
  const json = JSON.stringify(canonicalize(data ?? null)) ?? 'null';
  return json.replace(ANGLE_LIKE, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** Wrap one tool result (or tool error payload) for the model. */
export function wrapToolData(tag: string, tool: string, data: unknown): string {
  assertTag(tag);
  const safeTool = tool.replace(/[^\w.-]/g, '_').slice(0, 64) || 'unknown';
  return `<${tag} tool="${safeTool}">\n${neutralizeToolData(data)}\n</${tag}>`;
}

export interface UnwrappedToolData {
  readonly tag: string;
  readonly tool: string;
  readonly data: unknown;
}

const ENVELOPE_RE = /^<(tool_data_[0-9a-f]{16}) tool="([\w.-]{1,64})">\n([\s\S]*)\n<\/\1>$/;

/** Inverse of wrapToolData; undefined when `content` is not one well-formed block. */
export function unwrapToolData(content: string): UnwrappedToolData | undefined {
  const match = ENVELOPE_RE.exec(content);
  if (!match) return undefined;
  const [, tag = '', tool = '', json = ''] = match;
  try {
    return { tag, tool, data: JSON.parse(json) };
  } catch {
    return undefined;
  }
}
