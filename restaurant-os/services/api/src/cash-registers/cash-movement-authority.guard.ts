import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { requiredPermissionForCashMovement } from './cash-authority';

/**
 * A autoridade de dinheiro do movimento manual de caixa — a parte que o
 * `@RequirePermissions` não consegue decidir.
 *
 * `POST /cash-registers/:id/movements` faz quatro coisas diferentes conforme o
 * `type` do corpo: entrada, saída, sangria e ajuste. Uma permissão estática na
 * rota trata as quatro como uma só — foi exatamente assim que `manage` acabou
 * autorizando sangria e ajuste (P0-06, item 10). Este guard roda DEPOIS do
 * `PermissionGuard` (que já validou a sessão e fixou `request.authUser`) e
 * cobra a chave específica do tipo pedido.
 *
 * Fail-closed nos três degraus:
 *   - sem `authUser` (guard usado fora da cadeia) => 401, nunca "passa";
 *   - tipo ausente/desconhecido => 403, antes do `ValidationPipe` opinar;
 *   - chave ausente no ator => 403 com a MESMA mensagem do `PermissionGuard`,
 *     para não vazar quais permissões existem a quem não as tem.
 */
@Injectable()
export class CashMovementAuthorityGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authUser = request.authUser;
    if (!authUser) {
      throw new UnauthorizedException('Usuário não autenticado');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const required = requiredPermissionForCashMovement(body.type);
    if (!required || !authUser.permissions.includes(required)) {
      throw new ForbiddenException('Permissão insuficiente');
    }

    return true;
  }
}
