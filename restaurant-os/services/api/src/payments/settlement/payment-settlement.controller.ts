import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { StepUpGuard } from '../../auth/guards/step-up.guard';
import { RequireIdempotency } from '../../domain-events/require-idempotency.decorator';
import {
  ImportMercadoPagoSettlementDto,
  SettlementDaysQueryDto,
  SettlementEntriesQueryDto,
  SettlementImportsQueryDto,
} from '../dto/import-mercadopago-settlement.dto';
import { PaymentSettlementService } from './payment-settlement.service';

/**
 * A CONCILIACAO D+1 DO MERCADO PAGO — quatro rotas, duas autoridades.
 *
 * CONTROLLER PROPRIO, e nao um metodo a mais em `PaymentsController`. Aquele e
 * a superficie de DINHEIRO: cada mutacao dele precisa de prova que atravessa o
 * controller (`financial-http-command-proof.spec.ts`), porque cada uma move
 * centavos. Importar um relatorio nao move nada — e a conferencia do que ja
 * moveu. Misturar as duas coisas obrigaria a prova de dinheiro a cobrir uma
 * rota que nao e de dinheiro, ou a abrir excecao na lista, e a excecao e o
 * caminho pelo qual uma rota de dinheiro de verdade escaparia um dia.
 *
 * `settings.view` LE (o resultado por dia mora na aba Recebimento de
 * Configuracoes, ao lado da conta que recebe e da maquininha, que ja sao
 * `settings.view`). `settings.manage` + segundo fator ESCREVE: importar um
 * arquivo enviado por um humano e gravar, em nome da filial, "isto e o que o
 * provedor liberou" — a mesma classe de acao que vincular a conta.
 *
 * `StepUpGuard` como guard de METODO, e nao politica no servico, e a forma que
 * as rotas `settings.manage` de integracao usam (`integration-product-links`);
 * o inventario de autoridade grava a linha com o guard, e e la que a revisao
 * enxerga a diferenca entre ler e escrever.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('payments/settlements')
export class PaymentSettlementController {
  constructor(private readonly settlements: PaymentSettlementService) {}

  /*
   * RECIBO OBRIGATORIO, e `http` porque o handler NAO toca a rede: parse,
   * casamento, tres escritas e a trilha acontecem no nosso banco, entao o
   * interceptor pode ser dono da unidade de trabalho. O recibo cobre o duplo
   * clique com o MESMO arquivo em voo (mesma `Idempotency-Key`); a
   * idempotencia de NEGOCIO — o mesmo arquivo mandado amanha, com outra chave —
   * e o unique por sha256 no banco, que devolve `duplicate: true` sem
   * escrever. A resposta e o resumo (contagens, hash, saldo) e nunca as
   * linhas: ela fica persistida no recibo.
   *
   * Cinco por minuto: um relatorio por dia e o uso; cinco cobre a correcao de
   * um arquivo errado sem abrir a rota a um laco de reenvio de 5 MiB.
   */
  @RequirePermissions('settings.manage')
  @UseGuards(StepUpGuard)
  @RequireIdempotency({
    scope: 'payment.settlement.import',
    execution: 'http',
  })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('mercadopago/imports')
  importReport(
    @CurrentUser() user: JwtPayload,
    @Body() body: ImportMercadoPagoSettlementDto,
  ) {
    return this.settlements.import(user, body);
  }

  @RequirePermissions('settings.view')
  @Get('mercadopago/imports')
  listImports(
    @CurrentUser() user: JwtPayload,
    @Query() query: SettlementImportsQueryDto,
  ) {
    return this.settlements.listImports(user, query);
  }

  @RequirePermissions('settings.view')
  @Get('mercadopago/imports/:id')
  getImport(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: SettlementEntriesQueryDto,
  ) {
    return this.settlements.getImport(user, id, query);
  }

  @RequirePermissions('settings.view')
  @Get('mercadopago/days')
  listDays(
    @CurrentUser() user: JwtPayload,
    @Query() query: SettlementDaysQueryDto,
  ) {
    return this.settlements.listDays(user, query);
  }
}
