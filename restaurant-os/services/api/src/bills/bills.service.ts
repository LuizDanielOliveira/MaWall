import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  IdempotencyKeyStatus,
  KitchenTicketStatus,
  OrderStatus,
  PaymentMethod,
  PaymentReversalKind,
  Prisma,
  RefundIntentStatus,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { formatMoney } from '@restaurant-os/money-core';
import {
  receiptDeclarationSelect,
  receiptConflict,
  validateReceiptConfirmationWithin,
} from './receipt-declaration-state';
import { receivedCents, withReceivedSplitState } from './received-payment';
import {
  assertPaymentReservationCapacity,
  LIVE_PAYMENT_CHARGE_STATUSES,
  pendingReceiptCentsWithin,
  reservedPaymentCentsWithin,
} from '../payments/payment-target-reservations';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId, withAuditSubject } from '../auth/effective-actor';
import { AuditLogService } from '../audit/audit.service';
import {
  type AiActionLease,
  lockCurrentAiActionLease,
  markAiActionEffectCommitted,
} from '../database/ai-action-lease';
import { PrismaService } from '../database/prisma.service';
import {
  lockBillForUpdate,
  lockCashRegisterForUpdate,
  lockDeliveryForUpdate,
  lockOpenCashRegisterForPayment,
  lockRestaurantTableForUpdate,
} from '../database/transaction-locks';
import { RealtimeService } from '../realtime/realtime.service';
import { billRealtimeRef } from '../realtime/realtime-refs';
import { ORDER_ITEM_OMIT, ORDER_PRODUCT_OMIT } from '../orders/order-read-omit';
import {
  entriesInMenuOrder,
  MENU_ORDER_MODIFIERS,
  MENU_ORDER_PRODUCT_INCLUDE,
} from '../orders/order-item-modifiers-menu-order';
import { SettingsService } from '../settings/settings.service';
import { StockService } from '../inventory/stock.service';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import {
  CASH_REGISTER_REQUIRED,
  resolvePaymentDestination,
} from './payment-destination';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { requireIdempotencyKey } from '../domain-events/idempotency-key';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import { assertBillTotalCoversPaid } from './bill-financial-floor';
import {
  billNeedsHouseServicePercent,
  billServiceFeeCents,
} from './bill-service-fee';
import { billItemsCents } from './bill-discount-floor';
import { ApplyDiscountDto } from './dto/apply-discount.dto';
import { AdjustServiceDto } from './dto/adjust-service.dto';
import type { Approver } from '../auth/approval-grant.service';
import {
  checkBranchDiscountLimit,
  discountApprovalRefusal,
  normalizeAdjustmentReason,
  type DiscountLimitCheck,
} from '../orders/order-adjustments';
import { BillQueryDto, BillScope, BillSortMode } from './dto/bill-query.dto';
import { CloseBillDto } from './dto/close-bill.dto';
import { RegisterPaymentDto } from './dto/register-payment.dto';
import { ReversePaymentDto } from './dto/reverse-payment.dto';
import { RequestPaymentDto } from './dto/request-payment.dto';
import { BillSplitInputMode, type SplitBillDto } from './dto/split-bill.dto';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { DELIVERY_WITHOUT_DOOR_CODE } from '../delivery/delivery-door-code';
import { OrderAmendService } from '../orders/order-amend.service';
import { BillEventType } from './bill-events';
import { isChannelOrderOrigin } from '../orders/channel-origin';

/**
 * DEVOLUCAO EM CURSO (12/11/2026, revisao do #523). A entrega cancelada com
 * Pix integrado abre a devolucao na PROPRIA transacao do cancelamento
 * (`createForPaidDeliveryWithin`); ate ela terminar, o dinheiro ainda esta no
 * meio do caminho. `DEAD_LETTER` conta como em curso: ninguem devolveu nada e
 * um humano ainda vai tentar de novo.
 */
const REFUND_IN_PROGRESS_STATUSES: RefundIntentStatus[] = [
  RefundIntentStatus.PENDING,
  RefundIntentStatus.PROCESSING,
  RefundIntentStatus.RETRYING,
  RefundIntentStatus.DEAD_LETTER,
];

/** O "fechar sem receber": a conta, o pedido dela e o motivo. */
type VoidScope = {
  user: JwtPayload;
  branchId: string;
  billId: string;
  orderId: string;
  reason: string;
};

const voidOrderSelect = {
  status: true,
  origin: true,
  items: { select: { status: true, kitchenStationId: true } },
} satisfies Prisma.OrderSelect;

/**
 * O QUE O "FECHAR SEM RECEBER" FAZ COM O PEDIDO (revisao do #523), NESTA
 * ORDEM — e a ordem e a regra:
 * 1. `CANCELLED`: ja cancelado, com a conta ainda aberta — so a conta cai;
 * 2. `DELIVERED` pelo status do PEDIDO (inclusive do iFood terminal) — so a
 *    conta cai, pedido e estoque ficam;
 * 3. `CHANNEL`: pedido do iFood ainda VIVO — recusa, cancela-se pelo iFood,
 *    tenha ou nao item entregue (cancelar itens dele aqui seria cancelar
 *    localmente uma venda que o parceiro ainda considera viva);
 * 4. `DELIVERED` por ITEM (misto: algum item com praca entregue; o item sem
 *    praca nasce entregue no balcao e nao conta) — os nao entregues saem e a
 *    conta cai;
 * 5. `CANCEL`: cancela pela porta do cancelamento do pedido.
 */
function voidOrderMode(order: {
  status: OrderStatus;
  origin: string;
  items: Array<{ status: string; kitchenStationId: string | null }>;
}): 'CANCELLED' | 'DELIVERED' | 'CHANNEL' | 'CANCEL' {
  if (order.status === OrderStatus.CANCELLED) return 'CANCELLED';
  if (order.status === OrderStatus.DELIVERED) return 'DELIVERED';
  if (isChannelOrderOrigin(order.origin)) return 'CHANNEL';
  if (
    order.items.some(
      (item) => item.kitchenStationId !== null && item.status === 'DELIVERED',
    )
  ) {
    return 'DELIVERED';
  }
  return 'CANCEL';
}

/**
 * Sentinela so para quem constroi o servico por posicao (specs). Em producao
 * o container INJETA o `OrderAmendService` — sem `@Optional()`: ligacao
 * quebrada derruba o boot, em vez de virar 503 no caixa.
 */
const ORDER_CANCELLATION_NOT_WIRED = {
  cancel: () => {
    throw new ServiceUnavailableException({
      code: 'ORDER_CANCELLATION_UNAVAILABLE',
      message: 'Cancelamento do pedido indisponível.',
    });
  },
} as unknown as OrderAmendService;

function billChangedWhileVoiding() {
  return new ConflictException({
    code: 'BILL_HAS_PAYMENT',
    message: 'A conta mudou enquanto era fechada. Atualize e tente novamente.',
  });
}

function deliveryNotCancelled() {
  return new ConflictException({
    code: 'DELIVERY_NOT_CANCELLED',
    message:
      'A entrega desta conta não está cancelada. Receba o pagamento normalmente.',
  });
}

/** Motivo do cancelamento do pedido quando o caixa nao escreve um. */
const VOID_CANCELLED_DELIVERY_REASON =
  'Entrega cancelada: conta fechada sem receber';

const PERMANENT_PAYMENT_IDEMPOTENCY_EXPIRY = new Date(
  '9999-12-31T23:59:59.999Z',
);

/**
 * Escopo do journal escrito pelo caminho LEGADO (`IdempotencyService.run`), que
 * nao particiona por filial. O caminho HTTP real usa o kernel transacional e
 * recebe o escopo verdadeiro pelo contexto do comando — nunca por esta
 * constante.
 */
const LEGACY_PAYMENT_COMMAND_SCOPE = MONEY_COMMAND_SCOPES.legacyRegisterPayment;

/**
 * Identidade da linha de journal que o registro de pagamento esta executando.
 *
 * `scope` e o nome REAL gravado (o kernel particiona por filial) e `finalizedBy`
 * diz QUEM conclui a linha. Os dois vinham hardcoded aqui e os dois estavam
 * errados no caminho HTTP: o escopo derrubava o comando antes do efeito com 409
 * `IDEMPOTENCY_COMMAND_NOT_EXECUTABLE`, e a conclusao pelo dominio roubaria a
 * cerca do kernel (`IDEMPOTENCY_FENCE_LOST`) depois do efeito.
 */
type PaymentCommandJournal = {
  scope: string;
  finalizedBy: 'DOMAIN' | 'KERNEL';
};

const LEGACY_PAYMENT_COMMAND_JOURNAL: PaymentCommandJournal = {
  scope: LEGACY_PAYMENT_COMMAND_SCOPE,
  finalizedBy: 'DOMAIN',
};

type BillSplitPlan = {
  name: string;
  totalCents: number;
  items: Array<{
    billItemId: string;
    quantity: number;
    totalCents: number;
  }>;
};

const paymentMethodSearchTerms: Record<PaymentMethod, string[]> = {
  CASH: ['cash', 'dinheiro'],
  // 'maquininha' entra nos DOIS de aparelho — nestes e nos dois de terminal la
  // embaixo. Deixa-la so nos novos faria a busca por "maquininha" devolver
  // apenas as vendas cobradas pelo sistema e esconder as digitadas na
  // maquininha de outra adquirente, que e o oposto do que o operador espera de
  // uma palavra generica.
  CREDIT_MACHINE: [
    'credit_machine',
    'credito',
    'cartao credito',
    'maquininha',
    'maquineta',
  ],
  DEBIT_MACHINE: [
    'debit_machine',
    'debito',
    'cartao debito',
    'maquininha',
    'maquineta',
  ],
  PIX_EXTERNAL: ['pix_external', 'pix'],
  VOUCHER: ['voucher', 'vale'],
  COURTESY: ['courtesy', 'cortesia'],
  PENDING: ['pending', 'pendente'],
  // Quem procura por esse pagamento nao pensa "channel prepaid": pensa "ja
  // pagou no iFood". Os termos sao os que o operador digita de verdade.
  CHANNEL_PREPAID: [
    'channel_prepaid',
    'pago no app',
    'pre-pago',
    'prepago',
    'marketplace',
    'ifood',
  ],
  // 'pix' esta aqui DE PROPOSITO, repetido de `PIX_EXTERNAL`: quem procura um
  // pagamento nao sabe por qual trilho ele entrou — sabe que foi Pix. Buscar
  // "pix" tem de achar os dois; quem quiser separar digita "pix online" ou
  // "gateway".
  PIX_ONLINE: [
    'pix_online',
    'pix',
    'pix online',
    'pix do link',
    'gateway',
    'pagseguro',
    'pagbank',
  ],
  // Mesma regra do Pix: 'cartao'/'credito'/'debito' aparecem repetidos dos
  // metodos de maquininha porque quem procura um pagamento lembra do plastico,
  // nao do trilho. Buscar "cartao" tem de achar os tres; quem quiser separar
  // digita "cartao online", "gateway" ou "pagseguro".
  CARD_ONLINE: [
    'card_online',
    'cartao',
    'cartao online',
    'cartao do link',
    'credito',
    'debito',
    'gateway',
    'pagseguro',
    'pagbank',
  ],
  // Mesma regra dos dois acima, com uma diferenca que importa: aqui o plastico
  // ENCOSTOU num aparelho, entao 'maquininha' e o termo repetido de
  // `CREDIT_MACHINE`/`DEBIT_MACHINE` — o operador que procura essa venda lembra
  // do aparelho, nao de quem cobrou. Quem precisa separar os dois trilhos de
  // maquininha digita "point", "mercado pago" ou "tef"; nenhum deles aparece
  // nos metodos antigos, e nenhum termo de link ("cartao do link", "pagseguro")
  // aparece aqui.
  CARD_TERMINAL_CREDIT: [
    'card_terminal_credit',
    'cartao',
    'credito',
    'cartao credito',
    'maquininha',
    'maquineta',
    'point',
    'mercado pago',
    'mercadopago',
    'tef',
  ],
  CARD_TERMINAL_DEBIT: [
    'card_terminal_debit',
    'cartao',
    'debito',
    'cartao debito',
    'maquininha',
    'maquineta',
    'point',
    'mercado pago',
    'mercadopago',
    'tef',
  ],
};

/**
 * Recusa de regra de negocio COM codigo. A tela traduz pelo `code`; a frase
 * continua em `message` para log e spec. Antes, o painel casava a frase por
 * SUBSTRING ("ja fechada", "producao") e qualquer mudanca de texto aqui
 * derrubava a traducao sem aviso.
 */
function recusa(code: string, message: string) {
  return new BadRequestException({ statusCode: 400, code, message });
}

/*
 * AS DUAS METADES DE UMA CONTA, NOMEADAS.
 *
 * `OWED_STATUSES` e exatamente o conjunto que compoe o saldo devido em
 * `outstanding()`. `UNFINISHED_STATUSES` acrescenta PAID: o dinheiro entrou,
 * mas a conta ainda segura a sessao e alguem precisa fechar. Sao listas
 * separadas de proposito — confundi-las faria a fila e o numero do topo
 * contarem historias diferentes.
 */
const OWED_STATUSES = [
  BillStatus.OPEN,
  BillStatus.PAYMENT_REQUESTED,
  BillStatus.PARTIALLY_PAID,
] as const;

const UNFINISHED_STATUSES = [...OWED_STATUSES, BillStatus.PAID] as const;

const FINISHED_STATUSES = [BillStatus.CLOSED, BillStatus.CANCELLED] as const;

function statusesForScope(scope: BillScope): BillStatus[] {
  return scope === BillScope.CLOSED
    ? [...FINISHED_STATUSES]
    : [...UNFINISHED_STATUSES];
}

@Injectable()
export class BillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly settingsService: SettingsService,
    private readonly stockService: StockService,
    private readonly cashWalletService: CashWalletService,
    private readonly domainEventsService: DomainEventsService = NOOP_DOMAIN_EVENTS,
    @Optional()
    private readonly idempotencyService?: IdempotencyService,
    @Optional() private readonly config?: ConfigService,
    private readonly orderCancellation: OrderAmendService = ORDER_CANCELLATION_NOT_WIRED,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  /**
   * Saldo devido a filial AGORA: soma do que resta em toda conta aberta,
   * solicitada ou parcialmente paga — sem janela de data e sem teto de pagina.
   *
   * Existe porque o painel de contas derivava "Em aberto" da lista do periodo
   * (`createdAt >= hoje`, `limit: 200`): uma comanda aberta anteontem e ainda
   * nao paga ficava fora da soma, e o numero afirmava menos do que se devia.
   * Saldo nao e recorte de periodo; ele vem inteiro, do servidor.
   *
   * `overpaidCents` separa o caso que o cliente antes zerava com `max(0, ·)`:
   * conta com pago acima do total (estorno mal aplicado, correcao manual) e
   * dinheiro A DEVOLVER, nao "resta zero".
   */
  async outstanding(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const bills = await this.prisma.bill.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: { in: [...OWED_STATUSES] },
      },
      select: { status: true, totalCents: true, paidCents: true },
    });

    const counts = { open: 0, paymentRequested: 0, partiallyPaid: 0 };
    let owedCents = 0;
    let overpaidCents = 0;
    for (const bill of bills) {
      if (bill.status === BillStatus.OPEN) counts.open += 1;
      else if (bill.status === BillStatus.PAYMENT_REQUESTED) {
        counts.paymentRequested += 1;
      } else counts.partiallyPaid += 1;

      const remaining = bill.totalCents - bill.paidCents;
      if (remaining >= 0) owedCents += remaining;
      else overpaidCents += -remaining;
    }

    return {
      owedCents,
      overpaidCents,
      counts,
      measuredAt: new Date().toISOString(),
    };
  }

  async findAll(user: JwtPayload, query: BillQueryDto = new BillQueryDto()) {
    const branchId = this.getBranchId(user);
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const search = query.search?.trim();
    const normalizedSearch = search
      ?.normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const paymentMethods = search
      ? Object.values(PaymentMethod).filter((method) =>
          paymentMethodSearchTerms[method].some((term) =>
            term.includes(normalizedSearch ?? ''),
          ),
        )
      : [];
    const where: Prisma.BillWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.tableSessionId ? { tableSessionId: query.tableSessionId } : {}),
      ...(query.tableId
        ? {
            session: {
              tableId: query.tableId,
            },
          }
        : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
      /*
       * A JANELA DE FECHAMENTO E SEPARADA DA DE ABERTURA, E NAO SUBSTITUI.
       *
       * Quem pergunta "quanto entrou hoje" quer `closedAt`; quem pergunta "o
       * que abriu hoje" quer `createdAt`. Eram a mesma janela, e por isso o
       * painel rotulava "fechadas no periodo" uma contagem de contas ABERTAS
       * no periodo. As duas convivem: passar as duas e legitimo (aberta E
       * fechada dentro da janela), e passar so uma responde so aquela
       * pergunta.
       */
      ...(query.closedFrom || query.closedTo
        ? {
            closedAt: {
              ...(query.closedFrom ? { gte: new Date(query.closedFrom) } : {}),
              ...(query.closedTo ? { lte: new Date(query.closedTo) } : {}),
            },
          }
        : {}),
      /*
       * `status` explicito manda. `scope` so preenche o silencio, para nenhum
       * chamador de hoje mudar de comportamento.
       */
      ...(query.scope && !query.status
        ? { status: { in: statusesForScope(query.scope) } }
        : {}),
      ...(search
        ? {
            OR: [
              {
                id: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                tableSessionId: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                session: {
                  table: {
                    OR: [
                      {
                        code: {
                          contains: search,
                          mode: 'insensitive',
                        },
                      },
                      {
                        name: {
                          contains: search,
                          mode: 'insensitive',
                        },
                      },
                    ],
                  },
                },
              },
              {
                order: {
                  OR: [
                    { code: { contains: search, mode: 'insensitive' } },
                    { customerName: { contains: search, mode: 'insensitive' } },
                    {
                      customerPhone: { contains: search, mode: 'insensitive' },
                    },
                    {
                      delivery: {
                        addressLine: { contains: search, mode: 'insensitive' },
                      },
                    },
                  ],
                },
              },
              ...(paymentMethods.length > 0
                ? [
                    {
                      payments: {
                        some: {
                          method: {
                            in: paymentMethods,
                          },
                        },
                      },
                    } satisfies Prisma.BillWhereInput,
                  ]
                : []),
            ],
          }
        : {}),
    };

    if (query.sort === BillSortMode.REMAINING) {
      const [summaries, total] = await this.prisma.$transaction([
        this.prisma.bill.findMany({
          where,
          select: {
            id: true,
            totalCents: true,
            paidCents: true,
            createdAt: true,
          },
        }),
        this.prisma.bill.count({ where }),
      ]);
      const pageIds = summaries
        .sort(
          (a, b) =>
            b.totalCents - b.paidCents - (a.totalCents - a.paidCents) ||
            b.createdAt.getTime() - a.createdAt.getTime(),
        )
        .slice((page - 1) * limit, page * limit)
        .map((bill) => bill.id);
      const records = await this.prisma.bill.findMany({
        where: { id: { in: pageIds } },
        include: this.billReadInclude(),
      });
      const recordById = new Map(
        records.map((bill) => [bill.id, entriesInMenuOrder(bill)]),
      );

      return {
        data: pageIds
          .map((id) => recordById.get(id))
          .filter((bill): bill is NonNullable<typeof bill> => Boolean(bill))
          .map(withReceivedSplitState),
        total,
        page,
        limit,
      };
    }

    const orderBy: Prisma.BillOrderByWithRelationInput[] =
      query.sort === BillSortMode.OLDEST
        ? [{ createdAt: 'asc' }]
        : query.sort === BillSortMode.HIGHEST
          ? [{ totalCents: 'desc' }, { createdAt: 'desc' }]
          : query.sort === BillSortMode.LOWEST
            ? [{ totalCents: 'asc' }, { createdAt: 'desc' }]
            : query.sort === BillSortMode.TABLE
              ? [{ session: { table: { code: 'asc' } } }, { createdAt: 'desc' }]
              : query.sort === BillSortMode.STATUS
                ? [{ status: 'asc' }, { createdAt: 'desc' }]
                : [{ createdAt: 'desc' }];

    const [data, total] = await this.prisma.$transaction([
      this.prisma.bill.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        include: this.billReadInclude(),
      }),
      this.prisma.bill.count({ where }),
    ]);

    return {
      data: data.map((bill) =>
        withReceivedSplitState(entriesInMenuOrder(bill)),
      ),
      total,
      page,
      limit,
    };
  }

  async findBySession(user: JwtPayload, tableSessionId: string) {
    const branchId = this.getBranchId(user);

    const bill = await this.prisma.bill.findFirst({
      where: {
        tableSessionId,
        tenantId: user.tenantId,
        branchId,
      },
      include: this.billReadInclude(),
    });

    if (!bill) {
      throw new NotFoundException('Conta não encontrada');
    }

    return withReceivedSplitState(entriesInMenuOrder(bill));
  }

  async findOne(user: JwtPayload, billId: string) {
    const branchId = this.getBranchId(user);

    const bill = await this.prisma.bill.findFirst({
      where: {
        id: billId,
        tenantId: user.tenantId,
        branchId,
      },
      include: this.billReadInclude(),
    });

    if (!bill) {
      throw new NotFoundException('Conta não encontrada');
    }

    return withReceivedSplitState(entriesInMenuOrder(bill));
  }

  async recalculateBySession(user: JwtPayload, tableSessionId: string) {
    const branchId = this.getBranchId(user);

    const bill = await this.prisma.bill.findFirst({
      where: {
        tableSessionId,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!bill) {
      throw new NotFoundException('Conta não encontrada');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.recalculateBill(tx, bill.id, user.tenantId, branchId);
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      tableSessionId,
      'bill.updated',
      {
        bill: billRealtimeRef(fullBill),
      },
    );

    return fullBill;
  }

  async requestPayment(
    user: JwtPayload,
    billId: string,
    dto: RequestPaymentDto,
    actionLease?: AiActionLease,
  ) {
    const branchId = this.getBranchId(user);

    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw recusa('BILL_CANCELLED', 'Conta cancelada');
    }

    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw recusa('BILL_ALREADY_CLOSED', 'Conta já fechada');
    }

    if (bill.status !== BillStatus.OPEN) {
      throw new BadRequestException('A conta já foi solicitada');
    }

    if (!bill.session || !bill.tableSessionId) {
      throw new BadRequestException(
        'A conta deste canal já nasce em recebimento.',
      );
    }

    const session = bill.session;
    const tableSessionId = bill.tableSessionId;

    const draftOrder = await this.prisma.order.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        tableSessionId,
        status: OrderStatus.DRAFT,
      },
      select: {
        id: true,
      },
    });

    if (draftOrder) {
      throw recusa(
        'BILL_DRAFT_ORDER',
        'Existe um pedido em rascunho. Envie ou resolva o pedido antes de solicitar a conta.',
      );
    }

    // Config da filial: bloquear solicitar conta com produção pendente, se exigido.
    const billSettings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    if (billSettings.blockBillRequestWithPendingProduction) {
      const pendingProduction = await this.prisma.kitchenTicket.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          status: {
            in: [
              KitchenTicketStatus.OPEN,
              KitchenTicketStatus.IN_PREPARATION,
              KitchenTicketStatus.READY,
            ],
          },
          order: {
            tableSessionId,
          },
        },
        select: {
          id: true,
        },
      });

      if (pendingProduction) {
        throw recusa(
          'BILL_PENDING_PRODUCTION',
          'Existem itens em produção ou aguardando entrega. Finalize a produção antes de solicitar a conta.',
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      if (
        actionLease &&
        !(await lockCurrentAiActionLease(
          tx,
          { tenantId: user.tenantId, branchId },
          actionLease,
        ))
      ) {
        throw new ConflictException(
          'A tentativa da ação de IA expirou ou foi substituída.',
        );
      }

      const recalculated = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );
      if (recalculated.status !== BillStatus.OPEN) {
        throw new BadRequestException('A conta já foi solicitada');
      }

      const lockedTable = await lockRestaurantTableForUpdate(
        tx,
        user.tenantId,
        branchId,
        session.tableId,
      );
      if (!lockedTable) {
        throw new ConflictException(
          'A mesa mudou enquanto a conta era solicitada. Atualize e tente novamente.',
        );
      }

      const currentSession = await tx.tableSession.findFirst({
        where: {
          id: tableSessionId,
          tenantId: user.tenantId,
          branchId,
        },
        include: {
          table: true,
          bill: {
            select: { id: true },
          },
        },
      });
      if (
        !currentSession ||
        currentSession.status !== TableSessionStatus.OPEN ||
        currentSession.tableId !== session.tableId ||
        currentSession.table.currentSessionId !== tableSessionId ||
        currentSession.bill?.id !== bill.id ||
        recalculated.tableSessionId !== tableSessionId
      ) {
        throw new ConflictException(
          'O atendimento mudou enquanto a conta era solicitada. Atualize e tente novamente.',
        );
      }

      const currentDraftOrder = await tx.order.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId,
          status: OrderStatus.DRAFT,
        },
        select: { id: true },
      });
      if (currentDraftOrder) {
        throw new ConflictException(
          'Existe um pedido em rascunho. Atualize o atendimento antes de solicitar a conta.',
        );
      }

      if (billSettings.blockBillRequestWithPendingProduction) {
        const currentPendingProduction = await tx.kitchenTicket.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId,
            status: {
              in: [
                KitchenTicketStatus.OPEN,
                KitchenTicketStatus.IN_PREPARATION,
                KitchenTicketStatus.READY,
              ],
            },
            order: {
              tableSessionId,
            },
          },
          select: { id: true },
        });
        if (currentPendingProduction) {
          throw new ConflictException(
            'Existem itens em produção ou aguardando entrega. Atualize o atendimento antes de solicitar a conta.',
          );
        }
      }

      const nextStatus =
        recalculated.totalCents <= recalculated.paidCents
          ? BillStatus.PAID
          : BillStatus.PAYMENT_REQUESTED;

      await tx.bill.update({
        where: { id: bill.id },
        data: {
          status: nextStatus,
        },
      });

      await tx.restaurantTable.update({
        where: { id: currentSession.tableId },
        data: {
          status: TableStatus.WAITING_PAYMENT,
        },
      });

      await tx.tableStatusHistory.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: currentSession.tableId,
          fromStatus: currentSession.table.status,
          toStatus: TableStatus.WAITING_PAYMENT,
          reason: dto.note ?? 'Cliente solicitou conta',
          createdBy: user.sub,
        },
      });

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId,
          type: 'bill.payment_requested',
          message: dto.note ?? 'Conta solicitada',
          createdBy: user.sub,
          metadata: this.toJson({
            billId: bill.id,
            totalCents: recalculated.totalCents,
          }),
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: tableSessionId,
        causationId: actionLease?.executionId,
        eventType: 'bill.payment_requested',
        payload: this.toJson({
          billId: bill.id,
          tableSessionId,
          status: nextStatus,
          totalCents: recalculated.totalCents,
          paidCents: recalculated.paidCents,
        }),
        metadata: this.toJson({ source: 'BillsService.requestPayment' }),
        createdBy: user.sub,
      });

      if (
        actionLease &&
        !(await markAiActionEffectCommitted(
          tx,
          { tenantId: user.tenantId, branchId },
          actionLease,
        ))
      ) {
        throw new ConflictException(
          'Não foi possível confirmar atomicamente a ação de IA.',
        );
      }

      const result = {
        ...recalculated,
        status: nextStatus,
      };
      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: effectiveActorId(user),
        action: 'bill.payment_requested',
        entity: 'Bill',
        entityId: bill.id,
        after: this.toJson(result),
        ...(user.act
          ? { metadata: this.toJson(withAuditSubject(user, {})) }
          : {}),
      });
      return result;
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'bill.payment_requested',
      {
        bill: billRealtimeRef(fullBill),
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      {
        bill: billRealtimeRef(fullBill),
      },
    );

    return fullBill;
  }

  async resume(user: JwtPayload, billId: string) {
    const branchId = this.getBranchId(user);

    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (!bill.session || !bill.tableSessionId) {
      throw new BadRequestException(
        'Contas de balcão, retirada e entrega não podem retomar consumo.',
      );
    }

    const session = bill.session;
    const tableSessionId = bill.tableSessionId;

    if (bill.status === BillStatus.CANCELLED) {
      throw recusa('BILL_CANCELLED', 'Conta cancelada');
    }

    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw recusa('BILL_ALREADY_CLOSED', 'Conta já fechada');
    }

    await this.prisma.$transaction(async (tx) => {
      // Ordem global de locks financeiros: conta -> mesa. Pagamentos usam a
      // mesma ordem antes de atualizar o status da mesa.
      const recalculated = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );
      if (
        recalculated.status === BillStatus.CLOSED ||
        recalculated.status === BillStatus.CANCELLED ||
        recalculated.closedAt
      ) {
        throw new ConflictException(
          'A conta mudou enquanto era retomada. Atualize e tente novamente.',
        );
      }

      const lockedTable = await lockRestaurantTableForUpdate(
        tx,
        user.tenantId,
        branchId,
        session.tableId,
      );
      if (!lockedTable) {
        throw new ConflictException(
          'A mesa mudou enquanto a conta era retomada. Atualize e tente novamente.',
        );
      }

      const currentSession = await tx.tableSession.findFirst({
        where: {
          id: tableSessionId,
          tenantId: user.tenantId,
          branchId,
        },
        include: {
          table: true,
        },
      });
      if (
        !currentSession ||
        currentSession.status !== TableSessionStatus.OPEN ||
        currentSession.tableId !== session.tableId ||
        currentSession.table.currentSessionId !== tableSessionId
      ) {
        throw new ConflictException(
          'O atendimento mudou enquanto a conta era retomada. Atualize e tente novamente.',
        );
      }

      const resumedBill = await tx.bill.update({
        where: { id: bill.id },
        data: {
          status: BillStatus.OPEN,
        },
      });

      if (currentSession.table.status === TableStatus.WAITING_PAYMENT) {
        await tx.restaurantTable.update({
          where: { id: currentSession.tableId },
          data: {
            status: TableStatus.OCCUPIED,
          },
        });

        await tx.tableStatusHistory.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableId: currentSession.tableId,
            fromStatus: currentSession.table.status,
            toStatus: TableStatus.OCCUPIED,
            reason: 'Conta retomada para novo consumo',
            createdBy: user.sub,
          },
        });
      }

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId,
          type: 'bill.resumed',
          message: 'Conta retomada para novo consumo',
          createdBy: user.sub,
          metadata: this.toJson({
            billId: bill.id,
            previousStatus: bill.status,
          }),
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: tableSessionId,
        eventType: 'bill.resumed',
        payload: this.toJson({
          billId: bill.id,
          tableSessionId,
          previousStatus: bill.status,
        }),
        metadata: this.toJson({ source: 'BillsService.resume' }),
        createdBy: user.sub,
      });

      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: effectiveActorId(user),
        action: 'bill.resumed',
        entity: 'Bill',
        entityId: bill.id,
        before: this.toJson(bill),
        after: this.toJson(resumedBill),
        ...(user.act
          ? { metadata: this.toJson(withAuditSubject(user, {})) }
          : {}),
      });

      return resumedBill;
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToBranch(user.tenantId, branchId, 'bill.resumed', {
      bill: billRealtimeRef(fullBill),
    });

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      {
        bill: billRealtimeRef(fullBill),
      },
    );

    return fullBill;
  }

  /**
   * O SERVICO DESTA CONTA (10/11/2026). Decisao do dono: o caixa TIRA o
   * servico da mesa sozinho, com motivo; outro percentual e do gerente
   * (`bill.service.adjust`, ou o comprovante dele). `null` volta ao da casa.
   * Mesmas travas do desconto: conta aberta e sem cobranca viva.
   */
  async adjustService(
    user: JwtPayload,
    billId: string,
    dto: AdjustServiceDto,
    authorize: (
      tx: Prisma.TransactionClient,
      percent: number,
    ) => Promise<Approver | null>,
  ) {
    const branchId = this.getBranchId(user);
    const percent = dto.servicePercent;
    if (
      percent !== null &&
      (!Number.isInteger(percent) || percent < 0 || percent > 20)
    ) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'SERVICE_PERCENT_INVALID',
        message: 'O serviço vai de 0% a 20%.',
      });
    }
    const reasoned =
      percent === null ? null : normalizeAdjustmentReason(dto.reason, dto.note);
    // "Sem servico" (0) e o mesmo % da casa sao do caixa (regra do dono); so
    // OUTRO percentual pede o gerente (comprovante ou o step-up dele).
    const housePercent =
      percent === null || percent === 0
        ? null
        : (
            await this.settingsService.ensureBranchSettings(
              user.tenantId,
              branchId,
            )
          ).serviceFeePercent;
    const needsManager =
      percent !== null && percent !== 0 && percent !== housePercent;
    const bill = await this.getBillForAction(user.tenantId, branchId, billId);
    /*
     * SO A CONTA DE MESA (revisao do #527, 11/11/2026). Balcao, entrega e
     * canal nao tem servico: o percentual cairia sobre a taxa e o acrescimo, e
     * no pedido pre-pago do iFood subiria o total acima do que ja foi pago.
     */
    if (!bill.tableSessionId) {
      throw recusa(
        'SERVICE_TABLE_ONLY',
        'O serviço só se ajusta na conta de mesa.',
      );
    }
    if (bill.status === BillStatus.CANCELLED) {
      throw recusa('BILL_CANCELLED', 'Conta cancelada');
    }
    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw recusa('BILL_ALREADY_CLOSED', 'Conta já fechada');
    }
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockBillForUpdate(
        tx,
        user.tenantId,
        branchId,
        bill.id,
      );
      if (!locked) throw new NotFoundException('Conta não encontrada.');
      const current = await tx.bill.findFirst({
        where: { id: bill.id, tenantId: user.tenantId, branchId },
        select: {
          id: true,
          status: true,
          closedAt: true,
          totalCents: true,
          serviceFeeCents: true,
          serviceFeeOverridePercent: true,
          tableSessionId: true,
        },
      });
      if (!current) throw new NotFoundException('Conta não encontrada.');
      if (
        current.status === BillStatus.CANCELLED ||
        current.status === BillStatus.CLOSED ||
        current.closedAt
      ) {
        throw new ConflictException(
          'O estado da conta mudou. Atualize a tela antes de mudar o serviço.',
        );
      }
      await this.assertNoLiveChargeWithin(tx, user.tenantId, branchId, bill.id);
      const approver = needsManager ? await authorize(tx, percent) : null;
      await tx.bill.update({
        where: { id: bill.id, tenantId: user.tenantId },
        data: {
          serviceFeeOverridePercent: percent,
          serviceReason: reasoned?.reason ?? null,
          serviceNote: reasoned?.note ?? null,
          serviceApprovedById: approver?.id ?? null,
          serviceApprovedByName: approver?.name ?? null,
        },
      });
      const recalculated = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );
      await this.reproportionSplits(
        tx,
        user.tenantId,
        branchId,
        bill.id,
        recalculated.totalCents,
        current.totalCents - recalculated.totalCents,
      );
      if (current.tableSessionId) {
        await tx.tableSessionEvent.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableSessionId: current.tableSessionId,
            type: 'bill.service_adjusted',
            message:
              percent === null
                ? 'Serviço da casa'
                : percent === 0
                  ? 'Sem serviço'
                  : 'Serviço ' + String(percent) + '%',
            createdBy: user.sub,
            metadata: this.toJson({
              billId: bill.id,
              servicePercent: percent,
              serviceFeeCents: recalculated.serviceFeeCents,
              totalCents: recalculated.totalCents,
            }),
          },
        });
      }
      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: effectiveActorId(user),
        action: 'bill.service_adjusted',
        entity: 'Bill',
        entityId: bill.id,
        before: this.toJson({
          serviceFeeCents: current.serviceFeeCents,
          serviceFeeOverridePercent: current.serviceFeeOverridePercent,
          totalCents: current.totalCents,
        }),
        after: this.toJson({
          serviceFeeCents: recalculated.serviceFeeCents,
          serviceFeeOverridePercent: percent,
          totalCents: recalculated.totalCents,
        }),
        metadata: this.toJson(
          withAuditSubject(user, {
            reason: reasoned?.reason ?? null,
            note: reasoned?.note ?? null,
            approvedBy: approver?.id ?? null,
          }),
        ),
      });
    });
    const fullBill = await this.findOne(user, bill.id);
    this.realtimeService.emitToBranch(user.tenantId, branchId, 'bill.updated', {
      bill: billRealtimeRef(fullBill),
    });
    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      { bill: billRealtimeRef(fullBill) },
    );
    return fullBill;
  }

  /** A trava do desconto: cobranca viva (maquininha ou online) congela o total. */
  private async assertNoLiveChargeWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    billId: string,
  ) {
    const activeCharge = await tx.paymentCharge.findFirst({
      where: {
        tenantId,
        branchId,
        billId,
        status: { in: ['PENDING', 'PAID', 'DISPUTED'] },
      },
      select: { id: true, rail: true },
    });
    if (!activeCharge) return;
    if (activeCharge.rail === 'TERMINAL')
      throw new ConflictException({
        code: 'TERMINAL_CHARGE_LIVE_LOCK',
        message:
          'Cancele ou concilie a cobranca na maquininha antes de alterar o total da conta.',
      });
    throw new ConflictException(
      'Existe uma cobranca online ativa. Concilie-a antes de alterar o total da conta.',
    );
  }

  async applyDiscount(
    user: JwtPayload,
    billId: string,
    dto: ApplyDiscountDto,
    /**
     * Quem autoriza, DENTRO da transacao (comprovante do gerente, ou o
     * proprio step-up de quem tem `bill.discount.high`). So e chamado quando o
     * desconto precisa do gerente: alto (`options.high`) ou acima do limite
     * da filial. Ausente nesse caso = `APPROVAL_REQUIRED`.
     */
    authorize?: (
      tx: Prisma.TransactionClient,
      check: DiscountLimitCheck,
    ) => Promise<Approver | null>,
    options: { high?: boolean } = {},
  ) {
    const branchId = this.getBranchId(user);
    const reasoned = dto.reason
      ? normalizeAdjustmentReason(dto.reason, dto.note)
      : null;

    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw recusa('BILL_CANCELLED', 'Conta cancelada');
    }

    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw recusa('BILL_ALREADY_CLOSED', 'Conta já fechada');
    }

    // Config da filial: desconto só vale se habilitado, com motivo (se exigido)
    // e dentro do limite percentual configurado.
    const settings = await this.settingsService.getBranchSettings(user);
    if (!settings.allowDiscounts) {
      throw recusa(
        'BILL_DISCOUNTS_DISABLED',
        'Descontos estão desabilitados nas configurações da filial.',
      );
    }
    if (settings.requireDiscountReason && !dto.note?.trim() && !reasoned) {
      throw new BadRequestException('Informe o motivo do desconto.');
    }
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockBillForUpdate(
        tx,
        user.tenantId,
        branchId,
        bill.id,
      );
      if (!locked) throw new NotFoundException('Conta não encontrada.');
      const current = await tx.bill.findFirst({
        where: { id: bill.id, tenantId: user.tenantId, branchId },
        include: { items: true },
      });
      if (!current) throw new NotFoundException('Conta não encontrada.');
      if (
        current.status === BillStatus.CANCELLED ||
        current.status === BillStatus.CLOSED ||
        current.closedAt
      ) {
        throw new ConflictException(
          'O estado da conta mudou. Atualize a tela antes de aplicar o desconto.',
        );
      }
      /*
       * A BUSCA NAO FILTRA POR PROVEDOR — e isso e um conserto, nao um
       * esquecimento.
       *
       * Ate 26/08/2026 havia aqui `provider: 'pagseguro'`. Era inofensivo
       * enquanto existia um trilho so. No dia em que a emissao passou a gravar
       * `provider: emissor.provider` — hoje sempre `mercadopago`, o unico
       * registry amarrado — esta guarda deixou de enxergar QUALQUER cobranca do
       * trilho vivo. Ela continuava verde em todo teste, porque cada teste
       * isolado montava a cobranca que ela sabia procurar.
       *
       * A identidade de "cobranca ativa deste alvo" e o ALVO mais o STATUS.
       * Quem emitiu nao entra nela — o mesmo argumento que
       * `payment-charges.service.ts` ja escreve na busca irma, e que foi
       * corrigido la enquanto estas duas ficaram para tras.
       */
      const activeCharge = await tx.paymentCharge.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          billId: bill.id,
          /*
           * DISPUTED ENTRA PELO MESMO ARGUMENTO DE PAID (02/09/2026). A lista
           * nasceu com os dois unicos estados vivos que existiam. O chargeback
           * trouxe DISPUTED, que vem de PAID: o cliente contestou e na mediacao
           * o razao NAO muda (reverter agora seria devolver duas vezes se a
           * casa ganhar), entao a conta segue com `paidCents: 0` — dinheiro que
           * entrou e ainda nao virou lancamento, que e exatamente o caso que
           * esta trava existe para pegar. CHARGED_BACK fica de fora de
           * proposito: ali o dinheiro ja saiu e o razao ja recebeu o estorno
           * forcado, entao o saldo devido voltou a existir de verdade.
           */
          status: { in: ['PENDING', 'PAID', 'DISPUTED'] },
        },
        select: { id: true, rail: true },
      });
      if (activeCharge) {
        if (activeCharge.rail === 'TERMINAL')
          throw new ConflictException({
            code: 'TERMINAL_CHARGE_LIVE_LOCK',
            message:
              'Cancele ou concilie a cobranca na maquininha antes de alterar o total da conta.',
          });
        throw new ConflictException(
          'Existe uma cobranca online ativa. Concilie-a antes de alterar o total da conta.',
        );
      }
      /*
       * O DESCONTO E SO SOBRE OS ITENS (decisao do dono, 10/11/2026). Na conta
       * de um pedido (balcao, retirada, entrega, canal) as linhas sem item sao
       * a taxa de entrega, o acrescimo e o residual do canal: o desconto nao
       * pode passar dos itens e comer essas linhas.
       */
      const itemsCents = billItemsCents(current);
      /*
       * O LIMITE DA FILIAL SOBRE OS ITENS, pela mesma funcao da criacao do
       * pedido (decisao do dono, 11/11/2026: "gerente pode passar"). Acima do
       * limite nao e mais recusa definitiva: e `APPROVAL_REQUIRED`, e com o
       * gerente vale ate 100% dos itens.
       */
      const check = checkBranchDiscountLimit(
        settings,
        dto.discountCents,
        itemsCents,
      );
      const needsManager =
        dto.discountCents > 0 && (options.high === true || check.overLimit);
      let approver: Approver | null = null;
      if (needsManager) {
        if (!authorize) {
          throw discountApprovalRefusal(
            check.overLimit ? 'OVER_BRANCH_LIMIT' : 'HIGH_AMOUNT',
            check,
          );
        }
        approver = await authorize(tx, check);
      }
      const kept = dto.discountCents > 0;
      await tx.bill.update({
        where: { id: bill.id },
        data: {
          discountCents: dto.discountCents,
          // O porque do desconto (10/11/2026). Sem motivo novo, a nota antiga
          // continua so na trilha, como sempre.
          discountReason: kept ? (reasoned?.reason ?? null) : null,
          discountNote: kept ? (reasoned?.note ?? null) : null,
          discountApprovedById: kept ? (approver?.id ?? null) : null,
          discountApprovedByName: kept ? (approver?.name ?? null) : null,
          discountOverLimit: kept && check.overLimit,
        },
      });

      const recalculated = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );

      // O desconto encolhe a CONTA; as partes sao um snapshot do total de
      // quando a mesa dividiu. Sem repropagar, cada quinhao continua cobrando o
      // valor antigo e o desconto acaba caindo inteiro sobre quem paga por
      // ultimo — quando nao vira cobranca a maior.
      await this.reproportionSplits(
        tx,
        user.tenantId,
        branchId,
        bill.id,
        recalculated.totalCents,
        dto.discountCents - current.discountCents,
      );

      if (current.tableSessionId) {
        await tx.tableSessionEvent.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableSessionId: current.tableSessionId,
            type: 'bill.discount_applied',
            message: dto.note ?? 'Desconto aplicado',
            createdBy: user.sub,
            metadata: this.toJson({
              billId: bill.id,
              discountCents: dto.discountCents,
              totalCents: recalculated.totalCents,
            }),
          },
        });
      }

      const before = {
        discountCents: current.discountCents,
        totalCents: current.totalCents,
      };
      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: effectiveActorId(user),
        action: 'bill.discount_applied',
        entity: 'Bill',
        entityId: bill.id,
        // O desconto ANTERIOR inteiro (motivo, gerente, "acima do limite"):
        // as colunas sao sobrescritas por este, a trilha nao.
        before: this.toJson({
          ...before,
          discountReason: current.discountReason,
          // `note` e a chave que a redacao da trilha conhece; o gerente vai
          // so por id (o nome copiado sai na anonimizacao, a trilha nao).
          note: current.discountNote,
          discountApprovedById: current.discountApprovedById,
          discountOverLimit: current.discountOverLimit,
        }),
        after: this.toJson(recalculated),
        metadata: this.toJson(
          withAuditSubject(user, {
            note: dto.note ?? null,
            reason: reasoned?.reason ?? null,
            approvedBy: approver?.id ?? null,
            overLimit: check.overLimit,
            limitPercent: check.limitPercent,
          }),
        ),
      });

      return {
        updated: recalculated,
        before,
      };
    });
    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'bill.discount_applied',
      {
        bill: billRealtimeRef(fullBill),
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      {
        bill: billRealtimeRef(fullBill),
      },
    );

    return fullBill;
  }

  async split(user: JwtPayload, billId: string, dto: SplitBillDto) {
    const branchId = this.getBranchId(user);
    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (
      bill.status !== BillStatus.PAYMENT_REQUESTED &&
      bill.status !== BillStatus.PARTIALLY_PAID
    ) {
      throw recusa(
        'BILL_SPLIT_BEFORE_REQUEST',
        'Solicite a conta antes de definir a divisão.',
      );
    }
    if (bill.payments.length > 0 || bill.paidCents > 0) {
      throw recusa(
        'BILL_SPLIT_AFTER_PAYMENT',
        'A divisão não pode ser alterada depois do primeiro pagamento.',
      );
    }
    if (bill.totalCents <= 0) {
      throw recusa('BILL_NO_BALANCE_TO_SPLIT', 'Conta sem saldo para dividir.');
    }

    const splitOutcome = await this.prisma.$transaction(async (tx) => {
      await this.recalculateBill(tx, bill.id, user.tenantId, branchId);
      const current = await tx.bill.findFirst({
        where: { id: bill.id, tenantId: user.tenantId, branchId },
        include: {
          items: true,
          payments: { select: { id: true } },
          splits: true,
        },
      });
      if (!current) {
        throw new NotFoundException('Conta nao encontrada.');
      }
      if (
        current.status !== BillStatus.PAYMENT_REQUESTED &&
        current.status !== BillStatus.PARTIALLY_PAID
      ) {
        throw new ConflictException(
          'O estado da conta mudou enquanto ela era dividida. Atualize a tela.',
        );
      }
      if (current.payments.length > 0 || current.paidCents > 0) {
        throw new ConflictException(
          'Um pagamento entrou enquanto a conta era dividida. Atualize a tela.',
        );
      }
      if (current.totalCents <= 0) {
        throw recusa(
          'BILL_NO_BALANCE_TO_SPLIT',
          'Conta sem saldo para dividir.',
        );
      }

      // O plano nasce somente depois do lock e do reload autoritativo. Assim
      // quantidade, preco, desconto e taxa usados na alocacao pertencem ao
      // mesmo snapshot que sera persistido.
      const lockedPlans = this.buildSplitPlans(current, dto);

      const wholeBillCharge = await tx.paymentCharge.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          billId: bill.id,
          billSplitId: null,
          status: { in: LIVE_PAYMENT_CHARGE_STATUSES },
        },
        select: { id: true },
      });
      if (wholeBillCharge) {
        throw new ConflictException({
          code: 'BILL_SPLIT_ACTIVE_CHARGE',
          message:
            'Existe uma cobranca online ativa para a conta inteira. Concilie ou cancele a cobranca antes de dividir.',
        });
      }

      const chargeReferences = await tx.paymentCharge.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          billId: bill.id,
          billSplitId: { not: null },
        },
      });
      if (chargeReferences > 0) {
        throw new ConflictException(
          'A divisao possui cobranca Pix vinculada e nao pode ser substituida.',
        );
      }

      await tx.billSplit.deleteMany({
        where: { tenantId: user.tenantId, branchId, billId: bill.id },
      });
      for (const plan of lockedPlans) {
        await tx.billSplit.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            billId: bill.id,
            mode: dto.mode,
            name: plan.name,
            totalCents: plan.totalCents,
            items: {
              create: plan.items,
            },
          },
        });
      }

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: bill.tableSessionId,
        eventType: 'bill.split_defined',
        payload: this.toJson({
          billId: bill.id,
          mode: dto.mode,
          parts: lockedPlans.map((plan) => ({
            name: plan.name,
            totalCents: plan.totalCents,
          })),
        }),
        metadata: this.toJson({ source: 'BillsService.split' }),
        createdBy: user.sub,
      });

      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: effectiveActorId(user),
        action: 'bill.split_defined',
        entity: 'Bill',
        entityId: bill.id,
        before: this.toJson({ splits: current.splits }),
        after: this.toJson({ mode: dto.mode, plans: lockedPlans }),
        ...(user.act
          ? { metadata: this.toJson(withAuditSubject(user, {})) }
          : {}),
      });
      return { billId: current.id };
    });

    const fullBill = await this.findOne(user, splitOutcome.billId);
    this.realtimeService.emitToBranch(user.tenantId, branchId, 'bill.updated', {
      bill: billRealtimeRef(fullBill),
    });
    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      { bill: billRealtimeRef(fullBill) },
    );
    return fullBill;
  }

  async registerPayment(
    user: JwtPayload,
    billId: string,
    dto: RegisterPaymentDto,
    idempotencyKey: unknown,
  ) {
    const branchId = this.getBranchId(user);
    const key = requireIdempotencyKey(idempotencyKey);

    if (this.idempotencyService) {
      return this.idempotencyService.run({
        tenantId: user.tenantId,
        branchId,
        scope: LEGACY_PAYMENT_COMMAND_SCOPE,
        key,
        request: {
          billId,
          dto,
        },
        expiresAt: PERMANENT_PAYMENT_IDEMPOTENCY_EXPIRY,
        resourceType: 'Bill',
        resourceId: billId,
        serializeResult: (result) => ({ billId: result.id }),
        replayResult: () => this.findOne(user, billId),
        recoverResult: ({ id }) =>
          this.recoverRegisteredPayment(user, billId, branchId, id),
        handler: ({ id }) =>
          this.registerPaymentInternal(
            user,
            billId,
            dto,
            branchId,
            id,
            key,
            LEGACY_PAYMENT_COMMAND_JOURNAL,
          ),
      });
    }

    throw new ServiceUnavailableException(
      'Journal de idempotência indisponível para registrar pagamentos.',
    );
  }

  /**
   * Parede da porta HUMANA de recebimento. O settlement de uma cobranca que o
   * provedor ja marcou como paga precisa continuar convergindo mesmo depois de
   * a emissao ser desligada; por isso o controller a entrega como
   * `executePrecondition` do kernel. Comando novo e recusado antes do journal,
   * mas replay COMPLETED continua devolvendo o recibo original.
   */
  assertManualOnlinePaymentEnabled(method: PaymentMethod): void {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config?.get(key),
    );
    if (method === PaymentMethod.PIX_ONLINE && !release.PUBLIC_PIX_ONLINE) {
      throw new ConflictException('Pix online indisponivel neste momento');
    }
    if (method === PaymentMethod.CARD_ONLINE && !release.PUBLIC_CARD_ONLINE) {
      throw new ConflictException('Cartao online indisponivel neste momento');
    }
    // A MAQUININHA DA CASA NAO TEM PORTA HUMANA, e a recusa aqui e SEM
    // capability de proposito: as duas de cima consultam uma chave que existe,
    // e para o terminal nao existe trilho nenhum ainda (BLK-TEF-001). Sem esta
    // parede, hoje, o garcom escolhe "Debito" na tela da conta, a conta fecha
    // como PAGA e o dinheiro nao esta em lugar nenhum: fora da conferencia de
    // gaveta (o valor nao entra em `reconciliationMethods`) e ausente do extrato
    // Mercado Pago, porque cobranca nenhuma foi criada. Diferenca de gaveta
    // alguem procura; conta paga com dinheiro que nao existe ninguem procura.
    //
    // Isto NAO alcanca a liquidacao: quem converte a resposta da maquininha em
    // pagamento chama `registerPayment` no servico, e esta parede so guarda o
    // `executePrecondition` da rota HTTP.
    //
    // A CHAVE AGORA EXISTE (`TERMINAL_PAYMENTS`, atras de BLK-TEF-001), entao a
    // recusa deixou de ser incondicional e ficou simetrica as duas de cima. O
    // comportamento de hoje nao muda em nada: a capability nasce `false`, e em
    // producao a parede beta a resolve como `false` mesmo se alguem configurar
    // `true`. O que muda e o dia em que o hardware for certificado — a porta
    // humana abre junto, em vez de continuar fechada por uma linha que ninguem
    // lembraria de procurar.
    if (
      (method === PaymentMethod.CARD_TERMINAL_CREDIT ||
        method === PaymentMethod.CARD_TERMINAL_DEBIT) &&
      !release.TERMINAL_PAYMENTS
    ) {
      throw new ConflictException(
        'Cartao na maquininha indisponivel neste momento',
      );
    }
  }

  /**
   * Entrada usada pelo kernel IDEM-02. O `commandId` já é a linha versionada do
   * journal criada e bloqueada na transação ambiente; o pagamento mantém seu
   * FK histórico para que conciliação e investigação apontem ao mesmo comando.
   *
   * `commandScope` vem do CONTEXTO do kernel (`journalScope`), nunca de uma
   * constante local. O kernel particiona o escopo por filial e a copia literal
   * que existia aqui envelheceu: entre a migracao para o kernel e 15/08/2026,
   * a releitura procurava `bill.register-payment` enquanto a linha gravada era
   * `branch:<filial>:bill.payment.register`, e TODO pagamento morria em 409
   * `IDEMPOTENCY_COMMAND_NOT_EXECUTABLE` antes de tocar em dinheiro.
   *
   * Quem conclui a linha aqui e o KERNEL, na mesma transacao e com a cerca do
   * `leaseOwner`. O dominio nao pode escrever COMPLETED por fora dessa cerca.
   */
  async registerPaymentWithinCommand(
    user: JwtPayload,
    billId: string,
    dto: RegisterPaymentDto,
    commandId: string,
    idempotencyKey: unknown,
    commandScope: string,
  ) {
    const branchId = this.getBranchId(user);
    const key = requireIdempotencyKey(idempotencyKey);
    return this.registerPaymentInternal(
      user,
      billId,
      dto,
      branchId,
      commandId,
      key,
      { scope: commandScope, finalizedBy: 'KERNEL' },
    );
  }

  private async recoverRegisteredPayment(
    user: JwtPayload,
    billId: string,
    branchId: string,
    idempotencyKeyId: string,
  ) {
    const payment = await this.prisma.externalPaymentRecord.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        idempotencyKeyId,
      },
      select: { id: true, billId: true },
    });
    if (!payment) return null;
    if (payment.billId !== billId) {
      throw new ConflictException({
        code: 'PAYMENT_IDEMPOTENCY_EFFECT_CONFLICT',
        message:
          'O comando idempotente esta vinculado a outra conta. Escale para investigacao antes de tentar novamente.',
      });
    }
    return { result: await this.findOne(user, billId) };
  }

  private async registerPaymentInternal(
    user: JwtPayload,
    billId: string,
    dto: RegisterPaymentDto,
    branchId: string,
    idempotencyKeyId: string,
    requestIdempotencyKey: string,
    commandJournal: PaymentCommandJournal,
  ) {
    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw recusa('BILL_CANCELLED', 'Conta cancelada');
    }

    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw recusa('BILL_ALREADY_CLOSED', 'Conta já fechada');
    }

    if (bill.status === BillStatus.PAID) {
      throw recusa('BILL_ALREADY_PAID', 'Esta conta já está paga.');
    }

    if (
      !dto.receiptDeclarationId &&
      bill.status !== BillStatus.PAYMENT_REQUESTED &&
      bill.status !== BillStatus.PARTIALLY_PAID
    ) {
      throw new BadRequestException(
        'Solicite a conta antes de registrar um pagamento.',
      );
    }

    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );

    // Config da filial: cortesia só é permitida se habilitada.
    if (dto.method === PaymentMethod.COURTESY && !settings.allowCourtesy) {
      throw new BadRequestException(
        'Cortesia está desabilitada nas configurações da filial.',
      );
    }
    if (
      dto.method === PaymentMethod.COURTESY &&
      settings.requireCourtesyReason &&
      !dto.note?.trim()
    ) {
      throw new BadRequestException('Informe o motivo da cortesia.');
    }

    // A entrega do pedido, quando ha uma: e ela que a Central avisa depois do
    // commit (Entregas V3 4.2), porque o que a porta cobra mudou.
    const paidDelivery: { id: string | null } = { id: null };
    await this.prisma.$transaction(async (tx) => {
      const lockedCommand = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id"
          FROM "IdempotencyKey"
          WHERE "id" = ${idempotencyKeyId}
            AND "tenantId" = ${user.tenantId}
            AND "branchId" = ${branchId}
            AND "scope" = ${commandJournal.scope}
            AND "status" = 'IN_PROGRESS'
          FOR UPDATE`,
      );
      if (lockedCommand.length !== 1) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_COMMAND_NOT_EXECUTABLE',
          message:
            'O comando de pagamento nao esta mais executavel. Consulte a conta antes de criar uma nova intencao.',
        });
      }
      const recalculatedBefore = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );
      const receiptDeclaration = await validateReceiptConfirmationWithin(
        tx,
        {
          tenantId: user.tenantId,
          branchId,
          billId: bill.id,
        },
        dto,
      );

      if (
        recalculatedBefore.status === BillStatus.CANCELLED ||
        recalculatedBefore.status === BillStatus.CLOSED ||
        recalculatedBefore.closedAt
      ) {
        throw new BadRequestException('Conta não aceita mais pagamentos');
      }
      // Dois caixas cobrando a mesma conta ao mesmo tempo: quem chega depois
      // encontra a conta ja paga, e pedir a conta de novo nao faz sentido.
      if (recalculatedBefore.status === BillStatus.PAID) {
        throw recusa('BILL_ALREADY_PAID', 'Esta conta já está paga.');
      }
      if (
        recalculatedBefore.status !== BillStatus.PAYMENT_REQUESTED &&
        recalculatedBefore.status !== BillStatus.PARTIALLY_PAID
      ) {
        throw new BadRequestException(
          'Solicite a conta antes de registrar um pagamento.',
        );
      }

      let cancelledDeliveryAcknowledged = false;
      // A conta ja esta sob FOR UPDATE por `recalculateBill`. Entrega vem
      // depois dela na hierarquia global; cancelamento usa a mesma ordem. A
      // releitura sob as duas travas elimina os dois interleavings perigosos:
      // pagamento depois de CANCELLED e cancelamento sem enxergar pagamento.
      if (recalculatedBefore.orderId) {
        const deliveryRef = await tx.deliveryOrder.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId,
            orderId: recalculatedBefore.orderId,
          },
          select: { id: true },
        });
        if (deliveryRef) {
          paidDelivery.id = deliveryRef.id;
          await lockDeliveryForUpdate(
            tx,
            user.tenantId,
            branchId,
            deliveryRef.id,
          );
          const delivery = await tx.deliveryOrder.findFirst({
            where: {
              id: deliveryRef.id,
              tenantId: user.tenantId,
              branchId,
            },
            select: { status: true },
          });
          if (
            delivery?.status === 'CANCELLED' &&
            dto.acknowledgeCancelledDelivery !== true
          ) {
            throw new ConflictException({
              code: 'DELIVERY_CANCELLED_PAYMENT_BLOCKED',
              message:
                'A entrega foi cancelada. Nenhum novo pagamento pode ser registrado nesta conta.',
            });
          }
          // Entrega cancelada com o "receber mesmo assim" explicito do caixa:
          // o pagamento entra e fica marcado na auditoria.
          if (delivery?.status === 'CANCELLED') {
            cancelledDeliveryAcknowledged = true;
            /*
             * DEVOLUCAO EM CURSO TRAVA O "RECEBER MESMO ASSIM" (revisao do
             * #523). Conta de R$ 100 com Pix de R$ 40 liquidado: a entrega
             * cancelada abre a devolucao dos R$ 40; se o caixa recebe R$ 60
             * agora, a conta fecha paga e a devolucao estorna R$ 40 DEPOIS,
             * numa conta fechada de R$ 100 com R$ 60 no caixa.
             */
            await this.assertNoRefundInProgressWithin(tx, {
              tenantId: user.tenantId,
              branchId,
              billId: bill.id,
              deliveryId: deliveryRef.id,
            });
          }
        }
      }

      /*
       * A BUSCA NAO FILTRA POR PROVEDOR — e isso e um conserto, nao um
       * esquecimento.
       *
       * Ate 26/08/2026 havia aqui `provider: 'pagseguro'`. Era inofensivo
       * enquanto existia um trilho so. No dia em que a emissao passou a gravar
       * `provider: emissor.provider` — hoje sempre `mercadopago`, o unico
       * registry amarrado — esta guarda deixou de enxergar QUALQUER cobranca do
       * trilho vivo. Ela continuava verde em todo teste, porque cada teste
       * isolado montava a cobranca que ela sabia procurar.
       *
       * A identidade de "cobranca ativa deste alvo" e o ALVO mais o STATUS.
       * Quem emitiu nao entra nela — o mesmo argumento que
       * `payment-charges.service.ts` ja escreve na busca irma, e que foi
       * corrigido la enquanto estas duas ficaram para tras.
       */
      const activeCharge = await tx.paymentCharge.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          billId: bill.id,
          billSplitId: dto.billSplitId ?? null,
          /*
           * DISPUTED ENTRA PELO MESMO ARGUMENTO DE PAID (02/09/2026). A lista
           * nasceu com os dois unicos estados vivos que existiam. O chargeback
           * trouxe DISPUTED, que vem de PAID: o cliente contestou e na mediacao
           * o razao NAO muda (reverter agora seria devolver duas vezes se a
           * casa ganhar), entao a conta segue com `paidCents: 0` — dinheiro que
           * entrou e ainda nao virou lancamento, que e exatamente o caso que
           * esta trava existe para pegar. CHARGED_BACK fica de fora de
           * proposito: ali o dinheiro ja saiu e o razao ja recebeu o estorno
           * forcado, entao o saldo devido voltou a existir de verdade.
           */
          status: { in: ['PENDING', 'PAID', 'DISPUTED'] },
        },
        select: { id: true },
      });
      if (
        activeCharge &&
        requestIdempotencyKey !== `payment-charge:${activeCharge.id}`
      ) {
        // Com `code`, a tela do garcom explica a saida (conciliar ou cancelar a
        // cobranca) em vez de repetir a frase do servidor. Reconhecer a FRASE
        // quebraria na primeira traducao.
        throw new ConflictException({
          code: 'PIX_CHARGE_ACTIVE',
          message:
            'Existe uma cobranca online ativa para este saldo. Concilie-a antes de registrar outro pagamento.',
        });
      }

      const isReceipt = dto.method !== PaymentMethod.PENDING;
      const openCashRegister = isReceipt
        ? await lockOpenCashRegisterForPayment(tx, user.tenantId, branchId)
        : null;

      // Para onde vai este dinheiro. A regra está em `payment-destination.ts`,
      // isolada e testável; aqui fica só a consequência de cada destino.
      const destination = resolvePaymentDestination({
        hasOpenRegister: openCashRegister !== null,
        requireOpenRegister:
          isReceipt && settings.requireOpenCashRegisterForPayments,
        walletReason: isReceipt ? dto.walletReason : undefined,
      });
      if (destination.kind === 'BLOCKED') {
        // Não é um erro final: é a pergunta que a tela transforma em escolha
        // (abrir o caixa ou guardar na carteira). O `code` é o que permite isso
        // — reconhecer a FRASE quebraria na primeira tradução.
        throw new BadRequestException({
          statusCode: 400,
          code: CASH_REGISTER_REQUIRED,
          message:
            'Não há caixa aberto. Abra o caixa ou registre o pagamento na carteira, informando o motivo.',
        });
      }
      // Motivo de guardar na carteira. Decidido dentro da transação, porque
      // depende de haver ou não caixa aberto NAQUELE instante.
      const walletReason =
        destination.kind === 'WALLET' ? destination.reason : null;

      const remainingCents =
        recalculatedBefore.totalCents - recalculatedBefore.paidCents;

      let splitRemainingCents: number | null = null;
      if (dto.billSplitId) {
        const split = await tx.billSplit.findFirst({
          where: {
            id: dto.billSplitId,
            billId: bill.id,
            tenantId: user.tenantId,
            branchId,
          },
          include: {
            payments: { include: { reversals: true } },
          },
        });
        if (!split) {
          throw new BadRequestException(
            'A parte selecionada nao pertence a esta conta.',
          );
        }
        // Mesma definicao de "recebido" que `recalculateBill` usa para
        // paidCents: pendencia Pix nao e dinheiro no caixa. Sem alinhar, as
        // duas contas do mesmo fato divergiam e um quinhao podia ser dado como
        // quitado por uma cobranca que ninguem pagou.
        const splitPaidCents = receivedCents(split.payments);
        splitRemainingCents = Math.max(0, split.totalCents - splitPaidCents);
      } else if (
        (await tx.billSplit.count({
          where: { tenantId: user.tenantId, branchId, billId: bill.id },
        })) > 0
      ) {
        // A divisao e a particao de um SNAPSHOT do total: as partes cobrem o
        // que a conta devia QUANDO foi dividida. Se a mesa volta a consumir
        // (`resume`) ou recebe pedido novo, o total cresce e o excedente nao
        // pertence a quinhao nenhum — e `split()` ja se trancou no primeiro
        // pagamento (linha 983). Exigir um quinhao para esse excedente e o que
        // deixava a conta impagavel e a mesa presa em WAITING_PAYMENT.
        // Enquanto as partes cobrirem a conta inteira, a exigencia continua.
        const allocated = await tx.billSplit.aggregate({
          where: { tenantId: user.tenantId, branchId, billId: bill.id },
          _sum: { totalCents: true },
        });
        const unallocatedCents = Math.max(
          0,
          recalculatedBefore.totalCents - (allocated._sum.totalCents ?? 0),
        );
        // O saldo fora das partes tambem tem de DESCONTAR o que ja foi pago
        // sem quinhao, senao ele seria um balde estatico e o mesmo excedente
        // poderia ser cobrado quantas vezes o operador registrasse.
        const unallocatedPayments = await tx.externalPaymentRecord.findMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            billId: bill.id,
            billSplitId: null,
            // Mesma regra de `paidCents` (recalculateBill): pendencia Pix nao
            // e dinheiro recebido.
            method: { not: PaymentMethod.PENDING },
          },
          select: {
            amountCents: true,
            reversals: { select: { amountCents: true } },
          },
        });
        const unallocatedPaidCents = unallocatedPayments.reduce(
          (total, payment) =>
            total +
            Math.max(
              0,
              payment.amountCents -
                payment.reversals.reduce(
                  (reversed, reversal) => reversed + reversal.amountCents,
                  0,
                ),
            ),
          0,
        );
        splitRemainingCents = Math.max(
          0,
          unallocatedCents - unallocatedPaidCents,
        );
      }

      // Nenhum alvo pode cobrar mais do que a CONTA ainda deve. Na conta sadia
      // soma(partes) == total e este teto nunca morde; quando a divisao ficou
      // MAIOR que a conta (desconto ou item cancelado depois de dividir) ele e
      // a unica coisa entre o cliente e uma cobranca a maior.
      const targetRemainingCents = Math.min(
        splitRemainingCents ?? remainingCents,
        remainingCents,
      );

      if (
        activeCharge &&
        requestIdempotencyKey === `payment-charge:${activeCharge.id}` &&
        dto.amountCents > targetRemainingCents
      ) {
        throw new ConflictException({
          code: 'PAYMENT_TARGET_RECONCILIATION_REQUIRED',
          message:
            'A cobranca confirmada nao cabe no alvo original. Concilie a cobranca e, se necessario, estorne pelo provedor antes de cobrar novamente.',
        });
      }

      if (targetRemainingCents <= 0) {
        throw new BadRequestException(
          remainingCents <= 0
            ? 'Conta ja esta paga'
            : dto.billSplitId
              ? 'Esta parte ja esta paga'
              : 'Selecione uma parte da divisao para registrar o pagamento.',
        );
      }

      // Config da filial: pagamento maior que o restante só com troco habilitado.
      if (
        dto.amountCents > targetRemainingCents &&
        !settings.allowOverpayment
      ) {
        throw recusa(
          'BILL_OVER_REMAINING',
          `Pagamento maior que o valor restante. Restante: ${formatMoney(targetRemainingCents, settings)}.`,
        );
      }
      if (
        dto.amountCents > targetRemainingCents &&
        dto.method !== PaymentMethod.CASH
      ) {
        throw new BadRequestException(
          'Pagamento acima do restante só é permitido em dinheiro, para cálculo de troco.',
        );
      }

      // Config da filial: pagamento parcial só se habilitado.
      if (
        dto.amountCents < targetRemainingCents &&
        !settings.allowPartialPayments
      ) {
        throw new BadRequestException(
          `Pagamento parcial está desabilitado. Registre o valor total. Restante: ${formatMoney(targetRemainingCents, settings)}.`,
        );
      }

      if (receiptDeclaration && dto.amountCents > targetRemainingCents) {
        receiptConflict(
          'RECEIPT_DECLARATION_STALE',
          'O recebimento declarado não cabe mais no saldo desta parte. Rejeite e refaça a declaração após conferir os valores.',
        );
      }
      const creditedCents = Math.min(dto.amountCents, targetRemainingCents);
      const changeCents = Math.max(0, dto.amountCents - creditedCents);

      if (isReceipt) {
        const reservedCents = await reservedPaymentCentsWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          billId: bill.id,
          excludeDeclarationId: receiptDeclaration?.id,
          excludeChargeId: requestIdempotencyKey.startsWith('payment-charge:')
            ? requestIdempotencyKey.slice('payment-charge:'.length)
            : undefined,
        });
        assertPaymentReservationCapacity({
          remainingCents,
          reservedCents,
          receivingCents: creditedCents,
        });
      }

      // A pending declaration reserves its original target as well as the bill.
      // Exclude only the declaration being confirmed, never every same-target receipt.
      if (isReceipt) {
        assertPaymentReservationCapacity({
          remainingCents: targetRemainingCents,
          reservedCents: await pendingReceiptCentsWithin(tx, {
            tenantId: user.tenantId,
            branchId,
            billId: bill.id,
            billSplitId: dto.billSplitId ?? null,
            excludeDeclarationId: receiptDeclaration?.id,
          }),
          receivingCents: creditedCents,
        });
      }

      const paymentRecord = await tx.externalPaymentRecord.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          billId: bill.id,
          billSplitId: dto.billSplitId ?? null,
          idempotencyKeyId,
          cashRegisterId: openCashRegister?.id ?? null,
          method: dto.method,
          amountCents: creditedCents,
          tenderedCents: dto.amountCents,
          changeCents,
          note: dto.note ?? null,
          createdBy: user.sub,
        },
        select: { id: true },
      });

      if (receiptDeclaration) {
        const reviewer = await tx.user.findFirstOrThrow({
          where: { id: user.sub, tenantId: user.tenantId },
          select: { name: true },
        });
        await tx.billReceiptDeclaration.update({
          where: {
            id: receiptDeclaration.id,
            tenantId: user.tenantId,
            branchId,
            billId: bill.id,
            status: 'PENDING_REVIEW',
            version: dto.expectedDeclarationVersion,
          },
          data: {
            status: 'CONFIRMED',
            version: { increment: 1 },
            reviewedBy: user.sub,
            reviewedByName: reviewer.name,
            reviewedAt: new Date(),
            paymentId: paymentRecord.id,
          },
        });
        await this.auditLogService.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: effectiveActorId(user),
          action: 'bill.receipt_confirmed',
          entity: 'BillReceiptDeclaration',
          entityId: receiptDeclaration.id,
          metadata: this.toJson(
            withAuditSubject(user, {
              billId: bill.id,
              paymentId: paymentRecord.id,
              amountCents: creditedCents,
              method: dto.method,
              declaredBy: receiptDeclaration.declaredBy,
            }),
          ),
        });
      }

      // Dinheiro e destino nascem na MESMA transação. Criar a entrada da
      // carteira depois deixaria uma janela em que o pagamento existe sem lugar
      // nenhum — que é exatamente o estado que esta funcionalidade elimina.
      if (isReceipt && walletReason) {
        await this.cashWalletService.holdWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          paymentId: paymentRecord.id,
          method: dto.method,
          amountCents: creditedCents,
          reason: walletReason,
          createdBy: user.sub,
        });
      }

      const recalculatedAfter = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );

      if (dto.billSplitId) {
        await this.recalculateSplitPaymentState(
          tx,
          user.tenantId,
          branchId,
          dto.billSplitId,
        );
      }

      if (bill.tableSessionId) {
        await tx.tableSessionEvent.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableSessionId: bill.tableSessionId,
            type: 'bill.payment_registered',
            message: dto.note ?? 'Pagamento externo registrado',
            createdBy: user.sub,
            metadata: this.toJson({
              billId: bill.id,
              method: dto.method,
              amountCents: creditedCents,
              tenderedCents: dto.amountCents,
              changeCents,
              paidCents: recalculatedAfter.paidCents,
              totalCents: recalculatedAfter.totalCents,
              status: recalculatedAfter.status,
              cashRegisterId: openCashRegister?.id ?? null,
              billSplitId: dto.billSplitId ?? null,
            }),
          },
        });
      }

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: bill.tableSessionId,
        eventType: 'bill.payment_registered',
        payload: this.toJson({
          billId: bill.id,
          tableSessionId: bill.tableSessionId,
          method: dto.method,
          amountCents: creditedCents,
          tenderedCents: dto.amountCents,
          changeCents,
          paidCents: recalculatedAfter.paidCents,
          totalCents: recalculatedAfter.totalCents,
          status: recalculatedAfter.status,
          cashRegisterId: openCashRegister?.id ?? null,
          billSplitId: dto.billSplitId ?? null,
        }),
        metadata: this.toJson({
          source: 'BillsService.registerPayment',
          tableSessionId: bill.tableSessionId,
        }),
        createdBy: user.sub,
      });

      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: effectiveActorId(user),
        action: 'bill.payment_registered',
        entity: 'Bill',
        entityId: bill.id,
        after: this.toJson(recalculatedAfter),
        metadata: this.toJson(
          withAuditSubject(user, {
            method: dto.method,
            amountCents: creditedCents,
            tenderedCents: dto.amountCents,
            changeCents,
            cashRegisterId: openCashRegister?.id ?? null,
            billSplitId: dto.billSplitId ?? null,
            ...(cancelledDeliveryAcknowledged
              ? { cancelledDeliveryAcknowledged: true }
              : {}),
          }),
        ),
      });
      if (cancelledDeliveryAcknowledged) {
        await this.auditLogService.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: effectiveActorId(user),
          action: 'bill.payment_on_cancelled_delivery',
          entity: 'Bill',
          entityId: bill.id,
          metadata: this.toJson(
            withAuditSubject(user, {
              method: dto.method,
              amountCents: creditedCents,
              deliveryId: paidDelivery.id,
            }),
          ),
        });
      }

      // Sob o kernel transacional, quem conclui a linha e o proprio kernel,
      // nesta mesma transacao e sob a cerca do `leaseOwner`. Concluir aqui
      // roubaria essa cerca (`IDEMPOTENCY_FENCE_LOST`) e gravaria uma resposta
      // fora do formato de recibo, quebrando todo replay futuro. No caminho
      // legado nao existe cerca: a conclusao TEM de ser atomica com o efeito.
      if (commandJournal.finalizedBy === 'DOMAIN') {
        const finalized = await tx.idempotencyKey.updateMany({
          where: {
            id: idempotencyKeyId,
            tenantId: user.tenantId,
            branchId,
            scope: commandJournal.scope,
            status: IdempotencyKeyStatus.IN_PROGRESS,
          },
          data: {
            status: IdempotencyKeyStatus.COMPLETED,
            response: this.toJson({ billId: bill.id }),
            resourceType: 'Bill',
            resourceId: bill.id,
          },
        });
        if (finalized.count !== 1) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_COMMAND_FINALIZATION_RACE',
            message:
              'O comando mudou durante o pagamento; a transacao foi revertida com seguranca.',
          });
        }
      }

      return recalculatedAfter;
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'bill.payment_registered',
      {
        bill: billRealtimeRef(fullBill),
      },
    );

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'cash_register.payment_recorded',
      {
        billId: bill.id,
        method: dto.method,
        amountCents: dto.amountCents,
      },
    );

    /*
     * A CENTRAL SABE QUE A PORTA MUDOU (Entregas V3 4.2). O saldo da conta e
     * o que a porta cobra: sem este aviso o "quanto receber" da Central ficava
     * velho ate a proxima leitura. O prefixo `delivery.` cai na sala de
     * `delivery.view` e o roteador do painel ja invalida por ele — zero bytes a
     * mais na web. Depois do commit: dentro de uma transacao ambiente o
     * `emitToBranch` adia sozinho, e aqui a transacao do pagamento ja fechou.
     * Payload so com identificadores, como todo `delivery.updated`.
     */
    if (paidDelivery.id) {
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'delivery.updated',
        { deliveryOrderId: paidDelivery.id, transition: 'payment' },
      );
    }

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      {
        bill: billRealtimeRef(fullBill),
      },
    );

    return fullBill;
  }

  async reversePayment(
    user: JwtPayload,
    billId: string,
    paymentId: string,
    dto: ReversePaymentDto,
    idempotencyKey: unknown,
  ) {
    const branchId = this.getBranchId(user);
    const key = requireIdempotencyKey(idempotencyKey);
    const reason = dto.reason.trim();
    const providerReference = dto.providerReference?.trim() || null;
    const [bill, regionalization] = await Promise.all([
      this.getBillForAction(user.tenantId, branchId, billId, true),
      this.settingsService.getRegionalization(user),
    ]);

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Conta cancelada.');
    }
    if (
      dto.kind === PaymentReversalKind.VOID &&
      (bill.status === BillStatus.CLOSED || bill.closedAt)
    ) {
      throw new BadRequestException(
        'Pagamento de conta fechada exige estorno (REFUND), nao void.',
      );
    }

    const existing = await this.prisma.paymentReversal.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        idempotencyKey: key,
      },
    });
    if (existing) {
      if (
        existing.billId !== billId ||
        existing.paymentId !== paymentId ||
        existing.kind !== dto.kind ||
        existing.amountCents !== dto.amountCents ||
        existing.reason !== reason ||
        existing.providerReference !== providerReference
      ) {
        throw new ConflictException(
          'A chave de idempotencia ja foi usada para outro estorno.',
        );
      }
      return this.findOne(user, billId);
    }

    let reversalOutcome: { reversalId: string; replayed: boolean };
    try {
      reversalOutcome = await this.prisma.$transaction(async (tx) => {
        const locked = await lockBillForUpdate(
          tx,
          user.tenantId,
          branchId,
          billId,
        );
        if (!locked) throw new NotFoundException('Conta nao encontrada.');

        const currentBill = await tx.bill.findFirst({
          where: { id: billId, tenantId: user.tenantId, branchId },
          select: { status: true, closedAt: true },
        });
        if (!currentBill) {
          throw new NotFoundException('Conta nao encontrada.');
        }
        if (currentBill.status === BillStatus.CANCELLED) {
          throw new BadRequestException('Conta cancelada.');
        }
        if (
          dto.kind === PaymentReversalKind.VOID &&
          (currentBill.status === BillStatus.CLOSED || currentBill.closedAt)
        ) {
          throw new BadRequestException(
            'Pagamento de conta fechada exige estorno (REFUND), nao void.',
          );
        }

        // The preflight lookup above is only an optimization. The authoritative
        // idempotency check must happen after the bill lock so two concurrent
        // requests cannot both pass the lookup and race into the unique key.
        const replay = await tx.paymentReversal.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId,
            idempotencyKey: key,
          },
        });
        if (replay) {
          if (
            replay.billId !== billId ||
            replay.paymentId !== paymentId ||
            replay.kind !== dto.kind ||
            replay.amountCents !== dto.amountCents ||
            replay.reason !== reason ||
            replay.providerReference !== providerReference
          ) {
            throw new ConflictException(
              'A chave de idempotencia ja foi usada para outro estorno.',
            );
          }
          return { reversalId: replay.id, replayed: true } as const;
        }

        const payment = await tx.externalPaymentRecord.findFirst({
          where: {
            id: paymentId,
            billId,
            tenantId: user.tenantId,
            branchId,
          },
          include: { reversals: true },
        });
        if (!payment) {
          throw new NotFoundException('Pagamento nao encontrado nesta conta.');
        }
        if (payment.method === PaymentMethod.PENDING) {
          throw new BadRequestException(
            'Registro pendente nao representa dinheiro e nao aceita estorno.',
          );
        }
        // O journal de estorno reserva a compensacao antes da chamada ao PSP.
        // Uma reversao manual durante esse intervalo devolveria o mesmo valor
        // por outro caminho. Criacao do journal e esta leitura seguram Bill.
        if (
          payment.idempotencyKeyId &&
          (payment.method === PaymentMethod.CARD_TERMINAL_CREDIT ||
            payment.method === PaymentMethod.CARD_TERMINAL_DEBIT)
        ) {
          const receiptCommand = await tx.idempotencyKey.findFirst({
            where: {
              tenantId: user.tenantId,
              branchId,
              id: payment.idempotencyKeyId,
              scope: LEGACY_PAYMENT_COMMAND_SCOPE,
              key: { startsWith: 'payment-charge:' },
            },
            select: { key: true },
          });
          if (receiptCommand) {
            const refund = await tx.refundIntent.findFirst({
              where: {
                tenantId: user.tenantId,
                branchId,
                paymentChargeId: receiptCommand.key.slice(
                  'payment-charge:'.length,
                ),
                status: {
                  in: ['PENDING', 'PROCESSING', 'RETRYING', 'DEAD_LETTER'],
                },
                paymentCharge: {
                  is: { rail: 'TERMINAL', terminalProtocol: 'orders' },
                },
              },
              select: {
                id: true,
                paymentChargeId: true,
                paymentCharge: { select: { providerChargeId: true } },
              },
            });
            if (
              refund &&
              !(
                (user.sub === 'refund-saga' &&
                  key === `refund-intent:${refund.id}`) ||
                // Reconciliacao interna ja confirmou a devolucao/chargeback
                // no PSP; deve compensar mesmo quando o journal esta em DLQ.
                (user.sub === 'pagseguro-settlement' &&
                  key ===
                    `payment-charge-chargeback:${refund.paymentChargeId}` &&
                  dto.kind === PaymentReversalKind.REFUND &&
                  providerReference !== null &&
                  providerReference === refund.paymentCharge.providerChargeId)
              )
            ) {
              throw new ConflictException({
                code: 'TERMINAL_REFUND_IN_PROGRESS',
                message:
                  'Esta devolucao ja esta em conciliacao. Aguarde a confirmacao ou revise o estorno pendente antes de registrar outra reversao.',
              });
            }
          }
        }
        const externallyCaptured = new Set<PaymentMethod>([
          PaymentMethod.CREDIT_MACHINE,
          PaymentMethod.DEBIT_MACHINE,
          PaymentMethod.PIX_EXTERNAL,
          PaymentMethod.VOUCHER,
          // O dinheiro esta no gateway: estornar no razao sem comprovante do
          // provedor devolveria o valor so nos livros. O caminho automatico ja
          // satisfaz isto — `RefundIntent` passa o id da charge cancelada como
          // `providerReference`; a exigencia morde no estorno manual.
          PaymentMethod.PIX_ONLINE,
          // Pelo mesmo motivo, e com um agravante: no cartao o estorno so chega
          // ao cliente pela fatura do emissor. Baixar no razao sem o
          // comprovante do provedor fecharia a conta aqui enquanto o cliente
          // continua vendo a cobranca — e o proximo passo dele e o chargeback,
          // que custa taxa e reputacao na adquirente.
          PaymentMethod.CARD_ONLINE,
          // O comprovante da maquininha EXISTE e tem NSU — e por isso mesmo
          // exigi-lo aqui custa nada e vale tudo. O dinheiro esta na conta
          // Mercado Pago da filial, e um estorno so no razao fecharia a conta
          // aqui enquanto o cliente continua vendo a cobranca na fatura; o
          // proximo passo dele e o chargeback, que custa taxa e reputacao.
          PaymentMethod.CARD_TERMINAL_CREDIT,
          PaymentMethod.CARD_TERMINAL_DEBIT,
        ]);
        if (externallyCaptured.has(payment.method) && !providerReference) {
          throw new BadRequestException(
            'Informe o NSU/id do comprovante do estorno no provedor externo.',
          );
        }
        const reversedCents = payment.reversals.reduce(
          (total, reversal) => total + reversal.amountCents,
          0,
        );
        const reversibleCents = payment.amountCents - reversedCents;
        if (dto.amountCents > reversibleCents) {
          throw new BadRequestException(
            `Estorno excede o saldo reversivel de ${formatMoney(reversibleCents, regionalization)}.`,
          );
        }

        let recordedAt: Date | undefined;
        if (payment.cashRegisterId) {
          // Same hierarchy as receipts: Bill -> CashRegister -> Wallet.
          // Closing freezes its financial snapshot under this register lock;
          // a refund must be entirely before or after that snapshot, too.
          const lockedRegister = await lockCashRegisterForUpdate(
            tx,
            user.tenantId,
            branchId,
            payment.cashRegisterId,
          );
          if (!lockedRegister) {
            throw new NotFoundException('Caixa do pagamento nao encontrado.');
          }
          // Read AFTER acquiring the lock. PostgreSQL now() is transaction
          // start, which may precede a closure we just waited for. Millisecond
          // Date precision also requires +1 when the instants are equal: the
          // closed-drawer cutoff is inclusive and must preserve lock order.
          const [clock] = await tx.$queryRaw<
            {
              recordedAt: Date;
              closedAt: Date | null;
            }[]
          >(Prisma.sql`
            SELECT clock_timestamp() AS "recordedAt", "closedAt"
            FROM "CashRegister"
            WHERE "id" = ${payment.cashRegisterId}
              AND "tenantId" = ${user.tenantId}
              AND "branchId" = ${branchId}
          `);
          recordedAt = new Date(
            Math.max(
              clock.recordedAt.getTime(),
              clock.closedAt ? clock.closedAt.getTime() + 1 : -Infinity,
            ),
          );
        }

        const reversal = await tx.paymentReversal.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            billId,
            paymentId,
            kind: dto.kind,
            amountCents: dto.amountCents,
            reason,
            providerReference,
            idempotencyKey: key,
            createdBy: user.sub,
            ...(recordedAt ? { createdAt: recordedAt } : {}),
          },
        });

        // A COMPENSAÇÃO TAMBÉM É DA CARTEIRA. Se este pagamento ficou sem caixa
        // aberto, ele está na carteira da filial, cujo saldo é derivado deste
        // razão. Sem travar a entrada aqui, uma varredura concorrente lê o
        // valor cheio e leva para a gaveta um dinheiro que acabou de voltar ao
        // cliente — a compensação e a varredura precisam de uma ordem.
        await this.cashWalletService.lockEntryForCompensation(
          tx,
          user.tenantId,
          branchId,
          paymentId,
        );

        const recalculated = await this.recalculateBill(
          tx,
          bill.id,
          user.tenantId,
          branchId,
          true,
        );
        if (payment.billSplitId) {
          await this.recalculateSplitPaymentState(
            tx,
            user.tenantId,
            branchId,
            payment.billSplitId,
          );
        }

        if (bill.tableSessionId) {
          await tx.tableSessionEvent.create({
            data: {
              tenantId: user.tenantId,
              branchId,
              tableSessionId: bill.tableSessionId,
              type: 'bill.payment_reversed',
              message: reason,
              createdBy: user.sub,
              metadata: this.toJson({
                billId,
                paymentId,
                reversalId: reversal.id,
                kind: dto.kind,
                amountCents: dto.amountCents,
                paidCents: recalculated.paidCents,
                providerReference,
              }),
            },
          });
        }

        await this.domainEventsService.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'Bill',
          aggregateId: billId,
          correlationId: bill.tableSessionId,
          eventType: 'bill.payment_reversed',
          eventVersion: 2,
          payload: this.toJson({
            billId,
            paymentId,
            reversalId: reversal.id,
            kind: dto.kind,
            amountCents: dto.amountCents,
            providerReference,
            status: recalculated.status,
            totalCents: recalculated.totalCents,
            paidCents: recalculated.paidCents,
          }),
          metadata: this.toJson({ source: 'BillsService.reversePayment' }),
          createdBy: user.sub,
        });

        await this.auditLogService.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: effectiveActorId(user),
          action: 'bill.payment_reversed',
          entity: 'PaymentReversal',
          entityId: reversal.id,
          before: this.toJson({ billId, paymentId }),
          after: this.toJson({
            kind: dto.kind,
            amountCents: dto.amountCents,
            reason,
            providerReference,
          }),
          ...(user.act
            ? { metadata: this.toJson(withAuditSubject(user, {})) }
            : {}),
        });

        return { reversalId: reversal.id, replayed: false } as const;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const winner = await this.prisma.paymentReversal.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId,
            idempotencyKey: key,
          },
        });
        if (
          winner &&
          winner.billId === billId &&
          winner.paymentId === paymentId &&
          winner.kind === dto.kind &&
          winner.amountCents === dto.amountCents &&
          winner.reason === reason &&
          winner.providerReference === providerReference
        ) {
          return this.findOne(user, billId);
        }
        throw new ConflictException(
          'A chave de idempotencia ja foi usada para outro estorno.',
        );
      }
      throw error;
    }

    if (reversalOutcome.replayed) {
      return this.findOne(user, billId);
    }

    const reversalId = reversalOutcome.reversalId;

    const fullBill = await this.findOne(user, billId);
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'bill.payment_reversed',
      { bill: billRealtimeRef(fullBill), paymentId, reversalId },
    );
    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      { bill: billRealtimeRef(fullBill) },
    );
    return fullBill;
  }

  async close(user: JwtPayload, billId: string, dto: CloseBillDto) {
    if (dto.voidCancelledDelivery === true) {
      return this.voidCancelledDeliveryBill(user, billId, dto);
    }
    const branchId = this.getBranchId(user);

    const [bill, regionalization] = await Promise.all([
      this.getBillForAction(user.tenantId, branchId, billId),
      this.settingsService.getRegionalization(user),
    ]);

    if (bill.status === BillStatus.CANCELLED) {
      throw recusa('BILL_CANCELLED', 'Conta cancelada');
    }

    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw recusa('BILL_ALREADY_CLOSED', 'Conta já fechada');
    }

    if (
      bill.session &&
      bill.session.table.status !== TableStatus.WAITING_PAYMENT
    ) {
      throw new BadRequestException('Solicite a conta antes de fechá-la.');
    }

    await this.prisma.$transaction(async (tx) => {
      const recalculated = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );

      if (recalculated.status !== BillStatus.PAID) {
        const remainingCents = Math.max(
          recalculated.totalCents - recalculated.paidCents,
          0,
        );
        throw new BadRequestException(
          `Conta ainda não está paga. Registre o pagamento antes de fechar. Restante: ${formatMoney(remainingCents, regionalization)}.`,
        );
      }

      if (bill.session && bill.tableSessionId) {
        const lockedTable = await lockRestaurantTableForUpdate(
          tx,
          user.tenantId,
          branchId,
          bill.session.tableId,
        );
        if (!lockedTable) {
          throw new ConflictException(
            'A mesa mudou enquanto a conta era fechada. Atualize e tente novamente.',
          );
        }

        const currentSession = await tx.tableSession.findFirst({
          where: {
            id: bill.tableSessionId,
            tenantId: user.tenantId,
            branchId,
          },
          include: {
            table: true,
            bill: {
              select: { id: true },
            },
          },
        });
        if (
          !currentSession ||
          currentSession.status !== TableSessionStatus.OPEN ||
          currentSession.tableId !== bill.session.tableId ||
          currentSession.table.currentSessionId !== bill.tableSessionId ||
          currentSession.table.status !== TableStatus.WAITING_PAYMENT ||
          currentSession.bill?.id !== bill.id ||
          recalculated.tableSessionId !== bill.tableSessionId
        ) {
          throw new ConflictException(
            'O atendimento mudou enquanto a conta era fechada. Atualize e tente novamente.',
          );
        }
      }

      const now = new Date();

      const updatedBill = await this.closeBillWithin(tx, user, {
        billId: bill.id,
        orderId: recalculated.orderId,
        tableSessionId: recalculated.tableSessionId,
        source: 'BillsService.close',
        closedAt: now,
      });

      if (recalculated.tableSessionId) {
        await tx.tableSessionEvent.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableSessionId: recalculated.tableSessionId,
            type: 'bill.closed',
            message: dto.note ?? 'Conta fechada',
            createdBy: user.sub,
            metadata: this.toJson({
              billId: bill.id,
              totalCents: recalculated.totalCents,
              paidCents: recalculated.paidCents,
              force: dto.force ?? false,
            }),
          },
        });
      }

      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: effectiveActorId(user),
        action: 'bill.closed',
        entity: 'Bill',
        entityId: bill.id,
        before: this.toJson(bill),
        after: this.toJson(updatedBill),
        metadata: this.toJson(
          withAuditSubject(user, {
            force: dto.force ?? false,
          }),
        ),
      });

      return updatedBill;
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToBranch(user.tenantId, branchId, 'bill.closed', {
      bill: billRealtimeRef(fullBill),
    });

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      {
        bill: billRealtimeRef(fullBill),
      },
    );

    return fullBill;
  }

  /**
   * O RECEBIMENTO EM PARTE NA PORTA (Entregas V3 4.5, PAY03) — dentro da
   * transacao do recolhimento, que ja segura conta -> entrega -> caixa FOR
   * SHARE.
   *
   * Um `ExternalPaymentRecord` por parte dita (a chave do comando so na
   * primeira, pelo mesmo unique de sempre), e o recalculo CANONICO da conta:
   * ela fica `PARTIALLY_PAID` pelo que entrou e aberta pelo resto. NAO fecha a
   * conta, nao dispara o estoque `ON_BILL_CLOSED` e nao inventa desconto nem
   * receita pela diferenca. A conta ainda `OPEN` (entrega nunca "pede a
   * conta") passa a `PAYMENT_REQUESTED` antes: e o estado em que o salao
   * aceita pagamento, e o recalculo a leva a `PARTIALLY_PAID`.
   *
   * A soma TEM de ficar abaixo do saldo: parte que quitasse a conta e baixa
   * inteira, e e o nucleo da baixa (`settleDeliveryWithin`) quem a faz.
   */
  async recordDoorPaymentsWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    input: {
      billId: string;
      parts: ReadonlyArray<{
        method: PaymentMethod;
        amountCents: number;
        tenderedCents: number;
        changeCents: number;
      }>;
      cashRegisterId: string;
      note: string;
      idempotencyKeyId: string | null;
    },
  ): Promise<{
    paymentIds: string[];
    paidCents: number;
    totalCents: number;
    status: BillStatus;
  }> {
    const branchId = this.getBranchId(user);
    const before = await this.recalculateBill(
      tx,
      input.billId,
      user.tenantId,
      branchId,
    );
    if (
      before.status === BillStatus.CANCELLED ||
      before.status === BillStatus.CLOSED ||
      before.closedAt
    ) {
      throw new ConflictException({
        code: 'BILL_NOT_PAYABLE',
        message: 'A conta desta entrega não aceita mais pagamento.',
      });
    }
    const receivedNow = input.parts.reduce(
      (sum, part) => sum + part.amountCents,
      0,
    );
    const remaining = Math.max(0, before.totalCents - before.paidCents);
    if (
      input.parts.length === 0 ||
      receivedNow <= 0 ||
      receivedNow >= remaining
    ) {
      throw new ConflictException({
        code: 'DOOR_PARTIAL_NOT_PARTIAL',
        message:
          'O recebimento em parte precisa ficar abaixo do saldo da conta. Confira o valor recebido na porta.',
      });
    }
    if (before.status === BillStatus.OPEN) {
      await tx.bill.update({
        where: { id: input.billId, tenantId: user.tenantId, branchId },
        data: { status: BillStatus.PAYMENT_REQUESTED },
      });
    }
    const paymentIds: string[] = [];
    for (const [index, part] of input.parts.entries()) {
      const payment = await tx.externalPaymentRecord.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          billId: input.billId,
          idempotencyKeyId: index === 0 ? input.idempotencyKeyId : null,
          cashRegisterId: input.cashRegisterId,
          method: part.method,
          amountCents: part.amountCents,
          tenderedCents: part.tenderedCents,
          changeCents: part.changeCents,
          note: input.note,
          createdBy: user.sub,
        },
        select: { id: true },
      });
      paymentIds.push(payment.id);
    }
    const after = await this.recalculateBill(
      tx,
      input.billId,
      user.tenantId,
      branchId,
    );
    await this.domainEventsService.appendWithin(tx, {
      tenantId: user.tenantId,
      branchId,
      aggregateType: 'Bill',
      aggregateId: input.billId,
      correlationId: null,
      eventType: 'bill.payment_registered',
      payload: this.toJson({
        billId: input.billId,
        tableSessionId: null,
        method: input.parts.length === 1 ? input.parts[0].method : null,
        amountCents: receivedNow,
        tenderedCents: input.parts.reduce(
          (sum, part) => sum + part.tenderedCents,
          0,
        ),
        changeCents: input.parts.reduce(
          (sum, part) => sum + part.changeCents,
          0,
        ),
        paidCents: after.paidCents,
        totalCents: after.totalCents,
        status: after.status,
        cashRegisterId: input.cashRegisterId,
        billSplitId: null,
      }),
      metadata: this.toJson({
        source: 'BillsService.recordDoorPaymentsWithin',
        partial: true,
        paymentIds,
      }),
      createdBy: user.sub,
    });
    return {
      paymentIds,
      paidCents: after.paidCents,
      totalCents: after.totalCents,
      status: after.status,
    };
  }

  /**
   * "FECHAR SEM RECEBER" A CONTA DE UMA ENTREGA CANCELADA.
   *
   * A conta ficava pendente para sempre: a entrega cancelada recusa pagamento
   * e o fechamento exige a conta PAGA, e o caixa nao fechava. So `bill.close`
   * autoriza (decisao do dono, 12/11/2026: "Caixa fecha sozinho").
   *
   * O PEDIDO CAI JUNTO, PELA PORTA DO CANCELAMENTO (revisao do #523). Ate
   * aqui a conta caia sozinha por um CAS e o pedido ficava SENT/READY: na
   * fila da cozinha, nos relatorios (que cortam por `status != CANCELLED`) e
   * com o estoque baixado. Agora o "fechar sem receber" e o cancelamento do
   * pedido enviado (`OrderAmendService.cancel`) com as regras desta conta por
   * dentro: aviso CANCELADA por praca, o estoque do que nao virou prato volta
   * (o prato pronto e desperdicio), a conta cai pelo CAS de `paidCents: 0` e
   * o evento `order.cancelled` sai — tudo numa transacao, sob conta -> pedido
   * -> entrega, a mesma ordem do pagamento e do cancelamento da entrega.
   *
   * Recusa com dinheiro registrado, cobranca viva ou DEVOLUCAO EM CURSO:
   * dinheiro no meio do caminho e estorno no caixa, nao perdao.
   *
   * AS GUARDAS DE DINHEIRO VEM PRIMEIRO, sob a trava da conta: entrega
   * cancelada, pago recalculado zero, nenhuma cobranca viva, nenhuma
   * devolucao em curso. So depois o PEDIDO, conforme o estado dele:
   * - cancelavel (inclusive o pedido do link pago online cujo dinheiro ja
   *   voltou): cancela pela porta do cancelamento, como acima;
   * - JA ENTREGUE (pedido DELIVERED ou item com praca DELIVERED — o motoboy
   *   tocou "Entreguei", o acerto nao veio, a casa cancelou a corrida): o que
   *   saiu fica (e perda); o que ainda estava na praca SAI pela retirada da
   *   alteracao do pedido; e a CONTA cai pelo mesmo CAS de `paidCents: 0`;
   * - JA CANCELADO com a conta aberta: so a CONTA cai. A trilha diz
   *   `orderLeft` e, no entregue, quantos itens ficaram e quantos sairam;
   * - do iFood ainda vivo: recusa, cancela-se pelo iFood.
   * Sem isto, as recusas de EDICAO do pedido voltavam a prender a conta e o
   * fechamento do caixa, que e o defeito que este caminho existe para fechar.
   */
  private async voidCancelledDeliveryBill(
    user: JwtPayload,
    billId: string,
    dto: CloseBillDto,
  ) {
    const branchId = this.getBranchId(user);
    const bill = await this.getBillForAction(user.tenantId, branchId, billId);
    if (bill.status === BillStatus.CANCELLED) {
      throw recusa('BILL_CANCELLED', 'Conta cancelada');
    }
    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw recusa('BILL_ALREADY_CLOSED', 'Conta já fechada');
    }
    const orderId = bill.orderId;
    if (!orderId) {
      throw new BadRequestException(
        'Só a conta de uma entrega cancelada fecha sem receber.',
      );
    }
    // Leitura sem trava so para a recusa certa sair primeiro: uma entrega
    // ainda na rua cairia no "A entrega já saiu" do cancelamento do pedido.
    // A decisao de verdade e refeita sob as travas, la dentro.
    const preflight = await this.prisma.deliveryOrder.findFirst({
      where: { tenantId: user.tenantId, branchId, orderId },
      select: { status: true },
    });
    if (!preflight) {
      throw new BadRequestException(
        'Só a conta de uma entrega cancelada fecha sem receber.',
      );
    }
    if (preflight.status !== 'CANCELLED') throw deliveryNotCancelled();
    const orderNow = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId, branchId },
      select: voidOrderSelect,
    });
    if (!orderNow) {
      throw new BadRequestException(
        'Só a conta de uma entrega cancelada fecha sem receber.',
      );
    }
    const note = dto.note?.trim() ?? '';
    const reason =
      note.length >= 3 ? note.slice(0, 200) : VOID_CANCELLED_DELIVERY_REASON;
    const scope = { user, branchId, billId: bill.id, orderId, reason };

    // AS GUARDAS DE DINHEIRO FALAM PRIMEIRO, nos dois caminhos: no que cancela
    // o pedido, as regras de edicao rodariam antes do `within` e o caixa
    // ouviria BILL_HAS_PAYMENT onde o certo e BILL_REFUND_IN_PROGRESS. Aqui e
    // so a recusa certa sair primeiro; a decisao de verdade e refeita sob as
    // travas, na escrita.
    await this.prisma.$transaction(async (tx) => {
      await lockBillForUpdate(tx, user.tenantId, branchId, bill.id);
      await this.voidMoneyGuardsWithin(tx, scope);
    });

    const orderCancelled = voidOrderMode(orderNow) === 'CANCEL';
    if (orderCancelled) {
      await this.orderCancellation.cancel(
        user,
        orderId,
        { reason },
        {
          source: 'BillsService.voidCancelledDelivery',
          // O dinheiro e provado no `within`, antes de qualquer escrita.
          prepaidMoneyResolved: true,
          within: async (tx, order) => {
            if (order.billId !== bill.id) throw billChangedWhileVoiding();
            // A conta ja esta sob FOR UPDATE (cancelamento: conta -> pedido);
            // o CAS da conta e do cancelamento, logo depois deste gancho.
            const guards = await this.voidMoneyGuardsWithin(tx, scope);
            await this.voidTrailWithin(tx, scope, guards, null);
          },
        },
      );
    } else {
      const retired = await this.prisma.$transaction(async (tx) => {
        // Conta -> pedido -> entrega: a mesma ordem do cancelamento do pedido.
        await lockBillForUpdate(tx, user.tenantId, branchId, bill.id);
        return this.voidBillOnlyWithin(tx, scope);
      });
      // Itens que sairam da praca: cozinha, bar e Pedidos ficam sabendo.
      if (retired > 0) {
        await this.orderCancellation.announceOrderUpdated(user, orderId);
      }
    }

    const fullBill = await this.findOne(user, billId);
    // Outra aba do caixa, a Central e Pedidos: o pedido cancelado ja foi
    // avisado pelo cancelamento (`order.cancelled`); aqui vai a conta.
    this.realtimeService.emitToBranch(user.tenantId, branchId, 'bill.updated', {
      bill: billRealtimeRef(fullBill),
    });
    return fullBill;
  }

  /**
   * O "FECHAR SEM RECEBER" QUE NAO MEXE NO PEDIDO: pedido ja entregue ou ja
   * cancelado. Relido sob a trava; dinheiro primeiro; o iFood vivo recusa.
   */
  private async voidBillOnlyWithin(
    tx: Prisma.TransactionClient,
    scope: VoidScope,
  ): Promise<number> {
    const { user, branchId, billId, orderId } = scope;
    const locked = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT "id" FROM "Order"
          WHERE "id" = ${orderId}
            AND "tenantId" = ${user.tenantId}
            AND "branchId" = ${branchId}
          FOR UPDATE`,
    );
    const order = await tx.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId, branchId },
      select: { ...voidOrderSelect, bill: { select: { id: true } } },
    });
    if (locked.length !== 1 || !order || order.bill?.id !== billId) {
      throw billChangedWhileVoiding();
    }
    const guards = await this.voidMoneyGuardsWithin(tx, scope);
    const mode = voidOrderMode(order);
    if (mode === 'CHANNEL') {
      throw new ConflictException({
        code: 'ORDER_EDIT_CHANNEL',
        message: 'Pedido do iFood: altere ou cancele pelo iFood.',
      });
    }
    // Ficou cancelavel entre a leitura e a trava: refazer pela porta certa.
    if (mode === 'CANCEL') throw billChangedWhileVoiding();
    /*
     * O PEDIDO PELA METADE (revisao do #523, A): um item saiu entregue, outro
     * ainda esta na praca. Os nao entregues saem pela retirada da alteracao do
     * pedido (aviso CANCELADA, insumo de volta do que nao virou prato), senao
     * a cozinha seguia fazendo comida para uma entrega cancelada e nada mais
     * tirava o pedido da fila (a conta cancelada nao e editavel).
     */
    const items =
      mode === 'DELIVERED'
        ? await this.orderCancellation.retireUndeliveredWithin(
            tx,
            user,
            orderId,
            scope.reason,
          )
        : null;
    await this.voidTrailWithin(tx, scope, guards, mode, items);
    const voided = await tx.bill.updateMany({
      where: {
        id: billId,
        tenantId: user.tenantId,
        branchId,
        status: { in: [BillStatus.OPEN, BillStatus.PAYMENT_REQUESTED] },
        paidCents: 0,
      },
      data: {
        status: BillStatus.CANCELLED,
        closedAt: new Date(),
        closedBy: user.sub,
      },
    });
    if (voided.count !== 1) throw billChangedWhileVoiding();
    return items?.retiredItems ?? 0;
  }

  /**
   * AS GUARDAS DE DINHEIRO DO "FECHAR SEM RECEBER", nos dois caminhos e sob a
   * trava da conta: entrega relida sob a trava dela, nenhuma devolucao em
   * curso, nenhum dinheiro registrado nem cobranca viva.
   */
  private async voidMoneyGuardsWithin(
    tx: Prisma.TransactionClient,
    scope: VoidScope,
  ) {
    const { user, branchId, billId, orderId } = scope;
    const recalculated = await this.recalculateBill(
      tx,
      billId,
      user.tenantId,
      branchId,
    );
    const deliveryRef = await tx.deliveryOrder.findFirst({
      where: { tenantId: user.tenantId, branchId, orderId },
      select: { id: true },
    });
    if (!deliveryRef) {
      throw new BadRequestException(
        'Só a conta de uma entrega cancelada fecha sem receber.',
      );
    }
    await lockDeliveryForUpdate(tx, user.tenantId, branchId, deliveryRef.id);
    const delivery = await tx.deliveryOrder.findFirst({
      where: { id: deliveryRef.id, tenantId: user.tenantId, branchId },
      select: { status: true },
    });
    if (delivery?.status !== 'CANCELLED') throw deliveryNotCancelled();
    await this.assertNoRefundInProgressWithin(tx, {
      tenantId: user.tenantId,
      branchId,
      billId,
      deliveryId: deliveryRef.id,
    });
    /*
     * A COBRANCA VIVA PODE TER FICADO NO TICKET DO LINK (revisao do #523, D):
     * o aceite so migra para a conta a cobranca PAID/SETTLED. Um QR ainda
     * PENDING no ticket, pago depois, chegaria orfao a uma conta cancelada.
     */
    const ticket = await tx.publicOrderTicket.findFirst({
      where: { tenantId: user.tenantId, branchId, orderId },
      select: { id: true },
    });
    const chargeTargets: Prisma.PaymentChargeWhereInput[] = [{ billId }];
    if (ticket) chargeTargets.push({ publicOrderTicketId: ticket.id });
    const liveCharge = await tx.paymentCharge.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        OR: chargeTargets,
        status: { in: ['PENDING', 'PAID', 'DISPUTED'] },
      },
      select: { id: true },
    });
    if (liveCharge) {
      throw new ConflictException({
        code: 'PIX_CHARGE_ACTIVE',
        message:
          'Há uma cobrança online ativa: concilie ou espere o QR expirar.',
      });
    }
    if (recalculated.paidCents > 0) {
      throw new ConflictException({
        code: 'BILL_HAS_PAYMENT',
        message:
          'A conta já tem pagamento registrado ou cobrança em andamento. Estorne no caixa antes de fechar sem receber.',
      });
    }
    return { recalculated, deliveryId: deliveryRef.id };
  }

  /**
   * A TRILHA do "fechar sem receber": quem fechou, o valor perdoado e o que
   * aconteceu com o pedido; e o evento `bill.cancelled`, na mesma transacao.
   */
  private async voidTrailWithin(
    tx: Prisma.TransactionClient,
    scope: VoidScope,
    guards: {
      recalculated: { totalCents: number; paidCents: number };
      deliveryId: string;
    },
    orderLeft: 'DELIVERED' | 'CANCELLED' | null,
    items: { deliveredItems: number; retiredItems: number } | null = null,
  ) {
    const { user, branchId, billId, orderId, reason } = scope;
    const { recalculated, deliveryId } = guards;
    const forgivenCents = Math.max(
      0,
      recalculated.totalCents - recalculated.paidCents,
    );
    const outcome = {
      totalCents: recalculated.totalCents,
      forgivenCents,
      reason,
      // `null`: o pedido foi cancelado agora, pela porta do cancelamento.
      orderLeft,
      orderCancelled: orderLeft === null,
      // So no pedido entregue: quantos itens ficaram e quantos sairam agora.
      deliveredItems: items?.deliveredItems ?? null,
      retiredItems: items?.retiredItems ?? null,
    };
    await this.auditLogService.createWithin(tx, {
      tenantId: user.tenantId,
      branchId,
      userId: effectiveActorId(user),
      action: 'bill.voided_cancelled_delivery',
      entity: 'Bill',
      entityId: billId,
      before: this.toJson(recalculated),
      metadata: this.toJson(
        withAuditSubject(user, { deliveryId, orderId, ...outcome }),
      ),
    });
    // O evento de dominio da conta: a projecao (BillStateView) e o outbox
    // ficam sabendo que ela caiu, como sabem do fechamento.
    await this.domainEventsService.appendWithin(tx, {
      tenantId: user.tenantId,
      branchId,
      aggregateType: 'Bill',
      aggregateId: billId,
      correlationId: orderId,
      eventType: BillEventType.Cancelled,
      payload: this.toJson({
        billId,
        tableSessionId: null,
        orderId,
        status: BillStatus.CANCELLED,
        paidCents: recalculated.paidCents,
        ...outcome,
      }),
      metadata: this.toJson({
        source: 'BillsService.voidCancelledDelivery',
        deliveryId,
      }),
      createdBy: user.sub,
    });
  }

  /**
   * DEVOLUCAO EM CURSO NESTA CONTA? Procura pela conta, pela entrega e pelas
   * cobrancas da conta: a devolucao da entrega cancelada nasce com
   * `billId: null` e `deliveryOrderId` preenchido.
   */
  private async assertNoRefundInProgressWithin(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string;
      billId: string;
      deliveryId: string | null;
    },
  ) {
    const charges = await tx.paymentCharge.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        billId: input.billId,
      },
      select: { id: true },
    });
    const targets: Prisma.RefundIntentWhereInput[] = [{ billId: input.billId }];
    if (input.deliveryId) targets.push({ deliveryOrderId: input.deliveryId });
    if (charges.length > 0) {
      targets.push({ paymentChargeId: { in: charges.map((c) => c.id) } });
    }
    const open = await tx.refundIntent.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        status: { in: REFUND_IN_PROGRESS_STATUSES },
        OR: targets,
      },
      select: { id: true },
    });
    if (open) {
      throw new ConflictException({
        code: 'BILL_REFUND_IN_PROGRESS',
        message:
          'Há uma devolução em andamento nesta conta. Espere ela terminar para receber ou fechar.',
        refundIntentId: open.id,
      });
    }
  }

  /**
   * FECHAMENTO CANÔNICO DA CONTA — o único lugar onde uma Bill vira CLOSED.
   *
   * Fechar não é escrever `status = CLOSED`. É também o gatilho de estoque da
   * filial que consome no fechamento (`stockConsumptionTiming` =
   * `ON_BILL_CLOSED`) e o evento de domínio que alimenta outbox e projeção.
   * Quem repetia o `tx.bill.update` cru em outro módulo — o delivery fazia
   * exatamente isso na porta do cliente, e o salão fazia na conta zerada de
   * cortesia — fechava a conta sem baixar um grama de insumo e sem mover a
   * BillStateView; o buraco só aparecia no inventário do fim do mês, longe
   * demais da causa para alguém ligar as duas coisas.
   *
   * "Único lugar" é uma alegação sobre o repositório inteiro, e nenhum teste de
   * comportamento a prova: cada um exercita o caminho que conhece, e o defeito
   * é sempre o caminho que ninguém lembrou. Quem a sustenta é
   * `bill-close-single-writer.spec.ts`, que varre o código-fonte atrás de
   * qualquer outra escrita de CLOSED na Bill.
   *
   * Roda DENTRO da transação do chamador de propósito: se a baixa de estoque
   * recusar (filial que bloqueia venda sem lastro), o fechamento inteiro
   * reverte junto. O que fica de fora daqui é o que é específico do salão —
   * recálculo, exigência de PAID, travas de mesa e o evento de sessão.
   */
  async closeBillWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    input: {
      billId: string;
      /** Escopo dos itens a consumir. Um dos dois; nunca ambos nulos. */
      orderId: string | null;
      tableSessionId: string | null;
      /** Quem fechou, para a metadata do evento (ex. `BillsService.close`). */
      source: string;
      closedAt?: Date;
      /** Só quando o fechamento também quita a conta (baixa de entrega). */
      paidCents?: number;
    },
  ) {
    const branchId = this.getBranchId(user);
    if (
      await tx.billReceiptDeclaration.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          billId: input.billId,
          status: 'PENDING_REVIEW',
        },
      })
    ) {
      throw new ConflictException({
        code: 'RECEIPT_DECLARATION_PENDING',
        message:
          'Confira ou rejeite todos os recebimentos declarados antes de concluir a conta.',
      });
    }
    const closedAt = input.closedAt ?? new Date();

    const updatedBill = await tx.bill.update({
      where: { id: input.billId },
      data: {
        status: BillStatus.CLOSED,
        closedBy: user.sub,
        closedAt,
        ...(input.paidCents === undefined
          ? {}
          : { paidCents: input.paidCents }),
      },
    });

    // Config da filial: baixar estoque ao fechar a conta, se for esse o momento.
    //
    // O escopo é obrigatório. Sem `orderId` e sem sessão o filtro sobraria
    // apenas `{ tenantId, branchId }` e varreria os itens de TODOS os pedidos
    // da filial — uma conta órfã baixaria o estoque do dia inteiro.
    const orderScope = input.orderId
      ? { id: input.orderId }
      : input.tableSessionId
        ? { tableSessionId: input.tableSessionId }
        : null;
    if (orderScope) {
      const sessionItems = await tx.orderItem.findMany({
        where: {
          order: {
            ...orderScope,
            tenantId: user.tenantId,
            branchId,
          },
        },
        select: { id: true },
      });
      await this.stockService.consumeOrderItemsAtTiming(
        tx,
        user,
        sessionItems.map((item) => item.id),
        'ON_BILL_CLOSED',
      );
    }

    await this.domainEventsService.appendWithin(tx, {
      tenantId: user.tenantId,
      branchId,
      aggregateType: 'Bill',
      aggregateId: input.billId,
      correlationId: input.tableSessionId,
      eventType: 'bill.closed',
      payload: this.toJson({
        billId: input.billId,
        orderId: input.orderId,
        tableSessionId: input.tableSessionId,
        status: updatedBill.status,
        closedAt,
      }),
      metadata: this.toJson({
        source: input.source,
        tableSessionId: input.tableSessionId,
      }),
      createdBy: user.sub,
    });

    return updatedBill;
  }

  private async getBillForAction(
    tenantId: string,
    branchId: string,
    billId: string,
    allowTerminal = false,
  ) {
    const bill = await this.prisma.bill.findFirst({
      where: {
        id: billId,
        tenantId,
        branchId,
      },
      include: this.billInclude(),
    });

    if (!bill) {
      throw new NotFoundException('Conta não encontrada');
    }

    if (
      !allowTerminal &&
      bill.session &&
      bill.session.status !== TableSessionStatus.OPEN
    ) {
      throw new BadRequestException('Sessão da mesa não está aberta');
    }

    return bill;
  }

  /** Shared canonical balance calculation; acquires the bill lock in this transaction. */
  async recalculateForReceiptWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    billId: string,
  ) {
    return this.recalculateBill(
      tx,
      billId,
      user.tenantId,
      this.getBranchId(user),
    );
  }

  private async recalculateBill(
    tx: Prisma.TransactionClient,
    billId: string,
    tenantId: string,
    branchId: string,
    recomputeTerminalFinancials = false,
  ) {
    const locked = await lockBillForUpdate(tx, tenantId, branchId, billId);
    if (!locked) {
      throw new BadRequestException('Conta não encontrada');
    }

    const bill = await tx.bill.findUnique({
      where: { id: billId },
      include: {
        items: true,
        splits: true,
        payments: { include: { reversals: true } },
      },
    });

    if (!bill) {
      throw new BadRequestException('Conta não encontrada');
    }

    if (
      (bill.status === BillStatus.CANCELLED ||
        bill.status === BillStatus.CLOSED) &&
      !recomputeTerminalFinancials
    ) {
      return bill;
    }

    const subtotalCents = bill.items.reduce(
      (total, item) => total + item.totalCents,
      0,
    );
    // SEM a rede do desconto aqui, de proposito (revisao do #527, N6): este
    // recalculo e o de pagar, fechar, estornar e pedir a conta, e nenhum deles
    // pode ser recusado por desconto - um subtotal gravado defasado faria o
    // caixa nao receber. A rede mora nos caminhos que TIRAM item:
    // `OrdersService.cancel` (via `recalculateBill(..., { itemsRemoved })`) e
    // `OrderAmendService` (previa e gravacao).

    // Taxa de serviço configurável: acompanha o subtotal enquanto a conta está
    // OPEN e TRAVA ao solicitar a conta (não muda contas já solicitadas/pagas).
    // O servico DESTA conta vence o da filial (`bill-service-fee.ts`, a mesma
    // regra de `OrdersService.recalculateBill`).
    const housePercent = billNeedsHouseServicePercent(bill)
      ? (
          await this.settingsService.ensureBranchSettings(
            bill.tenantId,
            bill.branchId,
          )
        ).serviceFeePercent
      : null;
    const serviceFeeCents = billServiceFeeCents(
      bill,
      subtotalCents,
      housePercent,
    );

    const totalCents = Math.max(
      subtotalCents + serviceFeeCents - bill.discountCents,
      0,
    );

    const paidCents = receivedCents(bill.payments);

    if (!recomputeTerminalFinancials && totalCents !== bill.totalCents) {
      const terminalCharge = await tx.paymentCharge.findFirst({
        where: {
          tenantId,
          branchId,
          billId,
          rail: 'TERMINAL',
          status: { in: ['PENDING', 'PAID', 'DISPUTED'] },
        },
        select: { id: true },
      });
      if (terminalCharge)
        throw new ConflictException({
          code: 'TERMINAL_CHARGE_LIVE_LOCK',
          message:
            'Cancele ou concilie a cobranca na maquininha antes de alterar o total da conta.',
        });
    }

    // Recalcular uma conta nunca pode apagar valor que ja entrou no caixa.
    // O caminho terminal e reservado ao estorno, que reduz o pago por um
    // lancamento compensatorio auditado e pode reparar estados legados.
    if (!recomputeTerminalFinancials) {
      assertBillTotalCoversPaid({ totalCents, paidCents });
    }

    // Conta solicitada sem saldo continua PAID ao recalcular, inclusive com
    // produto gratuito/desconto integral. Rebaixá-la porque paidCents é zero
    // impediria o caixa de concluir uma conta que não tem valor a receber.
    const status =
      bill.status === BillStatus.CLOSED || bill.status === BillStatus.CANCELLED
        ? bill.status
        : bill.status === BillStatus.OPEN
          ? BillStatus.OPEN
          : totalCents <= paidCents
            ? BillStatus.PAID
            : paidCents <= 0
              ? BillStatus.PAYMENT_REQUESTED
              : paidCents < totalCents
                ? BillStatus.PARTIALLY_PAID
                : BillStatus.PAID;

    // Repair every legacy flag under the same Bill lock as the canonical sum.
    for (const split of bill.splits) {
      const isPaid =
        receivedCents(
          bill.payments.filter((payment) => payment.billSplitId === split.id),
        ) >= split.totalCents;
      if (split.isPaid !== isPaid) {
        await tx.billSplit.update({
          where: { tenantId_branchId_id: { tenantId, branchId, id: split.id } },
          data: { isPaid },
        });
      }
    }

    return tx.bill.update({
      where: { id: billId },
      data: {
        subtotalCents,
        serviceFeeCents,
        totalCents,
        paidCents,
        status,
      },
    });
  }

  private async recalculateSplitPaymentState(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    billSplitId: string,
  ) {
    const split = await tx.billSplit.findFirst({
      where: { id: billSplitId, tenantId, branchId },
      include: { payments: { include: { reversals: true } } },
    });
    if (!split) return;
    const paidCents = receivedCents(split.payments);
    await tx.billSplit.update({
      where: {
        tenantId_branchId_id: { tenantId, branchId, id: billSplitId },
      },
      data: { isPaid: paidCents >= split.totalCents },
    });
  }

  /**
   * Reajusta as partes quando o total da conta muda DEPOIS da divisao.
   *
   * A divisao e a particao de um snapshot: `split()` se tranca no primeiro
   * pagamento, entao ninguem mais redivide. O que sobra e manter o invariante
   * "soma das partes == porcao dividida da conta" por fora.
   *
   * Duas regras governam o ajuste, e as duas existem por causa de dinheiro:
   *
   * 1. O ajuste vale sobre o DELTA (o desconto), nao sobre o total. Consumo que
   *    entrou depois da divisao nao pertence a quinhao nenhum — ele fica como
   *    saldo nao alocado, cobravel sem parte (ver `registerPaymentInternal`).
   *    Espalhar esse consumo pelas partes cobraria a sobremesa de um na conta
   *    de todos.
   * 2. O que ja foi RECEBIDO e piso. Nenhuma parte encolhe abaixo do que ela
   *    ja pagou: reduzir isso seria prometer um troco que ninguem devolveu. Se
   *    o desconto exigir esse troco, ele e recusado com a saida explicita —
   *    estornar o pagamento primeiro.
   */
  private async reproportionSplits(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    billId: string,
    billTotalCents: number,
    reductionCents: number,
  ) {
    if (reductionCents === 0) return;

    const splits = await tx.billSplit.findMany({
      where: { tenantId, branchId, billId },
      include: { payments: { include: { reversals: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (splits.length === 0) return;

    const paidPerSplit = splits.map((split) => receivedCents(split.payments));
    const paidTotalCents = paidPerSplit.reduce(
      (total, paid) => total + paid,
      0,
    );
    const allocatedCents = splits.reduce(
      (total, split) => total + split.totalCents,
      0,
    );
    const targetCents = Math.min(
      billTotalCents,
      Math.max(0, allocatedCents - reductionCents),
    );

    if (targetCents < paidTotalCents) {
      throw new BadRequestException(
        'O desconto deixaria as partes abaixo do que ja foi recebido. Estorne o pagamento da parte antes de aplicar este desconto.',
      );
    }

    const remainingPerSplit = splits.map((split, index) =>
      Math.max(0, split.totalCents - paidPerSplit[index]),
    );
    // Todas as partes quitadas e ainda sobra saldo: nao ha quinhao aberto para
    // receber a diferenca. Ela vira saldo nao alocado em vez de reabrir uma
    // parte que o cliente ja pagou e foi embora.
    if (remainingPerSplit.every((remaining) => remaining === 0)) return;

    const owedCents = targetCents - paidTotalCents;
    const shares =
      owedCents > 0
        ? this.allocateCents(owedCents, remainingPerSplit)
        : remainingPerSplit.map(() => 0);

    for (const [index, split] of splits.entries()) {
      const nextTotalCents = paidPerSplit[index] + shares[index];
      if (nextTotalCents === split.totalCents) continue;
      await tx.billSplit.update({
        where: {
          tenantId_branchId_id: { tenantId, branchId, id: split.id },
        },
        data: { totalCents: nextTotalCents },
      });
      await this.recalculateSplitPaymentState(tx, tenantId, branchId, split.id);
    }
  }

  private buildSplitPlans(
    bill: {
      totalCents: number;
      items: Array<{
        id: string;
        nameSnapshot: string;
        quantity: number;
        totalCents: number;
      }>;
    },
    dto: SplitBillDto,
  ): BillSplitPlan[] {
    const plans: BillSplitPlan[] = [];
    if (
      dto.mode === BillSplitInputMode.EQUAL ||
      dto.mode === BillSplitInputMode.BY_SEAT
    ) {
      const count = dto.count ?? dto.names?.length;
      if (!count || count < 2 || count > 20) {
        throw new BadRequestException('Informe entre 2 e 20 partes.');
      }
      if (bill.totalCents < count) {
        throw new BadRequestException(
          'O total nao comporta partes positivas nessa quantidade.',
        );
      }
      if (dto.names && dto.names.length !== count) {
        throw new BadRequestException(
          'A quantidade de nomes deve ser igual a quantidade de partes.',
        );
      }
      const amounts = this.allocateCents(
        bill.totalCents,
        Array.from({ length: count }, () => 1),
      );
      for (let index = 0; index < count; index += 1) {
        plans.push({
          name:
            dto.names?.[index]?.trim() ||
            (dto.mode === BillSplitInputMode.BY_SEAT
              ? `Assento ${index + 1}`
              : `Parte ${index + 1}`),
          totalCents: amounts[index],
          items: [],
        });
      }
      return plans;
    }

    if (!dto.groups || dto.groups.length < 2) {
      throw new BadRequestException(
        'A divisao por item exige ao menos dois grupos.',
      );
    }
    const itemById = new Map(bill.items.map((item) => [item.id, item]));
    const allocated = new Map<string, number>();
    const rawPlans = dto.groups.map((group, groupIndex) => {
      let rawTotalCents = 0;
      const items = group.items.map((allocation) => {
        const item = itemById.get(allocation.billItemId);
        if (!item) {
          throw new BadRequestException(
            `Item ${allocation.billItemId} nao pertence a esta conta.`,
          );
        }
        const alreadyAllocated = allocated.get(item.id) ?? 0;
        if (alreadyAllocated + allocation.quantity > item.quantity) {
          throw new BadRequestException(
            `Quantidade alocada excede o item ${item.nameSnapshot}.`,
          );
        }
        const baseUnit = Math.floor(item.totalCents / item.quantity);
        const remainderUnits = item.totalCents % item.quantity;
        const start = alreadyAllocated;
        const end = start + allocation.quantity;
        const extraCents = Math.max(
          0,
          Math.min(end, remainderUnits) - Math.min(start, remainderUnits),
        );
        const totalCents = baseUnit * allocation.quantity + extraCents;
        allocated.set(item.id, end);
        rawTotalCents += totalCents;
        return {
          billItemId: item.id,
          quantity: allocation.quantity,
          totalCents,
        };
      });
      return {
        name: group.name?.trim() || `Parte ${groupIndex + 1}`,
        rawTotalCents,
        items,
      };
    });
    for (const item of bill.items) {
      if ((allocated.get(item.id) ?? 0) !== item.quantity) {
        throw new BadRequestException(
          `O item ${item.nameSnapshot} precisa ser integralmente alocado.`,
        );
      }
    }
    const totals = this.allocateCents(
      bill.totalCents,
      rawPlans.map((plan) => plan.rawTotalCents),
    );
    rawPlans.forEach((plan, index) => {
      plans.push({
        name: plan.name,
        totalCents: totals[index],
        items: plan.items,
      });
    });
    return plans;
  }

  private allocateCents(totalCents: number, weights: number[]) {
    if (
      !Number.isSafeInteger(totalCents) ||
      totalCents < 0 ||
      weights.length === 0 ||
      weights.some((weight) => !Number.isFinite(weight) || weight < 0)
    ) {
      throw new BadRequestException('Divisao financeira invalida.');
    }
    const weightTotal = weights.reduce((total, weight) => total + weight, 0);
    if (weightTotal <= 0) {
      throw new BadRequestException('Cada parte precisa conter algum valor.');
    }
    const exact = weights.map((weight) => (totalCents * weight) / weightTotal);
    const allocated = exact.map((value) => Math.floor(value));
    let remainder =
      totalCents - allocated.reduce((sum, value) => sum + value, 0);
    const order = exact
      .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
      .sort(
        (left, right) =>
          right.fraction - left.fraction || left.index - right.index,
      );
    for (let cursor = 0; remainder > 0; cursor += 1, remainder -= 1) {
      allocated[order[cursor % order.length].index] += 1;
    }
    return allocated;
  }

  private billInclude() {
    return {
      receiptDeclarations: {
        orderBy: { declaredAt: 'asc' },
        select: receiptDeclarationSelect,
      },
      order: {
        include: {
          // Sem o codigo da porta: so o cliente o tem (`delivery-door-code.ts`).
          delivery: DELIVERY_WITHOUT_DOOR_CODE,
        },
      },
      session: {
        include: {
          table: true,
          customer: true,
          /*
           * SO OS EVENTOS DA CONTA (19/10/2026). A sessao guarda um evento por
           * item lancado, por envio e por mudanca de mesa; a conta lia todos e
           * so usa os `bill.*` e o `session.closed` (`bill-queue.ts`,
           * `billing.utils.ts`, `BillDetailPanel.tsx`). Numa mesa aberta desde
           * o almoco isso era a maior parte de `GET /bills`, relido a cada
           * evento de pedido na tela de Contas.
           */
          events: {
            where: {
              OR: [
                { type: { startsWith: 'bill.' } },
                { type: 'session.closed' },
              ],
            },
            orderBy: {
              createdAt: 'asc',
            },
          },
          orders: {
            select: {
              id: true,
              status: true,
              kitchenTickets: {
                select: {
                  id: true,
                  status: true,
                },
              },
            },
          },
        },
      },
      items: {
        orderBy: {
          createdAt: 'asc',
        },
        include: {
          orderItem: {
            omit: ORDER_ITEM_OMIT,
            include: {
              product: { omit: ORDER_PRODUCT_OMIT },
              modifiers: true,
              order: {
                select: {
                  id: true,
                },
              },
            },
          },
        },
      },
      payments: {
        orderBy: {
          createdAt: 'asc',
        },
        include: {
          reversals: {
            orderBy: { createdAt: 'asc' },
          },
          // O comprovante lido do Mercado Pago para o cartao da Point Mini
          // (15/10/2026). So o que a tela mostra e o estorno usa como NSU:
          // taxa, liquido e conta ficam para a conciliacao.
          cardMachineReceipt: {
            select: {
              providerPaymentId: true,
              cardType: true,
              cardBrand: true,
              cardLast4: true,
              installments: true,
              authorizationCode: true,
            },
          },
        },
      },
      splits: {
        include: {
          items: true,
          payments: {
            select: {
              id: true,
              method: true,
              amountCents: true,
              reversals: { select: { amountCents: true } },
            },
          },
        },
      },
      /*
       * AS COBRANÇAS DO PROVEDOR, para a conta poder DEVOLVER o dinheiro.
       *
       * O estorno integrado (`POST /payments/charges/:id/refund`) existia na
       * API sem nenhuma tela que o chamasse, e o motivo era este: a conta não
       * carregava as cobranças, então ninguém no navegador sabia o `id` que a
       * rota pede. O operador tinha de abrir o painel do Mercado Pago, estornar
       * lá e voltar para colar o comprovante no estorno manual.
       *
       * `select` enxuto, e não `true`: o que a tela decide com isso é "existe
       * cobrança estornável nesta conta, de qual provedor, em que estado e de
       * quanto". QR, imagem e o resto da linha não pesam em cada leitura de
       * conta do PDV, que é caminho quente.
       */
      paymentCharges: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          billSplitId: true,
          provider: true,
          rail: true,
          status: true,
          amountCents: true,
          settleError: true,
          cardBrand: true,
          cardLast4: true,
          paidAt: true,
          settledAt: true,
          // A captura permanece SETTLED depois da devolucao. O journal, e
          // nao o status original da cobranca, informa o desfecho do estorno.
          refundIntent: {
            select: {
              status: true,
              outcome: true,
              providerConfirmedAt: true,
              providerRefundedCents: true,
            },
          },
        },
      },
    } satisfies Prisma.BillInclude;
  }

  /**
   * A CONTA COMO AS TELAS A LEEM (14/11/2026): a de `billInclude`, mais o que
   * por as opcoes de cada item na ordem do cardapio precisa — os passos do
   * produto e o grupo e a posicao de cada opcao. `entriesInMenuOrder`
   * ordena e tira esses campos, e a resposta fica igual a de antes, so que em
   * ordem.
   *
   * So as leituras (`findAll`, `findBySession`, `findOne`) usam esta: a conta
   * das acoes (`getBillForAction`) nao mostra opcao nenhuma e nao paga as duas
   * consultas a mais (nem engorda o `before` da auditoria).
   */
  private billReadInclude() {
    const include = this.billInclude();
    const orderItem = include.items.include.orderItem;
    return {
      ...include,
      items: {
        ...include.items,
        include: {
          ...include.items.include,
          orderItem: {
            ...orderItem,
            include: {
              ...orderItem.include,
              product: {
                ...orderItem.include.product,
                include: MENU_ORDER_PRODUCT_INCLUDE,
              },
              modifiers: MENU_ORDER_MODIFIERS,
            },
          },
        },
      },
    } satisfies Prisma.BillInclude;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
