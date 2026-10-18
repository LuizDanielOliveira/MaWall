import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import {
  BillStatus,
  PaymentChargeRail,
  PaymentMethod,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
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
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import type { TerminalOrderChargeView } from './card-terminal-orders.service';
import { MercadoPagoPixClient } from './mercadopago.client';
import { MercadoPagoPointOrdersClient } from './mercadopago-point-orders.client';
import { PagSeguroClient } from './pagseguro.client';
import { PaymentChargesService } from './payment-charges.service';
import { PaymentsController } from './payments.controller';
import type {
  PixOnlineProvider,
  PixOnlineProviderRegistry,
} from './pix-online-provider.port';
import type { PointOrdersRegistry } from './point-orders.port';
import {
  FakeMercadoPagoOrdersTransport,
  rotaDeOrders,
  type EntradaDeOrders,
  type RoteiroDeOrders,
  type RotaDeOrders,
} from './testing/fake-mercadopago-orders.transport';

jest.setTimeout(90_000);

/**
 * TOL — A COBRANCA NA MAQUININHA COM TELA (API de Orders) contra Postgres real,
 * do toque ate a linha no razao.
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
const PRO_DEVICE_ID = 'PAX_A910__SBX0000002';
const CONTA = '1234567890';
const PAYMENT_ID = '9876543210';
const FAKE_TOKEN = 'TEST-token-fake-local-nunca-rede';
const MARCADOR = '__CHARGE__';

describe('Maquininha com tela (Orders) — ciclo de vida contra Postgres (TOL)', () => {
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
      release?: Record<string, string | undefined>;
      contaDoPix?: string;
      contas?: BillsService;
    } = {},
  ) {
    const fake = new FakeMercadoPagoOrdersTransport(roteiro);
    const fio = new EcoDaCobranca(fake);
    const ordens = new MercadoPagoPointOrdersClient(
      { accessToken: FAKE_TOKEN, accountRef: CONTA, environment: 'sandbox' },
      fio,
    );
    const pix = new MercadoPagoPixClient(
      {
        accessToken: FAKE_TOKEN,
        accountRef: opcoes.contaDoPix ?? CONTA,
        environment: 'sandbox',
        notificationUrl: 'https://mawall.invalid/payments/webhooks/mercadopago',
      },
      fio,
    );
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
      undefined,
      registry,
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
    return { fake, fio, charges, controller };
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
  // 3.1 Caminho feliz e variacoes.
  // -------------------------------------------------------------------------

  ti(
    '[S01] debito na Smart: reserva, envio, aproxime, aprovado, SETTLED em CARD_TERMINAL_DEBIT',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [
          order(ord, 'at_terminal'),
          order(ord, 'processed', { methodType: 'debit_card' }),
        ],
        consultarPagamento: [pagamento({ tipo: 'debit_card' })],
      });

      const enviada = await cobrar(controller, fixture);
      expect(enviada.phase).toBe('QUEUED');
      expect(enviada.settled).toBe(false);
      expect(enviada.device).toMatchObject({
        publicId: fixture.terminal.publicId,
        label: 'Salao 1',
        family: 'SMART',
        serialTail: '0001',
        virtual: true,
      });

      const post = fio.callsTo('criarOrder')[0];
      const corpo = JSON.parse(post.body ?? '{}') as Record<string, unknown>;
      expect(cabecalho(post, 'X-Idempotency-Key')).toBe(enviada.chargeId);
      expect(corpo.external_reference).toBe(enviada.chargeId);
      expect(corpo.expiration_time).toBe('PT5M');
      expect(corpo.description).toBe('MaWall Principal Mesa 12');
      expect(corpo.transactions).toEqual({ payments: [{ amount: '45.00' }] });
      expect(corpo.config).toEqual({
        point: { terminal_id: DEVICE_ID, print_on_terminal: 'no_ticket' },
        payment_method: { default_type: 'debit_card' },
      });

      const naTela = await refresh(controller, fixture.user, enviada.chargeId);
      expect(naTela.phase).toBe('ON_DEVICE');
      expect(naTela.cancelHint).toBe('API');

      const aprovada = await refresh(
        controller,
        fixture.user,
        enviada.chargeId,
      );
      expect(aprovada.phase).toBe('SETTLED');
      expect(aprovada.settled).toBe(true);
      expect(aprovada.card).toEqual({
        brand: 'debvisa',
        last4: '1234',
        authorizationCode: '654321',
      });

      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('SETTLED');
      expect(linha.rail).toBe(PaymentChargeRail.TERMINAL);
      expect(linha.terminalProtocol).toBe('orders');
      expect(linha.terminalSurface).toBe('TABLE');
      expect(linha.terminalIntentId).toBe(ord);
      expect(linha.providerChargeId).toBe(PAYMENT_ID);
      expect(linha.cardPaymentType).toBe('debit_card');
      expect(linha.cardAcquirerReference).toBe('ACQ998877');
      const razao = await lancamentos(fixture.billId);
      expect(razao).toHaveLength(1);
      expect(razao[0].method).toBe(PaymentMethod.CARD_TERMINAL_DEBIT);
      expect(razao[0].amountCents).toBe(BILL_TOTAL_CENTS);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
    },
  );

  ti(
    '[S02] credito 3x na Pro: a parcela vai no corpo e o razao recebe CARD_TERMINAL_CREDIT',
    async () => {
      const pro = await semear({ family: 'PRO', deviceId: PRO_DEVICE_ID });
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created', { deviceId: PRO_DEVICE_ID })],
        consultarOrder: [
          order(ord, 'processed', {
            deviceId: PRO_DEVICE_ID,
            methodType: 'credit_card',
            methodId: 'master',
            installments: 3,
          }),
        ],
        consultarPagamento: [
          pagamento({ tipo: 'credit_card', metodo: 'master', parcelas: 3 }),
        ],
      });
      const enviada = await cobrar(controller, pro, {
        kind: 'credit',
        installments: 3,
      });
      const corpo = JSON.parse(fio.callsTo('criarOrder')[0].body ?? '{}') as {
        config: Record<string, unknown>;
      };
      expect(corpo.config.payment_method).toEqual({
        default_type: 'credit_card',
        default_installments: 3,
        installments_cost: 'seller',
      });
      const paga = await refresh(controller, pro.user, enviada.chargeId);
      expect(paga.phase).toBe('SETTLED');
      expect(paga.installments).toBe(3);
      const razao = await lancamentos(pro.billId);
      expect(razao.map((r) => r.method)).toEqual([
        PaymentMethod.CARD_TERMINAL_CREDIT,
      ]);
    },
  );

  ti(
    '[S02] credito na Smart: sem parcela no corpo, o cliente escolhe as parcelas no aparelho',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
      });
      await cobrar(controller, fixture, { kind: 'credit', installments: 3 });
      const corpo = JSON.parse(fio.callsTo('criarOrder')[0].body ?? '{}') as {
        config: Record<string, unknown>;
      };
      expect(corpo.config.payment_method).toEqual({
        default_type: 'credit_card',
      });
      const [linha] = await linhas(fixture.billId);
      expect(linha.terminalKind).toBe('credit');
      expect(linha.installments).toBe(3);
    },
  );

  ti(
    '[S03] aprovado e a conta quitou: a conta fica PAID pelo valor inteiro, uma vez',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'processed')],
        consultarPagamento: [pagamento({ tipo: 'debit_card' })],
      });
      const enviada = await cobrar(controller, fixture);
      const paga = await refresh(controller, fixture.user, enviada.chargeId);
      expect(paga.phase).toBe('SETTLED');
      const conta = await prismaControl.bill.findFirstOrThrow({
        where: { tenantId, id: fixture.billId },
      });
      expect(conta.status).toBe(BillStatus.PAID);
      expect(conta.paidCents).toBe(BILL_TOTAL_CENTS);
    },
  );

  ti(
    '[S04] conta dividida, parte A paga: a parte B continua devendo e nada e enviado sozinho',
    async () => {
      const fixture = await semear();
      await bills.split(fixture.user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });
      const partes = await prismaControl.billSplit.findMany({
        where: { tenantId, billId: fixture.billId },
        orderBy: { createdAt: 'asc' },
      });
      expect(partes).toHaveLength(2);
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created', { amountCents: 2_250 })],
        consultarOrder: [order(ord, 'processed', { amountCents: 2_250 })],
        consultarPagamento: [pagamento({ tipo: 'debit_card', cents: 2_250 })],
      });
      const enviada = await cobrar(controller, fixture, {
        amountCents: 2_250,
        billSplitId: partes[0].id,
      });
      expect(enviada.billSplitId).toBe(partes[0].id);
      const paga = await refresh(controller, fixture.user, enviada.chargeId);
      expect(paga.phase).toBe('SETTLED');

      const conta = await prismaControl.bill.findFirstOrThrow({
        where: { tenantId, id: fixture.billId },
      });
      expect(conta.status).toBe(BillStatus.PARTIALLY_PAID);
      expect(conta.paidCents).toBe(2_250);
      // Nenhum envio automatico da parte B: uma order, uma linha.
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(await linhas(fixture.billId)).toHaveLength(1);
    },
  );

  ti(
    '[S05] duplo toque com a mesma chave: um recibo, uma cobranca, UM POST de order',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'created')],
      });
      const chave = `orders-double-${randomUUID()}`;
      const primeira = await cobrar(controller, fixture, {}, chave);
      const segunda = await cobrar(controller, fixture, {}, chave);
      expect(segunda.chargeId).toBe(primeira.chargeId);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(await linhas(fixture.billId)).toHaveLength(1);
      const journal = await prismaControl.idempotencyKey.findFirst({
        where: {
          tenantId,
          scope: `branch:${fixture.branchId}:payment.terminal-charge.create`,
          key: chave,
        },
      });
      expect(journal?.status).toBe('COMPLETED');
    },
  );

  ti(
    '[S06] duas telas, mesmo valor e tipo: a segunda ADOTA a mesma cobranca (origem outra)',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'created')],
      });
      const primeira = await cobrar(controller, fixture);
      expect(primeira.createdByMe).toBe(true);
      const outraTela: JwtPayload = { ...fixture.user, sub: 'outra-tela' };
      const segunda = await cobrar(
        controller,
        fixture,
        {},
        `orders-${randomUUID()}`,
        outraTela,
      );
      expect(segunda.chargeId).toBe(primeira.chargeId);
      expect(segunda.createdByMe).toBe(false);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
    },
  );

  ti(
    '[S07] duas telas, valor diferente: 409 TERMINAL_CHARGE_ACTIVE com a viva no corpo, e nada sai',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
      });
      const viva = await cobrar(controller, fixture);
      const erro = await falhaDe(
        cobrar(controller, fixture, { amountCents: 3_000 }),
      );
      expect(erro.getStatus()).toBe(409);
      expect(erro.getResponse()).toMatchObject({
        code: 'TERMINAL_CHARGE_ACTIVE',
        liveCharge: { chargeId: viva.chargeId, phase: 'QUEUED' },
      });
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(await linhas(fixture.billId)).toHaveLength(1);
    },
  );

  // -------------------------------------------------------------------------
  // 3.2 Aparelho e bloqueios antes do envio.
  // -------------------------------------------------------------------------

  ti(
    '[S10] Smart ocupada por outra conta: 409 TERMINAL_BUSY com a mesa e o tempo, antes da rede',
    async () => {
      const fixture = await semear();
      const outra = await seedTableInBranch(
        prismaControl,
        tenantId,
        fixture.branchId,
        '7',
      );
      await bills.requestPayment(fixture.user, outra.billId, {});
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
      });
      const viva = await cobrar(controller, fixture);

      const erro = await falhaDe(
        cobrar(controller, { user: fixture.user, billId: outra.billId }),
      );
      expect(erro.getStatus()).toBe(409);
      expect(erro.getResponse()).toMatchObject({
        code: 'TERMINAL_BUSY',
        busy: {
          kind: 'CHARGE',
          chargeId: viva.chargeId,
          billLabel: 'Mesa 12',
          amountCents: BILL_TOTAL_CENTS,
        },
      });
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(await linhas(outra.billId)).toHaveLength(0);
    },
  );

  ti(
    '[S11] Smart com order de fora do MaWall: 201 com NOT_SENT:BUSY_EXTERNAL e o aparelho livre',
    async () => {
      const fixture = await semear();
      const { controller } = montar({
        criarOrder: [recusa(409, 'already_queued_order_for_terminal')],
      });
      const view = await cobrar(controller, fixture);
      expect(view.phase).toBe('NOT_SENT');
      expect(view.notSentReason).toBe('BUSY_EXTERNAL');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('CANCELLED');
      expect(linha.settleError).toBe('TERMINAL_NOT_SENT:BUSY_EXTERNAL');
      // O indice "uma viva por aparelho" ja nao segura a Smart.
      const ord = novaOrderId();
      const segunda = montar({ criarOrder: [order(ord, 'created')] });
      const nova = await cobrar(segunda.controller, fixture);
      expect(nova.phase).toBe('QUEUED');
    },
  );

  ti(
    '[S12] Smart com reinicio pendente: 503 TERMINAL_NOT_READY (NEEDS_RESTART), sem linha e sem rede',
    async () => {
      const fixture = await semear({ modeRequestedAt: new Date() });
      const { fio, controller } = montar({});
      const erro = await falhaDe(cobrar(controller, fixture));
      expect(erro.getStatus()).toBe(503);
      expect(erro.getResponse()).toMatchObject({
        code: 'TERMINAL_NOT_READY',
        reason: 'NEEDS_RESTART',
      });
      expect(fio.fake.calls).toHaveLength(0);
      expect(await linhas(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    '[S13] conta do Mercado Pago desconectada: o envio vira NOT_SENT:REVOKED; consulta e cancelamento respondem 503 TERMINAL_ACCOUNT_REVOKED',
    async () => {
      const fixture = await semear();
      const recusada = montar({ criarOrder: [recusa(401, 'unauthorized')] });
      const view = await cobrar(recusada.controller, fixture);
      expect(view.phase).toBe('NOT_SENT');
      expect(view.notSentReason).toBe('REVOKED');

      const ord = novaOrderId();
      const viva = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [recusa(401, 'unauthorized')],
        cancelarOrder: [recusa(401, 'unauthorized')],
      });
      const enviada = await cobrar(viva.controller, fixture);
      const naConsulta = await falhaDe(
        refresh(viva.controller, fixture.user, enviada.chargeId),
      );
      expect(naConsulta.getStatus()).toBe(503);
      expect(naConsulta.getResponse()).toMatchObject({
        code: 'TERMINAL_ACCOUNT_REVOKED',
        reason: 'ACCOUNT_REVOKED',
      });
      const noCancelamento = await falhaDe(
        viva.controller.cancelTerminal(fixture.user, enviada.chargeId),
      );
      expect(noCancelamento.getStatus()).toBe(503);
      expect(noCancelamento.getResponse()).toMatchObject({
        code: 'TERMINAL_ACCOUNT_REVOKED',
      });
    },
  );

  ti(
    '[S14] Smart de outra conta (403): NOT_SENT:OTHER_OWNER e o aparelho sai de servico',
    async () => {
      const fixture = await semear();
      const { controller } = montar({
        criarOrder: [recusa(403, 'forbidden_checking_terminal_owner')],
      });
      const view = await cobrar(controller, fixture);
      expect(view.notSentReason).toBe('OTHER_OWNER');
      const aparelho = await prismaControl.paymentTerminal.findFirstOrThrow({
        where: { tenantId, id: fixture.terminal.id },
      });
      expect(aparelho.inService).toBe(false);
    },
  );

  ti(
    '[S14] a cobranca seguinte, sem escolher aparelho: 503 TERMINAL_NOT_READY com o motivo, dentro da parede Orders e nunca na do legado (nem com a chave velha ligada e um aparelho LEGACY na filial)',
    async () => {
      const fixture = await semear();
      // O pior caso da precondicao antiga: a chave do legado ligada e um
      // aparelho LEGACY pareado. Contando so as Smart em servico, a cobranca
      // seguinte ia em silencio para o trilho velho.
      await prismaControl.paymentTerminal.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          provider: 'mercadopago',
          deviceId: 'GERTEC_MP35P__8701372447323147',
          label: 'Balcao (antiga)',
          acceptsRemoteOrders: true,
          active: false,
          apiVersion: 'LEGACY',
        },
      });
      const { fio, controller } = montar(
        { criarOrder: [recusa(403, 'forbidden_checking_terminal_owner')] },
        { release: { TERMINAL_PAYMENTS: 'true' } },
      );
      const recusada = await cobrar(controller, fixture);
      expect(recusada.notSentReason).toBe('OTHER_OWNER');

      const outra = await seedTableInBranch(
        prismaControl,
        tenantId,
        fixture.branchId,
        '7',
      );
      await bills.requestPayment(fixture.user, outra.billId, {});
      const erro = await falhaDe(
        cobrar(controller, { user: fixture.user, billId: outra.billId }),
      );
      expect(erro.getStatus()).toBe(503);
      const corpo = erro.getResponse() as {
        code: string;
        reason: string;
        message: string;
      };
      expect(corpo.code).toBe('TERMINAL_NOT_READY');
      expect(corpo.reason).toBe('NOT_PDV');
      expect(corpo.message).toBe('Salao 1 esta fora de servico.');
      // Nada saiu: nem order nova, nem intencao do legado, nem linha.
      expect(fio.fake.calls).toHaveLength(1);
      expect(await linhas(outra.billId)).toHaveLength(0);

      // Com a chave velha desligada, a mesma recusa (e nao o 409 sem
      // `code` da parede do legado).
      const semLegado = montar({});
      const deNovo = await falhaDe(
        cobrar(semLegado.controller, {
          user: fixture.user,
          billId: outra.billId,
        }),
      );
      expect(deNovo.getStatus()).toBe(503);
      expect((deNovo.getResponse() as { code: string }).code).toBe(
        'TERMINAL_NOT_READY',
      );
      expect(semLegado.fio.fake.calls).toHaveLength(0);
    },
  );

  ti(
    '[S15] parcelado abaixo do minimo: NOT_SENT:MIN_AMOUNT, sem 500',
    async () => {
      const fixture = await semear({ family: 'PRO', deviceId: PRO_DEVICE_ID });
      const { controller } = montar({
        criarOrder: [recusa(400, 'minimum_amount_not_met')],
      });
      const view = await cobrar(controller, fixture, {
        kind: 'credit',
        installments: 6,
      });
      expect(view.phase).toBe('NOT_SENT');
      expect(view.notSentReason).toBe('MIN_AMOUNT');
    },
  );

  ti(
    '[S19] Pix aguardando no mesmo saldo: 409 OTHER_CHARGE_LIVE e a maquininha nao acende',
    async () => {
      const fixture = await semear();
      await pixVivo(fixture, null);
      const { fio, controller } = montar({});
      const erro = await falhaDe(cobrar(controller, fixture));
      expect(erro.getStatus()).toBe(409);
      expect(erro.getResponse()).toMatchObject({ code: 'OTHER_CHARGE_LIVE' });
      expect(fio.fake.calls).toHaveLength(0);
    },
  );

  // -------------------------------------------------------------------------
  // 3.3 Retomada e convergencia.
  // -------------------------------------------------------------------------

  ti(
    '[S29] processed visto por duas portas ao mesmo tempo (tela e varredura): UM lancamento no razao',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { charges, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'processed')],
        consultarPagamento: [pagamento({ tipo: 'debit_card' })],
      });
      const enviada = await cobrar(controller, fixture);
      await Promise.all([
        controller.refreshTerminal(fixture.user, enviada.chargeId),
        charges.reconcileStuckCharges({
          scope: { tenantId, branchId: fixture.branchId },
          graceMs: 0,
        }),
        controller.refreshTerminal(fixture.user, enviada.chargeId),
      ]);
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('SETTLED');
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
    },
  );

  ti(
    '[S37] aprovado com o app fechado: a varredura liquida, e reabrir mostra SETTLED sem ir ao provedor',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, charges, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'processed')],
        consultarPagamento: [pagamento({ tipo: 'debit_card' })],
      });
      const enviada = await cobrar(controller, fixture);
      const resumo = await charges.reconcileStuckCharges({
        scope: { tenantId, branchId: fixture.branchId },
        graceMs: 0,
      });
      expect(resumo.failed).toBe(0);
      const chamadasAntes = fio.fake.calls.length;
      const reaberta = await refresh(
        controller,
        fixture.user,
        enviada.chargeId,
      );
      expect(reaberta.phase).toBe('SETTLED');
      expect(fio.fake.calls.length).toBe(chamadasAntes);
    },
  );

  // -------------------------------------------------------------------------
  // 3.4 Recusa, cancelamento, vencimento.
  // -------------------------------------------------------------------------

  /**
   * A recusa pelo banco, um balde por cenario (S39-S42): a linha fecha FAILED
   * com o motivo cru, a tela recebe o balde da frase, nada vai ao razao, e a
   * conta volta a poder ser cobrada na mesma Smart.
   */
  async function recusadoPeloBanco(motivo: string, balde: string) {
    const fixture = await semear();
    const ord = novaOrderId();
    const { controller } = montar({
      criarOrder: [order(ord, 'created')],
      consultarOrder: [order(ord, 'failed', { paymentDetail: motivo })],
    });
    const enviada = await cobrar(controller, fixture);
    const recusada = await refresh(controller, fixture.user, enviada.chargeId);
    expect(recusada.phase).toBe('DECLINED');
    expect(recusada.declineReason).toBe(balde);
    const [linha] = await linhas(fixture.billId);
    expect(linha.status).toBe('FAILED');
    expect(linha.settleError).toBe(`TERMINAL_DECLINED:${motivo}`);
    expect(await lancamentos(fixture.billId)).toHaveLength(0);

    const ord2 = novaOrderId();
    const nova = montar({ criarOrder: [order(ord2, 'created')] });
    expect((await cobrar(nova.controller, fixture)).phase).toBe('QUEUED');
  }

  ti(
    '[S39] recusado pelo banco (rejected_by_issuer): DECLINED com o balde ISSUER e a conta volta a ser cobravel',
    () => recusadoPeloBanco('rejected_by_issuer', 'ISSUER'),
  );

  ti(
    '[S40] saldo ou limite (insufficient_amount): DECLINED com o balde FUNDS',
    () => recusadoPeloBanco('insufficient_amount', 'FUNDS'),
  );

  ti(
    '[S41] cartao que nao passou (high_risk): DECLINED com o balde CARD, sem jargao de antifraude',
    () => recusadoPeloBanco('high_risk', 'CARD'),
  );

  ti(
    '[S42] senha ou leitura (bad_filled_card_data): DECLINED com o balde READ',
    () => recusadoPeloBanco('bad_filled_card_data', 'READ'),
  );

  ti(
    '[S43] cancelar em created: chave mw-cancel-<id>-1, sem o cabecalho de at_terminal, CANCELLED:API',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
        cancelarOrder: [{ status: 200, body: order(ord, 'canceled').body }],
      });
      const enviada = await cobrar(controller, fixture);
      const cancelada = (await controller.cancelTerminal(
        fixture.user,
        enviada.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(cancelada.verdict).toBe('CANCELED');
      expect(cancelada.phase).toBe('CANCELLED');
      const pedido = fio.callsTo('cancelarOrder')[0];
      expect(cabecalho(pedido, 'X-Idempotency-Key')).toBe(
        `mw-cancel-${enviada.chargeId}-1`,
      );
      expect(cabecalho(pedido, 'x-allow-cancelable-status')).toBeUndefined();
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('CANCELLED');
      expect(linha.settleError).toBe('TERMINAL_CANCELED:API');
      expect(linha.terminalCancelRequestedAt).not.toBeNull();
    },
  );

  ti(
    '[S44] cancelar em at_terminal na Smart: 202 e CANCEL_REQUESTED; o desfecho canceled vem pela consulta',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [
          order(ord, 'at_terminal'),
          order(ord, 'canceled', { paymentDetail: 'canceled_by_api' }),
        ],
        cancelarOrder: [{ status: 202, body: {} }],
      });
      const enviada = await cobrar(controller, fixture);
      await refresh(controller, fixture.user, enviada.chargeId);
      const pedida = (await controller.cancelTerminal(
        fixture.user,
        enviada.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(pedida.verdict).toBe('CANCEL_REQUESTED');
      expect(pedida.phase).toBe('CANCEL_REQUESTED');
      expect(
        cabecalho(fio.callsTo('cancelarOrder')[0], 'x-allow-cancelable-status'),
      ).toBe('at_terminal');
      const fim = await refresh(controller, fixture.user, enviada.chargeId);
      expect(fim.phase).toBe('CANCELLED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.settleError).toBe('TERMINAL_CANCELED:API');
    },
  );

  ti(
    '[S45] cancelar em at_terminal na Pro (409 cannot_cancel): continua ON_DEVICE com a instrucao',
    async () => {
      const fixture = await semear({ family: 'PRO', deviceId: PRO_DEVICE_ID });
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created', { deviceId: PRO_DEVICE_ID })],
        consultarOrder: [
          order(ord, 'at_terminal', { deviceId: PRO_DEVICE_ID }),
        ],
        cancelarOrder: [recusa(409, 'cannot_cancel_order')],
      });
      const enviada = await cobrar(controller, fixture);
      const naTela = await refresh(controller, fixture.user, enviada.chargeId);
      expect(naTela.cancelHint).toBe('ON_DEVICE');
      const resposta = (await controller.cancelTerminal(
        fixture.user,
        enviada.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(resposta.verdict).toBe('CANCEL_ON_DEVICE');
      expect(resposta.phase).toBe('ON_DEVICE');
      expect(resposta.cancelHint).toBe('ON_DEVICE');
      // A Pro nunca recebe o cabecalho de at_terminal.
      expect(
        cabecalho(fio.callsTo('cancelarOrder')[0], 'x-allow-cancelable-status'),
      ).toBeUndefined();
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PENDING');
    },
  );

  ti(
    '[S46] corrida: cancelamento pedido e o cliente pagou antes; processed vence e liquida',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'at_terminal'), order(ord, 'processed')],
        cancelarOrder: [{ status: 202, body: {} }],
        consultarPagamento: [pagamento({ tipo: 'debit_card' })],
      });
      const enviada = await cobrar(controller, fixture);
      await refresh(controller, fixture.user, enviada.chargeId);
      await controller.cancelTerminal(fixture.user, enviada.chargeId);
      const paga = await refresh(controller, fixture.user, enviada.chargeId);
      expect(paga.phase).toBe('SETTLED');
      expect(await lancamentos(fixture.billId)).toHaveLength(1);
    },
  );

  ti('[S47] cancelado na propria maquininha: CANCELLED:TERMINAL', async () => {
    const fixture = await semear();
    const ord = novaOrderId();
    const { controller } = montar({
      criarOrder: [order(ord, 'created')],
      consultarOrder: [
        order(ord, 'canceled', { paymentDetail: 'canceled_on_terminal' }),
      ],
    });
    const enviada = await cobrar(controller, fixture);
    const view = await refresh(controller, fixture.user, enviada.chargeId);
    expect(view.phase).toBe('CANCELLED');
    const [linha] = await linhas(fixture.billId);
    expect(linha.settleError).toBe('TERMINAL_CANCELED:TERMINAL');
  });

  ti(
    '[S50] a order venceu na maquininha: EXPIRED:PROVIDER, nunca vencida localmente',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { charges, controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'at_terminal'), order(ord, 'expired')],
      });
      const enviada = await cobrar(controller, fixture);
      // O prazo LOCAL ja passou e a order ainda esta na tela: a varredura
      // consulta e NAO vence a linha (so o provedor vence uma linha com order).
      await prismaControl.paymentCharge.updateMany({
        where: { tenantId, id: enviada.chargeId },
        data: {
          expiresAt: new Date(Date.now() - 60_000),
          updatedAt: new Date(Date.now() - 120_000),
        },
      });
      const resumo = await charges.reconcileStuckCharges({
        scope: { tenantId, branchId: fixture.branchId },
        graceMs: 0,
      });
      expect(resumo.expired).toBe(0);
      const [naTela] = await linhas(fixture.billId);
      expect(naTela.status).toBe('PENDING');
      expect(naTela.terminalOrderStatus).toBe('at_terminal');

      const view = await refresh(controller, fixture.user, enviada.chargeId);
      expect(view.phase).toBe('EXPIRED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.settleError).toBe('TERMINAL_EXPIRED:PROVIDER');
    },
  );

  // -------------------------------------------------------------------------
  // 3.6 Dinheiro que chegou com problema.
  // -------------------------------------------------------------------------

  ti(
    '[S59] valor pago diferente do cobrado: AMOUNT_HELD, nada no razao, atencao AMOUNT_UNVERIFIED',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [order(ord, 'processed', { paidCents: 4_000 })],
      });
      const enviada = await cobrar(controller, fixture);
      const view = await refresh(controller, fixture.user, enviada.chargeId);
      expect(view.phase).toBe('AMOUNT_HELD');
      expect(view.attention).toBe('AMOUNT_UNVERIFIED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PENDING');
      expect(linha.settleError).toBe('PAGSEGURO_AMOUNT_MISMATCH:4000!=4500');
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    '[S60] vale-refeicao pago na maquininha: PAID com TERMINAL_METHOD_UNMAPPED, nunca vira credito',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { controller } = montar({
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
      });
      const enviada = await cobrar(controller, fixture);
      const view = await refresh(controller, fixture.user, enviada.chargeId);
      expect(view.phase).toBe('POST_BLOCKED');
      expect(view.attention).toBe('METHOD_UNMAPPED');
      const [linha] = await linhas(fixture.billId);
      expect(linha.status).toBe('PAID');
      expect(linha.settleError).toBe('TERMINAL_METHOD_UNMAPPED:voucher_card');
      expect(linha.cardPaymentType).toBe('voucher_card');
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    '[S61] caixa fechado: o cartao entra na carteira da filial e a view diz postedTo wallet',
    async () => {
      const comCaixaExigido = {
        ...settingsState,
        requireOpenCashRegisterForPayments: true,
      };
      const contas = billsService(prisma, comCaixaExigido, 'carteira-real');
      const fixture = await semear();
      const ord = novaOrderId();
      const { controller } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'processed')],
          consultarPagamento: [pagamento({ tipo: 'debit_card' })],
        },
        { contas },
      );
      const enviada = await cobrar(controller, fixture);
      const view = await refresh(controller, fixture.user, enviada.chargeId);
      expect(view.phase).toBe('SETTLED');
      expect(view.postedTo).toBe('wallet');
      const [pagamentoNoRazao] = await lancamentos(fixture.billId);
      expect(pagamentoNoRazao.cashRegisterId).toBeNull();
      expect(
        await prismaControl.cashWalletEntry.count({
          where: { tenantId, paymentId: pagamentoNoRazao.id },
        }),
      ).toBe(1);
    },
  );

  // -------------------------------------------------------------------------
  // 3.7 A conta muda com cobranca viva.
  // -------------------------------------------------------------------------

  ti(
    '[S70] parte A na Smart, parte B no Pix: alvos diferentes nao se travam; o mesmo alvo trava',
    async () => {
      const fixture = await semear();
      await bills.split(fixture.user, fixture.billId, {
        mode: BillSplitInputMode.EQUAL,
        count: 2,
      });
      const [parteA, parteB] = await prismaControl.billSplit.findMany({
        where: { tenantId, billId: fixture.billId },
        orderBy: { createdAt: 'asc' },
      });
      await pixVivo(fixture, parteB.id, 2_250);
      const ord = novaOrderId();
      const { fio, controller } = montar({
        criarOrder: [order(ord, 'created', { amountCents: 2_250 })],
      });
      const naSmart = await cobrar(controller, fixture, {
        amountCents: 2_250,
        billSplitId: parteA.id,
      });
      expect(naSmart.phase).toBe('QUEUED');

      const naParteB = await falhaDe(
        cobrar(controller, fixture, {
          amountCents: 2_250,
          billSplitId: parteB.id,
        }),
      );
      expect(naParteB.getResponse()).toMatchObject({
        code: 'OTHER_CHARGE_LIVE',
      });
      const outroValorNaA = await falhaDe(
        cobrar(controller, fixture, {
          amountCents: 1_000,
          billSplitId: parteA.id,
        }),
      );
      expect(outroValorNaA.getResponse()).toMatchObject({
        code: 'TERMINAL_CHARGE_ACTIVE',
      });
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
    },
  );

  // -------------------------------------------------------------------------
  // A parede por protocolo (secao 6.13).
  // -------------------------------------------------------------------------

  for (const ambiente of ['production', undefined]) {
    for (const legado of ['true', 'false']) {
      ti(
        `Orders adiada: NODE_ENV=${ambiente ?? 'ausente'}, TERMINAL_ORDERS=true e TERMINAL_PAYMENTS=${legado} recusam nova cobranca sem linha, journal ou rede`,
        async () => {
          const fixture = await semear();
          const { fio, controller } = montar(
            {},
            {
              release: {
                NODE_ENV: ambiente,
                TERMINAL_ORDERS: 'true',
                TERMINAL_PAYMENTS: legado,
              },
            },
          );

          // A ausencia e devolvida pelo ConfigService como undefined mesmo
          // que o processo do Jest tenha NODE_ENV=test.
          for (const escolha of [
            {},
            { terminalPublicId: fixture.terminal.publicId },
          ]) {
            const chave = `orders-deferred-${randomUUID()}`;
            const erro = await falhaDe(
              cobrar(controller, fixture, escolha, chave),
            );
            expect(erro.getStatus()).toBe(409);
            expect(erro.getResponse()).toMatchObject({
              code: 'TERMINAL_ORDERS_DISABLED',
            });
            expect(
              await prismaControl.idempotencyKey.count({
                where: { tenantId, key: chave },
              }),
            ).toBe(0);
          }

          expect(fio.fake.calls).toHaveLength(0);
          expect(await linhas(fixture.billId)).toHaveLength(0);
          expect(await lancamentos(fixture.billId)).toHaveLength(0);
        },
      );
    }
  }

  ti(
    'Orders adiada: cobranca criada em test continua consultavel e cancelavel ao mudar NODE_ENV para production',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const release = { NODE_ENV: 'test', TERMINAL_ORDERS: 'true' };
      const { fio, controller } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'at_terminal')],
          cancelarOrder: [{ status: 200, body: order(ord, 'canceled').body }],
        },
        { release },
      );
      const enviada = await cobrar(controller, fixture);
      release.NODE_ENV = 'production';

      expect(
        await controller.get(fixture.user, enviada.chargeId),
      ).toMatchObject({ id: enviada.chargeId, status: 'PENDING' });
      const naTela = await refresh(controller, fixture.user, enviada.chargeId);
      expect(naTela.phase).toBe('ON_DEVICE');
      const cancelada = (await controller.cancelTerminal(
        fixture.user,
        enviada.chargeId,
      )) as TerminalOrderChargeView & { verdict: string };
      expect(cancelada.verdict).toBe('CANCELED');
      expect(cancelada.phase).toBe('CANCELLED');
      expect(await linhas(fixture.billId)).toEqual([
        expect.objectContaining({
          id: enviada.chargeId,
          status: 'CANCELLED',
          settleError: 'TERMINAL_CANCELED:API',
        }),
      ]);
      expect(await lancamentos(fixture.billId)).toHaveLength(0);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(fio.callsTo('consultarOrder')).toHaveLength(1);
      expect(fio.callsTo('cancelarOrder')).toHaveLength(1);
    },
  );

  ti(
    'Orders adiada: cobranca criada em test liquida uma unica vez ao mudar NODE_ENV para production',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const release = { NODE_ENV: 'test', TERMINAL_ORDERS: 'true' };
      const { fio, controller } = montar(
        {
          criarOrder: [order(ord, 'created')],
          consultarOrder: [order(ord, 'processed')],
          consultarPagamento: [pagamento({ tipo: 'debit_card' })],
        },
        { release },
      );
      const enviada = await cobrar(controller, fixture);
      release.NODE_ENV = 'production';

      const aprovada = await refresh(
        controller,
        fixture.user,
        enviada.chargeId,
      );
      expect(aprovada.phase).toBe('SETTLED');
      expect(aprovada.settled).toBe(true);
      const repetida = await refresh(
        controller,
        fixture.user,
        enviada.chargeId,
      );
      expect(repetida.phase).toBe('SETTLED');
      expect(await linhas(fixture.billId)).toEqual([
        expect.objectContaining({
          id: enviada.chargeId,
          status: 'SETTLED',
          providerChargeId: PAYMENT_ID,
        }),
      ]);
      const razao = await lancamentos(fixture.billId);
      expect(razao).toHaveLength(1);
      expect(razao[0].method).toBe(PaymentMethod.CARD_TERMINAL_DEBIT);
      expect(razao[0].amountCents).toBe(BILL_TOTAL_CENTS);
      expect(fio.callsTo('criarOrder')).toHaveLength(1);
      expect(fio.callsTo('consultarOrder')).toHaveLength(1);
      expect(fio.callsTo('consultarPagamento')).toHaveLength(1);
    },
  );

  ti(
    'parede por protocolo: Smart Orders exige TERMINAL_ORDERS, e TERMINAL_PAYMENTS ligada nao a destranca',
    async () => {
      const fixture = await semear();
      const { fio, controller } = montar(
        {},
        { release: { TERMINAL_ORDERS: 'false', TERMINAL_PAYMENTS: 'true' } },
      );
      const chave = `orders-wall-${randomUUID()}`;
      const erro = await falhaDe(cobrar(controller, fixture, {}, chave));
      expect(erro.getStatus()).toBe(409);
      expect(erro.getResponse()).toMatchObject({
        code: 'TERMINAL_ORDERS_DISABLED',
      });
      expect(fio.fake.calls).toHaveLength(0);
      expect(await linhas(fixture.billId)).toHaveLength(0);
      expect(
        await prismaControl.idempotencyKey.count({
          where: { tenantId, key: chave },
        }),
      ).toBe(0);
    },
  );

  /** O aparelho da filial passa a falar outro protocolo (repareamento). */
  function trocarProtocolo(apiVersion: 'LEGACY' | 'SMARTAPP') {
    return prismaControl.paymentTerminal.updateMany({
      where: { tenantId },
      data: { apiVersion },
    });
  }

  ti(
    'parede por protocolo: aparelho LEGACY com TERMINAL_ORDERS ligada e TERMINAL_PAYMENTS desligada responde 409 com a mensagem de sempre, sem linha e sem rede',
    async () => {
      const fixture = await semear();
      await trocarProtocolo('LEGACY');
      const { fio, controller } = montar(
        {},
        { release: { TERMINAL_ORDERS: 'true', TERMINAL_PAYMENTS: 'false' } },
      );
      for (const escolha of [
        {},
        { terminalPublicId: fixture.terminal.publicId },
      ]) {
        const erro = await falhaDe(cobrar(controller, fixture, escolha));
        expect(erro.getStatus()).toBe(409);
        expect(erro.message).toBe(
          'Cartao na maquininha indisponivel neste momento',
        );
      }
      expect(fio.fake.calls).toHaveLength(0);
      expect(await linhas(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    'parede por protocolo: aparelho SMARTAPP responde 409 TERMINAL_APP_ONLY, sem linha e sem POST de order',
    async () => {
      const fixture = await semear();
      await trocarProtocolo('SMARTAPP');
      const { fio, controller } = montar({});
      const erro = await falhaDe(
        cobrar(controller, fixture, {
          terminalPublicId: fixture.terminal.publicId,
        }),
      );
      expect(erro.getStatus()).toBe(409);
      expect(erro.getResponse()).toMatchObject({ code: 'TERMINAL_APP_ONLY' });
      expect(fio.fake.calls).toHaveLength(0);
      expect(await linhas(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    'parede por protocolo dentro da transacao: a precondicao leu ORDERS, a Smart virou LEGACY antes da reserva, e o legado nao roda com TERMINAL_PAYMENTS desligada',
    async () => {
      const fixture = await semear();
      const { fio, charges, controller } = montar({});
      // A leitura de fora da transacao ainda viu a Smart em servico...
      const leituraVelha = jest
        .spyOn(charges, 'protocoloDaNovaCobranca')
        .mockResolvedValue({ apiVersion: 'ORDERS', terminalPublicId: null });
      // ...e dentro dela o aparelho ja e do legado.
      await trocarProtocolo('LEGACY');
      const erro = await falhaDe(cobrar(controller, fixture));
      expect(leituraVelha).toHaveBeenCalledTimes(1);
      expect(erro.getStatus()).toBe(409);
      expect(erro.message).toBe(
        'Cartao na maquininha indisponivel neste momento',
      );
      expect(fio.fake.calls).toHaveLength(0);
      expect(await linhas(fixture.billId)).toHaveLength(0);
    },
  );

  // -------------------------------------------------------------------------
  // A revisao do retrato (a tela so anima quando ela muda).
  // -------------------------------------------------------------------------

  ti(
    'revisao: consultas sem mudanca devolvem a MESMA revisao, mesmo com o CAS de consulta gravando; uma transicao a muda',
    async () => {
      const fixture = await semear();
      const ord = novaOrderId();
      const { controller } = montar({
        criarOrder: [order(ord, 'created')],
        consultarOrder: [
          order(ord, 'created'),
          order(ord, 'created'),
          order(ord, 'at_terminal'),
        ],
      });
      const enviada = await cobrar(controller, fixture);
      expect(enviada.phase).toBe('QUEUED');

      const primeira = await refresh(
        controller,
        fixture.user,
        enviada.chargeId,
      );
      const [antes] = await linhas(fixture.billId);
      const segunda = await refresh(controller, fixture.user, enviada.chargeId);
      const [depois] = await linhas(fixture.billId);
      // As duas consultas ganharam o CAS (o `updatedAt` andou)...
      expect(depois.terminalSyncedAt).not.toBeNull();
      expect(depois.updatedAt.getTime()).toBeGreaterThanOrEqual(
        antes.updatedAt.getTime(),
      );
      // ...e nada mudou de estado: a revisao e a mesma, e a da criacao tambem.
      expect(primeira.phase).toBe('QUEUED');
      expect(segunda.revision).toBe(primeira.revision);
      expect(primeira.revision).toBe(enviada.revision);
      // A consulta que perde o CAS (sem liberar) tambem devolve a mesma.
      const semConsulta = (await controller.refreshTerminal(
        fixture.user,
        enviada.chargeId,
      )) as TerminalOrderChargeView;
      expect(semConsulta.revision).toBe(primeira.revision);

      const naTela = await refresh(controller, fixture.user, enviada.chargeId);
      expect(naTela.phase).toBe('ON_DEVICE');
      expect(naTela.revision).not.toBe(primeira.revision);
    },
  );

  // -------------------------------------------------------------------------
  // Fixtures.
  // -------------------------------------------------------------------------

  async function pixVivo(
    fixture: { branchId: string; billId: string; user: JwtPayload },
    billSplitId: string | null,
    amountCents = BILL_TOTAL_CENTS,
  ) {
    await prismaControl.paymentCharge.create({
      data: {
        tenantId,
        branchId: fixture.branchId,
        billId: fixture.billId,
        billSplitId,
        provider: 'mercadopago',
        providerChargeId: `${Date.now()}${Math.floor(Math.random() * 1000)}`,
        environment: 'sandbox',
        accountRef: CONTA,
        rail: PaymentChargeRail.PIX,
        amountCents,
        status: 'PENDING',
        createdBy: fixture.user.sub,
        expiresAt: new Date(Date.now() + 1_800_000),
      },
    });
  }

  function billsService(
    prismaService: PrismaService,
    state: Record<string, unknown>,
    carteira: 'duble' | 'carteira-real' = 'duble',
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

  constructor(readonly fake: FakeMercadoPagoOrdersTransport) {}

  async request(input: HttpRequest): Promise<HttpResponse> {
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
  } = {},
): { status: number; body: Record<string, unknown> } {
  const valor = opcoes.amountCents ?? BILL_TOTAL_CENTS;
  const pago = status === 'processed';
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
              : pago
                ? { status_detail: 'accredited' }
                : {}),
            ...(pago
              ? {
                  reference_id: PAYMENT_ID,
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
}): EntradaDeOrders {
  return {
    status: 200,
    body: {
      id: Number(PAYMENT_ID),
      status: 'approved',
      status_detail: 'accredited',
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

/** A recusa HTTP que a rota devolveu. Qualquer outra coisa reprova o caso. */
async function falhaDe(promessa: Promise<unknown>): Promise<HttpException> {
  try {
    await promessa;
  } catch (error) {
    if (error instanceof HttpException) return error;
    throw error;
  }
  throw new Error('esperava uma recusa HTTP');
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
