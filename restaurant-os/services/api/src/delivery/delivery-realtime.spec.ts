import { CourierStatus, DeliveryStatus } from '@prisma/client';
import { RealtimeService } from '../realtime/realtime.service';
import { DeliveryService } from './delivery.service';

/**
 * A CENTRAL ACENDE SOZINHA — os quatro momentos em que a entrega muda de mao.
 *
 * A Central de Rotas roda em varios aparelhos ao mesmo tempo. Antes disto o
 * `DeliveryService` nao emitia nada: quem nao clicou so descobria a transicao
 * no proximo `GET /delivery/overview` — a consulta mais cara do modulo, e ainda
 * assim tarde. O sintoma de campo era o caro: dois operadores atribuindo o
 * mesmo pedido a dois entregadores porque as duas telas diziam "pendente".
 *
 * ESTE SPEC USA O `RealtimeService` DE VERDADE, com um namespace de socket
 * dublado. Um `jest.fn()` no lugar do servico provaria apenas que o metodo foi
 * chamado; o que precisa ficar provado e que o evento CHEGA a um cliente
 * inscrito na sala da filial — que e onde o segundo tablet esta. Com o mock a
 * emissao poderia estar indo para a sala errada e o teste continuaria verde.
 *
 * E prova tambem a ORDEM: nada e emitido de dentro da transacao. Um aviso que
 * sai antes do commit faz o outro tablet reconsultar e ver o estado ANTIGO —
 * pior do que nao avisar, porque agora ele acredita estar atualizado.
 */

type AnyRecord = Record<string, any>;

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY_ID = 'delivery-1';
const COURIER_ID = 'courier-1';
const BRANCH_ROOM = `tenant:${TENANT}:branch:${BRANCH}`;

/** O evento so vale se chegar rapido; a Central nao tem tela de "aguarde". */
const REALTIME_BUDGET_MS = 1_000;

type Received = { rooms: string[]; event: string; payload: AnyRecord };

/**
 * Um namespace de socket com UM cliente inscrito na sala da filial — o segundo
 * tablet do balcao, que nao clicou em nada e precisa mudar de estado sozinho.
 */
function subscribedBranch() {
  const received: Received[] = [];
  const namespace = {
    to: (rooms: string[]) => ({
      emit: (event: string, payload: AnyRecord) =>
        received.push({ rooms, event, payload }),
    }),
    adapter: { rooms: new Map([[BRANCH_ROOM, new Set(['tablet-2'])]]) },
    server: { engine: { clientsCount: 1 } },
  };
  const realtime = new RealtimeService();
  realtime.bindNamespace(namespace as never);
  return { realtime, received };
}

function buildService(prisma: AnyRecord, extras: AnyRecord = {}) {
  const { realtime, received } = subscribedBranch();
  const audit: AnyRecord = { create: jest.fn().mockResolvedValue(undefined) };
  const service = new DeliveryService(
    prisma as never,
    (extras.routing ?? {}) as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    realtime,
    (extras.bills ?? {}) as never,
  );
  return { service, received, audit };
}

/** Milissegundos entre a chamada da transicao e o evento na mao do cliente. */
async function timed<T>(action: () => Promise<T>) {
  const startedAt = Date.now();
  const result = await action();
  return { result, elapsedMs: Date.now() - startedAt };
}

function expectDeliveryEvent(received: Received[], transition: string) {
  expect(received).toHaveLength(1);
  expect(received[0].rooms).toEqual([BRANCH_ROOM]);
  expect(received[0].event).toBe('delivery.updated');
  expect(received[0].payload).toMatchObject({
    event: 'delivery.updated',
    tenantId: TENANT,
    branchId: BRANCH,
    data: { deliveryOrderId: DELIVERY_ID, transition },
  });
}

describe('a Central acende sozinha nas quatro transicoes', () => {
  it('atribuir avisa a filial', async () => {
    const prisma: AnyRecord = {
      deliveryOrder: {
        findFirst: jest.fn().mockResolvedValue({
          id: DELIVERY_ID,
          tenantId: TENANT,
          branchId: BRANCH,
          status: DeliveryStatus.PENDING,
          courierId: null,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        // Sem paradas a otimizacao retorna cedo: o que este spec mede e o
        // aviso, e a rota otimizada tem prova propria.
        findMany: jest.fn().mockResolvedValue([]),
      },
      courier: {
        findFirst: jest.fn().mockResolvedValue({
          id: COURIER_ID,
          tenantId: TENANT,
          branchId: BRANCH,
          isActive: true,
          status: CourierStatus.AVAILABLE,
        }),
      },
      channelDriverRequest: { findFirst: jest.fn().mockResolvedValue(null) },
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          latitude: -23.55,
          longitude: -46.63,
        }),
      },
    };
    const h = buildService(prisma);

    const { elapsedMs } = await timed(() =>
      h.service.assign(TENANT, BRANCH, DELIVERY_ID, COURIER_ID),
    );

    expectDeliveryEvent(h.received, 'assign');
    expect(elapsedMs).toBeLessThan(REALTIME_BUDGET_MS);
  });

  it('despachar avisa a filial', async () => {
    const prisma: AnyRecord = {
      deliveryOrder: {
        findFirst: jest.fn().mockResolvedValue({
          id: DELIVERY_ID,
          tenantId: TENANT,
          branchId: BRANCH,
          status: DeliveryStatus.ASSIGNED,
          courierId: COURIER_ID,
          orderId: 'order-1',
          latitude: -23.52,
          longitude: -46.63,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      order: { findFirst: jest.fn().mockResolvedValue({ status: 'READY' }) },
      courier: { update: jest.fn().mockResolvedValue(undefined) },
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          latitude: -23.55,
          longitude: -46.63,
        }),
      },
    };
    const routing = {
      routes: jest.fn().mockResolvedValue([
        {
          geometry: [
            [-46.63, -23.55],
            [-46.63, -23.52],
          ],
          durationSec: 900,
          distanceMeters: 4_200,
          source: 'osrm',
          liveTraffic: false,
          index: 0,
          label: 'Mais rapida',
          congestion: 'LOW',
          trafficDelaySec: null,
        },
      ]),
    };
    const h = buildService(prisma, { routing });

    const { elapsedMs } = await timed(() =>
      h.service.dispatch(TENANT, BRANCH, DELIVERY_ID),
    );

    expectDeliveryEvent(h.received, 'dispatch');
    expect(elapsedMs).toBeLessThan(REALTIME_BUDGET_MS);
  });

  it('baixar avisa a filial DEPOIS do commit, nunca de dentro dele', async () => {
    let emittedInsideTransaction = -1;
    const settled = {
      id: DELIVERY_ID,
      paymentStatus: 'PREPAID',
      amountReceivedCents: 0,
      changeCents: 0,
      courierId: COURIER_ID,
      returnedAt: null,
    };
    // Conta ja paga: o caminho pre-pago nao abre caixa nem grava recebimento,
    // entao o spec mede a ORDEM do aviso sem arrastar meia contabilidade.
    const tx: AnyRecord = {
      deliveryOrder: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: DELIVERY_ID,
          code: 'ENT-1',
          orderId: 'order-1',
          courierId: COURIER_ID,
          order: { bill: { id: 'bill-1' } },
        }),
        update: jest.fn().mockResolvedValue(settled),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'bill-1' }]),
      bill: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'bill-1',
          status: 'OPEN',
          totalCents: 5_000,
          paidCents: 5_000,
        }),
      },
    };
    const prisma: AnyRecord = {};
    const h = buildService(prisma, {
      bills: { closeBillWithin: jest.fn().mockResolvedValue(undefined) },
    });
    // A contagem e lida no ULTIMO instante da transacao, logo depois do corpo
    // e antes do commit: e ali que um aviso precoce apareceria.
    prisma.$transaction = jest.fn(
      async (run: (client: AnyRecord) => Promise<unknown>) => {
        const result = await run(tx);
        emittedInsideTransaction = h.received.length;
        return result;
      },
    );

    const { elapsedMs } = await timed(() =>
      h.service.completeDelivery(
        TENANT,
        BRANCH,
        DELIVERY_ID,
        {},
        {
          sub: 'operador-1',
          tenantId: TENANT,
          branchId: BRANCH,
          email: 'operador@mawall.invalid',
          authVersion: 1,
        },
      ),
    );

    expect(emittedInsideTransaction).toBe(0);
    expectDeliveryEvent(h.received, 'settle');
    expect(elapsedMs).toBeLessThan(REALTIME_BUDGET_MS);
  });

  it('confirmar o retorno avisa a filial', async () => {
    const prisma: AnyRecord = {
      deliveryOrder: {
        findFirst: jest.fn().mockResolvedValue({
          id: DELIVERY_ID,
          tenantId: TENANT,
          branchId: BRANCH,
          status: DeliveryStatus.DELIVERED,
          settledAt: new Date(),
          returnedAt: null,
          courierId: COURIER_ID,
          distanceMeters: 4_200,
          returnDistanceMeters: 4_100,
        }),
        update: jest.fn().mockResolvedValue(undefined),
        count: jest.fn().mockResolvedValue(0),
      },
      courier: { update: jest.fn().mockResolvedValue(undefined) },
    };
    const h = buildService(prisma);

    const { elapsedMs } = await timed(() =>
      h.service.confirmReturn(TENANT, BRANCH, DELIVERY_ID, {}),
    );

    expectDeliveryEvent(h.received, 'return');
    expect(elapsedMs).toBeLessThan(REALTIME_BUDGET_MS);
  });
});
