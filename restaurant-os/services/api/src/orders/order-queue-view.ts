import {
  OrderChannel,
  OrderStatus,
  Prisma,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import {
  cancellationTargetKey,
  loadLatestCancellationCommands,
  type ChannelCancellationCommandRow,
} from '../integrations/channel-cancellation-state';
import { CHANNEL_ORDER_ORIGINS } from './channel-origin';

/**
 * O RECORTE DA FILA NO SERVIDOR: `view=open|done` em `GET /orders` e em
 * `GET /orders/summary` (Onda 2 de Pedidos, S1).
 *
 * A aba da tela recortava no cliente a pagina de 30 que o servidor mandava:
 * com mais de 30 pedidos no periodo, um pedido que pede voce podia cair na
 * pagina 2 e o numero da aba so aparecia quando a lista inteira estava em
 * maos. Aqui o servidor devolve o recorte, e o `total` da resposta passa a ser
 * o numero da aba.
 *
 * A REGRA E A DO PAINEL, NAO UMA NOVA. `done` e exatamente o que o agrupador
 * da tela (`orderGroup`, `apps/web/src/components/orders/orders-next-action.ts`)
 * manda para "Concluidos"; `open` e todo o resto. Em particular:
 *
 *   - DRAFT e sempre `open` (espera aceite);
 *   - ativo (SENT..READY) e `open`, salvo quando o PARCEIRO ja concluiu o
 *     pedido (CON/CONCLUDED): a tela o manda para Concluidos;
 *   - DELIVERED do iFood de ENTREGA que o parceiro nao encerrou e `open` (o
 *     pedido 6374 e o DSP: falta despachar ou esta em rota la);
 *   - CANCELLED cujo ultimo pedido de cancelamento ao parceiro voltou
 *     recusado, sem resposta ou nunca saiu (REJECTED/FAILED/ABANDONED no
 *     diario), com o pedido ainda nao encerrado pelo parceiro, e `open`;
 *   - disputa ABERTA e dentro do prazo leva qualquer pedido para `open`;
 *   - cancelamento pedido pelo CLIENTE esperando decisao (o `canDecide` da
 *     logistica) leva qualquer pedido para `open`, mesmo ja entregue,
 *     cancelado ou concluido no parceiro (regra 1 do `orderGroup`).
 *
 * `done` e a NEGACAO de `open` no mesmo `where`: os dois somam o periodo
 * inteiro, sem buraco e sem sobreposicao, por construcao.
 *
 * Agendados ficam dentro de `open`: a tela separa pela hora marcada, e
 * escrever essa regra de novo aqui criaria duas verdades sobre o mesmo minuto.
 */
export const ORDER_QUEUE_VIEWS = ['open', 'done'] as const;
export type OrderQueueView = (typeof ORDER_QUEUE_VIEWS)[number];

/** Ativos que a cozinha ainda tem nas maos (DRAFT fica a parte). */
const ACTIVE_AFTER_ACCEPT: OrderStatus[] = [
  OrderStatus.SENT,
  OrderStatus.IN_PREPARATION,
  OrderStatus.PARTIALLY_READY,
  OrderStatus.READY,
];

/**
 * O parceiro ENCERROU o pedido (concluiu ou cancelou). Mesma lista do painel
 * (`PARTNER_CLOSED_STATUSES` em `channel-dispatch-gate.ts`), nos dois
 * vocabularios que o vinculo guarda.
 */
export const PARTNER_CLOSED_EXTERNAL_STATUSES = [
  'CONCLUDED',
  'CON',
  'CANCELLED',
  'CAN',
];

/** O parceiro CONCLUIU (nao cancelou): o pedido ativo daqui vai a Concluidos. */
export const PARTNER_CONCLUDED_EXTERNAL_STATUSES = ['CONCLUDED', 'CON'];

/**
 * Ultimo REQUEST_CANCELLATION nestes estados = cancelamento com problema
 * (`resolveChannelCancellation`: REFUSED, UNCONFIRMED e NOT_DELIVERED).
 */
const PROBLEM_COMMAND_STATUSES: ProviderCommandStatus[] = [
  ProviderCommandStatus.REJECTED,
  ProviderCommandStatus.FAILED,
  ProviderCommandStatus.ABANDONED,
];

export type CancellationProblemTarget = {
  connectionId: string;
  externalId: string;
};

type Scope = { tenantId: string; branchId: string };

/**
 * O vinculo existe e o parceiro ja encerrou o pedido nele.
 *
 * O escopo vai DENTRO do `is`: o `Order` ja vem filtrado no topo, mas sem
 * ele a subconsulta varreria os vinculos de todos os tenants, desde sempre.
 */
function closedByPartner(
  scope: Scope,
  statuses: string[],
): Prisma.OrderWhereInput {
  return {
    channelLink: {
      is: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        // Vinculo de espelho (sem pedido) nunca entra na subconsulta: NULL
        // dentro de um `NOT IN` apagaria o pedido das duas visoes.
        orderId: { not: null },
        externalStatus: { in: statuses },
      },
    },
  };
}

/**
 * O `where` de `open`. `problemTargets` vem de
 * `loadCancellationProblemTargets` (duas consultas fixas ao diario).
 */
export function openQueueWhere(input: {
  scope: Scope;
  now: Date;
  problemTargets: readonly CancellationProblemTarget[];
  /** De `loadPendingConsumerCancellationOrderIds`. */
  consumerPendingOrderIds: readonly string[];
}): Prisma.OrderWhereInput {
  const { scope, now, problemTargets, consumerPendingOrderIds } = input;
  const branches: Prisma.OrderWhereInput[] = [
    { status: OrderStatus.DRAFT },
    {
      status: { in: ACTIVE_AFTER_ACCEPT },
      NOT: closedByPartner(scope, PARTNER_CONCLUDED_EXTERNAL_STATUSES),
    },
    {
      status: OrderStatus.DELIVERED,
      origin: { in: [...CHANNEL_ORDER_ORIGINS] },
      channel: OrderChannel.DELIVERY,
      NOT: closedByPartner(scope, PARTNER_CLOSED_EXTERNAL_STATUSES),
    },
    {
      // A disputa que `GET /channel-orders/disputes` lista: OPEN e dentro do
      // prazo (a rota marca a vencida como EXPIRED antes de listar; aqui a
      // leitura nao escreve, so ignora a vencida).
      channelDisputes: {
        some: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          // Disputa de espelho (sem pedido) fora, pela mesma razao do vinculo.
          orderId: { not: null },
          status: 'OPEN',
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      },
    },
  ];
  if (problemTargets.length > 0) {
    branches.push({
      status: OrderStatus.CANCELLED,
      channelLink: {
        is: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          orderId: { not: null },
          externalStatus: { notIn: PARTNER_CLOSED_EXTERNAL_STATUSES },
          OR: problemTargets.map((target) => ({
            connectionId: target.connectionId,
            externalId: target.externalId,
          })),
        },
      },
    });
  }
  if (consumerPendingOrderIds.length > 0) {
    branches.push({ id: { in: [...consumerPendingOrderIds] } });
  }
  return { OR: branches };
}

/** O `where` da visao pedida; `done` e a negacao exata de `open`. */
export function orderQueueViewWhere(input: {
  view: OrderQueueView;
  scope: Scope;
  now: Date;
  problemTargets: readonly CancellationProblemTarget[];
  consumerPendingOrderIds: readonly string[];
}): Prisma.OrderWhereInput {
  const open = openQueueWhere(input);
  return input.view === 'open' ? open : { NOT: open };
}

/**
 * Os pedidos externos cujo ULTIMO pedido de cancelamento ao parceiro esta em
 * REJECTED, FAILED ou ABANDONED. Duas consultas, sempre: os candidatos (ja
 * houve um comando com problema) e a ultima linha de cada candidato — um
 * pedido recusado e depois repetido com sucesso nao e mais problema.
 *
 * `since` e o inicio do periodo: o comando nasce depois do pedido, entao um
 * comando anterior ao periodo nao pode ser de um pedido do periodo.
 */
export async function loadCancellationProblemTargets(
  prisma: Parameters<typeof loadLatestCancellationCommands>[0],
  scope: Scope,
  since: Date | null,
): Promise<CancellationProblemTarget[]> {
  const rows = await prisma.providerCommandJournal.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      type: ProviderCommandType.REQUEST_CANCELLATION,
      status: { in: PROBLEM_COMMAND_STATUSES },
      ...(since ? { createdAt: { gte: since } } : {}),
    },
    distinct: ['connectionId', 'externalId'],
    select: { connectionId: true, externalId: true },
  });
  const candidates: CancellationProblemTarget[] = rows.map((row) => ({
    connectionId: row.connectionId,
    externalId: row.externalId,
  }));
  if (candidates.length === 0) return [];
  const latest = await loadLatestCancellationCommands(
    prisma,
    scope,
    candidates,
  );
  return problemTargetsFrom(candidates, latest);
}

/** Fica so o candidato cuja ULTIMA linha ainda e problema. */
export function problemTargetsFrom(
  candidates: readonly CancellationProblemTarget[],
  latest: ReadonlyMap<string, Pick<ChannelCancellationCommandRow, 'status'>>,
): CancellationProblemTarget[] {
  return candidates.flatMap((target) => {
    const row = latest.get(cancellationTargetKey(target));
    return row && PROBLEM_COMMAND_STATUSES.includes(row.status)
      ? [{ connectionId: target.connectionId, externalId: target.externalId }]
      : [];
  });
}
