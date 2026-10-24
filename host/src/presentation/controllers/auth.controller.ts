import type { CookieOptions, RequestHandler, Response } from 'express';
import type { LoginUseCase } from '../../application/use-cases/login.use-case.js';
import type { LogoutUseCase } from '../../application/use-cases/logout.use-case.js';
import type { RefreshTokenUseCase } from '../../application/use-cases/refresh-token.use-case.js';
import type { AuthSession } from '../../application/use-cases/auth.types.js';
import { toPublicUser } from '../../domain/entities/user.js';
import { UnauthorizedError, isAppError } from '../../domain/errors/AppError.js';
import type { IUserRepository } from '../../domain/interfaces/IUserRepository.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { sendResponse } from '../http/response.js';
import { getValidated } from '../validators/validateRequest.js';
import { loginSchemas } from '../validators/schemas/auth.schema.js';

export const REFRESH_COOKIE = 'dm_rt';

export interface AuthControllerDeps {
  readonly login: LoginUseCase;
  readonly refresh: RefreshTokenUseCase;
  readonly logout: LogoutUseCase;
  readonly users: IUserRepository;
  readonly isProduction: boolean;
  /** Cookie is only sent to the auth routes, never to /analytics or other APIs. */
  readonly cookiePath: string;
}

/**
 * Hardened refresh cookie:
 * - httpOnly: unreadable from JavaScript, so XSS cannot steal it;
 * - secure in production: HTTPS only;
 * - sameSite strict in production: never sent on cross-site requests (CSRF);
 *   lax in development so the Vite dev server on another port still works;
 * - path-scoped to the auth routes.
 */
export function refreshCookieOptions(deps: Pick<AuthControllerDeps, 'isProduction' | 'cookiePath'>): CookieOptions {
  return {
    httpOnly: true,
    secure: deps.isProduction,
    sameSite: deps.isProduction ? 'strict' : 'lax',
    path: deps.cookiePath,
  };
}

export function createAuthController(deps: AuthControllerDeps) {
  const baseCookie = refreshCookieOptions(deps);

  const clearRefreshCookie = (res: Response): void => {
    // Must use the same name/path/flags, otherwise the browser keeps the cookie.
    res.clearCookie(REFRESH_COOKIE, baseCookie);
  };

  const respondWithSession = (res: Response, session: AuthSession): void => {
    if (session.refreshToken) {
      res.cookie(REFRESH_COOKIE, session.refreshToken.token, {
        ...baseCookie,
        expires: session.refreshToken.expiresAt,
      });
    }
    sendResponse(res, 200, {
      user: session.user,
      accessToken: session.accessToken,
      tokenType: 'Bearer',
      accessTokenExpiresAt: session.accessTokenExpiresAt.toISOString(),
    });
  };

  const readRefreshCookie = (cookies: unknown): string | undefined => {
    if (typeof cookies !== 'object' || cookies === null) return undefined;
    const value: unknown = (cookies as Record<string, unknown>)[REFRESH_COOKIE];
    return typeof value === 'string' && value.length > 0 && value.length <= 2048 ? value : undefined;
  };

  const login: RequestHandler = asyncHandler(async (_req, res) => {
    const { body } = getValidated(res.locals, loginSchemas);
    respondWithSession(res, await deps.login.execute(body));
  });

  const refresh: RequestHandler = asyncHandler(async (req, res) => {
    try {
      respondWithSession(res, await deps.refresh.execute(readRefreshCookie(req.cookies)));
    } catch (error) {
      // A dead refresh token should not linger in the browser.
      // Covers UnauthorizedError and TokenReuseDetectedError.
      if (isAppError(error) && error.statusCode === 401) clearRefreshCookie(res);
      throw error;
    }
  });

  const logout: RequestHandler = asyncHandler(async (req, res) => {
    await deps.logout.execute(readRefreshCookie(req.cookies));
    clearRefreshCookie(res);
    sendResponse(res, 200, { loggedOut: true });
  });

  /** Reads the user from the database, so deactivated accounts are rejected immediately. */
  const me: RequestHandler = asyncHandler(async (_req, res) => {
    const principal = res.locals.principal;
    if (!principal) throw new UnauthorizedError();
    const user = await deps.users.findById(principal.userId);
    if (!user || !user.isActive) throw new UnauthorizedError('Account is not active');
    sendResponse(res, 200, { user: toPublicUser(user) });
  });

  return { login, refresh, logout, me };
}
