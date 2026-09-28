import { CourierStatus, DeliveryStatus } from '@prisma/client';
import { RealtimeService } from '../realtime/realtime.service';
import { DeliveryService } from './delivery.service';
import {
  emptyDeliveryIncidentDelegate,
  emptyDeliveryIncidentEntryDelegate,
} from '../testing/fake-delivery-incident';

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
/** A sala de quem TEM `delivery.view` — para onde `delivery.*` deve ir. */
const DELIVERY_ROOM = `${BRANCH_ROOM}:permission:delivery.view`;

/** O tablet da Central: tem `delivery.view` e precisa ver a transicao. */
const CENTRAL = 'tablet-da-central';
/** A tela de caixa: esta na mesma filial e NAO tem `delivery.view`. */
const CAIXA = 'tela-do-caixa';

/** O evento so vale se chegar rapido; a Central nao tem tela de "aguarde". */
const REALTIME_BUDGET_MS = 1_000;

type Received = { rooms: string[]; event: string; payload: AnyRecord };

/**
 * Namespace de socket em memoria com DOIS clientes na mesma filial — e a
 * entrega feita de verdade, cliente a cliente, em vez de so registrar a chamada.
 *
 * POR QUE DOIS. `delivery.*` ia para a sala da FILIAL INTEIRA enquanto a familia
 * nao tinha entrada no mapa de permissoes do `RealtimeService`: todo socket
 * conectado recebia, inclusive quem nao pode ver entrega. Um teste que compara o
 * NOME da sala prova pouco — ele passa de novo no dia em que alguem renomear a
 * sala e reabrir o vazamento. Este aqui prova o motivo: o evento chega a quem
 * tem `delivery.view` e NAO chega a quem nao tem.
 */
function subscribedBranch() {
  const inbox = new Map<string, Received[]>([
    [CENTRAL, []],
    [CAIXA, []],
  ]);
  // Os dois estao na sala da filial (e assim que o gateway inscreve todo
  // mundo); so a Central esta tambem na sala da permissao.
  const membership = new Map<string, Set<string>>([
    [BRANCH_ROOM, new Set([CENTRAL, CAIXA])],
    [DELIVERY_ROOM, new Set([CENTRAL])],
  ]);
  const namespace = {
    to: (rooms: string[]) => ({
      emit: (event: string, payload: AnyRecord) => {
        for (const room of rooms) {
          for (const client of membership.get(room) ?? []) {
            inbox.get(client)?.push({ rooms, event, payload });
          }
        }
      },
    }),
    adapter: { rooms: membership },
    server: {
      engine: { clientsCount: membership.get(BRANCH_ROOM)?.size ?? 0 },
    },
  };
  const realtime = new RealtimeService();
  realtime.bindNamespace(namespace as never);
  return {
    realtime,
    received: inbox.get(CENTRAL)!,
    semPermissao: inbox.get(CAIXA)!,
  };
}

function buildService(prisma: AnyRecord, extras: AnyRecord = {}) {
  const { realtime, received, semPermissao } = subscribedBranch();
  prisma.$queryRaw ??= jest.fn().mockResolvedValue([{ id: DELIVERY_ID }]);
  prisma.$transaction ??= jest.fn(
    async (run: (tx: AnyRecord) => Promise<unknown>) => run(prisma),
  );
  const audit: AnyRecord = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  };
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
  return { service, received, semPermissao, audit };
}

/** Milissegundos entre a chamada da transicao e o evento na mao do cliente. */
async function timed<T>(action: () => Promise<T>) {
  const startedAt = Date.now();
  const result = await action();
  return { result, elapsedMs: Date.now() - startedAt };
}

function expectDeliveryEvent(
  h: { received: Received[]; semPermissao: Received[] },
  transition: string,
) {
  expect(h.received).toHaveLength(1);
  expect(h.received[0].rooms).toEqual([DELIVERY_ROOM]);
  expect(h.received[0].event).toBe('delivery.updated');
  expect(h.received[0].payload).toMatchObject({
    event: 'delivery.updated',
    tenantId: TENANT,
    branchId: BRANCH,
    data: { deliveryOrderId: DELIVERY_ID, transition },
  });
  // A metade que sobrevive a uma renomeacao de sala: quem nao tem
  // `delivery.view` nao recebe entrega nenhuma, em nenhuma transicao.
  expect(h.semPermissao).toHaveLength(0);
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
          version: 0,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        // Sem paradas a otimizacao retorna cedo: o que este spec mede e o
        // aviso, e a rota otimizada tem prova propria.
        findMany: jest.fn().mockResolvedValue([]),
      },
      deliveryIncident: emptyDeliveryIncidentDelegate(),
      deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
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

    expectDeliveryEvent(h, 'assign');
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
          code: 'ENT-1',
          customerName: 'Cliente',
          distanceMeters: 4_200,
          totalCents: 5_000,
          paymentStatus: null,
          paymentMethod: null,
          routeSeq: 1,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        /*
         * O DESPACHO PASSOU A SER POR CORRIDA (19/09/2026): ele re-otimiza a
         * fila e depois le as ASSIGNED do entregador. Fila vazia aqui e o caso
         * de UMA parada — a otimizacao sai cedo e a corrida cai de volta na
         * entrega do clique. O que este spec mede continua sendo o AVISO.
         */
        findMany: jest.fn().mockResolvedValue([]),
      },
      order: { findFirst: jest.fn().mockResolvedValue({ status: 'READY' }) },
      // O DESPACHO PASSOU A DECIDIR O CODIGO DA PORTA (19/09/2026), e para
      // isso le ticket e conta do pedido. A bancada cresce; as asserções
      // deste arquivo nao mudam uma linha — o que elas medem continua sendo a
      // distancia e o aviso.
      publicOrderTicket: { findFirst: jest.fn().mockResolvedValue(null) },
      bill: { findFirst: jest.fn().mockResolvedValue(null) },
      deliveryIncident: emptyDeliveryIncidentDelegate(),
      deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
      courier: { update: jest.fn().mockResolvedValue(undefined) },
      // O despacho pergunta pela corrida fisicamente ativa (Entregas V3,
      // 5.1): nenhuma corrida aberta, o entregador sai.
      deliveryRun: { findMany: jest.fn().mockResolvedValue([]) },
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          latitude: -23.55,
          longitude: -46.63,
        }),
      },
      // Forma de CALLBACK, como o proxy da idempotencia exige em producao.
      $transaction: jest.fn((operacao: unknown) => {
        if (typeof operacao !== 'function') {
          throw new Error('IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK');
        }
        return (operacao as (tx: AnyRecord) => Promise<unknown>)({
          // As travas do nucleo da saida (8.7): entregas por id, depois o
          // entregador. Todas concedidas aqui.
          $queryRaw: jest.fn().mockResolvedValue([{ id: 'travada' }]),
          deliveryOrder: {
            update: jest.fn().mockResolvedValue({}),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
          deliveryIncident: emptyDeliveryIncidentDelegate(),
          deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
          courier: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
          // O DESPACHO CRIA A CORRIDA (26/09/2026) na mesma transacao que
          // carimba DISPATCHED, e refaz a checagem da corrida ativa sob a
          // trava do entregador (5.1). O que este spec mede continua sendo o
          // AVISO.
          deliveryRun: {
            create: jest.fn().mockResolvedValue(undefined),
            findMany: jest.fn().mockResolvedValue([]),
          },
          // A revisao 1 do plano nasce junto com a corrida (Entregas V3 5.2).
          deliveryRunPlanRevision: {
            create: jest.fn().mockResolvedValue(undefined),
          },
        });
      }),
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

    expectDeliveryEvent(h, 'dispatch');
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
        // V3: a leitura do nucleo da conclusao fisica, sob a trava. Pedido
        // INTERNAL (o passe conclui): so o fato, e o spec mede a ORDEM do aviso.
        findFirst: jest.fn().mockResolvedValue({
          id: DELIVERY_ID,
          code: 'ENT-1',
          status: 'DELIVERED',
          deliveredAt: new Date('2026-09-19T20:00:00.000Z'),
          runId: null,
          orderId: 'order-1',
          order: {
            id: 'order-1',
            origin: 'INTERNAL',
            channel: 'DELIVERY',
            status: 'READY',
          },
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
    const prisma: AnyRecord = {
      deliveryOrder: {
        findFirst: jest.fn().mockResolvedValue({
          id: DELIVERY_ID,
          order: { bill: { id: 'bill-1' } },
        }),
      },
    };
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
    expectDeliveryEvent(h, 'settle');
    expect(elapsedMs).toBeLessThan(REALTIME_BUDGET_MS);
  });

  /**
   * Pedido do iFood cuja matriz de autoridade deixa a conta com o parceiro:
   * nao existe conta local, e ate 22/08/2026 a baixa era recusada — a corrida
   * ficava em rota para sempre e o motoboy nunca "voltava". Pago no
   * aplicativo fecha sem dinheiro; cobrar na porta sem conta continua
   * recusado, com a causa escrita.
   */
  describe('pedido de canal sem conta local', () => {
    const actor = {
      sub: 'operador-1',
      tenantId: TENANT,
      branchId: BRANCH,
      email: 'operador@mawall.invalid',
      authVersion: 1,
    };

    it('pago no aplicativo baixa sem registrar dinheiro e avisa a filial', async () => {
      const settled = {
        id: DELIVERY_ID,
        paymentStatus: 'PREPAID',
        amountReceivedCents: 0,
        changeCents: 0,
        courierId: COURIER_ID,
        returnedAt: null,
      };
      const tx: AnyRecord = {
        deliveryOrder: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirstOrThrow: jest.fn().mockResolvedValue({ arrivedAt: null }),
          update: jest.fn().mockResolvedValue(settled),
        },
        $queryRaw: jest.fn().mockResolvedValue([{ id: DELIVERY_ID }]),
        bill: { findFirstOrThrow: jest.fn() },
        externalPaymentRecord: { create: jest.fn() },
      };
      const prisma: AnyRecord = {
        deliveryOrder: {
          findFirst: jest.fn().mockResolvedValue({
            id: DELIVERY_ID,
            order: {
              origin: 'IFOOD',
              bill: null,
              channelLink: { prepaid: true },
            },
          }),
        },
        $transaction: jest.fn(
          async (run: (client: AnyRecord) => Promise<unknown>) => run(tx),
        ),
      };
      const h = buildService(prisma, {
        bills: { closeBillWithin: jest.fn() },
      });

      const result = await h.service.completeDelivery(
        TENANT,
        BRANCH,
        DELIVERY_ID,
        {},
        actor,
      );

      expect(result).toMatchObject({
        ok: true,
        paymentStatus: 'PREPAID',
        receivedCents: 0,
        awaitingCourierReturn: true,
      });
      // Nenhum dinheiro: sem recebimento, sem caixa, sem conta fechada.
      expect(tx.externalPaymentRecord.create).not.toHaveBeenCalled();
      expect(tx.bill.findFirstOrThrow).not.toHaveBeenCalled();
      // A porta do dinheiro pergunta pelo carimbo do dinheiro: o status diz
      // que ja saiu da loja, `settledAt: null` diz que ninguem baixou ainda.
      expect(tx.deliveryOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { in: ['DISPATCHED', 'DELIVERED'] },
            settledAt: null,
          }),
          data: expect.objectContaining({ status: 'DELIVERED' }),
        }),
      );
      expectDeliveryEvent(h, 'settle');
    });

    it('cobrar na porta sem conta continua recusado, com a causa escrita', async () => {
      const prisma: AnyRecord = {
        deliveryOrder: {
          findFirst: jest.fn().mockResolvedValue({
            id: DELIVERY_ID,
            order: {
              origin: 'IFOOD',
              bill: null,
              channelLink: { prepaid: false },
            },
          }),
        },
        $transaction: jest.fn(),
      };
      const h = buildService(prisma, {});
      await expect(
        h.service.completeDelivery(TENANT, BRANCH, DELIVERY_ID, {}, actor),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'DELIVERY_BILL_REQUIRED' }),
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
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
          version: 0,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(0),
      },
      // `updateMany` com tenant/filial no WHERE: a liberacao do entregador e a
      // MESMA rotina do cancelamento e da desatribuicao.
      deliveryIncident: emptyDeliveryIncidentDelegate(),
      deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
      courier: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const h = buildService(prisma);

    const { elapsedMs } = await timed(() =>
      h.service.confirmReturn(TENANT, BRANCH, DELIVERY_ID, {}),
    );

    expectDeliveryEvent(h, 'return');
    expect(elapsedMs).toBeLessThan(REALTIME_BUDGET_MS);
  });
});
