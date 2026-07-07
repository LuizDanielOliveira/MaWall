import type { Request } from 'express';

export type AuthUser = {
  id: string;
  tenantId: string;
  branchId: string | null;
  email: string;
  name: string;
  roles: string[];
  permissions: string[];
};

export type JwtPayload = Record<string, unknown> & {
  sub: string;
  tenantId: string;
  branchId: string | null;
  email: string;
};

export type AuthenticatedRequest = Request & {
  user: JwtPayload;
  authUser?: AuthUser;
};
