import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  PaymentChargeRail,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import type {
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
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
import {
  MercadoPagoPixClient,
  type MercadoPagoCredential,
} from './mercadopago.client';
import { MercadoPagoPointClient } from './mercadopago-point.client';
import { PagSeguroClient } from './pagseguro.client';
import { PaymentChargesService } from './payment-charges.service';
import { PaymentsController } from './payments.controller';
import type {
  PixOnlineProvider,
  PixOnlineProviderRegistry,
} from './pix-online-provider.port';
import type {
  PointTerminalProvider,
  PointTerminalRegistry,
} from './point-terminal.port';
import { PaymentTerminalsService } from './payment-terminals.service';

jest.setTimeout(90_000);

/**
 * R$ 45,00. O valor nao e decorativo: e o exemplo que o cabecalho de
 * `point-terminal.port.ts` usa para nomear o defeito de unidade. Em centavos ele
 * e 4500; em reais, 45. Trocar as duas coisas cobra R$ 0,45 de uma conta de
 * R$ 45,00 (ou R$ 4.500,00 dela) e nao levanta excecao nenhuma — por isso o
 * numero escolhido aqui torna a confusao VISIVEL em qualquer assercao.
 */
const BILL_TOTAL_CENTS = 4_500;
const DEVICE_ID = 'GERTEC_MP35P__8701123456';
const INTENT_ID = 'intent-fake-0001';
const PAYMENT_ID = '9876543210';
const PIX_PAYMENT_ID = '1122334455';
const FAKE_TOKEN = 'TEST-token-fake-local-nunca-rede';

/**
 * PAY-TEF-001 — o trilho da MAQUININHA contra Postgres real, do toque do garcom
 * ate a linha no razao.
 *
 * O que separa este spec dos outros dois trilhos de `payments/`: aqui o cartao
 * esta PRESENTE. Nao ha QR esperando no celular de alguem nem token emitido por
 * um navegador — ha um aparelho fisico que acende, uma pessoa procurando o
 * cartao na carteira, e um desfecho que chega depois. As tres consequencias
 * estruturais disso estao escritas em `point-terminal.port.ts` e cada uma tem
 * caso proprio aqui: nao ha resposta sincrona, cancelar e uma corrida, e o valor
 * viaja em CENTAVOS num provedor cujo outro endpoint usa reais.
 *
 * CONTROLLER, SERVICO E KERNEL SAO OS REAIS. O unico dublê e o transporte HTTP
 * do provedor — nao existe maquininha nesta maquina, e `BLK-TEF-001` continua
 * bloqueando a evidencia de hardware. Trocar o servico por um dublê esconderia
 * exatamente a costura que este arquivo existe para exercitar: o recibo do
 * kernel devolve o mesmo `chargeId`, e e a fase 2 que decide entre criar uma
 * intencao e consultar a que ja existe.
 */
describe('Maquininha (Mercado Pago Point) — o cartao presente contra Postgres', () => {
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
        name: 'Terminal lifecycle tenant',
        slug: `terminal-lifecycle-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // Mesma ordem ditada por FKs RESTRICT do spec do Pix, com a maquininha
      // entrando antes da filial: `PaymentTerminal` aponta para `Branch`.
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.outboxEvent.deleteMany({ where: { tenantId } });
      await prismaControl.paymentCharge.deleteMany({ where: { tenantId } });
      await prismaControl.paymentTerminal.deleteMany({ where: { tenantId } });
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
   * O provedor inteiro montado com os clientes REAIS, e so o fio trocado.
   *
   * Os dois registries sao dubles porque tudo o que eles fazem e resolver a
   * credencial da filial (cofre, refresh de token) — nada disso e o que este
   * arquivo prova. Os CLIENTES sao os de producao, e e por isso que a assercao
   * de unidade la embaixo tem valor: o corpo que o teste inspeciona e o corpo
   * que sairia pelo fio.
   */
  function terminalHarness(
    script: ProviderScript,
    releaseOverrides: Record<string, string> = {},
  ) {
    const transport = new FakeMercadoPagoTransport(script);
    const credential: MercadoPagoCredential = {
      accessToken: FAKE_TOKEN,
      accountRef: '1234567890',
      environment: 'sandbox',
      notificationUrl: 'https://mawall.invalid/payments/webhooks/mercadopago',
    };
    const point = new MercadoPagoPointClient(credential, transport);
    const pix = new MercadoPagoPixClient(credential, transport);
    const pointRegistry: PointTerminalRegistry = {
      for: (): Promise<PointTerminalProvider> => Promise.resolve(point),
      availableFor: () => Promise.resolve(true),
    };
    const pixRegistry: PixOnlineProviderRegistry = {
      for: (): Promise<PixOnlineProvider> => Promise.resolve(pix),
      availableFor: () => Promise.resolve(true),
    };
    /*
     * O PagBank entra DESLIGADO (sem token). Ele e parametro posicional
     * obrigatorio do servico e nao tem papel nenhum neste trilho; um cliente
     * habilitado aqui abriria um caminho de consulta que este arquivo nao quer
     * exercitar e que mascararia uma resolucao de provedor errada.
     */
    const pagseguro = new PagSeguroClient(new ConfigService({}), transport);
    const charges = new PaymentChargesService(
      prisma,
      pagseguro,
      bills,
      harness.tenantContext,
      undefined,
      pixRegistry,
      undefined,
      pointRegistry,
    );
    const controller = new PaymentsController(
      charges,
      new IdempotencyService(prisma),
      undefined,
      {
        get: (key: string) =>
          ({
            NODE_ENV: 'test',
            TERMINAL_PAYMENTS: 'true',
            PUBLIC_PIX_ONLINE: 'true',
            PUBLIC_STORE_ENABLED: 'true',
            PUBLIC_STOREFRONT: 'true',
            ...releaseOverrides,
          })[key],
      } as never,
    );
    return { transport, charges, controller };
  }

  for (const configured of ['false', 'true']) {
    for (const kind of ['credit', 'debit'] as const) {
      ti(
        `produção bloqueia enum terminal ${kind} com flag ${configured} antes do journal`,
        async () => {
          const fixture = await seedRequestedBillComMaquininha();
          const { transport, controller } = terminalHarness(
            { criarIntencao: [intencaoCriada()] },
            { NODE_ENV: 'production', TERMINAL_PAYMENTS: configured },
          );
          const key = `terminal-production-gate-${randomUUID()}`;
          await expect(
            controller.createTerminalCharge(
              fixture.user,
              fixture.billId,
              { amountCents: BILL_TOTAL_CENTS, kind },
              key,
            ),
          ).rejects.toThrow('Cartao na maquininha indisponivel');
          expect(transport.calls).toHaveLength(0);
          expect(
            await chargesOf(fixture.tenantId, fixture.billId),
          ).toHaveLength(0);
          expect(
            await prismaControl.idempotencyKey.count({
              where: { tenantId: fixture.tenantId, key },
            }),
          ).toBe(0);
          expect(
            await prismaControl.externalPaymentRecord.count({
              where: { tenantId: fixture.tenantId },
            }),
          ).toBe(0);
        },
      );
    }
  }

  async function seedRequestedBillComMaquininha(options?: {
    acceptsRemoteOrders?: boolean;
    pareada?: boolean;
  }) {
    const fixture = await seedOccupiedTable(prismaControl, tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);
    const requested = await bills.requestPayment(user, fixture.billId, {});
    expect(requested.status).toBe(BillStatus.PAYMENT_REQUESTED);
    if (options?.pareada !== false) {
      await prismaControl.paymentTerminal.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          provider: 'mercadopago',
          deviceId: DEVICE_ID,
          label: 'Salao',
          acceptsRemoteOrders: options?.acceptsRemoteOrders ?? true,
          active: true,
        },
      });
    }
    return { ...fixture, user };
  }

  function paymentsOf(scopedTenantId: string, billId: string) {
    return prismaControl.externalPaymentRecord.findMany({
      where: { tenantId: scopedTenantId, billId },
    });
  }

  function chargesOf(scopedTenantId: string, billId: string) {
    return prismaControl.paymentCharge.findMany({
      where: { tenantId: scopedTenantId, billId },
    });
  }

  /**
   * CASO 1 — a fase 1 nao fala com a rede, e a linha ja sabe qual aparelho.
   *
   * Se a escolha do aparelho ou a chamada ao provedor migrarem para dentro da
   * transacao, nenhum outro teste fica vermelho: o defeito e que a conexao do
   * Postgres e a trava da comanda ficam presas pelo tempo do timeout do
   * provedor, em TODA cobranca, e isso so aparece na hora do rush como pool
   * esgotado. E gravar `terminalDeviceId` DEPOIS da fase 1 seria pior ainda —
   * entre uma fase e outra alguem troca a maquininha ativa da filial (bateria,
   * sinal, fim de turno), a ordem sairia para um aparelho e a linha apontaria
   * para outro, e cancelar exige o par (aparelho, intencao) que a linha nao
   * teria.
   */
  ti(
    'fase 1: a linha nasce PENDING com aparelho e trilho gravados, sem uma unica chamada ao provedor',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { transport, charges } = terminalHarness({});

      const { chargeId } = await prisma.$transaction((tx) =>
        charges.reserveTerminalChargeWithin(tx, fixture.user, fixture.billId, {
          amountCents: BILL_TOTAL_CENTS,
          kind: 'debit',
        }),
      );

      expect(transport.calls).toHaveLength(0);

      const linhas = await chargesOf(fixture.tenantId, fixture.billId);
      expect(linhas).toHaveLength(1);
      expect(linhas[0].id).toBe(chargeId);
      expect(linhas[0].status).toBe('PENDING');
      expect(linhas[0].rail).toBe(PaymentChargeRail.TERMINAL);
      expect(linhas[0].terminalDeviceId).toBe(DEVICE_ID);
      expect(linhas[0].terminalKind).toBe('debit');
      // A intencao ainda NAO existe: quem a cria e a fase 2, depois do commit.
      expect(linhas[0].terminalIntentId).toBeNull();
    },
  );

  /**
   * CASO 1-B — a cobranca EM CONTESTACAO segura a maquininha (02/09/2026).
   *
   * A busca de "cobranca ativa deste alvo" nasceu lendo PENDING/PAID, os
   * unicos estados vivos que existiam. O chargeback trouxe DISPUTED: o cliente
   * contestou e o dinheiro CONTINUA retido no provedor ate a disputa terminar
   * — pode voltar inteiro para a casa. Sem DISPUTED na lista, o garcom acendia
   * a maquininha por cima de um saldo que ja tinha sido pago uma vez; se a
   * casa ganhasse a disputa, ela teria recebido duas.
   *
   * CHARGED_BACK e outra coisa e continua FORA da lista de proposito: la o
   * desfecho veio, o dinheiro saiu e o razao ja recebeu o estorno forcado — o
   * saldo devido voltou a existir, e cobrar de novo e o certo.
   */
  ti(
    'cobranca DISPUTED no mesmo saldo recusa acender a maquininha, e nenhuma linha nova nasce',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { transport, charges } = terminalHarness({});
      await prismaControl.paymentCharge.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          billId: fixture.billId,
          provider: 'mercadopago',
          providerChargeId: `MP-${randomUUID()}`,
          environment: 'sandbox',
          amountCents: BILL_TOTAL_CENTS,
          status: 'DISPUTED',
          paidAt: new Date(),
          disputedAt: new Date(),
          disputeDetail: 'in_mediation/pending_review_manual',
          createdBy: fixture.user.sub,
          expiresAt: new Date(Date.now() - 60_000),
        },
      });

      await expect(
        prisma.$transaction((tx) =>
          charges.reserveTerminalChargeWithin(
            tx,
            fixture.user,
            fixture.billId,
            { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
          ),
        ),
      ).rejects.toThrow(/contesta/i);

      expect(transport.calls).toHaveLength(0);
      const linhas = await chargesOf(fixture.tenantId, fixture.billId);
      expect(linhas).toHaveLength(1);
      expect(linhas[0].status).toBe('DISPUTED');
    },
  );

  /**
   * CASO 2 — a fase 2 recusa partir de dentro de uma transacao aberta.
   *
   * A regra "banco primeiro, provedor depois do commit" so vivia em comentario
   * ate `hasAmbientTransaction` existir. Um refactor que mova a fase 2 para
   * dentro do handler do kernel nao quebra nenhum teste de comportamento — a
   * cobranca continua nascendo, a maquininha continua acendendo — e entrega em
   * producao um sistema que segura conexao de Postgres esperando uma pessoa
   * achar o cartao na carteira. Este caso transforma a regra em assercao, e o
   * erro nomeia a fase errada em vez de deixar a producao explicar.
   */
  ti(
    'fase 2 dentro de transacao: recusa nomeada, e nada sai para o aparelho',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { transport, charges } = terminalHarness({
        criarIntencao: [intencaoCriada()],
      });

      const { chargeId } = await prisma.$transaction((tx) =>
        charges.reserveTerminalChargeWithin(tx, fixture.user, fixture.billId, {
          amountCents: BILL_TOTAL_CENTS,
          kind: 'credit',
        }),
      );

      await expect(
        prisma.$transaction((tx) =>
          prisma.runWithTransaction(tx, () =>
            charges.sendTerminalIntent(fixture.user, chargeId),
          ),
        ),
      ).rejects.toThrow('PAYMENT_TERMINAL_INTENT_INSIDE_TRANSACTION');

      expect(transport.callsTo('criarIntencao')).toHaveLength(0);
    },
  );

  /**
   * CASO 3 — O DUPLO TOQUE ACENDE A MAQUININHA UMA VEZ SO.
   *
   * Este e o defeito que o cliente descobre encostando o cartao duas vezes. O
   * garcom toca "Debito", a tela demora, ele toca de novo; sem esta
   * convergencia nascem duas intencoes para a mesma conta, a maquininha pede o
   * cartao pela segunda vez, e o cliente encosta achando que a primeira falhou.
   * Sao duas cobrancas REAIS, e ele so descobre no extrato — dias depois, longe
   * do restaurante, sem ninguem para explicar.
   *
   * E a prova PELA ROTA e obrigatoria aqui: a convergencia mora na costura
   * entre o recibo do kernel (que devolve o mesmo `chargeId` no replay) e a
   * fase 2 (que consulta em vez de criar quando ja ha `terminalIntentId`).
   * Chamar o servico direto pula a metade que decide. E o escopo que o kernel
   * grava e PARTICIONADO por filial — foi uma divergencia entre o nome
   * declarado e o nome gravado que matou 100% dos recebimentos do garcom em
   * producao, com a suite inteira verde.
   */
  ti(
    'rota da cobranca: recibo com escopo particionado, e o duplo toque cria UMA intencao',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { transport, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
        consultarIntencao: [intencaoEm('ON_TERMINAL')],
      });
      const idempotencyKey = `terminal-charge-${randomUUID()}`;

      const criada = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
        idempotencyKey,
      );
      // O POST devolve "a maquininha recebeu", e NUNCA "o cliente pagou".
      expect(criada.state).toBe('OPEN');
      expect(criada.settled).toBe(false);
      expect(criada.amountCents).toBe(BILL_TOTAL_CENTS);
      expect(criada.kind).toBe('debit');

      const journal = await prismaControl.idempotencyKey.findFirst({
        where: {
          tenantId: fixture.tenantId,
          scope: `branch:${fixture.branchId}:payment.terminal-charge.create`,
          key: idempotencyKey,
        },
      });
      expect(journal?.status).toBe('COMPLETED');
      expect(journal?.resourceType).toBe('PaymentCharge');

      const replay = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
        idempotencyKey,
      );
      expect(replay.chargeId).toBe(criada.chargeId);

      // UMA intencao no provedor. A segunda chamada CONSULTOU a que existe em
      // vez de criar outra — e e a contagem, e nao o retorno igual, que prova
      // que o aparelho acendeu uma vez so.
      expect(transport.callsTo('criarIntencao')).toHaveLength(1);
      expect(transport.callsTo('consultarIntencao')).toHaveLength(1);
      expect(await chargesOf(fixture.tenantId, fixture.billId)).toHaveLength(1);
    },
  );

  /**
   * CASO 4a — DEBITO aprovado vira UM lancamento, pelo valor exato, no metodo
   * do trilho certo.
   *
   * Debito e credito liquidam em prazos diferentes (D+1 contra D+30, ou por
   * parcela) e tem MDR diferente. Se o razao recebesse `CARD_TERMINAL_CREDIT`
   * numa venda no debito, nada ficaria vermelho: o fechamento do mes somaria
   * dinheiro que ja esta na conta com dinheiro que o gateway ainda deve, e a
   * unica pessoa a descobrir seria quem tentasse casar o relatorio com o
   * extrato — no mes seguinte, sem entender por que a conta nao fecha.
   *
   * A contagem de UM lancamento e a outra metade: `refreshTerminalCharge` e o
   * poll da tela e roda varias vezes por segundo enquanto o cliente esta com o
   * cartao na mao. Dois polls concorrentes que virassem dois lancamentos
   * fechariam a conta com o dobro do valor.
   */
  ti(
    'FINISHED no debito: um lancamento, por centavo, como CARD_TERMINAL_DEBIT',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { charges, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
        consultarIntencao: [intencaoConcluida('debit')],
        consultarPagamento: [pagamentoAprovado()],
      });

      const criada = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
        `terminal-charge-${randomUUID()}`,
      );

      // Dois polls CONCORRENTES, como a tela do garcom faz.
      await Promise.all([
        charges.refreshTerminalCharge(fixture.user, criada.chargeId),
        charges.refreshTerminalCharge(fixture.user, criada.chargeId),
      ]);

      const lancamentos = await paymentsOf(fixture.tenantId, fixture.billId);
      expect(lancamentos).toHaveLength(1);
      expect(lancamentos[0].amountCents).toBe(BILL_TOTAL_CENTS);
      expect(lancamentos[0].method).toBe('CARD_TERMINAL_DEBIT');

      const liquidada = await charges.getCharge(fixture.user, criada.chargeId);
      expect(liquidada.status).toBe('SETTLED');

      const bill = await bills.findOne(fixture.user, fixture.billId);
      expect(bill.paidCents).toBe(BILL_TOTAL_CENTS);
      expect(bill.status).toBe(BillStatus.PAID);
    },
  );

  /**
   * CASO 4b — o mesmo desfecho no CREDITO cai no OUTRO metodo.
   *
   * Sem este par, um mapeamento constante (`CARD_TERMINAL_DEBIT` cravado, ou o
   * contrario) passaria verde no caso acima. A separacao so e provada quando as
   * duas direcoes existem.
   */
  ti(
    'FINISHED no credito parcelado: um lancamento como CARD_TERMINAL_CREDIT',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { transport, charges, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
        consultarIntencao: [intencaoConcluida('credit')],
        consultarPagamento: [pagamentoAprovado()],
      });

      const criada = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'credit', installments: 3 },
        `terminal-charge-${randomUUID()}`,
      );
      expect(criada.kind).toBe('credit');
      expect(criada.installments).toBe(3);

      // O parcelamento viaja para o aparelho, e os juros ficam com a LOJA: se
      // fossem do comprador, o valor que ele aceita na maquininha seria outro,
      // diferente do que esta na comanda, e o fechamento nao bateria.
      const corpo = corpoDe(transport.callsTo('criarIntencao')[0]);
      expect(corpo.payment).toMatchObject({
        type: 'credit_card',
        installments: 3,
        installments_cost: 'seller',
      });

      await charges.refreshTerminalCharge(fixture.user, criada.chargeId);

      const lancamentos = await paymentsOf(fixture.tenantId, fixture.billId);
      expect(lancamentos).toHaveLength(1);
      expect(lancamentos[0].amountCents).toBe(BILL_TOTAL_CENTS);
      expect(lancamentos[0].method).toBe('CARD_TERMINAL_CREDIT');
    },
  );

  /**
   * CASO 5a — cancelamento confirmado fecha a linha e devolve a conta.
   *
   * O fechamento nao e cosmetico: enquanto a cobranca estiver PENDING, o
   * garcom nao consegue nem passar de novo nem anotar o pagamento a mao — a
   * guarda de "uma cobranca viva por alvo" o impede. Uma linha que nao fecha ao
   * cancelar deixa a mesa travada ate a expiracao.
   */
  ti(
    'cancelamento CANCELED: a linha fecha e a conta volta a poder ser cobrada',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { charges, controller } = terminalHarness({
        criarIntencao: [intencaoCriada(), intencaoCriada()],
        cancelarIntencao: [{ status: 200, body: {} }],
      });

      const criada = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
        `terminal-charge-${randomUUID()}`,
      );

      const cancelada = await charges.cancelTerminalCharge(
        fixture.user,
        criada.chargeId,
      );
      expect(cancelada.verdict).toBe('CANCELED');
      expect(cancelada.state).toBe('CANCELED');

      const linha = await charges.getCharge(fixture.user, criada.chargeId);
      expect(linha.status).toBe('CANCELLED');
      expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(
        0,
      );

      // A conta destravou: uma nova cobranca nasce em vez de bater no conflito.
      const outra = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'credit' },
        `terminal-charge-${randomUUID()}`,
      );
      expect(outra.chargeId).not.toBe(criada.chargeId);
    },
  );

  /**
   * CASO 5b — `ALREADY_PAID` NAO REABRE A CONTA: LIQUIDA.
   *
   * O caso mais importante deste arquivo. O garcom toca "cancelar" no mesmo
   * segundo em que o cliente encosta o cartao, e o provedor responde 409: tarde
   * demais, ja processei.
   *
   * Tratar isso como falha de cancelamento — ou, pior, como cancelamento
   * bem-sucedido — reabre uma conta que TEM dinheiro dentro. O resultado e o
   * pior estado que este modulo consegue produzir: dinheiro na conta Mercado
   * Pago do lojista sem cobranca correspondente no sistema. Nao ha alarme para
   * isso, nao ha divergencia de gaveta, nao ha cliente reclamando — ninguem
   * procura o que nao esta registrado em lugar nenhum. E o garcom, vendo a
   * conta aberta, cobra de novo.
   */
  ti(
    'cancelamento ALREADY_PAID: perdemos a corrida e a cobranca LIQUIDA em vez de reabrir',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { charges, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
        // 409 e o provedor dizendo "ja processei". E informacao, nao falha.
        cancelarIntencao: [{ status: 409, body: { error: 'already_paid' } }],
        consultarIntencao: [intencaoConcluida('debit')],
        consultarPagamento: [pagamentoAprovado()],
      });

      const criada = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
        `terminal-charge-${randomUUID()}`,
      );

      const resultado = await charges.cancelTerminalCharge(
        fixture.user,
        criada.chargeId,
      );
      expect(resultado.verdict).toBe('ALREADY_PAID');

      const linha = await charges.getCharge(fixture.user, criada.chargeId);
      expect(linha.status).toBe('SETTLED');
      expect(linha.status).not.toBe('CANCELLED');

      const lancamentos = await paymentsOf(fixture.tenantId, fixture.billId);
      expect(lancamentos).toHaveLength(1);
      expect(lancamentos[0].amountCents).toBe(BILL_TOTAL_CENTS);
      expect(lancamentos[0].method).toBe('CARD_TERMINAL_DEBIT');

      const bill = await bills.findOne(fixture.user, fixture.billId);
      expect(bill.paidCents).toBe(BILL_TOTAL_CENTS);
      expect(bill.status).toBe(BillStatus.PAID);
    },
  );

  /**
   * CASO 5c — `UNKNOWN` nao afirma nada, e a linha continua ABERTA.
   *
   * A conexao caiu no meio do cancelamento; o provedor pode ter cancelado, pode
   * ter capturado. Fechar a linha aqui escolheria entre duas mentiras, e a
   * mentira "cancelado" e a cara: se o cliente tiver pago, ela produz o mesmo
   * dinheiro-sem-cobranca do caso acima. Aberta, o proximo poll (ou a varredura)
   * converge para a verdade sozinho.
   */
  ti(
    'cancelamento UNKNOWN: a cobranca continua PENDING e nada e afirmado',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { charges, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
        cancelarIntencao: [{ kind: 'connection-drop' }],
      });

      const criada = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
        `terminal-charge-${randomUUID()}`,
      );

      const resultado = await charges.cancelTerminalCharge(
        fixture.user,
        criada.chargeId,
      );
      expect(resultado.verdict).toBe('UNKNOWN');

      const linha = await charges.getCharge(fixture.user, criada.chargeId);
      expect(linha.status).toBe('PENDING');
      expect(linha.settleError).toBeNull();
      expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(
        0,
      );
    },
  );

  /**
   * CASO 5d — CANCELAR O QUE JA FOI PAGO NAO E "CANCELADO".
   *
   * A cobranca ja liquidou (o poll anterior converteu a intencao em pagamento e
   * a comanda ja tem o lancamento). O garcom, que nao viu a tela atualizar,
   * toca "cancelar".
   *
   * O bloco de saida antecipada devolvia `CANCELED` para QUALQUER linha que nao
   * estivesse PENDING — inclusive PAID e SETTLED. `CANCELED` chega na tela como
   * "cancelado, nada foi debitado", e dizer isso de uma venda que ja creditou a
   * filial e o desfecho errado: o garcom libera o pedido e cobra de novo, ou
   * solta a mesa sem baixar a comanda. Nada fica vermelho, porque a tela deu o
   * assunto por resolvido.
   *
   * As DUAS afirmacoes deste caso importam. O veredito tem de ser
   * `ALREADY_PAID` — o mesmo que a corrida perdida do 5b, porque o que
   * aconteceu e o mesmo e so o momento em que soubemos e diferente. E o
   * provedor NAO pode ser chamado: `cancelarIntencao` fica sem roteiro de
   * proposito, entao qualquer tentativa de mandar cancelar um pagamento
   * concluido estoura aqui em vez de sair pela rede.
   */
  ti(
    'cancelar cobranca ja liquidada: ALREADY_PAID, e o aparelho nao e tocado',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { charges, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
        consultarIntencao: [intencaoConcluida('debit')],
        consultarPagamento: [pagamentoAprovado()],
      });

      const criada = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
        `terminal-charge-${randomUUID()}`,
      );

      await charges.refreshTerminalCharge(fixture.user, criada.chargeId);
      const liquidada = await charges.getCharge(fixture.user, criada.chargeId);
      expect(liquidada.status).toBe('SETTLED');

      const resultado = await charges.cancelTerminalCharge(
        fixture.user,
        criada.chargeId,
      );
      expect(resultado.verdict).toBe('ALREADY_PAID');
      expect(resultado.verdict).not.toBe('CANCELED');

      // A linha nao se mexeu e o dinheiro continua lancado: cancelar o que ja
      // foi pago nao pode desfazer nada.
      const depois = await charges.getCharge(fixture.user, criada.chargeId);
      expect(depois.status).toBe('SETTLED');
      const lancamentos = await paymentsOf(fixture.tenantId, fixture.billId);
      expect(lancamentos).toHaveLength(1);
      expect(lancamentos[0].amountCents).toBe(BILL_TOTAL_CENTS);
    },
  );

  /**
   * CASO 6 — DEBITO NAO PARCELA, e a recusa e explicita.
   *
   * Normalizar `installments: 3` para 1 em silencio seria a alternativa
   * tentadora, e ela mente duas vezes: o provedor cobra a vista, a comanda
   * guarda "3x", e o relatorio afirma um parcelamento que nunca existiu. Uma
   * mentira sem ninguem para corrigi-la, porque nada fica vermelho.
   *
   * E a recusa tem de acontecer ANTES de a linha nascer: uma cobranca criada e
   * depois recusada deixaria a conta travada por uma escolha invalida.
   */
  ti(
    'debito com parcelamento: recusado, nao normalizado — e nenhuma linha nasce',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { transport, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
      });

      await expect(
        controller.createTerminalCharge(
          fixture.user,
          fixture.billId,
          { amountCents: BILL_TOTAL_CENTS, kind: 'debit', installments: 3 },
          `terminal-charge-${randomUUID()}`,
        ),
      ).rejects.toThrow('Debito nao aceita parcelamento.');

      expect(transport.calls).toHaveLength(0);
      expect(await chargesOf(fixture.tenantId, fixture.billId)).toHaveLength(0);
    },
  );

  /**
   * CASO 7 — UMA COBRANCA VIVA POR ALVO, atravessando trilhos.
   *
   * O QR de Pix na mesa e a maquininha sao duas formas de pagar A MESMA COISA.
   * Com as duas abertas, o cliente le o QR com o celular enquanto o cartao esta
   * na maquininha; as duas capturam, a conta recebe o dobro, e a devolucao vira
   * um estorno manual que alguem precisa descobrir primeiro. A guarda nao pode
   * filtrar por trilho — filtrar seria exatamente o defeito.
   */
  ti(
    'com um Pix vivo para o mesmo saldo, cobrar na maquininha e recusado',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { transport, charges, controller } = terminalHarness({
        criarPagamento: [pixCriado()],
        criarIntencao: [intencaoCriada()],
      });

      const pix = await charges.createPixCharge(fixture.user, fixture.billId, {
        amountCents: BILL_TOTAL_CENTS,
      });
      expect(pix.rail).toBe(PaymentChargeRail.PIX);
      expect(pix.status).toBe('PENDING');

      await expect(
        controller.createTerminalCharge(
          fixture.user,
          fixture.billId,
          { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
          `terminal-charge-${randomUUID()}`,
        ),
      ).rejects.toThrow('outra forma de pagamento');

      expect(transport.callsTo('criarIntencao')).toHaveLength(0);
      expect(await chargesOf(fixture.tenantId, fixture.billId)).toHaveLength(1);
    },
  );

  /**
   * CASO 6b — O MESMO APARELHO EM DOIS DONOS, e o ramo que respondia por isso
   * estava MORTO.
   *
   * A consulta que pergunta "esta maquininha ja pertence a alguem?" omitia
   * `tenantId` de proposito — filtrada por dono, ela responderia sempre "nao".
   * So que o guarda de tenant INJETA o tenant ativo no `where`, entao a omissao
   * nao sobrevivia: a consulta voltava escopada na filial atual, `existente`
   * nunca era de outro dono, e a recusa `TERMINAL_CLAIMED_ELSEWHERE` nunca
   * acontecia.
   *
   * O indice unico ainda barrava o pareamento duplo, entao a SEGURANCA nunca
   * dependeu deste ramo. O que se perdia era a FRASE: em vez de "esta
   * maquininha ja esta pareada com outro estabelecimento", o lojista via um erro
   * de banco. E o cenario nao e exotico — e um aparelho devolvido e realocado
   * sem ninguem desparear.
   *
   * Este caso precisa de DOIS tenants porque a regra e sobre a fronteira entre
   * eles. Um caso de um tenant so nao consegue distinguir "recusou porque e de
   * outro" de "nao achou nada".
   */
  ti(
    'parear maquininha que ja pertence a outro estabelecimento recusa com codigo proprio',
    async () => {
      // A casa de cima, que ja tem o aparelho pareado.
      await seedRequestedBillComMaquininha();

      // A casa vizinha, com o MESMO aparelho na mao.
      const vizinho = randomUUID();
      await harness.createTenant(prismaControl, {
        data: {
          id: vizinho,
          name: 'Casa vizinha',
          slug: `vizinha-${randomUUID()}`,
        },
      });
      const fixtureVizinha = await harness.runInTenant(vizinho, () =>
        seedOccupiedTable(prismaControl, vizinho),
      );

      const aparelho = {
        provider: 'mercadopago',
        environment: 'sandbox' as const,
        accountRef: '1234567890',
        listDevices: () => Promise.resolve([]),
        enableRemoteOrders: jest.fn().mockResolvedValue(undefined),
      };
      const terminais = new PaymentTerminalsService(
        prisma,
        {
          for: () => Promise.resolve(aparelho as never),
          availableFor: () => Promise.resolve(true),
        },
        harness.tenantContext,
      );

      await expect(
        harness.runInTenant(vizinho, () =>
          terminais.pair(actor(vizinho, fixtureVizinha.branchId), {
            deviceId: DEVICE_ID,
            label: 'Balcao',
          }),
        ),
      ).rejects.toMatchObject({
        response: { code: 'TERMINAL_CLAIMED_ELSEWHERE' },
      });

      // A casa de cima continua com o aparelho dela, intacto: a recusa da
      // vizinha nao desativou nem moveu nada do outro lado.
      const daCasaDeCima = await prismaControl.paymentTerminal.findMany({
        where: { tenantId, deviceId: DEVICE_ID },
        select: { tenantId: true, active: true },
      });
      expect(daCasaDeCima).toEqual([{ tenantId, active: true }]);
    },
  );

  /**
   * CASO 7b — O MESMO ATRAVESSAMENTO, NA DIRECAO CONTRARIA.
   *
   * O CASO 7 acima prova Pix vivo -> maquininha recusada. A volta parecia
   * coberta pela mesma guarda e NAO estava: `createPixCharge` procurava
   * "cobranca ativa deste alvo" sem olhar o trilho e, achando a linha da
   * maquininha, DEVOLVIA O ID DELA como se fosse uma cobranca de Pix.
   *
   * O estrago nao e um erro na tela, e pior: a intencao continua viva no
   * aparelho pedindo o cartao enquanto um QR e pendurado na MESMA linha. O
   * cliente pode pagar pelos dois. A linha liquida uma vez so — o outro
   * pagamento entra na conta do lojista sem lancamento nenhum no razao, e so
   * aparece no extrato do Mercado Pago semanas depois.
   *
   * `CARD` e `TERMINAL` ja faziam esta pergunta. O Pix era o unico que nao
   * fazia, porque ele existia antes de haver um segundo trilho.
   */
  ti(
    'com uma maquininha viva para o mesmo saldo, cobrar Pix e recusado',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { transport, charges, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
        criarPagamento: [pixCriado()],
      });

      const criada = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
        `terminal-charge-${randomUUID()}`,
      );

      await expect(
        charges.createPixCharge(fixture.user, fixture.billId, {
          amountCents: BILL_TOTAL_CENTS,
        }),
      ).rejects.toThrow('outra forma de pagamento');

      // Nenhum QR nasceu, e a intencao da maquininha continua exatamente como
      // estava: uma linha, um `criarIntencao`, nenhum cancelamento colateral.
      expect(transport.callsTo('criarPagamento')).toHaveLength(0);
      expect(transport.callsTo('cancelarIntencao')).toHaveLength(0);
      const linhas = await chargesOf(fixture.tenantId, fixture.billId);
      expect(linhas).toHaveLength(1);
      expect(linhas[0]).toMatchObject({
        id: criada.chargeId,
        rail: PaymentChargeRail.TERMINAL,
        status: 'PENDING',
      });
    },
  );

  /**
   * CASO 7c — MESMO VALOR NAO E MESMA COBRANCA: falta o MEIO.
   *
   * O reaproveitamento da maquininha conferia so o VALOR. Debito e credito sao
   * lancamentos diferentes no razao (D+1 sem MDR contra D+30 com MDR) e sao
   * transacoes diferentes no aparelho. Sem esta guarda, o garcom que toca
   * "Debito", desiste e toca "Credito 3x" pelo mesmo valor recebe de volta o id
   * da intencao de DEBITO: o aparelho segue pedindo debito a vista, o cliente
   * aceita, e o dono procura a venda no extrato de credito parcelado.
   */
  ti(
    'trocar debito por credito no mesmo saldo e recusado, e nao reaproveitado',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { transport, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
      });

      await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
        `terminal-charge-${randomUUID()}`,
      );

      await expect(
        controller.createTerminalCharge(
          fixture.user,
          fixture.billId,
          { amountCents: BILL_TOTAL_CENTS, kind: 'credit', installments: 3 },
          `terminal-charge-${randomUUID()}`,
        ),
      ).rejects.toThrow('Cancele-a antes de trocar');

      expect(transport.callsTo('criarIntencao')).toHaveLength(1);
      const linhas = await chargesOf(fixture.tenantId, fixture.billId);
      expect(linhas).toHaveLength(1);
      expect(linhas[0]).toMatchObject({
        rail: PaymentChargeRail.TERMINAL,
        terminalKind: 'debit',
        installments: 1,
      });
    },
  );

  /**
   * CASO 8a — filial sem maquininha pareada recusa com codigo proprio.
   *
   * O `code` e o `reason` nao sao enfeite de log: e por eles que a tela escolhe
   * entre "pareie uma maquininha em Configuracoes" e "a maquininha esta em modo
   * autonomo". Um 500 generico deixaria o garcom parado ao lado da mesa sem
   * saber se tenta de novo, se chama o gerente ou se cobra de outro jeito.
   *
   * E NENHUMA LINHA PODE NASCER: uma cobranca PENDING que nunca vai acender
   * aparelho nenhum trava a conta ate expirar, e o unico sintoma e o garcom nao
   * conseguindo cobrar.
   */
  ti(
    'sem maquininha pareada: 503 com code e reason, e nenhuma linha criada',
    async () => {
      const fixture = await seedRequestedBillComMaquininha({ pareada: false });
      const { transport, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
      });

      await expect(
        controller.createTerminalCharge(
          fixture.user,
          fixture.billId,
          { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
          `terminal-charge-${randomUUID()}`,
        ),
      ).rejects.toMatchObject({
        status: 503,
        response: {
          code: 'POINT_TERMINAL_UNAVAILABLE',
          reason: 'NO_TERMINAL_PAIRED',
        },
      });

      expect(transport.calls).toHaveLength(0);
      expect(await chargesOf(fixture.tenantId, fixture.billId)).toHaveLength(0);
    },
  );

  /**
   * CASO 8b — maquininha em MODO AUTONOMO tambem recusa, e com razao propria.
   *
   * Este e o pior sintoma que este trilho consegue produzir sem esta guarda: o
   * aparelho pareado IGNORA ordens da rede, e ignora em SILENCIO. O garcom toca
   * "Debito", a cobranca nasce, a ordem sai, e nada acontece na maquininha —
   * sem erro, sem tela vermelha, com um cliente esperando. A recusa antecipada
   * troca isso por uma frase que diz o que fazer.
   */
  ti(
    'maquininha em modo autonomo: 503 TERMINAL_NOT_ACCEPTING, e nenhuma linha criada',
    async () => {
      const fixture = await seedRequestedBillComMaquininha({
        acceptsRemoteOrders: false,
      });
      const { transport, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
      });

      await expect(
        controller.createTerminalCharge(
          fixture.user,
          fixture.billId,
          { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
          `terminal-charge-${randomUUID()}`,
        ),
      ).rejects.toMatchObject({
        status: 503,
        response: {
          code: 'POINT_TERMINAL_UNAVAILABLE',
          reason: 'TERMINAL_NOT_ACCEPTING',
        },
      });

      expect(transport.calls).toHaveLength(0);
      expect(await chargesOf(fixture.tenantId, fixture.billId)).toHaveLength(0);
    },
  );

  /**
   * CASO 9 — A UNIDADE. O corpo que sai para a maquininha leva CENTAVOS
   * INTEIROS, e o mesmo provedor usa REAIS no outro endpoint.
   *
   * Esta e a assercao que nenhum outro teste pode fazer por este arquivo, e o
   * defeito que ela impede nao produz excecao nenhuma: `amountCents / 100` numa
   * conta de R$ 45,00 cobra R$ 0,45 e so aparece no fechamento do mes;
   * `amountCents * 100` cobra R$ 4.500,00 e aparece na cara do cliente. Nos dois
   * casos o codigo roda, a intencao e aceita e a maquininha acende.
   *
   * O caso prova as DUAS unidades na mesma passagem, porque e a coexistencia
   * delas que torna o erro provavel: o corpo da intencao diz `4500`, a consulta
   * do PAGAMENTO responde `45`, e o razao recebe 4500. Um `/100` a mais em
   * qualquer uma das pontas derruba uma destas tres assercoes.
   */
  ti(
    'unidade: a intencao viaja em centavos inteiros; o pagamento, em reais — e o razao recebe centavos',
    async () => {
      const fixture = await seedRequestedBillComMaquininha();
      const { transport, charges, controller } = terminalHarness({
        criarIntencao: [intencaoCriada()],
        consultarIntencao: [intencaoConcluida('debit')],
        consultarPagamento: [pagamentoAprovado()],
      });

      const criada = await controller.createTerminalCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, kind: 'debit' },
        `terminal-charge-${randomUUID()}`,
      );

      const intencao = transport.callsTo('criarIntencao');
      expect(intencao).toHaveLength(1);
      const corpo = corpoDe(intencao[0]);
      expect(corpo.amount).toBe(BILL_TOTAL_CENTS);
      expect(Number.isInteger(corpo.amount)).toBe(true);
      // As duas confusoes possiveis, nomeadas: R$ 45,00 e 4500 aqui, e nunca 45
      // (reais no lugar de centavos) nem 450000 (centavos convertidos de novo).
      expect(corpo.amount).not.toBe(BILL_TOTAL_CENTS / 100);
      expect(corpo.amount).not.toBe(BILL_TOTAL_CENTS * 100);
      // A chave de idempotencia do provedor e o proprio id da cobranca: e ela
      // que faz uma retentativa de rede reencontrar a intencao em vez de acender
      // o aparelho de novo.
      expect(intencao[0].headers?.['X-Idempotency-Key']).toBe(criada.chargeId);

      await charges.refreshTerminalCharge(fixture.user, criada.chargeId);

      // O MESMO provedor, o outro endpoint, a outra unidade: `/v1/payments`
      // respondeu `transaction_amount: 45`, e o razao recebeu 4500.
      const pagamento = corpoDaResposta(pagamentoAprovado());
      expect(pagamento.transaction_amount).toBe(BILL_TOTAL_CENTS / 100);

      const lancamentos = await paymentsOf(fixture.tenantId, fixture.billId);
      expect(lancamentos).toHaveLength(1);
      expect(lancamentos[0].amountCents).toBe(BILL_TOTAL_CENTS);

      const liquidada = await charges.getCharge(fixture.user, criada.chargeId);
      expect(liquidada.status).toBe('SETTLED');
      // Taxa lida do provedor, tambem em reais na resposta e em centavos na
      // linha: R$ 1,35 -> 135. Sem isso a conciliacao D+1 nao tem como casar o
      // deposito com o que foi vendido.
      expect(liquidada.feeCents).toBe(135);
      expect(liquidada.netCents).toBe(BILL_TOTAL_CENTS - 135);
    },
  );
});

// ---------------------------------------------------------------------------
// O "provedor" — clientes reais, fio falso.
// ---------------------------------------------------------------------------

/**
 * As quatro conversas que este trilho tem com o Mercado Pago, mais as duas do
 * Pix que o caso 7 usa. Sao NOMES e nao fragmentos de URL porque o roteamento
 * aqui depende do METODO tambem: criar e cancelar uma intencao batem na mesma
 * arvore de caminho (`/devices/{id}/payment-intents...`) e so se distinguem por
 * POST contra DELETE. O `ScriptedTransport` do harness roteia so por fragmento,
 * entao ele fica embaixo — cada rota e uma fila dele, com o mesmo vocabulario
 * de falha (timeout, conexao cortada, rejeicao) que todo adapter do repositorio
 * ja usa.
 */
type RotaDoProvedor =
  | 'criarIntencao'
  | 'consultarIntencao'
  | 'cancelarIntencao'
  | 'criarPagamento'
  | 'consultarPagamento';

type ProviderScript = Partial<Record<RotaDoProvedor, ScriptEntry[]>>;

function rotaDe(request: HttpRequest): RotaDoProvedor | null {
  const { method, url } = request;
  if (method === 'POST' && url.endsWith('/v1/payments'))
    return 'criarPagamento';
  if (url.includes('/v1/payments/')) return 'consultarPagamento';
  if (method === 'POST' && url.endsWith('/payment-intents')) {
    return 'criarIntencao';
  }
  if (method === 'DELETE' && url.includes('/payment-intents/')) {
    return 'cancelarIntencao';
  }
  if (
    method === 'GET' &&
    url.includes('/point/integration-api/payment-intents/')
  ) {
    return 'consultarIntencao';
  }
  return null;
}

class FakeMercadoPagoTransport implements IntegrationHttpTransport {
  /** Toda requisicao vista, na ordem, inclusive as que terminaram em falha. */
  readonly calls: HttpRequest[] = [];

  private readonly rotas: Map<RotaDoProvedor, ScriptedTransport>;

  constructor(script: ProviderScript) {
    this.rotas = new Map(
      Object.entries(script).map(([rota, entradas]) => [
        rota as RotaDoProvedor,
        // `https://` casa toda URL: o roteamento ja foi decidido aqui em cima.
        new ScriptedTransport({ 'https://': entradas }),
      ]),
    );
  }

  request(input: HttpRequest): Promise<HttpResponse> {
    this.calls.push(input);
    const rota = rotaDe(input);
    const delegado = rota ? this.rotas.get(rota) : undefined;
    if (!delegado) {
      /*
       * Rota sem roteiro REJEITA em vez de devolver um 200 vazio. Um teste que
       * passa por acidente de rota errada e pior que um teste que falta: ele
       * afirma cobertura sobre um caminho que ninguem exercitou.
       */
      return Promise.reject(
        new Error(
          `FakeMercadoPagoTransport: sem roteiro para ${input.method} ${input.url}`,
        ),
      );
    }
    return delegado.request(input);
  }

  callsTo(rota: RotaDoProvedor): HttpRequest[] {
    return this.calls.filter((call) => rotaDe(call) === rota);
  }
}

function corpoDe(
  request: HttpRequest,
): Record<string, never> & Record<string, unknown> {
  return JSON.parse(request.body ?? '{}') as Record<string, never> &
    Record<string, unknown>;
}

function corpoDaResposta(entry: { body?: unknown }): Record<string, unknown> {
  return (entry.body ?? {}) as Record<string, unknown>;
}

/**
 * A resposta do POST de intencao. Estado ABERTO, e sem `payment`: o POST diz
 * "a maquininha recebeu" e nunca "o cliente pagou" — entre uma coisa e outra
 * existe uma pessoa procurando o cartao na carteira.
 */
function intencaoCriada(): ScriptEntry {
  return {
    status: 201,
    body: { id: INTENT_ID, state: 'OPEN', amount: BILL_TOTAL_CENTS },
  };
}

function intencaoEm(state: string): ScriptEntry {
  return {
    status: 200,
    body: { id: INTENT_ID, state, amount: BILL_TOTAL_CENTS },
  };
}

/**
 * A intencao terminada, com o id do PAGAMENTO — que e outra entidade.
 *
 * `FINISHED` e a maquininha relatando o que apareceu na tela dela; quem afirma
 * que o dinheiro entrou e a consulta ao pagamento, com a credencial da conta.
 * Por isso o roteiro traz os dois, e o servico so liquida depois do segundo.
 */
function intencaoConcluida(kind: 'credit' | 'debit'): ScriptEntry {
  return {
    status: 200,
    body: {
      id: INTENT_ID,
      state: 'FINISHED',
      amount: BILL_TOTAL_CENTS,
      payment: {
        id: PAYMENT_ID,
        payment_method_id: kind === 'debit' ? 'debmaster' : 'master',
        authorization_code: '654321',
        card: { last_four_digits: '4321' },
      },
    },
  };
}

/**
 * `GET /v1/payments/{id}` — o MESMO provedor, e a unidade e REAIS.
 *
 * `transaction_amount: 45` para uma conta de R$ 45,00, contra `amount: 4500` no
 * corpo da intencao. As duas linhas juntas sao o motivo de o caso 9 existir.
 */
function pagamentoAprovado(): ScriptEntry {
  return {
    status: 200,
    body: {
      id: PAYMENT_ID,
      status: 'approved',
      status_detail: 'accredited',
      transaction_amount: BILL_TOTAL_CENTS / 100,
      fee_details: [{ amount: 1.35 }],
      money_release_date: '2026-08-27T00:00:00.000-03:00',
    },
  };
}

/** `POST /v1/payments` — o QR de Pix que o caso 7 usa para ocupar o alvo. */
function pixCriado(): ScriptEntry {
  return {
    status: 201,
    body: {
      id: PIX_PAYMENT_ID,
      status: 'pending',
      collector_id: 1234567890,
      date_of_expiration: new Date(Date.now() + 1_800_000).toISOString(),
      point_of_interaction: {
        transaction_data: {
          qr_code: '00020126580014br.gov.bcb.pix0136fake-key',
          qr_code_base64: 'ZmFrZQ==',
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Fixture e stubs — mesmo padrao do pix-charge-lifecycle.integration.spec.ts.
// ---------------------------------------------------------------------------

async function seedOccupiedTable(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const billId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `terminal-lifecycle-branch-${randomUUID()}`,
    },
  });
  await prisma.restaurantTable.create({
    data: {
      id: tableId,
      tenantId,
      branchId,
      code: `M-${randomUUID().slice(0, 8)}`,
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

  return { tenantId, branchId, tableId, tableSessionId, billId };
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
      .mockImplementation(() => Promise.resolve({ ...settingsState })),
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
    email: 'garcom@mawall.invalid',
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
