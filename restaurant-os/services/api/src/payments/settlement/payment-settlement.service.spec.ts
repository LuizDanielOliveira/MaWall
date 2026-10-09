import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../../auth/auth.types';
import type { PrismaService } from '../../database/prisma.service';
import { sha256Hex } from './mercadopago-released-money.parser';
import {
  PaymentSettlementService,
  SETTLEMENT_IMPORT_IN_PROGRESS,
} from './payment-settlement.service';

/**
 * O SERVICO SEM BANCO: o que ele faz com o que a gravacao recusa.
 *
 * O Postgres de verdade esta no spec de integracao; aqui o Prisma e um fake
 * que devolve o que cada passo devolveria, para provar as tres traducoes que
 * so existem no servico — lock ocupado (409), P2002 fora e dentro de uma
 * transacao ambiente (`duplicate: true` / 409, nunca 500), violacao de CHECK
 * (400) — e que a recusa do parser chega ao operador com o numero da linha e
 * sem nenhuma celula do arquivo.
 */
const FIXTURE = join(
  __dirname,
  '../../../test/fixtures/providers/mercadopago/released-money-2026-09.csv',
);
const HEADER =
  'DATE;SOURCE_ID;DESCRIPTION;NET_CREDIT_AMOUNT;NET_DEBIT_AMOUNT;GROSS_AMOUNT;MP_FEE_AMOUNT;TAXES_AMOUNT;PAYMENT_METHOD;TRANSACTION_APPROVAL_DATE;BUSINESS_UNIT;SUB_UNIT;BALANCE_AMOUNT;PAYMENT_METHOD_TYPE;PURCHASE_ID';
const OPENING =
  '2026-09-01T00:00:00.000-03:00;;;0.32;0.00;0.32;0.00;0.00;;;;;0.32;;';
const CLOSING = ';;;0.32;0.00;0.32;0.00;0.00;;;;;0.00;;';
const PAYMENT =
  '2026-09-21T23:02:28.000-03:00;180264030918;payment;0.96;0.00;1.00;-0.02;0.00;visa;2026-09-21T23:02:28.000-03:00;Mercado Pago;Checkouts;1.28;credit_card;';
const VALID = `${HEADER}\n${OPENING}\n${PAYMENT}\n${CLOSING}\n`;

const USER: JwtPayload = {
  sub: 'operator',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'operator@example.test',
};

const RECORD = {
  id: 'import-1',
  fileName: 'released-money-2026-09.csv',
  fileSha256: sha256Hex(VALID),
  rowCount: 3,
  ledgerRowCount: 1,
  periodStart: new Date('2026-09-01T03:00:00.000Z'),
  periodEnd: new Date('2026-09-22T02:02:28.000Z'),
  openingBalanceCents: 32,
  closingBalanceCents: 32,
  balanceConsistent: false,
  importedAt: new Date('2026-09-26T12:00:00.000Z'),
  importedBy: 'operator',
  summary: {},
};

type FakeOptions = {
  acquired?: boolean;
  ambient?: boolean;
  createError?: Error;
  createManyError?: Error;
  existingOutside?: typeof RECORD | null;
};

/** O que o servico manda ao `createMany`: o espelho em memoria dos CHECKs. */
type EntryRow = {
  description: string;
  matchStatus: string;
  occurredAt: Date | null;
  settlementDay: string | null;
  lineNumber: number;
  tenantId: string;
  branchId: string;
};

type FindUniqueArgs = { where: unknown; select: unknown };

/** Mocks TIPADOS pela assinatura, para `mock.calls` nao ser `any`. */
function fakePrisma(options: FakeOptions = {}) {
  const tx = {
    $queryRaw: jest.fn<Promise<Array<{ acquired: boolean }>>, [Prisma.Sql]>(
      () => Promise.resolve([{ acquired: options.acquired ?? true }]),
    ),
    paymentSettlementImport: {
      findUnique: jest.fn<Promise<typeof RECORD | null>, [FindUniqueArgs]>(() =>
        Promise.resolve(null),
      ),
      create: jest.fn(() =>
        options.createError
          ? Promise.reject(options.createError)
          : Promise.resolve(RECORD),
      ),
    },
    paymentSettlementEntry: {
      createMany: jest.fn((args: { data: EntryRow[] }) =>
        options.createManyError
          ? Promise.reject(options.createManyError)
          : Promise.resolve({ count: args.data.length }),
      ),
    },
    paymentCharge: { findMany: jest.fn(() => Promise.resolve([])) },
    refundIntent: { findMany: jest.fn(() => Promise.resolve([])) },
    auditLog: { create: jest.fn(() => Promise.resolve({})) },
  };
  const prisma = {
    $transaction: jest.fn((operation: (client: unknown) => Promise<unknown>) =>
      operation(tx),
    ),
    hasAmbientTransaction: jest.fn(() => options.ambient ?? false),
    paymentSettlementImport: {
      findUnique: jest.fn<Promise<typeof RECORD | null>, [FindUniqueArgs]>(() =>
        Promise.resolve(options.existingOutside ?? null),
      ),
    },
  };
  return {
    tx,
    prisma,
    service: new PaymentSettlementService(prisma as unknown as PrismaService),
  };
}

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('unique violation', {
    code: 'P2002',
    clientVersion: '7.10.0',
    meta: { target: 'PaymentSettlementImport_file_key' },
  });

const checkViolation = () =>
  new Prisma.PrismaClientUnknownRequestError(
    'Error occurred during query execution: ConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "23514", message: "new row for relation \\"PaymentSettlementEntry\\" violates check constraint \\"PaymentSettlementEntry_ledger_dated_check\\"", severity: "ERROR" }) })',
    { clientVersion: '7.10.0' },
  );

const dto = (csvText: string) => ({
  csvText,
  reason: 'Conferencia do relatorio de setembro',
});

describe('PaymentSettlementService: o que a gravacao recusa vira resposta, nunca 500', () => {
  it('lock do arquivo ocupado (outro envio em voo) = 409 SETTLEMENT_IMPORT_IN_PROGRESS antes de ler ou escrever qualquer coisa', async () => {
    const { service, tx } = fakePrisma({ acquired: false });
    await expect(service.import(USER, dto(VALID))).rejects.toMatchObject({
      response: { code: SETTLEMENT_IMPORT_IN_PROGRESS },
    });
    expect(tx.paymentSettlementImport.findUnique).not.toHaveBeenCalled();
    expect(tx.paymentSettlementImport.create).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('o lock e por (tenant, filial, sha256 do arquivo) e nao bloqueante', async () => {
    const { service, tx } = fakePrisma();
    await service.import(USER, dto(VALID));
    const sql = tx.$queryRaw.mock.calls[0][0];
    expect(sql.sql).toContain('pg_try_advisory_xact_lock');
    expect(sql.values).toEqual([
      `payment-settlement-import:tenant-1:branch-1:${sha256Hex(VALID)}`,
    ]);
  });

  it('P2002 no unique do arquivo, fora de transacao ambiente: rele o import vencedor e devolve duplicate: true', async () => {
    const { service, prisma, tx } = fakePrisma({
      createError: uniqueViolation(),
      existingOutside: RECORD,
    });
    const receipt = await service.import(USER, dto(VALID));
    expect(receipt).toMatchObject({ duplicate: true, id: 'import-1' });
    expect(prisma.paymentSettlementImport.findUnique).toHaveBeenCalledTimes(1);
    const reread = prisma.paymentSettlementImport.findUnique.mock.calls[0][0];
    expect(reread.where).toEqual({
      tenantId_branchId_provider_fileSha256: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        provider: 'mercadopago',
        fileSha256: sha256Hex(VALID),
      },
    });
    expect(reread.select).toMatchObject({ id: true, summary: true });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('P2002 DENTRO de transacao ambiente (recibo http): a conexao esta abortada, entao 409 SETTLEMENT_IMPORT_IN_PROGRESS e nada e relido nela', async () => {
    const { service, prisma } = fakePrisma({
      createError: uniqueViolation(),
      existingOutside: RECORD,
      ambient: true,
    });
    await expect(service.import(USER, dto(VALID))).rejects.toMatchObject({
      response: { code: SETTLEMENT_IMPORT_IN_PROGRESS },
    });
    expect(prisma.paymentSettlementImport.findUnique).not.toHaveBeenCalled();
  });

  it('P2002 sem import para reler: o erro original sobe (nada de duplicate inventado)', async () => {
    const error = uniqueViolation();
    const { service } = fakePrisma({
      createError: error,
      existingOutside: null,
    });
    await expect(service.import(USER, dto(VALID))).rejects.toBe(error);
  });

  it('violacao de CHECK das tabelas de conciliacao na gravacao = 400 SETTLEMENT_CSV_INVALID sem celula na mensagem', async () => {
    const { service } = fakePrisma({ createManyError: checkViolation() });
    let caught: unknown;
    try {
      await service.import(USER, dto(VALID));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    const response = (caught as BadRequestException).getResponse() as {
      code: string;
      message: string;
    };
    expect(response.code).toBe('SETTLEMENT_CSV_INVALID');
    expect(response.message).not.toContain('PaymentSettlementEntry');
    expect(response.message).not.toContain('180264030918');
  });

  it('qualquer outro erro do Prisma (ou de rede) NAO e traduzido: sobe como e', async () => {
    const foreignKey = new Prisma.PrismaClientKnownRequestError('fk', {
      code: 'P2003',
      clientVersion: '7.10.0',
    });
    const { service } = fakePrisma({ createManyError: foreignKey });
    await expect(service.import(USER, dto(VALID))).rejects.toBe(foreignKey);
    const otherCheck = new Prisma.PrismaClientUnknownRequestError(
      'violates check constraint "PaymentCharge_amount_check"',
      { clientVersion: '7.10.0' },
    );
    const second = fakePrisma({ createManyError: otherCheck });
    await expect(second.service.import(USER, dto(VALID))).rejects.toBe(
      otherCheck,
    );
  });

  it('recusa do parser chega como 400 com o NUMERO da linha, e nada e gravado', async () => {
    const noDate = PAYMENT.replace(/^[^;]*;/u, ';');
    const { service, tx } = fakePrisma();
    await expect(
      service.import(
        USER,
        dto(`${HEADER}\n${OPENING}\n${noDate}\n${CLOSING}\n`),
      ),
    ).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_CSV_INVALID', line: 3 },
    });
    expect(tx.paymentSettlementImport.create).not.toHaveBeenCalled();
    expect(tx.paymentSettlementEntry.createMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('linha desalinhada com coluna de pagador: a resposta 400 inteira nao carrega o sentinela', async () => {
    const payerName = 'FULANO SENTINELA DA SILVA';
    const text = [
      `${HEADER};PAYER_NAME`,
      `${OPENING};`,
      `${PAYMENT.replace(/;$/u, '')};${payerName}`,
      `${CLOSING};`,
      '',
    ].join('\n');
    const { service } = fakePrisma();
    let caught: unknown;
    try {
      await service.import(USER, dto(text));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    const serialized = JSON.stringify(
      (caught as BadRequestException).getResponse(),
    );
    expect(serialized).toContain('"line":3');
    expect(serialized).not.toContain('SENTINELA');
    expect(serialized).not.toContain(payerName);
  });

  it('a fixture inteira: toda linha enviada ao createMany satisfaz os CHECKs da tabela (descricao presente; razao datado)', async () => {
    const { service, tx } = fakePrisma();
    const receipt = await service.import(
      USER,
      dto(readFileSync(FIXTURE, 'utf8')),
    );
    expect(receipt.duplicate).toBe(false);
    const call = tx.paymentSettlementEntry.createMany.mock.calls[0][0];
    expect(call.data).toHaveLength(14);
    for (const row of call.data) {
      expect(row.tenantId).toBe('tenant-1');
      expect(row.branchId).toBe('branch-1');
      expect(row.lineNumber).toBeGreaterThanOrEqual(2);
      expect(row.description).not.toBe('');
      if (row.matchStatus !== 'BALANCE_ROW') {
        expect(row.occurredAt).toBeInstanceOf(Date);
        expect(row.settlementDay).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
      }
    }
  });
});

describe('PaymentSettlementService.listDays: cobranca sem liberacao pela liberacao ESPERADA', () => {
  type ChargeRow = {
    id: string;
    providerChargeId: string | null;
    paidAt: Date | null;
    settlementDate: Date | null;
  };
  type FindManyArgs = { where: Record<string, unknown> };

  function fakeDays(charges: ChargeRow[], releasedSourceIds: string[] = []) {
    const chargeFindMany = jest.fn<Promise<ChargeRow[]>, [FindManyArgs]>(() =>
      Promise.resolve(charges),
    );
    const entryFindMany = jest
      .fn<Promise<unknown[]>, [FindManyArgs]>()
      // 1a chamada: linhas do razao no intervalo (nenhuma neste caso).
      .mockResolvedValueOnce([])
      // 2a chamada: quais candidatas ja tem linha `payment`.
      .mockResolvedValueOnce(
        releasedSourceIds.map((sourceId) => ({ sourceId })),
      );
    const prisma = {
      paymentSettlementImport: {
        findMany: jest.fn(() =>
          Promise.resolve([
            {
              id: 'import-1',
              periodStart: new Date('2026-09-01T03:00:00.000Z'),
              periodEnd: new Date('2026-09-30T23:00:00.000Z'),
              importedAt: new Date('2026-10-01T12:00:00.000Z'),
            },
          ]),
        ),
      },
      paymentSettlementEntry: { findMany: entryFindMany },
      paymentCharge: { findMany: chargeFindMany },
    };
    return {
      chargeFindMany,
      service: new PaymentSettlementService(prisma as unknown as PrismaService),
    };
  }

  it('consulta pela liberacao prevista (settlementDate) e, sem ela, pelo pagamento', async () => {
    const { service, chargeFindMany } = fakeDays([]);
    await service.listDays(USER, { from: '2026-09-01', to: '2026-09-30' });
    expect(chargeFindMany.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      paidAt: { not: null },
      OR: [
        { settlementDate: expect.any(Object) as unknown },
        { settlementDate: null, paidAt: expect.any(Object) as unknown },
      ],
    });
  });

  it('cartao pago em setembro com liberacao em outubro nao acusa setembro; liberacao prevista em setembro e ausente acusa o DIA previsto', async () => {
    const { service } = fakeDays([
      {
        id: 'c-30d',
        providerChargeId: 'cartao-30d',
        paidAt: new Date('2026-09-10T15:00:00.000Z'),
        settlementDate: new Date('2026-10-10T15:00:00.000Z'),
      },
      {
        id: 'c-agosto',
        providerChargeId: 'agosto',
        paidAt: new Date('2026-08-21T15:00:00.000Z'),
        settlementDate: new Date('2026-09-20T16:00:00.000Z'),
      },
      {
        id: 'c-pix',
        providerChargeId: 'pix-na-hora',
        paidAt: new Date('2026-09-11T02:30:00.000Z'),
        settlementDate: null,
      },
    ]);
    const view = await service.listDays(USER, {
      from: '2026-09-01',
      to: '2026-09-30',
    });
    expect(
      view.days.map(({ day, chargesWithoutRelease }) => ({
        day,
        chargesWithoutRelease,
      })),
    ).toEqual([
      { day: '2026-09-10', chargesWithoutRelease: 1 },
      { day: '2026-09-20', chargesWithoutRelease: 1 },
    ]);
  });
});
