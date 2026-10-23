import type { ITokenRepository } from '../../domain/interfaces/ITokenRepository.js';
import type { LoggerPort } from '../ports/logger.port.js';
import type { TokenService } from '../ports/security.port.js';

export interface LogoutDeps {
  readonly tokens: ITokenRepository;
  readonly tokenService: TokenService;
  readonly hashToken: (token: string) => string;
  readonly logger: LoggerPort;
}

/**
 * Revokes the whole rotation family of the presented refresh token (this
 * device's session). Idempotent: a missing, expired or unknown token still
 * "succeeds", so the client can always clear its cookie and nothing about
 * token validity is revealed.
 */
export class LogoutUseCase {
  constructor(private readonly deps: LogoutDeps) {}

  async execute(presentedToken: string | undefined): Promise<{ readonly revokedTokens: number }> {
    if (!presentedToken) return { revokedTokens: 0 };
    const { tokens, tokenService, hashToken, logger } = this.deps;

    let claims;
    try {
      claims = tokenService.verifyRefreshToken(presentedToken);
    } catch {
      return { revokedTokens: 0 };
    }

    const record = await tokens.findByHash(hashToken(presentedToken));
    if (!record || record.userId !== claims.userId) return { revokedTokens: 0 };

    const revokedTokens = await tokens.revokeFamily(record.familyId);
    logger.info({ event: 'logout', userId: record.userId, familyId: record.familyId, revokedTokens }, 'logout');
    return { revokedTokens };
  }
}
