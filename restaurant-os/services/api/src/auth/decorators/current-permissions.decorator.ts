import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth.types';

/**
 * As permissoes REAIS do requisitante, para decisoes de RESPOSTA.
 *
 * POR QUE ISTO EXISTE E NAO DA PARA USAR `@CurrentUser()`. `@CurrentUser()`
 * devolve `request.user`, que e o `JwtPayload` — e `JwtPayload` NAO tem
 * `permissions` (sub, tenantId, branchId, email, authVersion, mfaVerifiedAt,
 * amr, act, sessionKind). A autoridade vive em `request.authUser`, que o
 * `JwtAuthGuard` recarrega do banco e o `PermissionGuard` fixa. Quem tentar
 * ler `user.permissions` de um `JwtPayload` recebe `undefined` e escreve um
 * gate que nunca fecha.
 *
 * PARA QUE SERVE. `@RequirePermissions` decide se a ROTA abre. Isto decide o
 * que a resposta CARREGA: uma mesma rota pode ser legitima para dois cargos e
 * ainda assim so um deles poder ver dinheiro. `GET /tables` exige `table.view`;
 * os totais da conta que vinham embutidos no payload compacto exigem
 * `bill.view`, e sem esta leitura nao havia como distinguir os dois.
 *
 * Devolve `[]` (nunca `undefined`) quando o contexto ainda nao foi fixado, para
 * que a decisao derivada falhe FECHADA: sem prova de autoridade, o campo
 * sensivel nao viaja.
 */
export const CurrentPermissions = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string[] => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    return request.authUser?.permissions ?? [];
  },
);
