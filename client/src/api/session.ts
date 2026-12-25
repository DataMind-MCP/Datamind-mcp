/**
 * Authentication state, in memory only (docs/frontend/DECISIONS.md D8, D9).
 *
 * - The access token lives in a private field of this object: never in web
 *   storage, a cookie, the URL, React state that devtools persist, or a log.
 * - The refresh token is the Host's HttpOnly cookie `dm_rt` (path
 *   `/api/v1/auth`); this code never sees it and only asks the Host to use it.
 * - `refresh()` is single flight: every caller in this tab shares one
 *   `/auth/refresh` request. A refresh started before a logout cannot sign the
 *   user back in (generation counter).
 * - Any failed refresh ends the session: state is cleared and the guards send
 *   the user to Login with a reason. Nothing loops: a request is retried at
 *   most once, and refresh itself is never retried.
 * - Tabs share the cookie; refreshes from several tabs at once are absorbed by
 *   the Host's 5-second rotation grace window, so no cross-tab channel is used.
 */
import { ApiError, isApiError } from './errors';
import type { ApiClient, TokenSource } from './http';
import {
  authSessionDataSchema,
  loggedOutDataSchema,
  meDataSchema,
  type PublicUser,
} from './schemas/auth';

export type SessionStatus = 'restoring' | 'authenticated' | 'anonymous';

/** Why the user is signed out (shown on the Login screen; null = first visit). */
export type SessionEndReason =
  'signed_out' | 'expired' | 'reuse' | 'rate_limited' | 'unavailable' | null;

export interface SessionState {
  readonly status: SessionStatus;
  readonly user: PublicUser | null;
  readonly reason: SessionEndReason;
}

const AUTH_TIMEOUT_MS = 10_000;

export class SessionManager implements TokenSource {
  #accessToken: string | undefined;
  #state: SessionState = { status: 'restoring', user: null, reason: null };
  #refreshing: Promise<boolean> | null = null;
  #generation = 0;
  readonly #listeners = new Set<() => void>();
  readonly #onEnd = new Set<() => void>();

  constructor(private readonly client: ApiClient) {
    client.setTokenSource(this);
  }

  // ---- state for React (useSyncExternalStore) -------------------------------

  getState = (): SessionState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Called whenever a session ends (clear caches that may hold user data). */
  onSessionEnd(callback: () => void): () => void {
    this.#onEnd.add(callback);
    return () => {
      this.#onEnd.delete(callback);
    };
  }

  // ---- TokenSource ------------------------------------------------------------

  getAccessToken(): string | undefined {
    return this.#accessToken;
  }

  refresh(): Promise<boolean> {
    this.#refreshing ??= this.#doRefresh().finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }

  expire(reason: 'expired'): void {
    this.#end(reason);
  }

  // ---- actions ------------------------------------------------------------------

  /** Page load: one refresh restores a session from the cookie, if there is one. */
  async restore(): Promise<void> {
    if (this.#state.status !== 'restoring') return;
    const ok = await this.refresh();
    // A first visit without a cookie is not an "expired" session.
    if (!ok && this.#state.reason === 'expired')
      this.#set({ status: 'anonymous', user: null, reason: null });
  }

  /** Throws ApiError (401 wrong credentials, 429 with retryAfterSeconds, network...). */
  async login(email: string, password: string, signal?: AbortSignal): Promise<PublicUser> {
    const generation = ++this.#generation;
    const { data } = await this.client.request('/auth/login', authSessionDataSchema, {
      method: 'POST',
      body: { email, password },
      auth: 'none',
      withCookie: true,
      signal,
      timeoutMs: AUTH_TIMEOUT_MS,
    });
    if (generation !== this.#generation) throw new ApiError({ kind: 'aborted', code: 'ABORTED' });
    this.#accessToken = data.accessToken;
    this.#set({ status: 'authenticated', user: data.user, reason: null });
    return data.user;
  }

  /** Revokes the refresh token on the Host, then clears everything locally, whatever the Host said. */
  async logout(): Promise<void> {
    this.#generation += 1;
    try {
      await this.client.request('/auth/logout', loggedOutDataSchema, {
        method: 'POST',
        body: {},
        auth: 'none',
        withCookie: true,
        timeoutMs: AUTH_TIMEOUT_MS,
      });
    } catch {
      // Local sign-out still happens; the cookie expires or is revoked on its next use.
    } finally {
      this.#end('signed_out');
    }
  }

  /** Re-reads the current user from the Host (deactivated accounts get 401). */
  async me(signal?: AbortSignal): Promise<PublicUser> {
    const { data } = await this.client.request('/auth/me', meDataSchema, { signal });
    return data.user;
  }

  // ---- internals ----------------------------------------------------------------

  async #doRefresh(): Promise<boolean> {
    const generation = this.#generation;
    try {
      const { data } = await this.client.request('/auth/refresh', authSessionDataSchema, {
        method: 'POST',
        body: {},
        auth: 'none',
        withCookie: true,
        timeoutMs: AUTH_TIMEOUT_MS,
      });
      // A logout (or login) happened while this refresh was in flight: ignore its result.
      if (generation !== this.#generation) return false;
      this.#accessToken = data.accessToken;
      this.#set({ status: 'authenticated', user: data.user, reason: null });
      return true;
    } catch (error) {
      if (generation === this.#generation) this.#end(endReason(error));
      return false;
    }
  }

  #end(reason: Exclude<SessionEndReason, null>): void {
    const hadSession = this.#accessToken !== undefined || this.#state.status !== 'anonymous';
    this.#accessToken = undefined;
    this.#generation += 1;
    this.#set({ status: 'anonymous', user: null, reason });
    if (hadSession) for (const callback of this.#onEnd) callback();
  }

  #set(state: SessionState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}

function endReason(error: unknown): Exclude<SessionEndReason, null> {
  if (!isApiError(error)) return 'unavailable';
  if (error.code === 'TOKEN_REUSE_DETECTED') return 'reuse';
  if (error.status === 401) return 'expired';
  if (error.status === 429) return 'rate_limited';
  return 'unavailable';
}
