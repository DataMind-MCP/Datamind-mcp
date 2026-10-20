import type { RequestHandler } from 'express';
import type { AccessTokenVerifier } from '../../application/ports/auth.port.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';

const BEARER = /^Bearer ([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/;

/** Verifies the Bearer access token and attaches the principal to res.locals. */
export const authenticate =
  (verifier: AccessTokenVerifier): RequestHandler =>
  (req, res, next) => {
    const match = BEARER.exec(req.get('authorization') ?? '');
    if (!match?.[1]) {
      next(new UnauthorizedError());
      return;
    }
    try {
      res.locals.principal = verifier.verify(match[1]);
      next();
    } catch (error) {
      next(error);
    }
  };
