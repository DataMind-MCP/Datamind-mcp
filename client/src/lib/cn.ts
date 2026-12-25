/** Joins class names, skipping falsy values. */
export function cn(...parts: readonly (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/**
 * A constant lookup table as a Map. Lookups by a typed key then do not use
 * computed property access (no prototype keys, no `security/detect-object-injection`).
 */
export function table<K extends string, V>(entries: Readonly<Record<K, V>>): ReadonlyMap<K, V> {
  return new Map(Object.entries(entries) as [K, V][]);
}
