import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { CourierDataSubjectService } from './courier-data-subject.service';
import { AnonymizeCourierDto } from './dto/anonymize-courier.dto';

/**
 * DIREITOS DO TITULAR ENTREGADOR — 30/08/2026.
 *
 * ================================================================
 * POR QUE `/couriers` E NAO `/delivery/couriers`
 * ================================================================
 *
 * A ficha do entregador e administrada em `DeliveryController`
 * (`/delivery/couriers`), e seria natural pendurar estas rotas la. Duas coisas
 * dizem que nao:
 *
 *  1. `DeliveryController` inteiro esta sob
 *     `@RequireReleaseCapability('DELIVERY_ENABLED')`. Um direito de titular
 *     NAO PODE morar atras de um interruptor de funcionalidade: no dia em que a
 *     entrega for desligada numa conta, os dados do entregador continuam
 *     guardados — e a porta para pedir copia ou eliminacao teria fechado junto
 *     com o produto. Este controller nao usa o guard, e essa e a decisao
 *     principal do arquivo.
 *  2. Direito de titular nao e operacao de entrega. Ele fica ao lado dos
 *     irmaos (`/customers/:id/personal-data`, `/users/:id/personal-data`), com
 *     o mesmo caminho e o mesmo formato.
 *
 * ================================================================
 * QUEM PODE PEDIR — e a resposta honesta e "o restaurante, por ele"
 * ================================================================
 *
 * Nao ha rota `me` aqui, e a ausencia e medida e nao esquecida: o entregador
 * nao tem credencial neste sistema (a razao inteira esta em
 * `courier-data-subject.service.ts`). As duas rotas exigem
 * `delivery.courier.manage` — a mesma autoridade que ja cria e edita a ficha —
 * e a trilha registra quem executou e o motivo escrito do pedido.
 *
 * `delivery.courier.manage` e nao `delivery.view`, inclusive para a
 * exportacao, pelo mesmo argumento de `customers.controller.ts`: `view` opera a
 * lista na tela, a exportacao produz um DOCUMENTO que sai do sistema.
 */
@RequireTransactionalMutations('courier')
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('couriers')
export class CourierDataSubjectController {
  constructor(private readonly dataSubject: CourierDataSubjectService) {}

  @RequirePermissions('delivery.courier.manage')
  @Get(':id/personal-data')
  exportPersonalData(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.dataSubject.exportPersonalData(user, id);
  }

  /**
   * O CAMINHO E `:id/personal-data` E NAO `:id`, pela mesma razao do irmao de
   * `User`: `DELETE /couriers/:id` prometeria que a ficha some, e ela nao some.
   * `DeliveryOrder.courierId` aponta para ela e a entrega feita e evidencia de
   * servico prestado — apagar deixaria toda entrega orfa. O que e eliminado e o
   * DADO PESSOAL; o identificador permanece, sem ninguem atras dele.
   *
   * `@Delete` com corpo, como nos dois irmaos: a confirmacao digitada e o
   * motivo precisam viajar com a requisicao, e coloca-los na query string
   * escreveria o nome do titular na URL — no log de acesso de todo proxy do
   * caminho, exatamente no pedido cujo proposito e fazer esse nome sumir.
   */
  @RequirePermissions('delivery.courier.manage')
  @Delete(':id/personal-data')
  anonymizePersonalData(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AnonymizeCourierDto,
  ) {
    return this.dataSubject.anonymize(user, id, dto);
  }
}
