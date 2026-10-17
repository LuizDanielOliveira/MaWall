import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector, type ModuleRef } from '@nestjs/core';
import { defer, lastValueFrom } from 'rxjs';
import {
  BillStatus,
  PaymentChargeRail,
  PaymentChargeStatus,
  PaymentMethod,
  PaymentReversalKind,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BackgroundJobName } from '../background-jobs/background-jobs.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { lockBillForUpdate } from '../database/transaction-locks';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { HttpIdempotencyInterceptor } from '../domain-events/http-idempotency.interceptor';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  ScriptedTransport,
  type ScriptEntry,
} from '../../test/provider-harness';
import type { CardMachineInboxView } from './card-machine-inbox.service';
import { CardMachinePaymentsService } from './card-machine-payments.service';
import { MercadoPagoCardMachineClient } from './mercadopago-card-machine.client';
import type { MercadoPagoCardMachineRegistry } from './mercadopago-card-machine.registry';
import { PaymentsController } from './payments.controller';

jest.setTimeout(90_000);

const ACCOUNT_REF = '1234567890';
const FAKE_TOKEN = 'TEST-token-fake-local-nunca-rede';

/**
 * A CAIXA DE ENTRADA DA POINT MINI contra Postgres (PK-30, especificacao-v2
 * secao 4): da passada do job que le a conta do Mercado Pago ate o toque que
 * vincula, o anexo, o "Nao e de conta" e a prova GETS (o GET nao escreve).
 *
 * SERVICO, CONTROLLER, KERNEL E BANCO SAO OS REAIS. Os dubles sao o transporte
 * HTTP do Mercado Pago, o registry que devolve o cliente montado com ele, o
 * produtor de jobs (so registra o que a tela pos na fila) e o realtime (so
 * registra o aviso). O job e chamado como o processor o chama
 * (`syncInbox`/`expireInbox`).
 */
describe('caixa de entrada da Point Mini contra Postgres', () => {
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
        name: 'Caixa da Mini tenant',
        slug: `caixa-mini-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // O item aponta para o comprovante e para a cobranca (RESTRICT): sai
      // primeiro; o cursor aponta para a filial.
      await prismaControl.cardMachineInboxItem.deleteMany({
        where: { tenantId },
      });
      await prismaControl.cardMachineInboxCursor.deleteMany({
        where: { tenantId },
      });
      await prismaControl.cardMachineReceipt.deleteMany({
        where: { tenantId },
      });
      await prismaControl.paymentCharge.deleteMany({ where: { tenantId } });
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.outboxEvent.deleteMany({ where: { tenantId } });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      await prismaControl.branchSettings.deleteMany({ where: { tenantId } });
      await prismaControl.paymentProviderAccount.deleteMany({
        where: { tenantId },
      });
      await prismaControl.user.deleteMany({ where: { tenantId } });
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
   * O servico real com os dubles da borda. `buscar` e a busca paginada da
   * conta (o ultimo roteiro se repete); `consultar` e a releitura do toque.
   */
  function miniHarness(script: {
    buscar?: ScriptEntry[];
    consultar?: ScriptEntry[];
    enqueue?: () => Promise<unknown>;
    /** A conta do Mercado Pago da filial vale agora? Padrao: sim. */
    disponivel?: () => boolean;
  }) {
    const transport = new ScriptedTransport({
      ...(script.buscar ? { '/v1/payments/search': script.buscar } : {}),
      ...(script.consultar ? { '/v1/payments/': script.consultar } : {}),
    });
    const client = new MercadoPagoCardMachineClient(
      {
        accessToken: FAKE_TOKEN,
        accountRef: ACCOUNT_REF,
        environment: 'sandbox',
      },
      transport,
    );
    const registry = {
      for: () => Promise.resolve(client),
      availableFor: () => Promise.resolve(script.disponivel?.() ?? true),
    } as unknown as MercadoPagoCardMachineRegistry;
    const audit = {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    };
    const jobs = {
      enqueueCritical: jest.fn(
        script.enqueue ?? (() => Promise.resolve({ id: 'job' })),
      ),
    };
    const moduleRef = { get: () => jobs } as unknown as ModuleRef;
    const realtime = { emitToBranch: jest.fn() };
    const config = new ConfigService({ NODE_ENV: 'test' });
    const service = new CardMachinePaymentsService(
      prisma,
      registry,
      bills,
      audit as unknown as AuditLogService,
      moduleRef,
      realtime as unknown as RealtimeService,
      config,
    );
    const controller = new PaymentsController(
      {} as never,
      new IdempotencyService(prisma),
      undefined,
      { get: () => undefined } as never,
      undefined,
      undefined,
      service,
    );
    return { transport, controller, service, audit, jobs, realtime, config };
  }

  async function novaFilial() {
    const branchId = randomUUID();
    await prismaControl.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Principal',
        slug: `caixa-mini-branch-${randomUUID()}`,
      },
    });
    return { tenantId, branchId, user: actor(tenantId, branchId) };
  }

  /** Mesa ocupada ha uma hora, com a conta pedida (ou nao). */
  async function mesa(
    filial: { branchId: string; user: JwtPayload },
    code: string,
    totalCents: number,
    pedir = true,
  ) {
    const fixture = await seedTable(prismaControl, {
      tenantId,
      branchId: filial.branchId,
      code,
      totalCents,
    });
    if (pedir) {
      const requested = await bills.requestPayment(
        filial.user,
        fixture.billId,
        {},
      );
      expect(requested.status).toBe(BillStatus.PAYMENT_REQUESTED);
    }
    return fixture;
  }

  async function itemDe(branchId: string, providerPaymentId: string) {
    return prismaControl.cardMachineInboxItem.findFirstOrThrow({
      where: { tenantId, branchId, providerPaymentId },
    });
  }

  function resumo(view: CardMachineInboxView) {
    return view.items.map((item) => [
      item.providerPaymentId,
      item.match.matchKind,
      item.match.targets.map((target) =>
        target.billSplitId
          ? `${target.tableNumber}#${target.splitIndex}/${target.splitCount}`
          : target.tableNumber,
      ),
    ]);
  }

  /** Um operador com nome de exibicao (a frase da S194 usa o nome). */
  async function operador(branchId: string, nome: string): Promise<JwtPayload> {
    const id = randomUUID();
    await prismaControl.user.create({
      data: {
        id,
        tenantId,
        branchId,
        name: nome,
        email: `${nome.toLowerCase()}-${id}@mawall.invalid`,
        passwordHash: 'nao-usado-no-teste',
      },
    });
    return { ...actor(tenantId, branchId), sub: id };
  }

  const agora = () => new Date();
  const depois = (base: Date, segundos: number) =>
    new Date(base.getTime() + segundos * 1_000);

  /**
   * O CAS de 8 s le o relogio do BANCO, nao o `now` que o teste passa: para
   * a passada seguinte valer, o cursor da filial recua no tempo como se os
   * segundos tivessem passado.
   */
  async function passamSegundos(branchId: string, segundos: number) {
    const cursor = await prismaControl.cardMachineInboxCursor.findFirstOrThrow({
      where: { tenantId, branchId },
      select: { id: true, syncedAt: true },
    });
    if (!cursor.syncedAt) return;
    await prismaControl.cardMachineInboxCursor.update({
      where: { id: cursor.id },
      data: {
        syncedAt: new Date(cursor.syncedAt.getTime() - segundos * 1_000),
      },
    });
  }

  for (const nodeEnv of ['production', undefined, '']) {
    ti(
      `caixa Mini adiada em ${String(nodeEnv)} preserva historico sem sincronizar ou anexar`,
      async () => {
        const filial = await novaFilial();
        const conta = await mesa(filial, '7', 5_400);
        const { service, controller, config, transport, jobs } = miniHarness({
          buscar: [
            {
              status: 200,
              body: { results: [pagamento({ id: '9000000999', reais: 54 })] },
            },
          ],
        });
        const now = agora();
        await service.syncInbox(filial, now);
        const before = await service.listInbox(filial.user, now);
        const itemId = before.items[0].itemId;
        const calls = transport.calls.length;
        const enqueued = jobs.enqueueCritical.mock.calls.length;
        const cursorBefore =
          await prismaControl.cardMachineInboxCursor.findFirst({
            where: { tenantId, branchId: filial.branchId },
          });
        jest.spyOn(config, 'get').mockReturnValue(nodeEnv);
        const history = await service.listInbox(filial.user, now);
        expect(history.connection.state).toBe('off');
        expect(history.items.map((item) => item.itemId)).toEqual([itemId]);
        expect(await service.syncInbox(filial, now)).toEqual({
          ran: false,
          reason: 'RELEASE_DISABLED',
        });
        service.requestInboxSync(filial, now);
        await expect(
          controller.attachCardMachineReceipt(
            filial.user,
            itemId,
            {
              billId: conta.billId,
              paymentId: randomUUID(),
            },
            `blocked-attach-${randomUUID()}`,
          ),
        ).rejects.toMatchObject({
          response: { code: 'CARD_MACHINE_INTEGRATION_DEFERRED' },
        });
        expect(transport.calls).toHaveLength(calls);
        expect(jobs.enqueueCritical).toHaveBeenCalledTimes(enqueued);
        expect(
          await prismaControl.cardMachineInboxCursor.findFirst({
            where: { tenantId, branchId: filial.branchId },
          }),
        ).toEqual(cursorBefore);
        expect(
          await prismaControl.cardMachineReceipt.count({ where: { tenantId } }),
        ).toBe(0);
        expect(
          await prismaControl.externalPaymentRecord.count({
            where: { tenantId },
          }),
        ).toBe(0);
        expect(
          await prismaControl.idempotencyKey.count({
            where: {
              tenantId,
              scope: `branch:${filial.branchId}:payment.card-machine.attach`,
            },
          }),
        ).toBe(0);
      },
    );
  }

  ti(
    '[S177] a passada grava o pagamento da Mini, a leitura sugere a Mesa 7 e o toque vincula e baixa o item na mesma transacao',
    async () => {
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 5_400);
      await mesa(filial, '9', 3_000);
      const P = '9000000001';
      const corpo = pagamento({
        id: P,
        reais: 54,
        description: 'Mesa 7 cliente Joao da Silva',
      });
      const { service, controller, realtime } = miniHarness({
        buscar: [{ status: 200, body: { results: [corpo] } }],
        consultar: [{ status: 200, body: corpo }],
      });

      const now = agora();
      // O canal do worker (o publicador de efeitos que o processor entrega):
      // recebe a mesma dica, sem valor nem cartao, depois de gravar.
      const avisoDoWorker = jest.fn<Promise<void>, [unknown, unknown]>(() =>
        Promise.resolve(),
      );
      const passada = await service.syncInbox(filial, now, avisoDoWorker);
      expect(passada).toMatchObject({ ran: true, errorCode: null, created: 1 });
      expect(avisoDoWorker).toHaveBeenCalledTimes(1);
      const [escopoDoAviso, dica] = avisoDoWorker.mock.calls[0];
      expect(escopoDoAviso).toMatchObject({
        tenantId,
        branchId: filial.branchId,
      });
      expect(Object.keys(dica as object).sort()).toEqual(['count', 'revision']);
      expect((dica as { count: number }).count).toBe(1);
      const item = await itemDe(filial.branchId, P);
      expect(item).toMatchObject({
        status: 'OPEN',
        amountCents: 5_400,
        cardType: 'debit',
        cardBrand: 'debmaster',
        cardLast4: '4321',
        tableHint: '7',
      });
      // A descricao crua nunca e gravada: so os digitos da dica.
      expect(JSON.stringify(item)).not.toContain('Joao');

      const view = await service.listInbox(filial.user, depois(now, 1));
      expect(resumo(view)).toEqual([[P, 'EXACT_REQUESTED', ['7']]]);
      expect(view.items[0].match.autoCandidate).toBe(true);
      expect(view.connection.state).toBe('fresh');

      const bill = await controller.registerCardMachinePayment(
        filial.user,
        mesa7.billId,
        { providerPaymentId: P, amountCents: 5_400 },
        `caixa-mini-${randomUUID()}`,
      );
      expect(bill.status).toBe(BillStatus.PAID);
      const receipt = await prismaControl.cardMachineReceipt.findFirstOrThrow({
        where: { tenantId, providerPaymentId: P },
      });
      const baixado = await itemDe(filial.branchId, P);
      expect(baixado).toMatchObject({
        status: 'LINKED',
        linkMode: 'TAP',
        linkedReceiptId: receipt.id,
        linkedBy: 'integration-actor',
      });

      const depoisDoToque = await service.listInbox(filial.user, agora());
      expect(depoisDoToque.items).toEqual([]);
      expect(
        depoisDoToque.recent.map((item) => [
          item.providerPaymentId,
          item.status,
          item.linkMode,
          item.linkedTo,
        ]),
      ).toEqual([
        [P, 'LINKED', 'TAP', { billId: mesa7.billId, tableNumber: '7' }],
      ]);
      // O aviso nao leva valor nem cartao: so contagem e revisao.
      await new Promise((resolve) => setImmediate(resolve));
      const avisos = realtime.emitToBranch.mock.calls.filter(
        ([, , evento]) => evento === 'payment.card_machine.inbox_updated',
      );
      expect(avisos.length).toBeGreaterThan(0);
      for (const [, branchId, , payload] of avisos) {
        expect(branchId).toBe(filial.branchId);
        expect(Object.keys(payload as object).sort()).toEqual([
          'count',
          'revision',
        ]);
      }
    },
  );

  ti(
    '[S197] cobranca integrada nao entra: Pix online, referencia de cobranca e pagamento que ja e de uma cobranca nossa',
    async () => {
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 5_400);
      const nossa = await prismaControl.paymentCharge.create({
        data: {
          tenantId,
          branchId: filial.branchId,
          billId: mesa7.billId,
          provider: 'mercadopago',
          environment: 'sandbox',
          accountRef: ACCOUNT_REF,
          rail: PaymentChargeRail.PIX,
          amountCents: 1_000,
          status: PaymentChargeStatus.EXPIRED,
          providerChargeId: '9000000003',
          createdBy: 'integration-actor',
        },
        select: { id: true },
      });
      const { service } = miniHarness({
        buscar: [
          {
            status: 200,
            body: {
              results: [
                // Pix online: referencia nossa e nao e cartao.
                {
                  ...pagamento({ id: '9000000001', reais: 10 }),
                  payment_type_id: 'bank_transfer',
                  external_reference: nossa.id,
                },
                // Cartao com referencia (link, cartao online): nao e da Mini.
                pagamento({
                  id: '9000000002',
                  reais: 54,
                  externalReference: randomUUID(),
                }),
                // Sem referencia, mas o id e de uma cobranca nossa.
                pagamento({ id: '9000000003', reais: 10 }),
                // O da Mini.
                pagamento({ id: '9000000004', reais: 54 }),
              ],
            },
          },
        ],
      });
      await service.syncInbox(filial, agora());
      const itens = await prismaControl.cardMachineInboxItem.findMany({
        where: { tenantId },
        select: { providerPaymentId: true },
      });
      expect(itens).toEqual([{ providerPaymentId: '9000000004' }]);
    },
  );

  ti(
    '[S198] a Smart em modo avulso cobrou: o pagamento sem referencia entra como da Mini e casa com a conta',
    async () => {
      const filial = await novaFilial();
      await mesa(filial, '7', 5_400);
      const avulso = {
        ...pagamento({ id: '9100000001', reais: 54 }),
        point_of_interaction: { type: 'POINT', sub_type: 'SMART' },
      };
      const { service } = miniHarness({
        buscar: [{ status: 200, body: { results: [avulso] } }],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const view = await service.listInbox(filial.user, now);
      expect(resumo(view)).toEqual([['9100000001', 'EXACT_REQUESTED', ['7']]]);
    },
  );

  ti(
    '[S181] conta dividida em 3 e tres cartoes: cada um sugere uma parte, e vincular a parte 2 mantem as outras duas',
    async () => {
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 8_500);
      const partes: string[] = [];
      for (const [i, totalCents] of [2_834, 2_833, 2_833].entries()) {
        const parte = await prismaControl.billSplit.create({
          data: {
            tenantId,
            branchId: filial.branchId,
            billId: mesa7.billId,
            name: `Parte ${i + 1}`,
            totalCents,
            createdAt: new Date(Date.now() - (10 - i) * 1_000),
          },
          select: { id: true },
        });
        partes.push(parte.id);
      }
      const cartoes = [
        pagamento({ id: '9200000001', reais: 28.34, minutosAtras: 3 }),
        pagamento({ id: '9200000002', reais: 28.33, minutosAtras: 2 }),
        pagamento({ id: '9200000003', reais: 28.33, minutosAtras: 1 }),
      ];
      const { service, controller } = miniHarness({
        buscar: [{ status: 200, body: { results: cartoes } }],
        consultar: [{ status: 200, body: cartoes[1] }],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const antes = await service.listInbox(filial.user, now);
      expect(resumo(antes)).toEqual([
        ['9200000001', 'EXACT_PART', ['7#1/3']],
        ['9200000002', 'EXACT_PART', ['7#2/3']],
        ['9200000003', 'EXACT_PART', ['7#3/3']],
      ]);
      expect(antes.items.some((item) => item.match.autoCandidate)).toBe(false);

      await controller.registerCardMachinePayment(
        filial.user,
        mesa7.billId,
        {
          providerPaymentId: '9200000002',
          amountCents: 2_833,
          billSplitId: partes[1],
        },
        `caixa-mini-${randomUUID()}`,
      );
      const depoisDaParte = await service.listInbox(filial.user, agora());
      expect(resumo(depoisDaParte)).toEqual([
        ['9200000001', 'EXACT_PART', ['7#1/3']],
        ['9200000003', 'EXACT_PART', ['7#3/3']],
      ]);
    },
  );

  ti(
    '[S182] dois cartoes somam a conta pedida: um grupo, e os dois vinculos em sequencia quitam a conta',
    async () => {
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 8_500);
      const a = pagamento({ id: '9300000001', reais: 45, minutosAtras: 3 });
      const b = pagamento({ id: '9300000002', reais: 40, minutosAtras: 1 });
      const { service, controller } = miniHarness({
        buscar: [{ status: 200, body: { results: [a, b] } }],
        consultar: [
          { status: 200, body: a },
          { status: 200, body: b },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const view = await service.listInbox(filial.user, now);
      expect(resumo(view)).toEqual([
        ['9300000001', 'SUM_GROUP', ['7']],
        ['9300000002', 'SUM_GROUP', ['7']],
      ]);
      expect(view.items[0].match.sumGroup).toMatchObject({
        role: 'leader',
        totalCents: 8_500,
      });

      for (const [id, amountCents] of [
        ['9300000001', 4_500],
        ['9300000002', 4_000],
      ] as const) {
        await controller.registerCardMachinePayment(
          filial.user,
          mesa7.billId,
          { providerPaymentId: id, amountCents },
          `caixa-mini-${randomUUID()}`,
        );
      }
      const conta = await prismaControl.bill.findFirstOrThrow({
        where: { tenantId, id: mesa7.billId },
        select: { status: true, paidCents: true },
      });
      expect(conta).toEqual({ status: BillStatus.PAID, paidCents: 8_500 });
      const linked = await prismaControl.cardMachineInboxItem.count({
        where: { tenantId, status: 'LINKED' },
      });
      expect(linked).toBe(2);
    },
  );

  ti(
    '[S183] R$ 24,00 na Mini com a Mesa 7 ainda cheia: cabe; entrou o Pix do cliente (registro), o mesmo item vira o exato da Mesa 7',
    async () => {
      // O Pix entra aqui como registro (PIX_EXTERNAL), nao como cobranca viva
      // do QR: hoje QUALQUER cobranca viva no alvo o tira do casamento
      // (`liveTerminal`, a guarda PIX_CHARGE_ACTIVE do registro). Quando o QR
      // existir (PK-42/PK-22), a cobranca com `payLinkId` sai dessa trava
      // (secao 3.6) e este caso ganha a metade "antes de o Pix liquidar".
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 5_400);
      const { service } = miniHarness({
        buscar: [
          {
            status: 200,
            body: { results: [pagamento({ id: '9400000001', reais: 24 })] },
          },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const antes = await service.listInbox(filial.user, now);
      expect(resumo(antes)).toEqual([['9400000001', 'FITS', ['7']]]);
      expect(antes.items[0].match.missingCents).toBe(3_000);

      // O Pix do cliente entra na conta: a sugestao muda sozinha na leitura.
      await bills.registerPayment(
        filial.user,
        mesa7.billId,
        { method: PaymentMethod.PIX_EXTERNAL, amountCents: 3_000 },
        `pix-${randomUUID()}`,
      );
      const depoisDoPix = await service.listInbox(filial.user, agora());
      expect(resumo(depoisDoPix)).toEqual([
        ['9400000001', 'EXACT_REQUESTED', ['7']],
      ]);
    },
  );

  ti(
    '[S184] o caixa ja anotou o debito: Anexar comprovante, pelo kernel, sem dinheiro novo e com replay pelo recibo',
    async () => {
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 5_400);
      const mesa8 = await mesa(filial, '8', 5_400);
      await bills.registerPayment(
        filial.user,
        mesa7.billId,
        { method: PaymentMethod.DEBIT_MACHINE, amountCents: 5_400 },
        `manual-${randomUUID()}`,
      );
      await bills.registerPayment(
        filial.user,
        mesa8.billId,
        { method: PaymentMethod.CREDIT_MACHINE, amountCents: 5_400 },
        `manual-${randomUUID()}`,
      );
      const [debito] = await prismaControl.externalPaymentRecord.findMany({
        where: { tenantId, billId: mesa7.billId },
        select: { id: true },
      });
      const [credito] = await prismaControl.externalPaymentRecord.findMany({
        where: { tenantId, billId: mesa8.billId },
        select: { id: true },
      });
      const P = '9500000001';
      const corpo = pagamento({ id: P, reais: 54 });
      const { service, controller, config, transport } = miniHarness({
        buscar: [{ status: 200, body: { results: [corpo] } }],
        consultar: [
          { status: 200, body: corpo },
          { status: 200, body: corpo },
          // Depois do anexo o provedor cai: o replay nao depende dele.
          { status: 503, body: {} },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const view = await service.listInbox(filial.user, now);
      expect(view.items[0].match.matchKind).toBe('MANUAL_TWIN');
      // O debito anotado (Mesa 7) e o gemeo; o credito da Mesa 8 nao comprova
      // um cartao de debito.
      expect(view.items[0].match.twin).toMatchObject({
        paymentId: debito.id,
        billId: mesa7.billId,
        tableNumber: '7',
        amountCents: 5_400,
      });
      const itemId = view.items[0].itemId;

      // Anexar ao registro de credito e recusado: tipo diferente.
      expect(
        await codigoDaRecusa(
          controller.attachCardMachineReceipt(
            filial.user,
            itemId,
            { billId: mesa8.billId, paymentId: credito.id },
            `anexo-${randomUUID()}`,
          ),
        ),
      ).toBe('CARD_MACHINE_ATTACH_METHOD_MISMATCH');
      expect(
        await prismaControl.cardMachineReceipt.count({ where: { tenantId } }),
      ).toBe(0);

      const key = `anexo-${randomUUID()}`;
      const anexo = await controller.attachCardMachineReceipt(
        filial.user,
        itemId,
        { billId: mesa7.billId, paymentId: debito.id },
        key,
      );
      expect(anexo).toMatchObject({
        itemId,
        status: 'LINKED',
        billId: mesa7.billId,
        paymentId: debito.id,
      });
      const receipt = await prismaControl.cardMachineReceipt.findFirstOrThrow({
        where: { tenantId, providerPaymentId: P },
      });
      expect(receipt).toMatchObject({
        paymentId: debito.id,
        amountCents: 5_400,
        cardType: 'debit',
        cardLast4: '4321',
      });
      expect(await itemDe(filial.branchId, P)).toMatchObject({
        status: 'LINKED',
        linkMode: 'ATTACH',
        linkedReceiptId: receipt.id,
      });
      // O journal gravado e o PARTICIONADO por filial, com o escopo proprio.
      const journal = await prismaControl.idempotencyKey.findFirst({
        where: {
          tenantId,
          scope: `branch:${filial.branchId}:payment.card-machine.attach`,
          key,
        },
      });
      expect(journal?.status).toBe('COMPLETED');

      // O bloqueio de producao nao invalida o recibo COMPLETED do anexo.
      jest.spyOn(config, 'get').mockReturnValue('production');
      const callsBeforeReplay = transport.calls.length;
      const replay = await controller.attachCardMachineReceipt(
        filial.user,
        itemId,
        { billId: mesa7.billId, paymentId: debito.id },
        key,
      );
      expect(replay).toEqual(anexo);
      expect(transport.calls).toHaveLength(callsBeforeReplay);
      expect(
        await prismaControl.cardMachineReceipt.count({ where: { tenantId } }),
      ).toBe(1);
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId },
        }),
      ).toBe(2);
    },
  );

  ti(
    '[S184] anexo e estorno no mesmo registro ao mesmo tempo: o anexo espera a trava da conta e recusa o registro estornado',
    async () => {
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 5_400);
      await bills.registerPayment(
        filial.user,
        mesa7.billId,
        { method: PaymentMethod.DEBIT_MACHINE, amountCents: 5_400 },
        `manual-${randomUUID()}`,
      );
      const debito = await prismaControl.externalPaymentRecord.findFirstOrThrow(
        { where: { tenantId, billId: mesa7.billId }, select: { id: true } },
      );
      const P = '9500000002';
      const corpo = pagamento({ id: P, reais: 54 });
      const { service, controller } = miniHarness({
        buscar: [{ status: 200, body: { results: [corpo] } }],
        consultar: [{ status: 200, body: corpo }],
      });
      await service.syncInbox(filial, agora());
      const item = await itemDe(filial.branchId, P);

      // O miolo do estorno (`reversePayment`) noutra conexao: segura a trava
      // da conta e grava o estorno, ainda sem commit.
      let travou!: () => void;
      let soltar!: () => void;
      const travada = new Promise<void>((resolve) => (travou = resolve));
      const solta = new Promise<void>((resolve) => (soltar = resolve));
      const estorno = prismaControl.$transaction(
        async (tx) => {
          const conta = await lockBillForUpdate(
            tx,
            tenantId,
            filial.branchId,
            mesa7.billId,
          );
          expect(conta).not.toBeNull();
          await tx.paymentReversal.create({
            data: {
              tenantId,
              branchId: filial.branchId,
              billId: mesa7.billId,
              paymentId: debito.id,
              kind: PaymentReversalKind.VOID,
              amountCents: 5_400,
              reason: 'Cobrado na maquina errada',
              idempotencyKey: `estorno-${randomUUID()}`,
              createdBy: 'integration-actor',
            },
          });
          travou();
          await solta;
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
      await travada;

      let terminou = false;
      const recusa = codigoDaRecusa(
        controller
          .attachCardMachineReceipt(
            filial.user,
            item.id,
            { billId: mesa7.billId, paymentId: debito.id },
            `anexo-${randomUUID()}`,
          )
          .finally(() => {
            terminou = true;
          }),
      );
      // Sem a trava, o anexo nao ve o estorno sem commit, cola o comprovante
      // e termina aqui dentro. Com ela, espera na fila da conta.
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(terminou).toBe(false);
      soltar();
      await estorno;

      expect(await recusa).toBe('CARD_MACHINE_ATTACH_PAYMENT_REVERSED');
      expect(
        await prismaControl.cardMachineReceipt.count({ where: { tenantId } }),
      ).toBe(0);
      // O item continua aberto: o cartao ainda pode ir para a conta certa.
      expect((await itemDe(filial.branchId, P)).status).toBe('OPEN');
    },
  );

  ti(
    '[S185] valor menor que a unica conta pedida: cabe, e o vinculo registra o valor do pagamento',
    async () => {
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 5_400);
      const corpo = pagamento({ id: '9600000001', reais: 45 });
      const { service, controller } = miniHarness({
        buscar: [{ status: 200, body: { results: [corpo] } }],
        consultar: [{ status: 200, body: corpo }],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const view = await service.listInbox(filial.user, now);
      expect(resumo(view)).toEqual([['9600000001', 'FITS', ['7']]]);
      expect(view.items[0].match.missingCents).toBe(900);
      const bill = await controller.registerCardMachinePayment(
        filial.user,
        mesa7.billId,
        { providerPaymentId: '9600000001', amountCents: 4_500 },
        `caixa-mini-${randomUUID()}`,
      );
      expect(bill.status).toBe(BillStatus.PARTIALLY_PAID);
      expect(bill.paidCents).toBe(4_500);
    },
  );

  ti(
    '[S187] um cartao e duas contas pedidas com o mesmo livre: duvida com as duas mesas',
    async () => {
      const filial = await novaFilial();
      await mesa(filial, '7', 5_400);
      await mesa(filial, '12', 5_400);
      const { service } = miniHarness({
        buscar: [
          {
            status: 200,
            body: { results: [pagamento({ id: '9700000001', reais: 54 })] },
          },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const view = await service.listInbox(filial.user, now);
      expect(view.items[0].match.matchKind).toBe('AMBIGUOUS');
      expect(
        view.items[0].match.targets.map((target) => target.tableNumber).sort(),
      ).toEqual(['12', '7']);
      expect(view.items[0].match.autoCandidate).toBe(false);
    },
  );

  ti(
    '[S188] dois cartoes iguais e duas contas iguais: os dois em duvida; vincular um tira a mesa do outro',
    async () => {
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 5_400);
      await mesa(filial, '12', 5_400);
      const x = pagamento({ id: '9800000001', reais: 54, minutosAtras: 3 });
      const y = pagamento({ id: '9800000002', reais: 54, minutosAtras: 1 });
      const { service, controller } = miniHarness({
        buscar: [{ status: 200, body: { results: [x, y] } }],
        consultar: [{ status: 200, body: x }],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      expect(
        resumo(await service.listInbox(filial.user, now)).map(([id, kind]) => [
          id,
          kind,
        ]),
      ).toEqual([
        ['9800000001', 'AMBIGUOUS'],
        ['9800000002', 'AMBIGUOUS'],
      ]);
      await controller.registerCardMachinePayment(
        filial.user,
        mesa7.billId,
        { providerPaymentId: '9800000001', amountCents: 5_400 },
        `caixa-mini-${randomUUID()}`,
      );
      expect(resumo(await service.listInbox(filial.user, agora()))).toEqual([
        ['9800000002', 'EXACT_REQUESTED', ['12']],
      ]);
    },
  );

  ti(
    '[S190] pagamento sem nenhuma conta possivel: Escolher conta',
    async () => {
      const filial = await novaFilial();
      const { service } = miniHarness({
        buscar: [
          {
            status: 200,
            body: { results: [pagamento({ id: '9900000001', reais: 54 })] },
          },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      expect(resumo(await service.listInbox(filial.user, now))).toEqual([
        ['9900000001', 'NONE', []],
      ]);
    },
  );

  ti(
    '[S192] [S193] "Nao e de conta" com motivo vai ao rodape; "Desfazer" no mesmo dia volta; no dia seguinte, nao',
    async () => {
      const filial = await novaFilial();
      const { service, controller, audit } = miniHarness({
        buscar: [
          {
            status: 200,
            body: { results: [pagamento({ id: '9910000001', reais: 38 })] },
          },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const { itemId } = (await service.listInbox(filial.user, now)).items[0];

      const dispensado = await controller.dismissCardMachineInboxItem(
        filial.user,
        itemId,
        { reason: 'TIP', note: 'gorjeta do garcom' },
      );
      expect(dispensado).toMatchObject({
        itemId,
        status: 'DISMISSED',
        dismissReason: 'TIP',
      });
      const view = await service.listInbox(filial.user, agora());
      expect(view.items).toEqual([]);
      expect(view.foot.dismissed).toMatchObject({
        count: 1,
        amountCents: 3_800,
      });
      expect(
        view.foot.dismissed.items.map((item) => [
          item.itemId,
          item.reason,
          item.note,
          item.dismissedBy,
          item.canRestore,
        ]),
      ).toEqual([
        [itemId, 'TIP', 'gorjeta do garcom', 'integration-actor', true],
      ]);
      // Dispensar de novo e 409 com o motivo, nada muda.
      expect(
        await codigoDaRecusa(
          controller.dismissCardMachineInboxItem(filial.user, itemId, {
            reason: 'TEST',
          }),
        ),
      ).toBe('CARD_MACHINE_INBOX_ITEM_DISMISSED');

      const restaurado = await controller.restoreCardMachineInboxItem(
        filial.user,
        itemId,
      );
      expect(restaurado).toMatchObject({
        itemId,
        status: 'OPEN',
        dismissReason: null,
      });
      expect(
        audit.createWithin.mock.calls.map(
          ([, entrada]) => (entrada as { action: string }).action,
        ),
      ).toEqual([
        'payment.card_machine.dismissed',
        'payment.card_machine.restored',
      ]);
      expect(
        (await service.listInbox(filial.user, agora())).items,
      ).toHaveLength(1);

      // Dispensado ontem: "Desfazer" nao vale mais.
      await controller.dismissCardMachineInboxItem(filial.user, itemId, {
        reason: 'NOT_A_BILL',
      });
      await prismaControl.cardMachineInboxItem.updateMany({
        where: { tenantId, id: itemId },
        data: { dismissedAt: new Date(Date.now() - 30 * 3_600_000) },
      });
      expect(
        await codigoDaRecusa(
          controller.restoreCardMachineInboxItem(filial.user, itemId),
        ),
      ).toBe('CARD_MACHINE_INBOX_RESTORE_EXPIRED');
      expect((await itemDe(filial.branchId, '9910000001')).status).toBe(
        'DISMISSED',
      );
    },
  );

  ti(
    '[S194] duas telas vinculam o mesmo pagamento: uma ganha, a outra recebe ALREADY_LINKED, e o item baixa uma vez',
    async () => {
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 5_400);
      const mesa12 = await mesa(filial, '12', 5_400);
      const corpo = pagamento({ id: '9920000001', reais: 54 });
      const { service, controller } = miniHarness({
        buscar: [{ status: 200, body: { results: [corpo] } }],
        consultar: [{ status: 200, body: corpo }],
      });
      await service.syncInbox(filial, agora());
      const ana = await operador(filial.branchId, 'Ana');
      const joao = await operador(filial.branchId, 'Joao');
      const quem = [
        { user: ana, nome: 'Ana', alvo: mesa7, mesa: '7' },
        { user: joao, nome: 'Joao', alvo: mesa12, mesa: '12' },
      ];
      // Ana toca a Mesa 7 e Joao, em outra tela, a Mesa 12, ao mesmo tempo.
      const resultados = await Promise.allSettled(
        quem.map(({ user, alvo }) =>
          controller.registerCardMachinePayment(
            user,
            alvo.billId,
            { providerPaymentId: '9920000001', amountCents: 5_400 },
            `caixa-mini-${randomUUID()}`,
          ),
        ),
      );
      const perdeu = resultados.flatMap((resultado) =>
        resultado.status === 'rejected' ? [resultado.reason as unknown] : [],
      );
      expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(
        1,
      );
      expect(perdeu).toHaveLength(1);
      expect(codigoDoErro(perdeu[0])).toBe(
        'CARD_MACHINE_PAYMENT_ALREADY_LINKED',
      );
      // "Ana ja vinculou a Mesa 7 / Nada foi registrado duas vezes": o 409 de
      // quem perdeu diz o NOME de quem ganhou e a mesa dele.
      const ganhou =
        quem[resultados.findIndex((r) => r.status === 'fulfilled')];
      expect(respostaDoErro(perdeu[0])).toMatchObject({
        linkedBy: { userId: ganhou.user.sub, name: ganhou.nome },
        linkedTo: { billId: ganhou.alvo.billId, tableNumber: ganhou.mesa },
      });
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId },
        }),
      ).toBe(1);
      expect(await itemDe(filial.branchId, '9920000001')).toMatchObject({
        status: 'LINKED',
      });
      // A tela que perdeu rele: a linha recente diz quem vinculou e onde.
      const [recente] = (await service.listInbox(filial.user, agora())).recent;
      expect(recente).toMatchObject({
        status: 'LINKED',
        linkedTo: { billId: ganhou.alvo.billId, tableNumber: ganhou.mesa },
        linkedBy: { userId: ganhou.user.sub, name: ganhou.nome },
      });
      // E se tenta "Nao e de conta", o 409 diz o mesmo.
      const recusa = await controller
        .dismissCardMachineInboxItem(filial.user, recente.itemId, {
          reason: 'OTHER',
        })
        .then(
          () => {
            throw new Error('esperava recusa e passou');
          },
          (error: unknown) => error,
        );
      expect(codigoDoErro(recusa)).toBe('CARD_MACHINE_PAYMENT_ALREADY_LINKED');
      expect(respostaDoErro(recusa)).toMatchObject({
        linkedBy: { name: ganhou.nome },
        linkedTo: { tableNumber: ganhou.mesa },
      });
    },
  );

  ti(
    '[S196] passou de 12 h sem vinculo: a passada (e a varredura da frota) vence o item, e ele aparece no rodape',
    async () => {
      const filial = await novaFilial();
      const now = agora();
      const quaseVencido = pagamento({
        id: '9930000001',
        reais: 54,
        minutosAtras: 12 * 60 - 2,
      });
      const { service } = miniHarness({
        buscar: [{ status: 200, body: { results: [quaseVencido] } }],
        consultar: [{ status: 200, body: quaseVencido }],
      });
      await service.syncInbox(filial, now);
      expect((await itemDe(filial.branchId, '9930000001')).status).toBe('OPEN');

      // Cinco minutos depois, a passada seguinte vence o item.
      const mais5 = depois(now, 5 * 60);
      await passamSegundos(filial.branchId, 5 * 60);
      const passada = await service.syncInbox(filial, mais5);
      expect(passada).toMatchObject({ ran: true, expired: 1 });
      expect((await itemDe(filial.branchId, '9930000001')).status).toBe(
        'EXPIRED',
      );
      const view = await service.listInbox(filial.user, mais5);
      expect(view.items).toEqual([]);
      expect(view.foot.expired).toEqual({ count: 1, amountCents: 5_400 });

      // Ninguem abriu o Caixa: a varredura periodica (sem filial) vence o resto.
      const esquecido = await prismaControl.cardMachineInboxItem.create({
        data: {
          tenantId,
          branchId: filial.branchId,
          provider: 'mercadopago',
          providerPaymentId: '9930000002',
          amountCents: 1_000,
          approvedAt: new Date(now.getTime() - 13 * 3_600_000),
          cardType: 'credit',
        },
        select: { id: true },
      });
      // O tique agendado roda como o processor o roda: SystemScope de job,
      // com o assunto `card-machine-inbox.sync` na allowlist (sem ele, o
      // escopo recusa antes do primeiro SQL).
      const frota = await new TenantContextService().runWithSystemScope(
        {
          name: 'background-job-execution',
          owner: 'BackgroundJobProcessor.process',
          reason: `Executar job global allowlisted ${BackgroundJobName.CardMachineInboxSync}`,
          subject: BackgroundJobName.CardMachineInboxSync,
        },
        () => service.expireInbox(now),
      );
      expect(frota.expired).toBeGreaterThanOrEqual(1);
      expect(
        (
          await prismaControl.cardMachineInboxItem.findFirstOrThrow({
            where: { tenantId, id: esquecido.id },
          })
        ).status,
      ).toBe('EXPIRED');

      // E o toque num vencido e recusado pelo crivo do vinculo.
      const releitura = await service.prepareLink(
        filial.user,
        { providerPaymentId: '9930000001', amountCents: 5_400 },
        depois(now, 10 * 60),
      );
      expect(releitura.ok).toBe(false);
      expect(releitura.ok ? null : codigoDoErro(releitura.error)).toBe(
        'CARD_MACHINE_PAYMENT_TOO_OLD',
      );
    },
  );

  ti(
    '[S201] conta do Mercado Pago desconectada: a passada nao lanca, a banda vira revogada, e a leitura continua',
    async () => {
      const filial = await novaFilial();
      const { service } = miniHarness({
        buscar: [
          { status: 401, body: { message: 'dado do pagador nunca sobe' } },
          {
            status: 200,
            body: { results: [pagamento({ id: '9940000001', reais: 54 })] },
          },
        ],
      });
      const now = agora();
      const falha = await service.syncInbox(filial, now);
      expect(falha).toMatchObject({ ran: true, errorCode: 'ACCOUNT_REVOKED' });
      const view = await service.listInbox(filial.user, now);
      expect(view.connection).toMatchObject({
        state: 'revoked',
        errorCode: 'ACCOUNT_REVOKED',
      });
      // Dentro dos 8 s, nenhuma segunda busca.
      expect(await service.syncInbox(filial, depois(now, 3))).toEqual({
        ran: false,
        reason: 'FRESH',
      });
      // O CAS e do relogio do banco: um worker com o relogio uma hora na
      // frente nao fura a janela de 8 s.
      expect(await service.syncInbox(filial, depois(now, 3_600))).toEqual({
        ran: false,
        reason: 'FRESH',
      });
      // Reconectada: a passada seguinte limpa a banda.
      await passamSegundos(filial.branchId, 9);
      const volta = await service.syncInbox(filial, depois(now, 9));
      expect(volta).toMatchObject({ ran: true, errorCode: null, created: 1 });
      expect(
        (await service.listInbox(filial.user, depois(now, 10))).connection
          .state,
      ).toBe('fresh');
    },
  );

  ti(
    '[S202] Mercado Pago fora do ar ou resposta ilegivel: banda velha, nunca 500, e os itens que ja existem continuam',
    async () => {
      const filial = await novaFilial();
      const { service, controller } = miniHarness({
        buscar: [
          {
            status: 200,
            body: { results: [pagamento({ id: '9950000001', reais: 54 })] },
          },
          { status: 503, body: {} },
          { status: 200, body: { results: 'nada' } },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      await passamSegundos(filial.branchId, 9);
      const cai = await service.syncInbox(filial, depois(now, 9));
      expect(cai).toMatchObject({
        ran: true,
        errorCode: 'MERCADOPAGO_CARD_MACHINE_SEARCH_FAILED',
      });
      await passamSegundos(filial.branchId, 9);
      const ilegivel = await service.syncInbox(filial, depois(now, 18));
      expect(ilegivel).toMatchObject({
        ran: true,
        errorCode: 'MERCADOPAGO_CARD_MACHINE_SEARCH_MALFORMED',
      });
      const view = await controller.cardMachineInbox(filial.user);
      expect(view.connection.state).toBe('stale');
      expect(view.items.map((item) => item.providerPaymentId)).toEqual([
        '9950000001',
      ]);
      const cursor =
        await prismaControl.cardMachineInboxCursor.findFirstOrThrow({
          where: { tenantId, branchId: filial.branchId },
        });
      expect(cursor.consecutiveFailures).toBe(2);
    },
  );

  ti(
    '[S203] a releitura no toque diz estornado: nada e registrado e o item sai da lista',
    async () => {
      const filial = await novaFilial();
      const mesa7 = await mesa(filial, '7', 5_400);
      const corpo = pagamento({ id: '9960000001', reais: 54 });
      const { service, controller, audit } = miniHarness({
        buscar: [{ status: 200, body: { results: [corpo] } }],
        consultar: [
          {
            status: 200,
            body: { ...corpo, status: 'refunded', status_detail: 'refunded' },
          },
        ],
      });
      await service.syncInbox(filial, agora());
      expect(
        await codigoDaRecusa(
          controller.registerCardMachinePayment(
            filial.user,
            mesa7.billId,
            { providerPaymentId: '9960000001', amountCents: 5_400 },
            `caixa-mini-${randomUUID()}`,
          ),
        ),
      ).toBe('CARD_MACHINE_PAYMENT_NOT_APPROVED');
      const sumido = await itemDe(filial.branchId, '9960000001');
      expect(sumido).toMatchObject({
        status: 'GONE',
        goneReason: 'NOT_APPROVED',
      });
      // A auditoria fica no rastro do ITEM (o mesmo id das outras transicoes
      // dele), com o pagamento do provedor no corpo.
      const auditoriasDoSumico = (
        audit.create.mock.calls as Array<
          [{ action: string; entityId: string; after: unknown }]
        >
      )
        .map(([entrada]) => entrada)
        .filter((entrada) => entrada.action === 'payment.card_machine.gone');
      expect(
        auditoriasDoSumico.map((entrada) => [entrada.entityId, entrada.after]),
      ).toEqual([
        [
          sumido.id,
          { providerPaymentId: '9960000001', reason: 'NOT_APPROVED' },
        ],
      ]);
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId },
        }),
      ).toBe(0);
      const view = await service.listInbox(filial.user, agora());
      expect(view.items).toEqual([]);
      expect(
        view.recent.map((item) => [
          item.providerPaymentId,
          item.status,
          item.goneReason,
        ]),
      ).toEqual([['9960000001', 'GONE', 'NOT_APPROVED']]);
    },
  );

  ti(
    '[S204] a mesma conta do Mercado Pago em duas filiais: vinculado numa, o item da outra sai como GONE na mesma transacao',
    async () => {
      const filialA = await novaFilial();
      const filialB = await novaFilial();
      const mesa7 = await mesa(filialA, '7', 5_400);
      const corpo = pagamento({ id: '9970000001', reais: 54 });
      const { service, controller } = miniHarness({
        buscar: [{ status: 200, body: { results: [corpo] } }],
        consultar: [{ status: 200, body: corpo }],
      });
      const now = agora();
      await service.syncInbox(filialA, now);
      await service.syncInbox(filialB, now);
      expect((await itemDe(filialB.branchId, '9970000001')).status).toBe(
        'OPEN',
      );

      await controller.registerCardMachinePayment(
        filialA.user,
        mesa7.billId,
        { providerPaymentId: '9970000001', amountCents: 5_400 },
        `caixa-mini-${randomUUID()}`,
      );
      expect(await itemDe(filialA.branchId, '9970000001')).toMatchObject({
        status: 'LINKED',
      });
      expect(await itemDe(filialB.branchId, '9970000001')).toMatchObject({
        status: 'GONE',
        goneReason: 'OTHER_BRANCH',
      });
      const naOutra = await service.listInbox(filialB.user, agora());
      expect(naOutra.items).toEqual([]);
      expect(naOutra.recent[0]).toMatchObject({
        status: 'GONE',
        goneReason: 'OTHER_BRANCH',
      });
    },
  );

  ti(
    '[S205] a dica "Mesa 12" na descricao desfaz a duvida entre duas contas pedidas, e nunca e automatica',
    async () => {
      const filial = await novaFilial();
      await mesa(filial, '7', 5_400);
      await mesa(filial, '12', 5_400);
      const { service } = miniHarness({
        buscar: [
          {
            status: 200,
            body: {
              results: [
                pagamento({
                  id: '9980000001',
                  reais: 54,
                  description: 'Mesa 12',
                }),
              ],
            },
          },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const view = await service.listInbox(filial.user, now);
      expect(resumo(view)).toEqual([['9980000001', 'EXACT_REQUESTED', ['12']]]);
      expect(view.items[0]).toMatchObject({ tableHint: '12' });
      expect(view.items[0].match).toMatchObject({
        hint: true,
        autoCandidate: false,
      });
    },
  );

  ti(
    '[S223] a Mini cobrou o total do papel depois de um Pix do QR: acima do livre, nada vinculado, e vai ao fechamento',
    async () => {
      const filial = await novaFilial();
      const mesa12 = await mesa(filial, '12', 18_490);
      // R$ 46,23 ja entraram pelo QR: o livre da Mesa 12 e R$ 138,67.
      await bills.registerPayment(
        filial.user,
        mesa12.billId,
        { method: PaymentMethod.PIX_EXTERNAL, amountCents: 4_623 },
        `pix-${randomUUID()}`,
      );
      const { service, controller } = miniHarness({
        buscar: [
          {
            status: 200,
            body: {
              results: [pagamento({ id: '9990000001', reais: 184.9 })],
            },
          },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const view = await service.listInbox(filial.user, now);
      expect(resumo(view)).toEqual([['9990000001', 'OVER', ['12']]]);
      expect(view.items[0].match).toMatchObject({ overCents: 4_623 });
      expect(view.items[0].match.targets[0].freeCents).toBe(13_867);
      await controller.dismissCardMachineInboxItem(
        filial.user,
        view.items[0].itemId,
        { reason: 'OVER_BILL' },
      );
      const fechamento = await service.listInbox(filial.user, agora());
      expect(fechamento.foot.dismissed).toMatchObject({
        count: 1,
        amountCents: 18_490,
      });
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId },
        }),
      ).toBe(1);
    },
  );

  ti(
    '[S233] cartao da Smart antes do processed: em espera, sem sugestao; a order final com o mesmo id tira o item, e o outro sai da espera',
    async () => {
      const filial = await novaFilial();
      await mesa(filial, '7', 5_400);
      const mesa9 = await mesa(filial, '9', 5_400);
      const smart = await prismaControl.paymentCharge.create({
        data: {
          tenantId,
          branchId: filial.branchId,
          billId: mesa9.billId,
          provider: 'mercadopago',
          environment: 'sandbox',
          accountRef: ACCOUNT_REF,
          rail: PaymentChargeRail.TERMINAL,
          terminalProtocol: 'orders',
          terminalDispatchedAt: new Date(Date.now() - 3 * 60_000),
          amountCents: 5_400,
          status: PaymentChargeStatus.PENDING,
          createdBy: 'integration-actor',
        },
        select: { id: true },
      });
      const daSmart = pagamento({
        id: '9990000101',
        reais: 54,
        minutosAtras: 2,
      });
      const daMini = pagamento({
        id: '9990000102',
        reais: 54,
        minutosAtras: 1,
      });
      const { service } = miniHarness({
        buscar: [{ status: 200, body: { results: [daSmart, daMini] } }],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      expect(
        (await itemDe(filial.branchId, '9990000101')).terminalSuspectChargeId,
      ).toBe(smart.id);
      const espera = await service.listInbox(filial.user, now);
      expect(resumo(espera)).toEqual([
        ['9990000101', 'TERMINAL_SUSPECT', []],
        ['9990000102', 'TERMINAL_SUSPECT', []],
      ]);
      expect(espera.items.some((item) => item.match.autoCandidate)).toBe(false);

      // A order fica final: o pagamento dela e o 9990000101.
      await prismaControl.paymentCharge.update({
        where: { id: smart.id },
        data: {
          status: PaymentChargeStatus.PAID,
          providerChargeId: '9990000101',
        },
      });
      await passamSegundos(filial.branchId, 9);
      const passada = await service.syncInbox(filial, depois(now, 9));
      expect(passada).toMatchObject({ gone: 1, released: 1 });
      expect(await itemDe(filial.branchId, '9990000101')).toMatchObject({
        status: 'GONE',
        goneReason: 'TERMINAL_CHARGE',
      });
      expect(
        (await itemDe(filial.branchId, '9990000102')).terminalSuspectChargeId,
      ).toBeNull();
      // A Mesa 9 tem a cobranca paga (viva ate lancar): so a Mesa 7 serve.
      expect(
        resumo(await service.listInbox(filial.user, depois(now, 10))),
      ).toEqual([['9990000102', 'EXACT_REQUESTED', ['7']]]);
    },
  );

  ti(
    '[S201] conta do Mercado Pago desvinculada no meio do turno: os itens e o rodape continuam, banda revogada, e nada vai para a fila',
    async () => {
      const filial = await novaFilial();
      await mesa(filial, '7', 5_400);
      let contaValendo = true;
      const { service, controller, jobs } = miniHarness({
        buscar: [
          {
            status: 200,
            body: {
              results: [
                pagamento({ id: '9960000001', reais: 54 }),
                pagamento({ id: '9960000002', reais: 12 }),
              ],
            },
          },
        ],
        disponivel: () => contaValendo,
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const aberta = await service.listInbox(filial.user, now);
      const gorjeta = aberta.items.find(
        (item) => item.providerPaymentId === '9960000002',
      );
      await controller.dismissCardMachineInboxItem(
        filial.user,
        gorjeta?.itemId as string,
        { reason: 'TIP' },
      );
      jobs.enqueueCritical.mockClear();

      // O gerente desvincula o Mercado Pago (o OAuth grava REVOKED).
      contaValendo = false;
      const view = await controller.cardMachineInbox(filial.user);
      expect(view.connection).toMatchObject({
        state: 'revoked',
        errorCode: 'ACCOUNT_REVOKED',
      });
      expect(resumo(view)).toEqual([['9960000001', 'EXACT_REQUESTED', ['7']]]);
      expect(view.foot.dismissed).toMatchObject({
        count: 1,
        amountCents: 1_200,
      });
      // Sem conta valendo, nenhuma passada vai para a fila.
      expect(jobs.enqueueCritical).not.toHaveBeenCalled();
    },
  );

  ti(
    'sem conta do Mercado Pago e sem historico na filial: banda off, a secao nao monta, e nada vai para a fila',
    async () => {
      const filial = await novaFilial();
      // So a autorizacao comecada (o lojista nao voltou do provedor) ainda e
      // "sem conta".
      await prismaControl.paymentProviderAccount.create({
        data: {
          tenantId,
          branchId: filial.branchId,
          provider: 'mercadopago',
          status: 'PENDING_AUTHORIZATION',
        },
      });
      const { controller, jobs } = miniHarness({ disponivel: () => false });
      const view = await controller.cardMachineInbox(filial.user);
      expect(view.connection.state).toBe('off');
      expect(view.items).toEqual([]);
      expect(view.foot.dismissed.count).toBe(0);
      expect(jobs.enqueueCritical).not.toHaveBeenCalled();
    },
  );

  ti(
    'conta de entrega sem mesa e alvo: o motoboy cobra a entrega na Mini e a linha sugere a conta dela, sem automatico',
    async () => {
      const filial = await novaFilial();
      const entrega = randomUUID();
      const pedido = randomUUID();
      // A conta fora do salao nasce do pedido (Bill_origin_check).
      await prismaControl.order.create({
        data: {
          id: pedido,
          tenantId,
          branchId: filial.branchId,
          channel: 'DELIVERY',
          code: 'D-104',
          subtotalCents: 5_400,
          totalCents: 5_400,
          createdBy: 'integration-actor',
        },
      });
      await prismaControl.bill.create({
        data: {
          id: entrega,
          tenantId,
          branchId: filial.branchId,
          orderId: pedido,
          channel: 'DELIVERY',
          status: BillStatus.OPEN,
          subtotalCents: 5_400,
          totalCents: 5_400,
          createdAt: new Date(Date.now() - 60 * 60_000),
        },
      });
      await prismaControl.billItem.create({
        data: {
          tenantId,
          branchId: filial.branchId,
          billId: entrega,
          nameSnapshot: 'Entrega',
          quantity: 1,
          unitPriceCents: 5_400,
          totalCents: 5_400,
        },
      });
      const { service } = miniHarness({
        buscar: [
          {
            status: 200,
            body: { results: [pagamento({ id: '9970000001', reais: 54 })] },
          },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const view = await service.listInbox(filial.user, now);
      expect(view.items).toHaveLength(1);
      const [linha] = view.items;
      expect(linha.match.matchKind).toBe('EXACT_OPEN');
      expect(linha.match.autoCandidate).toBe(false);
      expect(linha.match.targets).toHaveLength(1);
      expect(linha.match.targets[0]).toMatchObject({
        billId: entrega,
        tableNumber: null,
        channel: 'DELIVERY',
        orderCode: 'D-104',
        requestedAt: null,
        freeCents: 5_400,
      });
    },
  );

  ti(
    '[S192] "Nao e de conta" pelo kernel HTTP real: recibo gravado, replay sem segunda auditoria, e o aviso so depois do commit',
    async () => {
      const filial = await novaFilial();
      const { service, controller, audit, realtime } = miniHarness({
        buscar: [
          {
            status: 200,
            body: { results: [pagamento({ id: '9980000001', reais: 21 })] },
          },
        ],
      });
      const now = agora();
      await service.syncInbox(filial, now);
      const { itemId } = (await service.listInbox(filial.user, now)).items[0];

      // No instante do aviso, outra conexao le o item: antes do commit ainda
      // veria OPEN.
      const vistoNoAviso: Array<Promise<string>> = [];
      realtime.emitToBranch.mockImplementation(() => {
        vistoNoAviso.push(
          prismaControl.cardMachineInboxItem
            .findFirstOrThrow({ where: { tenantId, id: itemId } })
            .then((item) => item.status),
        );
      });
      const interceptor = new HttpIdempotencyInterceptor(
        new IdempotencyService(prisma),
        new Reflector(),
      );
      const chave = randomUUID();
      const dto = { reason: 'NOT_A_BILL' as const, note: 'teste do garcom' };
      const pelaRota = () =>
        lastValueFrom(
          interceptor.intercept(
            contextoDaDispensa(filial.user, itemId, dto, chave),
            {
              handle: () =>
                defer(() =>
                  controller.dismissCardMachineInboxItem(
                    filial.user,
                    itemId,
                    dto,
                  ),
                ),
            },
          ),
        );
      const primeira = await pelaRota();
      expect(primeira).toMatchObject({ itemId, status: 'DISMISSED' });
      expect(vistoNoAviso.length).toBeGreaterThan(0);
      expect(await Promise.all(vistoNoAviso)).toEqual(
        vistoNoAviso.map(() => 'DISMISSED'),
      );
      const recibo = await prismaControl.idempotencyKey.findFirstOrThrow({
        where: { tenantId, key: chave },
      });
      expect(recibo.status).toBe('COMPLETED');

      // O F5 com a mesma chave: o mesmo desfecho, sem segunda dispensa.
      const replay = await pelaRota();
      expect(replay).toEqual(primeira);
      expect(
        audit.createWithin.mock.calls.filter(
          ([, entrada]) =>
            (entrada as { action: string }).action ===
            'payment.card_machine.dismissed',
        ),
      ).toHaveLength(1);
    },
  );

  ti(
    'GETS: o GET da caixa de entrada nao escreve nada e poe a passada na fila sem esperar',
    async () => {
      const filial = await novaFilial();
      await mesa(filial, '7', 5_400);
      const { service, controller, jobs } = miniHarness({
        buscar: [
          {
            status: 200,
            body: { results: [pagamento({ id: '9990000201', reais: 54 })] },
          },
        ],
        // O produtor nunca responde: o GET nao pode esperar por ele.
        enqueue: () => new Promise(() => undefined),
      });
      await service.syncInbox(filial, agora());

      type Delegado = Record<string, (...args: unknown[]) => unknown>;
      const escritas = [
        'create',
        'createMany',
        'update',
        'updateMany',
        'upsert',
        'delete',
        'deleteMany',
      ];
      const espioes = [
        prisma.cardMachineInboxItem,
        prisma.cardMachineInboxCursor,
        prisma.paymentCharge,
        prisma.externalPaymentRecord,
      ].flatMap((delegado) =>
        escritas.map((operacao) =>
          jest.spyOn(delegado as unknown as Delegado, operacao),
        ),
      );
      const antes = await prismaControl.cardMachineInboxCursor.findFirstOrThrow(
        {
          where: { tenantId, branchId: filial.branchId },
        },
      );
      try {
        const primeira = await controller.cardMachineInbox(filial.user);
        const segunda = await controller.cardMachineInbox(filial.user);
        expect(primeira.items).toHaveLength(1);
        expect(segunda.revision).toBe(primeira.revision);
        for (const espiao of espioes) expect(espiao).not.toHaveBeenCalled();
      } finally {
        for (const espiao of espioes) espiao.mockRestore();
      }
      const depoisDoGet =
        await prismaControl.cardMachineInboxCursor.findFirstOrThrow({
          where: { tenantId, branchId: filial.branchId },
        });
      expect(depoisDoGet.updatedAt).toEqual(antes.updatedAt);

      // Duas leituras, a passada da filial na fila com a chave da janela de 8 s.
      expect(jobs.enqueueCritical).toHaveBeenCalledTimes(2);
      const [nome, dados, opcoes] = jobs.enqueueCritical.mock
        .calls[0] as unknown as [
        string,
        Record<string, unknown>,
        { jobId: string },
      ];
      expect(nome).toBe(BackgroundJobName.CardMachineInboxSync);
      expect(dados).toMatchObject({
        schemaVersion: 2,
        source: 'on-demand',
        scope: { tenantId, branchId: filial.branchId },
      });
      expect(opcoes.jobId).toMatch(
        new RegExp(`^cmi-sync-${tenantId}-${filial.branchId}-\\d+$`),
      );
      expect(opcoes.jobId).not.toContain(':');
    },
  );
});

/** O codigo da recusa (HttpException do Nest), ou falha se nao recusou. */
async function codigoDaRecusa(promessa: Promise<unknown>): Promise<string> {
  const erro: unknown = await promessa.then(
    () => {
      throw new Error('esperava recusa e passou');
    },
    (error: unknown) => error,
  );
  return codigoDoErro(erro);
}

/** O corpo do 409 (HttpException do Nest). */
function respostaDoErro(erro: unknown): Record<string, unknown> {
  const resposta = (erro as { getResponse?: () => unknown }).getResponse?.();
  if (!resposta || typeof resposta !== 'object') throw erro;
  return resposta as Record<string, unknown>;
}

/**
 * O `ExecutionContext` que o Nest monta para
 * `POST /payments/card-machine/inbox/:itemId/dismiss`, com o HANDLER e a
 * CLASSE reais: e deles que o interceptor le a politica (`execution: 'http'`).
 */
function contextoDaDispensa(
  user: JwtPayload,
  itemId: string,
  body: unknown,
  idempotencyKey: string,
): ExecutionContext {
  const request = {
    method: 'POST',
    baseUrl: '/payments',
    route: { path: '/card-machine/inbox/:itemId/dismiss' },
    params: { itemId },
    query: {},
    body,
    user,
    header: (name: string) =>
      name.toLowerCase() === 'idempotency-key' ? idempotencyKey : undefined,
  };
  return {
    getType: () => 'http',
    // eslint-disable-next-line @typescript-eslint/unbound-method
    getHandler: () => PaymentsController.prototype.dismissCardMachineInboxItem,
    getClass: () => PaymentsController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function codigoDoErro(erro: unknown): string {
  const resposta = (erro as { getResponse?: () => unknown }).getResponse?.();
  const code = (resposta as { code?: unknown } | undefined)?.code;
  if (typeof code !== 'string') throw erro;
  return code;
}

/** Um pagamento aprovado de cartao como o Mercado Pago o devolve. */
function pagamento(input: {
  id: string;
  reais: number;
  kind?: 'credit' | 'debit';
  /** Quando o Mercado Pago aprovou; padrao: dois minutos atras. */
  minutosAtras?: number;
  externalReference?: string;
  description?: string;
}): Record<string, unknown> {
  const kind = input.kind ?? 'debit';
  const aprovado = new Date(
    Date.now() - (input.minutosAtras ?? 2) * 60_000,
  ).toISOString();
  return {
    id: Number(input.id),
    status: 'approved',
    status_detail: 'accredited',
    collector_id: Number(ACCOUNT_REF),
    live_mode: false,
    currency_id: 'BRL',
    transaction_amount: input.reais,
    date_created: aprovado,
    date_approved: aprovado,
    ...(input.externalReference
      ? { external_reference: input.externalReference }
      : {}),
    ...(input.description ? { description: input.description } : {}),
    payment_type_id: kind === 'debit' ? 'debit_card' : 'credit_card',
    payment_method_id: kind === 'debit' ? 'debmaster' : 'master',
    installments: 1,
    authorization_code: '654321',
    card: { last_four_digits: '4321', first_six_digits: '503143' },
    point_of_interaction: { type: 'POINT' },
    fee_details: [{ amount: 1.35 }],
    transaction_details: { net_received_amount: input.reais - 1.35 },
    money_release_date: '2026-10-17T00:00:00.000-03:00',
  };
}

// ---------------------------------------------------------------------------
// Fixture e stubs — mesmo padrao de card-machine-payment.integration.spec.ts.
// ---------------------------------------------------------------------------

async function seedTable(
  prisma: PrismaService,
  input: {
    tenantId: string;
    branchId: string;
    code: string;
    totalCents: number;
  },
) {
  const { tenantId, branchId, totalCents } = input;
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const billId = randomUUID();
  await prisma.restaurantTable.create({
    data: {
      id: tableId,
      tenantId,
      branchId,
      code: input.code,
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
      // Mesa aberta ha uma hora: antes de qualquer cartao destes testes.
      openedAt: new Date(Date.now() - 60 * 60_000),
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
      subtotalCents: totalCents,
      totalCents,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      nameSnapshot: 'Rodada unica',
      quantity: 1,
      unitPriceCents: totalCents,
      totalCents,
    },
  });
  return { tableId, tableSessionId, billId };
}

function billsService(
  prisma: PrismaService,
  settingsState: Record<string, unknown>,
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
      .mockImplementation(async (tenantId: string, branchId: string) => {
        const row = await prisma.branchSettings.findFirst({
          where: { tenantId, branchId },
          select: { allowPartialPayments: true },
        });
        return {
          ...settingsState,
          ...(row ? { allowPartialPayments: row.allowPartialPayments } : {}),
        };
      }),
    getBranchSettings: jest
      .fn()
      .mockImplementation(() => Promise.resolve({ ...settingsState })),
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
  const wallet = {
    holdWithin: jest.fn().mockResolvedValue(undefined),
    lockEntryForCompensation: jest.fn().mockResolvedValue(undefined),
  } as unknown as CashWalletService;
  return new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    wallet,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
  );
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
