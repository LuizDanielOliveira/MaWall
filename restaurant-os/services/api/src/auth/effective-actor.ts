import { ForbiddenException } from '@nestjs/common';
import type { JwtPayload } from './auth.types';

/**
 * Identidade que praticou o comando. `sub` continua sendo o sujeito operacional
 * da sessao; numa impersonacao, `act.sub` e o operador real e precisa particionar
 * idempotencia e auditoria para que dois agentes nunca parecam a mesma pessoa.
 */
export function effectiveActorId(user: JwtPayload): string {
  const impersonatingActor = user.act?.sub?.trim();
  return impersonatingActor || user.sub;
}

/** Acrescenta somente o sujeito tecnico; nunca copia email, token ou fator. */
export function withAuditSubject<T extends Record<string, unknown>>(
  user: JwtPayload,
  metadata: T,
): T & { subjectUserId?: string } {
  return user.act ? { ...metadata, subjectUserId: user.sub } : metadata;
}

/**
 * Sessao de suporte e access-only: ela nao pode alterar/renovar as credenciais
 * do sujeito impersonado nem adquirir prova MFA em nome dele.
 */
export function requireDirectAccountSession(user: JwtPayload): void {
  if (!user.act) return;
  throw new ForbiddenException({
    statusCode: 403,
    code: 'IMPERSONATION_ACCOUNT_SECURITY_FORBIDDEN',
    message:
      'Acoes de seguranca da conta nao podem ser executadas durante impersonacao.',
  });
}
