import { z } from 'zod';

export const loginSchemas = {
  body: z.strictObject({
    // Normalised so "User@X.com " and "user@x.com" share one rate-limit/lockout identity.
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    // Not trimmed: whitespace can be part of a password. Upper bound limits hashing cost (DoS).
    password: z.string().min(8).max(128),
  }),
};

export const refreshSchemas = {
  // The refresh token travels in an httpOnly cookie, never in the body.
  body: z.strictObject({}).optional(),
};
