import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';

/**
 * AS TRES OPERACOES QUE O DONO DA ASSINATURA NAO CONSEGUIA FAZER.
 *
 * O QUE FOI MEDIDO (auditoria de W1). `requestCancellation`, `revokeCancellation`
 * e `changePlan` estavam implementados em `SubscriptionLifecycleService`, com
 * lock por tenant, auditoria antes/depois, idempotencia por recibo e suite de
 * integracao passando contra Postgres real — e SEM UM UNICO CONTROLLER. Um
 * `grep` por cada nome devolvia o servico, os testes, e mais nada. Codigo
 * correto, provado e inalcancavel: para cancelar a propria assinatura o cliente
 * tinha de pedir a alguem com acesso de super-admin.
 *
 * POR QUE `tenant.manage`, E NAO `settings.manage`. As leituras vizinhas
 * (`CommercialController`) usam `settings.manage`, que no catalogo RBAC e
 * "Gerenciar configuracoes da FILIAL" e mora em `owner` E em `manager`.
 * Cancelar o contrato e trocar de plano nao sao decisoes de filial: sao da
 * EMPRESA, e `changePlan` cobra pro-rata de verdade no cartao em arquivo.
 * `tenant.manage` ("Gerenciar empresa") e a unica permissao do catalogo que o
 * template `manager` explicitamente NAO recebe (`rbac-catalog.ts:386-388`) —
 * ou seja, e exatamente "o dono da assinatura e quem age", escrito em RBAC.
 *
 * POR QUE `StepUpGuard`. O proprio guard declara que existe para "mexer em
 * gente, em dinheiro e em configuracao de seguranca". Cancelar a assinatura de
 * um restaurante inteiro e a definicao de dinheiro, e a versao super-admin
 * destas mesmas operacoes (`CommercialPlatformController`) ja cobra o segundo
 * fator em cada mutacao. Quem nunca cadastrou MFA recebe
 * `MFA_ENROLLMENT_REQUIRED` com a saida escrita, e nao um beco.
 *
 * NENHUMA ROTA NOVA REIMPLEMENTA REGRA. Cada uma chama o metodo que ja existia,
 * com a assinatura que ja existia. O que este arquivo acrescenta e a fronteira:
 * autoridade, identidade do comando e validacao de entrada.
 */
@RequireTransactionalMutations('commercial-subscription')
@UseGuards(JwtAuthGuard, PermissionGuard, StepUpGuard)
@RequirePermissions('tenant.manage')
@Controller('commercial/subscription')
export class SubscriptionSelfServiceController {
  constructor(private readonly lifecycle: SubscriptionLifecycleService) {}

  /**
   * Pede o cancelamento para o FIM DO CICLO. Nao corta nada agora, nao apaga
   * nada nunca: marca `cancelAtPeriodEnd` e deixa o relogio executar a
   * transicao quando o periodo pago acabar.
   *
   * Sem `assertLifecycleEnabled`, e de proposito — o metodo do servico tambem
   * nao o chama. Pedir para sair nao move dinheiro e nao depende de provedor de
   * cobranca: trancar esta rota atras do kill switch de cobranca faria a unica
   * saida do cliente depender de a cobranca estar ligada.
   */
  @Post('cancellation')
  requestCancellation(@CurrentUser() user: JwtPayload) {
    return this.lifecycle.requestCancellation({
      tenantId: user.tenantId,
      actorId: user.sub,
    });
  }

  /** Desiste do cancelamento, valido ate o ciclo virar. Idempotente. */
  @Post('cancellation/revoke')
  revokeCancellation(@CurrentUser() user: JwtPayload) {
    return this.lifecycle.revokeCancellation({
      tenantId: user.tenantId,
      actorId: user.sub,
    });
  }

  /**
   * Troca de plano com pro-rata.
   *
   * `execution: 'domain'` — E NAO o embrulho HTTP das duas rotas acima. A razao
   * e a mesma que ja tirou o Pix e a maquininha do interceptor: o upgrade cobra
   * a diferenca no provedor DEPOIS do commit (`subscription-lifecycle.service`
   * diz, com todas as letras, "I/O de provider nunca dentro de tx"). Se o
   * interceptor embrulhasse o handler inteiro, essa chamada de rede rodaria com
   * a transacao aberta e o lock consultivo do tenant na mao, esperando o
   * Mercado Pago. A idempotencia nao se perde: ela ja e do dominio, cravada em
   * `BillingEventReceipt` sob `unique(provider, eventId)` com fingerprint do
   * pedido — replay com corpo diferente e recusado por `assertCommercialReplay`.
   *
   * A CHAVE VEM DO CABECALHO, e uma so. O interceptor ja exige e valida
   * `Idempotency-Key` (8 a 200 caracteres seguros) antes de chegar aqui; o
   * servico a revalida na sua propria faixa (8 a 120) e devolve 400 nomeado se
   * o cliente mandar uma chave maior. Duas chaves — uma no cabecalho e outra no
   * corpo, como faz a rota de super-admin — dariam ao mesmo comando duas
   * identidades que podem divergir.
   *
   * A PAREDE DO PRECO ESTA NO SERVICO, e nao aqui: com `PlanVersion` vazia
   * (BLK-PRICING-001 em aberto) a resposta e `503 BILLING_PRICE_CATALOG_EMPTY`,
   * nomeando o bloqueio. Validar o catalogo no controller duplicaria a regra e
   * deixaria o proximo chamador desprotegido.
   */
  @RequireIdempotency({
    scope: 'commercial-subscription.change-plan',
    receiptVersion: 1,
    execution: 'domain',
  })
  @Post('plan-change')
  changePlan(
    @CurrentUser() user: JwtPayload,
    @Body() body: { planCode?: string; planVersion?: number },
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    // Mesma validacao da rota de super-admin ao lado: `planVersion` chega do
    // corpo e vira filtro de consulta, entao um valor fracionario ou negativo
    // tem de morrer na fronteira, e nao virar um `findFirst` que nao acha nada
    // e sai pela porta de "plano indisponivel".
    if (
      body?.planVersion !== undefined &&
      (!Number.isSafeInteger(body.planVersion) || body.planVersion <= 0)
    ) {
      throw new BadRequestException('Versao do plano invalida.');
    }
    return this.lifecycle.changePlan({
      tenantId: user.tenantId,
      actorId: user.sub,
      planCode: String(body?.planCode ?? ''),
      planVersion: body?.planVersion,
      idempotencyKey: String(idempotencyKey ?? ''),
    });
  }
}
