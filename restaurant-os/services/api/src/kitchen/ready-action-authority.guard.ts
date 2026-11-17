import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';

/**
 * As chaves que marcam pronto: a da cozinha e a do bar. Quem nao tem
 * NENHUMA das duas nao confirma pronto nem da +5 em pedido nenhum.
 */
export const READY_ACTION_PERMISSIONS = [
  'kitchen.item.ready',
  'bar.item.ready',
] as const;

/**
 * A AUTORIDADE DAS ACOES DO PRONTO (pronto pelo tempo, 15/11/2026) — a parte
 * que o `@RequirePermissions` nao consegue decidir.
 *
 * As rotas `PATCH /kitchen/orders/:orderId/ready`, `/snooze` e
 * `/snooze/undo` tem piso `order.view` (a Tela de Tudo inteira e lida com
 * ela). Mas confirmar pronto e uma acao de PRACA: o `PermissionGuard` exige
 * TODAS as chaves listadas, e pedir `kitchen.item.ready` + `bar.item.ready`
 * na rota deixaria a Cozinha sem confirmar o pedido so de cozinha. Este guard
 * roda DEPOIS do `PermissionGuard` (que validou a sessao e fixou
 * `request.authUser`) e cobra PELO MENOS UMA das duas.
 *
 * Por que antes do handler e nao so no servico: guard roda antes do
 * interceptor de idempotencia, entao o Garcom, o "Caixa da Tela de Tudo" e o
 * Visualizador recebem 403 sem abrir transacao nem gravar recibo. A cobranca
 * por praca VIVA (bar exige `bar.item.ready`, o resto `kitchen.item.ready`)
 * continua no servico, porque so ele sabe quais comandas estao vivas.
 *
 * Fail-closed nos degraus, como o `CashMovementAuthorityGuard`:
 *   - sem `authUser` (guard fora da cadeia) => 401, nunca "passa";
 *   - sem nenhuma das duas chaves => 403 com a MESMA mensagem do
 *     `PermissionGuard`, para nao vazar quais permissoes existem.
 */
@Injectable()
export class ReadyActionAuthorityGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authUser = request.authUser;
    if (!authUser) {
      throw new UnauthorizedException('Usuário não autenticado');
    }

    const mayMarkReady = READY_ACTION_PERMISSIONS.some((permission) =>
      authUser.permissions.includes(permission),
    );
    if (!mayMarkReady) {
      throw new ForbiddenException('Permissão insuficiente');
    }

    return true;
  }
}
