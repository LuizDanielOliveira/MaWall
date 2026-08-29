import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AdapterRegistryService } from './adapter-registry.service';
import { MERCHANT_SPONSOR_NAMES } from './channel-order-materializer';
import type { AdapterContext } from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';

/**
 * Conciliacao do financeiro de canal com os eventos REAIS do parceiro.
 *
 * A materializacao congela uma ESTIMATIVA (financeSource='ESTIMATE') porque o
 * pedido nao traz a comissao. O modulo Financial v3 do iFood traz — em
 * PRODUCAO, com homologacao propria; no sandbox responde 404, o que e
 * DOCUMENTADO como esperado. Este job tenta a verdade: quando consegue,
 * sobrescreve os numeros do vinculo com os valores reais e marca
 * financeSource='PARTNER'. Quando nao consegue (sandbox, credencial sem o
 * modulo), a execucao e PULADA com motivo — degradar com honestidade, nunca
 * fingir numero.
 *
 * Regras que nao se negociam:
 * - PARTNER nunca volta a ESTIMATE (nem aqui, nem na sincronizacao);
 * - campo sem evento correspondente mantem a estimativa — sobrescrever com
 *   null apagaria um numero que ainda e a melhor informacao disponivel;
 * - idempotente: valores identicos nao geram escrita.
 *
 * JANELAS E CURSOR (22/08/2026). Ate aqui o job lia UMA janela de 30 dias a
 * cada rodada, com teto de 20 paginas x 100 eventos: uma loja com mais de
 * 2000 eventos no mes truncava e era PULADA para sempre — nenhum pedido dela
 * chegava a PARTNER. Agora a leitura anda em janelas de 7 dias, com o fim da
 * ultima janela FECHADA persistido no cursor `financial-events` da conexao
 * (IntegrationSyncCursor, o mesmo modelo do polling de pedidos). Cada rodada
 * avanca no maximo 4 janelas; uma janela so fecha quando o parceiro ja teve a
 * margem para publicar as taxas do ultimo dia dela, e ate la e relida a cada
 * rodada (o comportamento antigo, agora limitado a uma ou duas janelas).
 */

/**
 * Contrato do item (7) do plano logistica+financeiro v2, pinado entre os
 * agentes: `fetchFinancialEvents` vive em adapters/ifood.adapter.ts (outro
 * agente e o dono do arquivo). Duck-typing tipado local ate o tipo
 * IntegrationAdapter ganhar a assinatura — se o metodo ainda nao existir, o
 * job pula a conexao com motivo em vez de quebrar.
 */
type IfoodFinancialCapable = {
  fetchFinancialEvents?: (
    context: AdapterContext,
    query: { beginDate: string; endDate: string; page?: number; size?: number },
  ) => Promise<IfoodFinancialEventsPage>;
};

/** Pagina crua do GET /financial/v3.0/.../financial-events (shape oficial). */
export type IfoodFinancialEventsPage = {
  page?: number;
  size?: number;
  hasNextPage?: boolean;
  financialEvents?: IfoodFinancialEvent[];
};

export type IfoodFinancialEvent = {
  /** ORDER_COMMISSION | PAYMENT_TRANSACTION_FEE | DELIVERY_FEE_IFOOD | ORDER_PAYMENT | ... */
  name?: string;
  /** String COM SINAL, ex. "-11.52". */
  amount?: { value?: unknown };
  /** `baseValue` do ORDER_COMMISSION e a SACOLA que o parceiro comissionou. */
  billing?: { baseValue?: unknown; feePercentage?: unknown };
  reference?: { type?: string; id?: string };
  hasTransferImpact?: boolean;
  settlement?: { expectedDate?: string };
};

/** O que os eventos de UM pedido dizem, ja no nosso modelo (custos positivos). */
export type OrderFinancialSummary = {
  commissionCents: number | null;
  paymentFeeCents: number | null;
  deliveryFeeCents: number | null;
  /**
   * Base comissionada pelo parceiro (`billing.baseValue` do ORDER_COMMISSION)
   * — a SACOLA. E a base do liquido conciliado; sem ela, quem concilia cai
   * para o total pago do vinculo.
   */
  baseCents: number | null;
  /** IFOOD_SUBSIDY: o reembolso do cupom do parceiro (positivo). Informativo. */
  subsidyCents: number | null;
  /** SERVICE_FEE: taxa de servico do parceiro, PASSAGEM — nunca entra no liquido da casa. */
  serviceFeeCents: number | null;
  /** REFUND_x / estornos / chargebacks, COM SINAL (negativo devolve dinheiro). */
  refundCents: number | null;
  /**
   * Soma de amount.value com hasTransferImpact=true — o que o parceiro vai
   * TRANSFERIR. NAO e o `netCents` do vinculo: aquele significa "o que sobra
   * para a casa" (sacola - taxas), e num pedido pago na entrega a sacola nunca
   * passa pelo repasse. Quem concilia recalcula o liquido da casa a partir
   * das TAXAS reais (ver `reconciledNetCents`); este campo fica como
   * informacao do repasse.
   */
  netCents: number | null;
  /**
   * Nomes de evento que este resumo NAO sabe classificar. Um evento novo do
   * parceiro (uma taxa nova) entraria em silencio no repasse e em nada mais;
   * listado aqui, aparece no log da rodada e no teste que pina os nomes.
   */
  unknownEventNames: string[];
};

/** Nomes de evento que o resumo classifica. Qualquer outro vai para `unknownEventNames`. */
export const KNOWN_FINANCIAL_EVENT_NAMES: ReadonlySet<string> = new Set([
  'ORDER_COMMISSION',
  'PAYMENT_TRANSACTION_FEE',
  'DELIVERY_FEE_IFOOD',
  'ORDER_PAYMENT',
  'IFOOD_SUBSIDY',
  'SERVICE_FEE',
]);

/** Estorno/chargeback: o nome varia por produto, o prefixo e a familia nao. */
function isRefundEventName(name: string): boolean {
  return (
    name.startsWith('REFUND_') ||
    name.includes('_REFUND') ||
    name.includes('CHARGEBACK') ||
    name.includes('ESTORNO')
  );
}

/**
 * "-11.52" -> -1152. String com sinal e o formato OFICIAL do parceiro; numero
 * entra por tolerancia. Qualquer coisa nao numerica vira null — interpretar
 * lixo como dinheiro e pior que pular o evento.
 */
export function parseSignedAmountCents(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value * 100) : null;
  }
  if (typeof value !== 'string' || !/^[+-]?\d+(\.\d+)?$/.test(value.trim())) {
    return null;
  }
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : null;
}

/**
 * Agrupa os eventos por pedido (reference.type='ORDER') e resume no nosso
 * modelo: custo POSITIVO (o parceiro publica a cobranca negativa) e liquido =
 * soma do que impacta repasse. Campo sem evento fica null — null aqui
 * significa "o parceiro nao falou disso", e quem consome preserva a
 * estimativa em vez de apagar.
 *
 * `hasTransferImpact=false` vale para TODAS as parcelas, nao so para o
 * liquido: um evento que o parceiro marca como "sem impacto no repasse" e um
 * lancamento informativo/estornado, e soma-lo na comissao gravaria como
 * PARTNER uma cobranca que nunca vai sair do repasse. `true` e ausente
 * contam; so o `false` explicito e excluido.
 */
export function summarizeFinancialEvents(
  events: readonly IfoodFinancialEvent[],
): Map<string, OrderFinancialSummary> {
  type Accumulator = {
    commission: number | null;
    paymentFee: number | null;
    deliveryFee: number | null;
    base: number | null;
    subsidy: number | null;
    serviceFee: number | null;
    refund: number | null;
    net: number | null;
    unknown: Set<string>;
  };
  const byOrder = new Map<string, Accumulator>();
  for (const event of events) {
    if (event.reference?.type !== 'ORDER') continue;
    const orderId =
      typeof event.reference.id === 'string' ? event.reference.id.trim() : '';
    if (!orderId) continue;
    const cents = parseSignedAmountCents(event.amount?.value);
    if (cents === null) continue;
    const bucket = byOrder.get(orderId) ?? {
      commission: null,
      paymentFee: null,
      deliveryFee: null,
      base: null,
      subsidy: null,
      serviceFee: null,
      refund: null,
      net: null,
      unknown: new Set<string>(),
    };
    byOrder.set(orderId, bucket);
    const name = typeof event.name === 'string' ? event.name : '';
    if (!KNOWN_FINANCIAL_EVENT_NAMES.has(name) && !isRefundEventName(name)) {
      bucket.unknown.add(name || '(sem nome)');
    }
    if (event.hasTransferImpact === true) {
      bucket.net = (bucket.net ?? 0) + cents;
    }
    // Daqui para baixo so o que de fato impacta o repasse (ou nao diz).
    if (event.hasTransferImpact === false) continue;
    if (name === 'ORDER_COMMISSION') {
      bucket.commission = (bucket.commission ?? 0) - cents;
      const base = parseSignedAmountCents(event.billing?.baseValue);
      if (base !== null && bucket.base === null) bucket.base = base;
    } else if (name === 'PAYMENT_TRANSACTION_FEE') {
      bucket.paymentFee = (bucket.paymentFee ?? 0) - cents;
    } else if (name === 'DELIVERY_FEE_IFOOD') {
      bucket.deliveryFee = (bucket.deliveryFee ?? 0) - cents;
    } else if (name === 'IFOOD_SUBSIDY') {
      bucket.subsidy = (bucket.subsidy ?? 0) + cents;
    } else if (name === 'SERVICE_FEE') {
      bucket.serviceFee = (bucket.serviceFee ?? 0) - cents;
    } else if (isRefundEventName(name)) {
      bucket.refund = (bucket.refund ?? 0) + cents;
    }
  }
  return new Map(
    [...byOrder.entries()].map(([orderId, bucket]) => [
      orderId,
      {
        commissionCents: bucket.commission,
        paymentFeeCents: bucket.paymentFee,
        deliveryFeeCents: bucket.deliveryFee,
        baseCents: bucket.base,
        subsidyCents: bucket.subsidy,
        serviceFeeCents: bucket.serviceFee,
        refundCents: bucket.refund,
        netCents: bucket.net,
        unknownEventNames: [...bucket.unknown].sort(),
      },
    ]),
  );
}

type ReconcilableConnection = {
  id: string;
  tenantId: string;
  branchId: string;
  provider: string;
  adapterVersion: number;
  mode: 'SHADOW_READ_ONLY' | 'READ_ONLY';
  secretRef: string | null;
  config: Prisma.JsonValue | null;
};

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

/** Stream do cursor persistido desta conciliacao (IntegrationSyncCursor). */
export const RECONCILE_CURSOR_STREAM = 'financial-events';

/**
 * Tamanho da janela que o cursor anda. 7 dias x 20 paginas x 100 eventos =
 * 2000 eventos por semana, contra 2000 por mes da janela unica de antes.
 */
export const RECONCILE_WINDOW_DAYS = 7;

/** Janelas por rodada: 4 x 7 = 28 dias — o atraso maximo que uma rodada recupera. */
export const RECONCILE_MAX_WINDOWS_PER_RUN = 4;

/**
 * Sem cursor (primeira rodada, ou replay), a leitura comeca aqui atras:
 * exatamente as 4 janelas de uma rodada, para a primeira execucao cobrir
 * tudo o que a janela unica antiga cobria.
 */
export const RECONCILE_INITIAL_LOOKBACK_DAYS =
  RECONCILE_WINDOW_DAYS * RECONCILE_MAX_WINDOWS_PER_RUN;

/**
 * Margem de seguranca da cobertura, nos dois lados da janela.
 *
 * INICIO: o vinculo nasce quando NOS vimos o pedido, que pode ser alguns dias
 * depois do evento financeiro mais antigo (sincronizacao atrasada). A
 * consulta ao parceiro comeca `margem` dias ANTES da janela do cursor, e os
 * eventos so gravam em vinculo criado DENTRO da janela — assim a soma de um
 * pedido inclui o que o parceiro publicou antes de o vinculo existir.
 *
 * FIM: o parceiro publica a comissao na conclusao do pedido, que pode cair no
 * dia seguinte. Uma janela so FECHA (cursor avanca) quando o fim dela esta a
 * mais de `margem` dias de hoje; ate la e relida a cada rodada.
 */
export const RECONCILE_COVERAGE_MARGIN_DAYS = 3;

const DAY_MS = 24 * 60 * 60 * 1_000;

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dayStart(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

function addDays(iso: string, days: number): string {
  return isoDay(new Date(dayStart(iso).getTime() + days * DAY_MS));
}

/** Um trecho do cursor (o que grava) e a consulta ao parceiro (mais larga). */
export type ReconcileWindow = {
  /** Vinculos criados de `begin` 00:00 ate `end` 23:59:59 (UTC) gravam. */
  begin: string;
  end: string;
  /** O que se pede ao parceiro: `begin - margem` ate `end`. */
  fetchBegin: string;
  fetchEnd: string;
  /** `end` ja esta a mais de `margem` dias de hoje: o cursor pode avancar. */
  closed: boolean;
};

/**
 * As janelas desta rodada, a partir do cursor (fim da ultima janela fechada)
 * ou do lookback inicial. Pura para o teste fixar o relogio.
 */
export function planReconcileWindows(
  cursor: string | null,
  today: string,
): ReconcileWindow[] {
  const start = cursor
    ? addDays(cursor, 1)
    : addDays(today, -(RECONCILE_INITIAL_LOOKBACK_DAYS - 1));
  const closeBefore = addDays(today, -RECONCILE_COVERAGE_MARGIN_DAYS);
  const windows: ReconcileWindow[] = [];
  let begin = start;
  while (begin <= today && windows.length < RECONCILE_MAX_WINDOWS_PER_RUN) {
    const naturalEnd = addDays(begin, RECONCILE_WINDOW_DAYS - 1);
    const end = naturalEnd < today ? naturalEnd : today;
    windows.push({
      begin,
      end,
      fetchBegin: addDays(begin, -RECONCILE_COVERAGE_MARGIN_DAYS),
      fetchEnd: end,
      closed: end < closeBefore,
    });
    begin = addDays(end, 1);
  }
  return windows;
}

/** Cupons patrocinados pela LOJA gravados no vinculo (`benefits` Json). */
export function merchantBenefitsFromLink(benefits: unknown): number | null {
  if (!Array.isArray(benefits)) return null;
  let total = 0;
  for (const raw of benefits) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as { valueCents?: unknown; sponsor?: unknown };
    const sponsor =
      typeof entry.sponsor === 'string'
        ? entry.sponsor.trim().toUpperCase()
        : '';
    if (!MERCHANT_SPONSOR_NAMES.has(sponsor)) continue;
    const value = Number(entry.valueCents);
    if (Number.isSafeInteger(value) && value >= 0) total += value;
  }
  return total;
}

/**
 * Liquido DA CASA com os numeros reais do parceiro: mesma formula da
 * estimativa (`computeChannelFinance`, v3) — SACOLA - cupons da loja -
 * comissao - taxa de pagamento - (taxa de entrega, so quando o parceiro
 * entrega) + estornos. NUNCA a soma do repasse: num pedido pago na entrega a
 * sacola nao passa pelo repasse, e a soma colapsaria para "-comissao" — um
 * canal saudavel apareceria negativo no relatorio.
 *
 * A base e `baseCents` (o `billing.baseValue` do ORDER_COMMISSION, a sacola
 * que o parceiro comissionou); sem ela, `grossCents` do vinculo (total pago),
 * que e o que existe. Taxa de servico e subsidio do parceiro sao PASSAGEM e
 * nao entram — no exemplo da sonda (sacola 59,80, cupom 10 do iFood, taxa de
 * servico 0,99, comissao 7,18, taxa de pagamento 1,91) o liquido e 50,71,
 * igual ao saleBalance publicado.
 *
 * Null propaga: sem base, comissao ou taxa de pagamento conhecidos nao ha
 * liquido — numero pela metade e chute, e null nunca vira zero.
 *
 * A taxa de entrega segue a MESMA regra: quando o parceiro entrega
 * (`deliveredBy === 'IFOOD'`) ela SAI do liquido, entao taxa desconhecida
 * (null) derruba o liquido para null tambem. Tratar `null` como `0` aqui
 * gravaria "entrega gratis" com o carimbo `financeSource: 'PARTNER'` —
 * numero conciliado real, inflado pela taxa inteira. Zero continua sendo
 * zero: entrega gratis e valor legitimo e produz liquido normal.
 */
export function reconciledNetCents(input: {
  grossCents: number | null;
  /** Sacola comissionada pelo parceiro; ausente cai para `grossCents`. */
  baseCents?: number | null;
  /** Cupons da LOJA; ausente = 0 (nao ha desconto conhecido). */
  merchantBenefitsCents?: number | null;
  /** Estornos com sinal (negativo devolve); ausente = 0. */
  refundCents?: number | null;
  commissionCents: number | null;
  paymentFeeCents: number | null;
  deliveryFeeCents: number | null;
  deliveredBy: string | null;
}): number | null {
  const base = input.baseCents ?? input.grossCents;
  if (
    base === null ||
    input.commissionCents === null ||
    input.paymentFeeCents === null
  ) {
    return null;
  }
  const partnerDelivery = input.deliveredBy === 'IFOOD';
  if (partnerDelivery && input.deliveryFeeCents === null) return null;
  return (
    base -
    (input.merchantBenefitsCents ?? 0) -
    input.commissionCents -
    input.paymentFeeCents -
    (partnerDelivery ? (input.deliveryFeeCents ?? 0) : 0) +
    (input.refundCents ?? 0)
  );
}

@Injectable()
export class ChannelFinanceReconciliationService {
  /**
   * Ultimo instante em que cada conexao foi tentada, em memoria. Perder isto
   * num restart so antecipa uma rodada — o trabalho em si e idempotente.
   */
  private readonly lastAttemptAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
  ) {}

  private intervalMs(): number {
    const configured = Number(
      process.env.CHANNEL_FINANCE_RECONCILE_INTERVAL_SECONDS ?? 3_600,
    );
    const seconds = Number.isFinite(configured)
      ? Math.min(86_400, Math.max(300, configured))
      : 3_600;
    return seconds * 1_000;
  }

  /**
   * Uma rodada de conciliacao, chamada pelo ciclo do scheduler de integracao.
   *
   * A leitura das conexoes e deliberadamente cross-tenant (e um job de
   * plataforma, como enqueueDueConnections) e por isso vai em SQL cru; toda
   * escrita em vinculo e em cursor volta a ter tenantId literal.
   */
  async reconcileDueConnections(now = new Date()) {
    const summary = {
      connections: 0,
      updated: 0,
      unchanged: 0,
      /** Janelas lidas nesta rodada (todas as conexoes). */
      windows: 0,
      skipped: [] as Array<{ connectionId: string; reason: string }>,
      /** Nomes de evento que o resumo nao classifica, por conexao. */
      unknownEventNames: [] as Array<{ connectionId: string; names: string[] }>,
    };
    const connections = await this.prisma.$queryRaw<ReconcilableConnection[]>(
      Prisma.sql`
        SELECT "id", "tenantId", "branchId", "provider", "adapterVersion",
               "mode"::text AS "mode", "secretRef", "config"
        FROM "IntegrationConnection"
        WHERE "provider" = 'ifood'
          AND "status" IN (
            'ACTIVE'::"IntegrationConnectionStatus",
            'DEGRADED'::"IntegrationConnectionStatus"
          )
        ORDER BY "id" ASC
      `,
    );

    for (const connection of connections) {
      const last = this.lastAttemptAt.get(connection.id) ?? 0;
      if (now.getTime() - last < this.intervalMs()) continue;
      this.lastAttemptAt.set(connection.id, now.getTime());
      summary.connections += 1;
      try {
        const outcome = await this.reconcileConnection(connection, now);
        summary.windows += outcome.windows;
        if (outcome.unknownEventNames.length > 0) {
          summary.unknownEventNames.push({
            connectionId: connection.id,
            names: outcome.unknownEventNames,
          });
        }
        if (outcome.skippedReason) {
          summary.skipped.push({
            connectionId: connection.id,
            reason: outcome.skippedReason,
          });
        }
        summary.updated += outcome.updated;
        summary.unchanged += outcome.unchanged;
      } catch (error) {
        // Sem stack e sem corpo: mensagem de provedor pode carregar dado.
        summary.skipped.push({
          connectionId: connection.id,
          reason: reconciliationErrorCode(error),
        });
      }
    }
    return summary;
  }

  private async reconcileConnection(
    connection: ReconcilableConnection,
    now: Date,
  ): Promise<{
    updated: number;
    unchanged: number;
    windows: number;
    unknownEventNames: string[];
    skippedReason: string | null;
  }> {
    const outcome = {
      updated: 0,
      unchanged: 0,
      windows: 0,
      unknownEventNames: [] as string[],
      skippedReason: null as string | null,
    };
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    ) as unknown as IfoodFinancialCapable;
    if (typeof adapter.fetchFinancialEvents !== 'function') {
      // O adapter ainda nao expoe o modulo financeiro: pular com nome proprio
      // e mais honesto do que quebrar o ciclo de sincronizacao.
      return { ...outcome, skippedReason: 'ADAPTER_WITHOUT_FINANCIAL_EVENTS' };
    }
    const context = this.connections.context(connection);

    const cursorRow = await this.prisma.integrationSyncCursor.findFirst({
      where: {
        tenantId: connection.tenantId,
        connectionId: connection.id,
        stream: RECONCILE_CURSOR_STREAM,
      },
      select: { id: true, cursor: true, version: true },
    });
    const windows = planReconcileWindows(
      cursorRow?.cursor ?? null,
      isoDay(now),
    );
    const unknown = new Set<string>();
    let cursorState: { id: string; version: number } | null = cursorRow
      ? { id: cursorRow.id, version: cursorRow.version }
      : null;

    for (const window of windows) {
      const events: IfoodFinancialEvent[] = [];
      let truncated = false;
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        let response: IfoodFinancialEventsPage;
        try {
          response = await adapter.fetchFinancialEvents(context, {
            beginDate: window.fetchBegin,
            endDate: window.fetchEnd,
            page,
            size: PAGE_SIZE,
          });
        } catch (error) {
          // Sandbox e credencial sem o modulo Financial v3 respondem 404 — o
          // adapter tipa como FINANCIAL_UNAVAILABLE. E o caminho ESPERADO fora
          // de producao homologada: pula com motivo, sem barulho.
          if (
            reconciliationErrorCode(error).includes('FINANCIAL_UNAVAILABLE')
          ) {
            return { ...outcome, skippedReason: 'FINANCIAL_UNAVAILABLE' };
          }
          throw error;
        }
        events.push(...(response.financialEvents ?? []));
        if (response.hasNextPage !== true) break;
        if (page === MAX_PAGES) truncated = true;
      }
      outcome.windows += 1;
      if (truncated) {
        // TRUNCOU: a ultima pagina ainda anunciava mais. Somar so o que coube
        // e gravar como PARTNER escreveria um total pela metade com o carimbo
        // de "conciliado" — a janela fica ABERTA (cursor nao avanca) e a
        // rodada para aqui; a proxima tenta de novo a mesma semana.
        outcome.skippedReason = 'FINANCIAL_EVENTS_TRUNCATED';
        break;
      }

      const byOrder = summarizeFinancialEvents(events);
      const applied = await this.applyWindow(
        connection,
        window,
        byOrder,
        unknown,
      );
      outcome.updated += applied.updated;
      outcome.unchanged += applied.unchanged;

      if (window.closed) {
        cursorState = await this.advanceCursor(
          connection,
          cursorState,
          window.end,
        );
      }
    }
    outcome.unknownEventNames = [...unknown].sort();
    return outcome;
  }

  /** Grava os resumos de UMA janela nos vinculos que ela cobre. */
  private async applyWindow(
    connection: ReconcilableConnection,
    window: ReconcileWindow,
    byOrder: Map<string, OrderFinancialSummary>,
    unknown: Set<string>,
  ): Promise<{ updated: number; unchanged: number }> {
    const coverageStart = dayStart(window.begin);
    const coverageEnd = new Date(dayStart(window.end).getTime() + DAY_MS);
    let updated = 0;
    let unchanged = 0;
    for (const [externalOrderId, summary] of byOrder) {
      for (const name of summary.unknownEventNames) unknown.add(name);
      const link = await this.prisma.channelOrderLink.findFirst({
        where: {
          tenantId: connection.tenantId,
          connectionId: connection.id,
          externalId: externalOrderId,
        },
        select: {
          id: true,
          tenantId: true,
          createdAt: true,
          grossCents: true,
          deliveredBy: true,
          benefits: true,
          commissionCents: true,
          paymentFeeCents: true,
          deliveryFeeCents: true,
          netCents: true,
          financeSource: true,
        },
      });
      // Evento de pedido que nunca espelhamos (anterior a conexao, de outro
      // merchant da mesma conta): nada a atualizar.
      if (!link) continue;

      // COBERTURA: so o vinculo criado DENTRO desta janela grava. A consulta
      // comecou `margem` dias antes dela (os eventos que o parceiro publicou
      // antes de o vinculo existir estao na soma), e o que vier em janela
      // posterior (ajuste de D+9) e fatia parcial — escrever a fatia como
      // total corromperia um numero ja conciliado. O vinculo de outra janela
      // fica intacto.
      if (link.createdAt < coverageStart || link.createdAt >= coverageEnd) {
        continue;
      }

      // So os campos que o parceiro FALOU: campo sem evento mantem a
      // estimativa — apagar com null jogaria fora a melhor informacao
      // disponivel.
      const commissionCents = summary.commissionCents ?? link.commissionCents;
      const paymentFeeCents = summary.paymentFeeCents ?? link.paymentFeeCents;
      const deliveryFeeCents =
        summary.deliveryFeeCents ?? link.deliveryFeeCents;
      const next = {
        commissionCents,
        paymentFeeCents,
        deliveryFeeCents,
        // O liquido do vinculo e "o que sobra para a casa" — recalculado com
        // as taxas REAIS sobre a SACOLA comissionada, nunca a soma do repasse
        // (que num pedido pago na entrega seria so "-comissao"). Quando o
        // calculo nao fecha (base desconhecida), a estimativa anterior fica.
        netCents:
          reconciledNetCents({
            grossCents: link.grossCents,
            baseCents: summary.baseCents,
            merchantBenefitsCents: merchantBenefitsFromLink(link.benefits),
            refundCents: summary.refundCents,
            commissionCents,
            paymentFeeCents,
            deliveryFeeCents,
            deliveredBy: link.deliveredBy,
          }) ?? link.netCents,
      };
      const alreadyReconciled =
        link.financeSource === 'PARTNER' &&
        next.commissionCents === link.commissionCents &&
        next.paymentFeeCents === link.paymentFeeCents &&
        next.deliveryFeeCents === link.deliveryFeeCents &&
        next.netCents === link.netCents;
      if (alreadyReconciled) {
        // Idempotencia: o resumo dos eventos nao mudou nada — sem escrita.
        unchanged += 1;
        continue;
      }
      await this.prisma.channelOrderLink.update({
        where: { id: link.id, tenantId: link.tenantId },
        data: { ...next, financeSource: 'PARTNER' },
      });
      updated += 1;
    }
    return { updated, unchanged };
  }

  /**
   * Persiste o fim da janela FECHADA no cursor `financial-events`.
   *
   * Mesmas chaves do polling de pedidos (connectionId + stream, tenant e
   * filial na linha) e `updateMany` condicionado a `version`: se outra
   * rodada avancou o cursor no meio desta, esta nao volta ele para tras nem
   * pisa na versao alheia — a proxima rodada rele a partir do que venceu.
   */
  private async advanceCursor(
    connection: ReconcilableConnection,
    cursorRow: { id: string; version: number } | null,
    endDate: string,
  ): Promise<{ id: string; version: number }> {
    const watermark = new Date(dayStart(endDate).getTime() + DAY_MS - 1);
    if (!cursorRow) {
      const created = await this.prisma.integrationSyncCursor.create({
        data: {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          connectionId: connection.id,
          stream: RECONCILE_CURSOR_STREAM,
          cursor: endDate,
          watermark,
          version: 1,
        },
        select: { id: true, version: true },
      });
      return created;
    }
    await this.prisma.integrationSyncCursor.updateMany({
      where: {
        id: cursorRow.id,
        tenantId: connection.tenantId,
        version: cursorRow.version,
      },
      data: {
        cursor: endDate,
        watermark,
        version: { increment: 1 },
      },
    });
    return { id: cursorRow.id, version: cursorRow.version + 1 };
  }
}

function reconciliationErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    return String(error.code).slice(0, 120);
  }
  return 'CHANNEL_FINANCE_RECONCILE_FAILED';
}
