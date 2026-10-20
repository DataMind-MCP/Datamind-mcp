/**
 * Shared cache contract. Implementations must be safe across instances
 * (e.g. Redis) and must never throw on a cache miss.
 */
export interface ICacheService {
  /** Returns undefined on miss or when the stored value cannot be decoded. */
  get<T>(key: string): Promise<T | undefined>;
  /** ttlSeconds is required: unbounded entries are not allowed. */
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  /** Returns true when a key was removed. */
  del(key: string): Promise<boolean>;
  /** Resolves true when the backing store answers. */
  ping(): Promise<boolean>;
}
