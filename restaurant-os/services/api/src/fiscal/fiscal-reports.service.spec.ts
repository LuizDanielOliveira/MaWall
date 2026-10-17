import { unzipSync } from 'fflate';
import type { FiscalDocument } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import {
  FiscalReportsService,
  fiscalMonth,
  zonedMonthRange,
} from './fiscal-reports.service';
import {
  buildFiscalXmlKey,
  buildFiscalVoidXmlKey,
  InMemoryFiscalXmlStore,
} from './documents/fiscal-xml-storage';
import {
  FiscalDocumentsService,
  FISCAL_EXPORT_MAX_DOCUMENTS,
  assertFiscalDay,
} from './fiscal-documents.service';

const USER = {
  sub: 'owner',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as JwtPayload;
const SCOPE = { tenantId: USER.tenantId, branchId: USER.branchId! };
const ACCESS_KEY = '35261011222333000181650010000010001112345678';
const NOW = new Date('2026-10-17T12:00:00.000Z');

function document(overrides: Partial<FiscalDocument> = {}): FiscalDocument {
  return {
    id: 'doc-1',
    ...SCOPE,
    billId: 'bill-1',
    issuerProvider: 'FOCUS_NFE',
    providerRef: 'ref-1',
    status: 'AUTHORIZED',
    sefazEnvironment: 'HOMOLOGACAO',
    series: 1,
    number: 1000,
    accessKey: ACCESS_KEY,
    authorizationProtocol: '135260000000001',
    totalCents: 1999,
    recipientTaxId: '12345678909',
    presenceIndicator: 1,
    statusCode: 'SEFAZ_100',
    statusMessage: 'Autorizada',
    authorizedAt: NOW,
    cancellableUntil: new Date(NOW.getTime() + 1_800_000),
    cancelledAt: null,
    cancelReason: null,
    xmlStorageKey: null,
    xmlSha256: null,
    cancellationXmlStorageKey: null,
    cancellationXmlSha256: null,
    danfeUrl: null,
    qrCodeUrl: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function setup(rows: FiscalDocument[] = []) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    branch: {
      findFirst: jest.fn().mockResolvedValue({ timezone: 'America/Sao_Paulo' }),
    },
    branchFiscalProfile: { findUnique: jest.fn().mockResolvedValue(null) },
    fiscalDocument: {
      findMany: jest.fn().mockResolvedValue(rows),
      count: jest.fn().mockResolvedValue(0),
    },
    fiscalDocumentEvent: { groupBy: jest.fn().mockResolvedValue([]) },
    fiscalNumberVoid: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const store = new InMemoryFiscalXmlStore();
  const service = new FiscalReportsService(prisma as never, store);
  return { prisma, store, service };
}

async function storeXml(
  store: InMemoryFiscalXmlStore,
  kind: 'AUTHORIZATION' | 'CANCELLATION',
) {
  const key = buildFiscalXmlKey({ scope: SCOPE, accessKey: ACCESS_KEY, kind });
  const bytes = Buffer.from(
    `<?xml version="1.0"?><${kind === 'AUTHORIZATION' ? 'nfeProc' : 'procEventoNFe'}>teste</${kind === 'AUTHORIZATION' ? 'nfeProc' : 'procEventoNFe'}>`,
  );
  const stored = await store.put(SCOPE, key, bytes);
  return { ...stored, bytes };
}

describe('relatorios fiscais completos e isolados por filial', () => {
  it('inclui inutilizacao no ZIP sem motivo pessoal e explicita resultados incertos', async () => {
    const { service, prisma, store } = setup();
    const bytes = Buffer.from('<procInutNFe>fixture</procInutNFe>');
    const stored = await store.put(
      SCOPE,
      buildFiscalVoidXmlKey(SCOPE, 2026, 'void-1'),
      bytes,
    );
    prisma.fiscalNumberVoid.findMany.mockResolvedValue([
      {
        year: 2026,
        series: 1,
        firstNumber: 100,
        lastNumber: 101,
        sefazEnvironment: 'HOMOLOGACAO',
        status: 'AUTHORIZED',
        protocol: '135260000000001',
        xmlStorageKey: stored.key,
        xmlSha256: stored.sha256,
      },
      {
        year: 2026,
        series: 1,
        firstNumber: 200,
        lastNumber: 201,
        sefazEnvironment: 'HOMOLOGACAO',
        status: 'UNKNOWN',
        protocol: null,
        xmlStorageKey: null,
        xmlSha256: null,
      },
    ]);
    const files = unzipSync(
      (await service.monthlyZip(USER, '2026-10')).content,
    );
    expect(
      Buffer.from(files[`xml/inutilizacoes/${stored.sha256}.xml`]),
    ).toEqual(bytes);
    expect(Buffer.from(files['inutilizacoes.csv']).toString()).toContain(
      'UNKNOWN',
    );
    expect(
      JSON.parse(Buffer.from(files['manifesto.json']).toString()),
    ).toMatchObject({
      numberVoids: 2,
      pendingNumberVoids: 1,
      xmlFiles: 1,
    });
    const call: unknown = prisma.fiscalNumberVoid.findMany.mock.calls[0];
    expect(call).toMatchObject([{ where: SCOPE }]);
    expect(call).not.toHaveProperty('0.select.reason');
    expect(call).not.toHaveProperty('0.select.requestedBy');
  });

  it('recusa arquivo de inutilizacao adulterado ou ausente sem exportacao parcial', async () => {
    const { service, prisma } = setup();
    prisma.fiscalNumberVoid.findMany.mockResolvedValue([
      { status: 'AUTHORIZED', xmlStorageKey: null, xmlSha256: null },
    ]);
    await expect(service.monthlyZip(USER, '2026-10')).rejects.toMatchObject({
      response: { code: 'FISCAL_EXPORT_XML_PENDING' },
    });
    prisma.fiscalNumberVoid.findMany.mockResolvedValue([
      {
        status: 'AUTHORIZED',
        xmlStorageKey: 'fiscal-xml/other/branch/2026/inutilizacoes/void-1.xml',
        xmlSha256: 'a'.repeat(64),
      },
    ]);
    await expect(service.monthlyZip(USER, '2026-10')).rejects.toMatchObject({
      response: { code: 'FISCAL_EXPORT_XML_UNAVAILABLE' },
    });
  });
  it('um periodo acima do limite falha sem devolver arquivo incompleto', async () => {
    const { service } = setup(
      Array<FiscalDocument>(FISCAL_EXPORT_MAX_DOCUMENTS + 1).fill(document()),
    );
    await expect(service.monthlyCsv(USER, '2026-10')).rejects.toMatchObject({
      response: { code: 'FISCAL_EXPORT_TOO_LARGE' },
    });
  });
  it('rejeita datas normalizadas e mes malformado, aceita ano bissexto', () => {
    expect(() => assertFiscalDay('2026-02-31')).toThrow();
    expect(() => assertFiscalDay('2026-02-29')).toThrow();
    expect(() => assertFiscalDay('2028-02-29')).not.toThrow();
    for (const month of [
      '2026-00',
      '2026-13',
      '2026-2',
      '../2026-01',
      ['2026-10'],
      undefined,
    ]) {
      expect(() => fiscalMonth(month)).toThrow();
    }
    expect(zonedMonthRange('2026-12', 'America/Sao_Paulo')).toEqual({
      start: new Date('2026-12-01T03:00:00.000Z'),
      end: new Date('2027-01-01T03:00:00.000Z'),
    });
  });

  it('CSV diario exporta todas as 2001 notas, sem reutilizar corte da tela', async () => {
    const { prisma } = setup(
      Array.from({ length: 2001 }, (_, index) =>
        document({ id: `doc-${index}` }),
      ),
    );
    const service = new FiscalDocumentsService(
      prisma as never,
      {} as never,
      {} as never,
    );
    const csv = await service.dayCsv(USER, '2026-10-17');
    expect(csv.content.split('\r\n')).toHaveLength(2003);
    expect(prisma.fiscalDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: FISCAL_EXPORT_MAX_DOCUMENTS + 1,
        where: expect.objectContaining(SCOPE) as unknown,
      }),
    );
    expect(csv.content).not.toContain('12345678909');
  });

  it('consulta competencia por autorizacao, pendente criada, ou cancelamento e escopo explicitos', async () => {
    const { prisma, service } = setup([document()]);
    const csv = await service.monthlyCsv(USER, '2026-10');
    expect(csv.filename).toBe('notas-fiscais-2026-10.csv');
    expect(csv.content).toContain('19,99');
    expect(prisma.fiscalDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ...SCOPE,
          OR: [
            {
              authorizedAt: {
                gte: new Date('2026-10-01T03:00:00Z'),
                lt: new Date('2026-11-01T03:00:00Z'),
              },
            },
            {
              authorizedAt: null,
              createdAt: {
                gte: new Date('2026-10-01T03:00:00Z'),
                lt: new Date('2026-11-01T03:00:00Z'),
              },
            },
            {
              cancelledAt: {
                gte: new Date('2026-10-01T03:00:00Z'),
                lt: new Date('2026-11-01T03:00:00Z'),
              },
            },
          ],
        },
      }),
    );
  });

  it('ZIP abre e preserva bytes do XML autorizado e do cancelamento, com CSV/manifesto', async () => {
    const { prisma, store, service } = setup();
    const authorized = await storeXml(store, 'AUTHORIZATION');
    const cancelled = await storeXml(store, 'CANCELLATION');
    prisma.fiscalDocument.findMany.mockResolvedValue([
      document({
        status: 'CANCELLED',
        cancelledAt: NOW,
        xmlStorageKey: authorized.key,
        xmlSha256: authorized.sha256,
        cancellationXmlStorageKey: cancelled.key,
        cancellationXmlSha256: cancelled.sha256,
      }),
    ]);
    const result = await service.monthlyZip(USER, '2026-10');
    const files = unzipSync(result.content);
    expect(Object.keys(files).sort()).toEqual([
      'manifesto.json',
      'notas.csv',
      `xml/${ACCESS_KEY}-cancelamento.xml`,
      `xml/${ACCESS_KEY}-nfce.xml`,
    ]);
    expect(Buffer.from(files[`xml/${ACCESS_KEY}-nfce.xml`])).toEqual(
      authorized.bytes,
    );
    expect(Buffer.from(files[`xml/${ACCESS_KEY}-cancelamento.xml`])).toEqual(
      cancelled.bytes,
    );
    expect(
      JSON.parse(Buffer.from(files['manifesto.json']).toString()),
    ).toMatchObject({
      documents: 1,
      xmlFiles: 2,
      complete: true,
      month: '2026-10',
    });
    expect(Buffer.from(files['notas.csv']).toString()).not.toContain(
      '12345678909',
    );
  });

  it('nao entrega ZIP parcial quando o XML autorizado ou evento de cancelamento falta', async () => {
    const { service, store, prisma } = setup([document()]);
    await expect(service.monthlyZip(USER, '2026-10')).rejects.toMatchObject({
      response: { code: 'FISCAL_EXPORT_XML_PENDING', count: 1 },
    });
    const authorized = await storeXml(store, 'AUTHORIZATION');
    prisma.fiscalDocument.findMany.mockResolvedValue([
      document({
        status: 'CANCELLED',
        xmlStorageKey: authorized.key,
        xmlSha256: authorized.sha256,
      }),
    ]);
    await expect(service.monthlyZip(USER, '2026-10')).rejects.toMatchObject({
      response: { code: 'FISCAL_EXPORT_XML_PENDING' },
    });
  });

  it('recusa XML adulterado e chave de outro tenant sem expor bucket/chave', async () => {
    const { service, store, prisma } = setup();
    const authorized = await storeXml(store, 'AUTHORIZATION');
    store.tamperForTest(authorized.key, Buffer.from('trocado'));
    prisma.fiscalDocument.findMany.mockResolvedValue([
      document({
        xmlStorageKey: authorized.key,
        xmlSha256: authorized.sha256,
      }),
    ]);
    await expect(service.monthlyZip(USER, '2026-10')).rejects.toMatchObject({
      response: { code: 'FISCAL_EXPORT_XML_UNAVAILABLE' },
    });
    prisma.fiscalDocument.findMany.mockResolvedValue([
      document({
        xmlStorageKey: authorized.key.replace('tenant-1', 'tenant-2'),
        xmlSha256: authorized.sha256,
      }),
    ]);
    await expect(service.monthlyZip(USER, '2026-10')).rejects.toMatchObject({
      response: { code: 'FISCAL_EXPORT_XML_UNAVAILABLE' },
    });
  });

  it('mes sem notas ainda exporta cabecalho e manifesto, sem inventar XML', async () => {
    const { service } = setup();
    const files = unzipSync(
      (await service.monthlyZip(USER, '2026-10')).content,
    );
    expect(Object.keys(files).sort()).toEqual(['manifesto.json', 'notas.csv']);
    expect(
      (
        JSON.parse(Buffer.from(files['manifesto.json']).toString()) as {
          documents: number;
        }
      ).documents,
    ).toBe(0);
  });

  it('recusa filial ausente antes de ler dados', async () => {
    const { service, prisma } = setup();
    await expect(
      service.monthlyCsv({ ...USER, branchId: undefined }, '2026-10'),
    ).rejects.toThrow();
    expect(prisma.fiscalDocument.findMany).not.toHaveBeenCalled();
  });

  it('alertas contam tudo e limitam amostra, com certificado e pendencias por escopo', async () => {
    const { service, prisma } = setup();
    prisma.branchFiscalProfile.findUnique.mockResolvedValue({
      certificateValidUntil: new Date(NOW.getTime() + 30 * 86_400_000),
      issuanceEnabledAt: NOW,
    });
    prisma.fiscalDocument.count
      .mockResolvedValueOnce(25)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(1);
    prisma.fiscalDocument.findMany.mockResolvedValue([{ id: 'doc-1' }]);
    prisma.fiscalDocumentEvent.groupBy.mockResolvedValue([
      { documentId: 'doc-1' },
    ]);
    const result = await service.alerts(USER, NOW);
    expect(result.certificate?.daysRemaining).toBe(30);
    expect(result.alerts.map((alert) => alert.code)).toEqual([
      'CERTIFICATE_EXPIRING',
      'DOCUMENTS_REJECTED',
      'DOCUMENTS_PENDING',
      'XML_MISSING',
      'DOCUMENTS_REPEATEDLY_REJECTED',
    ]);
    expect(result.truncated).toBe(true);
    for (const [args] of prisma.fiscalDocument.count.mock.calls as Array<
      [{ where: unknown }]
    >) {
      expect(args.where).toMatchObject(SCOPE);
    }
    for (const [args] of prisma.fiscalDocument.findMany.mock.calls as Array<
      [{ where: unknown; select: unknown; take: number }]
    >) {
      expect(args.where).toMatchObject(SCOPE);
      expect(args.select).toEqual({ id: true });
      expect(args.take).toBe(20);
    }
    expect(prisma.fiscalDocumentEvent.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ...SCOPE, type: 'REJECTED', document: { status: 'REJECTED' } },
        having: { id: { _count: { gte: 2 } } },
      }),
    );
  });

  it('certificado vencido e armazenamento desativado aparecem sem expor credenciais', async () => {
    const { prisma } = setup();
    prisma.branchFiscalProfile.findUnique.mockResolvedValue({
      certificateValidUntil: new Date(NOW.getTime() - 86_400_000),
      issuanceEnabledAt: NOW,
    });
    const service = new FiscalReportsService(
      prisma as never,
      { driver: 'disabled' } as never,
    );
    const result = await service.alerts(USER, NOW);
    expect(result.alerts).toEqual([
      {
        code: 'CERTIFICATE_EXPIRED',
        severity: 'error',
        count: 1,
        documentIds: [],
      },
      {
        code: 'XML_STORAGE_UNAVAILABLE',
        severity: 'error',
        count: 1,
        documentIds: [],
      },
    ]);
    expect(result.certificate?.daysRemaining).toBe(-1);
  });

  it('conta entregas sem nota e limita a amostra a20 sem dados do cliente', async () => {
    const { service, prisma } = setup();
    prisma.branchFiscalProfile.findUnique.mockResolvedValue({
      certificateValidUntil: null,
      issuanceEnabledAt: NOW,
    });
    prisma.$queryRaw.mockResolvedValueOnce(
      Array.from({ length: 20 }, (_, i) => ({
        id: `bill-${String(i).padStart(2, '0')}`,
        saleAt: NOW,
        count: 25,
      })),
    );
    const result = await service.alerts(USER, NOW);
    expect(result.alerts).toEqual([
      {
        code: 'DELIVERY_AWAITS_RECIPIENT',
        severity: 'warning',
        count: 25,
        documentIds: [],
        billIds: Array.from(
          { length: 20 },
          (_, i) => `bill-${String(i).padStart(2, '0')}`,
        ),
      },
    ]);
    expect(result.truncated).toBe(true);
    prisma.$queryRaw.mockClear();
    prisma.branchFiscalProfile.findUnique.mockResolvedValue({
      certificateValidUntil: null,
      issuanceEnabledAt: null,
    });
    expect((await service.alerts(USER, NOW)).alerts).toEqual([]);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
