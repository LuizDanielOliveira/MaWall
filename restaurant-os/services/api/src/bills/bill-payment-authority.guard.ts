import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { requiredPermissionForBillPayment } from './bill-payment-authority';

/**
 * A autoridade de PERDOAR dinheiro, que o `@RequirePermissions` estático não
 * consegue decidir.
 *
 * `POST /bills/:id/payments` faz coisas muito diferentes conforme o `method` do
 * corpo: `CASH`/`DEBIT_MACHINE`/... registram dinheiro que ENTROU; `COURTESY`
 * liquida a conta sem que nada entre. Uma permissão estática na rota trata as
 * duas como uma só — e foi assim que `bill.payment.register`, a chave de
 * recebimento do caixa, acabou autorizando o perdão de 100%
 * de uma conta que ele nem podia descontar em R$ 1,00.
 *
 * Roda DEPOIS do `PermissionGuard` (que já validou a sessão e fixou
 * `request.authUser`) e cobra a chave específica do método pedido.
 *
 * Fail-closed nos três degraus, iguais aos do `CashMovementAuthorityGuard`:
 *   - sem `authUser` (guard usado fora da cadeia) => 401, nunca "passa";
 *   - método ausente/desconhecido => 403, antes do `ValidationPipe` opinar;
 *   - chave ausente no ator => 403 com a MESMA mensagem do `PermissionGuard`,
 *     para não vazar quais permissões existem a quem não as tem.
 */
@Injectable()
export class BillPaymentAuthorityGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authUser = request.authUser;
    if (!authUser) {
      throw new UnauthorizedException('Usuário não autenticado');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    if (
      [
        body.receiptDeclarationId,
        body.expectedDeclarationVersion,
        body.expectedRemainingCents,
      ].some((value) => value !== undefined) &&
      !authUser.permissions.includes('bill.view')
    ) {
      throw new ForbiddenException('Permissão insuficiente');
    }
    const required = requiredPermissionForBillPayment(body.method);
    if (!required || !authUser.permissions.includes(required)) {
      throw new ForbiddenException('Permissão insuficiente');
    }

    return true;
  }
}
