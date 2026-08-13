import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PaymentMethod, Prisma } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CashRegistersService } from './cash-registers.service';
import { CashWalletService } from './cash-wallet.service';

jest.setTimeout(45_000);

const AMOUNT_CENTS = 1_000;
const SECOND_AMOUNT_CENTS = 2_500;

type Fixture = Awaited<ReturnType<typeof seedRace>>;
type AuditEntry = { action: string; metadata?: Record<string, unknown> };

/**
 * OS TRÊS DESTINOS RIVAIS, com o serviço real de cada um. Provar exclusão mútua
 * com um dublê do outro lado provaria só a minha própria expectativa.
 */
type Rival = {
  label: string;
  /** A coluna de `ExternalPaymentRecord` que este destino carimba. */
  column: string;
  run: (
    registers: CashRegistersService,
    fixture: Fixture,
    paymentIds: string[],
  ) => Promise<number>;
};

const RIVALS: Rival[] = [
  {
    label: 'vinculo ao caixa',
    column: 'cashRegisterId',
    async run(registers, fixture, paymentIds) {
      const outcome = await registers.linkPayments(
        actor(fixture, 'operador-b'),
        fixture.registerId,
        paymentIds,
      );
      return outcome.linked;
    },
  },
  {
    label: 'conferido fora do caixa',
    column: 'reviewedOutsideCashAt',
    async run(registers, fixture, paymentIds) {
      const outcome = await registers.markReviewedOutside(
        actor(fixture, 'operador-b'),
        paymentIds,
      );
      return outcome.reviewed;
    },
  },
  {
    label: 'ignorado com justificativa',
    column: 'ignoredAt',
    async run(registers, fixture, paymentIds) {
      const outcome = await registers.ignorePayments(
        actor(fixture, 'operador-b'),
        paymentIds,
        'Lancado em duplicidade',
      );
      return outcome.ignored;
    },
  },
];

/**
 * GUARDAR NA CARTEIRA É UM DOS QUATRO DESTINOS — e escolher destino não pode
 * ser "ler agora, escrever depois".
 *
 * O DEFEITO QUE ESTES TESTES REPROVAM. `hold` lia os pagamentos elegíveis com
 * um `findMany` FORA de transação (sem caixa, sem conferido-fora, sem ignorado,
 * sem entrada de carteira) e inseria as entradas em seguida. Entre a leitura e
 * a escrita cabe o expediente inteiro: o mesmo pagamento podia ser vinculado a
 * um caixa, assinado como conferido fora ou ignorado com justificativa. A
 * inserção acontecia assim mesmo. O dinheiro terminava com DOIS destinos, cada
 * um com a sua auditoria, e era contado duas vezes no fechamento — a gaveta e a
 * carteira somando o mesmo recebimento.
 *
 * E o relatório mentia ainda antes disso: o valor era somado sobre as linhas
 * PRÉ-LIDAS enquanto a contagem vinha do que o `skipDuplicates` de fato
 * inseriu. Um segundo clique registrava no livro `held: 0` com valor positivo —
 * uma guarda de mil reais que não guardou nada.
 *
 * POR QUE PRECISA DE DUAS CONEXÕES REAIS. A corrida acontece entre dois
 * snapshots do Postgres. Mock de Prisma prova, no máximo, que o filtro que eu
 * mesmo escrevi foi chamado; ele não tem snapshot, não tem trava de linha e
 * portanto não tem como reprovar isto. O outro lado da corrida também é serviço
 * de verdade (`CashRegistersService`): os três destinos rivais moram lá, e um
 * mock deles provaria só a minha própria expectativa.
 */
describe('Cash wallet hold race', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let prismaControl: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl);
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([
      prismaA.onModuleInit(),
      prismaB.onModuleInit(),
      prismaControl.onModuleInit(),
    ]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Cash wallet race tenant',
        slug: `wallet-race-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // O razão financeiro não é destrutível por efeito colateral: entrada da
      // carteira -> pagamento e recebimento -> conta são RESTRICT. A limpeza
      // desce a árvore na mão.
      await prismaControl.cashWalletEntry.deleteMany({ where: { tenantId } });
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.cashRegister.deleteMany({ where: { tenantId } });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      await prismaControl.outboxEvent.deleteMany({ where: { tenantId } });
      await prismaControl.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prismaA.onModuleDestroy(),
      prismaB.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  for (const rival of RIVALS) {
    ti(
      `hold x ${rival.label}: exatamente UM destino vence, e o valor auditado e o conquistado`,
      async () => {
        const fixture = await seedRace(prismaControl, tenantId);
        const gate = createGate();
        const holdSide = buildWallet(
          gatedClient(prismaA, gate, HOLD_BEFORE_WRITE),
        );
        const rivalSide = buildRegisters(prismaB);

        // A carteira decide guardar e congela um instante antes de escrever.
        const held = swallow(
          holdSide.wallet.hold(
            actor(fixture, 'operador-a'),
            [fixture.paymentId],
            'Pagamento fora do horario do caixa',
          ),
        );
        await gate.hit;

        // A outra tela escolhe outro destino para o MESMO dinheiro.
        const disputed = swallow(
          rival.run(rivalSide.registers, fixture, [fixture.paymentId]),
        );
        let rivalSettled = false;
        void disputed.then(() => {
          rivalSettled = true;
        });
        await settledWithin(disputed, 700);
        // O RIVAL TEM DE ESPERAR. Decidir agora é decidir sobre um pagamento cujo
        // destino outra transação já está escrevendo — e é exatamente o que
        // acontecia enquanto a carteira lia fora de transação e sem trava.
        expect(rivalSettled).toBe(false);
        gate.release();

        const holdOutcome = await held;
        const rivalOutcome = await disputed;
        const heldCount = holdOutcome instanceof Error ? 0 : holdOutcome.held;
        const rivalCount = rivalOutcome instanceof Error ? 0 : rivalOutcome;

        // UM PAGAMENTO, UM DESTINO. Somar dois aqui é o mesmo dinheiro entrando
        // na conferência de gaveta e na carteira — contado duas vezes, com
        // auditoria dos dois lados e sem ninguém para explicar a quebra.
        const destinations = await destinationsOf(
          prismaControl,
          fixture.paymentId,
        );
        expect(destinations).toHaveLength(1);
        expect(heldCount + rivalCount).toBe(1);
        expect(destinations[0]).toBe(heldCount === 1 ? 'WALLET' : rival.column);

        // O LIVRO TAMBÉM. Duas auditorias para um destino é a versão escrita da
        // mesma contagem dupla; e o valor tem de ser o CONQUISTADO, nunca o lido
        // antes da escrita.
        const audits = [...holdSide.audits, ...rivalSide.audits];
        expect(audits).toHaveLength(1);
        expect(audits[0].metadata).toMatchObject({
          paymentIds: [fixture.paymentId],
          amountCents: AMOUNT_CENTS,
        });
      },
    );
  }

  ti(
    'conjuntos que se cruzam: cada pagamento termina com UM destino',
    async () => {
      const fixture = await seedRace(prismaControl, tenantId);
      const gate = createGate();
      const holdSide = buildWallet(
        gatedClient(prismaA, gate, HOLD_BEFORE_WRITE),
      );
      const rivalSide = buildRegisters(prismaB);
      const both = [fixture.paymentId, fixture.secondPaymentId];

      const held = swallow(
        holdSide.wallet.hold(
          actor(fixture, 'operador-a'),
          both,
          'Pagamentos fora do horario do caixa',
        ),
      );
      await gate.hit;

      // A ordem INVERTIDA é de propósito: duas chamadas que travam conjuntos
      // cruzados em ordens opostas morrem de deadlock. Quem trava em ordem de id
      // faz a segunda apenas esperar.
      const disputed = swallow(
        rivalSide.registers.linkPayments(
          actor(fixture, 'operador-b'),
          fixture.registerId,
          [...both].reverse(),
        ),
      );
      let rivalSettled = false;
      void disputed.then(() => {
        rivalSettled = true;
      });
      await settledWithin(disputed, 700);
      expect(rivalSettled).toBe(false);
      gate.release();

      const holdOutcome = await held;
      const rivalOutcome = await disputed;
      // Deadlock aqui seria o defeito da ordem de trava, e chega como erro do
      // Postgres nos dois lados — por isso ele reprova em vez de virar "0
      // conquistados".
      if (holdOutcome instanceof Error) throw holdOutcome;
      if (rivalOutcome instanceof Error) throw rivalOutcome;

      for (const paymentId of both) {
        await expect(
          destinationsOf(prismaControl, paymentId),
        ).resolves.toHaveLength(1);
      }
      // Os dois lados juntos decidiram o destino dos dois pagamentos, sem
      // sobreposição e sem nenhum ficar sem destino.
      expect(holdOutcome.held + rivalOutcome.linked).toBe(2);

      // E o livro soma exatamente o dinheiro que existe: nem um centavo contado
      // duas vezes, nem um centavo sem dono.
      const audited = [...holdSide.audits, ...rivalSide.audits].reduce(
        (total, entry) => total + auditedCents(entry),
        0,
      );
      expect(audited).toBe(AMOUNT_CENTS + SECOND_AMOUNT_CENTS);
    },
  );

  ti(
    'dois hold simultaneos: uma entrada, uma auditoria, um valor',
    async () => {
      const fixture = await seedRace(prismaControl, tenantId);
      const gate = createGate();
      const sideA = buildWallet(gatedClient(prismaA, gate, HOLD_BEFORE_WRITE));
      const sideB = buildWallet(prismaB);

      const first = swallow(
        sideA.wallet.hold(
          actor(fixture, 'operador-a'),
          [fixture.paymentId],
          'Pagamento fora do horario do caixa',
        ),
      );
      await gate.hit;

      // O segundo clique — a mesma tela, o mesmo botão, o mesmo dinheiro.
      const second = swallow(
        sideB.wallet.hold(
          actor(fixture, 'operador-b'),
          [fixture.paymentId],
          'Pagamento fora do horario do caixa',
        ),
      );
      let secondSettled = false;
      void second.then(() => {
        secondSettled = true;
      });
      await settledWithin(second, 700);
      expect(secondSettled).toBe(false);
      gate.release();

      const outcomes = [await first, await second];
      const winners = outcomes.filter(
        (outcome): outcome is { held: number; amountCents: number } =>
          !(outcome instanceof Error),
      );

      expect(winners).toHaveLength(1);
      expect(winners[0]).toEqual({ held: 1, amountCents: AMOUNT_CENTS });
      await expect(
        prismaControl.cashWalletEntry.count({
          where: { tenantId: fixture.tenantId, paymentId: fixture.paymentId },
        }),
      ).resolves.toBe(1);

      // O DEFEITO MAIS CARO ERA ESTE: quem perdia o índice único auditava
      // `heldCount: 0` com `amountCents` cheio. O livro registrava uma guarda de
      // mil reais que não guardou nada — e a conferência nunca fecha contra um
      // livro assim.
      const audits = [...sideA.audits, ...sideB.audits];
      expect(audits).toHaveLength(1);
      expect(audits[0].metadata).toMatchObject({
        heldCount: 1,
        amountCents: AMOUNT_CENTS,
      });
    },
  );

  for (const rival of RIVALS) {
    ti(
      `dinheiro que ja foi para ${rival.label} nao entra na carteira`,
      async () => {
        const fixture = await seedRace(prismaControl, tenantId);
        const rivalSide = buildRegisters(prismaControl);
        const holdSide = buildWallet(prismaControl);

        await rival.run(rivalSide.registers, fixture, [fixture.paymentId]);

        // Sem corrida nenhuma: dois cliques bastam para o mesmo dinheiro ser
        // conferido duas vezes se a carteira não reler o destino.
        await expect(
          holdSide.wallet.hold(
            actor(fixture, 'operador-a'),
            [fixture.paymentId],
            'Pagamento fora do horario do caixa',
          ),
        ).rejects.toThrow(/destino/i);

        await expect(
          destinationsOf(prismaControl, fixture.paymentId),
        ).resolves.toEqual([rival.column]);
        expect(holdSide.audits).toHaveLength(0);
      },
    );
  }
});

// ---------------------------------------------------------------------------

/** Onde o dinheiro deste pagamento está. Mais de um item é o defeito. */
async function destinationsOf(prisma: PrismaService, paymentId: string) {
  const payment = await prisma.externalPaymentRecord.findFirstOrThrow({
    where: { id: paymentId },
  });
  const entry = await prisma.cashWalletEntry.findFirst({
    where: { paymentId },
  });
  const found: string[] = [];
  if (payment.cashRegisterId !== null) found.push('cashRegisterId');
  if (payment.reviewedOutsideCashAt !== null)
    found.push('reviewedOutsideCashAt');
  if (payment.ignoredAt !== null) found.push('ignoredAt');
  if (entry) found.push('WALLET');
  return found;
}

/** O valor que a auditoria registrou — zero quando ela não registrou nenhum. */
function auditedCents(entry: AuditEntry) {
  const value = entry.metadata?.amountCents;
  return typeof value === 'number' ? value : 0;
}

function buildAudit() {
  const audits: AuditEntry[] = [];
  const create = jest.fn((entry: AuditEntry) => {
    audits.push(entry);
    return Promise.resolve(undefined);
  });
  const createWithin = jest.fn((_tx: unknown, entry: AuditEntry) => {
    audits.push(entry);
    return Promise.resolve(undefined);
  });
  return {
    audits,
    service: { create, createWithin } as unknown as AuditLogService,
  };
}

function realtimeStub() {
  return {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
}

function buildWallet(prisma: PrismaService) {
  const audit = buildAudit();
  return {
    audits: audit.audits,
    wallet: new CashWalletService(prisma, audit.service, realtimeStub()),
  };
}

function buildRegisters(prisma: PrismaService) {
  const audit = buildAudit();
  return {
    audits: audit.audits,
    registers: new CashRegistersService(
      prisma,
      audit.service,
      realtimeStub(),
      {
        getEffectiveSettings: jest.fn().mockResolvedValue({}),
      } as unknown as SettingsService,
      { createOrUpdate: jest.fn() } as unknown as OperationalAlertsService,
    ),
  };
}

function actor(fixture: Fixture, sub: string): JwtPayload {
  return {
    sub,
    tenantId: fixture.tenantId,
    branchId: fixture.branchId,
    email: `${sub}@mawall.invalid`,
    authVersion: 1,
  };
}

// ---------------------------------------------------------------------------
// Gate de um lado só: A congela, B roda ou espera pela trava. Uma barreira
// simétrica travaria o teste DEPOIS da correção, porque B nunca passaria.
// ---------------------------------------------------------------------------

type Gate = {
  hit: Promise<void>;
  waitIfArmed: () => Promise<void>;
  release: () => void;
};

function createGate(): Gate {
  let armed = true;
  let resolveHit!: () => void;
  let resolveRelease!: () => void;
  const hit = new Promise<void>((resolve) => (resolveHit = resolve));
  const released = new Promise<void>((resolve) => (resolveRelease = resolve));
  return {
    hit,
    async waitIfArmed() {
      if (!armed) return;
      armed = false;
      resolveHit();
      await released;
    },
    release: () => resolveRelease(),
  };
}

type GateTarget = { model: string; method: string };

/**
 * O instante em que `hold` JÁ DECIDIU e AINDA NÃO ESCREVEU. O alvo tem de
 * existir NOS DOIS estados do código, senão o gate deixa de medir a corrida e
 * passa a travar o teste:
 *
 *  - hoje, a consulta da carteira acontece DENTRO da transação e DEPOIS da
 *    trava do pagamento — congelar aqui deixa o rival esperando a trava, que é
 *    exatamente o comportamento sob prova;
 *  - na versão que só lia e escrevia, a inserção vinha logo após um `findMany`
 *    sem transação e sem trava nenhuma — congelar aqui deixa o rival passar na
 *    frente e a inserção acontecer assim mesmo, que é o defeito.
 */
const HOLD_BEFORE_WRITE: GateTarget[] = [
  { model: 'cashWalletEntry', method: 'findMany' },
  { model: 'cashWalletEntry', method: 'createMany' },
];

type GatedDelegate = Record<string, (...args: unknown[]) => Promise<unknown>>;

/**
 * O mesmo gate para os dois formatos de chamada: direto no client (a versão sem
 * transação) e dentro de `$transaction` (a de hoje).
 */
function gatedClient<T extends object>(
  client: T,
  gate: Gate,
  targets: GateTarget[],
): T {
  return new Proxy(client, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof property !== 'string') return value;

      if (property === '$transaction' && typeof value === 'function') {
        const run = value as (
          handler: (tx: Prisma.TransactionClient) => Promise<unknown>,
          options?: unknown,
        ) => Promise<unknown>;
        return (
          handler: (tx: Prisma.TransactionClient) => Promise<unknown>,
          options?: unknown,
        ) =>
          run.call(
            target,
            (tx: Prisma.TransactionClient) =>
              handler(gatedClient(tx, gate, targets)),
            options,
          );
      }

      const methods = targets
        .filter((entry) => entry.model === property)
        .map((entry) => entry.method);
      if (methods.length === 0 || typeof value !== 'object' || value === null) {
        return value;
      }

      return new Proxy(value as GatedDelegate, {
        get(inner, innerProperty) {
          if (
            typeof innerProperty !== 'string' ||
            !methods.includes(innerProperty)
          ) {
            return Reflect.get(inner, innerProperty, inner) as unknown;
          }
          return async (...args: unknown[]) => {
            await gate.waitIfArmed();
            return inner[innerProperty](...args);
          };
        },
      });
    },
  });
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

async function settledWithin(promise: Promise<unknown>, ms: number) {
  await Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}

// ---------------------------------------------------------------------------

async function seedRace(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const orderId = randomUUID();
  const billId = randomUUID();
  const paymentId = randomUUID();
  const secondPaymentId = randomUUID();
  const registerId = randomUUID();
  const total = AMOUNT_CENTS + SECOND_AMOUNT_CENTS;

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `wallet-race-branch-${randomUUID()}`,
    },
  });
  // `Bill_origin_check`: fora de DINE_IN a conta tem `orderId` e NÃO tem
  // `tableSessionId`. O balcão é o caminho que produz pagamento sem caixa.
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `BAL-${randomUUID().slice(0, 8)}`,
      channel: 'COUNTER',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: total,
      totalCents: total,
    },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId,
      branchId,
      orderId,
      channel: 'COUNTER',
      status: 'PAID',
      subtotalCents: total,
      totalCents: total,
      paidCents: total,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      nameSnapshot: 'Marmita',
      quantity: 1,
      unitPriceCents: total,
      totalCents: total,
    },
  });
  await prisma.cashRegister.create({
    data: {
      id: registerId,
      tenantId,
      branchId,
      name: 'Caixa do dia',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
  // `ExternalPaymentRecord_change_check`: valor positivo, entregue >= devido e
  // troco exatamente a diferença.
  for (const [id, amountCents] of [
    [paymentId, AMOUNT_CENTS],
    [secondPaymentId, SECOND_AMOUNT_CENTS],
  ] as const) {
    await prisma.externalPaymentRecord.create({
      data: {
        id,
        tenantId,
        branchId,
        billId,
        method: PaymentMethod.CASH,
        amountCents,
        tenderedCents: amountCents,
        createdBy: 'integration-actor',
      },
    });
  }

  return {
    tenantId,
    branchId,
    billId,
    paymentId,
    secondPaymentId,
    registerId,
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
