import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { isServerlessRuntime } from './config.js';

export type UserRole = 'ADMIN' | 'RESEARCHER' | 'VIEWER';

export const VALID_ROLES: ReadonlySet<UserRole> = new Set(['ADMIN', 'RESEARCHER', 'VIEWER']);

export type Permission =
  | 'research:read'
  | 'research:write'
  | 'research:run'
  | 'jobs:read'
  | 'jobs:create'
  | 'stories:read'
  | 'stories:write'
  | 'stories:approve'
  | 'production:read'
  | 'production:write'
  | 'production:approve'
  | 'publishing:publish'
  | 'analytics:read'
  | 'analytics:write'
  | 'schedules:manage'
  | 'admin:read'
  | 'admin:users:manage';

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  ADMIN: [
    'research:read',
    'research:write',
    'research:run',
    'jobs:read',
    'jobs:create',
    'stories:read',
    'stories:write',
    'stories:approve',
    'production:read',
    'production:write',
    'production:approve',
    'publishing:publish',
    'analytics:read',
    'analytics:write',
    'schedules:manage',
    'admin:read',
    'admin:users:manage',
  ],
  RESEARCHER: [
    'research:read',
    'research:write',
    'research:run',
    'jobs:read',
    'jobs:create',
    'stories:read',
    'stories:write',
    'production:read',
    'production:write',
    'analytics:read',
    'analytics:write',
  ],
  VIEWER: ['research:read', 'jobs:read', 'stories:read', 'production:read', 'analytics:read'],
};

export function getPermissionsForRole(role: UserRole): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

export function roleHasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  provider: string;
}

export interface TestIdentityDescriptor {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  description: string;
}

export interface AuthVerificationResult {
  authenticated: boolean;
  user: AuthenticatedUser | null;
  expiresAt?: string | null;
  errorCode?: 'MISSING_TOKEN' | 'INVALID_TOKEN' | 'EXPIRED_TOKEN' | 'REVOKED_TOKEN';
  errorMessage?: string;
}

export interface IssuedAuthToken {
  token: string;
  user: AuthenticatedUser;
  expiresAt: string;
}

/**
 * Provider abstraction for Stage 1E Part 1.
 * Allows swapping the development-only MockTestAuthProvider with an isolated
 * staging/production identity provider in a later stage without changing route guards.
 */
export interface AuthProvider {
  readonly name: string;
  readonly isDevelopmentMock: boolean;
  verifyToken(token: string): Promise<AuthVerificationResult>;
  listPublicTestIdentities?(): TestIdentityDescriptor[];
  issueTestToken?(identityId: string, options?: { ttlMs?: number }): Promise<IssuedAuthToken>;
  revokeToken?(token: string): Promise<void>;
  listUsers?(): Promise<AuthenticatedUser[]>;
  updateUserRole?(userId: string, role: UserRole): Promise<AuthenticatedUser | null>;
}

interface SignedTokenPayload {
  jti: string;
  sub: string;
  provider: string;
  iat: number;
  exp: number;
}

const DEFAULT_TEST_IDENTITIES: Array<TestIdentityDescriptor> = [
  {
    id: 'test-admin',
    email: 'admin.staging@test.local',
    displayName: 'Staging Admin (Test)',
    role: 'ADMIN',
    description: 'Full staging access including administration foundation.',
  },
  {
    id: 'test-researcher',
    email: 'researcher.staging@test.local',
    displayName: 'Staging Researcher (Test)',
    role: 'RESEARCHER',
    description: 'Can queue topics, run pipelines, and create/monitor background jobs.',
  },
  {
    id: 'test-viewer',
    email: 'viewer.staging@test.local',
    displayName: 'Staging Viewer (Test)',
    role: 'VIEWER',
    description: 'Read-only access to dashboard state, papers, and job statuses.',
  },
];

const DEFAULT_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

export class AuthInputError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'AuthInputError';
    this.statusCode = statusCode;
  }
}

export const MIN_STAGING_MOCK_AUTH_SECRET_LENGTH = 32;

/**
 * Resolves the HMAC signing secret for staging mock authentication.
 * - When STAGING_MOCK_AUTH_SECRET is provided, enforces >= 32 characters and derives a 32-byte key via SHA-256 (never logs or includes the raw value in errors).
 * - When unset in Vercel serverless mode, fails closed so tokens never silently break across instances or cold starts.
 * - When unset in local dev/tests, falls back to an ephemeral per-process random key.
 */
export function resolveStagingMockAuthSecret(env: NodeJS.ProcessEnv = process.env): Buffer {
  const rawSecret = env.STAGING_MOCK_AUTH_SECRET?.trim() || '';
  if (rawSecret) {
    if (rawSecret.length < MIN_STAGING_MOCK_AUTH_SECRET_LENGTH) {
      throw new Error(
        `STAGING_MOCK_AUTH_SECRET must be at least ${MIN_STAGING_MOCK_AUTH_SECRET_LENGTH} characters long.`,
      );
    }
    return crypto.createHash('sha256').update(rawSecret, 'utf8').digest();
  }

  if (isServerlessRuntime(env)) {
    throw new Error(
      'STAGING_MOCK_AUTH_SECRET is required when running in Vercel serverless mode so staging authentication tokens remain valid across instances and cold starts.',
    );
  }

  return crypto.randomBytes(32);
}

/**
 * Development/Test-only authentication provider using in-memory test identities
 * and HMAC-SHA256 bearer tokens. NOT for production authentication.
 */
export class MockTestAuthProvider implements AuthProvider {
  readonly name = 'development-mock-auth';
  readonly isDevelopmentMock = true;

  private readonly signingSecret: Buffer;
  private readonly usersById = new Map<string, AuthenticatedUser>();
  private readonly descriptorsById = new Map<string, TestIdentityDescriptor>();
  private readonly revokedTokenIds = new Set<string>();

  constructor(signingSecret?: Buffer, env: NodeJS.ProcessEnv = process.env) {
    this.signingSecret = signingSecret ?? resolveStagingMockAuthSecret(env);
    this.reset();
  }

  reset(): void {
    this.usersById.clear();
    this.descriptorsById.clear();
    this.revokedTokenIds.clear();
    for (const identity of DEFAULT_TEST_IDENTITIES) {
      this.descriptorsById.set(identity.id, { ...identity });
      this.usersById.set(identity.id, {
        id: identity.id,
        email: identity.email,
        displayName: identity.displayName,
        role: identity.role,
        provider: this.name,
      });
    }
  }

  listPublicTestIdentities(): TestIdentityDescriptor[] {
    return Array.from(this.descriptorsById.values()).map((desc) => {
      const liveUser = this.usersById.get(desc.id);
      return {
        ...desc,
        role: liveUser?.role ?? desc.role,
      };
    });
  }

  async issueTestToken(
    identityId: string,
    options?: { ttlMs?: number },
  ): Promise<IssuedAuthToken> {
    const cleanId = typeof identityId === 'string' ? identityId.trim() : '';
    const user = this.usersById.get(cleanId);
    if (!user) {
      throw new AuthInputError(
        `Unknown development test identity "${cleanId || ''}".`,
        400,
      );
    }

    const ttlMs =
      typeof options?.ttlMs === 'number' && Number.isFinite(options.ttlMs)
        ? options.ttlMs
        : DEFAULT_TOKEN_TTL_MS;
    const now = Date.now();
    const exp = now + ttlMs;
    const payload: SignedTokenPayload = {
      jti: crypto.randomUUID(),
      sub: user.id,
      provider: this.name,
      iat: now,
      exp,
    };

    const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = this.sign(encodedPayload);
    return {
      token: `${encodedPayload}.${sig}`,
      user: { ...user },
      expiresAt: new Date(exp).toISOString(),
    };
  }

  async verifyToken(token: string): Promise<AuthVerificationResult> {
    const parsed = this.decodeAndVerify(token);
    if (!parsed.ok) {
      return {
        authenticated: false,
        user: null,
        errorCode: parsed.code,
        errorMessage: parsed.message,
      };
    }

    const { payload } = parsed;
    if (this.revokedTokenIds.has(payload.jti)) {
      return {
        authenticated: false,
        user: null,
        errorCode: 'REVOKED_TOKEN',
        errorMessage: 'Authentication token has been revoked.',
      };
    }

    if (Date.now() >= payload.exp) {
      return {
        authenticated: false,
        user: null,
        errorCode: 'EXPIRED_TOKEN',
        errorMessage: 'Authentication token has expired.',
      };
    }

    // Authoritative user & role come strictly from server-side identity registry
    const user = this.usersById.get(payload.sub);
    if (!user) {
      return {
        authenticated: false,
        user: null,
        errorCode: 'INVALID_TOKEN',
        errorMessage: 'Authenticated subject no longer exists.',
      };
    }

    return {
      authenticated: true,
      user: { ...user },
      expiresAt: new Date(payload.exp).toISOString(),
    };
  }

  async revokeToken(token: string): Promise<void> {
    const parsed = this.decodeAndVerify(token);
    if (parsed.ok) {
      this.revokedTokenIds.add(parsed.payload.jti);
    }
  }

  async listUsers(): Promise<AuthenticatedUser[]> {
    return Array.from(this.usersById.values()).map((u) => ({ ...u }));
  }

  async updateUserRole(userId: string, role: UserRole): Promise<AuthenticatedUser | null> {
    const existing = this.usersById.get(userId);
    if (!existing) return null;
    const updated: AuthenticatedUser = { ...existing, role };
    this.usersById.set(userId, updated);
    return { ...updated };
  }

  private sign(encodedPayload: string): string {
    return crypto
      .createHmac('sha256', this.signingSecret)
      .update(encodedPayload)
      .digest('base64url');
  }

  private decodeAndVerify(
    token: string,
  ):
    | { ok: true; payload: SignedTokenPayload }
    | { ok: false; code: 'MISSING_TOKEN' | 'INVALID_TOKEN'; message: string } {
    if (!token || typeof token !== 'string') {
      return {
        ok: false,
        code: 'MISSING_TOKEN',
        message: 'Authentication token is required.',
      };
    }

    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return {
        ok: false,
        code: 'INVALID_TOKEN',
        message: 'Malformed authentication token.',
      };
    }

    const [encodedPayload, signature] = parts;
    const expectedSig = this.sign(encodedPayload);
    const sigBuf = Buffer.from(signature, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');

    if (
      sigBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expectedBuf)
    ) {
      return {
        ok: false,
        code: 'INVALID_TOKEN',
        message: 'Invalid authentication token signature.',
      };
    }

    try {
      const json = Buffer.from(encodedPayload, 'base64url').toString('utf8');
      const payload = JSON.parse(json) as Partial<SignedTokenPayload>;
      if (
        typeof payload.jti !== 'string' ||
        typeof payload.sub !== 'string' ||
        typeof payload.exp !== 'number' ||
        typeof payload.iat !== 'number'
      ) {
        return {
          ok: false,
          code: 'INVALID_TOKEN',
          message: 'Invalid authentication token payload.',
        };
      }
      return { ok: true, payload: payload as SignedTokenPayload };
    } catch {
      return {
        ok: false,
        code: 'INVALID_TOKEN',
        message: 'Unable to parse authentication token.',
      };
    }
  }
}

export interface RequestAuthContext {
  authenticated: true;
  user: AuthenticatedUser;
  permissions: Permission[];
  expiresAt: string | null;
  provider: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: RequestAuthContext;
    }
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

export function createAuthMiddleware(authProvider: AuthProvider) {
  async function authenticate(req: Request): Promise<AuthVerificationResult> {
    const token = extractBearerToken(req);
    if (!token) {
      return {
        authenticated: false,
        user: null,
        errorCode: 'MISSING_TOKEN',
        errorMessage: 'Authentication required. Provide a valid Bearer token.',
      };
    }
    return authProvider.verifyToken(token);
  }

  function requireAuth(req: Request, res: Response, next: NextFunction): void {
    void authenticate(req)
      .then((result) => {
        if (!result.authenticated || !result.user) {
          res.status(401).json({
            error: result.errorMessage || 'Authentication required.',
            code: result.errorCode || 'UNAUTHENTICATED',
          });
          return;
        }
        req.auth = {
          authenticated: true,
          user: result.user,
          permissions: getPermissionsForRole(result.user.role),
          expiresAt: result.expiresAt ?? null,
          provider: authProvider.name,
        };
        next();
      })
      .catch(() => {
        res.status(401).json({
          error: 'Authentication verification failed.',
          code: 'INVALID_TOKEN',
        });
      });
  }

  function requirePermission(permission: Permission) {
    return (req: Request, res: Response, next: NextFunction): void => {
      if (!req.auth || !req.auth.authenticated) {
        res.status(401).json({
          error: 'Authentication required.',
          code: 'UNAUTHENTICATED',
        });
        return;
      }

      if (!roleHasPermission(req.auth.user.role, permission)) {
        res.status(403).json({
          error: `Forbidden: role "${req.auth.user.role}" lacks required permission "${permission}".`,
          code: 'FORBIDDEN',
          requiredPermission: permission,
        });
        return;
      }

      next();
    };
  }

  return {
    authenticate,
    requireAuth,
    requirePermission,
  };
}
