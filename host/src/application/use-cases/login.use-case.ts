import { randomUUID } from 'node:crypto';
import { toPublicUser } from '../../domain/entities/user.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import type { ITokenRepository } from '../../domain/interfaces/ITokenRepository.js';
import type { IUserRepository } from '../../domain/interfaces/IUserRepository.js';
import type { LoggerPort } from '../ports/logger.port.js';
import type { PasswordHasher, TokenService } from '../ports/security.port.js';
import { normalizeEmail, type AuthSession } from './auth.types.js';

/** One message for every failure, so responses never reveal which part was wrong. */
export const INVALID_CREDENTIALS = 'Invalid email or password';

export interface LoginDeps {
  readonly users: IUserRepository;
  readonly tokens: ITokenRepository;
  readonly hasher: PasswordHasher;
  readonly tokenService: TokenService;
  readonly hashToken: (token: string) => string;
  readonly logger: LoggerPort;
}

export class LoginUseCase {
  constructor(private readonly deps: LoginDeps) {}

  async execute(input: { readonly email: string; readonly password: string }): Promise<AuthSession> {
    const { users, tokens, hasher, tokenService, hashToken, logger } = this.deps;
    const user = await users.findByEmail(normalizeEmail(input.email));

    // Always run a full argon2 verification (dummy hash for unknown users),
    // and check isActive only afterwards, so all three failure cases cost the same.
    const passwordOk = await hasher.verify(user?.passwordHash, input.password);
    if (!user || !passwordOk || !user.isActive) {
      logger.warn(
        { event: 'login_failed', reason: !user ? 'unknown_user' : !passwordOk ? 'bad_password' : 'inactive' },
        'login failed',
      );
      throw new UnauthorizedError(INVALID_CREDENTIALS);
    }

    // Transparent upgrade when the hashing policy was strengthened. Best effort.
    if (hasher.needsRehash(user.passwordHash)) {
      hasher
        .hash(input.password)
        .then((hash) => users.updatePasswordHash(user.id, hash))
        .catch((error: unknown) => logger.warn({ err: error, userId: user.id }, 'password rehash failed'));
    }

    // A new login starts a new rotation family.
    const familyId = randomUUID();
    const refresh = tokenService.issueRefreshToken({ userId: user.id, familyId });
    await tokens.saveToken({
      id: randomUUID(),
      tokenHash: hashToken(refresh.token),
      userId: user.id,
      familyId,
      expiresAt: refresh.expiresAt,
    });
    const access = tokenService.issueAccessToken({ userId: user.id, email: user.email, role: user.role });

    logger.info({ event: 'login_succeeded', userId: user.id, familyId }, 'login succeeded');
    return {
      user: toPublicUser(user),
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      refreshToken: { token: refresh.token, expiresAt: refresh.expiresAt },
    };
  }
}
