import type {
  BillStatus,
  DeliveryStatus,
  OrderChannel,
  OrderOrigin,
  PaymentChargeRail,
  PaymentChargeStatus,
  PaymentMethod,
  Prisma,
} from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import { loadFiscalCatalog, type FiscalCatalog } from '../fiscal-catalog';
import type {
  NfceAddress,
  NfceLine,
  NfcePayment,
  NfceRecipient,
  NfceSale,
} from './nfce-payload';
import type { NfceCardEvidence, NfcePixEvidence } from './nfce-payment-group';
import {
  decideIfoodFiscalSale,
  loadIfoodFiscalSource,
  type FiscalIfoodSource,
  type IfoodFiscalBlocker,
} from './ifood-fiscal-sale';

/**
 * A VENDA QUE VIRA NOTA (nota fiscal, passo F3): o que o banco sabe da conta,
 * lido de uma vez, e a decisao pura de QUANDO a nota sai e com O QUE.
 *
 * QUANDO (D3):
 *  - mesa e balcao: no FECHAMENTO da conta (`Bill.status = CLOSED`);
 *  - delivery: no DESPACHO (`DeliveryOrder.dispatchedAt`), porque a comida sai
 *    antes da baixa. A conta da entrega so fecha na porta, entao o despacho
 *    tem de saber como o cliente paga: o que ja entrou (Pix e cartao do link)
 *    mais o que ele DECLAROU para a porta (dinheiro, Pix na chave ou vale,
 *    `metodoDeEntrega` da caixa de entrada). Cartao na porta nao tem metodo
 *    declarado (so a maquininha sabe se e credito ou debito): essa nota espera
 *    a baixa, quando o pagamento real e registrado. O dinheiro declarado leva
 *    o troco combinado no pedido (`cashChangeCents` do link proprio);
 *  - a entrega so sai COM o CPF (ou CNPJ) do cliente: a NFC-e de entrega pede
 *    destinatario e endereco em toda UF desde 03/08/2026 (E3, E15; rejeicoes
 *    787 e 788). O CPF do checkout do link proprio fica no ticket e e relido
 *    na emissao. O "CPF na nota" dado pelo atendente tem precedencia (a nota
 *    aberta guarda); a entrega sem ele ESPERA (`AWAITS_RECIPIENT`), sem nota
 *    rejeitada;
 *  - iFood exige o snapshot fiscal versionado, identidade da loja, itens e
 *    pagamentos conferidos. Repasse liquido nunca determina o valor da nota.
 *
 * COM O QUE: as linhas da conta (produto herda os codigos da categoria, D7;
 * taxa de entrega e "outros valores" pela regra do perfil), os pagamentos
 * liquidos de estorno, com a prova do cartao e do Pix de cada um:
 *  - maquininha nao integrada (Point Mini): o comprovante vinculado
 *    (`CardMachineReceipt`), `tipo_integracao` 2;
 *  - cartao online, Smart pela API de Orders e Pix do QR dinamico: a cobranca
 *    do MaWall (`PaymentCharge`). O pagamento da conta nao aponta para a
 *    cobranca (so a nota de texto cita o id do provedor), entao o par e feito
 *    aqui pelo TRILHO e pelo VALOR, na ordem de criacao, cada cobranca uma vez.
 *
 * Funcao pura (`decideFiscalSale`) separada da leitura (`loadFiscalBillFacts`):
 * o spec prova a decisao sem banco.
 */

type Db = PrismaService | Prisma.TransactionClient;

export type FiscalScope = { tenantId: string; branchId: string };

/** A linha da conta: produto (com item de pedido) ou taxa. */
export type FiscalBillItemFact = {
  orderItemId: string | null;
  productId: string | null;
  name: string;
  quantity: number;
  totalCents: number;
};

export type FiscalPaymentFact = {
  id: string;
  method: PaymentMethod;
  amountCents: number;
  changeCents: number;
  /** Soma dos estornos deste pagamento. */
  reversedCents: number;
  billSplitId: string | null;
  createdAt: Date;
  /** O comprovante da maquininha vinculado (Point Mini), quando existe. */
  receipt: {
    provider: string;
    cardType: string;
    cardBrand: string | null;
    authorizationCode: string | null;
    acquirerReference: string | null;
  } | null;
};

export type FiscalChargeFact = {
  id: string;
  rail: PaymentChargeRail;
  status: PaymentChargeStatus;
  provider: string;
  amountCents: number;
  billSplitId: string | null;
  terminalKind: string | null;
  cardBrand: string | null;
  cardPaymentType: string | null;
  authorizationCode: string | null;
  cardAcquirerReference: string | null;
  pixEndToEndId: string | null;
  createdAt: Date;
};

export type FiscalBillFacts = {
  bill: {
    id: string;
    status: BillStatus;
    channel: OrderChannel;
    serviceFeeCents: number;
    discountCents: number;
    totalCents: number;
    closedAt: Date | null;
  };
  order: { origin: OrderOrigin; originRef?: string | null } | null;
  ifood?: FiscalIfoodSource | null;
  delivery: {
    status: DeliveryStatus;
    dispatchedAt: Date | null;
    paymentMethod: PaymentMethod | null;
  } | null;
  /**
   * O ticket do link proprio: o nome e o endereco estruturado do cliente, e
   * o troco combinado quando ele paga em dinheiro na porta.
   */
  ticket: {
    customerName: string;
    address: NfceAddress;
    cashChangeCents?: number | null;
    fiscalRecipientTaxId?: string | null;
  } | null;
  items: FiscalBillItemFact[];
  payments: FiscalPaymentFact[];
  charges: FiscalChargeFact[];
  catalog: FiscalCatalog;
};

/** O que vem do perfil fiscal para montar a venda (o emitente). */
export type FiscalSaleEmitter = NfceSale['emitter'];

export type FiscalSaleDecision =
  /** Origem sem contrato fiscal ou conta cancelada. */
  | { kind: 'OUT_OF_SCOPE'; reason: 'MARKETPLACE' | 'CANCELLED' }
  | { kind: 'BLOCKED'; reason: IfoodFiscalBlocker }
  /** Ainda nao e a hora (conta aberta, entrega na loja). */
  | {
      kind: 'NOT_DUE';
      reason:
        | 'BILL_OPEN'
        | 'NOT_DISPATCHED'
        | 'AWAITS_DOOR'
        /** Entrega sem o CPF do cliente (E3, E15): espera o "CPF na nota". */
        | 'AWAITS_RECIPIENT';
    }
  /** Nao ha venda a declarar (conta toda em cortesia, total zero). */
  | { kind: 'NOTHING_TO_ISSUE' }
  | {
      kind: 'DUE';
      /** O momento da venda: o fechamento ou o despacho. */
      saleAt: Date;
      sale: Omit<NfceSale, 'ref' | 'issuedAt'>;
    };

/** O ultimo pagamento lancado pela cobranca que liquidou (dinheiro entrou). */
const MONEY_IN_CHARGE: ReadonlySet<PaymentChargeStatus> = new Set([
  'PAID',
  'SETTLED',
  'DISPUTED',
] as PaymentChargeStatus[]);

/** O metodo declarado para a porta que pode ir na nota no despacho. */
const DECLARED_AT_DOOR: ReadonlySet<PaymentMethod> = new Set([
  'CASH',
  'PIX_EXTERNAL',
  'VOUCHER',
] as PaymentMethod[]);

/**
 * A linha da taxa que o balcao/entrega e o canal gravam. O residual do canal
 * ("Outros valores do canal") e o acrescimo do painel vao como outros valores.
 */
const DELIVERY_FEE_LINE = 'Taxa de entrega';

/** O pagamento que a cobranca do MaWall lanca (`lancamentoDoTrilho`). */
function chargeMethod(charge: FiscalChargeFact): PaymentMethod {
  if (charge.rail === 'TERMINAL') {
    return charge.terminalKind === 'debit'
      ? 'CARD_TERMINAL_DEBIT'
      : 'CARD_TERMINAL_CREDIT';
  }
  if (charge.rail === 'CARD') return 'CARD_ONLINE';
  return 'PIX_ONLINE';
}

/** `debit_card` (Mercado Pago) ou `debit` viram `debit`; o resto, o que veio. */
function onlineCardType(value: string | null): string | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  return normalized.startsWith('debit') ? 'debit' : normalized;
}

function cardFromCharge(charge: FiscalChargeFact): NfceCardEvidence {
  return {
    provider: charge.provider,
    brand: charge.cardBrand,
    cardType:
      charge.rail === 'TERMINAL'
        ? charge.terminalKind
        : onlineCardType(charge.cardPaymentType),
    authorizationCode: charge.authorizationCode,
    acquirerReference: charge.cardAcquirerReference,
  };
}

/**
 * O Pix da cobranca do MaWall com o endToEndId (`PaymentCharge.pixEndToEndId`,
 * migracao 20261016190000). ATENCAO: ate o trilho de pagamentos gravar a
 * coluna quando o Pix do Mercado Pago liquida (fora deste pacote), ela fica
 * nula em producao, e todo Pix sai NAO integrado (`tipo_integracao` 2,
 * `PIX_WITHOUT_END_TO_END`): nota certa, sem a prova que a SEFAZ cruza com o
 * PSP. A leitura aqui ja esta pronta para quando o escritor existir.
 */
function pixFromCharge(charge: FiscalChargeFact): NfcePixEvidence {
  return { provider: charge.provider, endToEndId: charge.pixEndToEndId };
}

/**
 * Os pagamentos da conta para a nota, liquidos de estorno, com a prova de
 * cada um. A cobranca do MaWall pareia com o pagamento do mesmo trilho, do
 * mesmo valor (bruto, antes do estorno) e da mesma divisao, cada uma uma vez.
 */
export function fiscalPayments(
  payments: readonly FiscalPaymentFact[],
  charges: readonly FiscalChargeFact[],
): NfcePayment[] {
  const free = charges
    .filter((charge) => MONEY_IN_CHARGE.has(charge.status))
    .sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    );
  const used = new Set<string>();
  const ordered = [...payments].sort(
    (a, b) =>
      a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
  return ordered.map((payment) => {
    const amountCents = Math.max(
      payment.amountCents - payment.reversedCents,
      0,
    );
    const base: NfcePayment = {
      method: payment.method,
      amountCents,
      ...(payment.method === 'CASH' &&
      amountCents > 0 &&
      payment.changeCents > 0
        ? { changeCents: payment.changeCents }
        : {}),
    };
    if (payment.receipt) {
      return {
        ...base,
        card: {
          provider: payment.receipt.provider,
          brand: payment.receipt.cardBrand,
          cardType: payment.receipt.cardType,
          authorizationCode: payment.receipt.authorizationCode,
          acquirerReference: payment.receipt.acquirerReference,
        },
      };
    }
    const charge = free.find(
      (candidate) =>
        !used.has(candidate.id) &&
        chargeMethod(candidate) === payment.method &&
        candidate.amountCents === payment.amountCents &&
        candidate.billSplitId === payment.billSplitId,
    );
    if (!charge) return base;
    used.add(charge.id);
    return payment.method === 'PIX_ONLINE'
      ? { ...base, pix: pixFromCharge(charge) }
      : { ...base, card: cardFromCharge(charge) };
  });
}

/** As linhas da conta para a nota (produto com codigos, taxa, residual). */
export function fiscalLines(
  items: readonly FiscalBillItemFact[],
  catalog: FiscalCatalog,
): NfceLine[] {
  const products = new Map(catalog.products.map((row) => [row.id, row]));
  const categories = new Map(catalog.categories.map((row) => [row.id, row]));
  return items.map((item): NfceLine => {
    if (!item.orderItemId || !item.productId) {
      /*
       * SO A TAXA E TAXA (11/11/2026). O acrescimo do painel ("Embalagem",
       * `order-adjustments.ts`) tambem e linha sem item; antes caia aqui como
       * DELIVERY_FEE e saia na NFC-e como "TAXA DE ENTREGA" num pedido de
       * balcao. Linha sem item que nao e a taxa vai como outros valores.
       */
      return {
        kind:
          item.name.trim() === DELIVERY_FEE_LINE ? 'DELIVERY_FEE' : 'RESIDUAL',
        description: item.name,
        totalCents: item.totalCents,
      };
    }
    const product = products.get(item.productId) ?? null;
    const category = product?.categoryId
      ? (categories.get(product.categoryId) ?? null)
      : null;
    return {
      kind: 'PRODUCT',
      productId: item.productId,
      sku: product?.sku ?? null,
      description: item.name,
      quantity: item.quantity,
      totalCents: item.totalCents,
      productCodes: product?.codes ?? null,
      categoryCodes: category?.codes ?? null,
    };
  });
}

function netCovered(payments: readonly NfcePayment[]): number {
  return payments
    .filter((payment) => payment.method !== 'PENDING')
    .reduce((acc, payment) => acc + payment.amountCents, 0);
}

/**
 * QUANDO e COM O QUE a nota da conta sai. `recipientTaxId` e o CPF/CNPJ que
 * alguem ja deu para esta conta (a nota aberta guarda); na entrega ele e
 * obrigatorio, e sem ele a entrega espera (`AWAITS_RECIPIENT`).
 */
export function decideFiscalSale(
  facts: FiscalBillFacts,
  emitter: FiscalSaleEmitter,
  recipientTaxId: string | null,
): FiscalSaleDecision {
  const { bill } = facts;
  if (bill.status === 'CANCELLED') {
    return { kind: 'OUT_OF_SCOPE', reason: 'CANCELLED' };
  }
  const origin = facts.order?.origin ?? 'INTERNAL';
  if (origin === 'IFOOD') {
    return decideIfoodFiscalSale(
      facts,
      emitter,
      recipientTaxId,
      fiscalLines(facts.items, facts.catalog),
    );
  }
  if (origin === 'NINETYNINE_FOOD') {
    // A 99Food ainda nao tem contrato fiscal aqui. O fiscal do marketplace e
    // intermediado pelo CNPJ do parceiro, e so o do iFood esta implementado:
    // emitir uma nota comum para esta venda declararia ao Fisco uma operacao
    // direta que nao aconteceu. Fora de escopo, em voz alta.
    return { kind: 'OUT_OF_SCOPE', reason: 'MARKETPLACE' };
  }
  if (facts.payments.some((payment) => payment.method === 'CHANNEL_PREPAID')) {
    return { kind: 'OUT_OF_SCOPE', reason: 'MARKETPLACE' };
  }

  const payments = fiscalPayments(facts.payments, facts.charges);
  const delivery = bill.channel === 'DELIVERY' ? facts.delivery : null;
  let saleAt: Date;
  if (bill.status === 'CLOSED') {
    // Conta fechada e venda feita, em qualquer canal. Na entrega que fechou
    // sem passar pelo despacho, o momento da venda e o fechamento.
    saleAt = delivery?.dispatchedAt ?? bill.closedAt ?? new Date(0);
  } else if (delivery && delivery.status !== 'CANCELLED') {
    if (!delivery.dispatchedAt)
      return { kind: 'NOT_DUE', reason: 'NOT_DISPATCHED' };
    const remaining = bill.totalCents - netCovered(payments);
    if (remaining > 0) {
      // O que falta e o que o cliente paga na porta: so vai na nota agora se
      // ele DECLAROU como (dinheiro, Pix na chave, vale).
      if (
        !delivery.paymentMethod ||
        !DECLARED_AT_DOOR.has(delivery.paymentMethod)
      ) {
        return { kind: 'NOT_DUE', reason: 'AWAITS_DOOR' };
      }
      // O dinheiro na porta leva o troco combinado no pedido: a nota mostra
      // o valor entregue e o troco (`valor_troco`), como no caixa.
      const change =
        delivery.paymentMethod === 'CASH'
          ? Math.max(facts.ticket?.cashChangeCents ?? 0, 0)
          : 0;
      payments.push({
        method: delivery.paymentMethod,
        amountCents: remaining,
        ...(change > 0 ? { changeCents: change } : {}),
      });
    }
    saleAt = delivery.dispatchedAt;
  } else {
    return { kind: 'NOT_DUE', reason: 'BILL_OPEN' };
  }
  if (bill.totalCents <= 0) return { kind: 'NOTHING_TO_ISSUE' };

  const channel = bill.channel;
  if (channel === 'DELIVERY' && !recipientTaxId) {
    return { kind: 'NOT_DUE', reason: 'AWAITS_RECIPIENT' };
  }
  const recipient: NfceRecipient | null = recipientTaxId
    ? {
        taxId: recipientTaxId,
        name: facts.ticket?.customerName ?? null,
        address:
          channel === 'DELIVERY' ? (facts.ticket?.address ?? null) : null,
      }
    : null;

  return {
    kind: 'DUE',
    saleAt,
    sale: {
      channel,
      origin,
      emitter,
      lines: fiscalLines(facts.items, facts.catalog),
      serviceFeeCents: bill.serviceFeeCents,
      discountCents: bill.discountCents,
      payments,
      recipient,
    },
  };
}

/**
 * LE A CONTA para a nota. Toda consulta leva o tenant E a filial: a conta de
 * outra filial nao existe para esta. `null` quando a conta nao existe aqui.
 */
export async function loadFiscalBillFacts(
  db: Db,
  scope: FiscalScope,
  billId: string,
): Promise<FiscalBillFacts | null> {
  const bill = await db.bill.findFirst({
    where: { id: billId, tenantId: scope.tenantId, branchId: scope.branchId },
    select: {
      id: true,
      status: true,
      channel: true,
      serviceFeeCents: true,
      discountCents: true,
      totalCents: true,
      closedAt: true,
      orderId: true,
    },
  });
  if (!bill) return null;

  const [order, delivery, ticket, items, payments, charges] = await Promise.all(
    [
      bill.orderId
        ? db.order.findFirst({
            where: {
              id: bill.orderId,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
            },
            select: { origin: true, originRef: true },
          })
        : null,
      bill.orderId
        ? db.deliveryOrder.findFirst({
            where: {
              orderId: bill.orderId,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
            },
            select: { status: true, dispatchedAt: true, paymentMethod: true },
          })
        : null,
      bill.orderId
        ? db.publicOrderTicket.findFirst({
            where: {
              orderId: bill.orderId,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
            },
            select: {
              customerName: true,
              addressStreet: true,
              addressNumber: true,
              addressComplement: true,
              addressDistrict: true,
              addressCity: true,
              addressState: true,
              addressPostalCode: true,
              cashChangeCents: true,
              fiscalRecipientTaxId: true,
            },
          })
        : null,
      db.billItem.findMany({
        where: {
          billId: bill.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: {
          orderItemId: true,
          nameSnapshot: true,
          quantity: true,
          totalCents: true,
          orderItem: { select: { productId: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      db.externalPaymentRecord.findMany({
        where: {
          billId: bill.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: {
          id: true,
          method: true,
          amountCents: true,
          changeCents: true,
          billSplitId: true,
          createdAt: true,
          reversals: { select: { amountCents: true } },
          cardMachineReceipt: {
            select: {
              provider: true,
              cardType: true,
              cardBrand: true,
              authorizationCode: true,
              acquirerReference: true,
            },
          },
        },
      }),
      db.paymentCharge.findMany({
        where: {
          billId: bill.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: {
          id: true,
          rail: true,
          status: true,
          provider: true,
          amountCents: true,
          billSplitId: true,
          terminalKind: true,
          cardBrand: true,
          cardPaymentType: true,
          authorizationCode: true,
          cardAcquirerReference: true,
          pixEndToEndId: true,
          createdAt: true,
        },
      }),
    ],
  );

  const productIds = [
    ...new Set(
      items
        .map((item) => item.orderItem?.productId ?? null)
        .filter((id): id is string => id !== null),
    ),
  ];
  const catalog = await loadFiscalCatalog(db, scope, { productIds });
  const ifood =
    order?.origin === 'IFOOD' && bill.orderId
      ? await loadIfoodFiscalSource(db, scope, bill.orderId)
      : null;

  return {
    bill: {
      id: bill.id,
      status: bill.status,
      channel: bill.channel,
      serviceFeeCents: bill.serviceFeeCents,
      discountCents: bill.discountCents,
      totalCents: bill.totalCents,
      closedAt: bill.closedAt,
    },
    order: order ? { origin: order.origin, originRef: order.originRef } : null,
    ifood,
    delivery,
    ticket: ticket
      ? {
          customerName: ticket.customerName,
          address: {
            street: ticket.addressStreet,
            number: ticket.addressNumber,
            complement: ticket.addressComplement,
            district: ticket.addressDistrict,
            cityName: ticket.addressCity,
            state: ticket.addressState,
            postalCode: ticket.addressPostalCode,
          },
          cashChangeCents: ticket.cashChangeCents,
          fiscalRecipientTaxId: ticket.fiscalRecipientTaxId,
        }
      : null,
    items: items.map((item) => ({
      orderItemId: item.orderItemId,
      productId: item.orderItem?.productId ?? null,
      name: item.nameSnapshot,
      quantity: item.quantity,
      totalCents: item.totalCents,
    })),
    payments: payments.map((payment) => ({
      id: payment.id,
      method: payment.method,
      amountCents: payment.amountCents,
      changeCents: payment.changeCents,
      reversedCents: payment.reversals.reduce(
        (acc, reversal) => acc + reversal.amountCents,
        0,
      ),
      billSplitId: payment.billSplitId,
      createdAt: payment.createdAt,
      receipt: payment.cardMachineReceipt,
    })),
    charges,
    catalog,
  };
}
