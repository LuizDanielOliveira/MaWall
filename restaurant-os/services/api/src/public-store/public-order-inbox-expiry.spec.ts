import { ConflictException } from '@nestjs/common';
import { OrderChannel, PublicOrderTicketStatus } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { PrismaService } from '../database/prisma.service';
import type { DirectOrderService } from '../orders/direct-order.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { JwtPayload } from '../auth/auth.types';
import { PublicOrderInboxService } from './public-order-inbox.service';

/**
 * O PRAZO DO TICKET PRECISA SER SÍNCRONO.
 *
 * O job de expiração (`PublicOrderExpiryService`) tira o pedido velho da fila,
 * mas ele não é uma garantia: roda de 5 em 5 minutos, tem kill switch próprio
 * (`PUBLIC_ORDER_EXPIRY_ENABLED`), depende de `BackgroundJobsStatus.mode` e some
 * inteiro se o worker cair ou o job for para a DLQ. Em qualquer um desses
 * estados o pedido de seis dias volta ao TOPO da caixa de entrada (ordenada
 * `createdAt: 'asc'`) e o clique de Aceitar volta a funcionar — materializando
 * `Order` + `KitchenTicket` + `Bill` e mandando comanda para a cozinha.
 *
 * Estes testes afirmam a barreira no ponto onde o dano acontece: o aceite. O
 * fake avalia o `where` de verdade (status E prazo) em vez de conferir o formato
 * do objeto — assim o teste mede COMPORTAMENTO, e continua valendo se o
 * predicado for reescrito de outro jeito.
 */

type TicketRow = {
  id: string;
  tenantId: string;
  branchId: string;
  status: PublicOrderTicketStatus;
  expiresAt: Date;
  channel: OrderChannel;
  customerName: string;
  customerPhone: string;
  customerNote: string | null;
  itemsSnapshot: unknown;
  totalCents: number;
  addressLabel: string | null;
  addressDistrict: string | null;
  latitude: number | null;
  longitude: number | null;
  distanceMeters: number | null;
  deliveryFeeCents: number;
  orderId?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: Date | null;
  /** `null` = a loja ainda nao recebeu este pedido (retencao por pagamento). */
  releasedToStoreAt?: Date | null;
};

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const PRODUCT = 'produto-1';

const USER: JwtPayload = {
  sub: 'operador-1',
  tenantId: TENANT,
  branchId: BRANCH,
} as unknown as JwtPayload;

function ticketRow(overrides: Partial<TicketRow> = {}): TicketRow {
  return {
    id: 'ticket-1',
    tenantId: TENANT,
    branchId: BRANCH,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiresAt: new Date('2026-08-07T18:00:00.000Z'),
    channel: OrderChannel.TAKEAWAY,
    customerName: 'Cliente',
    customerPhone: '11999990000',
    customerNote: null,
    itemsSnapshot: [
      {
        productId: PRODUCT,
        name: 'Prato',
        quantity: 1,
        unitPriceCents: 2500,
        note: null,
      },
    ],
    totalCents: 2500,
    addressLabel: null,
    addressDistrict: null,
    latitude: null,
    longitude: null,
    distanceMeters: null,
    deliveryFeeCents: 0,
    orderId: null,
    reviewedBy: null,
    reviewedAt: null,
    // O padrao do fixture e "a loja ja recebeu", que e o caso de todo pedido
    // que nao passa pela retencao — a esmagadora maioria, e o que estes casos
    // medem. O caso da retencao passa `null` explicito.
    releasedToStoreAt: new Date('2026-08-11T12:00:00.000Z'),
    ...overrides,
  };
}

/** Avalia o operador do Prisma que este spec usa: igualdade e `{ gt: Date }`. */
function matches(value: unknown, condition: unknown): boolean {
  if (condition instanceof Date)
    return (value as Date)?.getTime?.() === condition.getTime();
  if (condition && typeof condition === 'object') {
    const criteria = condition as Record<string, unknown>;
    if ('gt' in criteria) {
      return (value as Date).getTime() > (criteria.gt as Date).getTime();
    }
    if ('lte' in criteria) {
      return (value as Date).getTime() <= (criteria.lte as Date).getTime();
    }
    // `{ not: null }` e a retencao por pagamento: o aceite so vale para ticket
    // que a loja JA recebeu. Ver `releasedToStoreAt` no schema.
    if ('not' in criteria && criteria.not === null) {
      return value !== null && value !== undefined;
    }
    throw new Error(
      `operador nao suportado no fake: ${JSON.stringify(criteria)}`,
    );
  }
  return value === condition;
}

function rowMatchesWhere(
  row: TicketRow,
  where: Record<string, unknown>,
): boolean {
  return Object.entries(where).every(([key, condition]) =>
    matches((row as unknown as Record<string, unknown>)[key], condition),
  );
}

function buildHarness(
  row: TicketRow,
  hooks: { beforeClaim?: () => void } = {},
) {
  const store = { row };
  const emitted: string[] = [];

  const prisma = {
    deferAfterCommitIfActive: () => false,
    publicOrderTicket: {
      findFirst: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          rowMatchesWhere(store.row, where) ? { ...store.row } : null,
        ),
      updateMany: ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Partial<TicketRow>;
      }) => {
        if (!rowMatchesWhere(store.row, where))
          return Promise.resolve({ count: 0 });
        store.row = { ...store.row, ...data };
        return Promise.resolve({ count: 1 });
      },
    },
    product: {
      findMany: () =>
        Promise.resolve([
          { id: PRODUCT, priceCents: 2500, isActive: true, isAvailable: true },
        ]),
    },
    // C1: o turno do PDV deixou de ser a definicao de "loja aberta" e passou a
    // ser CONDICAO DE ACEITE — e aqui e o aceite. Sem esta porta o falso
    // estoura; com ela devolvendo zero, todo caso deste arquivo passaria a
    // falhar pelo motivo errado e o prazo (que e o que ele mede) ficaria sem
    // prova nenhuma.
    shift: { count: () => Promise.resolve(1) },
    // O preparo maximo da filial decide quando um agendado entra na fila. Os
    // tickets deste arquivo nao sao agendados, entao o valor nao muda nada —
    // mas a porta precisa existir pelo mesmo motivo das outras.
    branchSettings: {
      findFirst: () => Promise.resolve({ publicStorePrepMinutesMax: 40 }),
    },
    deliveryOrder: { create: () => Promise.resolve({ id: 'entrega-1' }) },
    // O aceite migra o pre-pagamento do ticket para a  recem-criada, na
    // MESMA transacao. Sem cobranca nenhuma o  nao acha linha e
    // segue — mas ele PRECISA existir no falso, senao o teste passa por um
    // caminho que producao nao percorre.
    // O aceite migra o pre-pagamento do ticket para a conta recem-criada, na
    // MESMA transacao. Sem cobranca nenhuma o `updateMany` nao acha linha e
    // segue — mas ele precisa existir no falso, senao o teste passaria por um
    // caminho que producao nao percorre.
    paymentCharge: { updateMany: () => Promise.resolve({ count: 0 }) },
    // A janela de retirada congelada no aceite (§A3) escreve aqui, na mesma
    // transacao — e este spec cobre justamente a RETIRADA, entao a porta nao e
    // opcional: sem ela o aceite morre em `undefined.updateMany`.
    order: { updateMany: () => Promise.resolve({ count: 1 }) },
  };

  const directOrders = {
    create: jest.fn(
      async (
        _user: JwtPayload,
        _input: unknown,
        extend?: (tx: unknown, created: unknown) => Promise<unknown>,
      ) => {
        // A janela real: materializar pedido, comanda e conta leva tempo, e o
        // prazo pode vencer no meio. O hook move o relógio exatamente aqui.
        hooks.beforeClaim?.();
        await extend?.(prisma, {
          orderId: 'pedido-1',
          code: 'P-001',
          totalCents: 2500,
          lines: [{ name: 'Prato', quantity: 1 }],
        });
        return { order: { id: 'pedido-1' } };
      },
    ),
  };

  const realtime = {
    emitToBranch: (_t: string, _b: string, event: string) => {
      emitted.push(event);
    },
  };

  const audit = {
    create: () => Promise.resolve(undefined),
    createWithin: () => Promise.resolve(undefined),
  };

  const service = new PublicOrderInboxService(
    prisma as unknown as PrismaService,
    directOrders as unknown as DirectOrderService,
    realtime as unknown as RealtimeService,
    audit as unknown as AuditLogService,
    // Cobrancas: nao ha pre-pagamento neste spec, que cobre o PRAZO do aceite.
    // As duas portas existem no falso porque o aceite as chama de verdade — um
    // falso incompleto faria o teste passar por um caminho mais curto que o de
    // producao, e a diferenca so apareceria depois do deploy.
    {
      refundSettledCharge: jest.fn(),
      settleMigratedCharges: jest.fn().mockResolvedValue(undefined),
    } as never,
    // Sinais e roteirizador, pelo mesmo motivo do comentario acima: os dois
    // existem no falso porque o aceite os alcanca de verdade. Este spec cobre
    // RETIRADA, entao a promessa (§A3/F5) nao chega a medir rota — mas a
    // posicao do argumento precisa estar certa, senao o proximo caso de
    // entrega escrito aqui recebe `undefined` sem nenhum aviso.
    {
      ticketAccepted: jest.fn(),
      ticketCancelledByCustomer: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
    } as never,
    { route: jest.fn() } as never,
  );

  return { service, store, directOrders, emitted };
}

describe('PublicOrderInboxService.accept: o prazo vale sem depender do worker', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  const freeze = (iso: string) => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(new Date(iso));
  };

  it('recusa ticket VENCIDO antes de materializar qualquer coisa', async () => {
    freeze('2026-08-13T12:00:00.000Z'); // seis dias depois do prazo
    const { service, store, directOrders } = buildHarness(ticketRow());

    await expect(service.accept(USER, 'ticket-1')).rejects.toMatchObject({
      message: 'Este pedido expirou',
    });

    // Nada foi materializado: sem pedido, sem comanda, sem conta, sem cozinha.
    expect(directOrders.create).not.toHaveBeenCalled();
    expect(store.row.status).toBe(PublicOrderTicketStatus.PENDING_REVIEW);
    expect(store.row.orderId).toBeNull();
  });

  it('o prazo e verificado no CAS, nao so na leitura advisory', async () => {
    freeze('2026-08-07T17:59:59.000Z'); // ainda dentro do prazo na leitura
    const { service, store, directOrders } = buildHarness(ticketRow(), {
      // Vence DURANTE a materializacao: a leitura de cima ja passou.
      beforeClaim: () =>
        jest.setSystemTime(new Date('2026-08-07T18:00:01.000Z')),
    });

    await expect(service.accept(USER, 'ticket-1')).rejects.toBeInstanceOf(
      ConflictException,
    );

    // A materializacao COMECOU (a leitura advisory aprovou) e foi desfeita pelo
    // rollback: o ticket continua na fila e nenhum pedido ficou orfao.
    expect(directOrders.create).toHaveBeenCalledTimes(1);
    expect(store.row.status).toBe(PublicOrderTicketStatus.PENDING_REVIEW);
  });

  it('recusa ticket RETIDO: o cliente ainda nao pagou', async () => {
    /*
     * A fila ja nao mostra o ticket retido — mas a fila nao e a garantia. Esta
     * rota aceita um id qualquer, e id sobrevive num link aberto, num historico
     * de navegacao e numa aba de ontem. Sem a recusa, alcancar o id
     * transformaria em comida um pedido que ninguem pagou: exatamente o furo
     * que a retencao existe para fechar.
     */
    freeze('2026-08-07T17:30:00.000Z');
    const { service, store, directOrders } = buildHarness(
      ticketRow({ releasedToStoreAt: null }),
    );

    await expect(service.accept(USER, 'ticket-1')).rejects.toThrow(
      'ainda nao foi pago',
    );

    expect(directOrders.create).not.toHaveBeenCalled();
    expect(store.row.status).toBe(PublicOrderTicketStatus.PENDING_REVIEW);
    expect(store.row.orderId).toBeNull();
  });

  it('ticket DENTRO do prazo continua sendo aceito', async () => {
    freeze('2026-08-07T17:30:00.000Z');
    const { service, store, emitted } = buildHarness(ticketRow());

    const result = await service.accept(USER, 'ticket-1');

    expect(result).toEqual({
      ticketId: 'ticket-1',
      orderId: 'pedido-1',
      // A1: a resposta passou a dizer se a corrida nasceu. Este ticket e de
      // RETIRADA, entao `false` aqui e o normal e nao significa problema
      // nenhum — o campo so acusa alguma coisa num ticket de entrega.
      deliveryCreated: false,
    });
    expect(store.row.status).toBe(PublicOrderTicketStatus.ACCEPTED);
    expect(store.row.reviewedBy).toBe('operador-1');
    expect(emitted).toContain('public_order.accepted');
  });

  it('ticket ja revisado continua com a mensagem de revisao, nao de prazo', async () => {
    freeze('2026-08-07T17:30:00.000Z');
    const { service } = buildHarness(
      ticketRow({ status: PublicOrderTicketStatus.REJECTED }),
    );

    await expect(service.accept(USER, 'ticket-1')).rejects.toMatchObject({
      message: 'Este pedido ja foi revisado',
    });
  });
});
