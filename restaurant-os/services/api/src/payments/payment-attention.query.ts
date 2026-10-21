import { BadRequestException } from '@nestjs/common';
import { PaymentChargeStatus, Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import {
  AMOUNT_MISMATCH_PREFIX,
  AMOUNT_UNREADABLE_PREFIX,
} from './payment-charges.service';

/**
 * O DINHEIRO PRESO, LISTÁVEL — e por que ele não era.
 *
 * O serviço de cobranças classifica com cuidado cada forma de dinheiro que
 * exige um humano: a cobrança PAID cujo registro o domínio recusou (caixa
 * fechado, conta já paga), a que o provedor confirmou com valor divergente ou
 * ilegível, o estorno interrompido no meio e a devolução que morreu depois de
 * oito tentativas. Nada disso tinha porta de leitura. Existia no retorno do job
 * de varredura — ou seja, numa linha de log do BullMQ — e numa métrica. O
 * comentário que promete `settleError` "visível para conciliação manual" era
 * verdadeiro sobre a COLUNA e falso sobre o sistema: nenhuma tela, nenhuma
 * rota. O operador descobria dinheiro preso quando o cliente ligava.
 *
 * A consulta mora AQUI, e não dentro de `PaymentChargesService`, por decisão de
 * escopo: aquele serviço decide sobre dinheiro entrando e saindo, e esta é uma
 * leitura. Ela segue a forma de `payment-destination.ts` — função pura que
 * recebe o cliente do banco — para não obrigar quem lê a montar um grafo de
 * injeção só para responder "o que está preso?".
 */

/**
 * OS MARCADORES DE ESTORNO, COPIADOS — e a cópia é declarada, não esquecida.
 *
 * `REFUND_ATTEMPT:` e `REFUND_UNSETTLED:` são privados do módulo de cobranças
 * (só `AMOUNT_MISMATCH` e `AMOUNT_UNREADABLE` são exportados de lá). Copiar um
 * prefixo de string é exatamente o tipo de duplicação que envelhece em silêncio:
 * no dia em que o formato mudar, esta listagem passa a devolver vazio e o
 * sintoma é "não há dinheiro preso", que é indistinguível de boa notícia.
 *
 * Por isso a cópia é medida. `payment-attention.spec.ts` lê o texto de
 * `payment-charges.service.ts` e exige que as constantes de lá sejam
 * literalmente estas — a divergência reprova no mesmo commit que a cria.
 */
export const REFUND_ATTEMPT_PREFIX = 'REFUND_ATTEMPT:';
export const REFUND_UNSETTLED_PREFIX = 'REFUND_UNSETTLED:';

/**
 * AS CINCO CLASSES DE DINHEIRO PRESO. Cada uma é uma pergunta diferente para
 * um humano, e é por isso que são cinco e não um balde só:
 *
 *  - `SETTLE_BLOCKED`: o provedor confirmou o pagamento e o domínio recusou
 *    registrá-lo. O dinheiro está na conta e NÃO está no razão;
 *  - `AMOUNT_UNVERIFIED`: o provedor diz pago com centavos diferentes dos
 *    cobrados — ou sem centavos legíveis. Ninguém confere isso sozinho;
 *  - `REFUND_IN_FLIGHT`: estorno com desfecho desconhecido no provedor, ou
 *    confirmado lá e ainda não compensado aqui;
 *  - `REFUND_DEAD_LETTER`: a devolução esgotou as tentativas. O cliente pediu o
 *    dinheiro de volta e ele não voltou — a classe mais cara da lista;
 *  - `DISPUTE` (02/09/2026): o cliente contestou no provedor (DISPUTED) ou o
 *    chargeback já foi consumado (CHARGED_BACK). É a única classe decidida
 *    pelo STATUS e não por um marcador nosso: é um fato do provedor sobre o
 *    dinheiro, e o prazo para responder corre do lado de lá.
 */
export const ATTENTION_KINDS = [
  'SETTLE_BLOCKED',
  'AMOUNT_UNVERIFIED',
  'REFUND_IN_FLIGHT',
  'REFUND_DEAD_LETTER',
  'DISPUTE',
  'TERMINAL_REVIEW',
  'TERMINAL_LATE_PAYMENT',
] as const;

export type AttentionKind = (typeof ATTENTION_KINDS)[number];

/** O filtro de cada classe, num lugar só: a listagem e a contagem leem daqui. */
function whereOfKind(kind: AttentionKind): Prisma.PaymentChargeWhereInput {
  switch (kind) {
    case 'TERMINAL_REVIEW':
      return {
        rail: 'TERMINAL',
        terminalProtocol: 'orders',
        status: 'PENDING',
        terminalOrderStatus: 'action_required',
      };
    case 'TERMINAL_LATE_PAYMENT':
      return {
        rail: 'TERMINAL',
        terminalProtocol: 'orders',
        status: { in: ['EXPIRED', 'CANCELLED', 'FAILED'] },
        settleError: { startsWith: 'TERMINAL_LATE_PAYMENT' },
        refundIntent: { is: null },
      };
    case 'SETTLE_BLOCKED':
      return {
        status: PaymentChargeStatus.PAID,
        settleError: { not: null },
      };
    case 'AMOUNT_UNVERIFIED':
      // PENDING de propósito: a cobrança com valor não confirmado NUNCA vira
      // PAID — o razão não copia um pedido quando não há comprovante para
      // copiar. Procurá-la em PAID devolveria vazio para sempre.
      return {
        status: PaymentChargeStatus.PENDING,
        OR: [
          { settleError: { startsWith: AMOUNT_MISMATCH_PREFIX } },
          { settleError: { startsWith: AMOUNT_UNREADABLE_PREFIX } },
        ],
      };
    case 'REFUND_IN_FLIGHT':
      return {
        OR: [
          {
            status: PaymentChargeStatus.SETTLED,
            OR: [
              { settleError: { startsWith: REFUND_ATTEMPT_PREFIX } },
              { settleError: { startsWith: REFUND_UNSETTLED_PREFIX } },
            ],
          },
          {
            rail: 'TERMINAL',
            terminalProtocol: 'orders',
            refundIntent: {
              is: { status: { in: ['PENDING', 'PROCESSING', 'RETRYING'] } },
            },
          },
        ],
      };
    case 'REFUND_DEAD_LETTER':
      // Sem filtro de status da cobrança: a devolução pode ter morrido sobre
      // uma cobrança em qualquer estado, e o que prende o dinheiro é o
      // `deadLetteredAt` do lado do estorno.
      return { refundIntent: { is: { deadLetteredAt: { not: null } } } };
    case 'DISPUTE':
      // Os dois estados, e não só o consumado: a disputa aberta é o momento
      // em que ainda há o que fazer (responder no provedor dentro do prazo).
      return {
        status: {
          in: [PaymentChargeStatus.DISPUTED, PaymentChargeStatus.CHARGED_BACK],
        },
      };
  }
}

const ROW_SELECT = {
  id: true,
  provider: true,
  providerChargeId: true,
  rail: true,
  terminalProtocol: true,
  terminalOrderStatus: true,
  status: true,
  amountCents: true,
  /*
   * O EXTRATO, e não só o alarme — as três colunas que fecham o mês.
   *
   * `amountCents` responde "quanto o cliente pagou". Sozinho ele não permite
   * casar o depósito do gateway com o que foi vendido, que é a operação que
   * FECHA O MÊS: falta quanto o provedor reteve (`feeCents`), quanto sobrou
   * (`netCents`) e QUANDO o dinheiro cai na conta (`settlementDate`, que não é
   * `paidAt` — o cliente paga num dia e o repasse é noutro, D+1 no débito e
   * D+30 ou por parcela no crédito).
   *
   * As três já eram COLUNAS lidas pelo relatório (`reports.service.ts`,
   * `gatewayStatement`), e faltavam justamente na rota que lista cobrança a
   * cobrança — ou seja: o dono via o agregado e não conseguia abrir NENHUMA
   * linha dele. A tela desta rota vem na onda 2, e um shape que chega sem estes
   * campos obriga a tela a nascer incompleta ou a pedir uma segunda rota.
   *
   * NULOS SÃO HONESTOS e a tela precisa distingui-los de zero: o provedor só
   * informa taxa e liquidação depois da conciliação dele. `feeCents: null`
   * significa "ainda não sei", e `0` afirmaria "não houve taxa" — a diferença
   * entre uma pendência e uma mentira. Ver o comentário da coluna em
   * `schema.prisma` (modelo `PaymentCharge`).
   */
  feeCents: true,
  netCents: true,
  settlementDate: true,
  settleError: true,
  billId: true,
  billSplitId: true,
  publicOrderTicketId: true,
  cardBrand: true,
  cardLast4: true,
  installments: true,
  createdAt: true,
  paidAt: true,
  settledAt: true,
  /*
   * A DISPUTA, com datas e o status cru do provedor: é o que o operador lê
   * para saber se ainda dá para responder (aberta) ou se o dinheiro já saiu
   * (consumada), e o que ele cita ao suporte do provedor.
   */
  disputedAt: true,
  chargedBackAt: true,
  disputeDetail: true,
  updatedAt: true,
  refundIntent: {
    select: {
      id: true,
      status: true,
      outcome: true,
      amountCents: true,
      attempts: true,
      lastErrorCode: true,
      nextAttemptAt: true,
      deadLetteredAt: true,
      providerRefundedCents: true,
    },
  },
} satisfies Prisma.PaymentChargeSelect;

type ChargeRow = Prisma.PaymentChargeGetPayload<{ select: typeof ROW_SELECT }>;

/**
 * A CLASSE DE UMA LINHA, decidida por prioridade e não por "a primeira que
 * casar". Uma cobrança SETTLED com marcador de estorno E com a devolução
 * morta em dead-letter pertence às duas; quem lê precisa ver a mais grave, que
 * é a que já esgotou as tentativas automáticas.
 */
export function attentionOf(charge: ChargeRow): AttentionKind {
  /*
   * O STATUS decide primeiro. DISPUTED/CHARGED_BACK é o provedor afirmando
   * algo sobre o dinheiro; os marcadores abaixo são afirmações NOSSAS sobre
   * o registro. Uma cobrança cujo dinheiro saiu por força é, antes de
   * qualquer marcador velho, uma cobrança com chargeback.
   */
  if (
    charge.status === PaymentChargeStatus.DISPUTED ||
    charge.status === PaymentChargeStatus.CHARGED_BACK
  ) {
    return 'DISPUTE';
  }
  if (charge.refundIntent?.deadLetteredAt != null) return 'REFUND_DEAD_LETTER';
  const marker = charge.settleError ?? '';
  if (
    charge.terminalProtocol === 'orders' &&
    charge.refundIntent &&
    ['PENDING', 'PROCESSING', 'RETRYING'].includes(charge.refundIntent.status)
  )
    return 'REFUND_IN_FLIGHT';
  if (marker.startsWith('TERMINAL_LATE_PAYMENT'))
    return 'TERMINAL_LATE_PAYMENT';
  if (
    charge.terminalProtocol === 'orders' &&
    charge.status === 'PENDING' &&
    charge.terminalOrderStatus === 'action_required'
  )
    return 'TERMINAL_REVIEW';
  if (
    marker.startsWith(REFUND_ATTEMPT_PREFIX) ||
    marker.startsWith(REFUND_UNSETTLED_PREFIX)
  ) {
    return 'REFUND_IN_FLIGHT';
  }
  if (
    marker.startsWith(AMOUNT_MISMATCH_PREFIX) ||
    marker.startsWith(AMOUNT_UNREADABLE_PREFIX)
  ) {
    return 'AMOUNT_UNVERIFIED';
  }
  return 'SETTLE_BLOCKED';
}

export type ChargeAttentionQuery = {
  kind?: AttentionKind;
  page: number;
  limit: number;
};

export async function listChargesNeedingAttention(
  prisma: PrismaService,
  user: JwtPayload,
  query: ChargeAttentionQuery,
) {
  if (!user.branchId) {
    throw new BadRequestException('Usuário sem filial ativa.');
  }
  // A filial em constante própria: dentro do `map` das classes o TypeScript
  // perde o estreitamento que a guarda acima acabou de fazer, e o escopo de
  // uma consulta de dinheiro não pode depender de um `!` de conveniência.
  const branchId = user.branchId;
  const kinds = query.kind ? [query.kind] : [...ATTENTION_KINDS];
  /*
   * `tenantId`/`branchId` escritos NO PRÓPRIO call site de cada consulta, e
   * não herdados por uma variável de escopo: a catraca de isolamento
   * (`scripts/check-tenant-query-scoping.mjs`) lê o argumento da chamada, e
   * um escopo que só existe uma linha acima é invisível para ela — o preço da
   * indireção seria uma consulta de dinheiro sem rede de proteção contra o dia
   * em que alguém edita a variável e não a consulta.
   */
  const classes: Prisma.PaymentChargeWhereInput = {
    OR: kinds.map((kind) => whereOfKind(kind)),
  };

  const [rows, total, counts] = await Promise.all([
    prisma.paymentCharge.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        ...classes,
      },
      // Mais antiga primeiro: dinheiro preso não é fila de novidade, é fila de
      // atraso — quem está lá há mais tempo é quem o cliente já está cobrando.
      orderBy: { updatedAt: 'asc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      select: ROW_SELECT,
    }),
    prisma.paymentCharge.count({
      where: {
        tenantId: user.tenantId,
        branchId,
        ...classes,
      },
    }),
    Promise.all(
      ATTENTION_KINDS.map((kind) =>
        prisma.paymentCharge.count({
          where: {
            tenantId: user.tenantId,
            branchId,
            ...whereOfKind(kind),
          },
        }),
      ),
    ),
  ]);

  /*
   * O RESUMO POR CLASSE ignora o filtro escolhido de propósito: ele é a
   * bússola da tela. Se ele encolhesse junto com o filtro, o operador que
   * abrisse "estornos mortos" veria zero em todo o resto e concluiria que não
   * havia mais nada preso — exatamente a leitura que esta rota existe para
   * impedir.
   *
   * As contagens NÃO SE SOMAM: uma cobrança com estorno interrompido cuja
   * devolução também morreu aparece em duas. Por isso o resumo não traz
   * um "total" próprio — o total do conjunto pedido é `total`, e ele vem de
   * uma contagem única sobre o mesmo `where` da página.
   */
  const byKind = Object.fromEntries(
    ATTENTION_KINDS.map((kind, index) => [kind, counts[index] ?? 0]),
  ) as Record<AttentionKind, number>;

  return {
    data: rows.map((charge) => ({
      ...charge,
      attention: attentionOf(charge),
    })),
    total,
    page: query.page,
    limit: query.limit,
    summary: { byKind },
  };
}
