import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import type { AdapterRegistryService } from './adapter-registry.service';
import {
  applyChannelDriverRequestEvents,
  ChannelShippingService,
} from './channel-shipping.service';
import { IntegrationAdapterError } from './contracts/integration-adapter';
import type { IntegrationConnectionsService } from './integration-connections.service';

jest.setTimeout(60_000);

/**
 * V2-C11 EM POSTGRES: "PARCEIRO ACEITOU, A RESPOSTA SE PERDEU" (Entregas V3,
 * incremento 9).
 *
 * `channel-shipping.service.spec.ts` prova a regra com o Prisma dublado: o
 * segundo clique que encontra `REQUESTED` para. O que faltava era a CORRIDA de
 * verdade, no banco: dois cliques (duas instancias da API, dois pools) que
 * leram a linha ainda `QUOTED` e passaram pela conferencia de "ja esta vivo"
 * ANTES de qualquer um reservar. Quem decide ai nao e o `if` do servico — e o
 * `UPDATE ... WHERE status NOT IN (REQUESTED, ASSIGNED)` sob a trava de linha
 * do Postgres. Um so reserva; o outro leva 409 sem falar com o parceiro.
 *
 * Depois o primeiro pedido chega ao parceiro e a RESPOSTA SE PERDE (erro
 * `retryable`, que nao prova recusa): a linha fica `REQUESTED` com a marca de
 * resposta nao confirmada, e nem um terceiro clique, nem uma nova cotacao
 * mobilizam outro motoboy. So o evento `REQUEST_DRIVER_SUCCESS` do polling leva
 * a `ASSIGNED` — uma vez, mesmo reentregue.
 *
 * O PARCEIRO AQUI E UM DUBLE que registra cada chamada: a reconciliacao com o
 * iFood Sob Demanda de verdade exige o sandbox do parceiro, que nao existe
 * nesta execucao (bloqueado, ver `execucao.md`, incremento 9). O que este
 * arquivo prova e a regra LOCAL, no banco real e descartavel.
 */

const QUOTE_ID = 'quote-corrida-c11';
const EXTERNAL_ORDER_ID = 'ifood-order-c11';

describe('V2-C11: segundo pedido de entregador contra a linha REQUESTED (integracao)', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let deliveryId: string;
  let requestRowId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    // Duas instancias da API: dois pools, duas conexoes.
    prismaA = harness.createPrisma(configService(connectionString));
    prismaB = harness.createPrisma(configService(connectionString));
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  afterAll(async () => {
    await Promise.all([prismaA?.onModuleDestroy(), prismaB?.onModuleDestroy()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    deliveryId = randomUUID();
    requestRowId = randomUUID();
    await harness.createTenant(prismaA, {
      data: {
        id: tenantId,
        name: 'Corrida do entregador do parceiro',
        slug: `c11-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      await prismaA.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Loja C11',
          slug: `c11-${randomUUID()}`,
          latitude: -23.55,
          longitude: -46.63,
        },
      });
      await prismaA.integrationConnection.create({
        data: {
          id: connectionId,
          tenantId,
          branchId,
          provider: 'ifood',
          adapterVersion: 1,
          displayName: 'iFood (duble)',
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          config: { merchantId: 'MERCHANT-PLACEHOLDER' },
        },
      });
      // Sem a linha da matriz o kill switch nega COMMAND_PROVIDER, e "um
      // pedido so" seria verdade por omissao.
      await prismaA.integrationAuthorityPolicy.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          entityType: IntegrationEntityType.ORDER,
          authorityMode: IntegrationAuthorityMode.ASSISTED_WRITE,
          reason: 'Fixture: pedido de entregador liberado para o teste',
        },
      });
      await prismaA.deliveryOrder.create({
        data: {
          id: deliveryId,
          tenantId,
          branchId,
          code: '#D-1011',
          customerName: 'Cliente C11',
          addressLine: 'Rua do Parceiro, 11',
          latitude: -23.56,
          longitude: -46.64,
          items: [{ name: 'Prato', qty: 1 }],
          totalCents: 4_000,
          status: 'PENDING',
        },
      });
      // A cotacao ja gravada, com o pedido externo ja registrado: o caminho
      // e so o `requestDriver` (o registro tem o seu proprio marcador).
      await prismaA.channelDriverRequest.create({
        data: {
          id: requestRowId,
          tenantId,
          branchId,
          connectionId,
          deliveryOrderId: deliveryId,
          externalOrderId: EXTERNAL_ORDER_ID,
          quoteId: QUOTE_ID,
          feeCents: 1_290,
          etaMinutes: 30,
          quoteExpiresAt: new Date(Date.now() + 10 * 60_000),
          status: 'QUOTED',
        },
      });
    });
  });

  ti(
    'dois cliques que leram QUOTED: o UPDATE condicionado do Postgres reserva UM; a resposta perdida deixa REQUESTED; terceiro clique e nova cotacao nao chamam outro motoboy; so o evento leva a ASSIGNED, uma vez',
    async () => {
      const partner = new ScriptedShippingPartner();
      /*
       * A BARREIRA: os dois cliques so seguem quando OS DOIS ja leram a linha
       * `QUOTED` e passaram pela conferencia `isLive` — a leitura da conexao
       * (`partner()`) vem depois dela e antes da reserva. Sem a barreira, o
       * segundo clique quase sempre chegaria depois da reserva e seria barrado
       * pelo `if`, e o teste nao exercitaria o banco.
       */
      const barrier = twoPartyBarrier();
      const serviceA = shippingService(
        gatedAtConnectionLookup(prismaA, barrier),
        partner,
      );
      const serviceB = shippingService(
        gatedAtConnectionLookup(prismaB, barrier),
        partner,
      );

      const results = await Promise.allSettled([
        serviceA.request(operator(), {
          deliveryOrderId: deliveryId,
          quoteId: QUOTE_ID,
        }),
        serviceB.request(operator(), {
          deliveryOrderId: deliveryId,
          quoteId: QUOTE_ID,
        }),
      ]);
      expect(barrier.arrivals()).toBe(2);

      // Um clique perdeu a reserva no banco: 409 ALREADY_LIVE, sem parceiro.
      const refused = results.filter(
        (result) =>
          result.status === 'rejected' &&
          conflictCode(result.reason) ===
            'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE',
      );
      expect(refused).toHaveLength(1);
      // O outro falou com o parceiro e a resposta se perdeu: 409 de resposta
      // nao confirmada, e NAO de recusa.
      const unconfirmed = results.filter(
        (result) =>
          result.status === 'rejected' &&
          conflictCode(result.reason) ===
            'CHANNEL_SHIPPING_REQUEST_UNCONFIRMED',
      );
      expect(unconfirmed).toHaveLength(1);
      // A MEDIDA: um pedido de entregador chegou ao parceiro.
      expect(partner.requestDriverCalls).toEqual([
        { externalOrderId: EXTERNAL_ORDER_ID, quoteId: QUOTE_ID },
      ]);

      const afterRace = await readRow(prismaA);
      expect(afterRace.status).toBe('REQUESTED');
      expect(afterRace.failureReason).toMatch(/^RESPOSTA_NAO_CONFIRMADA:/);

      // Terceiro clique, com a linha REQUESTED: barrado antes do parceiro.
      await expect(
        shippingService(prismaB, partner).request(operator(), {
          deliveryOrderId: deliveryId,
          quoteId: QUOTE_ID,
        }),
      ).rejects.toMatchObject({
        response: { code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE' },
      });
      // Nova cotacao por cima do pedido vivo: recusada, a cotacao fica.
      await expect(
        shippingService(prismaA, partner).quote(operator(), {
          deliveryOrderId: deliveryId,
        }),
      ).rejects.toMatchObject({
        response: { code: 'CHANNEL_SHIPPING_REQUEST_ALREADY_LIVE' },
      });
      expect(partner.requestDriverCalls).toHaveLength(1);
      expect(partner.quoteCalls).toBe(0);
      expect(await readRow(prismaA)).toEqual(afterRace);

      /*
       * A RECONCILIACAO: o evento do polling diz que o parceiro aceitou. Ele
       * chega duas vezes (o polling reentrega ate o ack) e conta uma.
       */
      const connection = { id: connectionId, tenantId, branchId };
      const success = [
        { fullCode: 'REQUEST_DRIVER_SUCCESS', orderId: EXTERNAL_ORDER_ID },
      ];
      const first = await prismaA.$transaction((tx) =>
        applyChannelDriverRequestEvents(tx, connection, success),
      );
      const again = await prismaB.$transaction((tx) =>
        applyChannelDriverRequestEvents(tx, connection, success),
      );
      expect([first, again]).toEqual([1, 0]);
      expect(await readRow(prismaA)).toMatchObject({
        status: 'ASSIGNED',
        failureReason: null,
        quoteId: QUOTE_ID,
        externalOrderId: EXTERNAL_ORDER_ID,
      });
      // E um clique atrasado depois do ASSIGNED continua sem efeito.
      await expect(
        shippingService(prismaA, partner).request(operator(), {
          deliveryOrderId: deliveryId,
          quoteId: QUOTE_ID,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(partner.requestDriverCalls).toHaveLength(1);
      // Uma linha de pedido para a entrega, sempre.
      expect(
        await prismaA.channelDriverRequest.count({
          where: { tenantId, branchId, deliveryOrderId: deliveryId },
        }),
      ).toBe(1);
    },
  );

  function operator(): JwtPayload {
    return {
      sub: 'operador-c11',
      tenantId,
      branchId,
      email: 'operador.c11@mawall.invalid',
    };
  }

  function readRow(prisma: PrismaService) {
    return prisma.channelDriverRequest.findFirstOrThrow({
      where: { id: requestRowId, tenantId, branchId },
      select: {
        status: true,
        failureReason: true,
        quoteId: true,
        externalOrderId: true,
        trackingUrl: true,
      },
    });
  }

  function shippingService(
    prisma: PrismaService,
    partner: ScriptedShippingPartner,
  ): ChannelShippingService {
    // O registro e as conexoes resolvem o DUBLE do parceiro; o resto (banco,
    // kill switch, reserva, marcas) e o servico de producao.
    const registry = {
      get: () => partner,
    } as unknown as AdapterRegistryService;
    const connections = {
      context: (connection: {
        id: string;
        tenantId: string;
        branchId: string;
      }) => ({
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        secretRef: null,
        config: {},
      }),
    } as unknown as IntegrationConnectionsService;
    const audit = {
      create: () => Promise.resolve(undefined),
    } as unknown as AuditLogService;
    return new ChannelShippingService(
      prisma,
      connections,
      registry,
      new RealtimeService(),
      audit,
    );
  }
});

/**
 * O parceiro dublado: registra cada chamada e, no pedido de entregador, faz o
 * que o iFood faz num timeout — nada que prove recusa (`retryable`).
 */
class ScriptedShippingPartner {
  readonly requestDriverCalls: Array<{
    externalOrderId: string;
    quoteId: string | null;
  }> = [];
  quoteCalls = 0;

  fetchDeliveryQuote = () => {
    this.quoteCalls += 1;
    return Promise.resolve({ quoteId: 'quote-que-nao-deveria-existir' });
  };

  requestDriver = (
    _context: unknown,
    externalOrderId: string,
    quoteId: string | null,
  ) => {
    this.requestDriverCalls.push({ externalOrderId, quoteId });
    return Promise.reject(
      new IntegrationAdapterError(
        'IFOOD_SHIPPING_TIMEOUT',
        'o parceiro nao respondeu a tempo',
        true,
      ),
    );
  };
}

/** Os dois lados so seguem quando os dois chegaram. */
function twoPartyBarrier() {
  let count = 0;
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    arrive(): Promise<void> {
      count += 1;
      if (count === 2) open();
      return opened;
    },
    arrivals: () => count,
  };
}

/**
 * O MESMO PrismaService, com a leitura da conexao (`partner()`) esperando a
 * barreira. Todo o resto — a leitura da linha, o kill switch, a reserva — vai
 * direto ao banco.
 */
function gatedAtConnectionLookup(
  prisma: PrismaService,
  barrier: ReturnType<typeof twoPartyBarrier>,
): PrismaService {
  const connections = new Proxy(prisma.integrationConnection, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (property !== 'findFirst' || typeof value !== 'function') return value;
      return async (...args: unknown[]) => {
        await barrier.arrive();
        return (value as (...a: unknown[]) => Promise<unknown>).apply(
          target,
          args,
        );
      };
    },
  });
  return new Proxy(prisma, {
    get(target, property, receiver) {
      if (property === 'integrationConnection') return connections;
      const value = Reflect.get(target, property, receiver) as unknown;
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

function conflictCode(reason: unknown): string | null {
  if (!(reason instanceof ConflictException)) return null;
  const response = reason.getResponse() as { code?: unknown };
  return typeof response.code === 'string' ? response.code : null;
}

function configService(connectionString: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as ConfigService;
}
