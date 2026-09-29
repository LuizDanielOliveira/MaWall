import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { sha256Hex } from './settlement/mercadopago-released-money.parser';
import {
  PaymentSettlementService,
  SETTLEMENT_AUDIT_ACTION,
  SETTLEMENT_AUDIT_ENTITY,
} from './settlement/payment-settlement.service';

jest.setTimeout(90_000);

/**
 * A CONCILIACAO D+1 CONTRA POSTGRES DE VERDADE, com o CSV sanitizado de
 * setembro/2026 (as 14 linhas transcritas em
 * docs/releases/evidence/mercadopago-released-money-report-transcription-2026-09-25.json).
 *
 * O resultado tem de bater com a leitura MANUAL de 25/09: 3 pagamentos casados,
 * 3 estornos casados, 6 reservas, 2 linhas de saldo, saldo 0,32 -> 0,32. Mais
 * uma cobranca liquidada em setembro que o relatorio nao mostra — a "cobranca
 * sem liberacao" — e o que o relatorio mostra e o razao nao tem.
 */
const FIXTURE = join(
  __dirname,
  '../../test/fixtures/providers/mercadopago/released-money-2026-09.csv',
);
const SOURCE_IDS = ['180264030918', '180561088968', '180817615060'] as const;
const PAID_AT: Record<(typeof SOURCE_IDS)[number], string> = {
  '180264030918': '2026-09-22T02:02:28.000Z',
  '180561088968': '2026-09-23T22:15:43.000Z',
  '180817615060': '2026-09-25T14:32:40.000Z',
};
const RAIL: Record<(typeof SOURCE_IDS)[number], 'CARD' | 'PIX'> = {
  '180264030918': 'CARD',
  '180561088968': 'CARD',
  '180817615060': 'PIX',
};
const WITHOUT_RELEASE_SOURCE_ID = '999999999999';

describe('conciliacao D+1: import do relatorio de liberacoes do Mercado Pago', () => {
  const harness = new TenantIntegrationHarness();
  const tenants: string[] = [];
  let prisma: PrismaService;
  let service: PaymentSettlementService;
  const csvText = readFileSync(FIXTURE, 'utf8');

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(
      new ConfigService({
        DATABASE_URL: databaseUrl,
        DATABASE_POOL_SIZE: 4,
        NODE_ENV: 'test',
        TENANT_GUARD_MODE: 'enforce',
      }),
    );
    await prisma.onModuleInit();
    service = new PaymentSettlementService(prisma);
  });

  afterAll(async () => {
    if (!prisma) return;
    for (const tenantId of tenants) {
      await harness.runInTenant(tenantId, async () => {
        await prisma.paymentSettlementEntry.deleteMany({ where: { tenantId } });
        await prisma.paymentSettlementImport.deleteMany({
          where: { tenantId },
        });
        await prisma.auditLog.deleteMany({ where: { tenantId } });
        await prisma.refundIntent.deleteMany({ where: { tenantId } });
        await prisma.paymentCharge.deleteMany({ where: { tenantId } });
        await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    await prisma.onModuleDestroy();
  });

  async function tenant() {
    const tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Settlement fixture',
        slug: `settlement-${tenantId}`,
      },
    });
    tenants.push(tenantId);
    return tenantId;
  }

  async function branch(tenantId: string) {
    return harness.runInTenant(tenantId, () =>
      prisma.branch.create({
        data: { tenantId, name: 'Settlement branch', slug: randomUUID() },
      }),
    );
  }

  /** Cobranca liquidada com alvo no link publico (a invariante exige um alvo). */
  async function settledCharge(
    tenantId: string,
    branchId: string,
    providerChargeId: string,
    rail: 'CARD' | 'PIX',
    paidAt: string,
  ) {
    return harness.runInTenant(tenantId, async () => {
      const ticket = await prisma.publicOrderTicket.create({
        data: {
          tenantId,
          branchId,
          clientRequestId: randomUUID(),
          trackingTokenHash: randomUUID(),
          channel: 'TAKEAWAY',
          customerName: 'Fixture',
          customerPhone: '11999990000',
          paymentIntent: rail === 'PIX' ? 'PIX_ONLINE' : 'CARD_ONLINE',
          itemsSnapshot: [],
          subtotalCents: 100,
          totalCents: 100,
          menuEtag: 'fixture',
          expiresAt: new Date(),
          sourceIpHash: 'fixture',
        },
      });
      return prisma.paymentCharge.create({
        data: {
          tenantId,
          branchId,
          publicOrderTicketId: ticket.id,
          provider: 'mercadopago',
          providerChargeId,
          environment: 'production',
          rail,
          amountCents: 100,
          status: 'SETTLED',
          createdBy: 'fixture',
          paidAt: new Date(paidAt),
          settledAt: new Date(paidAt),
        },
      });
    });
  }

  async function succeededRefund(
    tenantId: string,
    branchId: string,
    charge: {
      id: string;
      publicOrderTicketId: string | null;
      providerChargeId: string | null;
    },
    confirmedAt: string,
  ) {
    return harness.runInTenant(tenantId, () =>
      prisma.refundIntent.create({
        data: {
          tenantId,
          branchId,
          paymentChargeId: charge.id,
          publicOrderTicketId: charge.publicOrderTicketId,
          commandId: randomUUID(),
          reason: 'Estorno integral da cobranca de teste',
          amountCents: 100,
          provider: 'mercadopago',
          providerChargeId: charge.providerChargeId,
          status: 'SUCCEEDED',
          outcome: 'REFUNDED',
          providerRefundedCents: 100,
          providerConfirmedAt: new Date(confirmedAt),
          completedAt: new Date(confirmedAt),
          createdBy: 'fixture',
        },
      }),
    );
  }

  /**
   * `(provider, providerChargeId)` e unico GLOBAL no schema: os tres IDs da
   * transcricao so podem existir UMA vez no banco descartavel, entao so o
   * caso principal semeia cobrancas; os casos de recusa usam filial vazia.
   */
  async function seed(withCharges = true) {
    const tenantId = await tenant();
    const { id: branchId } = await branch(tenantId);
    const charges = new Map<string, { id: string }>();
    const refunds = new Map<string, { id: string }>();
    for (const sourceId of withCharges ? SOURCE_IDS : []) {
      const charge = await settledCharge(
        tenantId,
        branchId,
        sourceId,
        RAIL[sourceId],
        PAID_AT[sourceId],
      );
      charges.set(sourceId, charge);
      // O refund do relatorio e ~2 min depois do pagamento em todos os tres.
      const refund = await succeededRefund(
        tenantId,
        branchId,
        charge,
        PAID_AT[sourceId],
      );
      refunds.set(sourceId, refund);
    }
    // Paga em 10/09 e liquidada, ausente do relatorio: "cobranca sem liberacao".
    if (withCharges) {
      await settledCharge(
        tenantId,
        branchId,
        WITHOUT_RELEASE_SOURCE_ID,
        'PIX',
        '2026-09-11T02:30:00.000Z',
      );
    }
    const user: JwtPayload = {
      sub: 'fixture-operator',
      tenantId,
      branchId,
      email: 'fixture@example.test',
    };
    return { tenantId, branchId, user, charges, refunds };
  }

  const dto = (text: string, extra: Record<string, unknown> = {}) => ({
    csvText: text,
    reason: 'Conferencia do relatorio de setembro',
    fileName: 'released-money-2026-09.csv',
    ...extra,
  });

  it('importa a fixture e o resumo bate com a leitura manual; reimportar e idempotente por hash; outra filial nao ve', async () => {
    const own = await seed();

    // (a) o import
    const receipt = await harness.runInTenant(own.tenantId, () =>
      service.import(
        own.user,
        dto(csvText, { expectedSha256: sha256Hex(csvText) }),
      ),
    );
    expect(receipt).toMatchObject({
      duplicate: false,
      fileSha256: sha256Hex(csvText),
      fileName: 'released-money-2026-09.csv',
      rowCount: 14,
      ledgerRowCount: 12,
      openingBalanceCents: 32,
      closingBalanceCents: 32,
      balanceConsistent: true,
      chargesWithoutRelease: 1,
      ignoredColumns: [],
      importedBy: 'fixture-operator',
    });
    expect(receipt.byStatus).toEqual({
      MATCHED: 3,
      UNMATCHED_NO_CHARGE: 0,
      AMOUNT_MISMATCH: 0,
      REFUND_MATCHED: 3,
      REFUND_MISMATCH: 0,
      REFUND_WITHOUT_INTENT: 0,
      RESERVE: 6,
      BALANCE_ROW: 2,
      IGNORED: 0,
    });
    expect(receipt.warnings).toEqual(
      SOURCE_IDS.map((sourceId) => `FEE_UNREPORTED:${sourceId}`),
    );

    // As linhas gravadas apontam para a cobranca e a intencao certas.
    const entries = await harness.runInTenant(own.tenantId, () =>
      prisma.paymentSettlementEntry.findMany({
        where: { tenantId: own.tenantId, importId: receipt.id },
        orderBy: { lineNumber: 'asc' },
      }),
    );
    expect(entries).toHaveLength(14);
    const paymentRows = entries.filter(
      (entry) => entry.description === 'payment',
    );
    expect(paymentRows.map((entry) => entry.paymentChargeId)).toEqual(
      SOURCE_IDS.map((sourceId) => own.charges.get(sourceId)?.id),
    );
    const refundRows = entries.filter(
      (entry) => entry.description === 'refund',
    );
    expect(refundRows.map((entry) => entry.refundIntentId)).toEqual(
      SOURCE_IDS.map((sourceId) => own.refunds.get(sourceId)?.id),
    );
    expect(entries[0]).toMatchObject({
      lineNumber: 2,
      matchStatus: 'BALANCE_ROW',
      description: 'balance',
      settlementDay: '2026-09-01',
    });
    expect(entries[13]).toMatchObject({
      lineNumber: 15,
      matchStatus: 'BALANCE_ROW',
      occurredAt: null,
      settlementDay: null,
    });
    expect(paymentRows[0]).toMatchObject({
      settlementDay: '2026-09-21',
      grossCents: 100,
      netCreditCents: 96,
      feeCents: -2,
    });

    // (e) trilha de auditoria na mesma transacao, so hash, contagens e motivo.
    const audit = await harness.runInTenant(own.tenantId, () =>
      prisma.auditLog.findMany({
        where: { tenantId: own.tenantId, action: SETTLEMENT_AUDIT_ACTION },
      }),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      entity: SETTLEMENT_AUDIT_ENTITY,
      entityId: receipt.id,
      branchId: own.branchId,
      userId: 'fixture-operator',
    });
    expect(Object.keys(audit[0].after as object).sort()).toEqual([
      'balanceConsistent',
      'byStatus',
      'chargesWithoutRelease',
      'fileSha256',
      'ledgerRowCount',
      'rowCount',
    ]);
    expect(Object.keys(audit[0].metadata as object).sort()).toEqual([
      'fileName',
      'ignoredColumns',
      'provider',
      'reason',
      'reportKind',
    ]);
    const auditText = JSON.stringify(audit[0]);
    for (const cell of [
      'visa',
      'Mercado Pago',
      'Checkouts',
      '0.96',
      'credit_card',
      ...SOURCE_IDS,
    ]) {
      expect(auditText).not.toContain(cell);
    }

    // (b) o mesmo texto de novo: duplicate, mesmo id, nenhuma linha nova, nenhuma trilha nova.
    const again = await harness.runInTenant(own.tenantId, () =>
      service.import(
        own.user,
        dto(csvText, { reason: 'Mandei de novo sem querer' }),
      ),
    );
    expect(again).toMatchObject({ duplicate: true, id: receipt.id });
    const counts = await harness.runInTenant(own.tenantId, async () => ({
      imports: await prisma.paymentSettlementImport.count({
        where: { tenantId: own.tenantId },
      }),
      entries: await prisma.paymentSettlementEntry.count({
        where: { tenantId: own.tenantId },
      }),
      audits: await prisma.auditLog.count({
        where: { tenantId: own.tenantId, action: SETTLEMENT_AUDIT_ACTION },
      }),
    }));
    expect(counts).toEqual({ imports: 1, entries: 14, audits: 1 });

    // O mesmo conteudo com CRLF e OUTRO arquivo (hash diferente): importa de novo.
    const crlf = await harness.runInTenant(own.tenantId, () =>
      service.import(own.user, dto(csvText.replace(/\n/gu, '\r\n'))),
    );
    expect(crlf.duplicate).toBe(false);
    expect(crlf.id).not.toBe(receipt.id);
    expect(crlf.byStatus).toEqual(receipt.byStatus);

    // (c) uma linha extra com SOURCE_ID desconhecido vira "liberado sem cobranca".
    const extraLine =
      '2026-09-24T10:00:00.000-03:00;555555555555;payment;0.96;0.00;1.00;-0.02;0.00;visa;2026-09-24T10:00:00.000-03:00;Mercado Pago;Checkouts;1.28;credit_card;';
    const lines = csvText.trimEnd().split('\n');
    const withUnknown =
      [...lines.slice(0, -1), extraLine, lines.at(-1)].join('\n') + '\n';
    const unknown = await harness.runInTenant(own.tenantId, () =>
      service.import(own.user, dto(withUnknown)),
    );
    expect(unknown.byStatus).toMatchObject({
      MATCHED: 3,
      UNMATCHED_NO_CHARGE: 1,
      REFUND_MATCHED: 3,
    });
    // 0,32 + 0,96 a mais sem estorno: o saldo do arquivo alterado NAO fecha.
    expect(unknown.balanceConsistent).toBe(false);
    expect(unknown.warnings).toContain('FEE_UNREPORTED:180264030918');

    // (f) por dia: linhas deduplicadas entre os tres imports, cobranca sem liberacao em 10/09.
    const days = await harness.runInTenant(own.tenantId, () =>
      service.listDays(own.user, { from: '2026-09-01', to: '2026-09-30' }),
    );
    expect(days.imports).toBe(3);
    expect(days.days.map((day) => day.day)).toEqual([
      '2026-09-10',
      '2026-09-21',
      '2026-09-22',
      '2026-09-23',
      '2026-09-24',
      '2026-09-25',
    ]);
    expect(days.days[0]).toMatchObject({
      day: '2026-09-10',
      rows: 0,
      chargesWithoutRelease: 1,
    });
    expect(days.days[1]).toMatchObject({
      day: '2026-09-21',
      rows: 1,
      matched: 1,
      creditsCents: 96,
      feesCents: -2,
      chargesWithoutRelease: 0,
    });
    expect(days.days[2]).toMatchObject({
      day: '2026-09-22',
      rows: 3,
      refundMatched: 1,
      reserve: 2,
      debitsCents: 96,
      feesCents: 2,
    });
    expect(days.days[4]).toMatchObject({
      day: '2026-09-24',
      rows: 1,
      unmatchedNoCharge: 1,
    });
    expect(days.days[5]).toMatchObject({
      day: '2026-09-25',
      rows: 4,
      matched: 1,
      refundMatched: 1,
      reserve: 2,
      creditsCents: 99,
      debitsCents: 99,
      feesCents: 0,
    });

    // A leitura de um import traz as linhas paginadas e os dias congelados dele.
    const detail = await harness.runInTenant(own.tenantId, () =>
      service.getImport(own.user, receipt.id, { page: 1, limit: 5 }),
    );
    expect(detail.import.id).toBe(receipt.id);
    expect(detail.import.days.map((day) => day.day)).toEqual([
      '2026-09-10',
      '2026-09-21',
      '2026-09-22',
      '2026-09-23',
      '2026-09-25',
    ]);
    expect(detail.entries).toMatchObject({ total: 14, page: 1, limit: 5 });
    expect(detail.entries.data).toHaveLength(5);
    expect(detail.entries.data[1]).toMatchObject({
      lineNumber: 3,
      matchStatus: 'MATCHED',
      sourceId: '180264030918',
    });

    const list = await harness.runInTenant(own.tenantId, () =>
      service.listImports(own.user, { page: 1, limit: 20 }),
    );
    expect(list.total).toBe(3);
    expect(list.data.map((item) => item.id)).toContain(receipt.id);

    // (d) outra filial do mesmo tenant e outro tenant nao veem nada disso.
    const otherBranch = await branch(own.tenantId);
    const otherBranchUser: JwtPayload = {
      ...own.user,
      branchId: otherBranch.id,
    };
    const otherTenantId = await tenant();
    const otherTenantBranch = await branch(otherTenantId);
    const otherTenantUser: JwtPayload = {
      sub: 'other',
      tenantId: otherTenantId,
      branchId: otherTenantBranch.id,
      email: 'other@example.test',
    };
    for (const [scopeTenant, user] of [
      [own.tenantId, otherBranchUser],
      [otherTenantId, otherTenantUser],
    ] as const) {
      const listed = await harness.runInTenant(scopeTenant, () =>
        service.listImports(user, { page: 1, limit: 20 }),
      );
      expect(listed.total).toBe(0);
      await expect(
        harness.runInTenant(scopeTenant, () =>
          service.getImport(user, receipt.id, { page: 1, limit: 5 }),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      const otherDays = await harness.runInTenant(scopeTenant, () =>
        service.listDays(user, { from: '2026-09-01', to: '2026-09-30' }),
      );
      expect(otherDays).toMatchObject({ imports: 0, days: [] });
    }
  });

  it('SOURCE_ID liberado duas vezes no mesmo arquivo: as duas linhas contam no dia (a segunda como DUPLICATE_RELEASE), e o mesmo conteudo reimportado com CRLF nao dobra de novo', async () => {
    const own = await seed(false);
    const lines = csvText.trimEnd().split('\n');
    const header = lines[0];
    const opening = lines[1];
    const closing = lines.at(-1) as string;
    const twice =
      '2026-09-24T10:00:00.000-03:00;777777777777;payment;0.96;0.00;1.00;-0.02;0.00;visa;2026-09-24T10:00:00.000-03:00;Mercado Pago;Checkouts;1.28;credit_card;';
    const text = [header, opening, twice, twice, closing, ''].join('\n');

    const receipt = await harness.runInTenant(own.tenantId, () =>
      service.import(own.user, dto(text, { fileName: 'dobrado.csv' })),
    );
    expect(receipt.byStatus).toMatchObject({ UNMATCHED_NO_CHARGE: 2 });
    expect(receipt.warnings).toContain('DUPLICATE_SOURCE_ID:777777777777');
    const entries = await harness.runInTenant(own.tenantId, () =>
      prisma.paymentSettlementEntry.findMany({
        where: { tenantId: own.tenantId, importId: receipt.id },
        orderBy: { lineNumber: 'asc' },
        select: { lineNumber: true, mismatchDetail: true },
      }),
    );
    expect(entries.map((entry) => entry.mismatchDetail)).toEqual([
      null,
      null,
      'DUPLICATE_RELEASE',
      null,
    ]);

    const before = await harness.runInTenant(own.tenantId, () =>
      service.listDays(own.user, { from: '2026-09-24', to: '2026-09-24' }),
    );
    expect(before.days).toEqual([
      expect.objectContaining({
        day: '2026-09-24',
        rows: 2,
        unmatchedNoCharge: 2,
        creditsCents: 192,
      }),
    ]);

    // Outro arquivo (CRLF), mesmo conteudo: o import mais recente vence
    // INTEIRO — continua 2 linhas no dia, nem 4 nem 1.
    const crlf = await harness.runInTenant(own.tenantId, () =>
      service.import(own.user, dto(text.replace(/\n/gu, '\r\n'))),
    );
    expect(crlf.duplicate).toBe(false);
    const after = await harness.runInTenant(own.tenantId, () =>
      service.listDays(own.user, { from: '2026-09-24', to: '2026-09-24' }),
    );
    expect(after.imports).toBe(2);
    expect(after.days).toEqual([
      expect.objectContaining({
        day: '2026-09-24',
        rows: 2,
        creditsCents: 192,
      }),
    ]);
  });

  it('recusa: hash esperado diferente (409), motivo curto (400), sessao sem filial (400), cabecalho desconhecido (400), linha do razao sem data (400 com a linha)', async () => {
    const own = await seed(false);
    // A linha 3 da fixture (o primeiro pagamento) com DATE apagada — o que o
    // banco recusaria pelo CHECK, cobrado antes, com o numero da linha.
    const lines = csvText.trimEnd().split('\n');
    const withoutDate = [
      lines[0],
      lines[1],
      lines[2].replace(/^[^;]*;/u, ';'),
      lines.at(-1),
      '',
    ].join('\n');
    await expect(
      harness.runInTenant(own.tenantId, () =>
        service.import(own.user, dto(withoutDate)),
      ),
    ).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_CSV_INVALID', line: 3 },
    });
    await expect(
      harness.runInTenant(own.tenantId, () =>
        service.import(
          own.user,
          dto(csvText, { expectedSha256: 'a'.repeat(64) }),
        ),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      harness.runInTenant(own.tenantId, () =>
        service.import(own.user, dto(csvText, { reason: 'curto' })),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      harness.runInTenant(own.tenantId, () =>
        service.import({ ...own.user, branchId: null }, dto(csvText)),
      ),
    ).rejects.toMatchObject({
      response: { code: 'MERCADOPAGO_BRANCH_REQUIRED' },
    });
    await expect(
      harness.runInTenant(own.tenantId, () =>
        service.import(
          own.user,
          dto('NOME;EMAIL;VALOR\nFulano;f@x.test;1.00\n'),
        ),
      ),
    ).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_CSV_HEADER_UNKNOWN' },
    });
    // Nada disso escreveu.
    const counts = await harness.runInTenant(own.tenantId, async () => ({
      imports: await prisma.paymentSettlementImport.count({
        where: { tenantId: own.tenantId },
      }),
      audits: await prisma.auditLog.count({
        where: { tenantId: own.tenantId, action: SETTLEMENT_AUDIT_ACTION },
      }),
    }));
    expect(counts).toEqual({ imports: 0, audits: 0 });
  });
});
