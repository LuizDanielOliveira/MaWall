import type { Request } from 'express';

export type AuthUser = {
  id: string;
  tenantId: string;
  branchId: string | null;
  email: string;
  name: string;
  authVersion: number;
  roles: string[];
  permissions: string[];
};

export type JwtPayload = Record<string, unknown> & {
  sub: string;
  tenantId: string;
  branchId: string | null;
  email: string;
  /** Untrusted until JwtAuthGuard validates and compares it with AuthUser. */
  authVersion?: number;
  /** Unix timestamp (seconds) of a recently consumed second factor. */
  mfaVerifiedAt?: number;
  /** Authentication methods used to create this access token. */
  amr?: string[];
};

export type AuthenticatedRequest = Request & {
  user: JwtPayload;
  authUser?: AuthUser;
};
