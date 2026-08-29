import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingEventStatus,
  BillingInvoiceStatus,
  BillingPaymentStatus,
  Prisma,
  SubscriptionStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { BillingNotificationsService } from './billing-notifications.service';
import {
  BILLING_CHARGE_PROVIDER,
  BillingChargeError,
  type BillingChargeLookup,
  type BillingChargeOutcome,
  type BillingChargeProviderPort,
} from './billing-charge.port';
import { BILLING_CLOCK, type BillingClock } from './billing-clock';
import { lockCommercialTenant } from './commercial-admin.service';
import {
  assertCommercialReplay,
  commercialOperationFingerprint,
} from './commercial-idempotency';
import {
  assertSubscriptionTransition,
  BILLING_CYCLE_DAYS,
} from './commercial.types';

/**
 * BILL-SAAS-001 — lifecycle de assinatura dirigido por RELOGIO INJETADO.
 *
 * Nada aqui le Date.now(): cada tick captura UM instante do BillingClock e
 * decide todas as transicoes a partir dele. As invariantes de dinheiro:
 *
 * 1. Fatura de ciclo tem id externo DETERMINISTICO (assinatura+inicio do
 *    periodo) protegido por unique(provider, externalInvoiceId): dois ticks
 *    concorrentes nunca abrem duas faturas para o mesmo periodo.
 * 2. Cobranca usa idempotencyKey deterministica (fatura+tentativa): o
 *    provider (contrato da porta) nunca executa a mesma chave duas vezes.
 *    A tentativa deriva de BillingInvoice.chargeAttempts — contador POR
 *    FATURA que so cresce e NUNCA reseta. Derivar da assinatura
 *    (dunningAttempts) reusava chave queimada apos reativacao manual e o
 *    provider replayava a recusa antiga para sempre (achado BILL-SAAS-001).
 * 3. Todo registro de desfecho reentra por tenant sob o MESMO advisory lock
 *    das operacoes manuais do super-admin e re-le o estado antes de aplicar:
 *    o segundo gravador de uma corrida vira no-op.
 *
 * Ciclo fake-first de 30 dias fixos (calendario real vem com o provider real,
 * BLK-BILLING-001). A regua de inadimplencia esta logo abaixo, em constantes
 * nomeadas: tentativas em D+1/D+3/D+5, LIMITED em D+15, aviso com data em D+25,
 * suspensao em D+30 e cancelamento em D+60. Cancelamento e SEMPRE no fim do
 * ciclo e nunca apaga dados; suspensao tambem nao.
 */

// O tamanho do ciclo mora em commercial.types: o lifecycle, a liquidacao de
// fatura paga e a reativacao manual precisam da MESMA janela.
export { BILLING_CYCLE_DAYS };

/*
 * A REGUA DE INADIMPLENCIA, aprovada pelo dono em 25/08/2026.
 *
 * Os numeros anteriores (carencia de 7 dias, suspensao ao fim dela) nao tinham
 * dono: eu os encontrei no codigo, nao foram decididos por ninguem. Estes
 * foram, e a regua inteira vive aqui — em dias contados do vencimento (D0),
 * porque e assim que ela foi escrita e e assim que o dono a le:
 *
 *   D-7   gerar a cobranca e avisar o responsavel financeiro
 *   D-3   lembrete
 *   D0    cobrar no cartao em arquivo; Pix e boleto continuam disponiveis
 *   D+1   PAST_DUE — atrasada, operacao INTEGRAL
 *   D+3   segunda tentativa
 *   D+5   ultima tentativa automatica
 *   D+7   alerta forte no painel e nos canais financeiros
 *   D+15  LIMITED — bloqueia expansao administrativa; operacao INTEGRAL
 *   D+25  SUSPENSION_SCHEDULED — aviso com data e hora; operacao INTEGRAL
 *   D+30  SUSPENDED — sem pedido novo; existentes concluem; dados preservados
 *   D+60  CANCELLED — fim do contrato e inicio da retencao
 *
 * Todos medidos a partir do INICIO da inadimplencia, nunca do "agora": dois
 * ticks no mesmo instante precisam calcular o mesmo degrau, e um tick que
 * atrasou nao pode reiniciar a contagem em prejuizo do cliente.
 *
 */
export const DUNNING_RETRY_OFFSETS_DAYS: readonly number[] = [1, 3, 5];
export const DUNNING_STRONG_ALERT_DAY = 7;
export const DUNNING_LIMITED_DAY = 15;
export const DUNNING_SUSPENSION_NOTICE_DAY = 25;
export const DUNNING_SUSPENSION_DAY = 30;
export const DUNNING_CANCELLATION_DAY = 60;

/**
 * A "carencia" passa a durar ate a SUSPENSAO, e nao ate o primeiro degrau.
 *
 * Ate 25/08/2026 `graceEndsAt` era D+7 e a suspensao acontecia ali; os dois
 * numeros eram o mesmo numero. Na regua nova eles se separam: D+7 e um alerta
 * (nada muda de estado) e a suspensao e D+30.
 *
 * `graceEndsAt` acompanha a SUSPENSAO, e a escolha e deliberada. Ele e lido por
 * `subscription-access.ts` como o instante em que o ramo `PAST_DUE` deixa de
 * conceder acesso — ou seja, e a REDE quando o relogio falha. Se ele apontasse
 * para D+15, uma conta cujo tick nao rodou seria cortada quinze dias antes da
 * data prometida ao restaurante, por um caminho que ninguem relacionaria com o
 * job parado. Apontando para D+30, o pior caso de um relogio travado e o
 * cliente operar de graca ate a data que ele ja esperava — e nunca ser
 * surpreendido.
 *
 * Quem quer saber "quando suspende de fato" le `suspensionScheduledFor`, que e
 * a data prometida por escrito no aviso de D+25.
 */
export const DUNNING_GRACE_DAYS = DUNNING_SUSPENSION_DAY;

/**
 * Os estados de onde se pode chegar a `SUSPENDED` em D+30.
 *
 * Os tres, e nao so `SUSPENSION_SCHEDULED`: um tick parado pode ter pulado os
 * degraus intermediarios, e nenhuma conta pode ficar imune a suspensao por
 * causa de um job que nao rodou.
 */
const SUSPENDABLE_STATUSES: readonly SubscriptionStatus[] = [
  SubscriptionStatus.SUSPENSION_SCHEDULED,
  SubscriptionStatus.LIMITED,
  SubscriptionStatus.PAST_DUE,
];

/**
 * Degraus em que ainda se TENTA COBRAR.
 *
 * A divida nao congela porque a conta avancou na regua — ao contrario: e
 * depois do D+15 que receber importa mais. `SUSPENDED` fica de fora porque a
 * cobranca automatica ja se esgotou ali; dali em diante o caminho e o cliente
 * pagar a fatura, e esse caminho reativa (ver REACTIVATABLE_STATUSES).
 */
const COLLECTABLE_STATUSES: readonly SubscriptionStatus[] = [
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.PAST_DUE,
  SubscriptionStatus.LIMITED,
  SubscriptionStatus.SUSPENSION_SCHEDULED,
];

/**
 * Degraus de onde um pagamento devolve a conta para ACTIVE.
 *
 * TODOS os vivos, incluindo `SUSPENDED`: quem paga tem de voltar, e a meta
 * declarada na politica e cinco minutos. `CANCELLED` fica de fora por ser
 * terminal — la a volta e assinatura nova, preservando o historico.
 */
const REACTIVATABLE_STATUSES: readonly SubscriptionStatus[] = [
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.PAST_DUE,
  SubscriptionStatus.LIMITED,
  SubscriptionStatus.SUSPENSION_SCHEDULED,
  SubscriptionStatus.SUSPENDED,
];

const LIFECYCLE_ACTOR = 'subscription-lifecycle';
const LIFECYCLE_RECEIPT_PROVIDER = 'subscription-lifecycle';
const TICK_BATCH = 100;
const OPERATION_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,120}$/;

export function cycleInvoiceExternalId(
  subscriptionId: string,
  periodStart: Date,
) {
  return `slc:${subscriptionId}:${periodStart.toISOString()}`;
}

export function prorationInvoiceExternalId(
  subscriptionId: string,
  operationKey: string,
) {
  return `slc-proration:${subscriptionId}:${operationKey}`;
}

export function chargeIdempotencyKey(
  externalInvoiceId: string,
  attempt: number,
) {
  return `${externalInvoiceId}#a${attempt}`;
}

/**
 * Marca, no proprio registro da fatura, que ESTA chave de cobranca saiu sem
 * desfecho conhecido. E o unico estado que permite ao proximo tick CONSULTAR
 * antes de cobrar de novo.
 */
const PENDING_CHARGE_KEY = 'pendingChargeKey';

/**
 * O que fazer com um erro da porta de cobranca.
 *
 * A porta declara `failureClass`/`retryable` por classe de falha e ate
 * 23/08/2026 NENHUM codigo lia esses campos: todo erro caia no mesmo caminho
 * "nao mexe no estado". Consequencia real de uma falha que nunca vai dar certo
 * (resposta fora do contrato, pedido invalido, cobranca inexistente): a fatura
 * ficava OPEN para sempre, chargeAttempts parado, a assinatura nunca virava
 * PAST_DUE nem SUSPENDED — acesso de graca eterno, com uma linha de audit por
 * tick por fatura.
 *
 *  - RETRY_SAME_KEY: desfecho DESCONHECIDO (timeout/indisponivel, ou erro nao
 *    tipado do adapter). O dinheiro pode ter movido; o proximo tick reconcilia
 *    pela MESMA chave antes de cobrar.
 *  - RECONCILE_BEFORE_BURN: falha definitiva de forma AMBIGUA quanto ao efeito.
 *    Retentar nunca vai aprovar, mas o pedido pode ter sido capturado — so
 *    queima a tentativa depois que a consulta PROVAR que o provider nunca viu
 *    a chave.
 *  - BURN_ATTEMPT: falha definitiva DESTA tentativa cuja classe PROVA que o
 *    efeito nao aconteceu. Queima a tentativa como uma recusa: degrau de
 *    dunning e, esgotada a carencia, suspensao.
 *  - HALT: provider desligado (BLK-BILLING-001). Nao e inadimplencia do
 *    assinante: audita e para, sem queimar tentativa. O kill switch do tick ja
 *    impede chegar aqui com o provider default-off.
 *
 * A REGRA que separa BURN_ATTEMPT de RECONCILE_BEFORE_BURN e uma so: queimar a
 * tentativa cunha a chave #a(n+1) e manda dinheiro DE NOVO, entao so pode
 * queimar a classe de falha que PROVA que nao houve efeito.
 */
export type ChargeErrorDisposition =
  'RETRY_SAME_KEY' | 'RECONCILE_BEFORE_BURN' | 'BURN_ATTEMPT' | 'HALT';

export function chargeErrorDisposition(error: unknown): ChargeErrorDisposition {
  if (!(error instanceof BillingChargeError)) return 'RETRY_SAME_KEY';
  if (error.failureClass === 'DISABLED') return 'HALT';
  if (error.retryable) return 'RETRY_SAME_KEY';
  // `retryable = false` responde "adianta retentar?", NAO "houve efeito?".
  // MALFORMED e o desfecho AMBIGUO da porta: 200 com corpo ilegivel significa
  // que o pedido FOI processado — o cartao pode estar capturado e a resposta e
  // que nao deu para ler. Queimar aqui cunharia a chave da tentativa seguinte
  // e cobraria a MESMA fatura duas vezes, com o primeiro pagamento perdido.
  // NOT_FOUND e resposta LEGIVEL e estruturada do provider recusando o pedido:
  // essa sim prova que nenhuma cobranca nasceu.
  return error.failureClass === 'MALFORMED'
    ? 'RECONCILE_BEFORE_BURN'
    : 'BURN_ATTEMPT';
}

/**
 * Rotulo do erro para audit/dunning. Erro TIPADO entra pelo `code` (constante
 * fixa da porta): audit e metadata de fatura nunca copiam texto que um adapter
 * real possa ter montado com payload, chave ou identidade do tenant.
 */
export function chargeErrorLabel(error: unknown): string {
  if (error instanceof BillingChargeError) return error.code;
  return error instanceof Error ? error.message : String(error);
}

/**
 * Proximo degrau de recobranca, medido do INICIO da carencia (deterministico:
 * graceEndsAt - 7d), nunca do "agora" — assim dois ticks no mesmo instante
 * calculam o mesmo degrau. `failedAttempts` conta as cobrancas do ciclo que ja
 * falharam (1 = cobranca inicial falhou). null = degraus esgotados; a
 * assinatura aguarda a carencia expirar para suspender.
 */
export function nextDunningRetryAt(
  graceStartsAt: Date,
  failedAttempts: number,
): Date | null {
  const index = failedAttempts - 1;
  if (index < 0 || index >= DUNNING_RETRY_OFFSETS_DAYS.length) return null;
  return addDays(graceStartsAt, DUNNING_RETRY_OFFSETS_DAYS[index]);
}

/**
 * Pro-rata linear pela fracao restante do periodo. Positivo = upgrade (cobrar
 * agora); negativo = downgrade (virar credito para o proximo ciclo). Fora do
 * periodo o resultado e 0 — nunca extrapola.
 */
export function prorationDeltaCents(
  currentPriceCents: number,
  targetPriceCents: number,
  periodStart: Date,
  periodEnd: Date,
  now: Date,
): number {
  const total = periodEnd.getTime() - periodStart.getTime();
  if (total <= 0) return 0;
  const remaining = Math.min(
    Math.max(periodEnd.getTime() - now.getTime(), 0),
    total,
  );
  return Math.round(
    (targetPriceCents - currentPriceCents) * (remaining / total),
  );
}

export interface LifecycleTickReport {
  enabled: boolean;
  now: Date;
  cancelled: number;
  cyclesOpened: number;
  chargesSucceeded: number;
  chargesFailed: number;
  /*
   * COBRANCAS EMITIDAS E ESPERANDO O PAGADOR — Pix e boleto.
   *
   * Separado de `chargesSucceeded` e de `chargesFailed` porque nao e nenhum dos
   * dois, e somar a qualquer um deles mentiria em direcoes opostas: junto do
   * sucesso, o relatorio diria que entrou dinheiro que nao entrou; junto da
   * falha, diria que o cliente esta inadimplente quando ele acabou de receber
   * um QR valido.
   */
  chargesAwaiting: number;
  /*
   * OS DOIS CONTADORES NOVOS EXISTEM PARA AS PROMOCOES DEIXAREM RASTO.
   *
   * Sem eles, os degraus de D+15 e D+25 rodariam em silencio: o relatorio do
   * tick mostraria zero em tudo enquanto contas eram limitadas e suspensoes
   * agendadas. Operacao que nao aparece no relatorio da operacao e operacao
   * que ninguem confere.
   */
  limited: number;
  suspensionScheduled: number;
  suspended: number;
}

interface DueInvoice {
  id: string;
  tenantId: string;
  subscriptionId: string;
  externalInvoiceId: string;
  amountCents: number;
  currency: string;
}

@Injectable()
export class SubscriptionLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly config: ConfigService,
    @Inject(BILLING_CLOCK) private readonly clock: BillingClock,
    @Inject(BILLING_CHARGE_PROVIDER)
    private readonly chargeProvider: BillingChargeProviderPort,
    private readonly tenantContext: TenantContextService,
    /*
     * O AVISO AO RESTAURANTE. Ate esta frente, a regua inteira corria muda: o
     * template `billing-invoice` existia e ninguem o chamava, entao um cliente
     * podia atravessar D+1, D+15, D+25 e ser SUSPENSO em D+30 sem receber uma
     * linha. Os tres pontos de costura estao marcados abaixo, e todos os tres
     * ficam FORA da transacao que moveu o estado — pelo mesmo motivo que o I/O
     * do provedor de cobranca fica: uma chamada de rede dentro de uma transacao
     * segura o lock do tenant pelo tempo do terceiro.
     */
    private readonly notifications: BillingNotificationsService,
  ) {}

  /**
   * Kill switch (default-off): sem BILLING_LIFECYCLE_ENABLED=true E um
   * provider de cobranca habilitado, o tick nao move estado nem dinheiro.
   */
  private lifecycleEnabled(): boolean {
    return (
      this.config.get<string>('BILLING_LIFECYCLE_ENABLED', 'false') ===
        'true' && this.chargeProvider.enabled
    );
  }

  private assertLifecycleEnabled() {
    if (!this.lifecycleEnabled()) {
      throw new ServiceUnavailableException(
        'Lifecycle de cobranca desabilitado (BILLING_LIFECYCLE_ENABLED / ' +
          'BLK-BILLING-001): nenhuma operacao monetaria automatica disponivel.',
      );
    }
  }

  /**
   * Um passo do relogio. Idempotente por construcao: rodar duas vezes no
   * mesmo instante (sequencial ou concorrente) produz o mesmo estado e no
   * maximo UMA cobranca por fatura+tentativa.
   */
  async tick(): Promise<LifecycleTickReport> {
    const now = this.clock.now();
    const report: LifecycleTickReport = {
      enabled: this.lifecycleEnabled(),
      now,
      cancelled: 0,
      cyclesOpened: 0,
      chargesSucceeded: 0,
      chargesFailed: 0,
      chargesAwaiting: 0,
      limited: 0,
      suspensionScheduled: 0,
      suspended: 0,
    };
    if (!report.enabled) return report;
    await this.processDueCancellations(now, report);
    await this.openDueCycles(now, report);
    await this.collectDueCharges(now, report);
    /*
     * OS DEGRAUS EM ORDEM, e a ordem importa em duas direcoes.
     *
     * Para frente: `LIMITED` antes de `SUSPENSION_SCHEDULED` antes de
     * `SUSPENDED`, para que um tick que rodou depois de muito tempo parado
     * atravesse a regua inteira num ciclo so, em vez de andar um degrau por
     * minuto enquanto o cliente ja passou da data.
     *
     * Para tras: a cobranca (`collectDueCharges`) roda ANTES de qualquer
     * promocao. Um pagamento que entra neste mesmo tick devolve a conta para
     * ACTIVE e nenhuma das tres fases a encontra — que e exatamente o desfecho
     * certo, e nao precisa de nenhuma checagem extra para acontecer.
     */
    await this.promoteToLimited(now, report);
    await this.scheduleSuspension(now, report);
    await this.suspendExpiredGrace(now, report);
    return report;
  }

  /**
   * AS CINCO VARREDURAS DA REGUA, E POR QUE ELAS PRECISAM DE ESCOPO DE SISTEMA.
   *
   * "Quem, entre TODOS os assinantes, vence hoje?" e uma pergunta sem dono por
   * definicao: o dono e a RESPOSTA. Sob `enforce` o guard injeta `tenantId` a
   * partir do contexto, e o tick roda a partir de um timer — sem contexto
   * nenhum. A primeira consulta morre, o `try/catch` do monitor engole a
   * excecao e a transforma numa linha de log, e a regua inteira fica parada em
   * silencio. O relogio foi ligado em 25/08/2026 justamente para acabar com
   * "codigo correto que nunca acontece"; sem isto ele voltaria a nao acontecer,
   * so que agora com um timer rodando para provar que sim.
   *
   * SO A DESCOBERTA passa por aqui, e a fronteira e deliberada — e a mesma que
   * `convergePendingCharge` ja escreve: assim que a varredura devolve linhas
   * com `tenantId`, cada uma volta a ser trabalhada sob o escopo do SEU dono,
   * dentro da transacao por assinatura. Embrulhar o `tick` inteiro seria mais
   * curto e jogaria fora a rede de protecao de graca em todas as escritas.
   */
  private varrerSemDono<T>(
    etapa: string,
    consulta: () => Promise<T>,
  ): Promise<T> {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'saas-billing-dunning-sweep',
        owner: 'SubscriptionLifecycleService.tick',
        reason: `Descobrir quais assinantes a regua alcanca nesta etapa (${etapa})`,
      },
      consulta,
    );
  }

  /**
   * Cancelamento com fim de ciclo: marca a intencao AGORA, cobra nada a mais
   * e deixa o tick executar a transicao quando o relogio cruzar o limite.
   * Reversivel via revokeCancellation ate o fim do ciclo.
   */
  async requestCancellation(input: { tenantId: string; actorId: string }) {
    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const current = await this.findCurrentSubscription(tx, input.tenantId);
      if (!current) {
        throw new BadRequestException('Assinatura atual nao encontrada.');
      }
      if (current.cancelAtPeriodEnd) return current;
      const updated = await tx.tenantSubscription.update({
        where: { tenantId_id: { tenantId: input.tenantId, id: current.id } },
        data: { cancelAtPeriodEnd: true },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.cancellation_requested',
        entity: 'TenantSubscription',
        entityId: current.id,
        before: auditJson(current),
        after: auditJson(updated),
      });
      return updated;
    });
  }

  async revokeCancellation(input: { tenantId: string; actorId: string }) {
    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const current = await this.findCurrentSubscription(tx, input.tenantId);
      if (!current) {
        throw new BadRequestException('Assinatura atual nao encontrada.');
      }
      if (!current.cancelAtPeriodEnd) return current;
      const updated = await tx.tenantSubscription.update({
        where: { tenantId_id: { tenantId: input.tenantId, id: current.id } },
        data: { cancelAtPeriodEnd: false },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.cancellation_revoked',
        entity: 'TenantSubscription',
        entityId: current.id,
        before: auditJson(current),
        after: auditJson(updated),
      });
      return updated;
    });
  }

  /**
   * Troca de plano com pro-rata: upgrade cobra AGORA a diferenca proporcional
   * ao restante do periodo; downgrade vira credito consumido na proxima
   * fatura de ciclo. Idempotente por operationKey (receipt em
   * BillingEventReceipt com unique(provider, eventId)).
   */
  async changePlan(input: {
    tenantId: string;
    actorId: string;
    planCode: string;
    planVersion?: number;
    idempotencyKey: string;
  }) {
    this.assertLifecycleEnabled();
    if (!OPERATION_KEY_PATTERN.test(input.idempotencyKey)) {
      throw new BadRequestException('Chave idempotente invalida.');
    }
    const now = this.clock.now();
    const fingerprint = commercialOperationFingerprint({
      tenantId: input.tenantId,
      planCode: input.planCode,
      planVersion: input.planVersion ?? null,
    });
    const eventId = `plan-change:${input.tenantId}:${input.idempotencyKey}`;

    const result = await this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const receipt = await tx.billingEventReceipt.findFirst({
        where: {
          tenantId: input.tenantId,
          provider: LIFECYCLE_RECEIPT_PROVIDER,
          eventId,
        },
      });
      if (receipt) {
        assertCommercialReplay(receipt.bodyHash, fingerprint);
        const subscription = await this.findCurrentSubscription(
          tx,
          input.tenantId,
        );
        return {
          replay: true,
          subscription,
          prorationInvoice: null as DueInvoice | null,
          deltaCents: 0,
          amountDueCents: 0,
        };
      }

      const current = await tx.tenantSubscription.findFirst({
        where: {
          tenantId: input.tenantId,
          status: {
            in: [SubscriptionStatus.TRIAL, SubscriptionStatus.ACTIVE],
          },
        },
        orderBy: { createdAt: 'desc' },
        include: { planVersion: { include: { plan: true } } },
      });
      if (!current) {
        throw new BadRequestException(
          'Troca de plano exige assinatura TRIAL ou ACTIVE em dia.',
        );
      }
      if (current.cancelAtPeriodEnd) {
        throw new ConflictException(
          'Cancelamento pendente: revogue-o antes de trocar de plano.',
        );
      }
      const target = await tx.planVersion.findFirst({
        where: {
          plan: { code: input.planCode, isActive: true },
          ...(input.planVersion !== undefined
            ? { version: input.planVersion }
            : {}),
          effectiveAt: { lte: now },
          OR: [{ retiredAt: null }, { retiredAt: { gt: now } }],
        },
        orderBy: { version: 'desc' },
        include: { plan: true },
      });
      if (!target) {
        /*
         * DOIS "NAO ACHEI" QUE NAO SAO A MESMA COISA — BLK-PRICING-001.
         *
         * Ate aqui os dois desfechos saiam pelo mesmo 400 generico, e eles
         * pedem respostas opostas de quem os recebe:
         *
         *   - "voce pediu um plano que nao existe"  → 400, corrija o pedido;
         *   - "NAO EXISTE CATALOGO DE PRECO NENHUM" → 503, nao ha o que pedir.
         *
         * O segundo e o estado REAL de hoje: `BLK-PRICING-001` (packaging,
         * preco, limites e suporte) e uma decisao do dono que ainda nao foi
         * tomada, e sem ela `PlanVersion` esta vazia. Devolver "plano
         * indisponivel" ali faz a tela e o cliente procurarem o erro no pedido
         * — no codigo do plano, na versao, na digitacao — quando o que falta e
         * uma decisao de negocio que nenhum deles pode tomar.
         *
         * O que esta rota NUNCA pode fazer e a terceira opcao: escolher
         * sozinha "o plano mais parecido" e trocar em silencio. Uma troca de
         * plano cobra pro-rata de verdade no cartao do dono; um plano fantasma
         * cobraria um preco que ninguem aprovou.
         */
        const catalogoVazio =
          (await tx.planVersion.count({
            where: {
              plan: { isActive: true },
              effectiveAt: { lte: now },
              OR: [{ retiredAt: null }, { retiredAt: { gt: now } }],
            },
          })) === 0;
        if (catalogoVazio) {
          throw new ServiceUnavailableException({
            statusCode: 503,
            code: 'BILLING_PRICE_CATALOG_EMPTY',
            message:
              'Nenhum plano vigente publicado (BLK-PRICING-001): a oferta, os ' +
              'precos e os limites ainda dependem de decisao do dono. Troca de ' +
              'plano indisponivel ate o catalogo existir.',
          });
        }
        throw new BadRequestException('Plano/versao indisponivel.');
      }
      if (target.currency !== current.planVersion.currency) {
        throw new ConflictException(
          'Pro-rata entre moedas diferentes nao e suportado.',
        );
      }

      let deltaCents = 0;
      let amountDueCents = 0;
      let creditCents = current.creditCents;
      let prorationInvoice: DueInvoice | null = null;
      if (
        target.id !== current.planVersionId &&
        current.status === SubscriptionStatus.ACTIVE
      ) {
        deltaCents = prorationDeltaCents(
          current.planVersion.monthlyPriceCents,
          target.monthlyPriceCents,
          current.currentPeriodStart,
          current.currentPeriodEnd,
          now,
        );
        if (deltaCents < 0) {
          creditCents += -deltaCents;
        } else if (deltaCents > 0) {
          const creditApplied = Math.min(creditCents, deltaCents);
          amountDueCents = deltaCents - creditApplied;
          creditCents -= creditApplied;
          const externalInvoiceId = prorationInvoiceExternalId(
            current.id,
            input.idempotencyKey,
          );
          const settled = amountDueCents === 0;
          const invoice = await tx.billingInvoice.create({
            data: {
              tenantId: input.tenantId,
              subscriptionId: current.id,
              provider: this.chargeProvider.provider,
              externalInvoiceId,
              status: settled
                ? BillingInvoiceStatus.PAID
                : BillingInvoiceStatus.OPEN,
              amountCents: amountDueCents,
              currency: target.currency,
              dueAt: now,
              periodStart: now,
              periodEnd: current.currentPeriodEnd,
              paidAt: settled ? now : null,
              metadata: {
                kind: 'proration',
                fromPlan: current.planVersion.plan.code,
                toPlan: target.plan.code,
                deltaCents,
                creditAppliedCents: creditApplied,
              },
            },
          });
          if (!settled) {
            prorationInvoice = {
              id: invoice.id,
              tenantId: invoice.tenantId,
              subscriptionId: invoice.subscriptionId,
              externalInvoiceId: invoice.externalInvoiceId,
              amountCents: invoice.amountCents,
              currency: invoice.currency,
            };
          }
        }
      }

      const updated = await tx.tenantSubscription.update({
        where: { tenantId_id: { tenantId: input.tenantId, id: current.id } },
        data: { planVersionId: target.id, creditCents },
      });
      await tx.billingEventReceipt.create({
        data: {
          tenantId: input.tenantId,
          provider: LIFECYCLE_RECEIPT_PROVIDER,
          eventId,
          eventType: 'subscription.plan_changed',
          bodyHash: fingerprint,
          status: BillingEventStatus.PROCESSED,
          processedAt: now,
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.plan_changed',
        entity: 'TenantSubscription',
        entityId: current.id,
        before: auditJson({
          planCode: current.planVersion.plan.code,
          planVersionId: current.planVersionId,
          creditCents: current.creditCents,
        }),
        after: auditJson({
          planCode: target.plan.code,
          planVersionId: target.id,
          creditCents,
        }),
        metadata: {
          operationKey: input.idempotencyKey,
          deltaCents,
          amountDueCents,
        },
      });
      return {
        replay: false,
        subscription: updated,
        prorationInvoice,
        deltaCents,
        amountDueCents,
      };
    });

    // Upgrade cobra imediatamente, fora da transacao (I/O de provider nunca
    // dentro de tx). Se o processo cair aqui, o proximo tick recupera a
    // fatura OPEN com a MESMA idempotencyKey — nada cobra duas vezes.
    if (result.prorationInvoice) {
      const report = emptyReport(now);
      await this.executeChargeForInvoice(result.prorationInvoice, now, report);
    }
    return {
      replay: result.replay,
      subscription: result.subscription,
      deltaCents: result.deltaCents,
      amountDueCents: result.amountDueCents,
    };
  }

  // ── Fases do tick ────────────────────────────────────────────────────────

  private async processDueCancellations(
    now: Date,
    report: LifecycleTickReport,
  ) {
    const due = await this.varrerSemDono('cancelamentos com data', () =>
      this.prisma.tenantSubscription.findMany({
        where: {
          cancelAtPeriodEnd: true,
          OR: [
            { status: SubscriptionStatus.TRIAL, trialEndsAt: { lte: now } },
            {
              // Um cliente que PEDIU cancelamento e depois caiu na regua tem o
              // pedido honrado do mesmo jeito. Sem os degraus novos aqui, o
              // pedido ficaria pendente indefinidamente — e a conta seguiria
              // sendo cobrada de alguem que ja avisou que ia sair.
              status: {
                in: [
                  SubscriptionStatus.ACTIVE,
                  SubscriptionStatus.PAST_DUE,
                  SubscriptionStatus.LIMITED,
                  SubscriptionStatus.SUSPENSION_SCHEDULED,
                  SubscriptionStatus.SUSPENDED,
                ],
              },
              currentPeriodEnd: { lte: now },
            },
          ],
        },
        select: { id: true, tenantId: true },
        orderBy: { createdAt: 'asc' },
        take: TICK_BATCH,
      }),
    );
    for (const candidate of due) {
      await this.tenantContext.runWithTenant(candidate.tenantId, () =>
        this.prisma.$transaction(async (tx) => {
          await lockCommercialTenant(tx, candidate.tenantId);
          const subscription = await tx.tenantSubscription.findFirst({
            where: { id: candidate.id, tenantId: candidate.tenantId },
          });
          if (
            !subscription ||
            !subscription.cancelAtPeriodEnd ||
            subscription.status === SubscriptionStatus.CANCELLED
          ) {
            return;
          }
          const boundary =
            subscription.status === SubscriptionStatus.TRIAL
              ? subscription.trialEndsAt
              : subscription.currentPeriodEnd;
          if (!boundary || boundary > now) return;
          assertSubscriptionTransition(
            subscription.status,
            SubscriptionStatus.CANCELLED,
          );
          const updated = await tx.tenantSubscription.update({
            where: {
              tenantId_id: {
                tenantId: subscription.tenantId,
                id: subscription.id,
              },
            },
            data: {
              status: SubscriptionStatus.CANCELLED,
              cancelledAt: boundary,
              graceEndsAt: null,
              nextChargeAt: null,
            },
          });
          // Cancelar encerra a COBRANCA, nunca os dados: faturas abertas do
          // lifecycle viram VOID (nao ha mais o que coletar), pagas ficam pagas
          // e o historico inteiro permanece.
          const voided = await tx.billingInvoice.updateMany({
            where: {
              tenantId: subscription.tenantId,
              subscriptionId: subscription.id,
              provider: this.chargeProvider.provider,
              status: BillingInvoiceStatus.OPEN,
            },
            data: { status: BillingInvoiceStatus.VOID, paidAt: null },
          });
          await this.audit.createWithin(tx, {
            tenantId: subscription.tenantId,
            userId: LIFECYCLE_ACTOR,
            action: 'commercial.subscription.lifecycle_cancelled',
            entity: 'TenantSubscription',
            entityId: subscription.id,
            before: auditJson(subscription),
            after: auditJson(updated),
            metadata: {
              boundary: boundary.toISOString(),
              voidedInvoices: voided.count,
            },
          });
          report.cancelled += 1;
        }),
      );
    }
  }

  /**
   * Abre o proximo ciclo (conversao de trial ou renovacao): roda o periodo,
   * abre a fatura deterministica e consome credito de pro-rata. UM ciclo por
   * assinatura por tick — atraso longo gera recuperacao gradual, nunca uma
   * rajada de cobrancas.
   */
  private async openDueCycles(now: Date, report: LifecycleTickReport) {
    const due = await this.varrerSemDono('ciclos a abrir', () =>
      this.prisma.tenantSubscription.findMany({
        where: {
          cancelAtPeriodEnd: false,
          OR: [
            { status: SubscriptionStatus.TRIAL, trialEndsAt: { lte: now } },
            {
              status: SubscriptionStatus.ACTIVE,
              currentPeriodEnd: { lte: now },
            },
          ],
        },
        select: { id: true, tenantId: true },
        orderBy: { createdAt: 'asc' },
        take: TICK_BATCH,
      }),
    );
    for (const candidate of due) {
      await this.tenantContext.runWithTenant(candidate.tenantId, async () => {
        /*
         * A transacao devolve a fatura que NASCEU neste tick (ou null), e o
         * aviso sai depois do commit. Avisar de dentro da transacao mandaria
         * e-mail sobre uma fatura que um rollback ainda pode desfazer — e o
         * e-mail nao tem rollback.
         */
        const faturaEmitida = await this.prisma.$transaction(async (tx) => {
          await lockCommercialTenant(tx, candidate.tenantId);
          const subscription = await tx.tenantSubscription.findFirst({
            where: { id: candidate.id, tenantId: candidate.tenantId },
            include: { planVersion: true },
          });
          if (!subscription || subscription.cancelAtPeriodEnd) return null;
          let periodStart: Date;
          if (subscription.status === SubscriptionStatus.TRIAL) {
            if (!subscription.trialEndsAt || subscription.trialEndsAt > now) {
              return null;
            }
            periodStart = subscription.trialEndsAt;
          } else if (subscription.status === SubscriptionStatus.ACTIVE) {
            if (subscription.currentPeriodEnd > now) return null;
            periodStart = subscription.currentPeriodEnd;
          } else {
            return null;
          }
          const periodEnd = addDays(periodStart, BILLING_CYCLE_DAYS);
          const priceCents = subscription.planVersion.monthlyPriceCents;
          const externalInvoiceId = cycleInvoiceExternalId(
            subscription.id,
            periodStart,
          );
          const existingInvoice = await tx.billingInvoice.findFirst({
            where: {
              tenantId: subscription.tenantId,
              provider: this.chargeProvider.provider,
              externalInvoiceId,
            },
          });
          // Credito so e consumido quando a fatura NASCE; se ela ja existe
          // (recuperacao pos-crash), o consumo ja aconteceu na mesma tx.
          const creditApplied = existingInvoice
            ? 0
            : Math.min(subscription.creditCents, priceCents);
          const amountDueCents = existingInvoice
            ? existingInvoice.amountCents
            : priceCents - creditApplied;
          /*
           * So a fatura que NASCEU aqui, e so se sobrou algo a pagar, vira
           * aviso. Fatura ja existente e recuperacao pos-crash (o aviso saiu no
           * tick que a criou), e fatura quitada por credito de pro-rata nao tem
           * o que cobrar — mandar "valor: R$ 0,00" seria ruido travestido de
           * cobranca.
           */
          let faturaNova: { id: string } | null = null;
          if (!existingInvoice) {
            const settled = amountDueCents === 0;
            const criada = await tx.billingInvoice.create({
              data: {
                tenantId: subscription.tenantId,
                subscriptionId: subscription.id,
                provider: this.chargeProvider.provider,
                externalInvoiceId,
                status: settled
                  ? BillingInvoiceStatus.PAID
                  : BillingInvoiceStatus.OPEN,
                amountCents: amountDueCents,
                currency: subscription.planVersion.currency,
                dueAt: now,
                periodStart,
                periodEnd,
                paidAt: settled ? now : null,
                metadata: {
                  kind: 'cycle',
                  priceCents,
                  creditAppliedCents: creditApplied,
                },
              },
              select: { id: true },
            });
            if (!settled) faturaNova = criada;
          }
          const wasTrial = subscription.status === SubscriptionStatus.TRIAL;
          assertSubscriptionTransition(
            subscription.status,
            SubscriptionStatus.ACTIVE,
          );
          await tx.tenantSubscription.update({
            where: {
              tenantId_id: {
                tenantId: subscription.tenantId,
                id: subscription.id,
              },
            },
            data: {
              status: SubscriptionStatus.ACTIVE,
              trialEndsAt: null,
              currentPeriodStart: periodStart,
              currentPeriodEnd: periodEnd,
              graceEndsAt: null,
              dunningAttempts: 0,
              nextChargeAt: null,
              creditCents: subscription.creditCents - creditApplied,
            },
          });
          await this.audit.createWithin(tx, {
            tenantId: subscription.tenantId,
            userId: LIFECYCLE_ACTOR,
            action: wasTrial
              ? 'commercial.subscription.trial_converted'
              : 'commercial.subscription.cycle_renewed',
            entity: 'TenantSubscription',
            entityId: subscription.id,
            metadata: {
              periodStart: periodStart.toISOString(),
              periodEnd: periodEnd.toISOString(),
              amountDueCents,
              creditAppliedCents: creditApplied,
            },
          });
          report.cyclesOpened += 1;
          return faturaNova;
        });
        if (faturaEmitida) {
          await this.notifications.notifyInvoiceIssued({
            tenantId: candidate.tenantId,
            invoiceId: faturaEmitida.id,
          });
        }
      });
    }
  }

  /**
   * Coleta faturas abertas do lifecycle: cobranca inicial do ciclo (ACTIVE,
   * nenhuma falha ainda) e degraus de dunning (PAST_DUE com degrau vencido
   * dentro da carencia).
   */
  private async collectDueCharges(now: Date, report: LifecycleTickReport) {
    const dueInvoices = await this.varrerSemDono('faturas a cobrar', () =>
      this.prisma.billingInvoice.findMany({
        where: {
          provider: this.chargeProvider.provider,
          status: BillingInvoiceStatus.OPEN,
          amountCents: { gt: 0 },
          /*
           * A TRAVA ANTI-REEMISSAO. Fatura com cobranca VIVA nao entra no lote.
           *
           * Sem ela, uma fatura com Pix emitido e nao pago seria elegivel em TODA
           * passagem do relogio: um QR novo por hora, todos validos ao mesmo
           * tempo, e a chance real de o cliente pagar mais de um. Com cartao isso
           * nunca aconteceu porque a autorizacao e sincrona — o defeito so nasce
           * quando existe cobranca que espera.
           *
           * A condicao e "sem cobranca em voo OU a que existia ja venceu". O
           * `lte: now` e o que devolve a fatura ao lote quando o prazo passa: sem
           * ele, um boleto vencido travaria a fatura para sempre e o cliente
           * ficaria sem forma de pagar e sem cobranca nova.
           */
          OR: [
            { pendingChargeId: null },
            { pendingChargeExpiresAt: { lte: now } },
          ],
          subscription: {
            OR: [
              { status: SubscriptionStatus.ACTIVE, dunningAttempts: 0 },
              /*
               * OS DEGRAUS DE INADIMPLENCIA QUE AINDA COBRAM.
               *
               * Era so `PAST_DUE`, e isso fazia a cobranca PARAR exatamente
               * quando ela mais importa: promovida a `LIMITED` no D+15, a
               * assinatura nunca mais recebia uma tentativa, e a divida
               * congelava enquanto a regua seguia andando ate a suspensao. O
               * cliente seria suspenso sem que o sistema tentasse receber dele
               * depois do D+5.
               *
               * `graceEndsAt > now` continua sendo o limite: depois do D+30 a
               * cobranca automatica se esgotou, e o caminho passa a ser o cliente
               * pagar a fatura — que reativa por `REACTIVATABLE_STATUSES`.
               */
              {
                status: {
                  in: [
                    SubscriptionStatus.PAST_DUE,
                    SubscriptionStatus.LIMITED,
                    SubscriptionStatus.SUSPENSION_SCHEDULED,
                  ],
                },
                nextChargeAt: { lte: now },
                graceEndsAt: { gt: now },
              },
            ],
          },
        },
        select: {
          id: true,
          tenantId: true,
          subscriptionId: true,
          externalInvoiceId: true,
          amountCents: true,
          currency: true,
        },
        orderBy: { createdAt: 'asc' },
        take: TICK_BATCH,
      }),
    );
    for (const invoice of dueInvoices) {
      await this.tenantContext.runWithTenant(invoice.tenantId, () =>
        this.executeChargeForInvoice(invoice, now, report),
      );
    }
  }

  /**
   * O INSTANTE EM QUE A INADIMPLENCIA COMECOU — D0 da regua.
   *
   * Derivado de `graceEndsAt` menos a janela, e nunca do "agora", pelo mesmo
   * motivo que `nextDunningRetryAt` ja usava: dois ticks no mesmo instante
   * precisam calcular o mesmo degrau, e um tick atrasado nao pode reiniciar a
   * contagem em prejuizo do cliente.
   */
  private dunningStartedAt(graceEndsAt: Date): Date {
    return addDays(graceEndsAt, -DUNNING_GRACE_DAYS);
  }

  /**
   * D+15 — LIMITED. Bloqueia EXPANSAO administrativa; a operacao continua
   * integral. Ninguem esta com fome esperando por um cadastro de filial.
   */
  private async promoteToLimited(now: Date, report: LifecycleTickReport) {
    await this.advanceDunningStage({
      now,
      report,
      from: [SubscriptionStatus.PAST_DUE],
      to: SubscriptionStatus.LIMITED,
      dayOffset: DUNNING_LIMITED_DAY,
      action: 'commercial.subscription.limited_for_nonpayment',
      counter: 'limited',
    });
  }

  /**
   * D+25 — SUSPENSION_SCHEDULED. A operacao AINDA e integral; o que muda e que
   * o restaurante passa a ter uma data e hora por escrito. Sem gravar a data,
   * este estado seria um aviso que promete previsibilidade e entrega "quando o
   * job resolver rodar" — por isso o banco tem CHECK exigindo a coluna.
   */
  private async scheduleSuspension(now: Date, report: LifecycleTickReport) {
    await this.advanceDunningStage({
      now,
      report,
      // `PAST_DUE` entra junto porque o tick pode ter ficado parado e pulado o
      // degrau de D+15: a conta nao pode ficar presa esperando um degrau que
      // ja passou.
      from: [SubscriptionStatus.LIMITED, SubscriptionStatus.PAST_DUE],
      to: SubscriptionStatus.SUSPENSION_SCHEDULED,
      dayOffset: DUNNING_SUSPENSION_NOTICE_DAY,
      action: 'commercial.subscription.suspension_scheduled',
      counter: 'suspensionScheduled',
      // A data prometida e o proprio fim da carencia: D+30. O cliente recebe a
      // mesma data que a rede de seguranca usa, entao promessa e execucao nao
      // podem divergir.
      schedulesSuspension: true,
    });
  }

  /**
   * O motor comum dos degraus de D+15 e D+25.
   *
   * Um so, e nao dois quase iguais, porque tudo que e delicado aqui e igual nos
   * dois: o lock por tenant, a RE-LEITURA do estado dentro da transacao (o
   * segundo gravador de uma corrida vira no-op), a recusa por
   * `assertSubscriptionTransition` e a auditoria com antes e depois. Duplicar
   * isso e duplicar as chances de esquecer um deles em um dos lados.
   */
  private async advanceDunningStage(input: {
    now: Date;
    report: LifecycleTickReport;
    from: SubscriptionStatus[];
    to: SubscriptionStatus;
    dayOffset: number;
    action: string;
    counter: 'limited' | 'suspensionScheduled';
    schedulesSuspension?: boolean;
  }) {
    const { now, report } = input;
    /*
     * O CORTE NO BANCO E POR `graceEndsAt`, e o degrau exato e conferido em
     * memoria logo abaixo. Poderia ser tudo em SQL, mas a aritmetica de dias
     * ficaria escrita em dois lugares — e o dia em que os dois divergirem, a
     * consulta traz a conta e a checagem a devolve, para sempre, sem erro.
     */
    const limite = addDays(now, DUNNING_GRACE_DAYS - input.dayOffset);
    const due = await this.varrerSemDono('degrau da regua', () =>
      this.prisma.tenantSubscription.findMany({
        where: {
          status: { in: input.from },
          graceEndsAt: { not: null, lte: limite },
        },
        select: { id: true, tenantId: true },
        orderBy: { createdAt: 'asc' },
        take: TICK_BATCH,
      }),
    );
    for (const candidate of due) {
      await this.tenantContext.runWithTenant(candidate.tenantId, async () => {
        /*
         * A transacao devolve a data PROMETIDA quando o degrau que acabou de
         * ser aplicado e o de D+25 — e so entao ha aviso a mandar. O degrau de
         * D+15 (`LIMITED`) nao manda e-mail nenhum: ele nao muda nada que o
         * restaurante sinta na operacao, e um aviso por degrau treinaria o
         * cliente a ignorar justamente o que vem depois.
         */
        const suspensaoPrometida = await this.prisma.$transaction(
          async (tx) => {
            await lockCommercialTenant(tx, candidate.tenantId);
            const subscription = await tx.tenantSubscription.findFirst({
              where: { id: candidate.id, tenantId: candidate.tenantId },
            });
            if (
              !subscription ||
              !input.from.includes(subscription.status) ||
              !subscription.graceEndsAt
            ) {
              return null;
            }
            const degrau = addDays(
              this.dunningStartedAt(subscription.graceEndsAt),
              input.dayOffset,
            );
            if (degrau > now) return null;

            assertSubscriptionTransition(subscription.status, input.to);
            const updated = await tx.tenantSubscription.update({
              where: {
                tenantId_id: {
                  tenantId: subscription.tenantId,
                  id: subscription.id,
                },
              },
              data: {
                status: input.to,
                ...(input.schedulesSuspension
                  ? { suspensionScheduledFor: subscription.graceEndsAt }
                  : {}),
              },
            });
            await this.audit.createWithin(tx, {
              tenantId: subscription.tenantId,
              userId: LIFECYCLE_ACTOR,
              action: input.action,
              entity: 'TenantSubscription',
              entityId: subscription.id,
              before: auditJson(subscription),
              after: auditJson(updated),
            });
            report[input.counter] += 1;
            return input.schedulesSuspension
              ? {
                  subscriptionId: subscription.id,
                  scheduledFor: subscription.graceEndsAt,
                }
              : null;
          },
        );
        if (suspensaoPrometida) {
          await this.notifications.notifySuspensionScheduled({
            tenantId: candidate.tenantId,
            subscriptionId: suspensaoPrometida.subscriptionId,
            scheduledFor: suspensaoPrometida.scheduledFor,
          });
        }
      });
    }
  }

  private async suspendExpiredGrace(now: Date, report: LifecycleTickReport) {
    const due = await this.varrerSemDono('fim do prazo de graca', () =>
      this.prisma.tenantSubscription.findMany({
        where: {
          /*
           * OS TRES ESTADOS QUE PODEM CHEGAR A D+30.
           *
           * Nao so `SUSPENSION_SCHEDULED`: um tick parado pode ter pulado os
           * degraus de D+15 e D+25, e a conta nao pode ficar imune a suspensao
           * por causa de um job que nao rodou. `graceEndsAt` e a data em todos os
           * casos, entao a rede de seguranca vale igual para os tres.
           */
          status: {
            in: [
              SubscriptionStatus.SUSPENSION_SCHEDULED,
              SubscriptionStatus.LIMITED,
              SubscriptionStatus.PAST_DUE,
            ],
          },
          graceEndsAt: { lte: now },
        },
        select: { id: true, tenantId: true },
        orderBy: { createdAt: 'asc' },
        take: TICK_BATCH,
      }),
    );
    for (const candidate of due) {
      await this.tenantContext.runWithTenant(candidate.tenantId, () =>
        this.prisma.$transaction(async (tx) => {
          await lockCommercialTenant(tx, candidate.tenantId);
          const subscription = await tx.tenantSubscription.findFirst({
            where: { id: candidate.id, tenantId: candidate.tenantId },
          });
          if (
            !subscription ||
            !SUSPENDABLE_STATUSES.includes(subscription.status) ||
            !subscription.graceEndsAt ||
            subscription.graceEndsAt > now
          ) {
            return;
          }
          assertSubscriptionTransition(
            subscription.status,
            SubscriptionStatus.SUSPENDED,
          );
          const updated = await tx.tenantSubscription.update({
            where: {
              tenantId_id: {
                tenantId: subscription.tenantId,
                id: subscription.id,
              },
            },
            data: {
              status: SubscriptionStatus.SUSPENDED,
              nextChargeAt: null,
            },
          });
          await this.audit.createWithin(tx, {
            tenantId: subscription.tenantId,
            userId: LIFECYCLE_ACTOR,
            action: 'commercial.subscription.suspended_for_nonpayment',
            entity: 'TenantSubscription',
            entityId: subscription.id,
            before: auditJson(subscription),
            after: auditJson(updated),
          });
          report.suspended += 1;
        }),
      );
    }
  }

  // ── Cobranca ─────────────────────────────────────────────────────────────

  /**
   * Executa UMA tentativa de cobranca para a fatura. A tentativa e derivada
   * do contador persistido DA FATURA (chargeAttempts + 1) — nunca do estado
   * de dunning da assinatura, que reseta e reusaria chave queimada —, a
   * chave e deterministica e o registro do desfecho reentra por tenant
   * re-lendo o estado: corrida entre dois ticks resulta em uma unica
   * cobranca e um unico registro.
   */
  private async executeChargeForInvoice(
    invoice: DueInvoice,
    now: Date,
    report: LifecycleTickReport,
  ) {
    const [subscription, currentInvoice] = await Promise.all([
      this.prisma.tenantSubscription.findFirst({
        where: { id: invoice.subscriptionId, tenantId: invoice.tenantId },
        select: { status: true },
      }),
      this.prisma.billingInvoice.findFirst({
        where: { id: invoice.id, tenantId: invoice.tenantId },
        select: { status: true, chargeAttempts: true, metadata: true },
      }),
    ]);
    /*
     * COBRAR CONTINUA EM TODOS OS DEGRAUS DA REGUA.
     *
     * Comparar so com ACTIVE/PAST_DUE fazia a cobranca PARAR exatamente quando
     * ela mais importa: uma conta promovida a LIMITED no D+15 nunca mais teria
     * uma tentativa, e a divida congelaria enquanto a regua seguia andando
     * para a suspensao. O cliente seria suspenso sem que o sistema tentasse
     * receber dele depois do D+5.
     */
    if (!subscription || !COLLECTABLE_STATUSES.includes(subscription.status)) {
      return;
    }
    if (
      !currentInvoice ||
      currentInvoice.status !== BillingInvoiceStatus.OPEN
    ) {
      return;
    }
    const attempt = currentInvoice.chargeAttempts + 1;
    const idempotencyKey = chargeIdempotencyKey(
      invoice.externalInvoiceId,
      attempt,
    );
    // A tentativa anterior saiu com desfecho DESCONHECIDO nesta MESMA chave:
    // consultar antes de cobrar. Provider real expira a janela de idempotencia
    // (Stripe: 24h) e um POST com a chave vencida cobra DE NOVO — a consulta e
    // o unico jeito de descobrir que o dinheiro ja saiu.
    if (readPendingChargeKey(currentInvoice.metadata) === idempotencyKey) {
      const settled = await this.reconcilePendingCharge(
        invoice,
        attempt,
        idempotencyKey,
        now,
        report,
      );
      if (settled) return;
    }
    let outcome: BillingChargeOutcome;
    try {
      outcome = await this.chargeProvider.charge({
        tenantId: invoice.tenantId,
        subscriptionId: invoice.subscriptionId,
        externalInvoiceId: invoice.externalInvoiceId,
        amountCents: invoice.amountCents,
        currency: invoice.currency,
        attempt,
        idempotencyKey,
      });
    } catch (error) {
      const disposition = chargeErrorDisposition(error);
      if (disposition === 'BURN_ATTEMPT') {
        // Falha DEFINITIVA desta tentativa e SEM efeito no provider (a classe
        // prova): tratar como recusa, senao a fatura fica OPEN para sempre e a
        // conta usa o sistema de graca.
        await this.recordChargeFailure(
          invoice,
          attempt,
          chargeErrorLabel(error),
          now,
        );
        report.chargesFailed += 1;
        return;
      }
      if (
        disposition === 'RETRY_SAME_KEY' ||
        disposition === 'RECONCILE_BEFORE_BURN'
      ) {
        // Desfecho DESCONHECIDO ou AMBIGUO (nao e recusa): nao mexe no
        // dinheiro, mas deixa a chave em voo marcada — e a marca que autoriza
        // CONSULTAR antes de cobrar, aqui e no proximo tick se a consulta
        // tambem cair.
        await this.markPendingCharge(invoice, idempotencyKey);
      }
      await this.audit.create({
        tenantId: invoice.tenantId,
        userId: LIFECYCLE_ACTOR,
        action: 'commercial.subscription.charge_errored',
        entity: 'BillingInvoice',
        entityId: invoice.id,
        metadata: {
          idempotencyKey,
          disposition,
          error: chargeErrorLabel(error),
        },
      });
      if (disposition === 'RECONCILE_BEFORE_BURN') {
        // Falha que nunca vai aprovar, mas que NAO prova ausencia de efeito
        // (corpo ilegivel = o pedido foi processado). Consultar a chave antes
        // de queimar a tentativa: se o provider capturou, o desfecho e
        // liquidado aqui e a chave #a(n+1) nunca nasce; se a consulta tambem
        // falhar, a fatura fica em quarentena com a marca em voo.
        const settled = await this.reconcilePendingCharge(
          invoice,
          attempt,
          idempotencyKey,
          now,
          report,
        );
        if (settled) return;
        // UNKNOWN: o provider nunca viu a chave. AGORA esta provado que nao
        // houve efeito e a tentativa pode virar degrau de dunning.
        await this.recordChargeFailure(
          invoice,
          attempt,
          chargeErrorLabel(error),
          now,
        );
        report.chargesFailed += 1;
      }
      return;
    }
    if (outcome.status === 'SUCCEEDED') {
      await this.recordChargeSuccess(invoice, outcome.externalPaymentId, now);
      report.chargesSucceeded += 1;
      return;
    }
    /*
     * O TERCEIRO CAMINHO. Cobranca EMITIDA e esperando o pagador — Pix e boleto
     * chegam aqui, e cartao nunca chega.
     *
     * Nao queima tentativa e nao promove degrau de dunning, e as duas coisas sao
     * o ponto: ninguem falhou. O cliente recebeu um QR ou uma linha digitavel
     * valida e tem ate `expiresAt` para usa-la. Contar isso como recusa poria a
     * regua de 30 dias a correr contra alguem que esta com a cobranca na mao.
     */
    if (outcome.status === 'AWAITING_PAYMENT') {
      await this.recordChargeAwaitingPayment(invoice, outcome, now);
      report.chargesAwaiting += 1;
      return;
    }
    await this.recordChargeFailure(invoice, attempt, outcome.failureCode, now);
    report.chargesFailed += 1;
  }

  /**
   * Resolve uma tentativa que ficou em desfecho DESCONHECIDO consultando o
   * provider pela MESMA chave. Devolve `true` quando o tick nao deve cobrar:
   * ou porque o desfecho ja existe la (liquidado aqui), ou porque a consulta
   * tambem falhou e continua desconhecido — cobrar as cegas com a janela de
   * idempotencia possivelmente vencida e dinheiro em dobro no cartao do dono.
   */
  private async reconcilePendingCharge(
    invoice: DueInvoice,
    attempt: number,
    idempotencyKey: string,
    now: Date,
    report: LifecycleTickReport,
  ): Promise<boolean> {
    let lookup: BillingChargeLookup;
    try {
      lookup = await this.chargeProvider.getCharge({
        tenantId: invoice.tenantId,
        externalInvoiceId: invoice.externalInvoiceId,
        idempotencyKey,
      });
    } catch (error) {
      // Consulta sem resposta = QUARENTENA deliberada da fatura, nao dunning:
      // queimar a tentativa aqui criaria a chave #a(n+1) e cobraria de novo um
      // dinheiro que pode ja ter saido. A fatura fica parada com trilha de
      // audit por tick ate o provider responder ou o super-admin reconciliar
      // pela mao (BillingService.reconcile).
      await this.audit.create({
        tenantId: invoice.tenantId,
        userId: LIFECYCLE_ACTOR,
        action: 'commercial.subscription.charge_lookup_errored',
        entity: 'BillingInvoice',
        entityId: invoice.id,
        metadata: { idempotencyKey, error: chargeErrorLabel(error) },
      });
      return true;
    }
    // UNKNOWN e o unico "pode cobrar": o provider nunca viu esta chave.
    if (lookup.status === 'UNKNOWN') return false;
    await this.audit.create({
      tenantId: invoice.tenantId,
      userId: LIFECYCLE_ACTOR,
      action: 'commercial.subscription.charge_reconciled',
      entity: 'BillingInvoice',
      entityId: invoice.id,
      metadata: { idempotencyKey, status: lookup.status },
    });
    if (lookup.status === 'SUCCEEDED') {
      await this.recordChargeSuccess(invoice, lookup.externalPaymentId, now);
      report.chargesSucceeded += 1;
      return true;
    }
    /*
     * A consulta encontrou uma cobranca VIVA e ainda nao paga.
     *
     * Devolve `true` — "o tick nao deve cobrar" — que e o desfecho certo e o
     * mais importante desta funcao inteira. Devolver `false` aqui faria o tick
     * seguir para `charge()` e emitir um SEGUNDO Pix para a mesma fatura, com o
     * primeiro ainda valido: dois QR na mao do cliente, e a chance real de ele
     * pagar os dois.
     */
    if (lookup.status === 'AWAITING_PAYMENT') {
      await this.recordChargeAwaitingPayment(invoice, lookup, now);
      report.chargesAwaiting += 1;
      return true;
    }
    await this.recordChargeFailure(invoice, attempt, lookup.failureCode, now);
    report.chargesFailed += 1;
    return true;
  }

  /**
   * Grava a chave em voo no metadata da fatura. Sem lock de proposito: o valor
   * e deterministico (a chave da tentativa corrente), entao dois ticks
   * concorrentes escrevem o MESMO conteudo. Marca velha e inofensiva — a chave
   * carrega o numero da tentativa, e tentativa ja registrada nunca volta a ser
   * a corrente.
   */
  private async markPendingCharge(invoice: DueInvoice, idempotencyKey: string) {
    const current = await this.prisma.billingInvoice.findFirst({
      where: { id: invoice.id, tenantId: invoice.tenantId },
      select: { metadata: true },
    });
    if (!current) return;
    await this.prisma.billingInvoice.updateMany({
      where: { id: invoice.id, tenantId: invoice.tenantId },
      data: {
        metadata: {
          ...asJsonObject(current.metadata),
          [PENDING_CHARGE_KEY]: idempotencyKey,
        },
      },
    });
  }

  /**
   * A CONVERGENCIA DE UMA COBRANCA QUE ESPERAVA — o caminho que faltava.
   *
   * Uma cobranca `AWAITING_PAYMENT` e a unica deste sistema cujo desfecho chega
   * DEPOIS e por fora: o cliente paga o Pix as onze da noite e ninguem aqui
   * fica sabendo. Sem este metodo a fatura so voltava a se mexer quando o prazo
   * vencia e o relogio a devolvia ao lote — ou seja, o cliente pagava e
   * continuava marcado como devendo ate a cobranca EXPIRAR.
   *
   * UM SO CAMINHO PARA DOIS GATILHOS, de proposito. O webhook (rapido) e o
   * reconciliador (lento, nao depende de aviso nenhum) chamam exatamente esta
   * funcao. Dois caminhos separados divergiriam no primeiro conserto, e o
   * desenho inteiro depende de que um possa falhar sem o dinheiro sumir — foi
   * a ausencia dessa segunda rede que virou defeito no trilho do Pix.
   *
   * QUEM DECIDE "PAGO" E A CONSULTA, e nunca o aviso. O webhook so diz QUAL
   * cobranca olhar; o desfecho sai de `getCharge` pela mesma chave idempotente
   * que emitiu. Um aviso forjado que passasse pela assinatura no maximo
   * provocaria uma consulta inocua.
   */
  async convergePendingCharge(
    externalChargeId: string,
  ): Promise<'SETTLED' | 'STILL_AWAITING' | 'RELEASED' | 'NOT_FOUND'> {
    const referencia = externalChargeId.trim();
    if (!referencia) return 'NOT_FOUND';

    /*
     * ESCOPO DE SISTEMA, E SO EM VOLTA DESTA CONSULTA.
     *
     * O QUE ACONTECEU. Esta funcao roda pelos dois gatilhos que NAO tem tenant
     * no contexto: o webhook do provedor (chega antes de existir tenant — o
     * aviso traz um id de cobranca, e de quem ela e e justamente a pergunta) e
     * a varredura horaria (um `setTimeout`, que ninguem autenticou). Sob
     * `TENANT_GUARD_MODE=enforce`, que e um dos dois unicos modos que producao
     * aceita, uma leitura de `BillingInvoice` sem escopo e recusada: o webhook
     * devolvia 5xx e o Mercado Pago reentregava o mesmo aviso por horas, e a
     * varredura morria na primeira fatura e virava uma linha de log.
     *
     * POR QUE ISTO E LEGITIMO. "De qual tenant e esta cobranca do provedor?" e,
     * por construcao, uma pergunta ANTERIOR a existencia de tenant: o aviso so
     * traz o id da cobranca, e o dono e a resposta, nao o ponto de partida. E o
     * mesmo formato de `PaymentChargesService.lookupWebhookCharge` no trilho do
     * Pix do salao — mas com nome PROPRIO, e nao emprestado: quem le
     * `saas-billing-webhook-lookup` as 3 da manha sabe que a leitura sem tenant
     * foi da MENSALIDADE, e nao do dinheiro de um restaurante. O escopo e
     * auditado (`system_scope_entered` com nome, dono e motivo), entao uma
     * leitura sem tenant nunca acontece em silencio.
     *
     * POR QUE SO A CONSULTA. Assim que `fatura.tenantId` existe, a pergunta tem
     * dono e todo o resto volta para o escopo DAQUELE tenant (logo abaixo).
     * Rodar sob escopo de sistema o que poderia rodar sob escopo de tenant e
     * jogar fora a rede de protecao de graca: uma releitura errada mais tarde
     * neste metodo passaria despercebida.
     */
    const fatura = await this.tenantContext.runWithSystemScope(
      {
        name: 'saas-billing-webhook-lookup',
        owner: 'SubscriptionLifecycleService.convergePendingCharge',
        reason:
          'Descobrir de qual assinante e a cobranca de mensalidade avisada pelo provedor',
      },
      () =>
        this.prisma.billingInvoice.findFirst({
          where: {
            provider: this.chargeProvider.provider,
            pendingChargeId: referencia,
            status: BillingInvoiceStatus.OPEN,
          },
          select: {
            id: true,
            tenantId: true,
            subscriptionId: true,
            externalInvoiceId: true,
            amountCents: true,
            currency: true,
            metadata: true,
          },
        }),
    );
    /*
     * Nao achar NAO e erro. O provedor avisa sobre pagamentos que nao sao
     * nossos (a conta do MaWall recebe outras coisas), reenvia avisos de
     * cobrancas ja liquidadas, e manda o mesmo evento mais de uma vez. Tratar
     * ausencia como falha faria o webhook devolver 5xx para avisos
     * perfeitamente corretos, e o provedor reentregaria por horas.
     */
    if (!fatura) return 'NOT_FOUND';

    const chaveIdempotente = readPendingChargeKey(fatura.metadata);
    if (!chaveIdempotente) return 'NOT_FOUND';

    const alvo: DueInvoice = {
      id: fatura.id,
      tenantId: fatura.tenantId,
      subscriptionId: fatura.subscriptionId,
      externalInvoiceId: fatura.externalInvoiceId,
      amountCents: fatura.amountCents,
      currency: fatura.currency,
    };

    /*
     * A PARTIR DAQUI A PERGUNTA TEM DONO, e o escopo passa a ser dele.
     *
     * Tudo o que vem depois — a consulta ao provedor, a liquidacao, a liberacao
     * da trava — mexe em linhas de UM tenant conhecido. Sob escopo de tenant o
     * guarda volta a conferir cada uma delas contra `alvo.tenantId`; sob escopo
     * de sistema ele deixaria passar qualquer coisa. E a diferenca entre uma
     * excecao estreita e um bypass que dura o metodo inteiro.
     */
    return this.tenantContext.runWithTenant(alvo.tenantId, async () => {
      const desfecho = await this.chargeProvider.getCharge({
        tenantId: alvo.tenantId,
        externalInvoiceId: alvo.externalInvoiceId,
        idempotencyKey: chaveIdempotente,
      });

      if (desfecho.status === 'SUCCEEDED') {
        await this.recordChargeSuccess(
          alvo,
          desfecho.externalPaymentId,
          this.clock.now(),
        );
        return 'SETTLED' as const;
      }

      if (desfecho.status === 'FAILED') {
        /*
         * RECUSA LIBERA A FATURA, e nao avanca a inadimplencia.
         *
         * A tentativa ja foi contada quando a cobranca nasceu; conta-la de novo
         * aqui puniria o cliente duas vezes pelo mesmo boleto. O que este ramo
         * faz e tirar a trava anti-reemissao, para que a proxima passagem do
         * relogio possa emitir uma cobranca nova — que e a acao util.
         */
        await this.releasePendingCharge(alvo, desfecho.failureCode);
        return 'RELEASED' as const;
      }

      /*
       * `AWAITING_PAYMENT` e `UNKNOWN` nao mexem em nada, e a diferenca entre
       * os dois nao importa aqui: os dois significam "ainda nao ha desfecho", e
       * o caminho de saida e o mesmo — esperar o prazo e deixar o relogio
       * devolver a fatura ao lote.
       */
      return 'STILL_AWAITING' as const;
    });
  }

  /**
   * Tira a trava anti-reemissao de uma fatura cuja cobranca morreu no provedor.
   *
   * Deixa `pendingChargeArtifact` limpo junto: um copia-e-cola que nao cobra
   * mais e pior que nenhum — o cliente pagaria um QR morto.
   */
  private async releasePendingCharge(invoice: DueInvoice, motivo: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, invoice.tenantId);
      const atual = await tx.billingInvoice.findFirst({
        where: { id: invoice.id, tenantId: invoice.tenantId },
        select: { status: true },
      });
      if (!atual || atual.status !== BillingInvoiceStatus.OPEN) return;
      await tx.billingInvoice.updateMany({
        where: { id: invoice.id, tenantId: invoice.tenantId },
        data: {
          pendingChargeId: null,
          pendingChargeExpiresAt: null,
          pendingChargeArtifact: Prisma.DbNull,
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: invoice.tenantId,
        userId: LIFECYCLE_ACTOR,
        action: 'commercial.subscription.charge_released',
        entity: 'BillingInvoice',
        entityId: invoice.id,
        metadata: { failureCode: motivo },
      });
    });
  }

  /**
   * Grava a cobranca EMITIDA e esperando o pagador.
   *
   * Nao cria `BillingPayment`: nao houve pagamento. Nao mexe em
   * `chargeAttempts`: ninguem falhou. Nao toca no status da assinatura: o
   * cliente esta com uma cobranca valida na mao e nao deve nada ainda.
   *
   * O que ela faz e uma coisa so — deixar escrito na fatura que HA uma cobranca
   * viva, com prazo. E dessa marca que a trava anti-reemissao do proximo tick
   * depende: sem ela, cada passagem do relogio emitiria um Pix novo com o
   * anterior ainda valido, e o cliente poderia pagar os dois.
   */
  private async recordChargeAwaitingPayment(
    invoice: DueInvoice,
    outcome: Extract<BillingChargeOutcome, { status: 'AWAITING_PAYMENT' }>,
    now: Date,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, invoice.tenantId);
      const currentInvoice = await tx.billingInvoice.findFirst({
        where: { id: invoice.id, tenantId: invoice.tenantId },
        select: { status: true },
      });
      /*
       * Fatura ja liquidada ou anulada enquanto a cobranca estava no ar: NAO
       * grava a marca. Gravar reabriria a porta para o proximo tick achar que
       * ha algo em voo sobre uma fatura que nao precisa mais de nada — e, pior,
       * mostraria ao cliente um QR de uma conta que ja foi paga.
       */
      if (
        !currentInvoice ||
        currentInvoice.status !== BillingInvoiceStatus.OPEN
      ) {
        return;
      }
      await tx.billingInvoice.updateMany({
        where: { id: invoice.id, tenantId: invoice.tenantId },
        data: {
          pendingChargeId: outcome.externalChargeId,
          pendingChargeExpiresAt: outcome.expiresAt,
          pendingChargeArtifact: outcome.artifact,
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: invoice.tenantId,
        userId: LIFECYCLE_ACTOR,
        action: 'commercial.subscription.charge_awaiting_payment',
        entity: 'BillingInvoice',
        entityId: invoice.id,
        /*
         * O artefato NAO entra na auditoria. Copia-e-cola e linha digitavel nao
         * sao segredo, mas sao dado de PAGAMENTO de um cliente identificado, e
         * a trilha de auditoria e lida por gente que nao precisa dele. O id e o
         * prazo bastam para reconstruir o que aconteceu.
         */
        metadata: {
          externalChargeId: outcome.externalChargeId,
          expiresAt: outcome.expiresAt.toISOString(),
          artifactKind: outcome.artifact.kind,
          at: now.toISOString(),
        },
      });
    });
  }

  private async recordChargeSuccess(
    invoice: DueInvoice,
    externalPaymentId: string,
    now: Date,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, invoice.tenantId);
      const currentInvoice = await tx.billingInvoice.findFirst({
        where: { id: invoice.id, tenantId: invoice.tenantId },
      });
      // VOID no meio do caminho (cancelamento correu junto): nao registra
      // pagamento sobre fatura anulada — fica auditado para conciliacao.
      if (
        !currentInvoice ||
        currentInvoice.status === BillingInvoiceStatus.VOID
      ) {
        await this.audit.createWithin(tx, {
          tenantId: invoice.tenantId,
          userId: LIFECYCLE_ACTOR,
          action: 'commercial.subscription.charge_on_voided_invoice',
          entity: 'BillingInvoice',
          entityId: invoice.id,
          metadata: { externalPaymentId },
        });
        return;
      }
      const existingPayment = await tx.billingPayment.findFirst({
        where: {
          tenantId: invoice.tenantId,
          provider: this.chargeProvider.provider,
          externalPaymentId,
        },
      });
      if (!existingPayment) {
        await tx.billingPayment.create({
          data: {
            tenantId: invoice.tenantId,
            invoiceId: invoice.id,
            provider: this.chargeProvider.provider,
            externalPaymentId,
            status: BillingPaymentStatus.SUCCEEDED,
            amountCents: currentInvoice.amountCents,
            occurredAt: now,
          },
        });
      }
      if (currentInvoice.status !== BillingInvoiceStatus.PAID) {
        await tx.billingInvoice.update({
          where: {
            tenantId_id: { tenantId: invoice.tenantId, id: currentInvoice.id },
          },
          data: { status: BillingInvoiceStatus.PAID, paidAt: now },
        });
      }
      const subscription = await tx.tenantSubscription.findFirst({
        where: { id: invoice.subscriptionId, tenantId: invoice.tenantId },
      });
      /*
       * PAGAR REATIVA DE QUALQUER DEGRAU — inclusive de SUSPENDED.
       *
       * A lista antiga (ACTIVE/PAST_DUE) tinha duas consequencias, e a segunda e
       * pior: um pagamento que chegasse em LIMITED marcava a fatura como paga e
       * NAO tocava a assinatura, deixando a conta limitada para sempre, quitada.
       * E uma conta ja SUSPENSA que pagasse por este caminho tambem nao reabria
       * — o defeito que `settleSubscriptionAfterPayment` foi criado para
       * corrigir no caminho do webhook, e que aqui continuava aberto.
       */
      if (
        subscription &&
        REACTIVATABLE_STATUSES.includes(subscription.status)
      ) {
        assertSubscriptionTransition(
          subscription.status,
          SubscriptionStatus.ACTIVE,
        );
        await tx.tenantSubscription.update({
          where: {
            tenantId_id: { tenantId: invoice.tenantId, id: subscription.id },
          },
          data: {
            status: SubscriptionStatus.ACTIVE,
            graceEndsAt: null,
            dunningAttempts: 0,
            nextChargeAt: null,
          },
        });
      }
      await this.audit.createWithin(tx, {
        tenantId: invoice.tenantId,
        userId: LIFECYCLE_ACTOR,
        action: 'commercial.subscription.charge_succeeded',
        entity: 'BillingInvoice',
        entityId: invoice.id,
        metadata: {
          externalPaymentId,
          amountCents: currentInvoice.amountCents,
        },
      });
    });
  }

  private async recordChargeFailure(
    invoice: DueInvoice,
    attempt: number,
    failureCode: string,
    now: Date,
  ) {
    /*
     * O `true` significa "esta tentativa virou degrau de dunning AGORA" — e e
     * exatamente essa a condicao do aviso. O segundo gravador de uma corrida
     * devolve `false` e nao manda nada, entao dois ticks concorrentes produzem
     * um degrau e UM e-mail, pela mesma releitura que ja protegia o dinheiro.
     */
    const avisarRecusa = await this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, invoice.tenantId);
      const currentInvoice = await tx.billingInvoice.findFirst({
        where: { id: invoice.id, tenantId: invoice.tenantId },
        select: { id: true, chargeAttempts: true },
      });
      // Idempotencia da tentativa: o segundo gravador da mesma tentativa
      // (dois ticks concorrentes) encontra chargeAttempts >= attempt na
      // FATURA e vira no-op. O contador so cresce — mesmo que o dunning da
      // assinatura seja resetado (reativacao manual, sucesso de outra
      // fatura), a proxima chave de cobranca nasce virgem no provider.
      if (!currentInvoice || currentInvoice.chargeAttempts >= attempt) {
        return false;
      }
      await tx.billingInvoice.update({
        where: {
          tenantId_id: { tenantId: invoice.tenantId, id: currentInvoice.id },
        },
        data: { chargeAttempts: attempt },
      });
      const subscription = await tx.tenantSubscription.findFirst({
        where: { id: invoice.subscriptionId, tenantId: invoice.tenantId },
      });
      /*
       * A RECUSA CONTINUA CONTANDO NOS DEGRAUS NOVOS.
       *
       * Sem isto, uma tentativa que falhasse em LIMITED nao incrementaria o
       * degrau nem reagendaria a proxima — a inadimplencia ficaria congelada
       * num estado que nao avanca e nao cobra.
       */
      if (
        !subscription ||
        !COLLECTABLE_STATUSES.includes(subscription.status)
      ) {
        return false;
      }
      // O degrau de dunning e estado da ASSINATURA e progride por si
      // (dunningAttempts + 1) — desacoplado da numeracao de tentativas da
      // fatura, que nunca volta atras.
      const dunningStep = subscription.dunningAttempts + 1;
      const graceEndsAt =
        subscription.graceEndsAt ?? addDays(now, DUNNING_GRACE_DAYS);
      const graceStartsAt = addDays(graceEndsAt, -DUNNING_GRACE_DAYS);
      assertSubscriptionTransition(
        subscription.status,
        SubscriptionStatus.PAST_DUE,
      );
      const updated = await tx.tenantSubscription.update({
        where: {
          tenantId_id: { tenantId: invoice.tenantId, id: subscription.id },
        },
        data: {
          status: SubscriptionStatus.PAST_DUE,
          graceEndsAt,
          dunningAttempts: dunningStep,
          nextChargeAt: nextDunningRetryAt(graceStartsAt, dunningStep),
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: invoice.tenantId,
        userId: LIFECYCLE_ACTOR,
        action: 'commercial.subscription.dunning_step',
        entity: 'TenantSubscription',
        entityId: subscription.id,
        before: auditJson({
          status: subscription.status,
          dunningAttempts: subscription.dunningAttempts,
        }),
        after: auditJson({
          status: updated.status,
          dunningAttempts: updated.dunningAttempts,
          nextChargeAt: updated.nextChargeAt,
          graceEndsAt: updated.graceEndsAt,
        }),
        metadata: {
          failureCode,
          invoiceId: invoice.id,
          attempt,
          dunningStep,
        },
      });
      return true;
    });
    if (avisarRecusa) {
      await this.notifications.notifyChargeFailed({
        tenantId: invoice.tenantId,
        invoiceId: invoice.id,
        attempt,
      });
    }
  }

  private findCurrentSubscription(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ) {
    return tx.tenantSubscription.findFirst({
      where: {
        tenantId,
        status: {
          in: [
            SubscriptionStatus.TRIAL,
            SubscriptionStatus.ACTIVE,
            SubscriptionStatus.PAST_DUE,
            SubscriptionStatus.SUSPENDED,
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }
}

function emptyReport(now: Date): LifecycleTickReport {
  return {
    enabled: true,
    now,
    cancelled: 0,
    limited: 0,
    suspensionScheduled: 0,
    cyclesOpened: 0,
    chargesAwaiting: 0,
    chargesSucceeded: 0,
    chargesFailed: 0,
    suspended: 0,
  };
}

function addDays(value: Date, days: number) {
  return new Date(value.getTime() + days * 24 * 60 * 60_000);
}

function auditJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value === null || value === undefined
    ? undefined
    : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);
}

function asJsonObject(metadata: Prisma.JsonValue | null): Prisma.JsonObject {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return {};
  }
  return metadata;
}

/** Chave de cobranca em voo gravada na fatura, se houver. */
function readPendingChargeKey(
  metadata: Prisma.JsonValue | null,
): string | null {
  const pending = asJsonObject(metadata)[PENDING_CHARGE_KEY];
  return typeof pending === 'string' ? pending : null;
}
