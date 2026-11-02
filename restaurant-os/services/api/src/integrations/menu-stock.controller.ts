import { Controller, Get, UseGuards } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { MenuStockService } from './menu-stock.service';

/**
 * Diagnostico cardapio x estoque.
 *
 * Mantem o endereco de `channel-orders`, mas fora de `ChannelOrdersController`
 * de proposito: aquele controlador inteiro exige a capacidade de pedidos do
 * iFood, e a aba de Estoque respondia 404 para quem nao usa iFood, sem deixar
 * cadastrar ficha tecnica. O canal aqui so enriquece a resposta. Exige permissao
 * de produto E de estoque: quem so pode ver um dos lados nao recebe o cruzamento.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('channel-orders')
export class MenuStockController {
  constructor(private readonly menuStock: MenuStockService) {}

  @Get('menu-stock-diagnosis')
  @RequirePermissions('product.view', 'inventory.view')
  menuStockDiagnosis(@CurrentUser() user: JwtPayload) {
    return this.menuStock.diagnose(user);
  }
}
