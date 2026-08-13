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
  act?: { sub: string };
  /** Sessao access-only de suporte; nunca aparece em login/refresh normais. */
  sessionKind?: 'SUPPORT';
  supportSessionId?: string;
  supportTicketId?: string;
  supportScope?: 'READ_ONLY';
  exp?: number;
};

export type SupportSessionPayload = JwtPayload & {
  act: { sub: string };
  sessionKind: 'SUPPORT';
  supportSessionId: string;
  supportTicketId: string;
  supportScope: 'READ_ONLY';
  exp: number;
};

export function isSupportSessionPayload(
  payload: JwtPayload,
): payload is SupportSessionPayload {
  return (
    typeof payload.sub === 'string' &&
    payload.sub.trim().length > 0 &&
    typeof payload.tenantId === 'string' &&
    payload.tenantId.trim().length > 0 &&
    (payload.branchId === null || typeof payload.branchId === 'string') &&
    typeof payload.email === 'string' &&
    payload.email.trim().length > 0 &&
    typeof payload.authVersion === 'number' &&
    Number.isInteger(payload.authVersion) &&
    payload.authVersion > 0 &&
    payload.sessionKind === 'SUPPORT' &&
    typeof payload.act?.sub === 'string' &&
    payload.act.sub.trim().length > 0 &&
    payload.act.sub !== payload.sub &&
    typeof payload.supportSessionId === 'string' &&
    payload.supportSessionId.trim().length > 0 &&
    typeof payload.supportTicketId === 'string' &&
    payload.supportTicketId.trim().length > 0 &&
    payload.supportScope === 'READ_ONLY' &&
    typeof payload.exp === 'number' &&
    Number.isSafeInteger(payload.exp)
  );
}

export type AuthenticatedRequest = Request & {
  user: JwtPayload;
  authUser?: AuthUser;
};
