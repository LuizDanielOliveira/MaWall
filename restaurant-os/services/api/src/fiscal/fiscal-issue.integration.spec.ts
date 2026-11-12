import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { ModuleRef } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { PaymentMethod } from '@prisma/client';
import { Client } from 'pg';
import { unzipSync } from 'fflate';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BackgroundJobsService } from '../background-jobs/background-jobs.service';
import { BackgroundJobName } from '../background-jobs/background-jobs.types';
import { BillEventType } from '../bills/bill-events';
import { BillsController } from '../bills/bills.controller';
import { BillsService } from '../bills/bills.service';
import { OrderAmendService } from '../orders/order-amend.service';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import type { PublishableOutboxEvent } from '../domain-events/domain-events.types';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { IntegrationEventEffectsRegistry } from '../domain-events/integration-event-effects.registry';
import { StockService } from '../inventory/stock.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { FiscalDocumentRepository } from './documents/fiscal-document.repository';
import {
  buildFiscalXmlKey,
  InMemoryFiscalXmlStore,
} from './documents/fiscal-xml-storage';
import { FiscalBillClosedEffect } from './emission/fiscal-bill-closed.effect';
import { FiscalCancellationService } from './emission/fiscal-cancellation.service';
import { authorizedXmlFixture } from './emission/testing/authorized-xml.fixture';
import { ifoodOrderFixture } from './emission/testing/ifood-order.fixture';
import { captureIfoodFiscalSnapshot } from '../integrations/adapters/ifood-fiscal-snapshot';
import { planChannelBill } from '../integrations/channel-bill';
import { deliveriesAwaitingRecipient } from './emission/fiscal-delivery-queries';
import { FiscalDanfeService } from './documents/fiscal-danfe.service';
import { toFiscalDocumentView } from './documents/fiscal-document.view';
import { fiscalDocumentsCsv } from './fiscal-documents.service';
import { FiscalReportsService } from './fiscal-reports.service';
import { FiscalProfileService } from './fiscal-profile.service';
import { renderEnvelopeToEscPos } from '../printing/escpos-documents';
import {
  FiscalEmissionService,
  type FiscalIssueResult,
} from './emission/fiscal-emission.service';
import { EnvFiscalIssuerCredentials } from './emission/fiscal-issuer-credentials';
import { FocusNfeClient } from './emission/focus-nfe.client';
import {
  FakeFocusNfeTransport,
  type FocusScriptEntry,
} from './emission/testing/focus-nfe.fake-transport';

jest.setTimeout(90_000);

/**
 * A EMISSAO DA NOTA CONTRA O POSTGRES DE VERDADE (nota fiscal, passo F3).
 *
 * A Focus e falsa (o cliente e o real, o fio e o duble do FS-4a); o banco, o
 * repositorio do documento fiscal, o armazenamento do XML (em memoria, com as
 * regras do R2) e o escopo de tenant sao os de verdade. Aqui se prova:
 *
 *   - a CONTA FECHADA (balcao) vira nota AUTORIZADA, com a tentativa da chave
 *     da conta, o diario e o XML guardado com hash;
 *   - o EFEITO do `bill.closed` poe a conta no job `fiscal.issue` (jobId por
 *     conta) so com a filial ligada e o teto aberto;
 *   - a REPETICAO e idempotente POR CONTA: fechamento e varredura juntos fazem
 *     UMA ida a Focus; a resposta perdida e CONSULTADA antes de reenviar, e
 *     so a que a Focus nunca recebeu volta, com o MESMO `ref`;
 *   - a REJEICAO e explicada (codigo estruturado e frase em portugues), nao
 *     volta sozinha, e "Emitir de novo" reenvia a mesma nota; a SEFAZ fora do
 *     ar (108) volta SOZINHA, depois do respiro;
 *   - a RECUPERACAO: o pedido que nem saiu nao gasta tentativa; as 100
 *     tentativas esgotadas nunca marcam rejeitada uma nota autorizada; a
 *     SENDING velha e tomada e a nova e respeitada; a autorizada incompleta,
 *     o XML que faltou guardar, a contingencia e a denegada;
 *   - a PASSADA: a hora de cada nota e a do proprio envio, e uma filial nao
 *     come a passada inteira;
 *   - o DELIVERY so sai no DESPACHO e com o CPF dado ("CPF na nota"), com
 *     indPres 4 e endereco; sem CPF a entrega ESPERA, sem nota rejeitada e
 *     sem ir a Focus. O Pix sai integrado quando a cobranca TRAZ o
 *     endToEndId: aqui ele e semeado na cobranca, porque o escritor (o
 *     trilho de pagamentos, quando o Pix do Mercado Pago liquida) ainda nao
 *     existe; sem ele o Pix sai nao integrado (2);
 *   - a recusa da CONTA DA FILIAL no provedor (401, certificado) nao
 *     rejeita a venda: a nota espera e sai depois do conserto, sem gastar
 *     tentativa;
 *   - a nota criada pelo CPF numa conta que foi cancelada, ou que nunca
 *     fecha (7 dias), e descartada uma vez pela passada;
 *   - o freio pelo ambiente da NOTA, e a conta fechada fora da janela de
 *     24 h contada (nao emitida);
 *   - os PAGAMENTOS: Mini nao integrada (2) com o comprovante, Smart integrada
 *     (1), cartao online (1), dinheiro com troco;
 *   - NADA SAI com o teto global fechado, com a filial desligada, com a
 *     producao fechada nem para a venda de antes de a filial ligar (D9);
 *   - a migracao do endToEndId recusa o identificador torto e o de cartao.
 */

const CNPJ = '11222333000181';
const COMPANY = '123456';
const TOKEN = 'tokendeteste0000emissao';
const CPF = '12345678909';
const E2E = 'E1823612020261016153012345abcdeF';
const XML = '<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00"/>';

const OPEN_CEILING: Record<string, string> = {
  NFCE_ISSUANCE_ENABLED: 'true',
  NFCE_ISSUANCE_ENV: 'homologation',
  NFCE_CERTIFICATION_STATE: 'HOMOLOGATION_CERTIFIED',
  [`FOCUS_NFE_TOKEN_HOMOLOGACAO_${COMPANY}`]: TOKEN,
};

/** Numeros de nota unicos no banco descartavel (a chave de acesso e unica). */
let nextNumber = 1000 + Math.floor(Math.random() * 1_000_000);

/** UF 35, AAMM 2610, CNPJ, modelo 65, serie 001, o numero, emissao 1. */
function chave(numero: number): string {
  return `35261011222333000181650010${String(numero).padStart(8, '0')}1123456789`;
}

/**
 * A resposta autorizada da Focus (sem `ref`: o duble nao o conhece). A
 * emissao responde 201; a consulta, 200.
 */
function autorizada(
  numero = nextNumber++,
  status = 201,
  delayMs?: number,
  protocol = '135260000000001',
): FocusScriptEntry {
  const key = chave(numero);
  return {
    status,
    ...(delayMs ? { delayMs } : {}),
    body: {
      cnpj_emitente: CNPJ,
      status: 'autorizado',
      status_sefaz: '100',
      mensagem_sefaz: 'Autorizado o uso da NF-e',
      chave_nfe: `NFe${key}`,
      numero: String(numero),
      serie: '1',
      numero_protocolo: protocol,
      caminho_xml_nota_fiscal: `/arquivos_development/${CNPJ}/202610/XMLs/${key}-nfe.xml`,
      caminho_danfe: `/notas_fiscais_consumidor/NFe${key}.html`,
      qrcode_url: `https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode?p=${key}|2|2|1|ABC`,
      url_consulta_nf:
        'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta',
    },
  };
}

/** A resposta da SEFAZ que recusou (`erro_autorizacao`) com o `cStat`. */
function recusada(
  statusSefaz: string,
  campo: string,
  status = 201,
): FocusScriptEntry {
  return {
    status,
    body: {
      cnpj_emitente: CNPJ,
      status: 'erro_autorizacao',
      status_sefaz: statusSefaz,
      mensagem_sefaz: `Rejeicao ${statusSefaz}`,
      erros: [{ mensagem: 'Campo recusado', campo }],
    },
  };
}

/** Autorizada OFFLINE, ainda nao efetivada: contingencia, sem protocolo. */
function emContingencia(numero = nextNumber++): FocusScriptEntry {
  const key = chave(numero);
  return {
    status: 201,
    body: {
      cnpj_emitente: CNPJ,
      status: 'autorizado',
      chave_nfe: `NFe${key}`,
      numero: String(numero),
      serie: '1',
      contingencia_offline: true,
      contingencia_offline_efetivada: false,
      caminho_danfe: `/notas_fiscais_consumidor/NFe${key}.html`,
    },
  };
}

function denegada(): FocusScriptEntry {
  return {
    status: 201,
    body: {
      cnpj_emitente: CNPJ,
      status: 'denegado',
      status_sefaz: '302',
      mensagem_sefaz: 'Uso Denegado: Irregularidade fiscal do destinatario',
    },
  };
}

/** A Focus nao conhece o `ref`: a nota nunca chegou la. */
const naoEncontrada: FocusScriptEntry = {
  status: 404,
  body: { codigo: 'nao_encontrado', mensagem: 'Nota fiscal nao encontrada' },
};

const xmlOk: FocusScriptEntry = { status: 200, body: XML };

/** XML from the synthetic provider, bound to the requested fiscal identity. */
function xmlComProtocolo(
  recebidoEm: Date,
  protocol = '135260000000001',
  environment: 'HOMOLOGACAO' | 'PRODUCAO' = 'HOMOLOGACAO',
  accessKey?: string,
): FocusScriptEntry {
  return {
    status: 200,
    body: {
      fiscalFixture: true,
      authorizedAt: recebidoEm,
      protocol,
      environment,
      accessKey,
    },
  };
}

type Scope = { tenantId: string; branchId: string };

type Branch = Scope & {
  categoryId: string;
  productId: string;
  productWithoutCodesId: string;
};

describe('a emissao da nota (integracao, nota fiscal F3)', () => {
  let prisma: PrismaService;
  let db: Client;
  let tenantId: string;
  let otherTenantId: string;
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
    prisma = harness.createPrisma(configService({ DATABASE_URL: databaseUrl }));
    await prisma.onModuleInit();
    const url = new URL(databaseUrl);
    url.searchParams.delete('schema');
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    await db.query('SET search_path TO public');
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    otherTenantId = randomUUID();
    for (const id of [tenantId, otherTenantId]) {
      await harness.createTenant(prisma, {
        data: { id, name: 'Emissao da nota', slug: `emissao-nota-${id}` },
      });
    }
  });

  afterEach(async () => {
    // A nota e o dinheiro sao RESTRICT (5 anos de guarda): o tenant fica no
    // banco descartavel, mas a filial sai da passada das proximas provas.
    await db.query(
      `UPDATE "BranchFiscalProfile" SET "issuanceEnabledAt" = NULL
        WHERE "tenantId" = ANY($1::text[])`,
      [[tenantId, otherTenantId]],
    );
  });

  afterAll(async () => {
    await db.end();
    await prisma.onModuleDestroy();
  });

  // -------------------------------------------------------------------------
  // Montagem.
  // -------------------------------------------------------------------------

  type Kit = {
    service: FiscalEmissionService;
    transport: FakeFocusNfeTransport;
    store: InMemoryFiscalXmlStore;
    repository: FiscalDocumentRepository;
    enqueued: Array<{ name: string; data: unknown; jobId: unknown }>;
  };

  function kit(env: Record<string, string> = OPEN_CEILING): Kit {
    const transport = new FakeFocusNfeTransport();
    const request = transport.request.bind(transport);
    // Old scenarios only scripted an empty <nfeProc/>. The provider fixture
    // now returns a complete identity-bound document instead of weakening
    // production validation to accept these placeholder bytes.
    transport.request = async (input) => {
      const response = await request(input);
      const descriptor = response.body as {
        fiscalFixture?: boolean;
        authorizedAt?: Date;
        protocol?: string;
        environment?: 'HOMOLOGACAO' | 'PRODUCAO';
        accessKey?: string;
      } | null;
      if (response.body !== XML && !descriptor?.fiscalFixture) return response;
      const accessKey = /([0-9A-Z]{44})-nfe\.xml$/u.exec(
        new URL(input.url).pathname,
      )?.[1];
      const document = accessKey
        ? await prisma.fiscalDocument.findFirst({ where: { accessKey } })
        : null;
      if (!document)
        throw new Error(
          'Synthetic authorization XML requires a stored fiscal identity',
        );
      return {
        ...response,
        body: authorizedXmlFixture({
          accessKey: descriptor?.accessKey ?? accessKey!,
          environment:
            descriptor?.environment ??
            (document.sefazEnvironment as 'HOMOLOGACAO' | 'PRODUCAO'),
          protocol: descriptor?.protocol ?? document.authorizationProtocol!,
          totalCents: document.totalCents,
          recipientTaxId: document.recipientTaxId,
          authorizedAt:
            descriptor?.authorizedAt ?? document.authorizedAt ?? undefined,
        }),
      };
    };
    const store = new InMemoryFiscalXmlStore();
    const repository = new FiscalDocumentRepository(prisma);
    const enqueued: Kit['enqueued'] = [];
    const jobs = {
      enqueueCritical: (
        name: string,
        data: unknown,
        options?: { jobId?: string },
      ) => {
        enqueued.push({ name, data, jobId: options?.jobId });
        return Promise.resolve({});
      },
    };
    const moduleRef = {
      get: (token: unknown) =>
        token === BackgroundJobsService ? jobs : undefined,
    } as unknown as ModuleRef;
    const service = new FiscalEmissionService(
      prisma,
      repository,
      new FocusNfeClient(transport),
      store,
      new EnvFiscalIssuerCredentials((key) => env[key]),
      harness.tenantContext,
      configService(env),
      moduleRef,
    );
    return { service, transport, store, repository, enqueued };
  }

  /** A passada agendada, no escopo de sistema do job (allowlist). */
  function sweep(service: FiscalEmissionService, now?: Date) {
    return harness.tenantContext.runWithSystemScope(
      {
        name: 'background-job-execution',
        owner: 'BackgroundJobProcessor.process',
        reason: 'Executar job global allowlisted fiscal.issue',
        subject: 'fiscal.issue',
      },
      () => service.sweep({ now }),
    );
  }

  async function seedBranch(
    owner: string,
    options: {
      enabledAt?: Date | null;
      environment?: 'HOMOLOGACAO' | 'PRODUCAO';
    } = {},
  ): Promise<Branch> {
    return harness.runInTenant(owner, async () => {
      const branch = await prisma.branch.create({
        data: {
          tenantId: owner,
          name: 'Filial da nota',
          slug: `filial-emissao-${randomUUID()}`,
        },
      });
      const scope = { tenantId: owner, branchId: branch.id };
      const category = await prisma.category.create({
        data: { ...scope, name: 'Lanches' },
      });
      await prisma.categoryFiscalCode.create({
        data: {
          ...scope,
          categoryId: category.id,
          ncm: '21069090',
          cfop: '5102',
          csosn: '102',
          origin: 0,
          unit: 'UN',
          source: 'MANUAL',
        },
      });
      const product = await prisma.product.create({
        data: {
          ...scope,
          name: 'X-Burger',
          sku: 'XBURGER',
          priceCents: 2_500,
          categoryId: category.id,
        },
      });
      const semCodigo = await prisma.product.create({
        data: { ...scope, name: 'Prato sem codigo', priceCents: 2_500 },
      });
      const enabledAt =
        options.enabledAt === undefined
          ? new Date(Date.now() - 60 * 60_000)
          : options.enabledAt;
      await prisma.branchFiscalProfile.create({
        data: {
          ...scope,
          cnpj: CNPJ,
          stateRegistration: '123456789',
          taxRegime: 1,
          legalName: 'Restaurante de Teste LTDA',
          addressStreet: 'Rua Teste',
          addressNumber: '100',
          addressDistrict: 'Centro',
          addressPostalCode: '01001000',
          cityIbgeCode: '3550308',
          cityName: 'Sao Paulo',
          state: 'SP',
          sefazEnvironment: options.environment ?? 'HOMOLOGACAO',
          issuerCompanyRef: COMPANY,
          certificateValidUntil: new Date(Date.now() + 365 * 86_400_000),
          certificateFingerprint: 'a'.repeat(64),
          issuanceEnabledAt: enabledAt,
        },
      });
      return {
        ...scope,
        categoryId: category.id,
        productId: product.id,
        productWithoutCodesId: semCodigo.id,
      };
    });
  }

  type PaymentSeed = {
    method: PaymentMethod;
    amountCents: number;
    changeCents?: number;
    receipt?: { cardType: 'credit' | 'debit'; brand: string; auth: string };
    charge?: {
      rail: 'PIX' | 'CARD' | 'TERMINAL';
      terminalKind?: 'debit' | 'credit';
      brand?: string;
      cardPaymentType?: string;
      auth?: string;
      endToEndId?: string;
    };
  };

  /** Conta de balcao (pedido para viagem, como no caixa), com pagamentos. */
  async function counterBill(
    branch: Branch,
    input: {
      productId?: string;
      quantity?: number;
      payments: PaymentSeed[];
      status?: 'CLOSED' | 'OPEN' | 'PAYMENT_REQUESTED';
      closedAt?: Date;
    },
  ): Promise<string> {
    const scope = { tenantId: branch.tenantId, branchId: branch.branchId };
    const quantity = input.quantity ?? 1;
    const total = 2_500 * quantity;
    return harness.runInTenant(branch.tenantId, async () => {
      const order = await prisma.order.create({
        data: {
          ...scope,
          channel: 'COUNTER',
          createdBy: randomUUID(),
          totalCents: total,
        },
      });
      const item = await prisma.orderItem.create({
        data: {
          ...scope,
          orderId: order.id,
          productId: input.productId ?? branch.productId,
          quantity,
          unitPriceCents: 2_500,
        },
      });
      const closed = (input.status ?? 'CLOSED') === 'CLOSED';
      const bill = await prisma.bill.create({
        data: {
          ...scope,
          orderId: order.id,
          channel: 'COUNTER',
          status: input.status ?? 'CLOSED',
          subtotalCents: total,
          totalCents: total,
          paidCents: closed ? total : 0,
          closedAt: closed ? (input.closedAt ?? new Date()) : null,
        },
      });
      await prisma.billItem.create({
        data: {
          ...scope,
          billId: bill.id,
          orderItemId: item.id,
          nameSnapshot: 'X-Burger',
          quantity,
          unitPriceCents: 2_500,
          totalCents: total,
        },
      });
      await seedPayments(scope, bill.id, input.payments);
      return bill.id;
    });
  }

  async function ifoodBill(
    branch: Branch,
    raw = ifoodOrderFixture(),
    options: {
      dispatch?: boolean;
      ownsFiscal?: boolean;
      closed?: boolean;
    } = {},
  ) {
    const scope = { tenantId: branch.tenantId, branchId: branch.branchId };
    const billId = await counterBill(branch, {
      payments: [],
      status: options.closed === false ? 'OPEN' : 'CLOSED',
    });
    return harness.runInTenant(branch.tenantId, async () => {
      const bill = await prisma.bill.findFirstOrThrow({
        where: { ...scope, id: billId },
        include: { items: true },
      });
      const orderId = bill.orderId!;
      const itemId = bill.items[0].orderItemId!;
      const connection = await prisma.integrationConnection.create({
        data: {
          ...scope,
          provider: 'ifood',
          displayName: 'iFood fiscal fixture',
          status: 'ACTIVE',
        },
      });
      const binding = { ...scope, connectionId: connection.id };
      const externalId = randomUUID();
      raw.id = externalId;
      const snapshot = captureIfoodFiscalSnapshot(raw, binding);
      const checksum = createHash('sha256')
        .update(JSON.stringify(snapshot))
        .digest('hex');
      const channel = raw.orderType === 'TAKEOUT' ? 'TAKEAWAY' : 'DELIVERY';
      const plan = planChannelBill({
        items: [
          {
            orderItemId: itemId,
            nameSnapshot: 'X-Burger',
            quantity: 1,
            unitPriceCents: 2500,
          },
        ],
        deliveryFeeCents: Math.round(raw.total.deliveryFee * 100),
        orderTotalCents: Math.round(raw.total.orderAmount * 100),
      });
      await prisma.order.updateMany({
        where: { ...scope, id: orderId },
        data: { origin: 'IFOOD', originRef: externalId, channel },
      });
      await prisma.bill.updateMany({
        where: { ...scope, id: billId },
        data: {
          channel,
          subtotalCents: plan.subtotalCents,
          discountCents: plan.discountCents,
          totalCents: plan.totalCents,
          paidCents: Math.round(raw.payments.prepaid * 100),
        },
      });
      await prisma.billItem.deleteMany({ where: { ...scope, billId } });
      await prisma.billItem.createMany({
        data: plan.lines.map((line) => ({
          ...scope,
          billId,
          orderItemId: line.orderItemId,
          nameSnapshot: line.nameSnapshot,
          quantity: line.quantity,
          unitPriceCents: line.unitPriceCents,
          totalCents: line.quantity * line.unitPriceCents,
        })),
      });
      if (raw.payments.prepaid > 0)
        await seedPayments(scope, billId, [
          {
            method: 'CHANNEL_PREPAID',
            amountCents: Math.round(raw.payments.prepaid * 100),
          },
        ]);
      await prisma.integrationAuthorityPolicy.create({
        data: {
          ...binding,
          entityType: 'ORDER',
          authorityMode: 'RESTAURANT_OS_SOR',
          ownsOrderLifecycle: true,
          ownsBilling: true,
          ownsFiscal: options.ownsFiscal !== false,
          reason: 'Fiscal integration test',
          decidedAt: new Date(bill.createdAt.getTime() - 60_000),
        },
      });
      await prisma.channelOrderLink.create({
        data: {
          ...binding,
          orderId,
          merchantRef: raw.merchant.id,
          externalId,
          sourceChecksum: checksum,
          materializedAt: bill.createdAt,
          externalStatus: 'DISPATCHED',
          authorityMode: 'RESTAURANT_OS_SOR',
          customerDocument: raw.customer.documentNumber || null,
        },
      });
      await prisma.integrationExternalRecord.create({
        data: {
          ...binding,
          entityType: 'ORDER',
          externalId,
          checksum,
          payload: { fiscalContext: snapshot },
          committedAt: new Date(),
        },
      });
      await prisma.integrationMapping.create({
        data: {
          ...binding,
          externalEntityType: 'PRODUCT',
          externalId: raw.items[0].externalCode,
          localEntityType: 'Product',
          localEntityId: branch.productId,
        },
      });
      if (options.dispatch)
        await prisma.providerCommandJournal.create({
          data: {
            ...binding,
            merchantRef: raw.merchant.id,
            externalId,
            type: 'DISPATCH_ORDER',
            status: 'SUCCEEDED',
            idempotencyKey: randomUUID(),
            respondedAt: new Date(),
          },
        });
      return { billId, orderId, connectionId: connection.id, externalId };
    });
  }

  async function seedPayments(
    scope: Scope,
    billId: string,
    payments: PaymentSeed[],
  ) {
    const base = Date.now() - 10 * 60_000;
    for (const [index, payment] of payments.entries()) {
      const change = payment.changeCents ?? 0;
      const record = await prisma.externalPaymentRecord.create({
        data: {
          ...scope,
          billId,
          method: payment.method,
          amountCents: payment.amountCents,
          tenderedCents: payment.amountCents + change,
          changeCents: change,
          createdBy: randomUUID(),
          createdAt: new Date(base + index * 1_000),
        },
      });
      if (payment.receipt) {
        await prisma.cardMachineReceipt.create({
          data: {
            ...scope,
            paymentId: record.id,
            provider: 'mercadopago',
            providerPaymentId: String(
              1_000_000_000 + Math.floor(Math.random() * 8_000_000_000),
            ),
            accountRef: 'conta-mp-filial',
            liveMode: false,
            cardType: payment.receipt.cardType,
            cardBrand: payment.receipt.brand,
            authorizationCode: payment.receipt.auth,
            amountCents: payment.amountCents,
            approvedAt: new Date(),
            linkedBy: randomUUID(),
          },
        });
      }
      if (payment.charge) {
        await prisma.paymentCharge.create({
          data: {
            ...scope,
            billId,
            provider: 'mercadopago',
            providerChargeId: `mp-${randomUUID()}`,
            rail: payment.charge.rail,
            terminalKind: payment.charge.terminalKind ?? null,
            cardBrand: payment.charge.brand ?? null,
            cardPaymentType: payment.charge.cardPaymentType ?? null,
            authorizationCode: payment.charge.auth ?? null,
            pixEndToEndId: payment.charge.endToEndId ?? null,
            amountCents: payment.amountCents,
            status: 'SETTLED',
            createdBy: randomUUID(),
            createdAt: new Date(base + index * 1_000),
          },
        });
      }
    }
  }

  /** Pedido de entrega do link proprio, pago por Pix online, ainda na loja. */
  async function deliveryBill(
    branch: Branch,
    options: { address?: boolean; fiscalRecipientTaxId?: string } = {},
  ): Promise<{ billId: string; deliveryId: string; orderId: string }> {
    const scope = { tenantId: branch.tenantId, branchId: branch.branchId };
    return harness.runInTenant(branch.tenantId, async () => {
      const order = await prisma.order.create({
        data: {
          ...scope,
          channel: 'DELIVERY',
          origin: 'PUBLIC_LINK',
          createdBy: randomUUID(),
          totalCents: 3_000,
        },
      });
      const item = await prisma.orderItem.create({
        data: {
          ...scope,
          orderId: order.id,
          productId: branch.productId,
          quantity: 1,
          unitPriceCents: 2_500,
        },
      });
      const bill = await prisma.bill.create({
        data: {
          ...scope,
          orderId: order.id,
          channel: 'DELIVERY',
          status: 'PAID',
          subtotalCents: 3_000,
          totalCents: 3_000,
          paidCents: 3_000,
        },
      });
      await prisma.billItem.createMany({
        data: [
          {
            ...scope,
            billId: bill.id,
            orderItemId: item.id,
            nameSnapshot: 'X-Burger',
            quantity: 1,
            unitPriceCents: 2_500,
            totalCents: 2_500,
          },
          {
            ...scope,
            billId: bill.id,
            orderItemId: null,
            nameSnapshot: 'Taxa de entrega',
            quantity: 1,
            unitPriceCents: 500,
            totalCents: 500,
          },
        ],
      });
      await seedPayments(scope, bill.id, [
        {
          method: 'PIX_ONLINE',
          amountCents: 3_000,
          charge: { rail: 'PIX', endToEndId: E2E },
        },
      ]);
      const withAddress = options.address ?? true;
      await prisma.publicOrderTicket.create({
        data: {
          ...scope,
          clientRequestId: randomUUID(),
          trackingTokenHash: randomBytes(32).toString('hex'),
          status: 'ACCEPTED',
          channel: 'DELIVERY',
          customerName: 'Maria Cliente',
          customerPhone: '+5511999990000',
          fiscalRecipientTaxId: options.fiscalRecipientTaxId ?? null,
          paymentIntent: 'PIX_ONLINE',
          itemsSnapshot: [],
          subtotalCents: 2_500,
          deliveryFeeCents: 500,
          totalCents: 3_000,
          menuEtag: 'etag-teste',
          expiresAt: new Date(Date.now() + 3_600_000),
          sourceIpHash: 'b'.repeat(64),
          orderId: order.id,
          ...(withAddress
            ? {
                addressStreet: 'Rua das Flores',
                addressNumber: '42',
                addressDistrict: 'Jardim',
                addressCity: 'Sao Paulo',
                addressState: 'SP',
                addressPostalCode: '01310100',
              }
            : {}),
        },
      });
      const delivery = await prisma.deliveryOrder.create({
        data: {
          ...scope,
          orderId: order.id,
          code: `#D-${Math.floor(Math.random() * 9_000) + 1_000}`,
          customerName: 'Maria Cliente',
          addressLine: 'Rua das Flores, 42',
          latitude: -23.56,
          longitude: -46.65,
          totalCents: 3_000,
          status: 'ASSIGNED',
        },
      });
      return { billId: bill.id, deliveryId: delivery.id, orderId: order.id };
    });
  }

  function dispatch(branch: Branch, deliveryId: string) {
    return harness.runInTenant(branch.tenantId, () =>
      prisma.deliveryOrder.updateMany({
        where: {
          id: deliveryId,
          tenantId: branch.tenantId,
          branchId: branch.branchId,
        },
        data: { status: 'DISPATCHED', dispatchedAt: new Date() },
      }),
    );
  }

  /** A entrega cancelada (`cancelDelivery`): a conta continua como estava. */
  function cancelDelivery(branch: Branch, deliveryId: string) {
    return harness.runInTenant(branch.tenantId, () =>
      prisma.deliveryOrder.updateMany({
        where: {
          id: deliveryId,
          tenantId: branch.tenantId,
          branchId: branch.branchId,
        },
        data: { status: 'CANCELLED' },
      }),
    );
  }

  const recordCpf = (k: Kit, branch: Branch, billId: string) =>
    harness.runInTenant(branch.tenantId, () =>
      k.service.recordRecipient(branch, billId, CPF, null),
    );

  const issue = (k: Kit, branch: Branch, billId: string) =>
    harness.runInTenant(branch.tenantId, () =>
      k.service.issueBill(branch, billId, { trigger: 'BILL_CLOSED' }),
    );

  const documentsOf = (branch: Branch, billId: string) =>
    harness.runInTenant(branch.tenantId, () =>
      prisma.fiscalDocument.findMany({
        where: { tenantId: branch.tenantId, branchId: branch.branchId, billId },
        orderBy: { createdAt: 'asc' },
      }),
    );

  const attemptsOf = (branch: Branch, billId: string) =>
    harness.runInTenant(branch.tenantId, () =>
      prisma.fiscalDocumentAttempt.findMany({
        where: { tenantId: branch.tenantId, branchId: branch.branchId, billId },
        orderBy: { sequence: 'asc' },
      }),
    );

  const eventsOf = (branch: Branch, documentId: string) =>
    harness.runInTenant(branch.tenantId, () =>
      prisma.fiscalDocumentEvent.findMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          documentId,
        },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      }),
    );

  /** O corpo que foi para a Focus na chamada `index` de emissao. */
  function sentBody(k: Kit, index = 0): Record<string, unknown> {
    const call = k.transport.callsTo('issueNfce')[index];
    if (!call?.body) throw new Error(`sem emissao ${index}`);
    return JSON.parse(call.body) as Record<string, unknown>;
  }

  function outcomeOf(result: FiscalIssueResult) {
    return result.outcome;
  }

  /** A nota foi olhada ha `ms`: o respiro da passada conta daqui. */
  async function lookedAgo(documentId: string, ms: number) {
    await db.query(
      `UPDATE "FiscalDocument" SET "updatedAt" = $1 WHERE "id" = $2`,
      [new Date(Date.now() - ms), documentId],
    );
  }

  /** As tentativas 2..100 da conta, gastas (o teto da CHECK do F2). */
  async function spendAttempts(
    branch: Branch,
    billId: string,
    documentId: string,
  ) {
    const startedAt = new Date(Date.now() - 60_000);
    await harness.runInTenant(branch.tenantId, () =>
      prisma.fiscalDocumentAttempt.createMany({
        data: Array.from({ length: 99 }, (_, index) => ({
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          billId,
          documentId,
          kind: 'ISSUE',
          sequence: index + 2,
          idempotencyKey: `nfce-issue:${billId}:${index + 2}`,
          status: 'FAILED',
          startedAt,
          finishedAt: startedAt,
          outcomeCode: 'FOCUS_NFE_UNKNOWN_OUTCOME',
        })),
      }),
    );
  }

  // -------------------------------------------------------------------------
  // Provas.
  // -------------------------------------------------------------------------

  ti(
    'balcao pago pelo controller fica PAID sem nota ate close explicito; outbox real dispara uma NFC-e sem repetir pagamento',
    async () => {
      const branch = await seedBranch(tenantId);
      // DirectOrderService creates counter bills already awaiting payment.
      const billId = await counterBill(branch, {
        status: 'PAYMENT_REQUESTED',
        payments: [],
      });
      const user: JwtPayload = {
        sub: randomUUID(),
        tenantId,
        branchId: branch.branchId,
        email: 'caixa-fiscal@mawall.invalid',
        authVersion: 1,
      };
      const settings = {
        timezone: 'America/Sao_Paulo',
        timeZone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
        requireOpenCashRegisterForPayments: false,
        allowPartialPayments: true,
        allowOverpayment: false,
        serviceFeePercent: 0,
      };
      // Controller, comando idempotente, dinheiro e outbox reais. Os efeitos
      // de estoque/realtime nao sao o objeto desta prova de fechamento fiscal.
      const module = await Test.createTestingModule({
        providers: [
          BillsService,
          IdempotencyService,
          DomainEventsService,
          // O "fechar sem receber" (#523) cancela o pedido pelo OrderAmend; esta
          // prova de fechamento fiscal nao passa por ele.
          { provide: OrderAmendService, useValue: {} },
          { provide: PrismaService, useValue: prisma },
          { provide: ConfigService, useValue: configService(OPEN_CEILING) },
          {
            provide: AuditLogService,
            useValue: {
              create: jest.fn().mockResolvedValue(undefined),
              createWithin: jest.fn().mockResolvedValue(undefined),
            },
          },
          {
            provide: SettingsService,
            useValue: {
              ensureBranchSettings: jest.fn().mockResolvedValue(settings),
              getBranchSettings: jest.fn().mockResolvedValue(settings),
              getRegionalization: jest.fn().mockResolvedValue(settings),
            },
          },
          {
            provide: StockService,
            useValue: {
              consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
            },
          },
          {
            provide: CashWalletService,
            useValue: { holdWithin: jest.fn().mockResolvedValue(undefined) },
          },
          {
            provide: RealtimeService,
            useValue: { emitToBranch: jest.fn(), emitToSession: jest.fn() },
          },
        ],
      }).compile();
      const controller = new BillsController(
        module.get(BillsService),
        module.get(IdempotencyService),
      );
      const k = kit();
      const registry = new IntegrationEventEffectsRegistry();
      const effect = new FiscalBillClosedEffect(registry, k.service);
      effect.onModuleInit();
      try {
        const payment = { method: 'PIX_EXTERNAL' as const, amountCents: 2_500 };
        const paymentKey = `counter-fiscal-${randomUUID()}`;
        const paid = await controller.registerPayment(
          user,
          billId,
          payment,
          paymentKey,
        );
        expect(paid).toMatchObject({
          status: 'PAID',
          paidCents: 2_500,
          closedAt: null,
        });
        await controller.registerPayment(user, billId, payment, paymentKey);
        expect(await issue(k, branch, billId)).toMatchObject({
          outcome: 'SKIPPED',
          reason: 'NOT_DUE',
        });
        expect(await documentsOf(branch, billId)).toHaveLength(0);
        expect(k.transport.callsTo('issueNfce')).toHaveLength(0);

        const eventScope = {
          tenantId,
          branchId: branch.branchId,
          aggregateType: 'Bill',
          aggregateId: billId,
          eventType: BillEventType.Closed,
        };
        expect(await prisma.outboxEvent.count({ where: eventScope })).toBe(0);
        const closed = await controller.close(user, billId, {});
        expect(closed).toMatchObject({ status: 'CLOSED', paidCents: 2_500 });
        expect(closed.closedAt).not.toBeNull();
        const events = await prisma.outboxEvent.findMany({ where: eventScope });
        expect(events).toHaveLength(1);
        expect(events[0].payload).toMatchObject({ billId, status: 'CLOSED' });
        await registry.run(events[0]);
        expect(k.enqueued).toHaveLength(1);
        expect(k.enqueued[0]).toMatchObject({
          name: BackgroundJobName.FiscalIssue,
          jobId: `fiscal-issue-${tenantId}-${billId}`,
          data: {
            source: 'on-demand',
            scope: { tenantId, branchId: branch.branchId },
            billId,
          },
        });

        k.transport.push('issueNfce', autorizada());
        k.transport.push('downloadXml', xmlOk);
        expect(await issue(k, branch, billId)).toMatchObject({
          outcome: 'AUTHORIZED',
          xml: 'STORED',
        });
        expect(sentBody(k)).toMatchObject({
          formas_pagamento: [
            { forma_pagamento: '20', valor_pagamento: '25.00' },
          ],
        });
        await expect(controller.close(user, billId, {})).rejects.toMatchObject({
          response: { code: 'BILL_ALREADY_CLOSED' },
        });
        expect(await issue(k, branch, billId)).toMatchObject({
          outcome: 'ALREADY_DONE',
        });
        expect(await prisma.outboxEvent.count({ where: eventScope })).toBe(1);
        expect(
          await prisma.externalPaymentRecord.count({
            where: { tenantId, branchId: branch.branchId, billId },
          }),
        ).toBe(1);
        expect(await documentsOf(branch, billId)).toHaveLength(1);
        expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
        k.transport.assertEveryCallScripted();
      } finally {
        effect.onModuleDestroy();
      }
    },
  );

  ti(
    '[FISCAL-TAX] regime normal recusa parametro ausente antes da Focus; apos correcao monta valores herdados e preserva a mesma nota',
    async () => {
      const branch = await seedBranch(tenantId);
      await prisma.branchFiscalProfile.updateMany({
        where: { tenantId, branchId: branch.branchId },
        data: { taxRegime: 3 },
      });
      await prisma.categoryFiscalCode.updateMany({
        where: {
          tenantId,
          branchId: branch.branchId,
          categoryId: branch.categoryId,
        },
        data: {
          csosn: null,
          cstIcms: '00',
          icmsRate: '18.0000',
          fcpRate: '0.0000',
          pisCst: '01',
          pisRate: '1.6500',
          cofinsCst: '01',
          cofinsRate: '7.6000',
          pisCofinsBaseMode: 'NET_OF_ICMS',
          cstIbsCbs: '200',
          cClassTrib: '200047',
          ibsUfRate: '0.1000',
          ibsMunRate: '0.0000',
          ibsReduction: '40.0000',
          cbsReduction: '40.0000',
          cbsRate: null,
        },
      });
      const billId = await counterBill(branch, {
        quantity: 4,
        payments: [{ method: 'CASH', amountCents: 10_000 }],
      });
      const k = kit();
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'REJECTED',
        rejection: {
          code: 'FISCAL_NFCE_ITEM_TAX_CONFIGURATION_INVALID',
          owner: 'ACCOUNTANT',
          fields: ['cbsRate'],
        },
      });
      expect(k.transport.calls).toHaveLength(0);
      const [rejected] = await documentsOf(branch, billId);

      await prisma.categoryFiscalCode.updateMany({
        where: {
          tenantId,
          branchId: branch.branchId,
          categoryId: branch.categoryId,
        },
        data: { cbsRate: '0.9000' },
      });
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      expect(
        await k.service.reissueBill(branch, billId, randomUUID()),
      ).toMatchObject({ outcome: 'AUTHORIZED' });
      const [item] = sentBody(k).items as Array<Record<string, string>>;
      expect(item).toMatchObject({
        valor_bruto: '100.00',
        icms_base_calculo: '100.00',
        icms_valor: '18.00',
        pis_base_calculo: '82.00',
        pis_valor: '1.35',
        cofins_valor: '6.23',
        ibs_cbs_situacao_tributaria: '200',
        ibs_cbs_classificacao_tributaria: '200047',
        ibs_cbs_base_calculo: '74.42',
        ibs_uf_aliquota_efetiva: '0.0600',
        ibs_uf_valor: '0.04',
        cbs_aliquota_efetiva: '0.5400',
        cbs_valor: '0.40',
      });
      const [authorized] = await documentsOf(branch, billId);
      expect(authorized).toMatchObject({
        id: rejected.id,
        totalCents: 10_000,
        status: 'AUTHORIZED',
      });
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      k.transport.assertEveryCallScripted();
    },
  );

  ti(
    'conta de balcao fechada vira nota AUTORIZADA: a tentativa da chave da conta, o diario e o XML guardado com hash',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 2_500, changeCents: 2_500 }],
      });
      const k = kit();
      const numero = nextNumber++;
      k.transport.push('issueNfce', autorizada(numero));
      k.transport.push('downloadXml', xmlOk);

      const result = await issue(k, branch, billId);
      expect(result).toMatchObject({ outcome: 'AUTHORIZED', xml: 'STORED' });

      const [document] = await documentsOf(branch, billId);
      const key = chave(numero);
      expect(document).toMatchObject({
        status: 'AUTHORIZED',
        accessKey: key,
        series: 1,
        number: numero,
        authorizationProtocol: '135260000000001',
        sefazEnvironment: 'HOMOLOGACAO',
        totalCents: 2_500,
        presenceIndicator: 1,
        recipientTaxId: null,
        statusCode: 'SEFAZ_100',
        danfeUrl: `https://homologacao.focusnfe.com.br/notas_fiscais_consumidor/NFe${key}.html`,
      });
      const authorizedAt = document.authorizedAt as Date;
      expect(
        (document.cancellableUntil as Date).getTime() - authorizedAt.getTime(),
      ).toBe(30 * 60_000);

      // A tentativa e a da CONTA: `nfce-issue:<conta>:1`, terminada.
      const attempts = await attemptsOf(branch, billId);
      expect(
        attempts.map(({ idempotencyKey, status, outcomeCode }) => ({
          idempotencyKey,
          status,
          outcomeCode,
        })),
      ).toEqual([
        {
          idempotencyKey: `nfce-issue:${billId}:1`,
          status: 'SUCCEEDED',
          outcomeCode: 'AUTHORIZED',
        },
      ]);

      // O diario conta a historia inteira, na ordem.
      const events = await eventsOf(branch, document.id);
      expect(events.map(({ type, toStatus }) => [type, toStatus])).toEqual([
        ['CREATED', 'PENDING'],
        ['SUBMITTED', 'PROCESSING'],
        ['AUTHORIZED', 'AUTHORIZED'],
        ['XML_STORED', null],
      ]);

      // O XML esta no armazenamento privado, na chave derivada da nota, e o
      // hash do banco confere com os bytes.
      const xmlKey = buildFiscalXmlKey({
        scope: branch,
        accessKey: key,
        kind: 'AUTHORIZATION',
      });
      expect(document.xmlStorageKey).toBe(xmlKey);
      const stored = await k.store.get(
        branch,
        xmlKey,
        document.xmlSha256 as string,
      );
      expect(stored.toString('utf8')).toContain(
        `<chNFe>${chave(numero)}</chNFe>`,
      );

      // O pedido a Focus: o `ref` da nota, o token da empresa no Basic e o
      // dinheiro com troco.
      const [call] = k.transport.callsTo('issueNfce');
      expect(call.url).toBe(
        `https://homologacao.focusnfe.com.br/v2/nfce?ref=${document.providerRef}`,
      );
      expect(call.headers?.Authorization).toBe(
        `Basic ${Buffer.from(`${TOKEN}:`).toString('base64')}`,
      );
      const body = sentBody(k);
      expect(body).toMatchObject({
        cnpj_emitente: CNPJ,
        presenca_comprador: '1',
        formas_pagamento: [{ forma_pagamento: '01', valor_pagamento: '50.00' }],
        valor_troco: '25.00',
      });
      expect(body).not.toHaveProperty('cpf_destinatario');
      k.transport.assertEveryCallScripted();
    },
  );

  ti(
    'o efeito do bill.closed poe a conta no job fiscal.issue com jobId por conta, so com a filial ligada e o teto aberto',
    async () => {
      const ligada = await seedBranch(tenantId);
      const desligada = await seedBranch(tenantId, { enabledAt: null });
      const k = kit();
      const registry = new IntegrationEventEffectsRegistry();
      const effect = new FiscalBillClosedEffect(registry, k.service);
      effect.onModuleInit();
      const billId = randomUUID();
      const event = (
        branch: Scope,
        eventType: string = BillEventType.Closed,
      ): PublishableOutboxEvent => ({
        id: randomUUID(),
        tenantId: branch.tenantId,
        branchId: branch.branchId,
        topic: 'restaurant-os.bill',
        partitionKey: billId,
        eventType,
        eventVersion: 1,
        aggregateType: 'Bill',
        aggregateId: billId,
        payload: { billId, status: 'CLOSED' },
        metadata: null,
        createdAt: new Date(),
      });

      await registry.run(event(ligada));
      await registry.run(event(ligada, BillEventType.Opened));
      await registry.run(event(desligada));
      expect(k.enqueued).toHaveLength(1);
      const [job] = k.enqueued;
      expect(job.name).toBe(BackgroundJobName.FiscalIssue);
      expect(job.jobId).toBe(`fiscal-issue-${tenantId}-${billId}`);
      expect(job.data).toMatchObject({
        schemaVersion: 2,
        source: 'on-demand',
        scope: { tenantId, branchId: ligada.branchId },
        billId,
      });

      // Teto fechado: o efeito nem pergunta pela fila.
      const fechado = kit({});
      const otherRegistry = new IntegrationEventEffectsRegistry();
      new FiscalBillClosedEffect(otherRegistry, fechado.service).onModuleInit();
      await otherRegistry.run(event(ligada));
      expect(fechado.enqueued).toHaveLength(0);
      effect.onModuleDestroy();
    },
  );

  ti(
    'repeticao idempotente por conta: fechamento e varredura juntos fazem UMA ida a Focus, e a seguinte volta ALREADY_DONE',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'PIX_EXTERNAL', amountCents: 2_500 }],
      });
      const k = kit();
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);

      const [primeira, segunda] = await Promise.all([
        issue(k, branch, billId),
        sweep(k.service),
      ]);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      const desfechos = [outcomeOf(primeira), ...Object.keys(segunda.outcomes)];
      expect(desfechos).toContain('AUTHORIZED');

      const depois = await issue(k, branch, billId);
      expect(depois).toMatchObject({
        outcome: 'ALREADY_DONE',
        status: 'AUTHORIZED',
      });
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      expect(await documentsOf(branch, billId)).toHaveLength(1);
      const attempts = await attemptsOf(branch, billId);
      expect(attempts.map(({ status }) => status)).toEqual(['SUCCEEDED']);
      const [document] = await documentsOf(branch, billId);
      const created = (await eventsOf(branch, document.id)).filter(
        ({ type }) => type === 'CREATED',
      );
      expect(created).toHaveLength(1);
    },
  );

  ti(
    'resposta perdida: a nota enviada e CONSULTADA antes de reenviar, sem gastar tentativa; a hora da autorizacao vem do protocolo do XML',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 2_500 }],
      });
      const k = kit();
      const numero = nextNumber++;
      k.transport.push('issueNfce', { kind: 'timeout' });
      // A consulta responde 200 (a emissao responde 201).
      k.transport.push('getNfce', autorizada(numero, 200));

      const primeira = await issue(k, branch, billId);
      expect(primeira).toMatchObject({
        outcome: 'PENDING_RETRY',
        code: 'FOCUS_NFE_UNKNOWN_OUTCOME',
      });
      const [enviada] = await documentsOf(branch, billId);
      expect(enviada.status).toBe('PROCESSING');
      const [tentativa] = await attemptsOf(branch, billId);
      // A SEFAZ autorizou 2 s depois do envio (o protocolo do XML diz).
      const recebidaEm = new Date(
        Math.floor(((tentativa.startedAt as Date).getTime() + 2_000) / 1_000) *
          1_000,
      );
      k.transport.push('downloadXml', xmlComProtocolo(recebidaEm));

      const segunda = await issue(k, branch, billId);
      expect(segunda).toMatchObject({ outcome: 'AUTHORIZED', xml: 'STORED' });

      // UMA emissao so: a nota que existe foi lida, nao reenviada.
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      const consultas = k.transport.callsTo('getNfce');
      expect(consultas).toHaveLength(1);
      expect(new URL(consultas[0].url).pathname).toBe(
        `/v2/nfce/${enviada.providerRef}`,
      );
      const attempts = await attemptsOf(branch, billId);
      expect(
        attempts.map(({ idempotencyKey, status, outcomeCode }) => [
          idempotencyKey,
          status,
          outcomeCode,
        ]),
      ).toEqual([
        [`nfce-issue:${billId}:1`, 'FAILED', 'FOCUS_NFE_UNKNOWN_OUTCOME'],
      ]);
      const [document] = await documentsOf(branch, billId);
      expect(document).toMatchObject({
        id: enviada.id,
        status: 'AUTHORIZED',
        number: numero,
      });
      // O prazo de cancelamento conta da autorizacao REAL (o protocolo), nao
      // da hora em que o MaWall descobriu a nota.
      expect(document.authorizedAt).toEqual(recebidaEm);
      expect(document.cancellableUntil).toEqual(
        new Date(recebidaEm.getTime() + 30 * 60_000),
      );
      const diario = await eventsOf(branch, document.id);
      expect(
        diario.map(({ type, detail }) => {
          const value = (detail ?? {}) as Record<string, unknown>;
          return [type, value.source ?? value.authorizedAtFrom ?? null];
        }),
      ).toEqual([
        ['CREATED', null],
        ['SUBMITTED', null],
        ['AUTHORIZED', 'CONSULT'],
        ['XML_STORED', 'XML_PROTOCOL'],
      ]);
      expect(await documentsOf(branch, billId)).toHaveLength(1);
      k.transport.assertEveryCallScripted();
    },
  );

  ti(
    'resposta perdida que nunca chegou: a consulta da 404 e a nota sai de novo com o MESMO ref, na tentativa 2',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 2_500 }],
      });
      const k = kit();
      k.transport.push('issueNfce', { kind: 'timeout' }, autorizada());
      k.transport.push('getNfce', naoEncontrada);
      k.transport.push('downloadXml', xmlOk);

      await issue(k, branch, billId);
      const [enviada] = await documentsOf(branch, billId);
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
      });
      const refs = k.transport
        .callsTo('issueNfce')
        .map((call) => new URL(call.url).searchParams.get('ref'));
      expect(refs).toEqual([enviada.providerRef, enviada.providerRef]);
      const attempts = await attemptsOf(branch, billId);
      expect(
        attempts.map(({ sequence, status }) => [sequence, status]),
      ).toEqual([
        [1, 'FAILED'],
        [2, 'SUCCEEDED'],
      ]);
      const revisions = await prisma.fiscalCalculationRevision.findMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          documentId: enviada.id,
        },
      });
      const dispatches = await prisma.fiscalEmissionDispatch.findMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          documentId: enviada.id,
        },
        orderBy: { requestedAt: 'asc' },
      });
      expect(revisions).toHaveLength(1);
      expect(dispatches).toHaveLength(2);
      expect(new Set(dispatches.map((row) => row.id)).size).toBe(2);
      expect(
        dispatches.every((row) => row.revisionId === revisions[0].id),
      ).toBe(true);
      const sentBodies = k.transport
        .callsTo('issueNfce')
        .map((call) => call.body);
      expect(dispatches.map((row) => row.requestBody)).toEqual(sentBodies);
      expect(dispatches.map((row) => row.payloadHash)).toEqual(
        sentBodies.map((body) =>
          createHash('sha256')
            .update(body as string)
            .digest('hex'),
        ),
      );
      expect(revisions[0].content).not.toHaveProperty('body.data_emissao');
      // A autorizada pelo envio conta o prazo do comeco desse envio (nunca
      // depois da autorizacao real).
      const [document] = await documentsOf(branch, billId);
      expect(document.authorizedAt).toEqual(attempts[1].startedAt);
    },
  );

  ti(
    'retry preserva calculo mesmo se o cadastro atual mudar depois do timeout',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 2500 }],
      });
      const k = kit();
      k.transport.push('issueNfce', { kind: 'timeout' }, autorizada());
      k.transport.push('getNfce', naoEncontrada);
      k.transport.push('downloadXml', xmlOk);
      await issue(k, branch, billId);
      await prisma.categoryFiscalCode.updateMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          categoryId: branch.categoryId,
        },
        data: { ncm: '20091200' },
      });
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
      });
      const { data_emissao: _firstTime, ...first } = sentBody(k, 0);
      const { data_emissao: _secondTime, ...second } = sentBody(k, 1);
      void _firstTime;
      void _secondTime;
      expect(second).toEqual(first);
      const [document] = await documentsOf(branch, billId);
      expect(
        await prisma.fiscalCalculationRevision.count({
          where: {
            tenantId: branch.tenantId,
            branchId: branch.branchId,
            documentId: document.id,
          },
        }),
      ).toBe(1);
      expect(toFiscalDocumentView(document, new Date())).not.toHaveProperty(
        'calculationRevisions',
      );
    },
  );

  ti(
    'retry consulta antes e bloqueia fatos comerciais alterados sem emitir outra versao silenciosa',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 2500 }],
      });
      const k = kit();
      k.transport.push('issueNfce', { kind: 'timeout' }, autorizada());
      k.transport.push('getNfce', naoEncontrada);
      await issue(k, branch, billId);
      await prisma.bill.updateMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          id: billId,
        },
        data: { discountCents: 1 },
      });
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'REVIEW_REQUIRED',
        code: 'FISCAL_SNAPSHOT_SALE_CHANGED',
      });
      expect(k.transport.callsTo('getNfce')).toHaveLength(1);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      await prisma.bill.updateMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          id: billId,
        },
        data: { discountCents: 0 },
      });
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'REVIEW_REQUIRED',
        code: 'FISCAL_SNAPSHOT_SALE_CHANGED',
      });
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      const [beforeReissue] = await documentsOf(branch, billId);
      k.transport.push('getNfce', naoEncontrada);
      k.transport.push('downloadXml', xmlOk);
      expect(
        await k.service.reissueBill(branch, billId, randomUUID()),
      ).toMatchObject({ outcome: 'AUTHORIZED' });
      const [afterReissue] = await documentsOf(branch, billId);
      expect(afterReissue.id).toBe(beforeReissue.id);
      expect(afterReissue.providerRef).toBe(beforeReissue.providerRef);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(2);
      expect(
        await prisma.fiscalCalculationRevision.count({
          where: {
            tenantId: branch.tenantId,
            branchId: branch.branchId,
            documentId: beforeReissue.id,
          },
        }),
      ).toBe(2);
    },
  );

  for (const markedSaleChanged of [false, true]) {
    ti(
      `[REISSUE-CONTEXT] mudar UF pelo cadastro depois de timeout ${markedSaleChanged ? 'e SALE_CHANGED' : 'em PROCESSING'} nao cria outro envio`,
      async () => {
        const branch = await seedBranch(tenantId);
        const billId = await counterBill(branch, {
          payments: [{ method: 'CASH', amountCents: 2500 }],
        });
        const k = kit();
        k.transport.push('issueNfce', { kind: 'timeout' });
        k.transport.push('getNfce', naoEncontrada);
        expect(await issue(k, branch, billId)).toMatchObject({
          outcome: 'PENDING_RETRY',
          code: 'FOCUS_NFE_UNKNOWN_OUTCOME',
        });
        const [originalDocument] = await documentsOf(branch, billId);
        const where = {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          documentId: originalDocument.id,
        };
        const originalRevisions =
          await prisma.fiscalCalculationRevision.findMany({
            where,
          });
        const originalDispatches = await prisma.fiscalEmissionDispatch.findMany(
          {
            where,
          },
        );
        expect(originalRevisions).toHaveLength(1);
        expect(originalDispatches).toHaveLength(1);
        if (markedSaleChanged) {
          const billWhere = {
            tenantId: branch.tenantId,
            branchId: branch.branchId,
            id: billId,
          };
          await prisma.bill.updateMany({
            where: billWhere,
            data: { discountCents: 1 },
          });
          expect(await issue(k, branch, billId)).toMatchObject({
            outcome: 'REVIEW_REQUIRED',
            code: 'FISCAL_SNAPSHOT_SALE_CHANGED',
          });
          await prisma.bill.updateMany({
            where: billWhere,
            data: { discountCents: 0 },
          });
        }
        const profiles = new FiscalProfileService(
          prisma,
          new AuditLogService(prisma),
          new RealtimeService(prisma),
          configService(OPEN_CEILING),
        );
        const actorId = randomUUID();
        await profiles.updateProfile(
          { ...branch, sub: actorId, email: 'fiscal@mawall.invalid' },
          { state: 'RJ', cityIbgeCode: '3304557', cityName: 'Rio de Janeiro' },
        );
        const changedProfile =
          await prisma.branchFiscalProfile.findUniqueOrThrow({
            where: {
              tenantId_branchId: {
                tenantId: branch.tenantId,
                branchId: branch.branchId,
              },
            },
          });
        expect(changedProfile.state).toBe('RJ');
        expect(changedProfile.issuanceEnabledAt).not.toBeNull();

        const result = await k.service.reissueBill(branch, billId, actorId);
        expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
        expect(result).toMatchObject({
          outcome: 'REVIEW_REQUIRED',
          code: 'FISCAL_SNAPSHOT_ISSUER_CHANGED',
        });
        const consultations = k.transport.callsTo('getNfce');
        expect(consultations).toHaveLength(markedSaleChanged ? 2 : 1);
        for (const call of consultations) {
          expect(new URL(call.url).pathname).toBe(
            `/v2/nfce/${originalDocument.providerRef}`,
          );
          expect(call.headers?.Authorization).toBe(
            `Basic ${Buffer.from(`${TOKEN}:`).toString('base64')}`,
          );
        }
        expect(
          await prisma.fiscalCalculationRevision.findMany({ where }),
        ).toEqual(originalRevisions);
        expect(await prisma.fiscalEmissionDispatch.findMany({ where })).toEqual(
          originalDispatches,
        );
        const [after] = await documentsOf(branch, billId);
        expect(after.id).toBe(originalDocument.id);
        expect(after.providerRef).toBe(originalDocument.providerRef);
        expect(after.statusCode).toBe('FISCAL_SNAPSHOT_ISSUER_CHANGED');
        k.transport.assertEveryCallScripted();
      },
    );
  }

  ti(
    'virada 2027 consulta o envio antigo e bloqueia novo POST com calculo de 2026',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 2500 }],
      });
      const k = kit();
      k.transport.push('issueNfce', { kind: 'timeout' });
      k.transport.push('getNfce', naoEncontrada);
      await issue(k, branch, billId);
      expect(
        await k.service.issueBill(branch, billId, {
          trigger: 'SWEEP',
          now: new Date('2027-01-01T03:00:00Z'),
        }),
      ).toMatchObject({
        outcome: 'REVIEW_REQUIRED',
        code: 'FISCAL_SNAPSHOT_PERIOD_CHANGED',
      });
      expect(k.transport.callsTo('getNfce')).toHaveLength(1);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
    },
  );

  ti(
    'legado PROCESSING sem identidade/snapshot nao consulta conta atual nem aceita autorizacao dela',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 2500 }],
      });
      const k = kit();
      const opened = await k.repository.openDocument(branch, {
        billId,
        environment: 'HOMOLOGACAO',
        totalCents: 2500,
        presenceIndicator: 1,
      });
      if (opened.outcome === 'RETRY')
        throw new Error('fixture document unavailable');
      const document = opened.document;
      await prisma.fiscalDocument.updateMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          id: document.id,
        },
        data: { status: 'PROCESSING' },
      });
      await prisma.branchFiscalProfile.update({
        where: {
          tenantId_branchId: {
            tenantId: branch.tenantId,
            branchId: branch.branchId,
          },
        },
        data: { issuerCompanyRef: '999999' },
      });
      k.transport.push('getNfce', autorizada(nextNumber++, 200));
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'REVIEW_REQUIRED',
        code: 'FISCAL_SNAPSHOT_LEGACY_REVIEW',
      });
      expect(
        await k.service.reissueBill(branch, billId, randomUUID()),
      ).toMatchObject({
        outcome: 'REVIEW_REQUIRED',
        code: 'FISCAL_SNAPSHOT_LEGACY_REVIEW',
      });
      expect(k.transport.callsTo('issueNfce')).toHaveLength(0);
      expect(k.transport.callsTo('getNfce')).toHaveLength(0);
      expect((await documentsOf(branch, billId))[0]).toMatchObject({
        status: 'PROCESSING',
        accessKey: null,
        statusCode: 'FISCAL_SNAPSHOT_LEGACY_REVIEW',
      });
      expect(
        await prisma.fiscalCalculationRevision.count({
          where: {
            tenantId: branch.tenantId,
            branchId: branch.branchId,
            documentId: document.id,
          },
        }),
      ).toBe(0);
    },
  );

  ti(
    'revisoes e dispatches sao append-only e o banco recusa bytes cujo hash difere',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 2500 }],
      });
      const k = kit();
      k.transport.push('issueNfce', { kind: 'timeout' });
      await issue(k, branch, billId);
      const [document] = await documentsOf(branch, billId);
      const revision = await prisma.fiscalCalculationRevision.findFirstOrThrow({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          documentId: document.id,
        },
      });
      const dispatch = await prisma.fiscalEmissionDispatch.findFirstOrThrow({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          documentId: document.id,
        },
      });
      await expect(
        db.query(
          'UPDATE "FiscalCalculationRevision" SET "contentHash" = $1 WHERE "id" = $2',
          ['b'.repeat(64), revision.id],
        ),
      ).rejects.toMatchObject({ code: '55000' });
      await expect(
        db.query('DELETE FROM "FiscalEmissionDispatch" WHERE "id" = $1', [
          dispatch.id,
        ]),
      ).rejects.toMatchObject({ code: '55000' });
      const invalidDispatches = [
        {
          body: dispatch.requestBody,
          hash: '0'.repeat(64),
          requestedAt: dispatch.requestedAt,
          constraint: 'FiscalEmissionDispatch_payloadHash_check',
        },
        {
          body: JSON.stringify({
            ...JSON.parse(dispatch.requestBody),
            natureza_operacao: 'Alterada',
          }),
          requestedAt: dispatch.requestedAt,
        },
        {
          body: dispatch.requestBody,
          requestedAt: new Date(dispatch.requestedAt.getTime() + 1_000),
        },
      ];
      for (const invalid of invalidDispatches) {
        await db.query('BEGIN');
        try {
          // Isolate each constraint from the legitimate completed-attempt guard.
          await db.query(
            'UPDATE "FiscalDocumentAttempt" SET "status" = \'SENDING\', "startedAt" = $1, "finishedAt" = NULL WHERE "id" = $2',
            [invalid.requestedAt, dispatch.attemptId],
          );
          await expect(
            db.query(
              `INSERT INTO "FiscalEmissionDispatch"
          ("id", "tenantId", "branchId", "documentId", "attemptId", "revisionId", "requestedAt", "requestBody", "payloadHash")
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
              [
                randomUUID(),
                branch.tenantId,
                branch.branchId,
                document.id,
                dispatch.attemptId,
                revision.id,
                invalid.requestedAt,
                invalid.body,
                invalid.hash ??
                  createHash('sha256').update(invalid.body).digest('hex'),
              ],
            ),
          ).rejects.toMatchObject({
            code: '23514',
            ...(invalid.constraint ? { constraint: invalid.constraint } : {}),
          });
        } finally {
          await db.query('ROLLBACK');
        }
      }
      // Completion and subsequent consultation keep the immutable dispatch.
      k.transport.push('getNfce', autorizada(nextNumber++, 200));
      k.transport.push('downloadXml', xmlOk);
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
      });
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      expect(
        await prisma.fiscalEmissionDispatch.count({
          where: {
            tenantId: branch.tenantId,
            branchId: branch.branchId,
            documentId: document.id,
          },
        }),
      ).toBe(1);
    },
  );

  ti(
    'NOT_SENT comprovado sem inicio, HTTP ou SUBMITTED permite a primeira revisao',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      const opened = await k.repository.openDocument(branch, {
        billId,
        environment: 'HOMOLOGACAO',
        totalCents: 2500,
        presenceIndicator: 1,
        recipientTaxId: null,
        actorId: null,
      });
      if (opened.outcome === 'RETRY')
        throw new Error('Expected an open document');
      const document = opened.document;
      const attempt = await k.repository.openAttempt(branch, {
        documentId: document.id,
        kind: 'ISSUE',
        sequence: 1,
        requestedBy: null,
      });
      if (attempt.outcome !== 'OPENED')
        throw new Error('Expected an open attempt');
      await prisma.fiscalDocumentAttempt.updateMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          id: attempt.attempt.id,
        },
        data: {
          status: 'FAILED',
          outcomeCode: 'NOT_SENT',
          finishedAt: new Date(),
        },
      });
      await prisma.fiscalDocument.updateMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          id: document.id,
        },
        data: {
          status: 'REJECTED',
          statusCode: 'FISCAL_NFCE_ITEM_CODES_MISSING',
        },
      });
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      expect(
        await k.service.reissueBill(branch, billId, randomUUID()),
      ).toMatchObject({ outcome: 'AUTHORIZED' });
      expect(k.transport.callsTo('getNfce')).toHaveLength(0);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      expect(
        await prisma.fiscalCalculationRevision.count({
          where: {
            tenantId: branch.tenantId,
            branchId: branch.branchId,
            documentId: document.id,
          },
        }),
      ).toBe(1);
    },
  );

  ti(
    'banco exige estrutura completa e revisao PROFILE da mesma filial no calculo',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      k.transport.push('issueNfce', { kind: 'timeout' });
      await issue(k, branch, billId);
      const [document] = await documentsOf(branch, billId);
      const where = { tenantId: branch.tenantId, branchId: branch.branchId };
      const revision = await prisma.fiscalCalculationRevision.findFirstOrThrow({
        where: {
          ...where,
          documentId: document.id,
        },
      });
      const category =
        await prisma.fiscalConfigurationRevision.findFirstOrThrow({
          where: {
            ...where,
            kind: 'CATEGORY',
          },
        });
      const insert = (
        content: unknown,
        profileId = revision.profileRevisionId,
      ) =>
        db.query(
          `
      INSERT INTO "FiscalCalculationRevision" ("id", "tenantId", "branchId", "documentId", "sequence", "profileRevisionId", "content", "contentHash")
      VALUES ($1,$2,$3,$4,2,$5,$6::jsonb,$7)`,
          [
            randomUUID(),
            branch.tenantId,
            branch.branchId,
            document.id,
            profileId,
            JSON.stringify(content),
            revision.contentHash,
          ],
        );
      const content = JSON.parse(JSON.stringify(revision.content)) as Record<
        string,
        unknown
      >;
      for (const property of [
        'schemaVersion',
        'body',
        'issuer',
        'sale',
        'totalCents',
        'factsHash',
      ]) {
        const missing = { ...content };
        delete missing[property];
        await expect(insert(missing)).rejects.toMatchObject({ code: '23514' });
        await expect(
          insert({ ...content, [property]: null }),
        ).rejects.toMatchObject({ code: '23514' });
      }
      await expect(
        insert({ ...content, schemaVersion: 2 }),
      ).rejects.toMatchObject({ code: '23514' });
      const configuration = content.configuration as Record<string, unknown>;
      await expect(
        insert(
          {
            ...content,
            configuration: { ...configuration, profileRevisionId: category.id },
          },
          category.id,
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        insert({
          ...content,
          configuration: { ...configuration, profileRevisionId: randomUUID() },
        }),
      ).rejects.toMatchObject({ code: '23514' });
    },
  );

  ti(
    'rejeicao da SEFAZ explicada: SEFAZ_778 com a frase e o campo; nao volta sozinha; Emitir de novo reenvia a MESMA nota',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 2_500 }],
      });
      const k = kit();
      k.transport.push(
        'issueNfce',
        recusada('778', 'items[0].codigo_ncm'),
        autorizada(),
      );
      k.transport.push('downloadXml', xmlOk);

      const result = await issue(k, branch, billId);
      expect(result).toMatchObject({
        outcome: 'REJECTED',
        rejection: {
          code: 'SEFAZ_778',
          owner: 'ACCOUNTANT',
          retry: 'AFTER_FIX',
          fields: ['items[0].codigo_ncm'],
          sefazStatus: '778',
        },
      });
      const [rejeitada] = await documentsOf(branch, billId);
      expect(rejeitada).toMatchObject({
        status: 'REJECTED',
        statusCode: 'SEFAZ_778',
        statusMessage:
          'O NCM de um produto nao existe. Peca o NCM certo ao contador.',
      });
      const events = await eventsOf(branch, rejeitada.id);
      const recusa = events.find(({ type }) => type === 'REJECTED');
      expect(recusa?.detail).toEqual({
        code: 'SEFAZ_778',
        owner: 'ACCOUNTANT',
        retry: 'AFTER_FIX',
        fields: ['items[0].codigo_ncm'],
        sefazStatus: '778',
      });

      // Nem o fechamento repetido nem a passada reenviam a rejeitada.
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'ALREADY_DONE',
        status: 'REJECTED',
      });
      await sweep(k.service);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);

      // "Emitir de novo": a MESMA nota, o MESMO ref, autorizada.
      const reemitida = await harness.runInTenant(tenantId, () =>
        k.service.reissueBill(branch, billId, randomUUID()),
      );
      expect(reemitida).toMatchObject({ outcome: 'AUTHORIZED' });
      const refs = k.transport
        .callsTo('issueNfce')
        .map((call) => new URL(call.url).searchParams.get('ref'));
      expect(refs).toEqual([rejeitada.providerRef, rejeitada.providerRef]);
      const revisions = await prisma.fiscalCalculationRevision.findMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          documentId: rejeitada.id,
        },
        orderBy: { sequence: 'asc' },
      });
      expect(revisions.map(({ sequence }) => sequence)).toEqual([1, 2]);
      expect(revisions[1].actorId).not.toBeNull();
      const notas = await documentsOf(branch, billId);
      expect(notas.map(({ id, status }) => [id, status])).toEqual([
        [rejeitada.id, 'AUTHORIZED'],
      ]);
      const diario = await eventsOf(branch, rejeitada.id);
      expect(diario.map(({ type, fromStatus }) => [type, fromStatus])).toEqual([
        ['CREATED', null],
        ['SUBMITTED', 'PENDING'],
        ['REJECTED', 'PROCESSING'],
        ['SUBMITTED', 'REJECTED'],
        ['AUTHORIZED', 'PROCESSING'],
        ['XML_STORED', null],
      ]);
    },
  );

  ti(
    'recusa do montador sem ir a Focus: produto sem codigo vira nota rejeitada com FISCAL_NFCE_ITEM_CODES_MISSING',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        productId: branch.productWithoutCodesId,
        payments: [{ method: 'CASH', amountCents: 2_500 }],
      });
      const k = kit();
      const result = await issue(k, branch, billId);
      expect(result).toMatchObject({
        outcome: 'REJECTED',
        rejection: {
          code: 'FISCAL_NFCE_ITEM_CODES_MISSING',
          owner: 'ACCOUNTANT',
          retry: 'AFTER_FIX',
        },
      });
      const [document] = await documentsOf(branch, billId);
      expect(document).toMatchObject({
        status: 'REJECTED',
        statusCode: 'FISCAL_NFCE_ITEM_CODES_MISSING',
        statusMessage:
          'Um produto esta sem codigo fiscal. Complete o codigo e emita de novo.',
      });
      expect(await attemptsOf(branch, billId)).toHaveLength(0);
      expect(k.transport.calls).toHaveLength(0);
    },
  );

  ti(
    'nada sai com o teto fechado, com a filial desligada, com producao fechada nem para a venda de antes de ligar',
    async () => {
      const ligada = await seedBranch(tenantId);
      const desligada = await seedBranch(tenantId, { enabledAt: null });
      const producao = await seedBranch(tenantId, { environment: 'PRODUCAO' });
      const pagamento: PaymentSeed[] = [{ method: 'CASH', amountCents: 2_500 }];
      const naLigada = await counterBill(ligada, { payments: pagamento });
      const naDesligada = await counterBill(desligada, {
        payments: pagamento,
      });
      const naProducao = await counterBill(producao, { payments: pagamento });
      const antes = await counterBill(ligada, {
        payments: pagamento,
        closedAt: new Date(Date.now() - 2 * 60 * 60_000),
      });

      // Teto global fechado (o padrao): nada, nem a passada consulta.
      const fechado = kit({});
      expect(await issue(fechado, ligada, naLigada)).toEqual({
        outcome: 'SKIPPED',
        reason: 'CEILING_CLOSED',
      });
      expect(await sweep(fechado.service)).toMatchObject({
        ceiling: 'CLOSED',
        branches: 0,
        bills: 0,
      });

      // Teto aberto so para homologacao.
      const k = kit();
      expect(await issue(k, desligada, naDesligada)).toEqual({
        outcome: 'SKIPPED',
        reason: 'NOT_ENABLED',
      });
      expect(await issue(k, producao, naProducao)).toEqual({
        outcome: 'SKIPPED',
        reason: 'PRODUCTION_CLOSED',
      });
      expect(await issue(k, ligada, antes)).toEqual({
        outcome: 'SKIPPED',
        reason: 'BEFORE_ENABLED',
      });

      // A passada so acha a conta devida da filial ligada.
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      const passada = await sweep(k.service);
      expect(passada.outcomes).toEqual({ AUTHORIZED: 1 });
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      for (const [branch, billId] of [
        [desligada, naDesligada],
        [producao, naProducao],
        [ligada, antes],
      ] as const) {
        expect(await documentsOf(branch, billId)).toHaveLength(0);
      }
      expect(await documentsOf(ligada, naLigada)).toHaveLength(1);
      expect(fechado.transport.calls).toHaveLength(0);
    },
  );

  ti(
    'delivery so no despacho: antes nada sai; despachado, a passada emite com indPres 4, CPF, endereco, e o Pix sai integrado quando a cobranca traz o endToEndId (semeado: o escritor e do trilho de pagamentos)',
    async () => {
      const branch = await seedBranch(tenantId);
      const { billId, deliveryId } = await deliveryBill(branch);
      const k = kit();
      // O "CPF na nota", dado antes do despacho (o passo F5 chama): a nota
      // aberta o guarda. CPF torto nao entra.
      const actor = randomUUID();
      expect(
        await harness.runInTenant(tenantId, () =>
          k.service.recordRecipient(branch, billId, '123.456.789-00', actor),
        ),
      ).toEqual({ outcome: 'INVALID' });
      const aberta = await harness.runInTenant(tenantId, () =>
        k.service.recordRecipient(branch, billId, '123.456.789-09', actor),
      );
      expect(aberta.outcome).toBe('RECORDED');

      // A nota criada espera o despacho (com o respiro tocado).
      expect(await issue(k, branch, billId)).toEqual({
        outcome: 'WAITING',
        documentId: aberta.outcome === 'RECORDED' ? aberta.documentId : '',
        reason: 'NOT_DUE',
      });
      const naLoja = await sweep(k.service);
      expect(naLoja.bills).toBe(0);
      expect(k.transport.calls).toHaveLength(0);

      await dispatch(branch, deliveryId);
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      const despachado = await sweep(k.service);
      expect(despachado.outcomes).toEqual({ AUTHORIZED: 1 });

      const body = sentBody(k);
      expect(body).toMatchObject({
        presenca_comprador: '4',
        indicador_intermediario: '0',
        cpf_destinatario: CPF,
        nome_destinatario:
          'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL',
        logradouro_destinatario: 'Rua das Flores',
        numero_destinatario: '42',
        bairro_destinatario: 'Jardim',
        municipio_destinatario: 'Sao Paulo',
        uf_destinatario: 'SP',
        cep_destinatario: '01310100',
      });
      // O Pix do QR dinamico com o endToEndId NA COBRANCA (semeado acima, em
      // `deliveryBill`): integrado, o endToEndId como autorizacao. Em
      // producao a coluna ainda nao e escrita por ninguem (fora do F3).
      expect(body.formas_pagamento).toEqual([
        {
          forma_pagamento: '17',
          valor_pagamento: '30.00',
          tipo_integracao: '1',
          cnpj_credenciadora: '10573521000191',
          numero_autorizacao: E2E,
        },
      ]);
      // A taxa de entrega vai como outras despesas (padrao do perfil).
      const [item] = body.items as Array<Record<string, string>>;
      expect(item.valor_outras_despesas).toBe('5.00');

      const [document] = await documentsOf(branch, billId);
      expect(document).toMatchObject({
        id: aberta.outcome === 'RECORDED' ? aberta.documentId : '',
        status: 'AUTHORIZED',
        presenceIndicator: 4,
        recipientTaxId: CPF,
        totalCents: 3_000,
      });
    },
  );

  ti(
    'CPF salvo no checkout e relido do ticket no despacho sem alterar o Pix',
    async () => {
      const branch = await seedBranch(tenantId);
      const { billId, deliveryId } = await deliveryBill(branch, {
        fiscalRecipientTaxId: CPF,
      });
      const k = kit();
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'SKIPPED',
        reason: 'NOT_DUE',
      });
      expect(k.transport.calls).toHaveLength(0);
      await dispatch(branch, deliveryId);
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      expect((await sweep(k.service)).outcomes).toEqual({ AUTHORIZED: 1 });
      expect(sentBody(k)).toMatchObject({
        cpf_destinatario: CPF,
        presenca_comprador: '4',
        formas_pagamento: [
          expect.objectContaining({
            forma_pagamento: '17',
            valor_pagamento: '30.00',
          }),
        ],
      });
      expect(await documentsOf(branch, billId)).toEqual([
        expect.objectContaining({
          recipientTaxId: CPF,
          totalCents: 3_000,
          status: 'AUTHORIZED',
        }),
      ]);
    },
  );

  ti(
    'delivery despachado sem CPF ESPERA: nenhuma nota rejeitada, nada na Focus, e a passada nao gasta vez com ele',
    async () => {
      const branch = await seedBranch(tenantId);
      const { billId, deliveryId } = await deliveryBill(branch);
      await dispatch(branch, deliveryId);
      const k = kit();
      const passada = await sweep(k.service);
      expect(passada).toMatchObject({ bills: 0, outcomes: {} });
      expect(await issue(k, branch, billId)).toEqual({
        outcome: 'SKIPPED',
        reason: 'AWAITS_RECIPIENT',
      });
      expect(await documentsOf(branch, billId)).toHaveLength(0);
      expect(k.transport.calls).toHaveLength(0);

      // Com o CPF dado depois do despacho, a passada seguinte emite.
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      expect(
        await harness.runInTenant(tenantId, () =>
          k.service.recordRecipient(branch, billId, CPF, randomUUID()),
        ),
      ).toMatchObject({ outcome: 'RECORDED' });
      expect((await sweep(k.service)).outcomes).toEqual({ AUTHORIZED: 1 });
      expect(sentBody(k)).toMatchObject({ cpf_destinatario: CPF });
    },
  );

  ti(
    'os pagamentos na nota: Mini nao integrada (2) com o comprovante, Smart integrada (1), cartao online (1) e dinheiro com troco',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        quantity: 2,
        payments: [
          {
            method: 'CREDIT_MACHINE',
            amountCents: 1_000,
            receipt: { cardType: 'credit', brand: 'master', auth: 'A1B2C3' },
          },
          {
            method: 'CARD_TERMINAL_DEBIT',
            amountCents: 1_500,
            charge: {
              rail: 'TERMINAL',
              terminalKind: 'debit',
              brand: 'debvisa',
              auth: '654321',
            },
          },
          {
            method: 'CARD_ONLINE',
            amountCents: 2_000,
            charge: {
              rail: 'CARD',
              brand: 'visa',
              cardPaymentType: 'credit_card',
              auth: '111222',
            },
          },
          { method: 'CASH', amountCents: 500, changeCents: 500 },
        ],
      });
      const k = kit();
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
      });
      const body = sentBody(k);
      expect(body.formas_pagamento).toEqual([
        {
          forma_pagamento: '03',
          valor_pagamento: '10.00',
          tipo_integracao: '2',
          cnpj_credenciadora: '10573521000191',
          bandeira_operadora: '02',
          numero_autorizacao: 'A1B2C3',
        },
        {
          forma_pagamento: '04',
          valor_pagamento: '15.00',
          tipo_integracao: '1',
          cnpj_credenciadora: '10573521000191',
          bandeira_operadora: '01',
          numero_autorizacao: '654321',
        },
        {
          forma_pagamento: '03',
          valor_pagamento: '20.00',
          tipo_integracao: '1',
          cnpj_credenciadora: '10573521000191',
          bandeira_operadora: '01',
          numero_autorizacao: '111222',
        },
        { forma_pagamento: '01', valor_pagamento: '10.00' },
      ]);
      expect(body.valor_troco).toBe('5.00');
    },
  );

  // -------------------------------------------------------------------------
  // Recuperacao: os caminhos de corrida e de estado sem saida.
  // -------------------------------------------------------------------------

  const dinheiro: PaymentSeed[] = [{ method: 'CASH', amountCents: 2_500 }];

  ti(
    'SEFAZ fora do ar (108): a nota fica ENVIADA, respira, e a passada a reenvia sozinha com o MESMO ref, sem nota rejeitada',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      k.transport.push(
        'issueNfce',
        recusada('108', 'data_emissao'),
        autorizada(),
      );
      // A consulta devolve a recusa que a Focus guardou: o reenvio resolve.
      k.transport.push('getNfce', recusada('108', 'data_emissao', 200));
      k.transport.push('downloadXml', xmlOk);

      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'PENDING_RETRY',
        code: 'SEFAZ_108',
      });
      const [enviada] = await documentsOf(branch, billId);
      expect(enviada).toMatchObject({ status: 'PROCESSING', statusCode: null });

      // Antes do respiro a passada nem olha a nota.
      expect(await sweep(k.service)).toMatchObject({ bills: 0 });
      expect(k.transport.callsTo('getNfce')).toHaveLength(0);

      await lookedAgo(enviada.id, 2 * 60_000);
      expect((await sweep(k.service)).outcomes).toEqual({ AUTHORIZED: 1 });
      const refs = k.transport
        .callsTo('issueNfce')
        .map((call) => new URL(call.url).searchParams.get('ref'));
      expect(refs).toEqual([enviada.providerRef, enviada.providerRef]);
      const attempts = await attemptsOf(branch, billId);
      expect(
        attempts.map(({ sequence, status, outcomeCode }) => [
          sequence,
          status,
          outcomeCode,
        ]),
      ).toEqual([
        [1, 'FAILED', 'SEFAZ_108'],
        [2, 'SUCCEEDED', 'AUTHORIZED'],
      ]);
      const diario = await eventsOf(branch, enviada.id);
      expect(diario.map(({ type }) => type)).toEqual([
        'CREATED',
        'SUBMITTED',
        'SUBMITTED',
        'AUTHORIZED',
        'XML_STORED',
      ]);
    },
  );

  ti(
    'o pedido que nem saiu (disjuntor aberto) devolve a tentativa: a proxima ida usa a MESMA sequencia',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      k.transport.push('issueNfce', { kind: 'never-dispatched' }, autorizada());
      k.transport.push('getNfce', naoEncontrada);
      k.transport.push('downloadXml', xmlOk);

      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'PENDING_RETRY',
        code: 'FOCUS_NFE_TRANSIENT',
      });
      const [devolvida] = await attemptsOf(branch, billId);
      expect(devolvida).toMatchObject({
        sequence: 1,
        status: 'PENDING',
        startedAt: null,
        finishedAt: null,
      });

      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
      });
      const attempts = await attemptsOf(branch, billId);
      expect(
        attempts.map(({ sequence, status, outcomeCode }) => [
          sequence,
          status,
          outcomeCode,
        ]),
      ).toEqual([[1, 'SUCCEEDED', 'AUTHORIZED']]);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(2);
      const dispatches = await prisma.fiscalEmissionDispatch.findMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          attemptId: devolvida.id,
        },
      });
      expect(dispatches).toHaveLength(2);
      expect(new Set(dispatches.map(({ id }) => id)).size).toBe(2);
      expect(new Set(dispatches.map(({ revisionId }) => revisionId)).size).toBe(
        1,
      );
    },
  );

  ti(
    'tentativas esgotadas (100 por conta): a autorizada na Focus e reconhecida pela consulta, nunca marcada rejeitada; a que a Focus nao tem fica rejeitada, e Emitir de novo nao bate no teto',
    async () => {
      const branch = await seedBranch(tenantId);
      const autorizadaNaFocus = await counterBill(branch, {
        payments: dinheiro,
      });
      const nuncaChegou = await counterBill(branch, { payments: dinheiro });

      // As duas notas sairam e a resposta se perdeu; depois, 99 voltas sem
      // desfecho gastaram o resto das tentativas.
      const antes = kit();
      antes.transport.push('issueNfce', { kind: 'timeout' });
      for (const billId of [autorizadaNaFocus, nuncaChegou]) {
        await issue(antes, branch, billId);
        const [document] = await documentsOf(branch, billId);
        await spendAttempts(branch, billId, document.id);
      }

      // (1) A Focus tem a nota autorizada: a consulta a reconhece, sem 101.
      const numero = nextNumber++;
      const k = kit();
      k.transport.push('getNfce', autorizada(numero, 200));
      k.transport.push('downloadXml', xmlOk);
      expect(await issue(k, branch, autorizadaNaFocus)).toMatchObject({
        outcome: 'AUTHORIZED',
      });
      const [salva] = await documentsOf(branch, autorizadaNaFocus);
      expect(salva).toMatchObject({ status: 'AUTHORIZED', number: numero });
      expect(await attemptsOf(branch, autorizadaNaFocus)).toHaveLength(100);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(0);

      // (2) A Focus nao tem a nota: so entao ela fica rejeitada, explicada.
      const vazia = kit();
      vazia.transport.push('getNfce', naoEncontrada);
      expect(await issue(vazia, branch, nuncaChegou)).toMatchObject({
        outcome: 'REJECTED',
        rejection: { code: 'FISCAL_NFCE_ATTEMPTS_EXHAUSTED', owner: 'MAWALL' },
      });
      const [travada] = await documentsOf(branch, nuncaChegou);
      expect(travada).toMatchObject({
        status: 'REJECTED',
        statusCode: 'FISCAL_NFCE_ATTEMPTS_EXHAUSTED',
        statusMessage:
          'A nota passou do limite de tentativas. Fale com o suporte do MaWall.',
      });

      // (3) "Emitir de novo": desfecho nomeado, nada escrito, nada enviado.
      const diarioAntes = await eventsOf(branch, travada.id);
      const reemitida = await harness.runInTenant(tenantId, () =>
        vazia.service.reissueBill(branch, nuncaChegou, randomUUID()),
      );
      expect(reemitida).toEqual({
        outcome: 'EXHAUSTED',
        documentId: travada.id,
      });
      expect(await eventsOf(branch, travada.id)).toHaveLength(
        diarioAntes.length,
      );
      const [depois] = await documentsOf(branch, nuncaChegou);
      expect(depois).toMatchObject({
        status: 'REJECTED',
        statusCode: 'FISCAL_NFCE_ATTEMPTS_EXHAUSTED',
      });
      expect(vazia.transport.callsTo('issueNfce')).toHaveLength(0);
      expect(await attemptsOf(branch, nuncaChegou)).toHaveLength(100);
    },
  );

  ti(
    'SENDING de outra execucao: a recente (menos de 2 min) e respeitada; a velha morreu no meio, vira STALE_SENDING e a nota segue',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      k.transport.push('issueNfce', { kind: 'timeout' }, autorizada());
      k.transport.push('getNfce', naoEncontrada);
      k.transport.push('downloadXml', xmlOk);
      await issue(k, branch, billId);
      const [tentativa] = await attemptsOf(branch, billId);
      const emVoo = (ms: number) =>
        db.query(
          `UPDATE "FiscalDocumentAttempt"
              SET "status" = 'SENDING', "finishedAt" = NULL,
                  "outcomeCode" = NULL, "startedAt" = $1
            WHERE "id" = $2`,
          [new Date(Date.now() - ms), tentativa.id],
        );

      await emVoo(10_000);
      expect(await issue(k, branch, billId)).toEqual({ outcome: 'BUSY' });
      expect(k.transport.calls).toHaveLength(1);

      await emVoo(3 * 60_000);
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
      });
      const attempts = await attemptsOf(branch, billId);
      expect(
        attempts.map(({ sequence, status, outcomeCode }) => [
          sequence,
          status,
          outcomeCode,
        ]),
      ).toEqual([
        [1, 'FAILED', 'STALE_SENDING'],
        [2, 'SUCCEEDED', 'AUTHORIZED'],
      ]);
    },
  );

  ti(
    'autorizada sem protocolo legivel fica ENVIADA (AUTHORIZED_INCOMPLETE) e a consulta seguinte completa, sem reenviar',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const numero = nextNumber++;
      const incompleta = autorizada(numero) as {
        status: number;
        body: Record<string, unknown>;
      };
      delete incompleta.body.numero_protocolo;
      const k = kit();
      k.transport.push('issueNfce', incompleta);
      k.transport.push('getNfce', autorizada(numero, 200));
      k.transport.push('downloadXml', xmlOk);

      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'PENDING_RETRY',
        code: 'AUTHORIZED_INCOMPLETE',
      });
      const [enviada] = await documentsOf(branch, billId);
      expect(enviada).toMatchObject({ status: 'PROCESSING', accessKey: null });

      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
      });
      const attempts = await attemptsOf(branch, billId);
      expect(
        attempts.map(({ status, outcomeCode }) => [status, outcomeCode]),
      ).toEqual([['FAILED', 'AUTHORIZED_INCOMPLETE']]);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      const [document] = await documentsOf(branch, billId);
      expect(document).toMatchObject({
        status: 'AUTHORIZED',
        number: numero,
        authorizationProtocol: '135260000000001',
        authorizedAt: attempts[0].startedAt,
      });
    },
  );

  ti(
    'o XML que falhou na autorizacao e guardado pela passada, depois do respiro (antes dele a Focus nem e consultada)',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const numero = nextNumber++;
      const k = kit();
      k.transport.push('issueNfce', autorizada(numero));
      k.transport.push(
        'downloadXml',
        { status: 500, body: { codigo: 'erro_interno', mensagem: 'fora' } },
        xmlOk,
      );
      k.transport.push('getNfce', autorizada(numero, 200));

      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
        xml: 'FAILED',
      });
      const [semXml] = await documentsOf(branch, billId);
      expect(semXml).toMatchObject({
        status: 'AUTHORIZED',
        xmlStorageKey: null,
        xmlSha256: null,
      });

      expect(await sweep(k.service)).toMatchObject({ xml: 0 });
      expect(k.transport.callsTo('getNfce')).toHaveLength(0);

      await lookedAgo(semXml.id, 2 * 60_000);
      expect(await sweep(k.service)).toMatchObject({ bills: 0, xml: 1 });
      const [comXml] = await documentsOf(branch, billId);
      const key = buildFiscalXmlKey({
        scope: branch,
        accessKey: chave(numero),
        kind: 'AUTHORIZATION',
      });
      expect(comXml.xmlStorageKey).toBe(key);
      const bytes = await k.store.get(branch, key, comXml.xmlSha256 as string);
      expect(bytes.toString('utf8')).toContain('<cStat>100</cStat>');
      const guardados = (await eventsOf(branch, comXml.id)).filter(
        ({ type }) => type === 'XML_STORED',
      );
      expect(guardados).toHaveLength(1);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
    },
  );

  ti(
    'HTML 200, XML de outra identidade e XML malformado nunca ocupam a chave imutavel; recupera o correto',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const numero = nextNumber++;
      const k = kit();
      k.transport.push('issueNfce', autorizada(numero));
      k.transport.push('getNfce', autorizada(numero, 200));
      k.transport.push(
        'downloadXml',
        {
          status: 200,
          body: '<html><body>Temporary gateway failure</body></html>',
        },
        {
          status: 200,
          body: authorizedXmlFixture({ accessKey: chave(numero + 1) }),
        },
        { status: 200, body: '<nfeProc><NFe>' },
        xmlOk,
      );
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
        xml: 'FAILED',
      });
      for (let retry = 0; retry < 2; retry += 1) {
        const [pending] = await documentsOf(branch, billId);
        expect(pending.xmlStorageKey).toBeNull();
        expect(
          (await eventsOf(branch, pending.id)).filter(
            (event) => event.type === 'XML_STORED',
          ),
        ).toHaveLength(0);
        await lookedAgo(pending.id, 2 * 60_000);
        expect(await sweep(k.service)).toMatchObject({ xml: 0 });
      }
      const [pending] = await documentsOf(branch, billId);
      await lookedAgo(pending.id, 2 * 60_000);
      expect(await sweep(k.service)).toMatchObject({ xml: 1 });
      const [recovered] = await documentsOf(branch, billId);
      expect(recovered.xmlStorageKey).toBe(
        buildFiscalXmlKey({
          scope: branch,
          accessKey: chave(numero),
          kind: 'AUTHORIZATION',
        }),
      );
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      k.transport.assertEveryCallScripted();
    },
  );

  ti(
    'XML legado invalido e preservado, validacao concorrente registra uma quarentena e reparo usa hash imutavel',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const numero = nextNumber++;
      const k = kit();
      k.transport.push('issueNfce', autorizada(numero));
      k.transport.push('downloadXml', { status: 503 }, xmlOk);
      k.transport.push('getNfce', autorizada(numero, 200));
      await issue(k, branch, billId);
      const [document] = await documentsOf(branch, billId);
      const legacyKey = buildFiscalXmlKey({
        scope: branch,
        accessKey: chave(numero),
        kind: 'AUTHORIZATION',
      });
      const invalidXml = Buffer.from(
        '<html><body>Old provider gateway response</body></html>',
      );
      const legacy = await k.store.put(branch, legacyKey, invalidXml);
      await harness.runInTenant(branch.tenantId, () =>
        prisma.fiscalDocument.update({
          where: { id: document.id },
          data: { xmlStorageKey: legacy.key, xmlSha256: legacy.sha256 },
        }),
      );
      const danfe = new FiscalDanfeService(prisma, k.store);
      const reads = await Promise.allSettled(
        [1, 2].map(() =>
          harness.runInTenant(branch.tenantId, () =>
            danfe.danfe({ sub: 'cashier', ...branch } as never, document.id),
          ),
        ),
      );
      expect(reads.every((result) => result.status === 'rejected')).toBe(true);
      const quarantines = (await eventsOf(branch, document.id)).filter(
        (event) =>
          (event.detail as { reason?: string } | null)?.reason ===
          'XML_IDENTITY_INVALID',
      );
      expect(quarantines).toHaveLength(1);
      expect(await k.store.get(branch, legacy.key, legacy.sha256)).toEqual(
        invalidXml,
      );
      await lookedAgo(document.id, 2 * 60_000);
      expect(await sweep(k.service)).toMatchObject({ xml: 1 });
      const [repaired] = await documentsOf(branch, billId);
      expect(repaired.xmlStorageKey).toBe(
        legacyKey.replace('-nfce.xml', `-nfce-${repaired.xmlSha256}.xml`),
      );
      expect(await k.store.get(branch, legacy.key, legacy.sha256)).toEqual(
        invalidXml,
      );
      const printed = await harness.runInTenant(branch.tenantId, () =>
        danfe.danfe({ sub: 'cashier', ...branch } as never, document.id),
      );
      expect(printed.data.totalCents).toBe(2500);
      expect(
        (await eventsOf(branch, document.id)).filter(
          (event) => event.type === 'XML_STORED',
        ),
      ).toHaveLength(1);
      // The expanded database CHECK still binds the revision to its actual hash.
      await expect(
        harness.runInTenant(branch.tenantId, () =>
          prisma.fiscalDocument.update({
            where: { id: document.id },
            data: {
              xmlStorageKey: repaired.xmlStorageKey!.replace(
                repaired.xmlSha256!,
                '0'.repeat(64),
              ),
            },
          }),
        ),
      ).rejects.toThrow();
    },
  );

  ti(
    'contingencia e denegada nao voltam sozinhas: nem o fechamento repetido nem a passada reenviam, e nenhuma nota nova nasce',
    async () => {
      const branch = await seedBranch(tenantId);
      const offline = await counterBill(branch, { payments: dinheiro });
      const negada = await counterBill(branch, { payments: dinheiro });

      const k1 = kit();
      k1.transport.push('issueNfce', emContingencia());
      expect(await issue(k1, branch, offline)).toMatchObject({
        outcome: 'CONTINGENCY',
      });
      const [contingencia] = await documentsOf(branch, offline);
      expect(contingencia).toMatchObject({
        status: 'CONTINGENCY',
        authorizationProtocol: null,
        authorizedAt: null,
      });
      expect(contingencia.accessKey).toMatch(/^[0-9]{44}$/u);

      const k2 = kit();
      k2.transport.push('issueNfce', denegada());
      expect(await issue(k2, branch, negada)).toMatchObject({
        outcome: 'DENIED',
        rejection: { code: 'SEFAZ_302', owner: 'ACCOUNTANT' },
      });
      const [denegadaNota] = await documentsOf(branch, negada);
      expect(denegadaNota).toMatchObject({
        status: 'DENIED',
        statusCode: 'SEFAZ_302',
        statusMessage:
          'A SEFAZ denegou a nota: cliente irregular. Fale com o contador.',
      });

      for (const [k, billId, status] of [
        [k1, offline, 'CONTINGENCY'],
        [k2, negada, 'DENIED'],
      ] as const) {
        expect(await issue(k, branch, billId)).toMatchObject({
          outcome: 'ALREADY_DONE',
          status,
        });
        const [document] = await documentsOf(branch, billId);
        await lookedAgo(document.id, 2 * 60 * 60_000);
      }
      // A passada CONSULTA a contingencia (a Focus ainda nao transmitiu), mas
      // nunca reenvia nenhuma das duas.
      const key = contingencia.accessKey as string;
      k1.transport.push('getNfce', {
        status: 200,
        body: {
          status: 'autorizado',
          chave_nfe: `NFe${key}`,
          numero: String(Number(key.slice(25, 34))),
          serie: '1',
          contingencia_offline: true,
          contingencia_offline_efetivada: false,
        },
      });
      expect(await sweep(k1.service)).toMatchObject({
        bills: 0,
        outcomes: { CONTINGENCY_WAITING: 1 },
      });
      expect(k1.transport.callsTo('issueNfce')).toHaveLength(1);
      expect(k1.transport.callsTo('getNfce')).toHaveLength(1);
      expect(k2.transport.calls).toHaveLength(1);
      expect(await documentsOf(branch, negada)).toHaveLength(1);
      expect(await documentsOf(branch, offline)).toHaveLength(1);
      expect((await documentsOf(branch, offline))[0].status).toBe(
        'CONTINGENCY',
      );
    },
  );

  ti(
    'a contingencia EFETIVADA vira autorizada pela passada: protocolo, prazo de cancelamento, o diario CONTINGENCY_CONFIRMED e o XML',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      const numero = nextNumber++;
      k.transport.push('issueNfce', emContingencia(numero));
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'CONTINGENCY',
      });
      const [antes] = await documentsOf(branch, billId);
      await lookedAgo(antes.id, 2 * 60 * 60_000);

      const protocol = '13526000000000001';
      const efetivada = autorizada(numero, 200, undefined, protocol);
      k.transport.push('getNfce', efetivada);
      k.transport.push('downloadXml', xmlOk);
      expect(await sweep(k.service)).toMatchObject({
        outcomes: { CONTINGENCY_CONFIRMED: 1 },
      });

      const [depois] = await documentsOf(branch, billId);
      expect(depois).toMatchObject({
        status: 'AUTHORIZED',
        accessKey: chave(numero),
        authorizationProtocol: protocol,
        statusCode: 'SEFAZ_100',
      });
      expect(depois.xmlStorageKey).not.toBeNull();
      const authorizedAt = depois.authorizedAt as Date;
      expect(
        (depois.cancellableUntil as Date).getTime() - authorizedAt.getTime(),
      ).toBe(30 * 60_000);
      // O piso nunca depois da emissao em contingencia (a tentativa).
      const [tentativa] = await attemptsOf(branch, billId);
      expect(authorizedAt.getTime()).toBeLessThanOrEqual(
        (tentativa.startedAt as Date).getTime(),
      );
      const events = await eventsOf(branch, antes.id);
      expect(events.map(({ type }) => type)).toEqual(
        expect.arrayContaining(['CONTINGENCY_ISSUED', 'CONTINGENCY_CONFIRMED']),
      );
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
    },
  );

  ti(
    'a contingencia RECUSADA depois pela SEFAZ sai da contingencia com o motivo, para alguem decidir',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      k.transport.push('issueNfce', emContingencia());
      await issue(k, branch, billId);
      const [antes] = await documentsOf(branch, billId);
      await lookedAgo(antes.id, 2 * 60 * 60_000);

      k.transport.push('getNfce', recusada('778', 'items[0].ncm', 200));
      expect(await sweep(k.service)).toMatchObject({
        outcomes: { CONTINGENCY_REJECTED: 1 },
      });
      const [depois] = await documentsOf(branch, billId);
      expect(depois).toMatchObject({
        status: 'REJECTED',
        statusCode: 'SEFAZ_778',
      });
      const events = await eventsOf(branch, antes.id);
      expect(events.at(-1)).toMatchObject({
        type: 'REJECTED',
        fromStatus: 'CONTINGENCY',
      });
    },
  );

  ti(
    'a passada: cada nota sai com a hora do PROPRIO envio (a Focus lenta nao envelhece a seguinte) e uma filial leva no maximo 4 contas',
    async () => {
      const branch = await seedBranch(tenantId);
      const contas: string[] = [];
      for (let index = 0; index < 5; index += 1) {
        contas.push(
          await counterBill(branch, {
            payments: dinheiro,
            closedAt: new Date(Date.now() - (10 - index) * 60_000),
          }),
        );
      }
      const k = kit();
      k.transport.push(
        'issueNfce',
        autorizada(nextNumber++, 201, 1_500),
        autorizada(),
        autorizada(),
        autorizada(),
      );
      k.transport.push('downloadXml', xmlOk);

      const passada = await sweep(k.service);
      expect(passada).toMatchObject({
        branches: 1,
        bills: 4,
        outcomes: { AUTHORIZED: 4 },
      });
      const [primeira, segunda] = [0, 1].map((index) =>
        Date.parse(String(sentBody(k, index).data_emissao)),
      );
      expect(segunda - primeira).toBeGreaterThanOrEqual(1_000);
      // A quinta conta fica para a proxima passada.
      expect(await documentsOf(branch, contas[4])).toHaveLength(0);
      for (const billId of contas.slice(0, 4)) {
        expect(await documentsOf(branch, billId)).toHaveLength(1);
      }
    },
  );

  ti(
    'nota enviada sem resposta e entrega cancelada depois: a passada CONSULTA antes de olhar a venda e reconhece a autorizada',
    async () => {
      const branch = await seedBranch(tenantId);
      const { billId, deliveryId } = await deliveryBill(branch);
      const k = kit();
      expect(await recordCpf(k, branch, billId)).toMatchObject({
        outcome: 'RECORDED',
      });
      await dispatch(branch, deliveryId);
      k.transport.push('issueNfce', { kind: 'timeout' });
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'PENDING_RETRY',
        code: 'FOCUS_NFE_UNKNOWN_OUTCOME',
      });

      // A entrega e cancelada depois do envio (a conta segue paga): a venda
      // deixou de ser devida, mas a SEFAZ autorizou a nota.
      await cancelDelivery(branch, deliveryId);
      const [enviada] = await documentsOf(branch, billId);
      await lookedAgo(enviada.id, 2 * 60_000);
      const numero = nextNumber++;
      k.transport.push('getNfce', autorizada(numero, 200));
      k.transport.push('downloadXml', xmlOk);

      expect((await sweep(k.service)).outcomes).toEqual({ AUTHORIZED: 1 });
      const [document] = await documentsOf(branch, billId);
      expect(document).toMatchObject({
        id: enviada.id,
        status: 'AUTHORIZED',
        number: numero,
      });
      // Reconhecida, a nota tem o prazo de cancelamento (o F4 a cancela).
      expect(document.cancellableUntil).toBeInstanceOf(Date);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      k.transport.assertEveryCallScripted();
    },
  );

  ti(
    'nota enviada que a Focus nao tem e conta cancelada depois: a nota e DESCARTADA (rejeitada e descartada no diario) e sai da passada',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      k.transport.push('issueNfce', { kind: 'timeout' });
      await issue(k, branch, billId);
      await db.query(
        `UPDATE "Bill" SET "status" = 'CANCELLED' WHERE "id" = $1`,
        [billId],
      );
      const [enviada] = await documentsOf(branch, billId);
      await lookedAgo(enviada.id, 2 * 60_000);
      k.transport.push('getNfce', naoEncontrada);

      expect((await sweep(k.service)).outcomes).toEqual({ DISCARDED: 1 });
      const [descartada] = await documentsOf(branch, billId);
      expect(descartada).toMatchObject({
        id: enviada.id,
        status: 'DISCARDED',
        statusCode: 'FISCAL_NFCE_SALE_CANCELLED',
        statusMessage:
          'A conta foi cancelada antes de a nota sair. Nao ha nota.',
        authorizedAt: null,
      });
      const diario = await eventsOf(branch, descartada.id);
      expect(
        diario.map(({ type, fromStatus, toStatus, actorId }) => [
          type,
          fromStatus,
          toStatus,
          actorId,
        ]),
      ).toEqual([
        ['CREATED', null, 'PENDING', null],
        ['SUBMITTED', 'PENDING', 'PROCESSING', null],
        ['REJECTED', 'PROCESSING', 'REJECTED', null],
        ['DISCARDED', 'REJECTED', 'DISCARDED', null],
      ]);
      expect(diario[3].detail).toEqual({
        reason: 'CANCELLED',
        code: 'FISCAL_NFCE_SALE_CANCELLED',
      });
      const attempts = await attemptsOf(branch, billId);
      expect(attempts.map(({ status }) => status)).toEqual(['FAILED']);

      // A conta nao volta para a passada, nem depois do respiro.
      await lookedAgo(descartada.id, 2 * 60 * 60_000);
      expect(await sweep(k.service)).toMatchObject({ bills: 0, outcomes: {} });
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
      expect(k.transport.callsTo('getNfce')).toHaveLength(1);
    },
  );

  ti(
    'quatro notas presas que esperam nao seguram a quinta: a passada as consulta, toca o respiro e a seguinte emite a quinta conta',
    async () => {
      const branch = await seedBranch(tenantId);
      const k = kit();
      // O roteiro inteiro do envio de uma vez: a fila do duble anda ate a
      // ultima entrada e a ultima repete, entao a autorizada da quinta conta
      // vem depois dos quatro envios sem resposta.
      k.transport.push(
        'issueNfce',
        { kind: 'timeout' },
        { kind: 'timeout' },
        { kind: 'timeout' },
        { kind: 'timeout' },
        autorizada(),
      );
      const presas: string[] = [];
      for (let index = 0; index < 4; index += 1) {
        const { billId, deliveryId } = await deliveryBill(branch);
        await recordCpf(k, branch, billId);
        await dispatch(branch, deliveryId);
        expect(await issue(k, branch, billId)).toMatchObject({
          outcome: 'PENDING_RETRY',
          code: 'FOCUS_NFE_UNKNOWN_OUTCOME',
        });
        await cancelDelivery(branch, deliveryId);
        const [enviada] = await documentsOf(branch, billId);
        await lookedAgo(enviada.id, 2 * 60_000);
        presas.push(billId);
      }
      const quinta = await counterBill(branch, { payments: dinheiro });
      k.transport.push(
        'getNfce',
        naoEncontrada,
        naoEncontrada,
        naoEncontrada,
        naoEncontrada,
      );

      // A Focus nao tem nenhuma das quatro e a entrega foi cancelada: elas
      // ESPERAM (a conta segue aberta), com o respiro tocado.
      const primeira = await sweep(k.service);
      expect(primeira).toMatchObject({ bills: 4, outcomes: { WAITING: 4 } });
      expect(await documentsOf(branch, quinta)).toHaveLength(0);
      for (const billId of presas) {
        const [nota] = await documentsOf(branch, billId);
        expect(nota.status).toBe('PROCESSING');
      }

      // A passada seguinte nao gasta a vez com elas: a quinta sai.
      k.transport.push('downloadXml', xmlOk);
      const segunda = await sweep(k.service);
      expect(segunda).toMatchObject({ bills: 1, outcomes: { AUTHORIZED: 1 } });
      const [nota] = await documentsOf(branch, quinta);
      expect(nota.status).toBe('AUTHORIZED');
      expect(k.transport.callsTo('getNfce')).toHaveLength(4);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(5);
    },
  );

  ti(
    'o CPF na nota passa pela triagem: venda anterior a ativacao nao abre nota; uma nota criada antes e descartada uma vez',
    async () => {
      const branch = await seedBranch(tenantId);
      const k = kit();
      const antiga = await counterBill(branch, {
        payments: dinheiro,
        closedAt: new Date(Date.now() - 2 * 60 * 60_000),
      });

      expect(await recordCpf(k, branch, antiga)).toEqual({
        outcome: 'SKIPPED',
        reason: 'BEFORE_ENABLED',
      });
      expect(await documentsOf(branch, antiga)).toHaveLength(0);

      // A nota criada sem a triagem (o caminho de antes): a passada a acha
      // uma vez, descarta, e nunca mais volta a ela.
      for (const billId of [antiga]) {
        await harness.runInTenant(tenantId, () =>
          k.repository.openDocument(branch, {
            billId,
            environment: 'HOMOLOGACAO',
            totalCents: 2_500,
            presenceIndicator: 1,
            recipientTaxId: CPF,
            actorId: null,
          }),
        );
      }
      expect((await sweep(k.service)).outcomes).toEqual({ DISCARDED: 1 });
      for (const [billId, code] of [
        [antiga, 'FISCAL_NFCE_SALE_BEFORE_ENABLED'],
      ] as const) {
        const [nota] = await documentsOf(branch, billId);
        expect(nota).toMatchObject({ status: 'DISCARDED', statusCode: code });
        const diario = await eventsOf(branch, nota.id);
        expect(
          diario.map(({ type, fromStatus, toStatus }) => [
            type,
            fromStatus,
            toStatus,
          ]),
        ).toEqual([
          ['CREATED', null, 'PENDING'],
          ['REJECTED', 'PENDING', 'REJECTED'],
          ['DISCARDED', 'REJECTED', 'DISCARDED'],
        ]);
      }
      expect(await sweep(k.service)).toMatchObject({ bills: 0, outcomes: {} });
      expect(k.transport.calls).toHaveLength(0);
    },
  );

  ti(
    'iFood despachado pelo parceiro emite uma vez sem DeliveryOrder local',
    async () => {
      const branch = await seedBranch(tenantId);
      const raw = ifoodOrderFixture();
      raw.delivery.deliveredBy = 'IFOOD';
      const sale = await ifoodBill(branch, raw, {
        dispatch: true,
        closed: false,
      });
      const k = kit();
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      expect(await sweep(k.service)).toMatchObject({
        bills: 1,
        outcomes: { AUTHORIZED: 1 },
      });
      const [doc] = await documentsOf(branch, sale.billId);
      expect(doc).toMatchObject({
        status: 'AUTHORIZED',
        totalCents: 2500,
        recipientTaxId: raw.customer.documentNumber,
      });
      expect(sentBody(k)).toMatchObject({
        indicador_intermediario: '1',
        cnpj_intermediario: '14380200000121',
        id_intermediario: raw.merchant.id,
        formas_pagamento: [
          expect.objectContaining({
            forma_pagamento: '03',
            valor_pagamento: '25.00',
            cnpj_credenciadora: '10573521000191',
          }),
        ],
      });
      expect(await issue(k, branch, sale.billId)).toMatchObject({
        outcome: 'ALREADY_DONE',
      });
      expect((await sweep(k.service)).bills).toBe(0);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);
    },
  );

  ti(
    'iFood subsidiado integralmente conserva nota positiva e saldo consumidor zero',
    async () => {
      const branch = await seedBranch(tenantId);
      const raw = ifoodOrderFixture();
      raw.orderType = 'TAKEOUT';
      raw.total = {
        subTotal: 25,
        deliveryFee: 0,
        additionalFees: 0,
        benefits: 25,
        orderAmount: 0,
      };
      raw.benefits = [
        {
          value: 25,
          target: 'CART',
          sponsorshipValues: [{ name: 'IFOOD', value: 25 }],
        },
      ];
      raw.payments = { prepaid: 0, pending: 0, methods: [] };
      const sale = await ifoodBill(branch, raw);
      const k = kit();
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      expect(await sweep(k.service)).toMatchObject({
        outcomes: { AUTHORIZED: 1 },
      });
      expect(sentBody(k).formas_pagamento).toEqual([
        {
          forma_pagamento: '99',
          valor_pagamento: '25.00',
          descricao_pagamento: 'Subsidio iFood',
        },
      ]);
      const [doc] = await documentsOf(branch, sale.billId);
      expect(doc.totalCents).toBe(2500);
      await harness.runInTenant(tenantId, async () => {
        expect(
          await prisma.bill.findFirst({
            where: { tenantId, branchId: branch.branchId, id: sale.billId },
          }),
        ).toMatchObject({ totalCents: 0, paidCents: 0 });
        expect(
          await prisma.externalPaymentRecord.count({
            where: { tenantId, branchId: branch.branchId, billId: sale.billId },
          }),
        ).toBe(0);
      });
    },
  );

  ti(
    'iFood sem CPF aparece no alerta e nao bloqueia outros pedidos; CPF libera a mesma venda',
    async () => {
      const branch = await seedBranch(tenantId);
      const raw = ifoodOrderFixture();
      raw.customer.documentNumber = '';
      const waiting = await ifoodBill(branch, raw, { dispatch: true });
      const ready = await ifoodBill(branch, ifoodOrderFixture(), {
        dispatch: true,
      });
      const k = kit();
      k.transport.push('issueNfce', autorizada(), autorizada());
      k.transport.push('downloadXml', xmlOk);
      expect(await sweep(k.service)).toMatchObject({
        bills: 1,
        outcomes: { AUTHORIZED: 1 },
      });
      expect((await documentsOf(branch, ready.billId))[0].status).toBe(
        'AUTHORIZED',
      );
      const pending = await harness.runInTenant(tenantId, () =>
        deliveriesAwaitingRecipient(
          prisma,
          branch,
          new Date(Date.now() - 3600000),
          new Date(),
          20,
        ),
      );
      expect(pending).toEqual({ count: 1, billIds: [waiting.billId] });
      expect(await recordCpf(k, branch, waiting.billId)).toMatchObject({
        outcome: 'RECORDED',
      });
      expect(await sweep(k.service)).toMatchObject({
        bills: 1,
        outcomes: { AUTHORIZED: 1 },
      });
    },
  );

  ti(
    'iFood respeita autoridade e escopo, e dados incompletos geram recusa explicada sem envio',
    async () => {
      const branch = await seedBranch(tenantId);
      const other = await seedBranch(otherTenantId);
      const sale = await ifoodBill(branch, ifoodOrderFixture(), {
        ownsFiscal: false,
      });
      const k = kit();
      expect((await sweep(k.service)).bills).toBe(0);
      expect(await issue(k, other, sale.billId)).toMatchObject({
        outcome: 'SKIPPED',
        reason: 'BILL_NOT_FOUND',
      });
      expect(await issue(k, branch, sale.billId)).toMatchObject({
        outcome: 'REJECTED',
        rejection: { code: 'IFOOD_FISCAL_POLICY_NOT_GRANTED' },
      });
      expect(k.transport.calls).toHaveLength(0);
      expect(await attemptsOf(branch, sale.billId)).toHaveLength(0);
    },
  );

  ti(
    'iFood sem snapshot espera despacho e depois mostra recusa local, nunca descarte silencioso',
    async () => {
      const branch = await seedBranch(tenantId);
      const sale = await ifoodBill(branch, ifoodOrderFixture(), {
        closed: false,
      });
      const k = kit();
      await harness.runInTenant(tenantId, () =>
        prisma.integrationExternalRecord.deleteMany({
          where: {
            tenantId,
            branchId: branch.branchId,
            connectionId: sale.connectionId,
          },
        }),
      );
      expect(await issue(k, branch, sale.billId)).toMatchObject({
        outcome: 'SKIPPED',
        reason: 'NOT_DUE',
      });
      expect(await documentsOf(branch, sale.billId)).toHaveLength(0);
      await harness.runInTenant(tenantId, () =>
        prisma.bill.updateMany({
          where: { tenantId, branchId: branch.branchId, id: sale.billId },
          data: { status: 'CLOSED', closedAt: new Date() },
        }),
      );
      expect(await issue(k, branch, sale.billId)).toMatchObject({
        outcome: 'REJECTED',
        rejection: { code: 'IFOOD_FISCAL_SNAPSHOT_MISSING' },
      });
      expect(k.transport.calls).toHaveLength(0);
    },
  );

  ti(
    'ativar autoridade depois da venda iFood nao emite notas retroativas',
    async () => {
      const branch = await seedBranch(tenantId);
      const sale = await ifoodBill(branch, ifoodOrderFixture(), {
        dispatch: true,
      });
      await harness.runInTenant(tenantId, () =>
        prisma.integrationAuthorityPolicy.updateMany({
          where: {
            tenantId,
            branchId: branch.branchId,
            connectionId: sale.connectionId,
            entityType: 'ORDER',
          },
          data: { decidedAt: new Date(Date.now() + 1000) },
        }),
      );
      const k = kit();
      expect((await sweep(k.service)).bills).toBe(0);
      expect(await issue(k, branch, sale.billId)).toMatchObject({
        outcome: 'REJECTED',
        rejection: { code: 'IFOOD_FISCAL_OWNERSHIP_CHANGED' },
      });
      expect(k.transport.calls).toHaveLength(0);
    },
  );

  ti(
    'sem o token da empresa na Focus nada abre nem fica rejeitado: a conta espera e sai quando a variavel chega',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const semToken = Object.fromEntries(
        Object.entries(OPEN_CEILING).filter(
          ([key]) => !key.startsWith('FOCUS_NFE_TOKEN_'),
        ),
      );
      const sem = kit(semToken);
      expect(await issue(sem, branch, billId)).toEqual({
        outcome: 'SKIPPED',
        reason: 'CREDENTIAL_MISSING',
      });
      expect(await sweep(sem.service)).toMatchObject({
        credentialMissing: 1,
        // Candidates are still visited so old-issuer documents can recover;
        // missing credentials never open a document or dispatch a request.
        bills: 1,
        outcomes: {},
      });
      expect(await documentsOf(branch, billId)).toHaveLength(0);
      expect(sem.transport.calls).toHaveLength(0);

      // A equipe do MaWall configura a variavel: a passada seguinte emite.
      const k = kit();
      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      expect(await sweep(k.service)).toMatchObject({
        credentialMissing: 0,
        outcomes: { AUTHORIZED: 1 },
      });
      const [nota] = await documentsOf(branch, billId);
      expect(nota.status).toBe('AUTHORIZED');
    },
  );

  ti(
    'o CPF na nota gravado entre a montagem e o envio nao e apagado: o envio perde o CAS (BUSY) e a ida seguinte leva o CPF',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      const original = k.repository.openAttempt.bind(k.repository);
      let raced = false;
      k.repository.openAttempt = async (...args) => {
        const opened = await original(...args);
        if (!raced) {
          raced = true;
          // O "CPF na nota" chega depois da montagem de prova.
          await db.query(
            `UPDATE "FiscalDocument" SET "recipientTaxId" = $1 WHERE "id" = $2`,
            [CPF, args[1].documentId],
          );
        }
        return opened;
      };

      expect(await issue(k, branch, billId)).toEqual({ outcome: 'BUSY' });
      const [criada] = await documentsOf(branch, billId);
      expect(criada).toMatchObject({ status: 'PENDING', recipientTaxId: CPF });
      expect(k.transport.calls).toHaveLength(0);

      k.transport.push('issueNfce', autorizada());
      k.transport.push('downloadXml', xmlOk);
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
      });
      expect(sentBody(k)).toMatchObject({ cpf_destinatario: CPF });
      const [nota] = await documentsOf(branch, billId);
      expect(nota).toMatchObject({ status: 'AUTHORIZED', recipientTaxId: CPF });
      expect(raced).toBe(true);
    },
  );

  ti(
    'recusa da conta da filial no provedor (401, certificado vencido) nao rejeita a venda: a nota espera com o motivo, sem gastar tentativa, e sai sozinha depois do conserto',
    async () => {
      const branch = await seedBranch(tenantId);
      const tokenRecusado = await counterBill(branch, { payments: dinheiro });
      const certificadoVencido = await counterBill(branch, {
        payments: dinheiro,
      });
      const k = kit();
      // O roteiro inteiro de uma vez (a ultima entrada do duble repete).
      k.transport.push(
        'issueNfce',
        {
          status: 401,
          body: '<html><body>HTTP Basic: Access denied.</body></html>',
        },
        {
          status: 422,
          body: {
            codigo: 'erro_validacao',
            mensagem: 'Certificado vencido',
            erros: [
              { campo: 'arquivo_certificado_base64', mensagem: 'vencido' },
            ],
          },
        },
        autorizada(),
        autorizada(),
      );
      k.transport.push(
        'getNfce',
        { status: 401, body: '<html><body>Access denied.</body></html>' },
        naoEncontrada,
        naoEncontrada,
      );
      k.transport.push('downloadXml', xmlOk);

      expect(await issue(k, branch, tokenRecusado)).toMatchObject({
        outcome: 'PENDING_RETRY',
        code: 'FOCUS_NFE_UNAUTHORIZED',
      });
      expect(await issue(k, branch, certificadoVencido)).toMatchObject({
        outcome: 'PENDING_RETRY',
        code: 'FOCUS_NFE_CERTIFICATE_REJECTED',
      });
      const esperas = [
        [tokenRecusado, 'FOCUS_NFE_UNAUTHORIZED', 401],
        [certificadoVencido, 'FOCUS_NFE_CERTIFICATE_REJECTED', 422],
      ] as const;
      for (const [billId, code, httpStatus] of esperas) {
        // Nada rejeitado: a nota fica ENVIADA, com o motivo para a tela.
        const [nota] = await documentsOf(branch, billId);
        expect(nota).toMatchObject({ status: 'PROCESSING', statusCode: code });
        expect(nota.statusMessage).toEqual(expect.stringMatching(/\S/u));
        // A tentativa volta a PENDING com o codigo e o HTTP da recusa.
        const attempts = await attemptsOf(branch, billId);
        expect(
          attempts.map((row) => [
            row.sequence,
            row.status,
            row.outcomeCode,
            row.httpStatus,
            row.startedAt,
          ]),
        ).toEqual([[1, 'PENDING', code, httpStatus, null]]);
        const diario = await eventsOf(branch, nota.id);
        expect(diario.map(({ type }) => type)).toEqual([
          'CREATED',
          'SUBMITTED',
        ]);
      }
      const [certificado] = await documentsOf(branch, certificadoVencido);
      expect(certificado.statusMessage).toBe(
        'O certificado digital foi recusado. Envie o certificado de novo.',
      );

      // O token ainda recusado: a consulta tambem e recusada, e nada e
      // reenviado (nenhuma tentativa gasta).
      expect(await issue(k, branch, tokenRecusado)).toMatchObject({
        outcome: 'PENDING_RETRY',
        code: 'FOCUS_NFE_UNAUTHORIZED',
      });
      expect(k.transport.callsTo('issueNfce')).toHaveLength(2);

      // A equipe conserta o token e o restaurante manda o certificado novo:
      // depois do respiro, a passada consulta, a Focus nao tem as notas, e
      // as duas saem com o MESMO ref, na MESMA tentativa.
      for (const [billId] of esperas) {
        const [nota] = await documentsOf(branch, billId);
        await lookedAgo(nota.id, 2 * 60_000);
      }
      expect((await sweep(k.service)).outcomes).toEqual({ AUTHORIZED: 2 });
      for (const [billId] of esperas) {
        const [nota] = await documentsOf(branch, billId);
        expect(nota).toMatchObject({
          status: 'AUTHORIZED',
          statusCode: 'SEFAZ_100',
        });
        const attempts = await attemptsOf(branch, billId);
        expect(
          attempts.map(({ sequence, status, outcomeCode }) => [
            sequence,
            status,
            outcomeCode,
          ]),
        ).toEqual([[1, 'SUCCEEDED', 'AUTHORIZED']]);
        const diario = await eventsOf(branch, nota.id);
        expect(diario.map(({ type }) => type)).not.toContain('REJECTED');
      }
      const envios = k.transport.callsTo('issueNfce');
      expect(envios).toHaveLength(4);
      // Cada nota reenviada com o MESMO ref da primeira ida.
      const refs = envios.map((call) =>
        new URL(call.url).searchParams.get('ref'),
      );
      expect(new Set(refs).size).toBe(2);
    },
  );

  ti(
    'a nota criada pelo CPF numa conta cancelada, ou numa conta que nunca fecha (7 dias), e descartada uma vez pela passada; a conta aberta de hoje espera sem gastar vez',
    async () => {
      const branch = await seedBranch(tenantId);
      const k = kit();
      const cancelada = await counterBill(branch, {
        payments: [],
        status: 'OPEN',
      });
      const esquecida = await counterBill(branch, {
        payments: [],
        status: 'OPEN',
      });
      const aberta = await counterBill(branch, {
        payments: [],
        status: 'OPEN',
      });
      for (const billId of [cancelada, esquecida, aberta]) {
        expect((await recordCpf(k, branch, billId)).outcome).toBe('RECORDED');
      }
      // Nada devido: a passada nem olha as tres.
      expect(await sweep(k.service)).toMatchObject({ bills: 0, outcomes: {} });

      await db.query(
        `UPDATE "Bill" SET "status" = 'CANCELLED' WHERE "id" = $1`,
        [cancelada],
      );
      const [notaEsquecida] = await documentsOf(branch, esquecida);
      await db.query(
        `UPDATE "FiscalDocument" SET "createdAt" = $1 WHERE "id" = $2`,
        [new Date(Date.now() - 8 * 24 * 60 * 60_000), notaEsquecida.id],
      );

      expect((await sweep(k.service)).outcomes).toEqual({ DISCARDED: 2 });
      for (const [billId, reason, code] of [
        [cancelada, 'CANCELLED', 'FISCAL_NFCE_SALE_CANCELLED'],
        [esquecida, 'ABANDONED', 'FISCAL_NFCE_SALE_ABANDONED'],
      ] as const) {
        const [nota] = await documentsOf(branch, billId);
        expect(nota).toMatchObject({ status: 'DISCARDED', statusCode: code });
        const diario = await eventsOf(branch, nota.id);
        expect(
          diario.map(({ type, fromStatus, toStatus }) => [
            type,
            fromStatus,
            toStatus,
          ]),
        ).toEqual([
          ['CREATED', null, 'PENDING'],
          ['REJECTED', 'PENDING', 'REJECTED'],
          ['DISCARDED', 'REJECTED', 'DISCARDED'],
        ]);
        expect(diario[2].detail).toEqual({ reason, code });
      }
      const [aindaAberta] = await documentsOf(branch, aberta);
      expect(aindaAberta).toMatchObject({
        status: 'PENDING',
        recipientTaxId: CPF,
      });

      // Uma vez so: a passada seguinte nao volta a nenhuma.
      expect(await sweep(k.service)).toMatchObject({ bills: 0, outcomes: {} });
      expect(k.transport.calls).toHaveLength(0);
    },
  );

  ti(
    'o freio olha o ambiente da NOTA: a enviada em producao nao anda com a producao fechada; a de outro ambiente so e consultada; a criada segue o perfil',
    async () => {
      const branch = await seedBranch(tenantId);
      const enviada = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      k.transport.push('issueNfce', { kind: 'timeout' });
      expect(await issue(k, branch, enviada)).toMatchObject({
        outcome: 'PENDING_RETRY',
        code: 'FOCUS_NFE_UNKNOWN_OUTCOME',
      });
      const [nota] = await documentsOf(branch, enviada);
      // A nota saiu em producao, e o perfil voltou para homologacao depois.
      await db.query(
        `UPDATE "FiscalDocument" SET "sefazEnvironment" = 'PRODUCAO' WHERE "id" = $1`,
        [nota.id],
      );
      await lookedAgo(nota.id, 2 * 60_000);

      // Teto aberto so para homologacao: nem consulta, nem reenvio.
      expect(await issue(k, branch, enviada)).toEqual({
        outcome: 'SKIPPED',
        reason: 'PRODUCTION_CLOSED',
      });
      expect(k.transport.callsTo('getNfce')).toHaveLength(0);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(1);

      // Teto aberto para producao: a nota e CONSULTADA no ambiente dela; a
      // Focus nao a tem, e ela NAO e reenviada (o perfil e de homologacao).
      const producao = kit({
        NFCE_ISSUANCE_ENABLED: 'true',
        NFCE_ISSUANCE_ENV: 'production',
        NFCE_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
        [`FOCUS_NFE_TOKEN_HOMOLOGACAO_${COMPANY}`]: TOKEN,
        [`FOCUS_NFE_TOKEN_PRODUCAO_${COMPANY}`]: TOKEN,
      });
      producao.transport.push('getNfce', naoEncontrada);
      expect(await issue(producao, branch, enviada)).toEqual({
        outcome: 'WAITING',
        documentId: nota.id,
        reason: 'ENVIRONMENT_CHANGED',
      });
      const [consulta] = producao.transport.callsTo('getNfce');
      expect(new URL(consulta.url).origin).toBe('https://api.focusnfe.com.br');
      expect(producao.transport.callsTo('issueNfce')).toHaveLength(0);
      const [parada] = await documentsOf(branch, enviada);
      expect(parada).toMatchObject({
        status: 'PROCESSING',
        sefazEnvironment: 'PRODUCAO',
      });

      // A nota CRIADA (nunca saiu) de outro ambiente segue o perfil de agora.
      const criada = await counterBill(branch, {
        payments: dinheiro,
        status: 'OPEN',
      });
      expect((await recordCpf(k, branch, criada)).outcome).toBe('RECORDED');
      const [aCriada] = await documentsOf(branch, criada);
      await db.query(
        `UPDATE "FiscalDocument" SET "sefazEnvironment" = 'PRODUCAO' WHERE "id" = $1`,
        [aCriada.id],
      );
      await db.query(
        `UPDATE "Bill" SET "status" = 'CLOSED', "closedAt" = $2, "paidCents" = "totalCents"
          WHERE "id" = $1`,
        [criada, new Date()],
      );
      const homologacao = kit();
      homologacao.transport.push('issueNfce', autorizada());
      homologacao.transport.push('downloadXml', xmlOk);
      expect(await issue(homologacao, branch, criada)).toMatchObject({
        outcome: 'AUTHORIZED',
      });
      const [emitida] = await documentsOf(branch, criada);
      expect(emitida).toMatchObject({
        id: aCriada.id,
        status: 'AUTHORIZED',
        sefazEnvironment: 'HOMOLOGACAO',
      });
      const [envio] = homologacao.transport.callsTo('issueNfce');
      expect(new URL(envio.url).origin).toBe(
        'https://homologacao.focusnfe.com.br',
      );
    },
  );

  ti(
    'a conta fechada fora da janela de 24 h da passada nao sai sozinha: a passada a CONTA para o aviso, sem ir a Focus',
    async () => {
      const branch = await seedBranch(tenantId, {
        enabledAt: new Date(Date.now() - 3 * 24 * 60 * 60_000),
      });
      const velha = await counterBill(branch, {
        payments: dinheiro,
        closedAt: new Date(Date.now() - 30 * 60 * 60_000),
      });
      const k = kit();
      expect(await sweep(k.service)).toMatchObject({
        bills: 0,
        outsideLookback: 1,
        outcomes: {},
      });
      expect(await documentsOf(branch, velha)).toHaveLength(0);
      expect(k.transport.calls).toHaveLength(0);
    },
  );

  ti(
    'delivery com CPF fora de 24 h aparece no alerta sem emitir; sem CPF, cancelado e anterior a ativacao ficam fora',
    async () => {
      const hour = 60 * 60_000;
      const branch = await seedBranch(tenantId, {
        enabledAt: new Date(Date.now() - 72 * hour),
      });
      const cases = [
        { cpf: CPF, age: 30, cancelled: false, closed: false },
        { cpf: CPF, age: 30, cancelled: false, closed: true },
        { cpf: undefined, age: 30, cancelled: false, closed: false },
        { cpf: CPF, age: 30, cancelled: true, closed: false },
        { cpf: CPF, age: 80, cancelled: false, closed: false },
      ];
      const bills: string[] = [];
      for (const candidate of cases) {
        const { billId, deliveryId } = await deliveryBill(branch, {
          fiscalRecipientTaxId: candidate.cpf,
        });
        bills.push(billId);
        await harness.runInTenant(tenantId, async () => {
          await prisma.deliveryOrder.updateMany({
            where: { id: deliveryId, tenantId, branchId: branch.branchId },
            data: {
              status: candidate.cancelled ? 'CANCELLED' : 'DISPATCHED',
              dispatchedAt: new Date(Date.now() - candidate.age * hour),
            },
          });
          if (candidate.closed)
            await prisma.bill.updateMany({
              where: { id: billId, tenantId, branchId: branch.branchId },
              data: {
                status: 'CLOSED',
                closedAt: new Date(Date.now() - candidate.age * hour),
              },
            });
        });
      }
      const k = kit();
      expect(await sweep(k.service)).toMatchObject({
        bills: 0,
        outsideLookback: 2,
        outcomes: {},
      });
      expect(k.transport.calls).toHaveLength(0);
      for (const billId of bills)
        expect(await documentsOf(branch, billId)).toHaveLength(0);
    },
  );

  ti(
    'alerta entregas devidas sem CPF por filial e desaparece ao informar destinatario',
    async () => {
      const hour = 60 * 60_000;
      const now = new Date();
      const branch = await seedBranch(tenantId, {
        enabledAt: new Date(now.getTime() - 72 * hour),
      });
      const otherBranch = await seedBranch(tenantId);
      const otherTenantBranch = await seedBranch(otherTenantId);
      const k = kit();
      const expected: string[] = [];
      const hidden: string[] = [];
      const cases: Array<{
        scope?: Branch;
        status?: 'OPEN' | 'PAID' | 'CLOSED' | 'CANCELLED';
        door?: PaymentMethod;
        age?: number;
        notDispatched?: boolean;
        cancelled?: boolean;
        marketplace?: boolean;
        prepaid?: boolean;
        cpf?: 'ticket' | 'document' | 'issued';
        expected?: boolean;
      }> = [
        { expected: true },
        { status: 'OPEN', door: 'CASH', expected: true },
        { status: 'OPEN', door: 'PIX_EXTERNAL', expected: true },
        { status: 'OPEN', door: 'VOUCHER', expected: true },
        { status: 'CLOSED', notDispatched: true, expected: true },
        { age: 30, expected: true },
        { status: 'OPEN', door: 'CARD_TERMINAL_CREDIT' },
        { notDispatched: true },
        { cancelled: true },
        { status: 'CLOSED', cancelled: true },
        { status: 'CANCELLED' },
        { marketplace: true },
        { prepaid: true },
        { age: 80 },
        { cpf: 'ticket' },
        { cpf: 'document' },
        { cpf: 'issued' },
        { scope: otherBranch },
        { scope: otherTenantBranch },
      ];
      for (const candidate of cases) {
        const scope = candidate.scope ?? branch;
        const { billId, deliveryId, orderId } = await deliveryBill(scope, {
          fiscalRecipientTaxId: candidate.cpf === 'ticket' ? CPF : undefined,
        });
        const saleAt = new Date(now.getTime() - (candidate.age ?? 0.01) * hour);
        await harness.runInTenant(scope.tenantId, async () => {
          await prisma.deliveryOrder.updateMany({
            where: {
              id: deliveryId,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
            },
            data: {
              status: candidate.cancelled
                ? 'CANCELLED'
                : candidate.notDispatched
                  ? 'ASSIGNED'
                  : 'DISPATCHED',
              dispatchedAt: candidate.notDispatched ? null : saleAt,
              paymentMethod: candidate.door ?? null,
            },
          });
          if (candidate.status)
            await prisma.bill.updateMany({
              where: {
                id: billId,
                tenantId: scope.tenantId,
                branchId: scope.branchId,
              },
              data: {
                status: candidate.status,
                closedAt: candidate.status === 'CLOSED' ? saleAt : null,
                paidCents: candidate.status === 'OPEN' ? 0 : 3000,
              },
            });
          if (candidate.marketplace)
            await prisma.order.updateMany({
              where: {
                id: orderId,
                tenantId: scope.tenantId,
                branchId: scope.branchId,
              },
              data: { origin: 'IFOOD' },
            });
          if (candidate.status === 'OPEN')
            await prisma.externalPaymentRecord.deleteMany({
              where: {
                billId,
                tenantId: scope.tenantId,
                branchId: scope.branchId,
              },
            });
          if (candidate.prepaid)
            await prisma.externalPaymentRecord.updateMany({
              where: {
                billId,
                tenantId: scope.tenantId,
                branchId: scope.branchId,
              },
              data: { method: 'CHANNEL_PREPAID' },
            });
        });
        if (candidate.cpf === 'document' || candidate.cpf === 'issued')
          await recordCpf(k, scope, billId);
        if (candidate.cpf === 'issued') {
          k.transport.push('issueNfce', autorizada());
          k.transport.push('downloadXml', xmlOk);
          expect(await issue(k, scope, billId)).toMatchObject({
            outcome: 'AUTHORIZED',
          });
        }
        (candidate.expected ? expected : hidden).push(billId);
      }
      const reports = new FiscalReportsService(prisma, k.store);
      const read = () =>
        harness.runInTenant(tenantId, () =>
          reports.alerts({ sub: 'owner', ...branch } as never, now),
        );
      const alert = (await read()).alerts.find(
        (row) => row.code === 'DELIVERY_AWAITS_RECIPIENT',
      );
      expect(alert).toMatchObject({
        code: 'DELIVERY_AWAITS_RECIPIENT',
        severity: 'warning',
        count: expected.length,
        documentIds: [],
      });
      expect(alert?.billIds).toEqual(expect.arrayContaining(expected));
      expect(alert?.billIds).toHaveLength(expected.length);
      expect(alert?.billIds?.some((id) => hidden.includes(id))).toBe(false);
      expect(JSON.stringify(alert)).not.toMatch(
        /Maria|Flores|12345678909|11222333000181/,
      );
      const callsBefore = k.transport.calls.length;
      for (const billId of expected)
        expect((await recordCpf(k, branch, billId)).outcome).toBe('RECORDED');
      expect(
        (await read()).alerts.some(
          (row) => row.code === 'DELIVERY_AWAITS_RECIPIENT',
        ),
      ).toBe(false);
      expect(k.transport.calls).toHaveLength(callsBefore);
      k.transport.assertEveryCallScripted();
    },
  );

  ti(
    'isolamento: a conta de outro tenant nao existe para esta filial',
    async () => {
      const branch = await seedBranch(tenantId);
      const outro = await seedBranch(otherTenantId);
      const contaAlheia = await counterBill(outro, {
        payments: [{ method: 'CASH', amountCents: 2_500 }],
      });
      const k = kit();
      expect(await issue(k, branch, contaAlheia)).toEqual({
        outcome: 'SKIPPED',
        reason: 'BILL_NOT_FOUND',
      });
      expect(k.transport.calls).toHaveLength(0);
      expect(await documentsOf(outro, contaAlheia)).toHaveLength(0);
    },
  );

  ti(
    'migracao: o endToEndId so na cobranca de Pix e na forma da SEFAZ',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [
          {
            method: 'CARD_ONLINE',
            amountCents: 2_500,
            charge: { rail: 'CARD', brand: 'visa', auth: '999' },
          },
        ],
      });
      const [charge] = await harness.runInTenant(tenantId, () =>
        prisma.paymentCharge.findMany({
          where: { tenantId, branchId: branch.branchId, billId },
        }),
      );
      const refused = async (sql: string, values: unknown[]) => {
        try {
          await db.query(sql, values);
          return null;
        } catch (error) {
          const pgError = error as { code?: string; constraint?: string };
          return { code: pgError.code, constraint: pgError.constraint };
        }
      };
      const check = {
        code: '23514',
        constraint: 'PaymentCharge_pix_end_to_end_shape_check',
      };
      // Cartao nao tem endToEndId.
      expect(
        await refused(
          `UPDATE "PaymentCharge" SET "pixEndToEndId" = $1 WHERE "id" = $2`,
          [E2E, charge.id],
        ),
      ).toEqual(check);
      // Forma errada, mesmo no Pix.
      await db.query(
        `UPDATE "PaymentCharge" SET "rail" = 'PIX' WHERE "id" = $1`,
        [charge.id],
      );
      expect(
        await refused(
          `UPDATE "PaymentCharge" SET "pixEndToEndId" = $1 WHERE "id" = $2`,
          ['E123', charge.id],
        ),
      ).toEqual(check);
      expect(
        await refused(
          `UPDATE "PaymentCharge" SET "pixEndToEndId" = $1 WHERE "id" = $2`,
          [E2E, charge.id],
        ),
      ).toBeNull();
    },
  );

  // -------------------------------------------------------------------------
  // O cancelamento (passo F4).
  // -------------------------------------------------------------------------

  const MOTIVO = 'Cliente desistiu da compra no caixa';

  function cancelada(numero: number): FocusScriptEntry {
    const key = chave(numero);
    return {
      status: 200,
      body: {
        status: 'cancelado',
        status_sefaz: '135',
        mensagem_sefaz: 'Evento registrado e vinculado a NF-e',
        caminho_xml_cancelamento: `/arquivos_development/${CNPJ}/202610/XMLs/${key}-can.xml`,
      },
    };
  }

  function cancelador(k: Kit, env: Record<string, string> = OPEN_CEILING) {
    return new FiscalCancellationService(
      prisma,
      k.repository,
      new FocusNfeClient(k.transport),
      new EnvFiscalIssuerCredentials((key) => env[key]),
      k.service,
      configService(env),
    );
  }

  function cancellationXml(numero: number, at: Date, reason = MOTIVO) {
    const identity =
      `<tpAmb>2</tpAmb><chNFe>${chave(numero)}</chNFe>` +
      '<tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento>';
    return (
      '<procEventoNFe versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe">' +
      `<evento><infEvento>${identity}<detEvento>` +
      `<nProt>135260000000001</nProt><xJust>${reason}</xJust>` +
      `</detEvento></infEvento></evento><retEvento><infEvento>${identity}` +
      `<cStat>135</cStat><nProt>135260000000002</nProt>` +
      `<dhRegEvento>${at.toISOString()}</dhRegEvento>` +
      '</infEvento></retEvento></procEventoNFe>'
    );
  }

  async function autorizadaNaConta(
    k: Kit,
    eventXml?: (numero: number, at: Date) => FocusScriptEntry[],
  ) {
    const branch = await seedBranch(tenantId);
    const billId = await counterBill(branch, {
      payments: [{ method: 'CASH', amountCents: 2_500 }],
    });
    const numero = nextNumber++;
    const registeredAt = new Date(Date.now() + 60_000);
    k.transport.push('issueNfce', autorizada(numero));
    k.transport.push(
      'downloadXml',
      xmlOk,
      ...(eventXml?.(numero, registeredAt) ?? [
        { status: 200, body: cancellationXml(numero, registeredAt) },
      ]),
    );
    expect(await issue(k, branch, billId)).toMatchObject({
      outcome: 'AUTHORIZED',
    });
    const [document] = await documentsOf(branch, billId);
    return { branch, billId, numero, document, registeredAt };
  }

  const cancel = (
    service: FiscalCancellationService,
    branch: Branch,
    documentId: string,
    reason: unknown = MOTIVO,
  ) =>
    harness.runInTenant(branch.tenantId, () =>
      service.cancel(branch, documentId, reason, 'operador-1'),
    );

  async function authorizedLegacy(k: Kit) {
    const branch = await seedBranch(tenantId);
    const billId = await counterBill(branch, { payments: dinheiro });
    const numero = nextNumber++;
    const opened = await k.repository.openDocument(branch, {
      billId,
      environment: 'HOMOLOGACAO',
      totalCents: 2500,
      presenceIndicator: 1,
    });
    if (opened.outcome === 'RETRY')
      throw new Error('legacy fixture unavailable');
    const authorizedAt = new Date();
    const document = await prisma.fiscalDocument.update({
      where: {
        tenantId_branchId_id: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          id: opened.document.id,
        },
      },
      data: {
        status: 'AUTHORIZED',
        accessKey: chave(numero),
        number: numero,
        series: 1,
        authorizationProtocol: '135260000000001',
        authorizedAt,
        cancellableUntil: new Date(authorizedAt.getTime() + 30 * 60_000),
      },
    });
    return { branch, billId, numero, document };
  }

  ti(
    'cancelamento usa a identidade salva e o prazo original apos troca da empresa e UF atuais',
    async () => {
      const k = kit();
      const { branch, billId, numero, document } = await autorizadaNaConta(k);
      await prisma.branchFiscalProfile.update({
        where: {
          tenantId_branchId: {
            tenantId: branch.tenantId,
            branchId: branch.branchId,
          },
        },
        data: {
          issuerCompanyRef: '999999',
          cnpj: '11444777000161',
          state: 'AM',
          cityIbgeCode: '1302603',
          cityName: 'Manaus',
        },
      });
      k.transport.push('cancelNfce', cancelada(numero));
      expect(await cancel(cancelador(k), branch, document.id)).toMatchObject({
        outcome: 'CANCELLED',
      });
      expect((await documentsOf(branch, billId))[0].cancellableUntil).toEqual(
        document.cancellableUntil,
      );
      expect(k.transport.callsTo('cancelNfce')).toHaveLength(1);
    },
  );

  ti(
    'nota legada com chave original exata consulta e audita antes de cancelar sem criar snapshot retroativo',
    async () => {
      const k = kit();
      const { branch, numero, document } = await authorizedLegacy(k);
      k.transport.push('getNfce', autorizada(numero, 200));
      k.transport.push('cancelNfce', cancelada(numero));
      k.transport.push('downloadXml', {
        status: 200,
        body: cancellationXml(numero, new Date(Date.now() + 1000)),
      });
      expect(await cancel(cancelador(k), branch, document.id)).toMatchObject({
        outcome: 'CANCELLED',
      });
      expect(k.transport.callsTo('getNfce')).toHaveLength(1);
      expect(k.transport.callsTo('cancelNfce')).toHaveLength(1);
      expect(
        await prisma.fiscalCalculationRevision.count({
          where: {
            tenantId: branch.tenantId,
            branchId: branch.branchId,
            documentId: document.id,
          },
        }),
      ).toBe(0);
      expect(
        (await eventsOf(branch, document.id)).some(
          (event) =>
            event.type === 'RECONCILED' &&
            (event.detail as Record<string, unknown>)
              ?.issuerIdentityVerified === true,
        ),
      ).toBe(true);
    },
  );

  for (const proof of ['404', 'OTHER_KEY'] as const) {
    ti(
      `cancelamento legado sem prova original (${proof}) conserva AUTORIZADA e exige revisao sem DELETE`,
      async () => {
        const k = kit();
        const { branch, billId, document } = await authorizedLegacy(k);
        k.transport.push(
          'getNfce',
          proof === '404' ? naoEncontrada : autorizada(nextNumber++, 200),
        );
        expect(await cancel(cancelador(k), branch, document.id)).toMatchObject({
          outcome: 'REVIEW_REQUIRED',
          code: 'FISCAL_SNAPSHOT_LEGACY_REVIEW',
        });
        expect((await documentsOf(branch, billId))[0]).toMatchObject({
          status: 'AUTHORIZED',
          accessKey: document.accessKey,
          statusCode: 'FISCAL_SNAPSHOT_LEGACY_REVIEW',
        });
        expect(k.transport.callsTo('cancelNfce')).toHaveLength(0);
      },
    );
  }

  ti(
    'XML de nota legada so e recuperado depois da prova fresh de sua chave original',
    async () => {
      const k = kit();
      const { branch, billId, numero, document } = await authorizedLegacy(k);
      k.transport.push('getNfce', naoEncontrada, autorizada(numero, 200));
      await lookedAgo(document.id, 2 * 60_000);
      expect(await sweep(k.service)).toMatchObject({ xml: 0 });
      expect((await documentsOf(branch, billId))[0]).toMatchObject({
        status: 'AUTHORIZED',
        statusCode: 'FISCAL_SNAPSHOT_LEGACY_REVIEW',
        xmlStorageKey: null,
      });
      k.transport.push('downloadXml', xmlOk);
      await lookedAgo(document.id, 2 * 60_000);
      expect(await sweep(k.service)).toMatchObject({ xml: 1 });
      expect((await documentsOf(branch, billId))[0]).toMatchObject({
        status: 'AUTHORIZED',
        xmlStorageKey: expect.any(String) as unknown,
        statusCode: 'SEFAZ_100',
      });
      expect(k.transport.callsTo('getNfce')).toHaveLength(2);
      expect(k.transport.callsTo('issueNfce')).toHaveLength(0);
    },
  );

  ti(
    'contingencia legada sem prova de autorizacao conserva estado e mostra revisao explicita',
    async () => {
      const k = kit();
      const { branch, billId, document } = await authorizedLegacy(k);
      await prisma.fiscalDocument.updateMany({
        where: {
          tenantId: branch.tenantId,
          branchId: branch.branchId,
          id: document.id,
        },
        data: {
          status: 'CONTINGENCY',
          authorizedAt: null,
          cancellableUntil: null,
          authorizationProtocol: null,
        },
      });
      k.transport.push('getNfce', {
        status: 200,
        body: {
          status: 'erro_autorizacao',
          chave_nfe: document.accessKey,
          status_sefaz: '778',
          mensagem_sefaz: 'NCM invalido',
        },
      });
      await lookedAgo(document.id, 2 * 60_000);
      expect(await sweep(k.service)).toMatchObject({
        outcomes: { REVIEW_REQUIRED: 1 },
      });
      expect((await documentsOf(branch, billId))[0]).toMatchObject({
        status: 'CONTINGENCY',
        statusCode: 'FISCAL_SNAPSHOT_LEGACY_REVIEW',
      });
      expect(k.transport.callsTo('issueNfce')).toHaveLength(0);
    },
  );

  ti(
    'a autorizada e CANCELADA dentro do prazo: a tentativa da conta, o diario, a justificativa, e o segundo clique nao vai a Focus',
    async () => {
      const k = kit();
      const { branch, billId, numero, document } = await autorizadaNaConta(k);
      const service = cancelador(k);
      k.transport.push('cancelNfce', cancelada(numero));

      expect(await cancel(service, branch, document.id)).toEqual({
        outcome: 'CANCELLED',
        documentId: document.id,
      });

      const [depois] = await documentsOf(branch, billId);
      expect(depois).toMatchObject({
        status: 'CANCELLED',
        cancelReason: MOTIVO,
        statusCode: 'SEFAZ_135',
      });
      expect((depois.cancelledAt as Date).getTime()).toBeGreaterThanOrEqual(
        (depois.authorizedAt as Date).getTime(),
      );
      const attempts = await attemptsOf(branch, billId);
      expect(
        attempts
          .filter((attempt) => attempt.kind === 'CANCEL')
          .map(({ idempotencyKey, status, outcomeCode }) => ({
            idempotencyKey,
            status,
            outcomeCode,
          })),
      ).toEqual([
        {
          idempotencyKey: `nfce-cancel:${billId}:1`,
          status: 'SUCCEEDED',
          outcomeCode: 'CANCELLED',
        },
      ]);
      const events = await eventsOf(branch, document.id);
      expect(
        events
          .filter((event) => event.type !== 'XML_STORED')
          .slice(-2)
          .map(({ type, toStatus }) => [type, toStatus]),
      ).toEqual([
        ['CANCEL_REQUESTED', 'AUTHORIZED'],
        ['CANCELLED', 'CANCELLED'],
      ]);
      const [call] = k.transport.callsTo('cancelNfce');
      expect(call.url).toBe(
        `https://homologacao.focusnfe.com.br/v2/nfce/${document.providerRef}`,
      );
      expect(JSON.parse(call.body as string)).toEqual({
        justificativa: MOTIVO,
      });

      // O segundo clique: a nota ja cancelada devolve o mesmo desfecho, sem
      // nova ida a Focus.
      expect(await cancel(service, branch, document.id)).toEqual({
        outcome: 'CANCELLED',
        documentId: document.id,
      });
      expect(k.transport.callsTo('cancelNfce')).toHaveLength(1);
      k.transport.assertEveryCallScripted();
    },
  );

  ti(
    'motivo curto e prazo vencido nao saem: nada vai a Focus e a nota continua autorizada',
    async () => {
      const k = kit();
      const { branch, billId, document } = await autorizadaNaConta(k);
      const service = cancelador(k);

      expect(await cancel(service, branch, document.id, 'curto')).toEqual({
        outcome: 'INVALID_REASON',
      });
      await db.query(
        `UPDATE "FiscalDocument"
            SET "authorizedAt" = now() - interval '2 hours',
                "cancellableUntil" = now() - interval '90 minutes'
          WHERE "id" = $1`,
        [document.id],
      );
      expect(await cancel(service, branch, document.id)).toEqual({
        outcome: 'WINDOW_CLOSED',
        documentId: document.id,
      });
      expect(k.transport.callsTo('cancelNfce')).toHaveLength(0);
      const [depois] = await documentsOf(branch, billId);
      expect(depois.status).toBe('AUTHORIZED');
    },
  );

  ti(
    'a SEFAZ recusa o cancelamento: a nota segue autorizada com o motivo no diario, e a nova tentativa usa a chave seguinte',
    async () => {
      const k = kit();
      const { branch, billId, numero, document } = await autorizadaNaConta(k);
      const service = cancelador(k);
      // A Focus falsa repete a ultima resposta da fila: as duas idas entram
      // juntas (a recusa e, depois, o cancelamento).
      k.transport.push(
        'cancelNfce',
        {
          status: 200,
          body: {
            status: 'erro_cancelamento',
            status_sefaz: '218',
            mensagem_sefaz: 'NF-e ja esta cancelada na base de dados da SEFAZ',
          },
        },
        cancelada(numero),
      );

      expect(await cancel(service, branch, document.id)).toEqual({
        outcome: 'REFUSED',
        documentId: document.id,
        code: 'SEFAZ_218',
        message: 'NF-e ja esta cancelada na base de dados da SEFAZ',
      });
      let [depois] = await documentsOf(branch, billId);
      expect(depois).toMatchObject({
        status: 'AUTHORIZED',
        cancelReason: null,
      });
      const events = await eventsOf(branch, document.id);
      expect(events.at(-1)).toMatchObject({ type: 'CANCEL_REJECTED' });

      expect(await cancel(service, branch, document.id)).toMatchObject({
        outcome: 'CANCELLED',
      });
      [depois] = await documentsOf(branch, billId);
      expect(depois.status).toBe('CANCELLED');
      const keys = (await attemptsOf(branch, billId))
        .filter((attempt) => attempt.kind === 'CANCEL')
        .map(({ idempotencyKey, status }) => [idempotencyKey, status]);
      expect(keys).toEqual([
        [`nfce-cancel:${billId}:1`, 'FAILED'],
        [`nfce-cancel:${billId}:2`, 'SUCCEEDED'],
      ]);
    },
  );

  ti(
    'a Focus cai no meio: a tentativa anterior converge pela consulta sem outro cancelamento',
    async () => {
      const k = kit();
      const { branch, billId, numero, document } = await autorizadaNaConta(
        k,
        (n, at) => [{ status: 200, body: cancellationXml(n, at) }],
      );
      const service = cancelador(k);
      // A primeira ida cai (503); a segunda chega a uma nota ja processada.
      k.transport.push(
        'cancelNfce',
        { status: 503, body: {} },
        {
          status: 422,
          body: { codigo: 'already_processed', mensagem: 'ja processado' },
        },
      );

      expect(await cancel(service, branch, document.id)).toMatchObject({
        outcome: 'PENDING_RETRY',
        documentId: document.id,
        code: 'FOCUS_NFE_TRANSIENT',
      });
      expect((await documentsOf(branch, billId))[0].status).toBe('AUTHORIZED');

      // A primeira ida tinha chegado: a Focus diz `already_processed`, e o
      // adaptador consulta a nota, que ja esta cancelada.
      const key = chave(numero);
      k.transport.push('getNfce', {
        status: 200,
        body: {
          status: 'cancelado',
          status_sefaz: '135',
          mensagem_sefaz: 'Evento registrado e vinculado a NF-e',
          chave_nfe: `NFe${key}`,
          numero: String(numero),
          serie: '1',
          caminho_xml_cancelamento: `/arquivos_development/${key}-can.xml`,
        },
      });
      expect(await cancel(service, branch, document.id)).toMatchObject({
        outcome: 'CANCELLED',
      });
      expect((await documentsOf(branch, billId))[0]).toMatchObject({
        status: 'CANCELLED',
        cancelReason: MOTIVO,
      });
      expect(k.transport.callsTo('cancelNfce')).toHaveLength(1);
    },
  );

  ti(
    'recupera cancelamento perdido depois do prazo sem outro DELETE e preserva o evento real',
    async () => {
      const k = kit();
      const { branch, billId, numero, document, registeredAt } =
        await autorizadaNaConta(k, (n, at) => [
          { status: 200, body: cancellationXml(n, at) },
        ]);
      const service = cancelador(k);
      k.transport.push('cancelNfce', { kind: 'timeout' });
      expect(await cancel(service, branch, document.id)).toMatchObject({
        outcome: 'PENDING_RETRY',
      });
      k.transport.push('getNfce', {
        ...cancelada(numero),
        body: {
          ...(cancelada(numero) as { body: Record<string, unknown> }).body,
          chave_nfe: `NFe${chave(numero)}`,
        },
      });
      const results = await harness.runInTenant(branch.tenantId, () =>
        Promise.all(
          [1, 2].map(() =>
            service.cancel(
              branch,
              document.id,
              'Uma justificativa diferente escrita no retry',
              'operador-1',
              new Date(document.cancellableUntil!.getTime() + 1_000),
            ),
          ),
        ),
      );
      expect(results.map((result) => result.outcome)).toEqual([
        'CANCELLED',
        'CANCELLED',
      ]);
      const [after] = await documentsOf(branch, billId);
      expect(after).toMatchObject({
        status: 'CANCELLED',
        cancelReason: MOTIVO,
        cancelledAt: registeredAt,
        cancellationXmlStorageKey: expect.stringContaining(
          '-cancelamento.xml',
        ) as unknown,
        cancellationXmlSha256: expect.stringMatching(
          /^[0-9a-f]{64}$/,
        ) as unknown,
      });
      expect(k.transport.callsTo('cancelNfce')).toHaveLength(1);
      expect(k.transport.callsTo('getNfce')).toHaveLength(2);
      expect(
        (await eventsOf(branch, document.id)).filter(
          (event) => event.type === 'CANCELLED',
        ),
      ).toHaveLength(1);
      expect(
        (await attemptsOf(branch, billId)).filter((a) => a.kind === 'CANCEL'),
      ).toMatchObject([
        { status: 'SUCCEEDED', outcomeCode: 'CANCELLED_RECONCILED' },
      ]);
      const reports = new FiscalReportsService(prisma, k.store);
      const reportBranch = await prisma.branch.findFirstOrThrow({
        where: { id: branch.branchId, tenantId: branch.tenantId },
        select: { timezone: true },
      });
      const monthParts = new Intl.DateTimeFormat('en', {
        timeZone: reportBranch.timezone,
        year: 'numeric',
        month: '2-digit',
      }).formatToParts(registeredAt);
      const reportMonth = ['year', 'month']
        .map((part) => monthParts.find((value) => value.type === part)!.value)
        .join('-');
      const report = await harness.runInTenant(branch.tenantId, () =>
        reports.monthlyZip(
          { ...branch, sub: 'operador-1' } as never,
          reportMonth,
        ),
      );
      expect(Object.keys(unzipSync(report.content))).toContain(
        `xml/${chave(numero)}-cancelamento.xml`,
      );
      k.transport.assertEveryCallScripted();
    },
  );

  ti(
    'arquiva cancelamento idempotente; falha de bucket preserva CANCELLED e a passada recupera o XML',
    async () => {
      const k = kit();
      const { branch, billId, numero, document, registeredAt } =
        await autorizadaNaConta(k, (n, at) => [
          { status: 200, body: cancellationXml(n, at) },
        ]);
      const service = cancelador(k);
      const write = jest.spyOn(k.store, 'put');
      write.mockRejectedValueOnce(new Error('simulated storage unavailable'));
      k.transport.push('cancelNfce', cancelada(numero));
      expect(await cancel(service, branch, document.id)).toMatchObject({
        outcome: 'CANCELLED',
      });
      let [after] = await documentsOf(branch, billId);
      expect(after).toMatchObject({
        status: 'CANCELLED',
        cancelledAt: registeredAt,
        cancelReason: MOTIVO,
      });
      expect(after.xmlStorageKey).toBe(document.xmlStorageKey);
      expect(after.cancellationXmlStorageKey).toBeNull();
      k.transport.push('getNfce', cancelada(numero));
      await db.query(
        'UPDATE "FiscalDocument" SET "updatedAt" = NOW() - INTERVAL \'2 hours\' WHERE "id" = $1',
        [document.id],
      );
      expect(await sweep(k.service)).toMatchObject({ xml: 1 });
      [after] = await documentsOf(branch, billId);
      expect(after).toMatchObject({
        cancelReason: MOTIVO,
        cancelledAt: registeredAt,
        cancellationXmlStorageKey: expect.any(String) as unknown,
      });
      await sweep(k.service);
      expect(k.transport.callsTo('cancelNfce')).toHaveLength(1);
      expect(k.transport.callsTo('getNfce')).toHaveLength(1);
      expect(
        (await eventsOf(branch, document.id)).filter(
          (event) =>
            event.type === 'XML_STORED' &&
            (event.detail as { kind?: string }).kind === 'CANCELLATION',
        ),
      ).toHaveLength(1);
      await expect(
        k.store.get(
          { tenantId: otherTenantId, branchId: branch.branchId },
          after.cancellationXmlStorageKey!,
          after.cancellationXmlSha256!,
        ),
      ).rejects.toMatchObject({ code: 'FISCAL_XML_KEY_INVALID' });
      k.transport.assertEveryCallScripted();
    },
  );

  ti(
    'a passada recupera CANCEL incerto expirado sem usuario e nao reenvia se a Focus continua autorizada',
    async () => {
      const k = kit();
      const { branch, billId, numero, document } = await autorizadaNaConta(
        k,
        (n, at) => [{ status: 200, body: cancellationXml(n, at) }],
      );
      const service = cancelador(k);
      k.transport.push('cancelNfce', { kind: 'timeout' });
      await cancel(service, branch, document.id);
      k.transport.push('getNfce', autorizada(numero, 200), cancelada(numero));
      const late = new Date(document.cancellableUntil!.getTime() + 1_000);
      expect(
        await service.cancel(branch, document.id, MOTIVO, null, late),
      ).toMatchObject({ outcome: 'WINDOW_CLOSED' });
      expect(k.transport.callsTo('cancelNfce')).toHaveLength(1);
      await db.query(
        'UPDATE "FiscalDocument" SET "updatedAt" = NOW() - INTERVAL \'2 hours\' WHERE "id" = $1',
        [document.id],
      );
      await sweep(k.service, late);
      expect((await documentsOf(branch, billId))[0].status).toBe('CANCELLED');
      expect(k.transport.callsTo('cancelNfce')).toHaveLength(1);
      expect(k.transport.callsTo('getNfce')).toHaveLength(2);
      k.transport.assertEveryCallScripted();
    },
  );

  ti(
    'XML de outra nota nao confirma cancelamento; tenant e filial alheios nao consultam o provedor',
    async () => {
      const k = kit();
      const { branch, billId, numero, document } = await autorizadaNaConta(
        k,
        (n, at) => [
          { status: 200, body: cancellationXml(n + 1, at) },
          { status: 200, body: cancellationXml(n, at) },
        ],
      );
      const service = cancelador(k);
      k.transport.push('cancelNfce', { kind: 'timeout' });
      await cancel(service, branch, document.id);
      const late = new Date(document.cancellableUntil!.getTime() + 1_000);
      k.transport.push('getNfce', cancelada(numero));
      expect(
        await service.cancel(branch, document.id, MOTIVO, null, late),
      ).toMatchObject({
        outcome: 'PENDING_RETRY',
        code: 'CANCELLATION_XML_PENDING',
      });
      expect((await documentsOf(branch, billId))[0].status).toBe('AUTHORIZED');
      expect(
        await harness.runInTenant(otherTenantId, () =>
          service.cancel(
            { tenantId: otherTenantId, branchId: branch.branchId },
            document.id,
            MOTIVO,
            null,
            late,
          ),
        ),
      ).toEqual({ outcome: 'NOT_FOUND' });
      expect(
        await service.cancel(
          { tenantId: branch.tenantId, branchId: randomUUID() },
          document.id,
          MOTIVO,
          null,
          late,
        ),
      ).toEqual({ outcome: 'NOT_FOUND' });
      expect(k.transport.callsTo('getNfce')).toHaveLength(1);
      expect(
        await service.cancel(branch, document.id, MOTIVO, null, late),
      ).toMatchObject({ outcome: 'CANCELLED' });
      expect(k.transport.callsTo('cancelNfce')).toHaveLength(1);
      k.transport.assertEveryCallScripted();
    },
  );
  // -------------------------------------------------------------------------
  // O DANFE NFC-e (passo F5).
  // -------------------------------------------------------------------------

  ti(
    'o DANFE da nota autorizada e o que foi para a SEFAZ: itens, pagamento, troco, chave em blocos, consumidor e o QR na termica',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 2_500, changeCents: 2_500 }],
      });
      const k = kit();
      const numero = nextNumber++;
      k.transport.push('issueNfce', autorizada(numero));
      k.transport.push('downloadXml', {
        status: 200,
        body: authorizedXmlFixture({
          accessKey: chave(numero),
          changeCents: 2500,
        }),
      });
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
        xml: 'STORED',
      });
      const [document] = await documentsOf(branch, billId);
      const service = new FiscalDanfeService(prisma, k.store);
      const user = {
        sub: 'caixa-1',
        tenantId: branch.tenantId,
        branchId: branch.branchId,
      } as never;

      const envelope = await harness.runInTenant(branch.tenantId, () =>
        service.danfe(user, document.id),
      );
      expect(envelope.type).toBe('NFCE_DANFE');
      expect(envelope.data).toMatchObject({
        itemCount: 1,
        totalCents: 2_500,
        grossCents: 2_500,
        discountCents: 0,
        changeCents: 2_500,
        payments: [{ code: '01', label: 'Dinheiro', amountCents: 5_000 }],
        consumer: null,
        number: numero,
        series: 1,
        protocol: '135260000000001',
        environment: 'HOMOLOGACAO',
        contingency: false,
        approximateTaxesCents: 345,
        accessKey: chave(numero),
        consultUrl: 'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta',
      });
      // Em homologacao a SEFAZ exige este texto no primeiro item, e o DANFE
      // mostra o que foi enviado.
      expect(envelope.data.items[0]).toMatchObject({
        description:
          'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL',
        quantity: '1',
        unitPriceCents: 2_500,
        totalCents: 2_500,
      });
      expect(envelope.data.accessKeyGroups.split(' ')).toHaveLength(11);

      const bytes = Buffer.from(renderEnvelopeToEscPos(envelope));
      const text = bytes.toString('latin1');
      expect(text).toContain('SEM VALOR FISCAL');
      expect(text).toContain('CONSUMIDOR N');
      // A chave (55 caracteres em blocos) quebra em duas linhas de 42.
      for (const group of envelope.data.accessKeyGroups.split(' ')) {
        expect(text).toContain(group);
      }
      // GS ( k com o QR da SEFAZ guardado e impresso.
      expect(bytes.includes(Buffer.from([0x1d, 0x28, 0x6b]))).toBe(true);
      expect(text).toContain(document.qrCodeUrl as string);
      expect(
        bytes.includes(
          Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),
        ),
      ).toBe(true);
    },
  );

  ti(
    'DANFE historico permanece identico depois de alterar ou remover perfil e tributos; outro tenant nao le',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, {
        payments: [{ method: 'CASH', amountCents: 25000 }],
        quantity: 10,
      });
      const numero = nextNumber++;
      const k = kit();
      k.transport.push('issueNfce', autorizada(numero));
      k.transport.push('downloadXml', {
        status: 200,
        body: authorizedXmlFixture({
          accessKey: chave(numero),
          quantity: '10',
          totalCents: 25000,
        }),
      });
      expect(await issue(k, branch, billId)).toMatchObject({
        outcome: 'AUTHORIZED',
        xml: 'STORED',
      });
      const [document] = await documentsOf(branch, billId);
      const service = new FiscalDanfeService(prisma, k.store);
      const user = { sub: 'cashier', ...branch } as never;
      const before = await harness.runInTenant(branch.tenantId, () =>
        service.danfe(user, document.id),
      );
      await harness.runInTenant(branch.tenantId, async () => {
        await prisma.branchFiscalProfile.update({
          where: {
            tenantId_branchId: {
              tenantId: branch.tenantId,
              branchId: branch.branchId,
            },
          },
          data: {
            legalName: 'Nome alterado',
            addressStreet: 'Rua alterada',
            sefazEnvironment: 'PRODUCAO',
            issuanceEnabledAt: null,
          },
        });
        await prisma.product.update({
          where: { id: branch.productId },
          data: { sku: 'OUTRO', name: 'Outro produto' },
        });
        await prisma.categoryFiscalCode.deleteMany({
          where: { tenantId: branch.tenantId, branchId: branch.branchId },
        });
      });
      const after = await harness.runInTenant(branch.tenantId, () =>
        service.danfe(user, document.id),
      );
      expect(after.data).toEqual(before.data);
      expect(after.branch).toEqual(before.branch);
      expect(Buffer.from(renderEnvelopeToEscPos(after))).toEqual(
        Buffer.from(renderEnvelopeToEscPos(before)),
      );
      expect(after.data.items[0].quantity).toBe('10');
      await harness.runInTenant(branch.tenantId, () =>
        prisma.branchFiscalProfile.deleteMany({
          where: { tenantId: branch.tenantId, branchId: branch.branchId },
        }),
      );
      expect(
        (
          await harness.runInTenant(branch.tenantId, () =>
            service.danfe(user, document.id),
          )
        ).data,
      ).toEqual(before.data);
      await expect(
        harness.runInTenant(otherTenantId, () =>
          service.danfe(
            {
              sub: 'cashier',
              tenantId: otherTenantId,
              branchId: branch.branchId,
            } as never,
            document.id,
          ),
        ),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_DOCUMENT_NOT_FOUND' },
      });
    },
  );

  for (const environment of ['HOMOLOGACAO', 'PRODUCAO'] as const) {
    ti(
      `protocolo17 em ${environment} permanece exato na nota, XML, CSV e impressao`,
      async () => {
        const protocol = '13526000000000001';
        const branch = await seedBranch(tenantId, { environment });
        const billId = await counterBill(branch, { payments: dinheiro });
        const k = kit({
          ...OPEN_CEILING,
          NFCE_ISSUANCE_ENV: 'production',
          NFCE_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
          [`FOCUS_NFE_TOKEN_PRODUCAO_${COMPANY}`]: TOKEN,
        });
        const numero = nextNumber++;
        const receivedAt = new Date();
        const xml = xmlComProtocolo(receivedAt, protocol, environment);
        k.transport.push(
          'issueNfce',
          autorizada(numero, 201, undefined, protocol),
        );
        k.transport.push('downloadXml', xml);
        expect(await issue(k, branch, billId)).toMatchObject({
          outcome: 'AUTHORIZED',
          xml: 'STORED',
        });
        const [document] = await documentsOf(branch, billId);
        expect(document).toMatchObject({
          authorizationProtocol: protocol,
          sefazEnvironment: environment,
        });
        expect(
          (
            await k.store.get(
              branch,
              document.xmlStorageKey as string,
              document.xmlSha256 as string,
            )
          ).toString('utf8'),
        ).toContain(`<nProt>${protocol}</nProt>`);
        const view = toFiscalDocumentView(document, new Date());
        expect(view.authorizationProtocol).toBe(protocol);
        expect(fiscalDocumentsCsv([view])).toContain(`;${protocol};`);
        const danfe = new FiscalDanfeService(prisma, k.store);
        const envelope = await harness.runInTenant(branch.tenantId, () =>
          danfe.danfe({ sub: 'caixa-1', ...branch } as never, document.id),
        );
        expect(envelope.data.protocol).toBe(protocol);
        expect(
          Buffer.from(renderEnvelopeToEscPos(envelope)).toString('latin1'),
        ).toContain(protocol);
        k.transport.assertEveryCallScripted();
      },
    );
  }

  ti(
    'nota que nao saiu nao tem DANFE: a recusada responde com o codigo, sem documento',
    async () => {
      const branch = await seedBranch(tenantId);
      const billId = await counterBill(branch, { payments: dinheiro });
      const k = kit();
      k.transport.push('issueNfce', recusada('778', 'items[0].ncm'));
      await issue(k, branch, billId);
      const [document] = await documentsOf(branch, billId);
      const service = new FiscalDanfeService(prisma, k.store);
      await expect(
        harness.runInTenant(branch.tenantId, () =>
          service.danfe(
            {
              sub: 'caixa-1',
              tenantId: branch.tenantId,
              branchId: branch.branchId,
            } as never,
            document.id,
          ),
        ),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_DANFE_NOT_PRINTABLE' },
      });
    },
  );
});

function configService(values: Record<string, string>): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key in values) return values[key];
      if (key === 'DATABASE_POOL_SIZE') return 4;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key in values) return values[key];
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
