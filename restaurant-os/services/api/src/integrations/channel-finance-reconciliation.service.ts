import { Injectable } from '@nestjs/common';
import { IntegrationEntityType, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AdapterRegistryService } from './adapter-registry.service';
import { MERCHANT_SPONSOR_NAMES } from './channel-order-materializer';
import type { AdapterContext } from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';
import {
  resolveOpenReconciliationIssues,
  upsertReconciliationIssues,
  type ReconciliationIssueWrite,
} from './integration-reconciliation.service';
import { isPartnerDelivery } from '../orders/channel-origin';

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
  /**
   * Entra na chave unica das pendencias e viaja no livro do repasse: trocar a
   * fonte (merchant, credencial) comeca uma vida nova, e uma pendencia da vida
   * anterior reaberta pela vida nova apontaria para um extrato que ja nao
   * existe.
   */
  executionRevision: number;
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
 * mais de `margem` dias de hoje; ate la e relida a cada rodada — e a consulta
 * vai ate `fim + margem` (limitada a hoje), nao ate `fim`.
 *
 * O PORQUE DO SEGUNDO PEDACO (29/08/2026). `beginDate`/`endDate` do Financial
 * v3 filtram pela data do EVENTO, nao pela data do pedido. Com a consulta
 * parando em `end`, a releitura de uma janela ja completa pedia tres vezes
 * exatamente os mesmos dias: a comissao de um pedido de 24/07 publicada em
 * 25/07 nao cabia em consulta nenhuma daquela janela. Ela aparecia, sim, na
 * consulta da janela SEGUINTE (que comeca `margem` dias antes) — e ali era
 * descartada de proposito pela cobertura, porque o vinculo nasceu na janela
 * anterior. Resultado: o dinheiro atrasado era buscado e jogado fora, e
 * quando o cursor passava, deixava de existir para nos. A margem do fim so
 * vale alguma coisa quando ela esta TAMBEM na consulta.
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
  /**
   * O que se pede ao parceiro: `begin - margem` ate `min(hoje, end + margem)`.
   * Mais larga que a janela nos DOIS lados, e por motivos diferentes — ver
   * `RECONCILE_COVERAGE_MARGIN_DAYS`.
   */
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
    // `end + margem`, NUNCA depois de hoje: pedir o futuro ao parceiro e um
    // 400 e, pior, mascararia o dia em que a janela de fato termina.
    const fetchEnd = addDays(end, RECONCILE_COVERAGE_MARGIN_DAYS);
    windows.push({
      begin,
      end,
      fetchBegin: addDays(begin, -RECONCILE_COVERAGE_MARGIN_DAYS),
      fetchEnd: fetchEnd < today ? fetchEnd : today,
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
  const partnerDelivery = isPartnerDelivery(input.deliveredBy);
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

/**
 * ===== A VOZ DA DIVERGENCIA =====
 *
 * Ate 29/08/2026 a conciliacao encontrava a diferenca entre a NOSSA conta e a
 * do parceiro e nao fazia nada com ela: sobrescrevia o vinculo e seguia. A
 * diferenca so existia na tela de vendas do parceiro
 * (`channel-finance.service.ts`, `commissionDivergenceCents`), para quem por
 * acaso a abrisse — e achar sem registrar e achar e esquecer.
 *
 * Os tipos abrem pendencia em `IntegrationReconciliationIssue`, o mesmo motor
 * (e a mesma tela) do espelho de cardapio e da conciliacao de pedidos.
 */
export const CHANNEL_FINANCE_DIVERGENCE_ISSUE = 'CHANNEL_FINANCE_DIVERGENCE';
/**
 * O parceiro reescreveu um numero que ELE MESMO ja tinha publicado. Nao tem
 * limiar: um centavo ja e o caso que o livro do repasse existe para provar.
 */
export const CHANNEL_FINANCE_RESTATED_ISSUE = 'CHANNEL_FINANCE_RESTATED';

export const CHANNEL_FINANCE_ISSUE_TYPES = [
  CHANNEL_FINANCE_DIVERGENCE_ISSUE,
  CHANNEL_FINANCE_RESTATED_ISSUE,
] as const;

/**
 * Prefixo da chave de dedupe. A chave unica da pendencia e
 * `(connectionId, executionRevision, issueKey)`, e dois produtores com o mesmo
 * prefixo se sobrescreveriam num pedido que aparece nos dois — ver a nota de
 * `RECONCILIATION_ISSUE_KEY_PREFIX`.
 */
export const CHANNEL_FINANCE_ISSUE_KEY_PREFIX = 'channel-finance';

/**
 * Piso da divergencia, em centavos.
 *
 * A estimativa nasce de uma comissao em basis points sobre o total pago; ela
 * ERRA por arredondamento em quase todo pedido. Abrir pendencia por um centavo
 * transformaria o painel em ruido e o ruido em ninguem olhando.
 */
export const FINANCE_DIVERGENCE_TOLERANCE_CENTS = 100;

/** E tambem 2% da sacola: em pedido grande, R$ 1,00 seria ruido de novo. */
export const FINANCE_DIVERGENCE_TOLERANCE_BPS = 200;

/** Acima de 5x o limiar a diferenca deixa de ser erro de estimativa. */
export const FINANCE_DIVERGENCE_CRITICAL_FACTOR = 5;

export type FinanceNumbers = {
  commissionCents: number | null;
  paymentFeeCents: number | null;
  deliveryFeeCents: number | null;
  netCents: number | null;
};

export type FinanceDivergenceDecision =
  | { kind: 'NONE'; magnitudeCents: number | null }
  | {
      kind: typeof CHANNEL_FINANCE_DIVERGENCE_ISSUE;
      severity: 'WARNING' | 'CRITICAL';
      magnitudeCents: number;
      thresholdCents: number;
    }
  | {
      kind: typeof CHANNEL_FINANCE_RESTATED_ISSUE;
      severity: 'CRITICAL';
      magnitudeCents: number;
      thresholdCents: number;
    };

/** `depois - antes` quando os DOIS existem. Null nunca vira zero. */
function deltaOf(before: number | null, after: number | null): number | null {
  return before === null || after === null ? null : after - before;
}

/**
 * O que a diferenca entre a nossa conta e a do parceiro merece.
 *
 * PURA de proposito: a regra que decide se o dono e incomodado (ou nao) sobre
 * o proprio dinheiro precisa ser testavel sem banco e sem parceiro.
 *
 * A grandeza julgada e o LIQUIDO da casa — e o que sobra, que e a pergunta do
 * dono. Quando ele nao existe dos dois lados (base desconhecida), cai para a
 * soma das TAXAS, que e a outra metade da mesma conta. Sem nenhum dos dois nao
 * ha divergencia mensuravel: null nao diverge de nada.
 */
export function decideFinanceDivergence(input: {
  previousFinanceSource: string | null;
  previous: FinanceNumbers;
  next: FinanceNumbers;
  /** Sacola do vinculo, para o limiar relativo. Null usa so o piso. */
  grossCents: number | null;
}): FinanceDivergenceDecision {
  const netDelta = deltaOf(input.previous.netCents, input.next.netCents);
  const feeDeltas = [
    deltaOf(input.previous.commissionCents, input.next.commissionCents),
    deltaOf(input.previous.paymentFeeCents, input.next.paymentFeeCents),
    deltaOf(input.previous.deliveryFeeCents, input.next.deliveryFeeCents),
  ].filter((delta): delta is number => delta !== null);
  const feeDelta = feeDeltas.length > 0 ? sum(feeDeltas) : null;
  const magnitude =
    netDelta !== null
      ? Math.abs(netDelta)
      : feeDelta !== null
        ? Math.abs(feeDelta)
        : null;

  const relative =
    input.grossCents === null
      ? 0
      : Math.floor(
          (Math.abs(input.grossCents) * FINANCE_DIVERGENCE_TOLERANCE_BPS) /
            10_000,
        );
  const threshold = Math.max(FINANCE_DIVERGENCE_TOLERANCE_CENTS, relative);

  // O parceiro corrigindo a si mesmo nao passa por limiar nenhum: ele publicou
  // um numero, a loja fechou o dia com ele, e agora diz outro.
  if (input.previousFinanceSource === 'PARTNER') {
    if (magnitude === null || magnitude === 0) {
      return { kind: 'NONE', magnitudeCents: magnitude };
    }
    return {
      kind: CHANNEL_FINANCE_RESTATED_ISSUE,
      severity: 'CRITICAL',
      magnitudeCents: magnitude,
      thresholdCents: threshold,
    };
  }

  if (magnitude === null || magnitude < threshold) {
    return { kind: 'NONE', magnitudeCents: magnitude };
  }
  return {
    kind: CHANNEL_FINANCE_DIVERGENCE_ISSUE,
    severity:
      magnitude >= threshold * FINANCE_DIVERGENCE_CRITICAL_FACTOR
        ? 'CRITICAL'
        : 'WARNING',
    magnitudeCents: magnitude,
    thresholdCents: threshold,
  };
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Um pedido cuja conciliacao divergiu, guardado ate o fim da rodada. */
type FinanceFinding = {
  kind:
    | typeof CHANNEL_FINANCE_DIVERGENCE_ISSUE
    | typeof CHANNEL_FINANCE_RESTATED_ISSUE;
  severity: 'WARNING' | 'CRITICAL';
  magnitudeCents: number;
  thresholdCents: number;
  externalId: string;
  orderId: string | null;
  previousCommissionCents: number | null;
  previousNetCents: number | null;
  commissionCents: number | null;
  netCents: number | null;
  window: string;
};

/** Quantos pedidos a pendencia cita pelo nome antes de so contar. */
const FINANCE_ISSUE_SAMPLE_SIZE = 10;

/**
 * A pendencia e POR CONEXAO, e nao por pedido — e a decisao mais importante
 * deste trecho.
 *
 * Uma comissao mal configurada faz TODO pedido divergir. Uma pendencia por
 * pedido seria uma enxurrada de linhas que dizem a mesma coisa, e — pior —
 * uma enxurrada que ninguem consegue fechar: nao existe rota de resolucao
 * manual para pendencia de conciliacao (so `.../issues/:id/map`, que e do
 * mapeamento de cardapio). Uma pilha que so cresce vira ruido, e ruido vira
 * ninguem olhando: exatamente o defeito que a pendencia veio consertar.
 *
 * Por conexao, a pendencia CONVERGE sozinha: a rodada seguinte que nao achar
 * divergencia material a resolve (o par resolver-entao-reinserir de
 * `upsertReconciliationIssues`). O detalhe pedido a pedido nao se perde — ele
 * mora no LIVRO (`ChannelFinanceLedgerEntry`), que e append-only e consultavel
 * por `externalId`; a pendencia cita os piores pelo nome e conta o resto.
 *
 * O que ela afirma e, portanto, "a conciliacao RECENTE esta divergindo" — nao
 * "existiu divergencia algum dia". A afirmacao historica e do livro.
 */
function financeIssueWrites(
  findings: readonly FinanceFinding[],
  windows: string,
): ReconciliationIssueWrite[] {
  const writes: ReconciliationIssueWrite[] = [];
  for (const kind of CHANNEL_FINANCE_ISSUE_TYPES) {
    const group = findings.filter((finding) => finding.kind === kind);
    if (group.length === 0) continue;
    const worst = group.reduce((a, b) =>
      b.magnitudeCents > a.magnitudeCents ? b : a,
    );
    const netDeltas = group
      .map((finding) => deltaOf(finding.previousNetCents, finding.netCents))
      .filter((delta): delta is number => delta !== null);
    writes.push({
      issueType: kind,
      severity: group.some((finding) => finding.severity === 'CRITICAL')
        ? 'CRITICAL'
        : 'WARNING',
      entityType: IntegrationEntityType.ORDER,
      // Sentinela ESTAVEL: a chave de dedupe e o hash de
      // (tipo, entidade, externalId), e a pendencia e da conexao, nao de um
      // pedido. O stream nomeia a fonte de onde a divergencia saiu — e um
      // valor que muda a cada rodada (a faixa de datas, por exemplo) abriria
      // uma pendencia nova por rodada e zeraria o `firstSeenAt`.
      externalId: RECONCILE_CURSOR_STREAM,
      // `expected` e a NOSSA conta, `actual` e a DELE — a mesma convencao das
      // outras pendencias (a verdade e a nossa, a divergencia e do parceiro).
      expected: {
        financeSource: 'ESTIMATE',
        orders: group.length,
        commissionCents: sumNullable(
          group.map((finding) => finding.previousCommissionCents),
        ),
        netCents: sumNullable(group.map((finding) => finding.previousNetCents)),
      },
      actual: {
        financeSource: 'PARTNER',
        orders: group.length,
        commissionCents: sumNullable(
          group.map((finding) => finding.commissionCents),
        ),
        netCents: sumNullable(group.map((finding) => finding.netCents)),
        /** Negativo = sobrou menos para a casa do que a estimativa dizia. */
        netDeltaCents: netDeltas.length > 0 ? sum(netDeltas) : null,
        thresholdCents: worst.thresholdCents,
        worstOrderExternalId: worst.externalId,
        worstMagnitudeCents: worst.magnitudeCents,
        sampleExternalIds: group
          .slice(0, FINANCE_ISSUE_SAMPLE_SIZE)
          .map((finding) => finding.externalId),
        windows,
      },
    });
  }
  return writes;
}

/** Soma ignorando os nulos; tudo nulo devolve null — null nunca vira zero. */
function sumNullable(values: readonly (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length > 0 ? sum(known) : null;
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
      /**
       * Pendencias de divergencia abertas/reabertas nesta rodada. Sai no
       * retorno porque o numero e a resposta a "a conciliacao esta calada
       * porque bate, ou porque nao esta olhando?".
       */
      issues: 0,
      /** Janelas lidas nesta rodada (todas as conexoes). */
      windows: 0,
      skipped: [] as Array<{ connectionId: string; reason: string }>,
      /** Nomes de evento que o resumo nao classifica, por conexao. */
      unknownEventNames: [] as Array<{ connectionId: string; names: string[] }>,
    };
    const connections = await this.prisma.$queryRaw<ReconcilableConnection[]>(
      Prisma.sql`
        SELECT "id", "tenantId", "branchId", "provider", "adapterVersion",
               "executionRevision",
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
        summary.issues += outcome.issues;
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
    issues: number;
    windows: number;
    unknownEventNames: string[];
    skippedReason: string | null;
  }> {
    const outcome = {
      updated: 0,
      unchanged: 0,
      issues: 0,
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
    const findings: FinanceFinding[] = [];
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
        findings,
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
    outcome.issues = await this.publishFindings(
      connection,
      windows,
      findings,
      outcome.skippedReason,
    );
    return outcome;
  }

  /**
   * Fecha a rodada abrindo (ou resolvendo) a pendencia de divergencia.
   *
   * O par RESOLVER-ENTAO-REINSERIR e o que faz "convergiu -> resolvida"
   * acontecer sem ninguem escrever essa regra: a rodada resolve as suas
   * pendencias abertas e reinsere as que ainda valem. So os DOIS tipos deste
   * produtor entram na lista — resolver os tipos alheios apagaria a pendencia
   * de cardapio e de pedido a cada hora.
   *
   * RODADA PULADA NAO RESOLVE NADA — mas continua ABRINDO. As duas metades
   * nao sao simetricas, e a assimetria e o ponto:
   *
   * - ABRIR pede evidencia, e a evidencia existe: uma janela truncada ainda
   *   assim leu janelas inteiras antes de truncar, e a divergencia que elas
   *   mostraram e real. Engoli-la seria perder um achado por causa de uma
   *   pagina que faltou.
   * - RESOLVER pede a AUSENCIA de evidencia em toda a faixa, e uma rodada
   *   interrompida nao tem como afirmar isso. Fechar aqui faria a tela dizer
   *   "esta tudo certo" justamente quando ninguem terminou de olhar.
   */
  private async publishFindings(
    connection: ReconcilableConnection,
    windows: readonly ReconcileWindow[],
    findings: readonly FinanceFinding[],
    skippedReason: string | null,
  ): Promise<number> {
    const completed = skippedReason === null;
    if (windows.length === 0 && findings.length === 0) return 0;
    const range =
      windows.length > 0
        ? `${windows[0].begin}..${windows[windows.length - 1].end}`
        : '';
    const writes = financeIssueWrites(findings, range);
    if (!completed && writes.length === 0) return 0;
    const scope = {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      executionRevision: connection.executionRevision,
    };
    await this.prisma.$transaction(async (tx) => {
      if (completed) {
        await resolveOpenReconciliationIssues(
          tx,
          scope,
          CHANNEL_FINANCE_ISSUE_TYPES,
          'A conciliacao do repasse voltou a bater com a nossa conta.',
        );
      }
      await upsertReconciliationIssues(
        tx,
        scope,
        writes,
        CHANNEL_FINANCE_ISSUE_KEY_PREFIX,
      );
    });
    return writes.length;
  }

  /** Grava os resumos de UMA janela nos vinculos que ela cobre. */
  private async applyWindow(
    connection: ReconcilableConnection,
    window: ReconcileWindow,
    byOrder: Map<string, OrderFinancialSummary>,
    unknown: Set<string>,
    findings: FinanceFinding[],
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
          orderId: true,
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

      const verdict = decideFinanceDivergence({
        previousFinanceSource: link.financeSource,
        previous: {
          commissionCents: link.commissionCents,
          paymentFeeCents: link.paymentFeeCents,
          deliveryFeeCents: link.deliveryFeeCents,
          netCents: link.netCents,
        },
        next,
        grossCents: link.grossCents,
      });

      // A ESCRITA, O LIVRO E A PENDENCIA NA MESMA TRANSACAO. Sobrescrever o
      // vinculo sem a linha do livro seria de novo o defeito que este trecho
      // conserta; a linha do livro sem a escrita citaria um numero que nao
      // esta em lugar nenhum. Duas rodadas simultaneas colidem na chave
      // `(channelOrderLinkId, revision)`: a perdedora volta inteira e a
      // proxima rodada rele.
      await this.prisma.$transaction(async (tx) => {
        const priorEntries = await tx.channelFinanceLedgerEntry.count({
          where: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            channelOrderLinkId: link.id,
          },
        });
        await tx.channelFinanceLedgerEntry.create({
          data: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            connectionId: connection.id,
            executionRevision: connection.executionRevision,
            channelOrderLinkId: link.id,
            externalId: externalOrderId,
            revision: priorEntries + 1,
            source: 'PARTNER',
            windowBegin: window.begin,
            windowEnd: window.end,
            previousCommissionCents: link.commissionCents,
            previousPaymentFeeCents: link.paymentFeeCents,
            previousDeliveryFeeCents: link.deliveryFeeCents,
            previousNetCents: link.netCents,
            previousFinanceSource: link.financeSource,
            commissionCents: next.commissionCents,
            paymentFeeCents: next.paymentFeeCents,
            deliveryFeeCents: next.deliveryFeeCents,
            netCents: next.netCents,
            netDeltaCents: deltaOf(link.netCents, next.netCents),
          },
        });
        await tx.channelOrderLink.update({
          where: { id: link.id, tenantId: link.tenantId },
          data: { ...next, financeSource: 'PARTNER' },
        });
      });
      updated += 1;
      if (verdict.kind !== 'NONE') {
        findings.push({
          kind: verdict.kind,
          severity: verdict.severity,
          magnitudeCents: verdict.magnitudeCents,
          thresholdCents: verdict.thresholdCents,
          externalId: externalOrderId,
          orderId: link.orderId,
          previousCommissionCents: link.commissionCents,
          previousNetCents: link.netCents,
          commissionCents: next.commissionCents,
          netCents: next.netCents,
          window: `${window.begin}..${window.end}`,
        });
      }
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
