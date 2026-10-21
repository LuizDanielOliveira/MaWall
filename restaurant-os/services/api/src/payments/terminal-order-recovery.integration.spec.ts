import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { HttpException, Logger } from '@nestjs/common';
import {
  AlertSeverity,
  AlertStatus,
  BillStatus,
  PaymentMethod,
  Prisma,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { BillSplitInputMode } from '../bills/dto/split-bill.dto';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import type { CashWalletService as CashWalletServiceType } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type {
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import type { StockService } from '../inventory/stock.service';
import type { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  CardTerminalOrdersService,
  type TerminalOrderChargeView,
} from './card-terminal-orders.service';
import { MercadoPagoPixClient } from './mercadopago.client';
import { MercadoPagoPointOrdersClient } from './mercadopago-point-orders.client';
import { PagSeguroClient } from './pagseguro.client';
import { listChargesNeedingAttention } from './payment-attention.query';
import { PaymentChargesService } from './payment-charges.service';
import { PaymentsController } from './payments.controller';
import type {
  PixOnlineProvider,
  PixOnlineProviderRegistry,
} from './pix-online-provider.port';
import {
  POINT_ORDER_ERROR_KINDS,
  PointOrderError,
  type PointOrderErrorKind,
  type PointOrdersRegistry,
} from './point-orders.port';
import {
  FakeMercadoPagoOrdersTransport,
  rotaDeOrders,
  type EntradaDeOrders,
  type RoteiroDeOrders,
  type RotaDeOrders,
} from './testing/fake-mercadopago-orders.transport';

jest.setTimeout(90_000);

/**
 * TOR — A RETOMADA DA COBRANCA NA MAQUININHA COM TELA contra Postgres real: a
 * resposta que se perde, a janela de 90 s, o aviso que nunca chega, o
 * cancelamento sem resposta e o dinheiro que chega com problema. E o "nunca
 * 500" com os dez `kind` do adapter em cada rota (secao 6.12).
 *
 * CONTROLLER, SERVICO, KERNEL E OS DOIS CLIENTES DO MERCADO PAGO SAO OS REAIS.
 * O unico duble e o fio (`FakeMercadoPagoOrdersTransport`, PK-03), embrulhado
 * por `EcoDaCobranca`, que so troca o marcador `__CHARGE__` do corpo roteirizado
 * pela referencia que o proprio POST mandou: o id da cobranca nasce na reserva,
 * dentro da rota, e o roteiro e escrito antes dela.
 *
 * Cada caso tem o `[Sxx]` da matriz de cenarios no nome: a catraca
 * (`apps/web/src/lib/card-terminal-scenario-coverage.contract.test.mjs`) cobra
 * cada id do PK-07 aqui ou no spec de retomada (TOR).
 */

const BILL_TOTAL_CENTS = 4_500;
const DEVICE_ID = 'NEWLAND_N950__SBX0000001';
const CONTA = '1234567890';
const PAYMENT_ID = '9876543210';
const FAKE_TOKEN = 'TEST-token-fake-local-nunca-rede';
const MARCADOR = '__CHARGE__';

describe('Maquininha com tela (Orders) — retomada contra Postgres (TOR)', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let bills: BillsService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  const settingsState = {
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
    locale: 'pt-BR',
    blockBillRequestWithPendingProduction: false,
    allowCourtesy: false,
    requireCourtesyReason: true,
    requireOpenCashRegisterForPayments: false,
    allowPartialPayments: true,
    allowOverpayment: false,
    allowDiscounts: true,
    requireDiscountReason: false,
    defaultDiscountLimitPercent: 100,
    serviceFeePercent: 0,
  };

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
    const config = databaseConfigService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
    bills = billsService(prisma, settingsState);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Terminal orders tenant',
        slug: `terminal-orders-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prismaControl.operationalAlert.deleteMany({ where: { tenantId } });
      await prismaControl.cashWalletEntry.deleteMany({ where: { tenantId } });
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.outboxEvent.deleteMany({ where: { tenantId } });
      await prismaControl.paymentCharge.deleteMany({ where: { tenantId } });
      await prismaControl.paymentTerminal.deleteMany({ where: { tenantId } });
      await prismaControl.paymentProviderAccount.deleteMany({
        where: { tenantId },
      });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      await prismaControl.auditLog.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  /**
   * O provedor montado com os clientes REAIS e o fio trocado. Os registries
   * sao dubles porque so resolvem a credencial (cofre, renovacao), e nada disso
   * e o que este arquivo prova.
   */
  function montar(
    roteiro: RoteiroDeOrders,
    opcoes: {
      release?: Record<string, string>;
      contas?: BillsService;
      auditoria?: boolean;
      platformId?: string | null;
      /** A campainha de dinheiro preso (`PAYMENT_CHARGE_STUCK`), dublada. */
      alertas?: OperationalAlertsService;
    } = {},
  ) {
    const fake = new FakeMercadoPagoOrdersTransport(roteiro);
    const fio = new EcoDaCobranca(fake);
    let platformId = opcoes.platformId ?? null;
    const runtimeConfig = new ConfigService({
      MERCADOPAGO_PLATFORM_ID: platformId,
    });
    const clientesDa = (conta: string) => ({
      ordens: new MercadoPagoPointOrdersClient(
        { accessToken: FAKE_TOKEN, accountRef: conta, environment: 'sandbox' },
        fio,
        { platformId },
      ),
      pix: new MercadoPagoPixClient(
        {
          accessToken: FAKE_TOKEN,
          accountRef: conta,
          environment: 'sandbox',
          notificationUrl:
            'https://mawall.invalid/payments/webhooks/mercadopago',
        },
        fio,
      ),
    });
    // As duas registries resolvem a MESMA conta da filial, como em producao
    // (`payments.module.ts`): trocar o vinculo troca as duas juntas.
    let { ordens, pix } = clientesDa(CONTA);
    const trocarConta = (conta: string) => {
      ({ ordens, pix } = clientesDa(conta));
    };
    const trocarPlatformId = (next: string | null) => {
      platformId = next;
      runtimeConfig.set('MERCADOPAGO_PLATFORM_ID', next);
      ({ ordens, pix } = clientesDa(ordens.accountRef));
    };
    const registry: PointOrdersRegistry = {
      for: () => Promise.resolve(ordens),
    };
    const pixRegistry: PixOnlineProviderRegistry = {
      for: (): Promise<PixOnlineProvider> => Promise.resolve(pix),
      availableFor: () => Promise.resolve(true),
    };
    const charges = new PaymentChargesService(
      prisma,
      new PagSeguroClient(new ConfigService({}), fio),
      opcoes.contas ?? bills,
      harness.tenantContext,
      undefined,
      pixRegistry,
      undefined,
      undefined,
      undefined,
      opcoes.alertas,
      registry,
      opcoes.auditoria ? new AuditLogService(prisma) : undefined,
      runtimeConfig,
    );
    const controller = new PaymentsController(
      charges,
      new IdempotencyService(prisma),
      undefined,
      {
        get: (key: string) =>
          ({
            NODE_ENV: 'test',
            TERMINAL_ORDERS: 'true',
            TERMINAL_PAYMENTS: 'false',
            PUBLIC_PIX_ONLINE: 'true',
            ...opcoes.release,
          })[key],
      } as never,
    );
    return { fake, fio, charges, controller, trocarConta, trocarPlatformId };
  }

  async function semear(
    opcoes: {
      family?: 'SMART' | 'PRO';
      deviceId?: string;
      modeRequestedAt?: Date | null;
    } = {},
  ) {
    const fixture = await seedOccupiedTable(prismaControl, tenantId, '12');
    await prismaControl.paymentProviderAccount.create({
      data: {
        tenantId,
        branchId: fixture.branchId,
        provider: 'mercadopago',
        status: 'ACTIVE',
        externalAccountRef: CONTA,
        credentialRef: 'scoped:v1:0000000000000000:credencial-de-fixture',
        environment: 'sandbox',
        authorizedAt: new Date(),
        createdBy: 'seed',
      },
    });
    const terminal = await prismaControl.paymentTerminal.create({
      data: {
        tenantId,
        branchId: fixture.branchId,
        provider: 'mercadopago',
        deviceId: opcoes.deviceId ?? DEVICE_ID,
        label: 'Salao 1',
        acceptsRemoteOrders: true,
        active: true,
        apiVersion: 'ORDERS',
        inService: true,
        operatingMode: 'PDV',
        family: opcoes.family ?? 'SMART',
        modeRequestedAt: opcoes.modeRequestedAt ?? null,
      },
    });
    const user = actor(fixture.tenantId, fixture.branchId);
    const requested = await bills.requestPayment(user, fixture.billId, {});
    expect(requested.status).toBe(BillStatus.PAYMENT_REQUESTED);
    return { ...fixture, user, terminal };
  }

  function linhas(billId: string) {
    return prismaControl.paymentCharge.findMany({
      where: { tenantId, billId },
      orderBy: { createdAt: 'asc' },
    });
  }

  function lancamentos(billId: string) {
    return prismaControl.externalPaymentRecord.findMany({
      where: { tenantId, billId },
    });
  }

  /**
   * A campainha de dinheiro preso, dublada: so registra o que tocou e o que
   * foi resolvido. O texto, a classe e a referencia sao do servico real
   * (`avisarDinheiroPreso`, `resolverAvisoDeDinheiroPreso`).
   */
  function campainha() {
    // Grava o cartao como o servico real (um ativo por tipo e cobranca): o
    // "ja avisou" da disputa (`disputaJaAvisada`) le a tabela, em qualquer
    // status, e e contra ela que o "nao renasce" se mede.
    const createOrUpdate = jest.fn(async (aviso: AvisoTocado) => {
      const ativo = await prismaControl.operationalAlert.findFirst({
        where: {
          tenantId: aviso.tenantId,
          branchId: aviso.branchId,
          type: aviso.type,
          entity: aviso.entity,
          entityId: aviso.entityId,
          status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
        },
        select: { id: true },
      });
      if (!ativo) {
        await prismaControl.operationalAlert.create({
          data: {
            tenantId: aviso.tenantId,
            branchId: aviso.branchId,
            type: aviso.type,
            severity: aviso.severity,
            title: aviso.title,
            message: aviso.message,
            entity: aviso.entity,
            entityId: aviso.entityId,
          },
        });
      }
      return aviso;
    });
    const resolvidos: AvisoResolvido[] = [];
    const resolveByReference = (
      tenant: string,
      branch: string,
      types: string[],
      entity: string,
      entityId: string,
    ) => {
      resolvidos.push({
        tenantId: tenant,
        branchId: branch,
        types,
        entity,
        entityId,
      });
      return Promise.resolve(1);
    };
    return {
      alertas: {
        createOrUpdate,
        resolveByReference,
      } as unknown as OperationalAlertsService,
      toques: (): AvisoTocado[] =>
        createOrUpdate.mock.calls.map(([aviso]) => aviso),
      resolvidos: (): AvisoResolvido[] => [...resolvidos],
    };
  }

  /** A varredura de 5 min, com a linha velha o bastante para ela pegar. */
  async function varrer(charges: PaymentChargesService, chargeId: string) {
    const { branchId } = await prismaControl.paymentCharge.findFirstOrThrow({
      where: { tenantId, id: chargeId },
      select: { branchId: true },
    });
    await prismaControl.paymentCharge.updateMany({
      where: { tenantId, id: chargeId },
      data: {
        terminalSyncedAt: new Date(Date.now() - 61_000),
        updatedAt: new Date(Date.now() - 120_000),
      },
    });
    return charges.reconcileStuckCharges({
      scope: { tenantId, branchId },
      graceMs: 0,
    });
  }

  /** Envelhece a ultima consulta: o proximo refresh ganha o CAS de 3 s. */
  function liberarConsulta(chargeId: string) {
    return prismaControl.paymentCharge.updateMany({
      where: { tenantId, id: chargeId },
      data: { terminalSyncedAt: null },
    });
  }

  async function cobrar(
    controller: PaymentsController,
    fixture: { user: JwtPayload; billId: string },
    dto: Partial<{
      amountCents: number;
      kind: 'debit' | 'credit';
      installments: number;
      billSplitId: string;
      terminalPublicId: string;
    }> = {},
    chave = `orders-${randomUUID()}`,
    user: JwtPayload = fixture.user,
  ): Promise<TerminalOrderChargeView> {
    return (await controller.createTerminalCharge(
      user,
      fixture.billId,
      {
        amountCents: dto.amountCents ?? BILL_TOTAL_CENTS,
        kind: dto.kind ?? 'debit',
        installments: dto.installments,
        billSplitId: dto.billSplitId,
        terminalPublicId: dto.terminalPublicId,
        surface: 'TABLE',
      },
      chave,
    )) as TerminalOrderChargeView;
  }

  async function refresh(
    controller: PaymentsController,
    user: JwtPayload,
    chargeId: string,
  ): Promise<TerminalOrderChargeView> {
    await liberarConsulta(chargeId);
    return (await controller.refreshTerminal(
      user,
      chargeId,
    )) as TerminalOrderChargeView;
  }

  // -------------------------------------------------------------------------
  // 3.3 Envio, espera e retomada.
  // -------------------------------------------------------------------------

  /** Finge que o envio saiu ha `ms`: o relogio da janela de 90 s anda. */
  function envelhecerEnvio(chargeId: string, ms: number) {
    return prismaControl.paymentCharge.updateMany({
      where: { tenantId, id: chargeId },
      data: {
        terminalDispatchedAt: new Date(Date.now() - ms),
        terminalSyncedAt: null,
      },
    });
  }

  ti(
    '[S25] provedor fora no POST (5xx): 201 com DISPATCHING; a repeticao so sai no instante da tabela, com o MESMO corpo e a MESMA chave',
    async () => {
      const fixture = await semear();
      const { fio, controller } = montar({
        criarOrder: [recusa(500, 'internal_error')],
      });
      const view = await cobrar(controller, fixture);
      expect(view.phase).toBe('DISPATCHING');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PENDING');
      expect(linha.terminalDispatchedAt).not.toBeNull();
      expect(linha.terminalDispatchAttempts).toBe(1);
      expect(linha.terminalIntentId).toBeNull();

      // Antes dos 2 s: a tela consulta e nada sai.
      await refresh(controller, fixture.user, view.chargeId);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);

      await envelhecerEnvio(view.chargeId, 2_500);
      const depois = await refresh(controller, fixture.user, view.chargeId);
      expect(depois.phase).toBe('DISPATCHING');
      const posts = fio.callsTo('criarOrder');
      expect(posts).toHaveLength(2);
      expect(posts[1].body).toBe(posts[0].body);
      expect(cabecalho(posts[1], 'X-Idempotency-Key')).toBe(view.chargeId);
      const [repetida] = await linhas(fixture.billId);
      expect(repetida.terminalDispatchAttempts).toBe(2);
    },
  );

  ti(
    '[PK07] retentativa usa corpo congelado apesar de nome, mesa, familia e impressao mudarem',
    async () => {
      const fixture = await semear();
      const { fio, controller } = montar({
        criarOrder: [{ kind: 'timeout' }, { kind: 'timeout' }],
      });
      const view = await cobrar(controller, fixture);
      await prismaControl.branch.updateMany({
        where: { tenantId, id: fixture.user.branchId },
        data: { name: 'Outro nome' },
      });
      await prismaControl.restaurantTable.updateMany({
        where: { tenantId, branchId: fixture.user.branchId },
        data: { code: '99' },
      });
      await prismaControl.paymentTerminal.updateMany({
        where: { tenantId, branchId: fixture.user.branchId },
        data: { family: 'PRO', printOnTerminal: true },
      });
      await envelhecerEnvio(view.chargeId, 2_500);
      expect(
        (await refresh(controller, fixture.user, view.chargeId)).phase,
      ).toBe('DISPATCHING');
      const posts = fio.callsTo('criarOrder');
      expect(posts).toHaveLength(2);
      expect(posts[1].body).toBe(posts[0].body);
      expect(cabecalho(posts[1], 'X-Idempotency-Key')).toBe(view.chargeId);
      expect(
        (await linhas(fixture.billId))[0].terminalOrderPayload,
      ).toBeTruthy();
    },
  );

  for (const initialPlatformId of [null, 'integrator_original']) {
    ti(
      `[PK09] frozen platformId ${initialPlatformId ?? 'null'} survives runtime configuration and provider-client changes`,
      async () => {
        const fixture = await semear();
        const { fio, controller, trocarPlatformId } = montar(
          { criarOrder: [{ kind: 'timeout' }, { kind: 'timeout' }] },
          { platformId: initialPlatformId },
        );
        const view = await cobrar(controller, fixture);
        const payload = (await linhas(fixture.billId))[0]
          .terminalOrderPayload as Prisma.JsonObject;
        expect(payload).toHaveProperty('platformId', initialPlatformId);

        trocarPlatformId('integrator_changed');
        await envelhecerEnvio(view.chargeId, 2_500);
        expect(
          (await refresh(controller, fixture.user, view.chargeId)).phase,
        ).toBe('DISPATCHING');
        const posts = fio.callsTo('criarOrder');
        expect(posts).toHaveLength(2);
        expect(posts[1].body).toBe(posts[0].body);
        expect(cabecalho(posts[1], 'X-Idempotency-Key')).toBe(view.chargeId);
        const body = JSON.parse(posts[0].body as string) as {
          integration_data?: { platform_id: string };
        };
        expect(body.integration_data).toEqual(
          initialPlatformId ? { platform_id: initialPlatformId } : undefined,
        );
      },
    );
  }

  ti(
    '[PK09] dispatched legacy snapshot without platformId is watched without reconstructing the request',
    async () => {
      const fixture = await semear();
      const { fio, controller, trocarPlatformId } = montar({
        criarOrder: [{ kind: 'timeout' }],
      });
      const view = await cobrar(controller, fixture);
      const payload = {
        ...((await linhas(fixture.billId))[0]
          .terminalOrderPayload as Prisma.JsonObject),
      };
      delete payload.platformId;
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: { terminalOrderPayload: payload },
      });
      trocarPlatformId('integrator_changed');
      await envelhecerEnvio(view.chargeId, 2_500);
      expect(
        (await refresh(controller, fixture.user, view.chargeId)).phase,
      ).toBe('EXPIRED');
      expect(
        (await linhas(fixture.billId))[0].terminalWatchUntil?.getTime(),
      ).toBeGreaterThan(Date.now());
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    '[PK07] cobranca antiga ja despachada sem corpo original entra em vigia, sem repetir corpo inventado',
    async () => {
      const fixture = await semear();
      const { fio, controller } = montar({ criarOrder: [{ kind: 'timeout' }] });
      const view = await cobrar(controller, fixture);
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: { terminalOrderPayload: Prisma.DbNull },
      });
      await envelhecerEnvio(view.chargeId, 2_500);
      expect(
        (await refresh(controller, fixture.user, view.chargeId)).phase,
      ).toBe('EXPIRED');
      expect(
        (await linhas(fixture.billId))[0].terminalWatchUntil?.getTime(),
      ).toBeGreaterThan(Date.now());
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    '[PK09] avisos Orders concorrentes reconsultam e liquidam uma vez, sem aceitar conta estrangeira',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, charges, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'processed')],
        consultarPagamento: [pagamento({ tipo: 'debit_card' })],
      });
      await cobrar(controller, fixture);
      expect(
        await charges.settleFromTerminalOrderNotice(ord, '999999999'),
      ).toBe('OK');
      expect(fio.callsTo('consultarOrder')).toHaveLength(0);
      expect(
        await Promise.all(
          Array.from({ length: 6 }, () =>
            charges.settleFromTerminalOrderNotice(ord, CONTA),
          ),
        ),
      ).toEqual(Array(6).fill('OK'));
      expect((await linhas(fixture.billId))[0].status).toBe('SETTLED');
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
    },
  );

  ti(
    '[PK09] order orfa de resposta perdida e encontrada por reconsulta, nunca pelo external_reference do corpo',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const snapshot = order(ord, 'processed');
      const { fio, charges, controller } = montar({
        criarOrder: [{ kind: 'timeout' }],
        consultarOrder: [snapshot],
        consultarPagamento: [pagamento({ tipo: 'debit_card' })],
      });
      const view = await cobrar(controller, fixture);
      snapshot.body.external_reference = view.chargeId;
      expect(await charges.settleFromTerminalOrderNotice(ord, CONTA)).toBe(
        'OK',
      );
      expect((await linhas(fixture.billId))[0]).toMatchObject({
        status: 'SETTLED',
        terminalIntentId: ord,
      });
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
    },
  );

  ti(
    '[PK09] callback para terminal errado nao associa a order nem dispara outra cobranca',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const snapshot = order(ord, 'processed', { deviceId: 'FOREIGN__DEVICE' });
      const { fio, charges, controller } = montar({
        criarOrder: [{ kind: 'timeout' }],
        consultarOrder: [snapshot],
      });
      const view = await cobrar(controller, fixture);
      snapshot.body.external_reference = view.chargeId;
      expect(await charges.settleFromTerminalOrderNotice(ord, CONTA)).toBe(
        'OK',
      );
      expect((await linhas(fixture.billId))[0]).toMatchObject({
        status: 'PENDING',
        terminalIntentId: null,
        providerChargeId: null,
      });
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
    },
  );

  ti(
    '[PK09] aviso indisponivel pede RETRY e uma reentrega posterior converge',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { charges, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [{ kind: 'timeout' }, order(ord, 'processed')],
        consultarPagamento: [pagamento({ tipo: 'debit_card' })],
      });
      await cobrar(controller, fixture);
      expect(await charges.settleFromTerminalOrderNotice(ord, CONTA)).toBe(
        'RETRY',
      );
      expect(await charges.settleFromTerminalOrderNotice(ord, CONTA)).toBe(
        'OK',
      );
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
    },
  );

  ti(
    '[PK09] vigia EXPIRED com order encontra pagamento tardio e alerta sem lancar',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const alert = campainha();
      const { fio, charges, controller } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'processed')],
        },
        { alertas: alert.alertas },
      );
      const view = await cobrar(controller, fixture);
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: {
          status: 'EXPIRED',
          settleError: 'TERMINAL_EXPIRED:UNCONFIRMED',
          terminalWatchUntil: new Date(Date.now() + 60_000),
        },
      });
      expect((await varrer(charges, view.chargeId)).requiresManual).toBe(1);
      expect((await linhas(fixture.billId))[0]).toMatchObject({
        status: 'EXPIRED',
        providerChargeId: PAYMENT_ID,
        settleError: 'TERMINAL_LATE_PAYMENT',
      });
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      expect(
        alert
          .toques()
          .some(
            (item) => item.metadata.failureType === 'TERMINAL_LATE_PAYMENT',
          ),
      ).toBe(true);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(0);
    },
  );

  ti(
    '[PK09] vigia sem id de order busca pagamento na conta e nunca repete POST fora da janela',
    async () => {
      const fixture = await semear();
      const search = {
        status: 200,
        body: { paging: { total: 1 }, results: [] as unknown[] },
      };
      const { fio, charges, controller } = montar({
        criarOrder: [{ kind: 'timeout' }],
        buscarPagamentos: [search],
      });
      const view = await cobrar(controller, fixture);
      await envelhecerEnvio(view.chargeId, 94_000);
      await refresh(controller, fixture.user, view.chargeId);
      const paid = pagamento({ tipo: 'debit_card', referencia: view.chargeId });
      search.body.results = ['body' in paid ? paid.body : null];
      expect((await varrer(charges, view.chargeId)).requiresManual).toBe(1);
      expect((await linhas(fixture.billId))[0]).toMatchObject({
        status: 'EXPIRED',
        providerChargeId: PAYMENT_ID,
        settleError: 'TERMINAL_LATE_PAYMENT',
      });
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      expect(fio.callsTo('buscarPagamentos')).toHaveLength(1);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
    },
  );

  ti(
    '[PK09] vigia encerrada nao gera consultas e busca de outra conta nao marca pagamento',
    async () => {
      const fixture = await semear();
      const search = {
        status: 200,
        body: { paging: { total: 1 }, results: [] as unknown[] },
      };
      const { fio, charges, controller } = montar({
        criarOrder: [{ kind: 'timeout' }],
        buscarPagamentos: [search],
      });
      const view = await cobrar(controller, fixture);
      const paid = pagamento({ tipo: 'debit_card', referencia: view.chargeId });
      search.body.results = [
        'body' in paid
          ? {
              ...(paid.body as Record<string, unknown>),
              collector_id: 999999999,
            }
          : null,
      ];
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: {
          status: 'EXPIRED',
          settleError: 'TERMINAL_EXPIRED:UNCONFIRMED',
          terminalWatchUntil: new Date(Date.now() - 1000),
        },
      });
      expect((await varrer(charges, view.chargeId)).scanned).toBe(0);
      expect(fio.callsTo('buscarPagamentos')).toHaveLength(0);
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: { terminalWatchUntil: new Date(Date.now() + 60_000) },
      });
      await varrer(charges, view.chargeId);
      expect((await linhas(fixture.billId))[0].providerChargeId).toBeNull();
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    '[PK10] revisao aprovada pesquisa pagamento e liquida uma vez mesmo com order ainda action_required',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const search = {
        status: 200,
        body: { paging: { total: 1 }, results: [] as unknown[] },
      };
      const { fio, charges, controller } = montar({
        criarOrder: [order(ord, 'action_required')],
        consultarOrder: [order(ord, 'action_required')],
        buscarPagamentos: [search],
        consultarPagamento: [pagamento({ tipo: 'debit_card' })],
      });
      const view = await cobrar(controller, fixture);
      const paid = pagamento({ tipo: 'debit_card', referencia: view.chargeId });
      search.body.results = ['body' in paid ? paid.body : null];
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: {
          terminalReviewVerdict: 'approved_on_device',
          terminalReviewedAt: new Date(),
        },
      });
      await Promise.all(
        Array.from({ length: 4 }, () =>
          charges.convergeTerminalOrderReview(fixture.user, view.chargeId),
        ),
      );
      expect(
        (await charges.terminalOrderView(fixture.user, view.chargeId)).phase,
      ).toBe('SETTLED');
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
    },
  );

  ti(
    '[PK10] revisao aprovada permanece presa diante de busca vazia, ambigua, valor diferente ou falha',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const empty = {
        status: 200,
        body: { paging: { total: 0 }, results: [] as unknown[] },
      };
      const ambiguous = {
        status: 200,
        body: { paging: { total: 2 }, results: [] as unknown[] },
      };
      const mismatch = {
        status: 200,
        body: { paging: { total: 1 }, results: [] as unknown[] },
      };
      const { fio, charges, controller } = montar({
        criarOrder: [order(ord, 'action_required')],
        consultarOrder: [order(ord, 'action_required')],
        buscarPagamentos: [empty, ambiguous, mismatch, { kind: 'timeout' }],
      });
      const view = await cobrar(controller, fixture);
      const paid = pagamento({ tipo: 'debit_card', referencia: view.chargeId });
      const body = 'body' in paid ? (paid.body as Record<string, unknown>) : {};
      ambiguous.body.results = [body, { ...body, id: Number(PAYMENT_ID) + 1 }];
      mismatch.body.results = [{ ...body, transaction_amount: 0.01 }];
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: {
          terminalReviewVerdict: 'approved_on_device',
          terminalReviewedAt: new Date(),
        },
      });
      for (let i = 0; i < 4; i += 1) {
        expect(
          (
            await charges.convergeTerminalOrderReview(
              fixture.user,
              view.chargeId,
            )
          ).phase,
        ).toBe('REVIEW_SEARCHING');
      }
      expect((await linhas(fixture.billId))[0].providerChargeId).toBeNull();
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(0);
    },
  );

  ti(
    '[PK10] hooks de revisao isolam filial e a leitura nao consulta o provedor',
    async () => {
      const fixture = await semear();
      const { fio, charges, controller } = montar({
        criarOrder: [order(novaOrderId(), 'created')],
      });
      const view = await cobrar(controller, fixture);
      expect(
        (await charges.terminalOrderView(fixture.user, view.chargeId)).phase,
      ).toBe('QUEUED');
      expect(fio.callsTo('consultarOrder')).toHaveLength(0);
      const other = { ...fixture.user, branchId: randomUUID() };
      await expect(
        charges.terminalOrderView(other, view.chargeId),
      ).rejects.toThrow();
      await expect(
        charges.convergeTerminalOrderReview(other, view.chargeId),
      ).rejects.toThrow();
      await expect(
        charges.settleTerminalOrderReview(other, view.chargeId),
      ).rejects.toThrow();
      expect(fio.callsTo('consultarOrder')).toHaveLength(0);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(0);
    },
  );

  ti(
    '[S26] resposta perdida com a order criada: a repeticao com a mesma chave acha a MESMA order e a linha vira QUEUED',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [
          { kind: 'create-and-drop', body: order(ord, 'created').body },
        ],
      });
      const view = await cobrar(controller, fixture);
      expect(view.phase).toBe('DISPATCHING');

      await envelhecerEnvio(view.chargeId, 2_500);
      const achada = await refresh(controller, fixture.user, view.chargeId);
      expect(achada.phase).toBe('QUEUED');
      const posts = fio.callsTo('criarOrder');
      expect(posts).toHaveLength(2);
      expect(posts[1].body).toBe(posts[0].body);
      const [linha] = await linhas(fixture.billId);
      expect(linha.terminalIntentId).toBe(ord);
      expect(linha.terminalOrderStatus).toBe('created');
    },
  );

  ti(
    '[S27] 90 s sem resposta nenhuma: EXPIRED:UNCONFIRMED com vigia de 30 min; nenhum POST depois; aparelho e alvo livres',
    async () => {
      const fixture = await semear();
      const { fio, controller } = montar({ criarOrder: [{ kind: 'timeout' }] });
      const view = await cobrar(controller, fixture);
      expect(view.phase).toBe('DISPATCHING');

      // Ninguem consultou dentro da janela de 90 s: ela fecha sem POST
      // tardio, de nenhuma tentativa.
      await envelhecerEnvio(view.chargeId, 94_000);
      const fechada = await refresh(controller, fixture.user, view.chargeId);
      expect(fechada.phase).toBe('EXPIRED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('EXPIRED');
      expect(linha.settleError).toBe('TERMINAL_EXPIRED:UNCONFIRMED');
      expect(linha.terminalWatchUntil?.getTime()).toBeGreaterThan(
        Date.now() + 29 * 60_000,
      );
      expect(fio.callsTo('criarOrder')).toHaveLength(1);

      const ord = novaOrderId();
      const nova = montar({ criarOrder: [order(ord, 'created')] });
      expect((await cobrar(nova.controller, fixture)).phase).toBe('QUEUED');
    },
  );

  ti(
    '[S31] o aviso nunca chega: a varredura pega a cobranca sem consulta ha 60 s e liquida',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, charges, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'processed')],
        consultarPagamento: [pagamento({ tipo: 'debit_card' })],
      });
      const view = await cobrar(controller, fixture);
      const escopo = { tenantId, branchId: fixture.branchId };
      const aviso = jest.spyOn(
        CardTerminalOrdersService.prototype,
        'avisarDesfechoDe',
      );

      // Consultada ha pouco: a varredura nao gasta uma leitura com ela.
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: {
          terminalSyncedAt: new Date(),
          updatedAt: new Date(Date.now() - 120_000),
        },
      });
      await charges.reconcileStuckCharges({ scope: escopo, graceMs: 0 });
      expect(fio.callsTo('consultarOrder')).toHaveLength(0);

      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: {
          terminalSyncedAt: new Date(Date.now() - 61_000),
          updatedAt: new Date(Date.now() - 120_000),
        },
      });
      const resumo = await charges.reconcileStuckCharges({
        scope: escopo,
        graceMs: 0,
      });
      expect(resumo.settled).toBe(1);
      expect(resumo.terminalConverged).toBe(1);
      expect(resumo.failed).toBe(0);
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('SETTLED');
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
      // A varredura entrou pela convergencia do nucleo, que pediu a
      // liquidacao: um desfecho, um aviso (nem zero, nem dois).
      expect(aviso.mock.calls.map(([alvo]) => alvo.id)).toEqual([
        view.chargeId,
      ]);
      aviso.mockRestore();
    },
  );

  ti(
    '[S31] a varredura liquida a linha com o id do pagamento ja gravado, sem passar pelo nucleo, e o desfecho avisa a fila uma vez',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { charges, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'processed')],
        // A primeira conferencia do pagamento nao responde: o id fica
        // gravado e a liquidacao fica para a varredura.
        consultarPagamento: [
          recusa(503, 'internal_error'),
          pagamento({ tipo: 'debit_card' }),
        ],
      });
      const aviso = jest.spyOn(
        CardTerminalOrdersService.prototype,
        'avisarDesfechoDe',
      );
      const view = await cobrar(controller, fixture);
      const paga = await refresh(controller, fixture.user, view.chargeId);
      expect(paga.phase).toBe('PAID');
      const [adiada] = await linhas(fixture.billId);
      expect(adiada.status).toBe('PENDING');
      expect(adiada.providerChargeId).toBe(PAYMENT_ID);
      expect(aviso).not.toHaveBeenCalled();

      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: {
          terminalSyncedAt: new Date(Date.now() - 61_000),
          updatedAt: new Date(Date.now() - 120_000),
        },
      });
      const resumo = await charges.reconcileStuckCharges({
        scope: { tenantId, branchId: fixture.branchId },
        graceMs: 0,
      });
      expect(resumo.settled).toBe(1);
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('SETTLED');
      expect(aviso.mock.calls.map(([alvo]) => alvo.id)).toEqual([
        view.chargeId,
      ]);
      aviso.mockRestore();
    },
  );

  ti(
    '[S33] GET 5xx com a cobranca na maquininha: a tela recebe o que o banco sabe (connection stale), nunca 500',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [
          order(ord, 'at_terminal'),
          recusa(503, 'internal_error'),
        ],
      });
      const view = await cobrar(controller, fixture);
      const viva = await refresh(controller, fixture.user, view.chargeId);
      expect(viva.phase).toBe('ON_DEVICE');
      expect(viva.connection).toBe('live');
      const semResposta = await refresh(
        controller,
        fixture.user,
        view.chargeId,
      );
      expect(semResposta.phase).toBe('ON_DEVICE');
      expect(semResposta.connection).toBe('stale');
      expect(typeof semResposta.syncedAgoSec).toBe('number');
    },
  );

  // -------------------------------------------------------------------------
  // 3.4 Cancelamento sem resposta e cancelamento em voo.
  // -------------------------------------------------------------------------

  ti(
    '[S48] a resposta do cancelamento se perde: fica CANCEL_REQUESTED, e o segundo toque usa mw-cancel-<id>-2',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'at_terminal')],
        cancelarOrder: [{ kind: 'timeout' }, { status: 202, body: {} }],
      });
      const view = await cobrar(controller, fixture);
      await refresh(controller, fixture.user, view.chargeId);

      const primeira = (await controller.cancelTerminal(
        fixture.user,
        view.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(primeira.verdict).toBe('UNKNOWN');
      expect(primeira.phase).toBe('CANCEL_REQUESTED');

      const segunda = (await controller.cancelTerminal(
        fixture.user,
        view.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(segunda.verdict).toBe('CANCEL_REQUESTED');
      const chaves = fio
        .callsTo('cancelarOrder')
        .map((pedido) => cabecalho(pedido, 'X-Idempotency-Key'));
      expect(chaves).toEqual([
        `mw-cancel-${view.chargeId}-1`,
        `mw-cancel-${view.chargeId}-2`,
      ]);
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PENDING');
      expect(linha.terminalCancelAttempts).toBe(2);
    },
  );

  ti(
    '[S49] cancelar em DISPATCHING: CANCELLED:UNCONFIRMED_DISPATCH com vigia, e o POST nunca se repete',
    async () => {
      const fixture = await semear();
      const { fio, controller } = montar({
        criarOrder: [recusa(500, 'internal_error')],
      });
      const view = await cobrar(controller, fixture);
      expect(view.phase).toBe('DISPATCHING');
      const cancelada = (await controller.cancelTerminal(
        fixture.user,
        view.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(cancelada.verdict).toBe('CANCELED');
      expect(cancelada.phase).toBe('CANCELLED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.settleError).toBe('TERMINAL_CANCELED:UNCONFIRMED_DISPATCH');
      expect(linha.terminalCancelRequestedAt).not.toBeNull();
      expect(linha.terminalWatchUntil).not.toBeNull();

      await envelhecerEnvio(view.chargeId, 5_500);
      await refresh(controller, fixture.user, view.chargeId);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
    },
  );

  ti(
    '[S49] o 201 da repeticao chega depois do cancelamento em DISPATCHING: a order ganha dono na linha fechada e o cancelamento sai pela API',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [recusa(500, 'internal_error'), order(ord, 'created')],
        cancelarOrder: [{ status: 202, body: {} }],
      });
      const view = await cobrar(controller, fixture);
      expect(view.phase).toBe('DISPATCHING');

      // A repeticao dos 2 s sai e a resposta fica no fio.
      await envelhecerEnvio(view.chargeId, 2_500);
      const segura = fio.segurarProximo('criarOrder');
      const emVoo = refresh(controller, fixture.user, view.chargeId);
      await segura.chegou;

      // O operador cancela com o POST em voo (#18).
      const cancelada = (await controller.cancelTerminal(
        fixture.user,
        view.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(cancelada.verdict).toBe('CANCELED');
      expect(fio.callsTo('cancelarOrder')).toHaveLength(0);

      // O 201 chega depois do fechamento.
      segura.soltar();
      const depois = await emVoo;
      expect(depois.phase).toBe('CANCELLED');

      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('CANCELLED');
      expect(linha.settleError).toBe('TERMINAL_CANCELED:UNCONFIRMED_DISPATCH');
      expect(linha.terminalIntentId).toBe(ord);
      expect(linha.terminalOrderStatus).toBe('created');
      expect(linha.terminalCancelAttempts).toBe(1);
      expect(linha.terminalWatchUntil?.getTime()).toBeGreaterThan(
        Date.now() + 29 * 60_000,
      );
      const cancelamentos = fio.callsTo('cancelarOrder');
      expect(cancelamentos).toHaveLength(1);
      expect(new URL(cancelamentos[0].url).pathname).toContain(
        `/v1/orders/${ord}/cancel`,
      );
      expect(cabecalho(cancelamentos[0], 'X-Idempotency-Key')).toBe(
        `mw-cancel-${view.chargeId}-1`,
      );
      expect(fio.callsTo('criarOrder')).toHaveLength(2);
    },
  );

  ti(
    '[S27] a repeticao leva 409 de chave usada com o POST original em voo: a linha fecha sob vigia e o 201 que chega depois ganha dono e cancelamento',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        // A ordem e a de CHEGADA ao provedor: a repeticao passa na frente do
        // original, que ainda esta no fio.
        criarOrder: [
          recusa(409, 'idempotency_key_already_used'),
          order(ord, 'created'),
        ],
        cancelarOrder: [{ status: 202, body: {} }],
      });
      // O POST original fica no fio.
      const segura = fio.segurarProximo('criarOrder');
      const emVoo = cobrar(controller, fixture);
      await segura.chegou;
      const [enviada] = await linhas(fixture.billId);
      expect(enviada.terminalDispatchAttempts).toBe(1);

      // A repeticao dos 2 s leva 409: envio nao confirmado, com vigia (#6).
      await envelhecerEnvio(enviada.id, 2_500);
      const fechada = await refresh(controller, fixture.user, enviada.id);
      expect(fechada.phase).toBe('EXPIRED');
      expect(fio.callsTo('cancelarOrder')).toHaveLength(0);

      segura.soltar();
      const view = await emVoo;
      expect(view.phase).toBe('EXPIRED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('EXPIRED');
      expect(linha.settleError).toBe('TERMINAL_EXPIRED:UNCONFIRMED');
      expect(linha.terminalIntentId).toBe(ord);
      expect(linha.terminalCancelRequestedAt).not.toBeNull();
      const cancelamentos = fio.callsTo('cancelarOrder');
      expect(cancelamentos).toHaveLength(1);
      expect(cabecalho(cancelamentos[0], 'X-Idempotency-Key')).toBe(
        `mw-cancel-${enviada.id}-1`,
      );
    },
  );

  ti(
    '[S48] o provedor recusa o cancelamento (404): a marca volta ao que era e a tela nao fica presa em "Cancelando"',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'at_terminal'), order(ord, 'at_terminal')],
        cancelarOrder: [recusa(404, 'order_not_found')],
      });
      const view = await cobrar(controller, fixture);
      expect(
        (await refresh(controller, fixture.user, view.chargeId)).phase,
      ).toBe('ON_DEVICE');
      const status = await statusDe(
        controller.cancelTerminal(fixture.user, view.chargeId),
      );
      expect(status).toBe(502);
      expect(fio.callsTo('cancelarOrder')).toHaveLength(1);
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PENDING');
      expect(linha.terminalCancelRequestedAt).toBeNull();
      // A chave da tentativa 1 foi gasta: o proximo toque usa a 2.
      expect(linha.terminalCancelAttempts).toBe(1);
      const depois = await refresh(controller, fixture.user, view.chargeId);
      expect(depois.phase).toBe('ON_DEVICE');
      expect(depois.cancelHint).toBe('API');
    },
  );

  // -------------------------------------------------------------------------
  // 3.6 Dinheiro que chegou com problema.
  // -------------------------------------------------------------------------

  ti(
    '[S57] aprovado e o razao recusou: POST_BLOCKED (SETTLE_BLOCKED) e a tela para de consultar',
    async () => {
      const contas = billsService(prisma, settingsState, 'carteira-quebrada');
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'processed')],
          consultarPagamento: [pagamento({ tipo: 'debit_card' })],
        },
        { contas },
      );
      const view = await cobrar(controller, fixture);
      const bloqueada = await refresh(controller, fixture.user, view.chargeId);
      expect(bloqueada.phase).toBe('POST_BLOCKED');
      expect(bloqueada.attention).toBe('SETTLE_BLOCKED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PAID');
      expect(linha.settleError).not.toBeNull();
      expect(await lancamentos(fixture.billId)).toHaveLength(0);

      const antes = fio.fake.calls.length;
      const outra = await refresh(controller, fixture.user, view.chargeId);
      expect(outra.phase).toBe('POST_BLOCKED');
      expect(fio.fake.calls.length).toBe(antes);
    },
  );

  ti(
    '[S58] a parte ja estava paga por outro meio: POST_BLOCKED TARGET_ALREADY_PAID e nada lancado duas vezes, e a varredura que a repassa nao regrava a linha nem toca a campainha de novo',
    async () => {
      const fixture = await semear();
      await bills.split(fixture.user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });
      const [parteA] = await prismaControl.billSplit.findMany({
        where: { tenantId, billId: fixture.billId },
        orderBy: { createdAt: 'asc' },
      });
      const ord = novaOrderId();
      const { alertas, toques } = campainha();
      const { fio, charges, controller } = montar(
        {
          criarOrder: [order(ord, 'created', { amountCents: 2_250 })],
          consultarOrder: [order(ord, 'processed', { amountCents: 2_250 })],
          consultarPagamento: [pagamento({ tipo: 'debit_card', cents: 2_250 })],
        },
        { alertas },
      );
      const view = await cobrar(controller, fixture, {
        amountCents: 2_250,
        billSplitId: parteA.id,
      });
      // O dinheiro da parte A entrou por fora, direto no banco: a guarda do
      // registro manual so seria contornada por defeito, e e exatamente o
      // caso que a liquidacao precisa nomear em vez de lancar de novo.
      await prismaControl.externalPaymentRecord.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          billId: fixture.billId,
          billSplitId: parteA.id,
          method: PaymentMethod.CASH,
          amountCents: 2_250,
          tenderedCents: 2_250,
          createdBy: 'caixa-por-fora',
        },
      });
      const bloqueada = await refresh(controller, fixture.user, view.chargeId);
      expect(bloqueada.phase).toBe('POST_BLOCKED');
      expect(bloqueada.attention).toBe('TARGET_ALREADY_PAID');
      const [linha] = await linhas(fixture.billId);
      expect(linha.settleError).toBe('TARGET_ALREADY_PAID');
      const razao = await lancamentos(fixture.billId);
      expect(razao.map((r) => r.method)).toEqual([PaymentMethod.CASH]);
      const [aviso] = toques();
      expect(toques()).toHaveLength(1);
      expect(aviso.metadata.failureType).toBe('TARGET_ALREADY_PAID');

      // Duas varreduras repassam a linha (PAID com marca, na passada das
      // paradas): cada uma reconsulta o pagamento e tenta lancar de novo, o
      // razao recusa pelo mesmo motivo, e nada e regravado. O "Parada desde"
      // fica onde estava e o CRITICAL que o gerente dispensou nao renasce.
      const paradaDesde = new Date(Date.now() - 300_000);
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: view.chargeId },
        data: { updatedAt: paradaDesde },
      });
      const consultasAntes = fio.callsTo('consultarPagamento').length;
      const escopo = { tenantId, branchId: fixture.branchId };
      for (let rodada = 0; rodada < 2; rodada += 1) {
        const resumo = await charges.reconcileStuckCharges({
          scope: escopo,
          graceMs: 0,
        });
        expect(resumo).toMatchObject({ scanned: 1, requiresManual: 1 });
      }
      expect(fio.callsTo('consultarPagamento')).toHaveLength(
        consultasAntes + 2,
      );
      const [repassada] = await linhas(fixture.billId);
      expect(repassada.status).toBe('PAID');
      expect(repassada.settleError).toBe('TARGET_ALREADY_PAID');
      expect(repassada.updatedAt.getTime()).toBe(paradaDesde.getTime());
      expect(toques()).toHaveLength(1);
      expect((await lancamentos(fixture.billId)).map((r) => r.method)).toEqual([
        PaymentMethod.CASH,
      ]);
    },
  );

  /** O vinculo refeito: o banco e as duas registries passam a ver a conta nova. */
  async function refazerVinculo(
    branchId: string,
    trocarConta: (conta: string) => void,
    conta: string,
  ) {
    trocarConta(conta);
    await prismaControl.paymentProviderAccount.updateMany({
      where: { tenantId, branchId, provider: 'mercadopago' },
      data: { externalAccountRef: conta },
    });
  }

  ti(
    '[S62] a conta do Mercado Pago foi trocada com a order na maquininha e sem processed visto: a linha continua aberta com atencao ACCOUNT_CHANGED, nada pergunta a conta errada e o alvo continua travado',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { alertas, toques, resolvidos } = campainha();
      const { fio, charges, controller, trocarConta } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'at_terminal')],
        },
        { alertas },
      );
      const view = await cobrar(controller, fixture);
      expect(view.phase).toBe('QUEUED');

      await refazerVinculo(fixture.branchId, trocarConta, '5555555555');
      const trocada = await refresh(controller, fixture.user, view.chargeId);
      // O cliente ainda pode pagar a order na conta antiga: nada vence aqui.
      expect(trocada.phase).toBe('QUEUED');
      expect(trocada.attention).toBe('ACCOUNT_CHANGED');
      expect(trocada.hint).toBeNull();
      // A API nao alcanca a conta antiga: cancelar so no aparelho.
      expect(trocada.cancelHint).toBe('ON_DEVICE');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PENDING');
      expect(linha.settleError).toBe('TERMINAL_ACCOUNT_CHANGED');
      expect(linha.terminalIntentId).toBe(ord);
      expect(linha.terminalWatchUntil).toBeNull();
      // Nem a order nem o pagamento foram perguntados a conta nova.
      expect(fio.callsTo('consultarOrder')).toHaveLength(0);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(0);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);

      // O estado nao e mudo: a marca acende o aviso de dinheiro preso (o
      // mesmo do POST_BLOCKED), com o texto do que se sabe, e so ela avisa.
      const [aviso] = toques();
      expect(toques()).toHaveLength(1);
      expect(aviso.type).toBe('PAYMENT_CHARGE_STUCK');
      expect(aviso.entity).toBe('PaymentCharge');
      expect(aviso.entityId).toBe(view.chargeId);
      expect(aviso.title).toBe('Cobranca na maquininha presa na conta antiga');
      // O alvo fica travado (abaixo): o aviso nao manda cobrar de novo.
      expect(aviso.message).not.toMatch(/cobrar de novo/);
      expect(aviso.metadata.failureType).toBe('TERMINAL_ACCOUNT_CHANGED');
      const deNovo = await refresh(controller, fixture.user, view.chargeId);
      expect(deNovo.attention).toBe('ACCOUNT_CHANGED');
      await varrer(charges, view.chargeId);
      expect(toques()).toHaveLength(1);
      expect(fio.callsTo('consultarOrder')).toHaveLength(0);
      // Enquanto a marca esta na linha, o aviso continua aberto.
      expect(resolvidos()).toHaveLength(0);

      // O alvo continua travado: a mesma cobranca e adotada (nenhum POST
      // novo), e outra forma e recusada.
      const outraTela = await cobrar(controller, fixture);
      expect(outraTela.chargeId).toBe(view.chargeId);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(
        await statusDe(cobrar(controller, fixture, { amountCents: 1_000 })),
      ).toBe(409);
      expect(await linhas(fixture.billId)).toHaveLength(1);

      // O vinculo volta para a conta da linha: a consulta le a order de novo
      // e a marca sai.
      await refazerVinculo(fixture.branchId, trocarConta, CONTA);
      const devolta = await refresh(controller, fixture.user, view.chargeId);
      expect(devolta.phase).toBe('ON_DEVICE');
      expect(devolta.attention).toBeNull();
      const [limpa] = await linhas(fixture.billId);
      expect(limpa.settleError).toBeNull();
      expect(limpa.status).toBe('PENDING');
      // A condicao saiu: o aviso "a mesa e a maquininha ficam presas" se
      // resolve pela referencia da cobranca, uma vez, e nada toca de novo.
      expect(resolvidos()).toEqual([
        {
          tenantId,
          branchId: fixture.branchId,
          types: ['PAYMENT_CHARGE_STUCK'],
          entity: 'PaymentCharge',
          entityId: view.chargeId,
        },
      ]);
      await refresh(controller, fixture.user, view.chargeId);
      expect(resolvidos()).toHaveLength(1);
      expect(toques()).toHaveLength(1);
    },
  );

  ti(
    '[S62] processed SEM o reference_id e a conta trocada: POST_BLOCKED TERMINAL_ACCOUNT_CHANGED, nada liberado e nada lancado',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller, trocarConta } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'processed', { semReferencia: true })],
      });
      const view = await cobrar(controller, fixture);
      const paga = await refresh(controller, fixture.user, view.chargeId);
      // O provedor disse processed e ainda nao deu o id do pagamento.
      expect(paga.phase).toBe('PAID');
      const [antes] = await linhas(fixture.billId);
      expect(antes.status).toBe('PENDING');
      expect(antes.providerChargeId).toBeNull();
      expect(antes.terminalOrderStatus).toBe('processed');

      await refazerVinculo(fixture.branchId, trocarConta, '5555555555');
      const bloqueada = await refresh(controller, fixture.user, view.chargeId);
      expect(bloqueada.phase).toBe('POST_BLOCKED');
      expect(bloqueada.attention).toBe('ACCOUNT_CHANGED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PAID');
      expect(linha.settleError).toBe('TERMINAL_ACCOUNT_CHANGED');
      expect(fio.callsTo('consultarPagamento')).toHaveLength(0);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);

      // A conta nao volta a ser cobravel: a mesma cobranca e adotada, e
      // nenhuma order nova sai.
      const outraTela = await cobrar(controller, fixture);
      expect(outraTela.chargeId).toBe(view.chargeId);
      expect(outraTela.phase).toBe('POST_BLOCKED');
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(await linhas(fixture.billId)).toHaveLength(1);

      // Cancelar uma cobranca paga nunca vira "cancele na maquininha".
      const cancelada = (await controller.cancelTerminal(
        fixture.user,
        view.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(cancelada.verdict).toBe('ALREADY_PAID');
      expect(fio.callsTo('cancelarOrder')).toHaveLength(0);
    },
  );

  ti(
    '[S62] action_required e a conta trocada: a conferencia continua aberta com atencao ACCOUNT_CHANGED e o alvo continua travado',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller, trocarConta } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'action_required')],
      });
      const view = await cobrar(controller, fixture);
      const conferir = await refresh(controller, fixture.user, view.chargeId);
      expect(conferir.phase).toBe('REVIEW');

      await refazerVinculo(fixture.branchId, trocarConta, '5555555555');
      const trocada = await refresh(controller, fixture.user, view.chargeId);
      expect(trocada.phase).toBe('REVIEW');
      expect(trocada.attention).toBe('ACCOUNT_CHANGED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PENDING');
      expect(linha.settleError).toBe('TERMINAL_ACCOUNT_CHANGED');
      expect(linha.terminalOrderStatus).toBe('action_required');
      expect(fio.callsTo('consultarOrder')).toHaveLength(1);

      const outraTela = await cobrar(controller, fixture);
      expect(outraTela.chargeId).toBe(view.chargeId);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(await linhas(fixture.billId)).toHaveLength(1);
    },
  );

  ti(
    '[S62] cancelar com a conta trocada: nada vai para a conta nova, a linha continua aberta com atencao e a instrucao e cancelar no aparelho',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller, trocarConta } = montar({
        criarOrder: [order(ord, 'created')],
      });
      const view = await cobrar(controller, fixture);
      await refazerVinculo(fixture.branchId, trocarConta, '5555555555');
      const resposta = (await controller.cancelTerminal(
        fixture.user,
        view.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(resposta.verdict).toBe('CANCEL_ON_DEVICE');
      expect(resposta.cancelHint).toBe('ON_DEVICE');
      expect(resposta.attention).toBe('ACCOUNT_CHANGED');
      expect(resposta.phase).toBe('QUEUED');
      expect(fio.callsTo('cancelarOrder')).toHaveLength(0);
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PENDING');
      expect(linha.settleError).toBe('TERMINAL_ACCOUNT_CHANGED');
      expect(linha.terminalCancelRequestedAt).toBeNull();
    },
  );

  ti(
    '[S62] processed gravado e a conta trocada antes da liquidacao: POST_BLOCKED TERMINAL_ACCOUNT_CHANGED, sem perguntar o pagamento a conta errada; o vinculo de volta lanca e resolve o aviso uma vez',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { alertas, toques, resolvidos } = campainha();
      const { fio, charges, controller, trocarConta } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'processed')],
          // A primeira conferencia do pagamento nao responde: o `processed`
          // fica gravado e a liquidacao fica para depois.
          consultarPagamento: [
            recusa(503, 'internal_error'),
            pagamento({ tipo: 'debit_card' }),
          ],
        },
        { alertas },
      );
      const view = await cobrar(controller, fixture);
      const paga = await refresh(controller, fixture.user, view.chargeId);
      expect(paga.phase).toBe('PAID');
      const pagamentosAntes = fio.callsTo('consultarPagamento').length;

      await refazerVinculo(fixture.branchId, trocarConta, '5555555555');
      const bloqueada = await refresh(controller, fixture.user, view.chargeId);
      expect(bloqueada.phase).toBe('POST_BLOCKED');
      expect(bloqueada.attention).toBe('ACCOUNT_CHANGED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PAID');
      expect(linha.settleError).toBe('TERMINAL_ACCOUNT_CHANGED');
      expect(fio.callsTo('consultarPagamento')).toHaveLength(pagamentosAntes);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      expect(toques()).toHaveLength(1);
      expect(resolvidos()).toHaveLength(0);

      // O vinculo volta para a conta da linha: a varredura confere o
      // pagamento, lanca uma vez, e o aviso "nada foi lancado" se resolve.
      await refazerVinculo(fixture.branchId, trocarConta, CONTA);
      await varrer(charges, view.chargeId);
      const [lancada] = await linhas(fixture.billId);
      expect(lancada.status).toBe('SETTLED');
      expect(lancada.settleError).toBeNull();
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
      expect(resolvidos()).toEqual([
        {
          tenantId,
          branchId: fixture.branchId,
          types: ['PAYMENT_CHARGE_STUCK'],
          entity: 'PaymentCharge',
          entityId: view.chargeId,
        },
      ]);
      expect(toques()).toHaveLength(1);
    },
  );

  ti(
    'modo Orders da consulta do pagamento: external_reference de OUTRA cobranca reprova, a linha para em POST_BLOCKED com atencao e aviso, nada e lancado, e a conferencia que passar depois lanca',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { alertas, toques, resolvidos } = campainha();
      const { fio, charges, controller } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'processed')],
          consultarPagamento: [
            pagamento({ tipo: 'debit_card', referencia: 'outra-cobranca' }),
            pagamento({ tipo: 'debit_card', referencia: 'outra-cobranca' }),
            pagamento({ tipo: 'debit_card' }),
          ],
        },
        { alertas },
      );
      const view = await cobrar(controller, fixture);
      const conferida = await refresh(controller, fixture.user, view.chargeId);
      // O aparelho aprovou e o MaWall nao confere: nunca o PAID mudo (tom de
      // aprovado com nada lancado). POST_BLOCKED, atencao e campainha.
      expect(conferida.phase).toBe('POST_BLOCKED');
      expect(conferida.attention).toBe('SETTLE_BLOCKED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PAID');
      expect(linha.settleError).toBe('TERMINAL_PAYMENT_UNVERIFIED');
      expect(linha.providerChargeId).toBe(PAYMENT_ID);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      const [aviso] = toques();
      expect(toques()).toHaveLength(1);
      expect(aviso.type).toBe('PAYMENT_CHARGE_STUCK');
      expect(aviso.entityId).toBe(view.chargeId);
      expect(aviso.title).toBe('Pagamento da maquininha que nao confere');
      expect(aviso.metadata.failureType).toBe('TERMINAL_PAYMENT_UNVERIFIED');
      expect(aviso.metadata.attention).toBe('SETTLE_BLOCKED');

      // A varredura reconsulta (POST_BLOCKED retenta): recusada de novo, a
      // linha fica como esta e a campainha nao toca outra vez.
      await varrer(charges, view.chargeId);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(2);
      const [igual] = await linhas(fixture.billId);
      expect(igual.status).toBe('PAID');
      expect(igual.settleError).toBe('TERMINAL_PAYMENT_UNVERIFIED');
      expect(toques()).toHaveLength(1);

      expect(resolvidos()).toHaveLength(0);

      // A conferencia passa: a marca sai e o lancamento entra, uma vez.
      await varrer(charges, view.chargeId);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(3);
      const [lancada] = await linhas(fixture.billId);
      expect(lancada.status).toBe('SETTLED');
      expect(lancada.settleError).toBeNull();
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
      // "Nada foi lancado e a mesa fica presa" deixou de ser verdade: o aviso
      // da marca se resolve pela referencia da cobranca, uma vez.
      expect(resolvidos()).toEqual([
        {
          tenantId,
          branchId: fixture.branchId,
          types: ['PAYMENT_CHARGE_STUCK'],
          entity: 'PaymentCharge',
          entityId: view.chargeId,
        },
      ]);
      await varrer(charges, view.chargeId);
      expect(resolvidos()).toHaveLength(1);
      expect(toques()).toHaveLength(1);
    },
  );

  ti(
    'modo Orders, processed e o pagamento com a identidade certa e SEM credito (approved/partially_refunded): POST_BLOCKED TERMINAL_PAYMENT_UNVERIFIED com um aviso, a varredura reconsulta sem tocar de novo, e a conferencia que passar lanca',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { alertas, toques } = campainha();
      const semCredito = pagamento({
        tipo: 'debit_card',
        detalhe: 'partially_refunded',
      });
      const { fio, charges, controller } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'processed')],
          consultarPagamento: [
            semCredito,
            semCredito,
            pagamento({ tipo: 'debit_card' }),
          ],
        },
        { alertas },
      );
      const view = await cobrar(controller, fixture);
      const conferida = await refresh(controller, fixture.user, view.chargeId);
      // A expiracao local exclui a linha Orders: sem este desvio ela ficava
      // PENDING com fase PAID para sempre, sem marca e sem campainha.
      expect(conferida.phase).toBe('POST_BLOCKED');
      expect(conferida.attention).toBe('SETTLE_BLOCKED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PAID');
      expect(linha.settleError).toBe('TERMINAL_PAYMENT_UNVERIFIED');
      expect(linha.providerChargeId).toBe(PAYMENT_ID);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      const [aviso] = toques();
      expect(toques()).toHaveLength(1);
      expect(aviso.title).toBe('Pagamento da maquininha que nao confere');
      expect(aviso.message).not.toMatch(/cobrar de novo/);
      expect(aviso.metadata.failureType).toBe('TERMINAL_PAYMENT_UNVERIFIED');

      // A varredura reconsulta e le de novo sem credito: a linha fica como
      // esta e a campainha nao toca outra vez.
      await varrer(charges, view.chargeId);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(2);
      const [igual] = await linhas(fixture.billId);
      expect(igual.status).toBe('PAID');
      expect(igual.settleError).toBe('TERMINAL_PAYMENT_UNVERIFIED');
      expect(toques()).toHaveLength(1);

      // O credito aparece: a marca sai e o lancamento entra, uma vez.
      await varrer(charges, view.chargeId);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(3);
      const [lancada] = await linhas(fixture.billId);
      expect(lancada.status).toBe('SETTLED');
      expect(lancada.settleError).toBeNull();
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
    },
  );

  ti(
    'modo Orders, order refunded (o processed se perdeu) e o pagamento refunded: a linha sai do PENDING mudo para POST_BLOCKED TERMINAL_PAYMENT_UNVERIFIED com um aviso, e a varredura seguinte a leva a CHARGED_BACK sem lancamento, com o aviso da disputa, o da marca resolvido e a mesa solta, e o cartao da disputa resolvido nao renasce nas varreduras seguintes',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const outra = novaOrderId();
      const { alertas, toques, resolvidos } = campainha();
      const devolvido = pagamento({ tipo: 'debit_card', status: 'refunded' });
      const { fio, charges, controller } = montar(
        {
          criarOrder: [order(ord, 'created'), order(outra, 'created')],
          // A Smart aprovou e o operador devolveu nela: o primeiro retrato
          // lido ja e `refunded`, com o id do pagamento e o valor certo.
          consultarOrder: [order(ord, 'refunded')],
          consultarPagamento: [devolvido],
        },
        { alertas },
      );
      const view = await cobrar(controller, fixture);
      const conferida = await refresh(controller, fixture.user, view.chargeId);
      // Antes: PENDING com fase PAID para sempre (o guarda so olhava
      // `processed`), sem marca e sem campainha.
      expect(conferida.phase).toBe('POST_BLOCKED');
      expect(conferida.attention).toBe('SETTLE_BLOCKED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PAID');
      expect(linha.settleError).toBe('TERMINAL_PAYMENT_UNVERIFIED');
      expect(linha.terminalOrderStatus).toBe('refunded');
      expect(linha.providerChargeId).toBe(PAYMENT_ID);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      const [aviso] = toques();
      expect(toques()).toHaveLength(1);
      expect(aviso.type).toBe('PAYMENT_CHARGE_STUCK');
      expect(aviso.metadata.failureType).toBe('TERMINAL_PAYMENT_UNVERIFIED');

      // A varredura seguinte: a linha ja e PAID, e o `refunded` vira a
      // disputa de sempre (dinheiro que saiu por fora). Nada foi lancado,
      // entao nada ha a reverter: o marcador diz isso, de forma permanente.
      await varrer(charges, view.chargeId);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(2);
      const [devolvida] = await linhas(fixture.billId);
      expect(devolvida.status).toBe('CHARGED_BACK');
      expect(devolvida.settleError).toBe(
        'CHARGEBACK_UNSETTLED:4500:REFUNDED:CHARGEBACK_JOURNAL_MISSING',
      );
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      expect(
        await prismaControl.paymentReversal.count({ where: { tenantId } }),
      ).toBe(0);
      expect(toques().map((tocado) => tocado.type)).toEqual([
        'PAYMENT_CHARGE_STUCK',
        'PAYMENT_CHARGE_DISPUTED',
      ]);
      // "Nada foi lancado e a mesa fica presa" deixou de ser verdade: o
      // aviso da marca se resolve uma vez, e o da disputa conta o resto.
      expect(resolvidos()).toEqual([
        {
          tenantId,
          branchId: fixture.branchId,
          types: ['PAYMENT_CHARGE_STUCK'],
          entity: 'PaymentCharge',
          entityId: view.chargeId,
        },
      ]);
      // O gerente dispensa o cartao da disputa, e a varredura repassa pelo
      // estorno forcado duas vezes. O marcador e permanente, nao mudou e o
      // aviso ja existe: nenhuma passagem toca a campainha de novo. Com a
      // chamada, `createOrUpdate` (que so reconhece alerta ACTIVE) abriria
      // outro cartao CRITICAL OPEN a cada ciclo, para sempre. O aviso da
      // marca tambem nao volta nem se resolve de novo.
      const dispensados = await prismaControl.operationalAlert.updateMany({
        where: {
          tenantId,
          type: 'PAYMENT_CHARGE_DISPUTED',
          entityId: view.chargeId,
        },
        data: { status: AlertStatus.DISMISSED },
      });
      expect(dispensados.count).toBe(1);
      await varrer(charges, view.chargeId);
      await varrer(charges, view.chargeId);
      expect(toques().map((tocado) => tocado.type)).toEqual([
        'PAYMENT_CHARGE_STUCK',
        'PAYMENT_CHARGE_DISPUTED',
      ]);
      expect(resolvidos()).toHaveLength(1);
      const [igual] = await linhas(fixture.billId);
      expect(igual.status).toBe('CHARGED_BACK');
      expect(igual.settleError).toBe(devolvida.settleError);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);

      // A mesa e a Smart estao soltas: a conta continua devendo (o cliente
      // foi devolvido) e a cobranca nova sai como uma linha nova.
      const nova = await cobrar(controller, fixture);
      expect(nova.chargeId).not.toBe(view.chargeId);
      expect(fio.callsTo('criarOrder')).toHaveLength(2);
      expect(await linhas(fixture.billId)).toHaveLength(2);
    },
  );

  ti(
    'modo Orders, order refunded e o pagamento approved/partially_refunded: POST_BLOCKED TERMINAL_PAYMENT_UNVERIFIED com um aviso, e a conferencia que passar lanca e resolve o aviso uma vez',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { alertas, toques, resolvidos } = campainha();
      const semCredito = pagamento({
        tipo: 'debit_card',
        detalhe: 'partially_refunded',
      });
      const { fio, charges, controller } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'refunded')],
          consultarPagamento: [semCredito, pagamento({ tipo: 'debit_card' })],
        },
        { alertas },
      );
      const view = await cobrar(controller, fixture);
      const conferida = await refresh(controller, fixture.user, view.chargeId);
      expect(conferida.phase).toBe('POST_BLOCKED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PAID');
      expect(linha.settleError).toBe('TERMINAL_PAYMENT_UNVERIFIED');
      expect(linha.terminalOrderStatus).toBe('refunded');
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      expect(toques()).toHaveLength(1);
      expect(resolvidos()).toHaveLength(0);

      await varrer(charges, view.chargeId);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(2);
      const [lancada] = await linhas(fixture.billId);
      expect(lancada.status).toBe('SETTLED');
      expect(lancada.settleError).toBeNull();
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
      expect(resolvidos()).toEqual([
        {
          tenantId,
          branchId: fixture.branchId,
          types: ['PAYMENT_CHARGE_STUCK'],
          entity: 'PaymentCharge',
          entityId: view.chargeId,
        },
      ]);
      expect(toques()).toHaveLength(1);
    },
  );

  ti(
    'a marca da maquininha nao apaga o que a linha ja diz: AMOUNT_HELD com a conta trocada continua PENDING com o marcador de valor, sem virar PAID e sem outro aviso',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { alertas, toques } = campainha();
      const { fio, charges, controller, trocarConta } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'processed', { paidCents: 4_000 })],
        },
        { alertas },
      );
      const view = await cobrar(controller, fixture);
      const retida = await refresh(controller, fixture.user, view.chargeId);
      expect(retida.phase).toBe('AMOUNT_HELD');
      const [antes] = await linhas(fixture.billId);
      expect(antes.settleError).toBe('PAGSEGURO_AMOUNT_MISMATCH:4000!=4500');
      const avisosAntes = toques().length;

      await refazerVinculo(fixture.branchId, trocarConta, '5555555555');
      // A varredura passa pela linha (PENDING com o id do pagamento): a conta
      // mudou, e a liquidacao tenta a marca da conta trocada.
      await varrer(charges, view.chargeId);
      const trocada = await refresh(controller, fixture.user, view.chargeId);
      // Antes: PAID com TERMINAL_ACCOUNT_CHANGED por cima do marcador, e a
      // linha cujo valor nao conferiu virava paga sem conferir nada.
      expect(trocada.phase).toBe('AMOUNT_HELD');
      expect(trocada.attention).toBe('AMOUNT_UNVERIFIED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PENDING');
      expect(linha.settleError).toBe('PAGSEGURO_AMOUNT_MISMATCH:4000!=4500');
      expect(fio.callsTo('consultarPagamento')).toHaveLength(0);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      expect(toques()).toHaveLength(avisosAntes);
    },
  );

  ti(
    '[S60] vale-refeicao pago na maquininha e a varredura repassando: a linha PAID com TERMINAL_METHOD_UNMAPPED avisa uma vez por marca, nao a cada rodada',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { alertas, toques } = campainha();
      const { fio, charges, controller } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [
            order(ord, 'processed', {
              methodType: 'voucher_card',
              methodId: 'alelo',
            }),
          ],
          consultarPagamento: [
            pagamento({ tipo: 'voucher_card', metodo: 'alelo' }),
          ],
        },
        { alertas },
      );
      const view = await cobrar(controller, fixture);
      const bloqueada = await refresh(controller, fixture.user, view.chargeId);
      expect(bloqueada.phase).toBe('POST_BLOCKED');
      expect(bloqueada.attention).toBe('METHOD_UNMAPPED');
      const [aviso] = toques();
      expect(toques()).toHaveLength(1);
      expect(aviso.metadata.failureType).toBe(
        'TERMINAL_METHOD_UNMAPPED:voucher_card',
      );

      // Tres rodadas da varredura: cada uma reconsulta o pagamento (a linha
      // PAID com o id retenta) e nenhuma toca a campainha de novo. Antes, o
      // gerente que dispensava o alerta ganhava outro CRITICAL na rodada
      // seguinte, para sempre.
      const consultasAntes = fio.callsTo('consultarPagamento').length;
      for (let rodada = 0; rodada < 3; rodada += 1) {
        await varrer(charges, view.chargeId);
      }
      expect(fio.callsTo('consultarPagamento').length).toBeGreaterThan(
        consultasAntes,
      );
      expect(toques()).toHaveLength(1);
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PAID');
      expect(linha.settleError).toBe('TERMINAL_METHOD_UNMAPPED:voucher_card');
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    '[S60] [S31] a linha PAID marcada nao toma a vaga da maquininha viva com a tela fechada, a varredura a repassa so na vaga que sobra, e ela mantem a idade e a posicao na fila de dinheiro preso',
    async () => {
      const fixture = await semear();
      const ordVale = novaOrderId();
      const { alertas, toques } = campainha();
      const vale = montar(
        {
          criarOrder: [order(ordVale, 'created')],
          consultarOrder: [
            order(ordVale, 'processed', {
              methodType: 'voucher_card',
              methodId: 'alelo',
            }),
          ],
          consultarPagamento: [
            pagamento({ tipo: 'voucher_card', metodo: 'alelo' }),
          ],
        },
        { alertas },
      );
      const marcada = await cobrar(vale.controller, fixture);
      expect(
        (await refresh(vale.controller, fixture.user, marcada.chargeId))
          .attention,
      ).toBe('METHOD_UNMAPPED');
      expect(toques()).toHaveLength(1);

      // A segunda mesa cobra em outra Smart e a tela fecha: a linha fica
      // PENDING com a order no aparelho, e so a varredura a consulta.
      const outra = await seedTableInBranch(
        prismaControl,
        tenantId,
        fixture.branchId,
        '8',
      );
      await bills.requestPayment(fixture.user, outra.billId, {});
      const segunda = await prismaControl.paymentTerminal.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          provider: 'mercadopago',
          deviceId: 'NEWLAND_N950__SBX0000002',
          label: 'Salao 2',
          acceptsRemoteOrders: true,
          active: false,
          apiVersion: 'ORDERS',
          inService: true,
          operatingMode: 'PDV',
          family: 'SMART',
        },
      });
      const ordViva = novaOrderId();
      const naMesa = order(ordViva, 'created', {
        deviceId: 'NEWLAND_N950__SBX0000002',
      });
      // A mesma campainha nas duas montagens: a varredura que repassa a
      // linha marcada tambem nao pode tocar de novo.
      const viva = montar(
        {
          criarOrder: [naMesa],
          consultarOrder: [naMesa],
          consultarPagamento: [
            pagamento({ tipo: 'voucher_card', metodo: 'alelo' }),
          ],
        },
        { alertas },
      );
      const fechada = await cobrar(
        viva.controller,
        { user: fixture.user, billId: outra.billId },
        { terminalPublicId: segunda.publicId },
      );
      const [, aberta] = await prismaControl.paymentCharge.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'asc' },
      });
      expect(aberta.id).toBe(fechada.chargeId);
      expect(aberta.status).toBe('PENDING');
      expect(aberta.terminalIntentId).toBe(ordViva);

      // A marcada e a mais velha da fila; a viva, sem consulta ha 61 s, vem
      // depois. Uma vaga por rodada (`limit: 1`) faz o papel das 25 vagas
      // tomadas por 25 linhas marcadas.
      const paradaDesde = new Date(Date.now() - 300_000);
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: marcada.chargeId },
        data: { updatedAt: paradaDesde },
      });
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: fechada.chargeId },
        data: {
          terminalSyncedAt: new Date(Date.now() - 61_000),
          updatedAt: new Date(Date.now() - 120_000),
        },
      });
      // Outra linha de dinheiro preso, mais nova que a marcada e fora da
      // varredura (sem o id do pagamento): e contra ela que a posicao da
      // marcada na fila "mais antiga primeiro" se mede.
      const terceira = await seedTableInBranch(
        prismaControl,
        tenantId,
        fixture.branchId,
        '9',
      );
      const maisNova = await prismaControl.paymentCharge.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          billId: terceira.billId,
          provider: 'mercadopago',
          rail: 'CARD',
          amountCents: 1_000,
          status: 'PAID',
          paidAt: new Date(),
          settleError: 'CASH_REGISTER_REQUIRED',
          createdBy: fixture.user.sub,
        },
      });
      const maisNovaDesde = new Date(Date.now() - 200_000);
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: maisNova.id },
        data: { updatedAt: maisNovaDesde },
      });
      const filaDeDinheiroPreso = async () =>
        (
          await listChargesNeedingAttention(prismaControl, fixture.user, {
            page: 1,
            limit: 10,
          })
        ).data.map((linha) => ({
          id: linha.id,
          paradaDesde: linha.updatedAt.getTime(),
        }));
      const filaAntes = await filaDeDinheiroPreso();
      expect(filaAntes).toEqual([
        { id: marcada.chargeId, paradaDesde: paradaDesde.getTime() },
        { id: maisNova.id, paradaDesde: maisNovaDesde.getTime() },
      ]);
      const escopo = { tenantId, branchId: fixture.branchId };
      const consultasDaViva = viva.fio.callsTo('consultarOrder').length;

      // Rodada 1: a vaga e da maquininha viva, embora a marcada seja mais
      // velha. A marcada nem e consultada.
      const primeira = await viva.charges.reconcileStuckCharges({
        scope: escopo,
        graceMs: 0,
        limit: 1,
      });
      expect(primeira.scanned).toBe(1);
      expect(viva.fio.callsTo('consultarOrder')).toHaveLength(
        consultasDaViva + 1,
      );
      expect(viva.fio.callsTo('consultarPagamento')).toHaveLength(0);
      const alcancada = await prismaControl.paymentCharge.findFirstOrThrow({
        where: { tenantId, id: fechada.chargeId },
      });
      expect(alcancada.status).toBe('PENDING');
      expect(alcancada.terminalSyncedAt!.getTime()).toBeGreaterThan(
        Date.now() - 61_000,
      );

      // Rodada 2, sem envelhecer nada: a viva acabou de ser consultada e nao
      // pede vaga, entao a que sobra e da marcada. Ela reconsulta o
      // pagamento, a marca e a mesma, nada se regrava e a campainha nao toca.
      const segundaRodada = await viva.charges.reconcileStuckCharges({
        scope: escopo,
        graceMs: 0,
        limit: 1,
      });
      expect(segundaRodada.scanned).toBe(1);
      expect(segundaRodada.requiresManual).toBe(1);
      expect(viva.fio.callsTo('consultarPagamento')).toHaveLength(1);
      expect(viva.fio.callsTo('consultarOrder')).toHaveLength(
        consultasDaViva + 1,
      );
      const repassada = await prismaControl.paymentCharge.findFirstOrThrow({
        where: { tenantId, id: marcada.chargeId },
      });
      expect(repassada.status).toBe('PAID');
      expect(repassada.settleError).toBe(
        'TERMINAL_METHOD_UNMAPPED:voucher_card',
      );
      expect(toques()).toHaveLength(1);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);

      // O "Parada desde" nao mente: a marcada continua com a idade de antes
      // e na frente da mais nova, depois das duas varreduras.
      expect(repassada.updatedAt.getTime()).toBe(paradaDesde.getTime());
      expect(await filaDeDinheiroPreso()).toEqual(filaAntes);
    },
  );

  ti(
    '[S60] [S31] com a fila principal sempre cheia, a linha PAID marcada ainda tem a sua cota: uma vaga em cada cinco rodadas, sem regravar a linha nem tocar a campainha',
    async () => {
      const fixture = await semear();
      const ordVale = novaOrderId();
      const { alertas, toques } = campainha();
      const vale = montar(
        {
          criarOrder: [order(ordVale, 'created')],
          consultarOrder: [
            order(ordVale, 'processed', {
              methodType: 'voucher_card',
              methodId: 'alelo',
            }),
          ],
          consultarPagamento: [
            pagamento({ tipo: 'voucher_card', metodo: 'alelo' }),
          ],
        },
        { alertas },
      );
      const marcada = await cobrar(vale.controller, fixture);
      expect(
        (await refresh(vale.controller, fixture.user, marcada.chargeId))
          .attention,
      ).toBe('METHOD_UNMAPPED');
      expect(toques()).toHaveLength(1);

      // A outra mesa cobra em outra Smart e a tela fecha. Antes de cada
      // rodada ela volta a pedir vaga (61 s sem consulta): faz o papel das
      // linhas que voltam a fila principal a cada ciclo por desenho (a
      // disputa aberta, o legado com falha de lancamento), que com 25 ou
      // mais ocupariam as 25 vagas em todo ciclo.
      const outra = await seedTableInBranch(
        prismaControl,
        tenantId,
        fixture.branchId,
        '8',
      );
      await bills.requestPayment(fixture.user, outra.billId, {});
      const segunda = await prismaControl.paymentTerminal.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          provider: 'mercadopago',
          deviceId: 'NEWLAND_N950__SBX0000002',
          label: 'Salao 2',
          acceptsRemoteOrders: true,
          active: false,
          apiVersion: 'ORDERS',
          inService: true,
          operatingMode: 'PDV',
          family: 'SMART',
        },
      });
      const naMesa = order(novaOrderId(), 'created', {
        deviceId: 'NEWLAND_N950__SBX0000002',
      });
      const viva = montar(
        {
          criarOrder: [naMesa],
          consultarOrder: [naMesa],
          consultarPagamento: [
            pagamento({ tipo: 'voucher_card', metodo: 'alelo' }),
          ],
        },
        { alertas },
      );
      const fechada = await cobrar(
        viva.controller,
        { user: fixture.user, billId: outra.billId },
        { terminalPublicId: segunda.publicId },
      );
      const paradaDesde = new Date(Date.now() - 300_000);
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: marcada.chargeId },
        data: { updatedAt: paradaDesde },
      });
      const escopo = { tenantId, branchId: fixture.branchId };
      const consultasDaViva = viva.fio.callsTo('consultarOrder').length;
      const rodada = async () => {
        await prismaControl.paymentCharge.updateMany({
          where: { tenantId, id: fechada.chargeId },
          data: {
            terminalSyncedAt: new Date(Date.now() - 61_000),
            updatedAt: new Date(Date.now() - 120_000),
          },
        });
        return viva.charges.reconcileStuckCharges({
          scope: escopo,
          graceMs: 0,
          limit: 1,
        });
      };

      // Quatro rodadas: a unica vaga e da viva, e a marcada nao e consultada.
      for (let vez = 0; vez < 4; vez += 1) {
        expect((await rodada()).scanned).toBe(1);
      }
      expect(viva.fio.callsTo('consultarOrder')).toHaveLength(
        consultasDaViva + 4,
      );
      expect(viva.fio.callsTo('consultarPagamento')).toHaveLength(0);

      // A quinta e a cota das paradas: a viva continua pedindo vaga, mas a
      // marcada e reconsultada. Antes dela so havia a sobra, e a sobra era
      // zero para sempre.
      const quinta = await rodada();
      expect(quinta).toMatchObject({ scanned: 1, requiresManual: 1 });
      expect(viva.fio.callsTo('consultarPagamento')).toHaveLength(1);
      expect(viva.fio.callsTo('consultarOrder')).toHaveLength(
        consultasDaViva + 4,
      );
      const repassada = await prismaControl.paymentCharge.findFirstOrThrow({
        where: { tenantId, id: marcada.chargeId },
      });
      expect(repassada.status).toBe('PAID');
      expect(repassada.settleError).toBe(
        'TERMINAL_METHOD_UNMAPPED:voucher_card',
      );
      expect(repassada.updatedAt.getTime()).toBe(paradaDesde.getTime());
      expect(toques()).toHaveLength(1);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    'a CHARGED_BACK sem saida (CHARGEBACK_JOURNAL_MISSING) fica fora da fila principal e entra no rodizio das paradas: cada uma tem vez, nenhuma e regravada, e o aviso que um processo caido nao deu sai uma vez e nao renasce dispensado',
    async () => {
      const fixture = await semear();
      const { alertas, toques } = campainha();
      const { charges } = montar({}, { alertas });
      // Duas Smart devolvidas antes da liquidacao, e o processo caiu nas
      // duas entre gravar o marcador sem saida e o primeiro aviso: nenhum
      // cartao existe.
      const marcador =
        'CHARGEBACK_UNSETTLED:4500:REFUNDED:CHARGEBACK_JOURNAL_MISSING';
      const devolvida = async (desde: Date) => {
        const linha = await prismaControl.paymentCharge.create({
          data: {
            tenantId,
            branchId: fixture.branchId,
            billId: fixture.billId,
            provider: 'mercadopago',
            rail: 'CARD',
            amountCents: BILL_TOTAL_CENTS,
            status: 'CHARGED_BACK',
            providerChargeId: randomUUID(),
            disputedAt: desde,
            chargedBackAt: desde,
            settleError: marcador,
            createdBy: fixture.user.sub,
          },
        });
        await prismaControl.paymentCharge.updateMany({
          where: { tenantId, id: linha.id },
          data: { updatedAt: desde },
        });
        return { id: linha.id, desde };
      };
      const maisVelha = await devolvida(new Date(Date.now() - 600_000));
      const maisNova = await devolvida(new Date(Date.now() - 300_000));
      const escopo = { tenantId, branchId: fixture.branchId };
      const varrerUmaVaga = () =>
        charges.reconcileStuckCharges({ scope: escopo, graceMs: 0, limit: 1 });
      const avisadas = () => toques().map((tocado) => tocado.entityId);

      // Rodada 1: a mais velha. O razao nao tem o que reverter, o marcador
      // e o mesmo e nao se regrava, e o aviso que faltava sai.
      expect(await varrerUmaVaga()).toMatchObject({
        scanned: 1,
        requiresManual: 1,
      });
      expect(avisadas()).toEqual([maisVelha.id]);
      expect(toques()[0].type).toBe('PAYMENT_CHARGE_DISPUTED');
      // O gerente dispensa o cartao: dispensado e aviso dado.
      await prismaControl.operationalAlert.updateMany({
        where: { tenantId, entityId: maisVelha.id },
        data: { status: AlertStatus.DISMISSED },
      });

      // Rodada 2: o rodizio continua de onde parou, e a mais nova tem vez
      // (antes, a mais velha tomaria a vaga em todo ciclo).
      await varrerUmaVaga();
      expect(avisadas()).toEqual([maisVelha.id, maisNova.id]);

      // Rodadas 3 e 4: o rodizio volta ao inicio e repassa as duas, uma por
      // rodada. Os dois avisos ja existem (um dispensado): nenhum renasce.
      for (let vez = 0; vez < 2; vez += 1) {
        expect(await varrerUmaVaga()).toMatchObject({
          scanned: 1,
          requiresManual: 1,
        });
      }
      expect(avisadas()).toEqual([maisVelha.id, maisNova.id]);

      for (const { id, desde } of [maisVelha, maisNova]) {
        const linha = await prismaControl.paymentCharge.findFirstOrThrow({
          where: { tenantId, id },
        });
        expect(linha.status).toBe('CHARGED_BACK');
        expect(linha.settleError).toBe(marcador);
        expect(linha.updatedAt.getTime()).toBe(desde.getTime());
      }
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      expect(
        await prismaControl.operationalAlert.count({
          where: { tenantId, type: 'PAYMENT_CHARGE_DISPUTED' },
        }),
      ).toBe(2);
    },
  );

  it('o id do corpo do Mercado Pago so se le como texto ou inteiro: objeto e corpo fora do contrato, na consulta e na busca por referencia', async () => {
    const clienteCom = (body: Record<string, unknown>) =>
      new MercadoPagoPixClient(
        {
          accessToken: FAKE_TOKEN,
          accountRef: CONTA,
          environment: 'sandbox',
          notificationUrl:
            'https://mawall.invalid/payments/webhooks/mercadopago',
        },
        {
          request: (): Promise<HttpResponse> =>
            Promise.resolve({ status: 200, headers: {}, body }),
        },
      );
    const corpoCom = (id: unknown) =>
      clienteCom({
        id,
        status: 'pending',
        results: [{ id, status: 'approved' }],
        paging: { total: 1 },
      });
    // `String({})` daria "[object Object]", que passava como id lido.
    const objeto = { id: 1 };
    const naConsulta = await corpoCom(objeto)
      .consultCharge(PAYMENT_ID)
      .catch((e: unknown) => e);
    expect(naConsulta).toMatchObject({
      code: 'MERCADOPAGO_CONSULT_MALFORMED',
    });
    const naBusca = await corpoCom(objeto)
      .findChargeByReference('cobranca-1')
      .catch((e: unknown) => e);
    // Nunca "nao achou" (null), que deixaria a linha expirar com dinheiro.
    expect(naBusca).toMatchObject({ code: 'MERCADOPAGO_SEARCH_MALFORMED' });
    // O id numerico do provedor continua legivel.
    await expect(
      corpoCom(Number(PAYMENT_ID)).findChargeByReference('cobranca-1'),
    ).resolves.toEqual({ providerChargeId: PAYMENT_ID });
    // Resultado sem nenhum item objeto tambem e corpo fora do contrato, e
    // nunca "nao achou"; so a lista VAZIA e "nao achou".
    for (const results of [[null], ['x'], [7]]) {
      const naBuscaSemObjeto = await clienteCom({
        results,
        paging: { total: 1 },
      })
        .findChargeByReference('cobranca-1')
        .catch((e: unknown) => e);
      expect(naBuscaSemObjeto).toMatchObject({
        code: 'MERCADOPAGO_SEARCH_MALFORMED',
      });
    }
    await expect(
      clienteCom({ results: [], paging: { total: 0 } }).findChargeByReference(
        'cobranca-1',
      ),
    ).resolves.toBeNull();
  });

  ti(
    'cancelar decide pela fase: processed com a liquidacao adiada responde ja pago, e em conferencia recusa sem pedir nada ao provedor',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'processed')],
        consultarPagamento: [recusa(503, 'internal_error')],
      });
      const view = await cobrar(controller, fixture);
      const paga = await refresh(controller, fixture.user, view.chargeId);
      expect(paga.phase).toBe('PAID');
      const jaPaga = (await controller.cancelTerminal(
        fixture.user,
        view.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(jaPaga.verdict).toBe('ALREADY_PAID');
      expect(jaPaga.cancelHint).toBeNull();
      expect(fio.callsTo('cancelarOrder')).toHaveLength(0);
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PENDING');
      expect(linha.terminalCancelRequestedAt).toBeNull();
      expect(linha.terminalCancelAttempts).toBe(0);

      const outra = await seedTableInBranch(
        prismaControl,
        tenantId,
        fixture.branchId,
        '8',
      );
      await bills.requestPayment(fixture.user, outra.billId, {});
      // A Smart esta presa na cobranca paga acima (PENDING): a segunda
      // cobranca usa outro aparelho, escolhido explicitamente.
      const segunda = await prismaControl.paymentTerminal.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          provider: 'mercadopago',
          deviceId: 'NEWLAND_N950__SBX0000002',
          label: 'Salao 2',
          acceptsRemoteOrders: true,
          active: false,
          apiVersion: 'ORDERS',
          inService: true,
          operatingMode: 'PDV',
          family: 'SMART',
        },
      });
      const ordConferir = novaOrderId();
      const conferir = montar({
        criarOrder: [
          order(ordConferir, 'created', {
            deviceId: 'NEWLAND_N950__SBX0000002',
          }),
        ],
        consultarOrder: [
          order(ordConferir, 'action_required', {
            deviceId: 'NEWLAND_N950__SBX0000002',
          }),
        ],
      });
      const emConferencia = await cobrar(
        conferir.controller,
        { user: fixture.user, billId: outra.billId },
        { terminalPublicId: segunda.publicId },
      );
      expect(
        (
          await refresh(
            conferir.controller,
            fixture.user,
            emConferencia.chargeId,
          )
        ).phase,
      ).toBe('REVIEW');
      const recusa409 = await conferir.controller
        .cancelTerminal(fixture.user, emConferencia.chargeId)
        .catch((e: unknown) => e);
      expect(recusa409).toBeInstanceOf(HttpException);
      expect((recusa409 as HttpException).getStatus()).toBe(409);
      expect((recusa409 as HttpException).getResponse()).toMatchObject({
        code: 'TERMINAL_CHARGE_IN_REVIEW',
      });
      expect(conferir.fio.callsTo('cancelarOrder')).toHaveLength(0);
      const [, revisada] = await prismaControl.paymentCharge.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'asc' },
      });
      expect(revisada.status).toBe('PENDING');
      expect(revisada.terminalCancelRequestedAt).toBeNull();
    },
  );

  ti(
    'o despacho e o pedido de cancelamento gravam a auditoria com o autor, e quem nao muda nada nao audita',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { controller } = montar(
        {
          criarOrder: [order(ord, 'created')],
          cancelarOrder: [{ status: 202, body: {} }],
        },
        { auditoria: true },
      );
      const view = await cobrar(controller, fixture);
      expect(view.phase).toBe('QUEUED');
      const pedido = (await controller.cancelTerminal(
        fixture.user,
        view.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(pedido.verdict).toBe('CANCEL_REQUESTED');

      const trilha = await prismaControl.auditLog.findMany({
        where: { tenantId, entityId: view.chargeId },
        orderBy: { createdAt: 'asc' },
      });
      expect(trilha.map((registro) => registro.action)).toEqual([
        'payment.terminal_charge.dispatched',
        'payment.terminal_charge.cancel_requested',
      ]);
      for (const registro of trilha) {
        expect(registro.userId).toBe(fixture.user.sub);
        expect(registro.branchId).toBe(fixture.branchId);
        expect(registro.entity).toBe('PaymentCharge');
        const depois = registro.after as Record<string, unknown>;
        expect(depois.amountCents).toBe(BILL_TOTAL_CENTS);
        expect(depois.terminalPublicId).toBe(fixture.terminal.publicId);
        // Nenhum dado de cartao nem o serial do aparelho.
        expect(JSON.stringify(registro.after)).not.toMatch(
          /last4|cardBrand|SBX0000001/,
        );
      }
      const cancelamento = trilha[1].after as Record<string, unknown>;
      expect(cancelamento.phase).toBe('QUEUED');
      expect(cancelamento.attempt).toBe(1);

      // A consulta da tela e uma segunda tela que adota a mesma cobranca
      // (linha ja despachada) convergem sem auditar um segundo despacho.
      await cobrar(controller, fixture);
      await liberarConsulta(view.chargeId);
      await controller.refreshTerminal(fixture.user, view.chargeId);
      expect(
        await prismaControl.auditLog.count({
          where: {
            tenantId,
            entityId: view.chargeId,
            action: 'payment.terminal_charge.dispatched',
          },
        }),
      ).toBe(1);
    },
  );

  // -------------------------------------------------------------------------
  // 6.12 Nenhuma rota devolve 500 (os 10 kind do adapter).
  // -------------------------------------------------------------------------

  const DEZ_KIND: [PointOrderErrorKind, EntradaDeOrders][] = [
    ['BUSY_EXTERNAL', recusa(409, 'already_queued_order_for_terminal')],
    ['OTHER_OWNER', recusa(403, 'forbidden_checking_terminal_owner')],
    ['REVOKED', recusa(401, 'unauthorized')],
    ['MIN_AMOUNT', recusa(400, 'minimum_amount_not_met')],
    ['INSTALLMENTS', recusa(400, 'invalid_default_installments')],
    ['REJECTED', recusa(400, 'required_properties')],
    ['IDEMPOTENCY_CONFLICT', recusa(409, 'idempotency_key_already_used')],
    ['NOT_FOUND', recusa(404, 'order_not_found')],
    ['CANNOT_CANCEL', recusa(409, 'cannot_cancel_order')],
    ['TRANSIENT', recusa(500, 'internal_error')],
  ];

  it('os 10 kind estao todos na lista, e cada recusa injetada vira exatamente o seu kind no adapter', async () => {
    expect(DEZ_KIND.map(([kind]) => kind).sort()).toEqual(
      [...POINT_ORDER_ERROR_KINDS].sort(),
    );
    for (const [kind, entrada] of DEZ_KIND) {
      // O 403 sem codigo legivel so e OTHER_OWNER na criacao; com o codigo do
      // provedor ele e OTHER_OWNER em qualquer rota. A prova usa a criacao,
      // que e onde o envio o recebe.
      const cliente = new MercadoPagoPointOrdersClient(
        { accessToken: FAKE_TOKEN, accountRef: CONTA, environment: 'sandbox' },
        new FakeMercadoPagoOrdersTransport({ criarOrder: [entrada] }),
      );
      const erro = await cliente
        .createOrder({
          chargeId: 'charge-kind-check',
          amountCents: 100,
          kind: 'debit',
          installments: 1,
          deviceId: DEVICE_ID,
          family: 'SMART',
          printOnTerminal: false,
          description: {
            branch: 'Principal',
            target: { kind: 'TABLE', code: '1' },
          },
        })
        .catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(PointOrderError);
      expect((erro as PointOrderError).kind).toBe(kind);
    }
  });

  for (const [kind, entrada] of DEZ_KIND) {
    ti(
      `nenhuma rota devolve 500: ${kind} no envio, na consulta e no cancelamento`,
      async () => {
        const fixture = await semear();
        const envio = montar({ criarOrder: [entrada] });
        const noEnvio = await statusDe(cobrar(envio.controller, fixture));
        expect(noEnvio).not.toBe(500);

        const outra = await seedTableInBranch(
          prismaControl,
          tenantId,
          fixture.branchId,
          '7',
        );
        await bills.requestPayment(fixture.user, outra.billId, {});
        /*
         * A consulta e o cancelamento vao numa SEGUNDA Smart, escolhida pelo
         * caixa. A primeira pode ter ficado presa num DISPATCHING do envio
         * acima (TRANSIENT) ou fora de servico (OTHER_OWNER, S14), e nada
         * disso e desfeito a mao aqui: religar o aparelho escondia o defeito
         * da cobranca seguinte ao S14 (TOL [S14]).
         */
        const segunda = await prismaControl.paymentTerminal.create({
          data: {
            tenantId,
            branchId: fixture.branchId,
            provider: 'mercadopago',
            deviceId: 'NEWLAND_N950__SBX0000002',
            label: 'Salao 2',
            acceptsRemoteOrders: true,
            active: false,
            apiVersion: 'ORDERS',
            inService: true,
            operatingMode: 'PDV',
            family: 'SMART',
          },
        });
        const ord = novaOrderId();
        const viva = montar({
          criarOrder: [
            order(ord, 'created', { deviceId: 'NEWLAND_N950__SBX0000002' }),
          ],
          consultarOrder: [entrada],
          cancelarOrder: [entrada],
        });
        const enviada = await cobrar(
          viva.controller,
          { user: fixture.user, billId: outra.billId },
          { terminalPublicId: segunda.publicId },
        );
        expect(enviada.phase).toBe('QUEUED');
        await liberarConsulta(enviada.chargeId);
        const naConsulta = await statusDe(
          viva.controller.refreshTerminal(fixture.user, enviada.chargeId),
        );
        expect(naConsulta).not.toBe(500);
        const noCancelamento = await statusDe(
          viva.controller.cancelTerminal(fixture.user, enviada.chargeId),
        );
        expect(noCancelamento).not.toBe(500);
      },
    );
  }

  ti(
    'erro que nao e do provedor na rota: nunca 500, vai para o log com evento proprio e a frase nao afirma que nada mudou',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { charges, controller } = montar({
        criarOrder: [order(ord, 'created')],
      });
      const view = await cobrar(controller, fixture);
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const quebra = jest
        .spyOn(charges, 'refreshTerminalCharge')
        .mockRejectedValueOnce(new Error('connection terminated unexpectedly'));
      const erro = await controller
        .refreshTerminal(fixture.user, view.chargeId)
        .catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(HttpException);
      expect((erro as HttpException).getStatus()).not.toBe(500);
      const corpo = (erro as HttpException).getResponse() as {
        message: string;
      };
      expect(corpo.message).not.toMatch(/Nada foi alterado/);
      expect(JSON.stringify(corpo)).not.toMatch(/connection terminated/);
      const eventos = log.mock.calls.map(([linha]) => {
        if (typeof linha !== 'string' || !linha.startsWith('{')) return null;
        return (JSON.parse(linha) as { event?: string }).event ?? null;
      });
      expect(eventos).toContain('terminal_route_unexpected_error');
      quebra.mockRestore();
      log.mockRestore();
    },
  );

  // -------------------------------------------------------------------------
  // Fixtures.
  // -------------------------------------------------------------------------

  function billsService(
    prismaService: PrismaService,
    state: Record<string, unknown>,
    carteira: 'duble' | 'carteira-real' | 'carteira-quebrada' = 'duble',
  ) {
    const audit = {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService;
    const settings = {
      ensureBranchSettings: jest
        .fn()
        .mockImplementation(() => Promise.resolve({ ...state })),
      getBranchSettings: jest
        .fn()
        .mockImplementation(() => Promise.resolve({ ...state })),
      getRegionalization: jest.fn((user: JwtPayload) =>
        Promise.resolve({
          tenantId: user.tenantId,
          branchId: user.branchId,
          timeZone: 'America/Sao_Paulo',
          currency: 'BRL',
          locale: 'pt-BR',
        }),
      ),
    } as unknown as SettingsService;
    const stock = {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
    } as unknown as StockService;
    const wallet: CashWalletServiceType =
      carteira === 'carteira-real'
        ? new CashWalletService(prismaService, audit, realtime)
        : carteira === 'carteira-quebrada'
          ? ({
              holdWithin: jest
                .fn()
                .mockRejectedValue(new Error('carteira indisponivel')),
              lockEntryForCompensation: jest.fn().mockResolvedValue(undefined),
            } as unknown as CashWalletServiceType)
          : ({
              holdWithin: jest.fn().mockResolvedValue(undefined),
              lockEntryForCompensation: jest.fn().mockResolvedValue(undefined),
            } as unknown as CashWalletServiceType);
    return new BillsService(
      prismaService,
      audit,
      realtime,
      settings,
      stock,
      wallet,
      NOOP_DOMAIN_EVENTS,
      new IdempotencyService(prismaService),
    );
  }
});

// ---------------------------------------------------------------------------
// O fio: o duble do PK-03 com a referencia da cobranca no lugar do marcador.
// ---------------------------------------------------------------------------

class EcoDaCobranca implements IntegrationHttpTransport {
  private readonly referencias = new Map<string, string>();
  private segurada: {
    rota: RotaDeOrders;
    chegou: () => void;
    solta: Promise<void>;
  } | null = null;

  constructor(readonly fake: FakeMercadoPagoOrdersTransport) {}

  /**
   * A proxima chamada a `rota` fica no fio ate `soltar()`: o POST em voo
   * enquanto outra porta mexe na linha. O duble so a ve (e so consome a
   * entrada do roteiro, e so lembra a chave de idempotencia) depois de solta,
   * entao uma repeticao que passe na frente leva a entrada seguinte, como o
   * provedor que ainda nao terminou de criar a order.
   */
  segurarProximo(rota: RotaDeOrders): {
    chegou: Promise<void>;
    soltar: () => void;
  } {
    let chegou!: () => void;
    let soltar!: () => void;
    const chegada = new Promise<void>((resolve) => (chegou = resolve));
    const solta = new Promise<void>((resolve) => (soltar = resolve));
    this.segurada = { rota, chegou, solta };
    return { chegou: chegada, soltar };
  }

  async request(input: HttpRequest): Promise<HttpResponse> {
    const segurada =
      this.segurada && this.segurada.rota === rotaDeOrders(input)
        ? this.segurada
        : null;
    if (segurada) {
      this.segurada = null;
      segurada.chegou();
      await segurada.solta;
    }
    const resposta = await this.fake.request(input);
    const corpo = resposta.body;
    if (!corpo || typeof corpo !== 'object') return resposta;
    const copia = JSON.parse(JSON.stringify(corpo)) as Record<string, unknown>;
    if (copia.external_reference === MARCADOR) {
      const rota = rotaDeOrders(input);
      let referencia: string | undefined;
      if (rota === 'criarOrder') {
        referencia = (
          JSON.parse(input.body ?? '{}') as { external_reference?: string }
        ).external_reference;
        if (referencia && typeof copia.id === 'string') {
          this.referencias.set(copia.id, referencia);
        }
      } else {
        const id = /\/v1\/orders\/([^/]+)/.exec(
          new URL(input.url).pathname,
        )?.[1];
        referencia = id ? this.referencias.get(id) : undefined;
      }
      if (referencia) copia.external_reference = referencia;
    }
    return { ...resposta, body: copia };
  }

  callsTo(rota: RotaDeOrders): HttpRequest[] {
    return this.fake.callsTo(rota);
  }
}

type AvisoTocado = {
  tenantId: string;
  branchId: string;
  severity: AlertSeverity;
  type: string;
  entity: string;
  entityId: string;
  title: string;
  message: string;
  metadata: { failureType: string; attention: string };
};

type AvisoResolvido = {
  tenantId: string;
  branchId: string;
  types: string[];
  entity: string;
  entityId: string;
};

function novaOrderId(): string {
  return `ORD${randomUUID().replace(/-/g, '').slice(0, 26).toUpperCase()}`;
}

function reais(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** Uma order como a referencia a descreve, com o marcador da cobranca. */
function order(
  id: string,
  status: string,
  opcoes: {
    amountCents?: number;
    paidCents?: number;
    methodType?: string;
    methodId?: string;
    installments?: number;
    paymentDetail?: string;
    deviceId?: string;
    /** `processed` sem o `reference_id` (o provedor completa depois). */
    semReferencia?: boolean;
  } = {},
): { status: number; body: Record<string, unknown> } {
  const valor = opcoes.amountCents ?? BILL_TOTAL_CENTS;
  // `refunded` tambem passou pelo dinheiro: o pagamento tem o id e o valor.
  const pago = status === 'processed' || status === 'refunded';
  return {
    status: 201,
    body: {
      id,
      type: 'point',
      external_reference: MARCADOR,
      expiration_time: 'PT5M',
      status,
      status_detail: status,
      created_date: new Date().toISOString(),
      config: {
        point: {
          terminal_id: opcoes.deviceId ?? DEVICE_ID,
          print_on_terminal: 'no_ticket',
        },
      },
      transactions: {
        payments: [
          {
            id: `PAY${id.slice(3)}`,
            amount: reais(valor),
            status,
            ...(opcoes.paymentDetail
              ? { status_detail: opcoes.paymentDetail }
              : status === 'processed'
                ? { status_detail: 'accredited' }
                : status === 'refunded'
                  ? { status_detail: 'refunded' }
                  : {}),
            ...(pago
              ? {
                  ...(opcoes.semReferencia ? {} : { reference_id: PAYMENT_ID }),
                  paid_amount: reais(opcoes.paidCents ?? valor),
                }
              : {}),
            ...(status !== 'created'
              ? {
                  payment_method: {
                    type: opcoes.methodType ?? 'debit_card',
                    id: opcoes.methodId ?? 'debvisa',
                    installments: opcoes.installments ?? 1,
                  },
                  card: { last_digits: '1234' },
                }
              : {}),
          },
        ],
      },
    },
  };
}

/** `GET /v1/payments/{id}` do pagamento da order, na conta da filial. */
function pagamento(opcoes: {
  tipo: string;
  metodo?: string;
  parcelas?: number;
  cents?: number;
  /** `external_reference` do pagamento: ausente por padrao (NAO MEDIDO se herda). */
  referencia?: string;
  /** `status_detail` do pagamento aprovado: `accredited` por padrao. */
  detalhe?: string;
  /** `refunded`: devolvido inteiro, com `transaction_amount_refunded`. */
  status?: 'approved' | 'refunded';
}): EntradaDeOrders {
  const estornado = opcoes.status === 'refunded';
  return {
    status: 200,
    body: {
      id: Number(PAYMENT_ID),
      status: opcoes.status ?? 'approved',
      status_detail: opcoes.detalhe ?? (estornado ? 'refunded' : 'accredited'),
      ...(estornado
        ? {
            transaction_amount_refunded:
              (opcoes.cents ?? BILL_TOTAL_CENTS) / 100,
          }
        : {}),
      transaction_amount: (opcoes.cents ?? BILL_TOTAL_CENTS) / 100,
      collector_id: Number(CONTA),
      live_mode: false,
      currency_id: 'BRL',
      captured: true,
      payment_type_id: opcoes.tipo,
      payment_method_id: opcoes.metodo ?? 'debvisa',
      authorization_code: '654321',
      installments: opcoes.parcelas ?? 1,
      transaction_details: { acquirer_reference: 'ACQ998877' },
      card: { last_four_digits: '1234' },
      fee_details: [{ amount: 1.35 }],
      money_release_date: '2026-10-17T00:00:00.000-03:00',
      ...(opcoes.referencia ? { external_reference: opcoes.referencia } : {}),
    },
  };
}

function recusa(status: number, code: string): EntradaDeOrders {
  return { status, body: { errors: [{ code }] } };
}

function cabecalho(request: HttpRequest, nome: string): string | undefined {
  const alvo = nome.toLowerCase();
  for (const [chave, valor] of Object.entries(request.headers ?? {})) {
    if (chave.toLowerCase() === alvo) return valor;
  }
  return undefined;
}

/**
 * O status que a TELA receberia: 201 quando a rota resolve, o da recusa HTTP
 * quando recusa, e 500 para qualquer erro que nao e HTTP (o Nest o serializa
 * como "Internal server error", exatamente o que este arquivo proibe).
 */
async function statusDe(promessa: Promise<unknown>): Promise<number> {
  try {
    await promessa;
    return 201;
  } catch (error) {
    return error instanceof HttpException ? error.getStatus() : 500;
  }
}

async function seedOccupiedTable(
  prisma: PrismaService,
  tenantId: string,
  tableCode: string,
) {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `terminal-orders-branch-${randomUUID()}`,
    },
  });
  const mesa = await seedTableInBranch(prisma, tenantId, branchId, tableCode);
  return { tenantId, branchId, ...mesa };
}

async function seedTableInBranch(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  tableCode: string,
) {
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const billId = randomUUID();
  await prisma.restaurantTable.create({
    data: {
      id: tableId,
      tenantId,
      branchId,
      code: tableCode,
      capacity: 4,
      status: TableStatus.OCCUPIED,
    },
  });
  await prisma.tableSession.create({
    data: {
      id: tableSessionId,
      tenantId,
      branchId,
      tableId,
      status: TableSessionStatus.OPEN,
      openedBy: 'integration-actor',
    },
  });
  await prisma.restaurantTable.update({
    where: { id: tableId },
    data: { currentSessionId: tableSessionId },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId,
      branchId,
      tableSessionId,
      status: BillStatus.OPEN,
      subtotalCents: BILL_TOTAL_CENTS,
      totalCents: BILL_TOTAL_CENTS,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      nameSnapshot: 'Rodada unica',
      quantity: 1,
      unitPriceCents: BILL_TOTAL_CENTS,
      totalCents: BILL_TOTAL_CENTS,
    },
  });
  return { tableId, tableSessionId, billId };
}

function actor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId,
    branchId,
    email: 'caixa@mawall.invalid',
    authVersion: 1,
  };
}

function databaseConfigService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 6;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
