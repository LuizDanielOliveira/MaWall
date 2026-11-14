import type {
  OrderOrigin,
  Prisma,
  PublicOrderPaymentIntent,
} from '@prisma/client';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import {
  doorPaymentPolicy,
  type DoorDeclarationRow,
  type DoorPaymentCharge,
  type DoorPaymentPolicy,
  type DoorPaymentRelease,
  type DoorPaymentSettings,
} from './door-payment';
import { isChannelOrderOrigin } from '../orders/channel-origin';

/**
 * O QUE A PORTA PRECISA LER DO BANCO (Entregas V3 4.2) — as consultas, em
 * lote, que alimentam `doorPaymentView` nos tres leitores: a vista do portal
 * (`readRun`), a Central (`DeliveryDto.doorPayment`) e os comandos do motoboy
 * (sob as travas). Um lugar so para as projecoes: os tres leem as MESMAS
 * colunas, e o calculador continua sendo um so (FIN06).
 *
 * Toda consulta daqui leva `tenantId` e `branchId` literais no `where`, sem
 * `OR` — e nenhuma e por entrega: cada pergunta e UMA consulta para a lista
 * inteira.
 */

/** As colunas da declaracao que a vista e o Recolher leem. */
export const DOOR_DECLARATION_SELECT = {
  id: true,
  attemptNo: true,
  revision: true,
  outcome: true,
  reasonCode: true,
  parts: true,
  receivedCents: true,
  cashAmountCents: true,
  cashTenderedCents: true,
  changeCents: true,
  createdAt: true,
} satisfies Prisma.DeliveryDoorDeclarationSelect;

export type DoorDeclarationRecord = DoorDeclarationRow & {
  attemptNo: number;
  cashAmountCents: number;
  cashTenderedCents: number | null;
};

/**
 * A declaracao numa leitura de ENTREGA (relacao do select): a revisao mais
 * recente da tentativa mais recente. A tentativa so sobe, entao a linha de
 * cima e sempre a da tentativa atual ou de uma anterior — quem decide se ela
 * vale e `declarationOfAttempt`.
 */
export const LATEST_DOOR_DECLARATION = {
  orderBy: [{ attemptNo: 'desc' }, { revision: 'desc' }],
  take: 1,
  select: DOOR_DECLARATION_SELECT,
} as const satisfies Prisma.DeliveryOrder$doorDeclarationsArgs;

/**
 * A declaracao que vale para a TENTATIVA ATUAL — a de maior revisao dela — ou
 * nula. A de uma tentativa anterior e historia: a entrega saiu de novo, e a
 * porta de agora ainda nao disse nada.
 */
export function declarationOfAttempt<
  T extends { attemptNo: number; revision: number },
>(rows: readonly T[] | null | undefined, attemptNo: number): T | null {
  let best: T | null = null;
  for (const row of rows ?? []) {
    if (row.attemptNo !== attemptNo) continue;
    if (best === null || row.revision > best.revision) best = row;
  }
  return best;
}

/** As chaves da filial que a politica do link publico le. */
export const DOOR_POLICY_SETTINGS_SELECT = {
  publicOrderAcceptsCashOnDelivery: true,
  publicOrderAcceptsCardOnDelivery: true,
  publicOrderAcceptsPixOnDelivery: true,
  publicOrderAcceptsVoucher: true,
} satisfies Prisma.BranchSettingsSelect;

/**
 * As mesmas chaves como relacao da leitura da FILIAL que cada leitor ja faz —
 * nenhuma consulta a mais. Ausente (filial sem linha de configuracao, ou um
 * duble que nao a traz) vale como as chaves ausentes: o padrao do checkout.
 */
export const DOOR_POLICY_BRANCH_SELECT = {
  settings: { select: DOOR_POLICY_SETTINGS_SELECT },
} satisfies Prisma.BranchSelect;

/** A capability global do vale, como o checkout a resolve. */
export function doorPaymentRelease(
  read: ((key: string) => unknown) | null | undefined,
): DoorPaymentRelease {
  return {
    voucherOnDelivery: resolveReleaseCapabilitiesFrom((key) => read?.(key))
      .PUBLIC_VOUCHER_ON_DELIVERY,
  };
}

/** A origem do pedido e o vinculo do parceiro, quando ha pedido. */
export type DoorOrderFacts = {
  origin: OrderOrigin;
  channelPrepaid: boolean | null;
};

/** A politica de UMA porta, a partir do que as consultas trouxeram. */
export function policyForStop(input: {
  order: DoorOrderFacts | null | undefined;
  hasBill: boolean;
  settings: DoorPaymentSettings | null;
  release: DoorPaymentRelease;
}): DoorPaymentPolicy {
  return doorPaymentPolicy(
    input.order?.origin ?? null,
    input.settings,
    input.order && isChannelOrderOrigin(input.order.origin)
      ? { hasLocalBill: input.hasBill, prepaid: input.order.channelPrepaid }
      : null,
    input.release,
  );
}

/**
 * A intencao online sem conta e o UNICO caso em que a cobranca do ticket e a
 * prova (PAY05). So esses pedidos pagam a consulta de cobrancas.
 */
export function needsTicketCharges(
  ticket: { paymentIntent: PublicOrderPaymentIntent | null } | null | undefined,
  hasBill: boolean,
): boolean {
  return (
    !hasBill &&
    (ticket?.paymentIntent === 'PIX_ONLINE' ||
      ticket?.paymentIntent === 'CARD_ONLINE')
  );
}

export type DoorPaymentFacts = {
  orders: Map<string, DoorOrderFacts>;
  /** As cobrancas do ticket de cada pedido (so os de `chargeOrderIds`). */
  charges: Map<string, DoorPaymentCharge[]>;
  /** Todas as revisoes das entregas pedidas, da mais recente para tras. */
  declarations: Map<string, DoorDeclarationRecord[]>;
};

type DoorReader = Pick<
  Prisma.TransactionClient,
  'order' | 'paymentCharge' | 'deliveryDoorDeclaration'
>;

/**
 * AS TRES PERGUNTAS DA PORTA, uma consulta cada, em lote (as chaves da filial
 * vem na leitura da filial, `DOOR_POLICY_BRANCH_SELECT`):
 *
 *   1. a origem e o `prepaid` do vinculo de cada pedido;
 *   2. as cobrancas dos tickets SEM conta com intencao online (PAY05) — a
 *      unica consulta de cobranca da leitura;
 *   3. as declaracoes das entregas.
 *
 * Lista vazia nao consulta. Quem ja tem a origem ou as declaracoes na propria
 * leitura (o Recolher, a Central) passa a lista vazia.
 */
export async function readDoorPaymentFacts(
  client: DoorReader,
  scope: { tenantId: string; branchId: string },
  input: {
    orderIds: readonly string[];
    chargeOrderIds: readonly string[];
    deliveryIds: readonly string[];
  },
): Promise<DoorPaymentFacts> {
  const { tenantId, branchId } = scope;
  const orderIds = [...new Set(input.orderIds)];
  const chargeOrderIds = [...new Set(input.chargeOrderIds)];
  const deliveryIds = [...new Set(input.deliveryIds)];
  const [orders, charges, declarations] = await Promise.all([
    orderIds.length === 0
      ? Promise.resolve([])
      : client.order.findMany({
          where: { tenantId, branchId, id: { in: orderIds } },
          select: {
            id: true,
            origin: true,
            channelLink: { select: { prepaid: true } },
          },
        }),
    chargeOrderIds.length === 0
      ? Promise.resolve([])
      : client.paymentCharge.findMany({
          where: {
            tenantId,
            branchId,
            publicOrderTicket: { orderId: { in: chargeOrderIds } },
          },
          select: {
            status: true,
            publicOrderTicket: { select: { orderId: true } },
          },
        }),
    deliveryIds.length === 0
      ? Promise.resolve([])
      : client.deliveryDoorDeclaration.findMany({
          where: { tenantId, branchId, deliveryId: { in: deliveryIds } },
          orderBy: [{ attemptNo: 'desc' }, { revision: 'desc' }],
          select: { ...DOOR_DECLARATION_SELECT, deliveryId: true },
        }),
  ]);
  const byOrder = new Map<string, DoorOrderFacts>();
  for (const order of orders) {
    byOrder.set(order.id, {
      origin: order.origin,
      channelPrepaid: order.channelLink?.prepaid ?? null,
    });
  }
  const byTicketOrder = new Map<string, DoorPaymentCharge[]>();
  for (const charge of charges) {
    const orderId = charge.publicOrderTicket?.orderId;
    if (!orderId) continue;
    const list = byTicketOrder.get(orderId) ?? [];
    list.push({ status: charge.status });
    byTicketOrder.set(orderId, list);
  }
  const byDelivery = new Map<string, DoorDeclarationRecord[]>();
  for (const declaration of declarations) {
    const list = byDelivery.get(declaration.deliveryId) ?? [];
    list.push(declaration);
    byDelivery.set(declaration.deliveryId, list);
  }
  return {
    orders: byOrder,
    charges: byTicketOrder,
    declarations: byDelivery,
  };
}
