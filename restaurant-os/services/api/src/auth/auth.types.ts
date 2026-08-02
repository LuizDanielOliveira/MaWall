import type { Request } from 'express';

export type AuthUser = {
  id: string;
  tenantId: string;
  branchId: string | null;
  email: string;
  name: string;
  authVersion: number;
  /**
   * Recorte de TELA do usuario (FULL | STREET) — nunca autoridade.
   *
   * Declarado aqui porque `findAuthUserById` ja devolvia o campo em runtime e
   * ele viaja para o frontend pelos spreads `...authUser` das respostas de
   * auth; sem estar no tipo, some do `req.authUser` e qualquer consumo futuro
   * ficaria as cegas. Autorizacao continua sendo `permissions`, so.
   */
  operationalView: string;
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
