import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import {
  StoreOrderReviewService,
  type AdminReviewPage,
  type AdminReviewSummary,
} from './store-order-review.service';

/**
 * AS AVALIACOES, DO LADO DO DONO — leitura, e so leitura (D10: a resposta ao
 * cliente fica para uma onda seguinte).
 *
 * `branch.manage`, como o resto da aba "Loja publica": avaliacao e dado de
 * servico DA filial. O que a lista NUNCA traz e nome ou telefone do cliente
 * (S-14 (5)) — o `displayCode` do pedido e o unico identificador, e ele basta
 * para o gerente achar a comanda.
 *
 * Sem `@RequireTransactionalMutations`: nao ha mutacao aqui.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('v1/storefront/reviews')
export class ReviewsAdminController {
  constructor(private readonly reviews: StoreOrderReviewService) {}

  @RequirePermissions('branch.manage')
  @Get()
  list(
    @CurrentUser() user: JwtPayload,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<AdminReviewPage> {
    return this.reviews.list(user, {
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @RequirePermissions('branch.manage')
  @Get('summary')
  summary(@CurrentUser() user: JwtPayload): Promise<AdminReviewSummary> {
    return this.reviews.summary(user);
  }
}
