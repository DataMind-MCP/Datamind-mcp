/**
 * P6-07: user administration, ADMIN only (REST contract admin.users.*).
 *
 * - list, create (admin-set initial password, hashed with the Host's hasher),
 *   change role, deactivate, reactivate. Never a permanent delete.
 * - An admin cannot change their own role or deactivate themselves (422).
 * - The last active ADMIN cannot be demoted or deactivated (422). The check
 *   and the write are one atomic repository step (updateRoleGuarded /
 *   updateStatusGuarded), so two concurrent changes cannot both win.
 * - Deactivation revokes every refresh token of the user: refresh and
 *   /auth/me fail at once; an access token already issued keeps working on
 *   other routes until it expires (JWT_ACCESS_EXPIRES_IN, 15 min by default).
 *   A role change applies from the user's next access token (every refresh
 *   re-reads the role).
 * - Every mutation writes one structured audit event (`event: admin_user_*`)
 *   with actor id, target id and the change; never an email, password or hash.
 *
 * Authorization is checked here as well as by the route (requireRole), so a
 * route that forgets the middleware is still protected.
 */
import type { Principal } from '../../domain/entities/principal.js';
import type { User } from '../../domain/entities/user.js';
import {
  ConflictError,
  ForbiddenRoleError,
  NotFoundError,
  SemanticValidationError,
} from '../../domain/errors/AppError.js';
import type { ITokenRepository } from '../../domain/interfaces/ITokenRepository.js';
import type {
  GuardedUserUpdate,
  IUserRepository,
  UserStatusFilter,
} from '../../domain/interfaces/IUserRepository.js';
import type { Role } from '../../domain/policies/rbac.policy.js';
import type { LoggerPort } from '../ports/logger.port.js';
import type { PasswordHasher } from '../ports/security.port.js';

export const DEFAULT_USER_PAGE_SIZE = 50;

/** What the admin routes return: no hash, no token. */
export interface AdminUser {
  readonly id: string;
  readonly email: string;
  readonly role: Role;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AdminUserList {
  readonly items: readonly AdminUser[];
  readonly nextCursor: string | null;
}

export interface AdminUsersDeps {
  readonly users: IUserRepository;
  readonly tokens: ITokenRepository;
  readonly hasher: PasswordHasher;
  readonly logger: LoggerPort;
  readonly now?: () => Date;
}

export interface AuditContext {
  readonly traceId?: string;
}

export const toAdminUser = (user: User): AdminUser => ({
  id: user.id,
  email: user.email,
  role: user.role,
  isActive: user.isActive,
  createdAt: user.createdAt.toISOString(),
  updatedAt: user.updatedAt.toISOString(),
});

const refuse = (path: string, code: string, message: string) => new SemanticValidationError([{ path, code, message }]);

const LAST_ADMIN = 'The last active ADMIN cannot be demoted or deactivated';

export class AdminUsersService {
  private readonly now: () => Date;

  constructor(private readonly deps: AdminUsersDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async list(
    actor: Principal,
    query: { readonly status?: UserStatusFilter; readonly role?: Role; readonly limit?: number; readonly cursor?: string },
  ): Promise<AdminUserList> {
    assertAdmin(actor);
    const page = await this.deps.users.list({
      status: query.status ?? 'all',
      limit: query.limit ?? DEFAULT_USER_PAGE_SIZE,
      ...(query.role ? { role: query.role } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
    });
    return { items: page.items.map(toAdminUser), nextCursor: page.nextCursor ?? null };
  }

  async create(
    actor: Principal,
    input: { readonly email: string; readonly password: string; readonly role: Role },
    context: AuditContext = {},
  ): Promise<AdminUser> {
    assertAdmin(actor);
    const email = input.email.trim().toLowerCase();
    if (await this.deps.users.findByEmail(email)) throw new ConflictError('A user with this email already exists');
    const passwordHash = await this.deps.hasher.hash(input.password);
    let user: User;
    try {
      user = await this.deps.users.create({ email, passwordHash, role: input.role });
    } catch (error) {
      // A concurrent create of the same email: the unique index decides.
      if (await this.deps.users.findByEmail(email)) throw new ConflictError('A user with this email already exists');
      throw error;
    }
    this.audit('admin_user_created', actor, user.id, context, { role: user.role });
    return toAdminUser(user);
  }

  async setRole(actor: Principal, userId: string, role: Role, context: AuditContext = {}): Promise<AdminUser> {
    assertAdmin(actor);
    if (userId === actor.userId) throw refuse('userId', 'SELF_ROLE_CHANGE', 'You cannot change your own role');
    const result = await this.deps.users.updateRoleGuarded(userId, role);
    const user = this.resolve(result);
    if (result.outcome === 'updated') this.audit('admin_user_role_changed', actor, user.id, context, { role });
    return toAdminUser(user);
  }

  async deactivate(actor: Principal, userId: string, context: AuditContext = {}): Promise<AdminUser> {
    assertAdmin(actor);
    if (userId === actor.userId) throw refuse('userId', 'SELF_DEACTIVATION', 'You cannot deactivate yourself');
    const result = await this.deps.users.updateStatusGuarded(userId, false);
    const user = this.resolve(result);
    // Always revoke (idempotent): a refresh racing the deactivation cannot keep a token.
    const revoked = await this.deps.tokens.revokeAllUserTokens(user.id, this.now());
    if (result.outcome === 'updated') {
      this.audit('admin_user_deactivated', actor, user.id, context, { refreshTokensRevoked: revoked });
    }
    return toAdminUser(user);
  }

  async reactivate(actor: Principal, userId: string, context: AuditContext = {}): Promise<AdminUser> {
    assertAdmin(actor);
    const result = await this.deps.users.updateStatusGuarded(userId, true);
    const user = this.resolve(result);
    if (result.outcome === 'updated') this.audit('admin_user_reactivated', actor, user.id, context, {});
    return toAdminUser(user);
  }

  private resolve(result: GuardedUserUpdate): User {
    if (result.outcome === 'not_found') throw new NotFoundError('User not found');
    if (result.outcome === 'last_admin') throw refuse('userId', 'LAST_ACTIVE_ADMIN', LAST_ADMIN);
    return result.user;
  }

  private audit(event: string, actor: Principal, targetUserId: string, context: AuditContext, change: object): void {
    this.deps.logger.info(
      {
        event,
        audit: true,
        actorUserId: actor.userId,
        targetUserId,
        change,
        ...(context.traceId ? { traceId: context.traceId } : {}),
      },
      'user administration change',
    );
  }
}

function assertAdmin(actor: Principal): void {
  if (actor.role !== 'ADMIN') throw new ForbiddenRoleError(`Role ${actor.role} cannot access this resource`);
}
