import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AdapterRegistryService } from './adapter-registry.service';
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
   * Soma de amount.value com hasTransferImpact=true — o que o parceiro vai
   * TRANSFERIR. NAO e o `netCents` do vinculo: aquele significa "o que sobra
   * para a casa" (bruto - taxas), e num pedido pago na entrega o bruto nunca
   * passa pelo repasse. Quem concilia recalcula o liquido da casa a partir
   * das TAXAS reais (ver `reconciledNetCents`); este campo fica como
   * informacao do repasse.
   */
  netCents: number | null;
};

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
 */
export function summarizeFinancialEvents(
  events: readonly IfoodFinancialEvent[],
): Map<string, OrderFinancialSummary> {
  type Accumulator = {
    commission: number | null;
    paymentFee: number | null;
    deliveryFee: number | null;
    net: number | null;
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
      net: null,
    };
    if (event.name === 'ORDER_COMMISSION') {
      bucket.commission = (bucket.commission ?? 0) - cents;
    } else if (event.name === 'PAYMENT_TRANSACTION_FEE') {
      bucket.paymentFee = (bucket.paymentFee ?? 0) - cents;
    } else if (event.name === 'DELIVERY_FEE_IFOOD') {
      bucket.deliveryFee = (bucket.deliveryFee ?? 0) - cents;
    }
    if (event.hasTransferImpact === true) {
      bucket.net = (bucket.net ?? 0) + cents;
    }
    byOrder.set(orderId, bucket);
  }
  return new Map(
    [...byOrder.entries()].map(([orderId, bucket]) => [
      orderId,
      {
        commissionCents: bucket.commission,
        paymentFeeCents: bucket.paymentFee,
        deliveryFeeCents: bucket.deliveryFee,
        netCents: bucket.net,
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

/**
 * Janela de consulta: 30 dias (o maximo da API e 33). A janela precisa cobrir
 * a VIDA financeira inteira do pedido, porque a soma dos eventos so e um
 * TOTAL absoluto quando todos os eventos do pedido estao dentro dela — uma
 * fatia parcial (so o ajuste de D+3, so a liquidacao) sobrescreveria um total
 * ja conciliado com um pedaco.
 */
export const RECONCILE_WINDOW_DAYS = 30;

/**
 * Margem de seguranca da cobertura: o vinculo nasce quando NOS vimos o
 * pedido, que pode ser alguns dias depois do evento financeiro mais antigo
 * (sincronizacao atrasada). Um vinculo criado a menos de esta margem do
 * inicio da janela pode ter evento fora dela — e fica de fora da conciliacao
 * em vez de receber um total pela metade.
 */
export const RECONCILE_COVERAGE_MARGIN_DAYS = 3;

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Liquido DA CASA com os numeros reais do parceiro: mesma formula da
 * estimativa (`computeChannelFinance`) — bruto - comissao - taxa de pagamento
 * - (taxa de entrega, so quando o parceiro entrega). NUNCA a soma do repasse:
 * num pedido pago na entrega o bruto nao passa pelo repasse, e a soma
 * colapsaria para "-comissao" — um canal saudavel apareceria negativo no
 * relatorio.
 *
 * Null propaga: sem bruto, comissao ou taxa de pagamento conhecidos nao ha
 * liquido — numero pela metade e chute, e null nunca vira zero.
 *
 * A QUARTA parcela segue a MESMA regra: quando o parceiro entrega
 * (`deliveredBy === 'IFOOD'`) a taxa de entrega SAI do liquido, entao taxa
 * desconhecida (null) derruba o liquido para null tambem. Tratar `null` como
 * `0` aqui gravaria "entrega gratis" com o carimbo `financeSource: 'PARTNER'`
 * — numero conciliado real, inflado pela taxa inteira. Zero continua sendo
 * zero: entrega gratis e valor legitimo e produz liquido normal.
 */
export function reconciledNetCents(input: {
  grossCents: number | null;
  commissionCents: number | null;
  paymentFeeCents: number | null;
  deliveryFeeCents: number | null;
  deliveredBy: string | null;
}): number | null {
  if (
    input.grossCents === null ||
    input.commissionCents === null ||
    input.paymentFeeCents === null
  ) {
    return null;
  }
  const partnerDelivery = input.deliveredBy === 'IFOOD';
  if (partnerDelivery && input.deliveryFeeCents === null) return null;
  return (
    input.grossCents -
    input.commissionCents -
    input.paymentFeeCents -
    (partnerDelivery ? (input.deliveryFeeCents ?? 0) : 0)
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
   * escrita em vinculo volta a ter tenantId literal.
   */
  async reconcileDueConnections(now = new Date()) {
    const summary = {
      connections: 0,
      updated: 0,
      unchanged: 0,
      skipped: [] as Array<{ connectionId: string; reason: string }>,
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
        if ('skippedReason' in outcome) {
          summary.skipped.push({
            connectionId: connection.id,
            reason: outcome.skippedReason,
          });
        } else {
          summary.updated += outcome.updated;
          summary.unchanged += outcome.unchanged;
        }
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
  ): Promise<
    { updated: number; unchanged: number } | { skippedReason: string }
  > {
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    ) as unknown as IfoodFinancialCapable;
    if (typeof adapter.fetchFinancialEvents !== 'function') {
      // O adapter ainda nao expoe o modulo financeiro: pular com nome proprio
      // e mais honesto do que quebrar o ciclo de sincronizacao.
      return { skippedReason: 'ADAPTER_WITHOUT_FINANCIAL_EVENTS' };
    }
    const context = this.connections.context(connection);

    // Janela LONGA de proposito (ver RECONCILE_WINDOW_DAYS): a soma dos
    // eventos so e um total absoluto quando a janela cobre a vida financeira
    // inteira do pedido — ajuste e liquidacao publicados dias depois entram
    // na MESMA soma do evento original, em vez de sobrescrever o total com
    // uma fatia.
    const windowStart = new Date(
      now.getTime() - RECONCILE_WINDOW_DAYS * 24 * 60 * 60 * 1_000,
    );
    const coverageStart = new Date(
      windowStart.getTime() +
        RECONCILE_COVERAGE_MARGIN_DAYS * 24 * 60 * 60 * 1_000,
    );
    const beginDate = isoDay(windowStart);
    const endDate = isoDay(now);

    const events: IfoodFinancialEvent[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      let response: IfoodFinancialEventsPage;
      try {
        response = await adapter.fetchFinancialEvents(context, {
          beginDate,
          endDate,
          page,
          size: PAGE_SIZE,
        });
      } catch (error) {
        // Sandbox e credencial sem o modulo Financial v3 respondem 404 — o
        // adapter tipa como FINANCIAL_UNAVAILABLE. E o caminho ESPERADO fora
        // de producao homologada: pula com motivo, sem barulho.
        if (reconciliationErrorCode(error).includes('FINANCIAL_UNAVAILABLE')) {
          return { skippedReason: 'FINANCIAL_UNAVAILABLE' };
        }
        throw error;
      }
      events.push(...(response.financialEvents ?? []));
      if (response.hasNextPage !== true) break;
      if (page === MAX_PAGES) {
        // TRUNCOU: a ultima pagina ainda anunciava mais. Somar so o que
        // coube e gravar como PARTNER escreveria um total pela metade com o
        // carimbo de "conciliado" — pular com motivo preserva a estimativa e
        // o proximo ciclo (janela mais curta ou loja menor) tenta de novo.
        return { skippedReason: 'FINANCIAL_EVENTS_TRUNCATED' };
      }
    }

    const byOrder = summarizeFinancialEvents(events);
    let updated = 0;
    let unchanged = 0;
    for (const [externalOrderId, summary] of byOrder) {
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

      // COBERTURA: vinculo mais velho que a janela pode ter evento fora dela
      // (a liquidacao de hoje sem a venda de 40 dias atras). Somar so a fatia
      // visivel e escrever como total corromperia um numero ja conciliado —
      // pular com a estimativa/conciliacao anterior intacta e o caminho
      // honesto.
      if (link.createdAt < coverageStart) continue;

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
        // as taxas REAIS sobre o bruto do pedido, nunca a soma do repasse
        // (que num pedido pago na entrega seria so "-comissao"). Quando o
        // calculo nao fecha (bruto desconhecido), a estimativa anterior fica.
        netCents:
          reconciledNetCents({
            grossCents: link.grossCents,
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
}

function reconciliationErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    return String(error.code).slice(0, 120);
  }
  return 'CHANNEL_FINANCE_RECONCILE_FAILED';
}
