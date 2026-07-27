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
  /**
   * Ator real por trás de uma sessão impersonada (RFC 8693 `act`).
   *
   * Sem esta claim, tudo que o super-admin faz dentro da conta de um cliente é
   * gravado com o `userId` do cliente: numa disputa, a trilha de auditoria acusa
   * o funcionário do restaurante. Presente apenas em sessões criadas por
   * `AuthService.impersonate`.
   */
  act?: { sub: string; email: string };
};

export type AuthenticatedRequest = Request & {
  user: JwtPayload;
  authUser?: AuthUser;
};
