import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { InMemoryFiscalXmlStore } from './documents/fiscal-xml-storage';
import { EnvFiscalIssuerCredentials } from './emission/fiscal-issuer-credentials';
import {
  FocusNfeError,
  type FiscalIssuerPort,
  type FocusNumberVoidSnapshot,
} from './emission/focus-nfe.port';
import { FiscalNumberVoidsService } from './fiscal-number-voids.service';

jest.setTimeout(60_000);
const CNPJ = '11222333000181';
const input = {
  series: 1,
  firstNumber: 50,
  lastNumber: 60,
  reason: 'Faixa sem utilizacao no sistema anterior',
};
const snapshot: FocusNumberVoidSnapshot = {
  cnpj: CNPJ,
  model: 65,
  series: 1,
  firstNumber: 50,
  lastNumber: 60,
  status: 'AUTHORIZED',
  sefazStatus: '102',
  protocol: '135260000000001',
  xmlUrl: 'https://homologacao.focusnfe.com.br/void.xml',
};
function xml(year: number) {
  const fields = `<tpAmb>2</tpAmb><ano>${String(year).slice(2)}</ano><CNPJ>${CNPJ}</CNPJ><mod>65</mod><serie>1</serie><nNFIni>50</nNFIni><nNFFin>60</nNFFin>`;
  return Buffer.from(
    `<procInutNFe xmlns="http://www.portalfiscal.inf.br/nfe"><inutNFe><infInut>${fields}</infInut></inutNFe><retInutNFe><infInut>${fields}<cStat>102</cStat><nProt>135260000000001</nProt><dhRecbto>${year}-10-17T12:00:00-03:00</dhRecbto></infInut></retInutNFe></procInutNFe>`,
  );
}
function config(values: Record<string, string> = {}): ConfigService {
  return {
    get: (key: string, fallback?: unknown) =>
      key === 'DATABASE_POOL_SIZE'
        ? 5
        : key === 'NODE_ENV'
          ? 'test'
          : (values[key] ?? fallback),
    getOrThrow: (key: string) => values[key],
  } as unknown as ConfigService;
}

describe('inutilizacao duravel no Postgres isolado', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let otherBranchId: string;
  let actor: JwtPayload;
  const ti = defineTenantIntegrationTest(() => ({
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  }));
  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database context is required');
    prisma = harness.createPrisma(
      config({ DATABASE_URL: process.env.DATABASE_URL }),
    );
    await prisma.onModuleInit();
  });
  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: { id: tenantId, name: 'Fiscal void', slug: `void-${tenantId}` },
    });
    await harness.runInTenant(tenantId, async () => {
      const branch = await prisma.branch.create({
        data: { tenantId, name: 'Principal', slug: `void-${randomUUID()}` },
      });
      branchId = branch.id;
      otherBranchId = (
        await prisma.branch.create({
          data: { tenantId, name: 'Outra', slug: `void-${randomUUID()}` },
        })
      ).id;
      await prisma.branchFiscalProfile.create({
        data: {
          tenantId,
          branchId,
          cnpj: CNPJ,
          issuerCompanyRef: '123456',
          certificateValidUntil: new Date(Date.now() + 86400000),
          certificateFingerprint: 'a'.repeat(64),
          sefazEnvironment: 'HOMOLOGACAO',
        },
      });
    });
    actor = {
      sub: 'fiscal-operator',
      tenantId,
      branchId,
      email: 'teste@mawall.invalid',
    };
  });
  afterEach(async () => {
    await harness.runInTenant(tenantId, async () => {
      await prisma.fiscalNumberVoid.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });
  afterAll(async () => {
    await prisma.onModuleDestroy();
  });
  function setup(ceiling = true) {
    const year = Number(
      new Intl.DateTimeFormat('en', {
        year: 'numeric',
        timeZone: 'America/Sao_Paulo',
      }).format(new Date()),
    );
    const voidNfceNumbers = jest
      .fn<Promise<FocusNumberVoidSnapshot>, unknown[]>()
      .mockResolvedValue(snapshot);
    const listNfceNumberVoids = jest
      .fn<Promise<FocusNumberVoidSnapshot[]>, unknown[]>()
      .mockResolvedValue([snapshot]);
    const downloadXml = jest
      .fn<Promise<Buffer>, unknown[]>()
      .mockResolvedValue(xml(year));
    const issuer = {
      voidNfceNumbers,
      listNfceNumberVoids,
      downloadXml,
    } as unknown as FiscalIssuerPort;
    const store = new InMemoryFiscalXmlStore();
    const service = new FiscalNumberVoidsService(
      prisma,
      new AuditLogService(prisma),
      config({
        NFCE_ISSUANCE_ENABLED: String(ceiling),
        NFCE_ISSUANCE_ENV: 'homologation',
      }),
      issuer,
      new EnvFiscalIssuerCredentials(() => 'tokendetestefiscal'),
      store,
    );
    return {
      service,
      store,
      year,
      voidNfceNumbers,
      listNfceNumberVoids,
      downloadXml,
    };
  }
  ti(
    'oito pedidos concorrentes da mesma faixa enviam uma unica vez e guardam XML/auditoria',
    async () => {
      const f = setup();
      const rows = await Promise.all(
        Array.from({ length: 8 }, () => f.service.request(actor, input)),
      );
      expect(new Set(rows.map((row) => row.id)).size).toBe(1);
      expect(f.voidNfceNumbers).toHaveBeenCalledTimes(1);
      expect((await f.service.list(actor)).items[0]).toMatchObject({
        status: 'AUTHORIZED',
        xmlStored: true,
        protocol: snapshot.protocol,
      });
      expect((await f.service.xml(actor, rows[0].id)).content).toEqual(
        xml(f.year),
      );
      const events = await prisma.auditLog.findMany({
        where: { tenantId, branchId, entityId: rows[0].id },
        orderBy: { createdAt: 'asc' },
      });
      expect(events.map((event) => event.action)).toEqual([
        'fiscal.number-void.requested',
        'fiscal.number-void.result',
      ]);
      expect(JSON.stringify(events)).not.toContain(input.reason);
    },
  );
  ti('faixas sobrepostas concorrentes nao criam dois comandos', async () => {
    const f = setup();
    const outcomes = await Promise.allSettled([
      f.service.request(actor, input),
      f.service.request(actor, { ...input, firstNumber: 55, lastNumber: 65 }),
    ]);
    expect(
      outcomes.filter((outcome) => outcome.status === 'rejected'),
    ).toHaveLength(1);
    expect(
      await prisma.fiscalNumberVoid.count({ where: { tenantId, branchId } }),
    ).toBe(1);
    expect(f.voidNfceNumbers).toHaveBeenCalledTimes(1);
  });
  ti(
    'timeout persiste UNKNOWN e reconsulta recupera autorizacao sem repetir POST',
    async () => {
      const f = setup();
      f.voidNfceNumbers.mockRejectedValueOnce(
        new FocusNfeError('UNKNOWN_OUTCOME'),
      );
      const pending = await f.service.request(actor, input);
      expect(pending.status).toBe('UNKNOWN');
      expect((await f.service.request(actor, input)).id).toBe(pending.id);
      expect((await f.service.reconcile(actor, pending.id)).status).toBe(
        'AUTHORIZED',
      );
      expect(f.voidNfceNumbers).toHaveBeenCalledTimes(1);
      expect(f.listNfceNumberVoids).toHaveBeenCalledTimes(1);
    },
  );
  for (const operation of ['request', 'retry'] as const) {
    for (const xmlError of ['UNAUTHORIZED', 'FORBIDDEN'] as const) {
      ti(
        `${operation}: POST autorizado seguido de XML ${xmlError} fica UNKNOWN e recupera somente por consulta`,
        async () => {
          const f = setup();
          let rejectedId: string | undefined;
          if (operation === 'retry') {
            f.voidNfceNumbers.mockResolvedValueOnce({
              ...snapshot,
              status: 'REJECTED',
              sefazStatus: '999',
              protocol: null,
              xmlUrl: null,
            });
            rejectedId = (await f.service.request(actor, input)).id;
          }
          f.downloadXml.mockRejectedValueOnce(new FocusNfeError(xmlError));
          const pending = rejectedId
            ? await f.service.retry(actor, rejectedId)
            : await f.service.request(actor, input);
          const posts = operation === 'retry' ? 2 : 1;
          expect(pending).toMatchObject({
            status: 'UNKNOWN',
            statusCode: 'OUTCOME_UNKNOWN',
            xmlStored: false,
          });
          expect(
            await prisma.fiscalNumberVoid.findFirstOrThrow({
              where: { tenantId, branchId, id: pending.id },
            }),
          ).toMatchObject({ status: 'UNKNOWN', attempts: posts });
          expect(await f.service.request(actor, input)).toMatchObject({
            id: pending.id,
            status: 'UNKNOWN',
          });
          await expect(
            f.service.retry(actor, pending.id),
          ).rejects.toMatchObject({
            response: { code: 'FISCAL_NUMBER_VOID_RETRY_NOT_ALLOWED' },
          });
          expect(f.voidNfceNumbers).toHaveBeenCalledTimes(posts);
          expect(await f.service.reconcile(actor, pending.id)).toMatchObject({
            status: 'AUTHORIZED',
            protocol: snapshot.protocol,
            xmlStored: true,
          });
          expect(f.listNfceNumberVoids).toHaveBeenCalledTimes(1);
          expect(f.voidNfceNumbers).toHaveBeenCalledTimes(posts);
          expect((await f.service.xml(actor, pending.id)).content).toEqual(
            xml(f.year),
          );
        },
      );
    }
  }
  ti(
    'XML de outro ano nunca autoriza; somente o XML do ano duravel converge',
    async () => {
      const f = setup();
      f.downloadXml.mockResolvedValue(xml(f.year - 1));
      const pending = await f.service.request(actor, input);
      expect(pending).toMatchObject({ status: 'UNKNOWN', xmlStored: false });
      expect((await f.service.reconcile(actor, pending.id)).status).toBe(
        'UNKNOWN',
      );
      f.downloadXml.mockResolvedValue(xml(f.year));
      expect((await f.service.reconcile(actor, pending.id)).status).toBe(
        'AUTHORIZED',
      );
      expect(f.voidNfceNumbers).toHaveBeenCalledTimes(1);
    },
  );
  ti(
    'lease ativo nao disputa rede; lease expirado permite somente consulta',
    async () => {
      const f = setup();
      f.voidNfceNumbers.mockRejectedValueOnce(
        new FocusNfeError('UNKNOWN_OUTCOME'),
      );
      const pending = await f.service.request(actor, input);
      await prisma.fiscalNumberVoid.updateMany({
        where: { tenantId, branchId, id: pending.id },
        data: {
          status: 'PROCESSING',
          leaseToken: randomUUID(),
          leaseExpiresAt: new Date(Date.now() + 60000),
        },
      });
      expect((await f.service.reconcile(actor, pending.id)).status).toBe(
        'PROCESSING',
      );
      expect(f.listNfceNumberVoids).not.toHaveBeenCalled();
      await prisma.fiscalNumberVoid.updateMany({
        where: { tenantId, branchId, id: pending.id },
        data: { leaseExpiresAt: new Date(0) },
      });
      expect((await f.service.reconcile(actor, pending.id)).status).toBe(
        'AUTHORIZED',
      );
    },
  );
  ti(
    'outra filial nao lista, consulta ou baixa a prova; teto fechado nao chama Focus',
    async () => {
      const f = setup();
      const row = await f.service.request(actor, input);
      const other = { ...actor, branchId: otherBranchId };
      expect(await f.service.list(other)).toEqual({
        items: [],
        truncated: false,
      });
      await expect(f.service.xml(other, row.id)).rejects.toMatchObject({
        response: { code: 'FISCAL_NUMBER_VOID_NOT_FOUND' },
      });
      await expect(f.service.reconcile(other, row.id)).rejects.toMatchObject({
        response: { code: 'FISCAL_NUMBER_VOID_NOT_FOUND' },
      });
      const closed = setup(false);
      await expect(
        closed.service.request(actor, {
          ...input,
          firstNumber: 70,
          lastNumber: 80,
        }),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_NUMBER_VOID_DISABLED' },
      });
      expect(closed.voidNfceNumbers).not.toHaveBeenCalled();
    },
  );
  ti(
    'retry explicito so apos rejeicao: concorrencia envia uma vez e UNKNOWN nao reenvia',
    async () => {
      const f = setup();
      f.voidNfceNumbers.mockResolvedValueOnce({
        ...snapshot,
        status: 'REJECTED',
        sefazStatus: '999',
        protocol: null,
        xmlUrl: null,
      });
      const rejected = await f.service.request(actor, input);
      expect(rejected.status).toBe('REJECTED');
      const outcomes = await Promise.allSettled(
        Array.from({ length: 5 }, () => f.service.retry(actor, rejected.id)),
      );
      expect(outcomes.some((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      expect((await f.service.list(actor)).items[0].status).toBe('AUTHORIZED');
      expect(f.voidNfceNumbers).toHaveBeenCalledTimes(2);
      const durable = await prisma.fiscalNumberVoid.findFirstOrThrow({
        where: { tenantId, branchId, id: rejected.id },
      });
      expect(durable.attempts).toBe(2);
      f.voidNfceNumbers.mockRejectedValueOnce(
        new FocusNfeError('UNKNOWN_OUTCOME'),
      );
      const unknown = await f.service.request(actor, {
        ...input,
        firstNumber: 80,
        lastNumber: 90,
      });
      await expect(f.service.retry(actor, unknown.id)).rejects.toMatchObject({
        response: { code: 'FISCAL_NUMBER_VOID_RETRY_NOT_ALLOWED' },
      });
      expect(f.voidNfceNumbers).toHaveBeenCalledTimes(3);
    },
  );
  ti(
    'retry nao passa certificado expirado, perfil alterado, ano antigo nem limite100',
    async () => {
      const f = setup();
      f.voidNfceNumbers.mockResolvedValueOnce({
        ...snapshot,
        status: 'REJECTED',
        sefazStatus: '999',
        protocol: null,
        xmlUrl: null,
      });
      const rejected = await f.service.request(actor, input);
      await prisma.branchFiscalProfile.updateMany({
        where: { tenantId, branchId },
        data: { certificateValidUntil: new Date(0) },
      });
      await expect(f.service.retry(actor, rejected.id)).rejects.toMatchObject({
        response: { code: 'FISCAL_NUMBER_VOID_PROFILE_CHANGED' },
      });
      await prisma.branchFiscalProfile.updateMany({
        where: { tenantId, branchId },
        data: { certificateValidUntil: new Date(Date.now() + 86400000) },
      });
      await prisma.fiscalNumberVoid.updateMany({
        where: { tenantId, branchId, id: rejected.id },
        data: { year: f.year - 1 },
      });
      await expect(f.service.retry(actor, rejected.id)).rejects.toMatchObject({
        response: { code: 'FISCAL_NUMBER_VOID_YEAR_CLOSED' },
      });
      await prisma.fiscalNumberVoid.updateMany({
        where: { tenantId, branchId, id: rejected.id },
        data: { year: f.year, attempts: 100 },
      });
      await expect(f.service.retry(actor, rejected.id)).rejects.toMatchObject({
        response: { code: 'FISCAL_NUMBER_VOID_ATTEMPTS_EXHAUSTED' },
      });
      expect(f.voidNfceNumbers).toHaveBeenCalledTimes(1);
    },
  );
  ti('banco recusa autorizacao sem prova', async () => {
    const f = setup();
    f.voidNfceNumbers.mockRejectedValueOnce(
      new FocusNfeError('UNKNOWN_OUTCOME'),
    );
    const row = await f.service.request(actor, input);
    await expect(
      prisma.fiscalNumberVoid.updateMany({
        where: { tenantId, branchId, id: row.id },
        data: { status: 'AUTHORIZED' },
      }),
    ).rejects.toThrow();
    expect((await f.service.list(actor)).items[0].status).toBe('UNKNOWN');
  });
});
