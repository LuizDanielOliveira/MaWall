import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { Namespace } from 'socket.io';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import {
  REQUIRE_IDEMPOTENCY,
  type RequiredIdempotencyPolicy,
} from '../domain-events/require-idempotency.decorator';
import { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { FISCAL_CSV_MAX_ROWS } from './fiscal-codes-csv';
import { FiscalCodesService } from './fiscal-codes.service';
import { FiscalController } from './fiscal.controller';
import { FiscalProfileService } from './fiscal-profile.service';
import { FiscalReadinessService } from './fiscal-readiness.service';
import { FiscalActivationService } from './fiscal-activation.service';
import { InMemoryFiscalXmlStore } from './documents/fiscal-xml-storage';

jest.setTimeout(120_000);

/** O timeout da transacao do recibo HTTP (`idempotency.service.ts`). */
const KERNEL_TRANSACTION_TIMEOUT_MS = 30_000;

/**
 * O CADASTRO FISCAL PELOS SERVICOS, contra o Postgres de verdade (nota
 * fiscal, passo F1).
 *
 * O schema ja tem prova propria (`fiscal-schema.integration.spec.ts`); aqui
 * se prova o que o modulo faz com ele:
 *   - o emitente e POR FILIAL, salvo aos poucos, e a producao fica fechada
 *     enquanto o teto global (D9) estiver fechado;
 *   - nenhum tenant e nenhuma filial le ou grava o cadastro de outro;
 *   - o produto herda da categoria campo a campo, e limpar a excecao volta a
 *     herdar tudo;
 *   - a prontidao lista o que falta, e de quem;
 *   - o CSV do contador: o valido grava tudo, o invalido nao grava nada e diz
 *     linha e motivo, e a importacao e idempotente (recibo HTTP e arquivo
 *     repetido).
 * Auditoria e realtime com os nomes do mapa, e o realtime nunca vai para a
 * sala da filial inteira.
 */
describe('o cadastro fiscal pelos servicos (integracao, nota fiscal F1)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let f: Fixture;
  let sent: Array<{ rooms: string[]; event: string }>;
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
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    otherTenantId = randomUUID();
    for (const id of [tenantId, otherTenantId]) {
      await harness.createTenant(prisma, {
        data: { id, name: 'Cadastro fiscal', slug: `fiscal-servico-${id}` },
      });
    }
    f = await seed(prisma, harness, tenantId, otherTenantId);
    sent = [];
  });

  afterEach(async () => {
    for (const id of [tenantId, otherTenantId]) {
      await harness.runInTenant(id, async () => {
        // O recibo HTTP do caso da idempotencia segura a FK do tenant.
        await prisma.idempotencyKey.deleteMany({ where: { tenantId: id } });
        // Fiscal evidence is append-only and intentionally restricts tenant
        // deletion. The isolated database is dropped by the integration runner;
        // every case uses fresh tenant IDs and no production retention changes.
        // Retained fixtures must not participate in another suite's global sweep.
        await prisma.branchFiscalProfile.updateMany({
          where: { tenantId: id },
          data: { issuanceEnabledAt: null },
        });
        const revisions = await prisma.fiscalConfigurationRevision.count({
          where: { tenantId: id },
        });
        if (!revisions) await prisma.tenant.deleteMany({ where: { id } });
      });
    }
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  /** Os tres servicos com o realtime REAL sobre um namespace que anota. */
  function services(env: Record<string, string> = {}) {
    const realtime = new RealtimeService(prisma);
    realtime.bindNamespace(fakeNamespace(sent));
    const audit = new AuditLogService(prisma);
    const config = configService(env);
    return {
      profiles: new FiscalProfileService(prisma, audit, realtime, config),
      codes: new FiscalCodesService(prisma, audit, realtime),
      readiness: new FiscalReadinessService(
        prisma,
        config,
        undefined,
        new InMemoryFiscalXmlStore(),
      ),
    };
  }

  const auditActions = () =>
    prisma.auditLog
      .findMany({
        where: { tenantId, branchId: f.branchId },
        orderBy: { createdAt: 'asc' },
        select: { action: true, entityId: true, metadata: true },
      })
      .then((rows) => rows.map((row) => row.action));

  ti(
    '[F1-PERFIL] o emitente e por filial, salvo aos poucos e normalizado',
    async () => {
      const { profiles } = services();
      const owner = actor(tenantId, f.branchId);

      const vazio = await profiles.getProfile(owner);
      expect(vazio).toMatchObject({
        exists: false,
        sefazEnvironment: 'HOMOLOGACAO',
      });

      // O PUT que nao muda nada nao cria o cadastro, nem trilha, nem aviso.
      await expect(
        profiles.updateProfile(owner, {
          sefazEnvironment: 'HOMOLOGACAO',
          nfceSeries: 1,
        }),
      ).resolves.toMatchObject({ exists: false });
      await expect(
        prisma.branchFiscalProfile.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      expect(sent).toEqual([]);

      const salvo = await profiles.updateProfile(owner, {
        cnpj: '12.ABC.345/01DE-35',
        legalName: ' Cantina da Praca LTDA ',
        addressPostalCode: '01310-100',
      });
      expect(salvo).toMatchObject({
        exists: true,
        cnpj: '12ABC34501DE35',
        legalName: 'Cantina da Praca LTDA',
        addressPostalCode: '01310100',
        stateRegistration: null,
      });
      expect(salvo.missingFields).toContain('stateRegistration');

      // O segundo PUT muda so o que mandou.
      const segundo = await profiles.updateProfile(owner, {
        taxRegime: 1,
        state: 'sp',
        cityIbgeCode: '3550308',
      });
      expect(segundo).toMatchObject({
        cnpj: '12ABC34501DE35',
        taxRegime: 1,
        state: 'SP',
        cityIbgeCode: '3550308',
      });

      // A outra filial do mesmo tenant e o outro tenant nao veem nada.
      await expect(
        profiles.getProfile(actor(tenantId, f.otherBranchId)),
      ).resolves.toMatchObject({ exists: false, cnpj: null });
      await harness.runInTenant(otherTenantId, async () => {
        await expect(
          profiles.getProfile(actor(otherTenantId, f.otherTenantBranchId)),
        ).resolves.toMatchObject({ exists: false, cnpj: null });
      });

      // Repetir o mesmo PUT nao escreve trilha nem avisa ninguem.
      sent.length = 0;
      await profiles.updateProfile(owner, { taxRegime: 1 });
      expect(sent).toEqual([]);

      expect(await auditActions()).toEqual([
        'settings.fiscal.profile.updated',
        'settings.fiscal.profile.updated',
      ]);
      const trilha = await prisma.auditLog.findFirstOrThrow({
        where: { tenantId, action: 'settings.fiscal.profile.updated' },
        orderBy: { createdAt: 'asc' },
      });
      // A trilha redige o CNPJ e o CEP (dado do emitente): fica o nome do campo.
      expect(trilha.metadata).toEqual({
        changedFields: ['cnpj', 'legalName', 'addressPostalCode'],
      });
      expect(JSON.stringify(trilha.after)).not.toContain('12ABC34501DE35');
    },
  );

  ti(
    '[F1-PERFIL] o realtime vai para quem le Configuracoes, nunca a filial inteira',
    async () => {
      const { profiles } = services();
      await profiles.updateProfile(actor(tenantId, f.branchId), {
        legalName: 'Cantina da Praca LTDA',
      });
      expect(sent).toEqual([
        {
          rooms: [
            `tenant:${tenantId}:branch:${f.branchId}:permission:settings.view`,
          ],
          event: 'settings.fiscal.updated',
        },
      ]);
    },
  );

  ti(
    '[F1-D9] producao recusada com o teto fechado; aceita com o teto aberto para producao',
    async () => {
      const owner = actor(tenantId, f.branchId);
      const fechado = await refusal(
        services().profiles.updateProfile(owner, {
          sefazEnvironment: 'PRODUCAO',
        }),
      );
      expect(fechado).toEqual({
        status: 409,
        code: 'FISCAL_PRODUCTION_CLOSED',
      });
      const homologacao = await refusal(
        services({
          NFCE_ISSUANCE_ENABLED: 'true',
          NFCE_ISSUANCE_ENV: 'homologation',
          NFCE_CERTIFICATION_STATE: 'HOMOLOGATION_CERTIFIED',
        }).profiles.updateProfile(owner, { sefazEnvironment: 'PRODUCAO' }),
      );
      expect(homologacao.code).toBe('FISCAL_PRODUCTION_CLOSED');
      await expect(
        prisma.branchFiscalProfile.count({ where: { tenantId } }),
      ).resolves.toBe(0);

      const aberto = await services({
        NFCE_ISSUANCE_ENABLED: 'true',
        NFCE_ISSUANCE_ENV: 'production',
        NFCE_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
      }).profiles.updateProfile(owner, { sefazEnvironment: 'PRODUCAO' });
      expect(aberto).toMatchObject({
        sefazEnvironment: 'PRODUCAO',
        ceiling: { open: true, productionAllowed: true },
      });

      // Teto fechado num incidente: so a MUDANCA para producao e recusada. A
      // filial ja em producao reenvia o formulario inteiro e salva o resto.
      const reenvio = await services().profiles.updateProfile(owner, {
        sefazEnvironment: 'PRODUCAO',
        tradeName: 'Cantina',
      });
      expect(reenvio).toMatchObject({
        sefazEnvironment: 'PRODUCAO',
        tradeName: 'Cantina',
        ceiling: { open: false, productionAllowed: false },
      });
    },
  );

  ti(
    '[F1-PERFIL] recusa com codigo e campo, antes do banco, e trava o emitente da nota ligada',
    async () => {
      const { profiles } = services();
      const owner = actor(tenantId, f.branchId);

      const formato = await refusal(
        profiles.updateProfile(owner, { cnpj: '11222333000182', state: 'XX' }),
      );
      expect(formato).toEqual({
        status: 400,
        code: 'FISCAL_PROFILE_INVALID',
        fields: [
          { field: 'cnpj', reason: 'CNPJ_INVALID' },
          { field: 'state', reason: 'STATE_UNKNOWN' },
        ],
      });

      // O NUL de uma requisicao forjada: o Postgres recusaria com 500 (22021).
      const controle = await refusal(
        profiles.updateProfile(owner, {
          legalName: 'Cantina\u0000 LTDA',
          addressStreet: 'Rua\u001b[31m',
        }),
      );
      expect(controle).toEqual({
        status: 400,
        code: 'FISCAL_PROFILE_INVALID',
        fields: [
          { field: 'legalName', reason: 'TEXT_INVALID' },
          { field: 'addressStreet', reason: 'TEXT_INVALID' },
        ],
      });

      await profiles.updateProfile(owner, { state: 'RJ' });
      const municipio = await refusal(
        profiles.updateProfile(owner, { cityIbgeCode: '3550308' }),
      );
      expect(municipio).toEqual({
        status: 400,
        code: 'FISCAL_PROFILE_INVALID',
        fields: [{ field: 'cityIbgeCode', reason: 'CITY_STATE_MISMATCH' }],
      });

      const item = await refusal(
        profiles.updateProfile(owner, { serviceFeeMode: 'ITEM' }),
      );
      expect(item.fields).toEqual([
        { field: 'serviceFeeMode', reason: 'LINE_CODES_REQUIRED' },
      ]);

      // A nota ligada (o que so o F6 grava): o emitente nao fica pela metade.
      await prisma.branchFiscalProfile.update({
        where: { tenantId_branchId: { tenantId, branchId: f.branchId } },
        data: { ...EMITENTE, issuanceEnabledAt: new Date() },
      });
      const pelaMetade = await refusal(
        profiles.updateProfile(owner, { legalName: null }),
      );
      expect(pelaMetade).toEqual({
        status: 409,
        code: 'FISCAL_ENABLED_PROFILE_LOCKED',
        fields: ['legalName'],
      });
      const outroCnpj = await refusal(
        profiles.updateProfile(owner, { cnpj: '12ABC34501DE35' }),
      );
      expect(outroCnpj.fields).toEqual(['cnpj']);

      // D9: o ambiente da SEFAZ e a serie da nota ligada sao do assistente do
      // F6. Nem com o teto aberto para producao este PUT promove a filial...
      const producaoAberta = services({
        NFCE_ISSUANCE_ENABLED: 'true',
        NFCE_ISSUANCE_ENV: 'production',
        NFCE_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
      });
      expect(
        await refusal(
          producaoAberta.profiles.updateProfile(owner, {
            sefazEnvironment: 'PRODUCAO',
          }),
        ),
      ).toEqual({
        status: 409,
        code: 'FISCAL_ENABLED_PROFILE_LOCKED',
        fields: ['sefazEnvironment'],
      });
      const serie = await refusal(
        profiles.updateProfile(owner, { nfceSeries: 2 }),
      );
      expect(serie.fields).toEqual(['nfceSeries']);
      // O regime e a IE sao o cadastro da empresa na Focus: trocar com a nota
      // ligada deixaria a Focus no regime antigo e o CSOSN gravado sem valer.
      for (const [campo, troca] of [
        ['taxRegime', { taxRegime: 3 }],
        ['stateRegistration', { stateRegistration: '987654321000' }],
      ] as const) {
        expect(
          await refusal(profiles.updateProfile(owner, { ...troca })),
        ).toEqual({
          status: 409,
          code: 'FISCAL_ENABLED_PROFILE_LOCKED',
          fields: [campo],
        });
      }
      await expect(
        prisma.branchFiscalProfile.findUniqueOrThrow({
          where: { tenantId_branchId: { tenantId, branchId: f.branchId } },
          select: { taxRegime: true, stateRegistration: true },
        }),
      ).resolves.toEqual({
        taxRegime: EMITENTE_PUT.taxRegime,
        stateRegistration: EMITENTE_PUT.stateRegistration,
      });
      // ...nem leva a filial de producao de volta para notas sem valor fiscal.
      await prisma.branchFiscalProfile.update({
        where: { tenantId_branchId: { tenantId, branchId: f.branchId } },
        data: { sefazEnvironment: 'PRODUCAO' },
      });
      const rebaixar = await refusal(
        profiles.updateProfile(owner, { sefazEnvironment: 'HOMOLOGACAO' }),
      );
      expect(rebaixar.fields).toEqual(['sefazEnvironment']);
      await expect(
        prisma.branchFiscalProfile.findUniqueOrThrow({
          where: { tenantId_branchId: { tenantId, branchId: f.branchId } },
          select: { sefazEnvironment: true, nfceSeries: true },
        }),
      ).resolves.toEqual({ sefazEnvironment: 'PRODUCAO', nfceSeries: 1 });

      // O resto continua editavel com a nota ligada, mesmo reenviando o
      // formulario inteiro com o ambiente, a serie, o regime e a IE que ja
      // estao gravados.
      await expect(
        profiles.updateProfile(owner, {
          ...EMITENTE_PUT,
          tradeName: 'Cantina',
          sefazEnvironment: 'PRODUCAO',
          nfceSeries: 1,
        }),
      ).resolves.toMatchObject({ tradeName: 'Cantina' });
    },
  );

  ti(
    '[F1-ISOLAMENTO] nenhum tenant e nenhuma filial le ou grava o codigo de outro',
    async () => {
      const { codes } = services();
      await codes.putCategoryCodes(
        actor(tenantId, f.branchId),
        f.bebidasId,
        BEBIDAS,
      );

      const outraFilial = actor(tenantId, f.otherBranchId);
      expect(
        await refusal(
          codes.putCategoryCodes(outraFilial, f.bebidasId, BEBIDAS),
        ),
      ).toEqual({ status: 404, code: 'FISCAL_CATEGORY_NOT_FOUND' });
      expect(
        await refusal(codes.getProductCodes(outraFilial, f.aguaId)),
      ).toEqual({ status: 404, code: 'FISCAL_PRODUCT_NOT_FOUND' });
      expect(
        await refusal(
          codes.putProductCodes(outraFilial, f.aguaId, { ncm: '22011000' }),
        ),
      ).toEqual({ status: 404, code: 'FISCAL_PRODUCT_NOT_FOUND' });
      const listaDaOutraFilial = await codes.listCodes(outraFilial);
      expect(
        listaDaOutraFilial.categories.map((row) => row.categoryId),
      ).toEqual([f.otherBranchCategoryId]);

      await harness.runInTenant(otherTenantId, async () => {
        const intruso = actor(otherTenantId, f.otherTenantBranchId);
        expect(
          await refusal(codes.putCategoryCodes(intruso, f.bebidasId, BEBIDAS)),
        ).toEqual({ status: 404, code: 'FISCAL_CATEGORY_NOT_FOUND' });
        expect(
          await refusal(codes.clearProductCodes(intruso, f.aguaId)),
        ).toEqual({ status: 404, code: 'FISCAL_PRODUCT_NOT_FOUND' });
        const lista = await codes.listCodes(intruso);
        expect(lista.products.map((row) => row.productId)).toEqual([
          f.otherTenantProductId,
        ]);
        expect(lista.categories.every((row) => row.codes === null)).toBe(true);
      });

      // So a linha do dono existe.
      await expect(
        prisma.categoryFiscalCode.findMany({
          where: { tenantId },
          select: { branchId: true, categoryId: true },
        }),
      ).resolves.toEqual([{ branchId: f.branchId, categoryId: f.bebidasId }]);
    },
  );

  ti(
    '[FISCAL-TAX] parametros persistidos por tela e CSV chegam a heranca, prontidao e calculo sem atravessar filiais',
    async () => {
      const { codes, profiles, readiness } = services();
      const owner = actor(tenantId, f.branchId);
      await profiles.updateProfile(owner, { ...EMITENTE_PUT, taxRegime: 3 });
      const parameters = {
        ...PRATOS,
        csosn: null,
        cstIcms: '00',
        icmsRate: '18,5',
        fcpRate: '0',
        pisCst: '01',
        pisRate: '1,65',
        cofinsCst: '01',
        cofinsRate: '7,6',
        pisCofinsBaseMode: 'NET_OF_ICMS',
        cClassTrib: '200047',
        cstIbsCbs: '200',
        ibsUfRate: '0,1',
        ibsMunRate: '0',
        cbsRate: '0,9',
        ibsReduction: '40',
        cbsReduction: '40',
      };
      await codes.putCategoryCodes(owner, f.pratosId, parameters);
      const row = await prisma.categoryFiscalCode.findFirstOrThrow({
        where: { tenantId, categoryId: f.pratosId },
      });
      expect(row).toMatchObject({
        icmsRate: '18.5000',
        fcpRate: '0.0000',
        ibsReduction: '40.0000',
        pisCofinsBaseMode: 'NET_OF_ICMS',
      });
      const inherited = await codes.getProductCodes(owner, f.parmegianaId);
      expect(inherited).toMatchObject({
        taxIssues: [],
        effective: { icmsRate: '18.5000', cbsRate: '0.9000' },
      });
      expect(inherited.inherited).toEqual(
        expect.arrayContaining(['icmsRate', 'pisCst', 'cbsRate']),
      );

      await codes.putProductCodes(owner, f.parmegianaId, { icmsRate: '0' });
      expect(
        (await codes.getProductCodes(owner, f.parmegianaId)).effective.icmsRate,
      ).toBe('0.0000');
      // Partial CSV changes only present columns, retaining tax classification/rates elsewhere.
      await codes.importCodes(owner, {
        csv: 'TIPO;CATEGORIA;ICMS_ALIQUOTA;FCP_ALIQUOTA\nCATEGORIA;Pratos;19;0\n',
      });
      expect(
        (await codes.getProductCodes(owner, f.sucoPratosId)).effective,
      ).toMatchObject({
        icmsRate: '19.0000',
        pisRate: '1.6500',
        cbsReduction: '40.0000',
      });
      await codes.importCodes(owner, {
        csv: 'TIPO;PRODUTO;ICMS_ALIQUOTA\nPRODUTO;Parmegiana;\n',
      });
      expect(
        (await codes.getProductCodes(owner, f.parmegianaId)).effective.icmsRate,
      ).toBe('19.0000');
      await codes.importCodes(owner, {
        csv: 'TIPO;CATEGORIA;CBS_ALIQUOTA\nCATEGORIA;Pratos;\n',
      });
      expect(
        (await readiness.readiness(owner, new Date('2026-10-21T12:00:00Z')))
          .blockers,
      ).toContainEqual(
        expect.objectContaining({
          code: 'TAX_CONFIGURATION_INVALID',
          products: expect.arrayContaining([
            expect.objectContaining({
              productId: f.parmegianaId,
              issues: expect.arrayContaining([
                { field: 'cbsRate', reason: 'TAX_PARAMETER_REQUIRED' },
              ]),
            }),
          ]),
        }),
      );
      await expect(
        codes.putCategoryCodes(actor(tenantId, f.otherBranchId), f.pratosId, {
          icmsRate: '0',
        }),
      ).rejects.toBeInstanceOf(HttpException);
      await harness.runInTenant(otherTenantId, async () => {
        await expect(
          codes.putCategoryCodes(
            actor(otherTenantId, f.otherTenantBranchId),
            f.pratosId,
            { icmsRate: '0' },
          ),
        ).rejects.toBeInstanceOf(HttpException);
      });
      expect(
        (
          await prisma.categoryFiscalCode.findFirstOrThrow({
            where: { tenantId, categoryId: f.pratosId },
          })
        ).icmsRate,
      ).toBe('19.0000');
      await expect(
        prisma.categoryFiscalCode.count({
          where: { tenantId, branchId: f.otherBranchId },
        }),
      ).resolves.toBe(0);
    },
  );

  ti(
    '[F1-HERANCA] o produto herda campo a campo e limpar a excecao volta a herdar',
    async () => {
      const { codes } = services();
      const owner = actor(tenantId, f.branchId);
      const categoria = await codes.putCategoryCodes(
        owner,
        f.bebidasId,
        BEBIDAS,
      );
      expect(categoria).toMatchObject({
        action: 'CREATE',
        source: 'MANUAL',
        toConfirm: false,
        codes: {
          ncm: '22021000',
          cfop: '5405',
          csosn: '500',
          origin: 0,
          unit: 'UN',
        },
      });

      const herdado = await codes.getProductCodes(owner, f.aguaId);
      expect(herdado).toMatchObject({
        own: null,
        effective: { ncm: '22021000', cfop: '5405', csosn: '500', gtin: null },
        inherited: ['ncm', 'cfop', 'csosn', 'origin', 'unit'],
        missing: [],
      });

      const excecao = await codes.putProductCodes(owner, f.aguaId, {
        ncm: '2201.10.00',
        gtin: '7891000100103',
      });
      expect(excecao).toMatchObject({
        action: 'CREATE',
        own: { ncm: '22011000', cfop: null, gtin: '7891000100103' },
        effective: { ncm: '22011000', cfop: '5405', gtin: '7891000100103' },
        inherited: ['cfop', 'csosn', 'origin', 'unit'],
      });

      // A categoria muda, o produto acompanha no que herda e mantem a excecao.
      await codes.putCategoryCodes(owner, f.bebidasId, {
        ...BEBIDAS,
        cfop: '5102',
      });
      await expect(
        codes.getProductCodes(owner, f.aguaId),
      ).resolves.toMatchObject({
        effective: { ncm: '22011000', cfop: '5102' },
      });

      const limpo = await codes.clearProductCodes(owner, f.aguaId);
      expect(limpo).toMatchObject({
        action: 'CLEAR',
        own: null,
        effective: { ncm: '22021000', cfop: '5102', gtin: null },
      });
      // Limpar de novo nao muda nada nem escreve trilha.
      await expect(
        codes.clearProductCodes(owner, f.aguaId),
      ).resolves.toMatchObject({ action: 'UNCHANGED' });
      expect(await auditActions()).toEqual([
        'fiscal.category_codes.updated',
        'fiscal.product_codes.updated',
        'fiscal.category_codes.updated',
        'fiscal.product_codes.cleared',
      ]);
      // O realtime dos codigos vai para quem le o cardapio, sem prefixo "fiscal.".
      expect(sent.map((item) => item.event)).toEqual([
        'category.fiscal_codes_updated',
        'product.fiscal_codes_updated',
        'category.fiscal_codes_updated',
        'product.fiscal_codes_updated',
      ]);
      expect(new Set(sent.flatMap((item) => item.rooms))).toEqual(
        new Set([
          `tenant:${tenantId}:branch:${f.branchId}:permission:product.view`,
        ]),
      );

      // Formato errado e recusado por campo, sem gravar.
      const errado = await refusal(
        codes.putCategoryCodes(owner, f.pratosId, {
          ncm: '2106909',
          cfop: '6102',
        }),
      );
      expect(errado).toEqual({
        status: 400,
        code: 'FISCAL_CODES_INVALID',
        fields: [
          { field: 'ncm', reason: 'NCM_FORMAT' },
          { field: 'cfop', reason: 'CFOP_NOT_INTERNAL_SALE' },
        ],
      });
    },
  );

  ti(
    '[F1-PRONTIDAO] lista o que falta, e de quem, ate so sobrar o que e do F6 e do MaWall',
    async () => {
      const { codes, profiles, readiness } = services();
      const owner = actor(tenantId, f.branchId);
      // O cadastro deste cenario usa a matriz de 2026, inclusive ao testar
      // o vencimento do certificado; nao depende do dia em que o gate roda.
      const now = new Date('2026-10-23T12:00:00Z');

      const inicio = await readiness.readiness(owner, now);
      expect(inicio.state).toBe('NOT_ENABLED');
      expect(inicio.cadastroComplete).toBe(false);
      expect(inicio.blockers.map((blocker) => blocker.code)).toEqual([
        'PROFILE_INCOMPLETE',
        'PRODUCTS_WITHOUT_CODES',
        'TAX_ISSUANCE_CONTEXT_INVALID',
        'CERTIFICATE_MISSING',
        'PROVIDER_COMPANY_MISSING',
        'GLOBAL_CEILING_CLOSED',
      ]);
      expect(inicio.profile.missingFields).toContain('state');
      expect(inicio.taxRules).toMatchObject({
        emissionDate: null,
        status: 'BLOCKED',
        blockers: [{ reason: 'TAX_ISSUANCE_CONTEXT_INVALID', owner: 'MAWALL' }],
      });
      // Cinco ativos: o inativo nunca entra na conta.
      expect(inicio.products).toMatchObject({
        active: 5,
        covered: 0,
        missingCount: 5,
      });
      const semCategoria = inicio.products.missing.find(
        (item) => item.productId === f.semCategoriaId,
      );
      expect(semCategoria).toMatchObject({
        reason: 'NO_CATEGORY',
        categoryName: null,
      });
      expect(
        inicio.products.missing.some((item) => item.productId === f.inativoId),
      ).toBe(false);

      // Sem UF nao se presume data civil nem matriz tributaria. Preencher
      // so a UF resolve o contexto, mas preserva as pendencias do emitente.
      await profiles.updateProfile(owner, { state: 'SP' });
      const perfilParcial = await readiness.readiness(owner, now);
      expect(perfilParcial.state).toBe('NOT_ENABLED');
      expect(perfilParcial.cadastroComplete).toBe(false);
      const camposRestantes = inicio.profile.missingFields.filter(
        (field) => field !== 'state',
      );
      expect(perfilParcial.profile.missingFields).toEqual(camposRestantes);
      expect(perfilParcial.blockers).toEqual([
        {
          code: 'PROFILE_INCOMPLETE',
          owner: 'BRANCH',
          fields: camposRestantes,
        },
        { code: 'PRODUCTS_WITHOUT_CODES', owner: 'BRANCH', count: 5 },
        { code: 'CERTIFICATE_MISSING', owner: 'BRANCH' },
        { code: 'PROVIDER_COMPANY_MISSING', owner: 'BRANCH' },
        { code: 'GLOBAL_CEILING_CLOSED', owner: 'MAWALL' },
      ]);
      expect(perfilParcial.taxRules).toMatchObject({
        periodId: 'RTC_2026',
        emissionDate: '2026-10-23',
        status: 'UPDATE_DUE',
        blockers: [],
      });

      await codes.putCategoryCodes(owner, f.bebidasId, BEBIDAS);
      await codes.putCategoryCodes(owner, f.pratosId, PRATOS);
      const meio = await readiness.readiness(owner, now);
      expect(meio.products.missing.map((item) => item.productId)).toEqual([
        f.semCategoriaId,
      ]);

      await codes.putProductCodes(owner, f.semCategoriaId, PRATOS);
      await profiles.updateProfile(owner, EMITENTE_PUT);
      const cadastro = await readiness.readiness(owner, now);
      expect(cadastro.cadastroComplete).toBe(true);
      expect(cadastro.blockers).toEqual([
        { code: 'CERTIFICATE_MISSING', owner: 'BRANCH' },
        { code: 'PROVIDER_COMPANY_MISSING', owner: 'BRANCH' },
        { code: 'GLOBAL_CEILING_CLOSED', owner: 'MAWALL' },
      ]);

      // Regime normal: o mesmo cardapio passa a precisar de CST e de IBS/CBS.
      await profiles.updateProfile(owner, { taxRegime: 3 });
      const normal = await readiness.readiness(owner, now);
      expect(normal.cadastroComplete).toBe(false);
      expect(normal.products.missing[0]?.missingFields).toEqual([
        'cstIcms',
        'cClassTrib',
        'cstIbsCbs',
      ]);

      // Simples com excesso de sublimite (CRT 2): ICMS pelo regime normal, com
      // CST no lugar do CSOSN; IBS/CBS so em 2027, como no Simples.
      await profiles.updateProfile(owner, { taxRegime: 2 });
      const sublimite = await readiness.readiness(owner, now);
      expect(sublimite.cadastroComplete).toBe(false);
      expect(sublimite.products.missingCount).toBe(5);
      expect(
        new Set(
          sublimite.products.missing.map((item) => item.missingFields.join()),
        ),
      ).toEqual(new Set(['cstIcms']));

      await profiles.updateProfile(owner, { taxRegime: 1 });

      // A taxa de servico como ITEM: a linha precisa dos mesmos codigos que o
      // produto, pelo regime; um codigo qualquer nao basta.
      await profiles.updateProfile(owner, {
        serviceFeeMode: 'ITEM',
        nonProductLineCodes: { SERVICE_FEE: { cfop: '5102' } },
      });
      const taxa = await readiness.readiness(owner, now);
      expect(taxa.cadastroComplete).toBe(false);
      expect(taxa.blockers).toContainEqual({
        code: 'NON_PRODUCT_LINE_CODES_MISSING',
        owner: 'BRANCH',
        lines: [
          {
            line: 'SERVICE_FEE',
            missingFields: ['ncm', 'csosn', 'origin', 'unit'],
          },
        ],
      });
      await profiles.updateProfile(owner, {
        nonProductLineCodes: { SERVICE_FEE: PRATOS },
      });
      await expect(readiness.readiness(owner, now)).resolves.toMatchObject({
        cadastroComplete: true,
      });

      // A sugestao do MaWall que o contador nao confirmou (D7): conta cada
      // linha a confirmar uma vez, e os produtos afetados a parte. A categoria
      // inativa e sem produto nao conta em nenhum dos dois numeros.
      const sugerida = {
        source: 'SUGGESTED',
        confirmedAt: null,
        confirmedBy: null,
      };
      await prisma.categoryFiscalCode.updateMany({
        where: { tenantId, categoryId: f.bebidasId },
        data: sugerida,
      });
      await prisma.productFiscalCode.updateMany({
        where: { tenantId, productId: f.semCategoriaId },
        data: sugerida,
      });
      const antiga = await prisma.category.create({
        data: {
          tenantId,
          branchId: f.branchId,
          name: 'Antiga',
          isActive: false,
        },
      });
      await prisma.categoryFiscalCode.create({
        data: {
          tenantId,
          branchId: f.branchId,
          categoryId: antiga.id,
          ...PRATOS,
          ...sugerida,
        },
      });
      const aConfirmar = await readiness.readiness(owner, now);
      expect(aConfirmar.blockers).toContainEqual({
        code: 'CODES_TO_CONFIRM',
        owner: 'BRANCH',
        count: 2,
        categories: 1,
        products: 1,
        // Agua e suco herdam da Bebidas; o couvert tem a propria sugestao.
        affectedProducts: 3,
      });
      expect(aConfirmar.categories.toConfirm).toBe(1);
      // Gravar pela tela confirma a sugestao e tira o bloqueio.
      await codes.putCategoryCodes(owner, f.bebidasId, BEBIDAS);
      await codes.putProductCodes(owner, f.semCategoriaId, PRATOS);
      await expect(readiness.readiness(owner, now)).resolves.toMatchObject({
        cadastroComplete: true,
        categories: { toConfirm: 0 },
      });

      // Com o F6 feito e o teto aberto, so entao fica pronta para ligar.
      await prisma.branchFiscalProfile.update({
        where: { tenantId_branchId: { tenantId, branchId: f.branchId } },
        data: {
          issuerCompanyRef: '424242',
          certificateValidUntil: new Date(now.getTime() + 86_400_000),
          certificateFingerprint: 'a'.repeat(64),
        },
      });
      const teto = {
        NFCE_ISSUANCE_ENABLED: 'true',
        NFCE_ISSUANCE_ENV: 'homologation',
        NFCE_CERTIFICATION_STATE: 'HOMOLOGATION_CERTIFIED',
      };
      // A empresa existe na Focus, mas sem o token dela nas variaveis nada
      // sairia: a pendencia e da equipe do MaWall, com o nome da variavel.
      await expect(
        services(teto).readiness.readiness(owner, now),
      ).resolves.toMatchObject({
        state: 'NOT_ENABLED',
        blockers: [
          {
            code: 'PROVIDER_TOKEN_MISSING',
            owner: 'MAWALL',
            variable: 'FOCUS_NFE_TOKEN_HOMOLOGACAO_424242',
          },
        ],
      });
      const aberto = services({
        ...teto,
        FOCUS_NFE_TOKEN_HOMOLOGACAO_424242: 'tokendeteste0000emissao',
      });
      await expect(
        aberto.readiness.readiness(owner, now),
      ).resolves.toMatchObject({
        state: 'READY_TO_ENABLE',
        blockers: [],
      });
      // Certificado vencido volta a travar.
      await expect(
        aberto.readiness.readiness(
          owner,
          new Date(now.getTime() + 2 * 86_400_000),
        ),
      ).resolves.toMatchObject({
        state: 'NOT_ENABLED',
        blockers: [{ code: 'CERTIFICATE_EXPIRED', owner: 'BRANCH' }],
      });
    },
  );

  ti(
    '[F6-CAS] mudar para producao durante a prontidao nao pula a prova de homologacao',
    async () => {
      const env = {
        NFCE_ISSUANCE_ENABLED: 'true',
        NFCE_ISSUANCE_ENV: 'production',
        NFCE_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
        FOCUS_NFE_TOKEN_HOMOLOGACAO_424242: 'tokendeteste0000emissao',
        FOCUS_NFE_TOKEN_PRODUCAO_424242: 'tokendeteste0000producao',
      };
      const { profiles, codes, readiness } = services(env);
      const owner = actor(tenantId, f.branchId);
      await profiles.updateProfile(owner, EMITENTE_PUT);
      await codes.putCategoryCodes(owner, f.bebidasId, BEBIDAS);
      await codes.putCategoryCodes(owner, f.pratosId, PRATOS);
      await codes.putProductCodes(owner, f.semCategoriaId, PRATOS);
      await prisma.branchFiscalProfile.update({
        where: { tenantId_branchId: { tenantId, branchId: f.branchId } },
        data: {
          issuerCompanyRef: '424242',
          certificateValidUntil: new Date(Date.now() + 86_400_000),
          certificateFingerprint: 'a'.repeat(64),
        },
      });
      const read = readiness.readiness.bind(readiness);
      expect(await read(owner)).toMatchObject({ state: 'READY_TO_ENABLE' });
      const activation = new FiscalActivationService(
        prisma,
        new AuditLogService(prisma),
        readiness,
        {} as never,
        {} as never,
        configService(env),
      );
      const spy = jest
        .spyOn(readiness, 'readiness')
        .mockImplementationOnce(async (user, now) => {
          const evaluated = await read(user, now);
          await profiles.updateProfile(owner, { sefazEnvironment: 'PRODUCAO' });
          return evaluated;
        });
      try {
        await expect(activation.enable(owner)).rejects.toMatchObject({
          response: { code: 'FISCAL_NOT_READY' },
        });
      } finally {
        spy.mockRestore();
      }
      const stored = await prisma.branchFiscalProfile.findUniqueOrThrow({
        where: { tenantId_branchId: { tenantId, branchId: f.branchId } },
      });
      expect(stored).toMatchObject({
        sefazEnvironment: 'PRODUCAO',
        issuanceEnabledAt: null,
      });
      expect(await auditActions()).not.toContain(
        'settings.fiscal.issuance.enabled',
      );
      expect((await read(owner)).blockers).toContainEqual({
        code: 'HOMOLOGATION_REQUIRED',
        owner: 'BRANCH',
      });
      await expect(activation.enable(owner)).rejects.toMatchObject({
        response: { code: 'FISCAL_NOT_READY' },
      });
      await profiles.updateProfile(owner, { sefazEnvironment: 'HOMOLOGACAO' });
      await expect(activation.enable(owner)).resolves.toMatchObject({
        state: 'ENABLED',
      });
    },
  );

  ti(
    '[F1-CSV] a previa mostra o plano sem gravar; a importacao grava exatamente o plano',
    async () => {
      const { codes } = services();
      const owner = actor(tenantId, f.branchId);
      const csv = csvValido();

      const previa = await codes.previewImport(owner, { csv });
      expect(previa).toMatchObject({
        applied: false,
        importable: true,
        errorCount: 0,
        rowCount: 4,
        summary: {
          categories: { CREATE: 2, UPDATE: 0, CLEAR: 0, UNCHANGED: 0 },
          products: { CREATE: 2, UPDATE: 0, CLEAR: 0, UNCHANGED: 0 },
        },
      });
      await expect(
        prisma.categoryFiscalCode.count({ where: { tenantId } }),
      ).resolves.toBe(0);

      const importado = await codes.importCodes(owner, {
        csv,
        expectedSha256: previa.sha256,
      });
      expect(importado).toMatchObject({
        applied: true,
        sha256: previa.sha256,
        summary: previa.summary,
      });
      const bebidas = await prisma.categoryFiscalCode.findFirstOrThrow({
        where: { tenantId, categoryId: f.bebidasId },
      });
      expect(bebidas).toMatchObject({
        ncm: '22021000',
        cfop: '5405',
        csosn: '500',
        origin: 0,
        unit: 'UN',
        source: 'CSV_IMPORT',
        confirmedBy: owner.sub,
      });
      // O suco foi casado pela categoria (ha dois "Suco de laranja").
      const suco = await codes.getProductCodes(owner, f.sucoBebidasId);
      expect(suco).toMatchObject({
        own: { ncm: '20091200', source: 'CSV_IMPORT' },
        effective: { ncm: '20091200', cfop: '5405' },
      });
      await expect(
        codes.getProductCodes(owner, f.sucoPratosId),
      ).resolves.toMatchObject({ own: null });
      // A agua foi casada pelo SKU, com o zero a esquerda devolvido.
      await expect(
        codes.getProductCodes(owner, f.aguaId),
      ).resolves.toMatchObject({
        own: { ncm: '02011000', gtin: '7891000100103' },
      });

      const trilha = await prisma.auditLog.findMany({
        where: { tenantId, action: 'fiscal.codes.imported' },
      });
      expect(trilha).toHaveLength(1);
      expect(trilha[0]?.entityId).toBe(previa.sha256);
      expect(sent.map((item) => item.event)).toEqual([
        'category.fiscal_codes_updated',
        'product.fiscal_codes_updated',
      ]);
    },
  );

  ti(
    '[F1-CSV] o arquivo invalido nao grava nada e diz a linha e o motivo',
    async () => {
      const { codes } = services();
      const owner = actor(tenantId, f.branchId);
      const csv = [
        'TIPO;CATEGORIA;PRODUTO;SKU;NCM;CFOP',
        'CATEGORIA;Bebidas;;;22021000;5405',
        'CATEGORIA;Sobremesas;;;21069090;5102',
        'PRODUTO;;Suco de laranja;;20091200;',
        'PRODUTO;;Agua com gas;;2201100;6102',
        'PRODUTO;;Produto que nao existe;;22011000;',
        'CATEGORIA;bebidas;;;22021000;5102',
        '',
      ].join('\r\n');

      const previa = await codes.previewImport(owner, { csv });
      expect(previa.importable).toBe(false);
      expect(previa.firstErrorLine).toBe(3);
      expect(previa.errors).toEqual([
        { line: 3, code: 'CSV_CATEGORY_NOT_FOUND', column: 'CATEGORIA' },
        { line: 4, code: 'CSV_PRODUCT_AMBIGUOUS', column: 'PRODUTO' },
        {
          line: 5,
          code: 'CSV_FIELD_INVALID',
          column: 'CFOP',
          field: 'cfop',
          reason: 'CFOP_NOT_INTERNAL_SALE',
        },
        { line: 6, code: 'CSV_PRODUCT_NOT_FOUND', column: 'PRODUTO' },
        { line: 7, code: 'CSV_DUPLICATE_TARGET' },
      ]);

      const recusa = await refusal(codes.importCodes(owner, { csv }));
      expect(recusa).toMatchObject({
        status: 400,
        code: 'FISCAL_CSV_INVALID',
        line: 3,
        errorCount: 5,
      });
      // Tudo ou nada: nem a linha 2, que era valida, foi gravada.
      await expect(
        prisma.categoryFiscalCode.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      expect(await auditActions()).toEqual([]);
      expect(sent).toEqual([]);

      const semTipo = await refusal(
        codes.importCodes(owner, { csv: 'CATEGORIA;NCM\nBebidas;22021000\n' }),
      );
      expect(semTipo).toMatchObject({
        code: 'FISCAL_CSV_INVALID',
        line: 1,
        errors: [{ line: 1, code: 'CSV_TYPE_COLUMN_MISSING' }],
      });
    },
  );

  ti(
    '[F1-CSV] a coluna Codigo do contador nao recusa o produto que casa pelo nome',
    async () => {
      const { codes } = services();
      const owner = actor(tenantId, f.branchId);
      // "Codigo" na planilha do contador e o codigo interno DELE: nenhum
      // produto do MaWall tem esse SKU, e o PRODUTO casa sozinho.
      const csv = [
        'Tipo;Categoria;Produto;Codigo;NCM',
        'PRODUTO;Pratos;Parmegiana;CTB-0042;21069090',
        'PRODUTO;Bebidas;Suco de laranja;CTB-0043;20091200',
        // O SKU que casa, com o nome do mesmo produto (sem acento e caixa).
        'PRODUTO;;\u00c1GUA com g\u00e1s;ag-1;22011000',
        '',
      ].join('\r\n');

      const previa = await codes.previewImport(owner, { csv });
      expect(previa.errors).toEqual([]);
      expect(previa.importable).toBe(true);
      expect(previa.items.map((item) => [item.line, item.id])).toEqual([
        [2, f.parmegianaId],
        [3, f.sucoBebidasId],
        [4, f.aguaId],
      ]);
      await codes.importCodes(owner, { csv, expectedSha256: previa.sha256 });
      const ncm = async (productId: string) =>
        (await codes.getProductCodes(owner, productId)).own?.ncm ?? null;
      expect([
        await ncm(f.parmegianaId),
        await ncm(f.sucoBebidasId),
        await ncm(f.sucoPratosId),
        await ncm(f.aguaId),
      ]).toEqual(['21069090', '20091200', null, '22011000']);

      // Sem casar por nenhum dos dois, a recusa aponta a coluna que decidiu:
      // o PRODUTO quando veio, o SKU quando so ele veio.
      const semCasar = await codes.previewImport(owner, {
        csv: [
          'TIPO;CATEGORIA;PRODUTO;SKU;NCM',
          'PRODUTO;;Produto que nao existe;CTB-1;22011000',
          'PRODUTO;;;CTB-2;22011000',
          '',
        ].join('\n'),
      });
      expect(semCasar.errors).toEqual([
        { line: 2, code: 'CSV_PRODUCT_NOT_FOUND', column: 'PRODUTO' },
        { line: 3, code: 'CSV_PRODUCT_NOT_FOUND', column: 'SKU' },
      ]);
    },
  );

  ti(
    '[F1-CSV] a linha que contradiz o produto casado e recusada, e nada e gravado',
    async () => {
      const { codes } = services();
      const owner = actor(tenantId, f.branchId);
      // A planilha numerada 1..N do contador contra o SKU de outro produto:
      // gravar o NCM do suco na agua seria codigo fiscal errado, em silencio.
      const csv = [
        'TIPO;CATEGORIA;PRODUTO;SKU;NCM',
        'PRODUTO;;Agua mineral;ag-1;22029900',
        // A agua e de Bebidas: a categoria da linha nao confere.
        'PRODUTO;Pratos;Agua com gas;;22029900',
        'PRODUTO;Pratos;;AG-1;22029900',
        // Os dois sucos existem, nenhum em Sobremesas.
        'PRODUTO;Sobremesas;Suco de laranja;;20091200',
        // O couvert nao tem categoria nenhuma.
        'PRODUTO;Pratos;Couvert;;21069090',
        // A que confere continua casando, e desempata os homonimos.
        'PRODUTO;Pratos;Suco de laranja;;20091200',
        '',
      ].join('\n');

      const previa = await codes.previewImport(owner, { csv });
      expect(previa.importable).toBe(false);
      expect(previa.errors).toEqual([
        { line: 2, code: 'CSV_PRODUCT_MISMATCH', column: 'SKU' },
        { line: 3, code: 'CSV_CATEGORY_MISMATCH', column: 'CATEGORIA' },
        { line: 4, code: 'CSV_CATEGORY_MISMATCH', column: 'CATEGORIA' },
        { line: 5, code: 'CSV_CATEGORY_MISMATCH', column: 'CATEGORIA' },
        { line: 6, code: 'CSV_CATEGORY_MISMATCH', column: 'CATEGORIA' },
      ]);
      expect(previa.items.map((item) => [item.line, item.id])).toEqual([
        [7, f.sucoPratosId],
      ]);

      expect(await refusal(codes.importCodes(owner, { csv }))).toMatchObject({
        status: 400,
        code: 'FISCAL_CSV_INVALID',
        line: 2,
        errorCount: 5,
      });
      await expect(
        prisma.productFiscalCode.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      expect(await auditActions()).toEqual([]);
    },
  );

  ti(
    '[F1-CSV] a gravacao em lote atualiza e limpa campo a campo, como a tela',
    async () => {
      const { codes } = services();
      const owner = actor(tenantId, f.branchId);
      await codes.importCodes(owner, { csv: csvValido() });
      const antes = await prisma.productFiscalCode.findFirstOrThrow({
        where: { tenantId, productId: f.aguaId },
      });
      const segundo = await codes.importCodes(owner, {
        csv: [
          'TIPO;CATEGORIA;PRODUTO;SKU;NCM;CFOP;CSOSN;ORIGEM;UNIDADE;GTIN',
          // Muda origem e unidade, mantem o resto.
          'CATEGORIA;Bebidas;;;22021000;5405;500;2;KG;',
          // Tudo vazio: limpa a categoria (ainda nao informada).
          'CATEGORIA;Pratos;;;;;;;;',
          // Tudo vazio no produto: volta a herdar tudo.
          'PRODUTO;Bebidas;Suco de laranja;;;;;;;',
          // Muda o NCM e a origem; o GTIN igual fica.
          'PRODUTO;;;ag-1;22011000;;;1;;7891000100103',
          '',
        ].join('\n'),
      });
      expect(segundo.summary).toEqual({
        categories: { CREATE: 0, UPDATE: 1, CLEAR: 1, UNCHANGED: 0 },
        products: { CREATE: 0, UPDATE: 1, CLEAR: 1, UNCHANGED: 0 },
      });
      expect(
        await prisma.categoryFiscalCode.findMany({
          where: { tenantId },
          select: { categoryId: true, ncm: true, origin: true, unit: true },
        }),
      ).toEqual([
        { categoryId: f.bebidasId, ncm: '22021000', origin: 2, unit: 'KG' },
      ]);
      const agua = await prisma.productFiscalCode.findFirstOrThrow({
        where: { tenantId, productId: f.aguaId },
      });
      expect(agua).toMatchObject({
        id: antes.id,
        ncm: '22011000',
        origin: 1,
        cfop: null,
        gtin: '7891000100103',
        source: 'CSV_IMPORT',
        confirmedBy: owner.sub,
        createdAt: antes.createdAt,
      });
      expect(agua.updatedAt.getTime()).toBeGreaterThan(
        antes.updatedAt.getTime(),
      );
      await expect(
        codes.getProductCodes(owner, f.sucoBebidasId),
      ).resolves.toMatchObject({
        own: null,
        effective: { ncm: '22021000', origin: 2, unit: 'KG' },
      });
      // A outra filial e o outro tenant nao sao tocados pelo lote.
      await expect(
        prisma.productFiscalCode.count({
          where: { tenantId, branchId: { not: f.branchId } },
        }),
      ).resolves.toBe(0);

      // A trilha guarda cada mudanca com o valor anterior: o arquivo nao fica
      // guardado, e e a trilha que diz o que a linha vazia apagou.
      const trilha = await prisma.auditLog.findMany({
        where: { tenantId, action: 'fiscal.codes.imported' },
        orderBy: { createdAt: 'asc' },
        select: { metadata: true },
      });
      expect(trilha).toHaveLength(2);
      const segunda = trilha[1]?.metadata as {
        page: number;
        pages: number;
        items: unknown[];
      };
      expect(segunda).toMatchObject({ page: 1, pages: 1 });
      expect(segunda.items).toEqual([
        {
          kind: 'CATEGORY',
          id: f.bebidasId,
          action: 'UPDATE',
          changedFields: ['origin', 'unit'],
          before: { origin: 0, unit: 'UN' },
          after: { origin: 2, unit: 'KG' },
        },
        {
          kind: 'CATEGORY',
          id: f.pratosId,
          action: 'CLEAR',
          changedFields: ['ncm', 'cfop', 'csosn', 'origin', 'unit'],
          before: {
            ncm: '21069090',
            cfop: '5102',
            csosn: '102',
            origin: 0,
            unit: 'UN',
          },
          after: {
            ncm: null,
            cfop: null,
            csosn: null,
            origin: null,
            unit: null,
          },
        },
        {
          kind: 'PRODUCT',
          id: f.sucoBebidasId,
          action: 'CLEAR',
          changedFields: ['ncm'],
          before: { ncm: '20091200' },
          after: { ncm: null },
        },
        {
          kind: 'PRODUCT',
          id: f.aguaId,
          action: 'UPDATE',
          changedFields: ['ncm', 'origin'],
          before: { ncm: '02011000', origin: null },
          after: { ncm: '22011000', origin: 1 },
        },
      ]);
    },
  );

  ti(
    '[F1-CSV] o arquivo no teto de linhas grava em lote, com poucos comandos por arquivo',
    async () => {
      const owner = actor(tenantId, f.branchId);
      // Conta os comandos que a importacao manda ao banco, sem relogio: o
      // tempo de parede depende da maquina; o numero de comandos, nao.
      const commands = new Map<string, number>();
      const realtime = new RealtimeService(prisma);
      realtime.bindNamespace(fakeNamespace(sent));
      const counting = {
        $transaction: (
          operation: (tx: Prisma.TransactionClient) => Promise<unknown>,
        ) =>
          prisma.$transaction((tx) => operation(countingTx(tx, commands)), {
            timeout: KERNEL_TRANSACTION_TIMEOUT_MS,
          }),
        deferAfterCommitIfActive: () => false,
      } as unknown as PrismaService;
      const codes = new FiscalCodesService(
        counting,
        new AuditLogService(prisma),
        realtime,
      );
      const total = FISCAL_CSV_MAX_ROWS;
      await harness.runInTenant(tenantId, () =>
        prisma.product.createMany({
          data: Array.from({ length: total }, (_, index) => ({
            tenantId,
            branchId: f.branchId,
            categoryId: f.pratosId,
            name: `Item do teto ${String(index).padStart(4, '0')}`,
            priceCents: 1_000,
          })),
        }),
      );
      const arquivo = (ncm: string) =>
        [
          'TIPO;PRODUTO;NCM;CFOP;CSOSN;ORIGEM;UNIDADE',
          ...Array.from(
            { length: total },
            (_, index) =>
              `PRODUTO;Item do teto ${String(index).padStart(4, '0')};${ncm};5102;102;0;UN`,
          ),
          '',
        ].join('\n');
      // Um comando por pedaco de 500 linhas, e uma linha de trilha por pagina
      // de 250 mudancas; linha a linha eram 5000 comandos (12 s no Postgres
      // local, e a rede da Railway multiplica cada ida e volta).
      const pieces = Math.ceil(total / 500);
      const pages = Math.ceil(total / 250);
      // Primeira vez: tudo novo. Segunda: tudo muda. Os dois piores casos.
      for (const [ncm, action, writes] of [
        ['21069090', 'CREATE', { 'productFiscalCode.createMany': pieces }],
        [
          '19059090',
          'UPDATE',
          { $executeRaw: pieces, 'productFiscalCode.updateMany': pieces },
        ],
      ] as const) {
        commands.clear();
        const report = await codes.importCodes(owner, { csv: arquivo(ncm) });
        expect(report).toMatchObject({ applied: true, errorCount: 0 });
        expect(report.summary.products[action]).toBe(total);
        expect(Object.fromEntries(commands)).toEqual({
          ...writes,
          'auditLog.create': pages,
        });
      }
      await expect(
        prisma.productFiscalCode.count({
          where: { tenantId, branchId: f.branchId, ncm: '19059090' },
        }),
      ).resolves.toBe(total);
    },
  );

  ti(
    '[F1-CSV] a importacao e idempotente: recibo HTTP no duplo clique e arquivo repetido sem efeito',
    async () => {
      const { codes } = services();
      const owner = actor(tenantId, f.branchId);
      const kernel = new IdempotencyService(prisma);
      const handler: unknown = Reflect.get(
        FiscalController.prototype,
        'importCodes',
      );
      const policy = Reflect.getMetadata(
        REQUIRE_IDEMPOTENCY,
        handler as object,
      ) as RequiredIdempotencyPolicy;
      expect(policy).toMatchObject({
        scope: 'fiscal.import-codes',
        receiptVersion: 1,
        execution: 'http',
      });

      const dto = { csv: csvValido() };
      let executions = 0;
      // O mesmo caminho do interceptor HTTP: kernel com a politica do controller.
      const viaHttp = (key: string) =>
        kernel.runTransactional({
          tenantId,
          branchId: f.branchId,
          actorId: owner.sub,
          scope: policy.scope,
          key,
          request: { params: {}, query: {}, body: dto },
          receiptVersion: policy.receiptVersion,
          resourceType: 'HttpCommand',
          handler: () => {
            executions += 1;
            return codes.importCodes(owner, dto);
          },
        });

      const key = `fiscal-import-${randomUUID()}`;
      const primeira = await viaHttp(key);
      const replay = await viaHttp(key);
      expect(executions).toBe(1);
      expect(replay).toEqual(primeira);
      expect(primeira).toMatchObject({ applied: true });

      // O mesmo arquivo amanha, com outra chave: roda, e nada muda.
      const antes = await prisma.categoryFiscalCode.findMany({
        where: { tenantId },
        select: { id: true, updatedAt: true },
        orderBy: { id: 'asc' },
      });
      const repetido = await viaHttp(`fiscal-import-${randomUUID()}`);
      expect(executions).toBe(2);
      expect(repetido).toMatchObject({
        applied: false,
        importable: false,
        summary: {
          categories: { CREATE: 0, UPDATE: 0, CLEAR: 0, UNCHANGED: 2 },
          products: { CREATE: 0, UPDATE: 0, CLEAR: 0, UNCHANGED: 2 },
        },
      });
      await expect(
        prisma.categoryFiscalCode.findMany({
          where: { tenantId },
          select: { id: true, updatedAt: true },
          orderBy: { id: 'asc' },
        }),
      ).resolves.toEqual(antes);
      await expect(
        prisma.auditLog.count({
          where: { tenantId, action: 'fiscal.codes.imported' },
        }),
      ).resolves.toBe(1);

      // A previa de outro arquivo nao autoriza este.
      expect(
        await refusal(
          codes.importCodes(owner, { ...dto, expectedSha256: 'f'.repeat(64) }),
        ),
      ).toEqual({ status: 409, code: 'FISCAL_CSV_CHANGED' });
    },
  );

  ti(
    '[F1-CORRIDA] duas abas importando o mesmo arquivo com chaves diferentes: uma grava, a outra nao muda nada',
    async () => {
      const { codes } = services();
      const owner = actor(tenantId, f.branchId);
      const kernel = new IdempotencyService(prisma);
      const dto = { csv: csvValido() };
      // O caminho do interceptor HTTP, cada aba com a sua chave.
      const viaHttp = (key: string) =>
        kernel.runTransactional({
          tenantId,
          branchId: f.branchId,
          actorId: owner.sub,
          scope: 'fiscal.import-codes',
          key,
          request: { params: {}, query: {}, body: dto },
          receiptVersion: 1,
          resourceType: 'HttpCommand',
          handler: () => codes.importCodes(owner, dto),
        });

      // Sem a trava, as duas planejavam CREATE e a segunda batia no indice
      // unico (500). Com ela, a segunda planeja depois do COMMIT da primeira.
      const resultados = await Promise.allSettled([
        viaHttp(`fiscal-aba-1-${randomUUID()}`),
        viaHttp(`fiscal-aba-2-${randomUUID()}`),
      ]);
      expect(
        resultados.filter((resultado) => resultado.status === 'rejected'),
      ).toEqual([]);
      const relatorios = resultados.map((resultado) =>
        resultado.status === 'fulfilled' ? resultado.value : null,
      );
      expect(relatorios.map((relatorio) => relatorio?.applied).sort()).toEqual([
        false,
        true,
      ]);
      const segunda = relatorios.find((relatorio) => !relatorio?.applied);
      expect(segunda?.summary).toEqual({
        categories: { CREATE: 0, UPDATE: 0, CLEAR: 0, UNCHANGED: 2 },
        products: { CREATE: 0, UPDATE: 0, CLEAR: 0, UNCHANGED: 2 },
      });
      await expect(
        prisma.categoryFiscalCode.count({ where: { tenantId } }),
      ).resolves.toBe(2);
      await expect(
        prisma.auditLog.count({
          where: { tenantId, action: 'fiscal.codes.imported' },
        }),
      ).resolves.toBe(1);
    },
  );

  ti(
    '[F1-CORRIDA] a tela salvando no meio da importacao: as duas gravam, em ordem, sem 500',
    async () => {
      const { codes } = services();
      const owner = actor(tenantId, f.branchId);
      const pelaTela = { ...BEBIDAS, ncm: '22029900' };
      const [importacao, tela] = await Promise.allSettled([
        codes.importCodes(owner, { csv: csvValido() }),
        codes.putCategoryCodes(owner, f.bebidasId, pelaTela),
      ]);
      expect([importacao.status, tela.status]).toEqual([
        'fulfilled',
        'fulfilled',
      ]);
      const relatorio =
        importacao.status === 'fulfilled' ? importacao.value : null;
      // Quem pegou a trava primeiro decide; a outra enxerga o que ela gravou.
      const telaPrimeiro = relatorio?.summary.categories.UPDATE === 1;
      expect(relatorio?.summary.categories).toEqual(
        telaPrimeiro
          ? { CREATE: 1, UPDATE: 1, CLEAR: 0, UNCHANGED: 0 }
          : { CREATE: 2, UPDATE: 0, CLEAR: 0, UNCHANGED: 0 },
      );
      expect(tela.status === 'fulfilled' ? tela.value.action : null).toBe(
        telaPrimeiro ? 'CREATE' : 'UPDATE',
      );
      await expect(
        prisma.categoryFiscalCode.findMany({
          where: { tenantId, categoryId: f.bebidasId },
          select: { ncm: true, source: true },
        }),
      ).resolves.toEqual([
        telaPrimeiro
          ? { ncm: '22021000', source: 'CSV_IMPORT' }
          : { ncm: '22029900', source: 'MANUAL' },
      ]);
      expect((await auditActions()).sort()).toEqual([
        'fiscal.category_codes.updated',
        'fiscal.codes.imported',
      ]);
    },
  );

  ti(
    '[F1-CORRIDA] a linha que some no meio da importacao recusa tudo com 409, sem relatorio falso',
    async () => {
      const { codes } = services();
      const owner = actor(tenantId, f.branchId);
      await codes.importCodes(owner, { csv: csvValido() });
      // Quem escreve fora da trava (o cardapio apagando a categoria, e a
      // cascata levando os codigos) usa outra conexao: outro cliente.
      const fora = harness.createPrisma(
        configService({ DATABASE_URL: process.env.DATABASE_URL ?? '' }),
      );
      await fora.onModuleInit();
      try {
        // A importacao ja planejou (Bebidas e Pratos: UPDATE). No instante em
        // que ela manda o UPDATE em lote, o outro cliente apaga e confirma.
        let apagou = false;
        const noMeio = {
          $transaction: (
            operation: (tx: Prisma.TransactionClient) => Promise<unknown>,
          ) =>
            prisma.$transaction((tx) =>
              operation(
                beforeBatchUpdate(tx, async () => {
                  if (apagou) return;
                  apagou = true;
                  await fora.categoryFiscalCode.deleteMany({
                    where: { tenantId, categoryId: f.bebidasId },
                  });
                }),
              ),
            ),
          deferAfterCommitIfActive: () => false,
        } as unknown as PrismaService;
        const realtime = new RealtimeService(prisma);
        realtime.bindNamespace(fakeNamespace(sent));
        const importacao = new FiscalCodesService(
          noMeio,
          new AuditLogService(prisma),
          realtime,
        );
        sent.length = 0;

        const recusa = await refusal(
          importacao.importCodes(owner, {
            csv: [
              'TIPO;CATEGORIA;ORIGEM',
              'CATEGORIA;Bebidas;2',
              'CATEGORIA;Pratos;2',
              '',
            ].join('\n'),
          }),
        );
        // A corrida aconteceu de fato, e o UPDATE que tocou 1 de 2 linhas
        // recusou tudo, em vez de dizer "gravado".
        expect(apagou).toBe(true);
        expect(recusa).toEqual({ status: 409, code: 'FISCAL_CODES_CONFLICT' });
        expect(sent).toEqual([]);
      } finally {
        await fora.onModuleDestroy();
      }
      // Tudo ou nada: Pratos nao mudou, e a trilha ficou so com a primeira
      // importacao.
      await expect(
        prisma.categoryFiscalCode.findMany({
          where: { tenantId },
          select: { categoryId: true, origin: true },
        }),
      ).resolves.toEqual([{ categoryId: f.pratosId, origin: 0 }]);
      await expect(
        prisma.auditLog.count({
          where: { tenantId, action: 'fiscal.codes.imported' },
        }),
      ).resolves.toBe(1);
    },
  );

  ti(
    '[F1-CSV] a sugestao pendente so e confirmada pelo arquivo que traz cada coluna que conta',
    async () => {
      const { codes, readiness } = services();
      const owner = actor(tenantId, f.branchId);
      await codes.importCodes(owner, { csv: csvValido() });
      await prisma.categoryFiscalCode.updateMany({
        where: { tenantId, categoryId: f.bebidasId },
        data: { source: 'SUGGESTED', confirmedAt: null, confirmedBy: null },
      });
      const bebidas = () =>
        prisma.categoryFiscalCode.findFirstOrThrow({
          where: { tenantId, categoryId: f.bebidasId },
          select: { ncm: true, cfop: true, source: true, confirmedAt: true },
        });
      const soNcm = 'TIPO;CATEGORIA;NCM\nCATEGORIA;Bebidas;22029900\n';

      // So o NCM: grava o NCM, e o CFOP e o CSOSN que o contador nao viu
      // seguem "a confirmar".
      const parcial = await codes.importCodes(owner, { csv: soNcm });
      expect(parcial.summary.categories).toEqual({
        CREATE: 0,
        UPDATE: 1,
        CLEAR: 0,
        UNCHANGED: 0,
      });
      await expect(bebidas()).resolves.toEqual({
        ncm: '22029900',
        cfop: '5405',
        source: 'SUGGESTED',
        confirmedAt: null,
      });
      const trilha = await prisma.auditLog.findFirstOrThrow({
        where: { tenantId, action: 'fiscal.codes.imported' },
        orderBy: { createdAt: 'desc' },
        select: { metadata: true },
      });
      expect((trilha.metadata as { items: unknown[] }).items).toEqual([
        {
          kind: 'CATEGORY',
          id: f.bebidasId,
          action: 'UPDATE',
          changedFields: ['ncm'],
          before: { ncm: '22021000' },
          after: { ncm: '22029900' },
          keepsPending: true,
        },
      ]);
      await expect(readiness.readiness(owner)).resolves.toMatchObject({
        categories: { toConfirm: 1 },
      });

      // O mesmo arquivo parcial de novo nao muda nada (nem confirma).
      const repetido = await codes.importCodes(owner, { csv: soNcm });
      expect(repetido.summary.categories.UNCHANGED).toBe(1);

      // Com as colunas do regime, os mesmos valores confirmam a sugestao.
      const inteiro = await codes.importCodes(owner, {
        csv: [
          'TIPO;CATEGORIA;NCM;CFOP;CSOSN;ORIGEM;UNIDADE',
          'CATEGORIA;Bebidas;22029900;5405;500;0;UN',
          '',
        ].join('\n'),
      });
      expect(inteiro.summary.categories.UPDATE).toBe(1);
      const confirmada = await bebidas();
      expect(confirmada.source).toBe('CSV_IMPORT');
      expect(confirmada.confirmedAt).toBeInstanceOf(Date);
      await expect(readiness.readiness(owner)).resolves.toMatchObject({
        categories: { toConfirm: 0 },
      });
    },
  );
});

type Fixture = {
  branchId: string;
  otherBranchId: string;
  otherTenantBranchId: string;
  bebidasId: string;
  pratosId: string;
  otherBranchCategoryId: string;
  aguaId: string;
  sucoBebidasId: string;
  sucoPratosId: string;
  parmegianaId: string;
  semCategoriaId: string;
  inativoId: string;
  otherTenantProductId: string;
};

const BEBIDAS = {
  ncm: '22021000',
  cfop: '5405',
  csosn: '500',
  origin: 0,
  unit: 'UN',
};

const PRATOS = {
  ncm: '21069090',
  cfop: '5102',
  csosn: '102',
  origin: 0,
  unit: 'UN',
};

/** O emitente completo, no formato que o PUT recebe. */
const EMITENTE_PUT = {
  cnpj: '11222333000181',
  stateRegistration: '123456789110',
  taxRegime: 1,
  legalName: 'Cantina da Praca LTDA',
  addressStreet: 'Avenida Paulista',
  addressNumber: '1000',
  addressDistrict: 'Bela Vista',
  addressPostalCode: '01310100',
  cityIbgeCode: '3550308',
  cityName: 'Sao Paulo',
  state: 'SP',
};

/** O emitente completo gravado direto (a nota ligada so o F6 grava). */
const EMITENTE = {
  ...EMITENTE_PUT,
  issuerCompanyRef: '424242',
  certificateValidUntil: new Date('2030-01-01T00:00:00Z'),
  certificateFingerprint: 'b'.repeat(64),
};

function csvValido() {
  return [
    '\uFEFFTIPO;CATEGORIA;PRODUTO;SKU;NCM;CFOP;CSOSN;ORIGEM;UNIDADE;GTIN',
    'CATEGORIA;Bebidas;;;2202.10.00;5405;500;0;UN;',
    'CATEGORIA;Pratos;;;21069090;5102;102;0;un;',
    'PRODUTO;Bebidas;Suco de laranja;;20091200;;;;;',
    'PRODUTO;;;ag-1;2011000;;;;;7891000100103',
    '',
  ].join('\r\n');
}

function actor(tenant: string, branchId: string): JwtPayload {
  return {
    sub: `fiscal-${branchId.slice(0, 8)}`,
    tenantId: tenant,
    branchId,
    email: 'dono@mawall.invalid',
  };
}

type Refusal = {
  status: number;
  code?: string;
  fields?: unknown;
  [key: string]: unknown;
};

/** A recusa como a tela recebe: status e corpo estruturado. */
async function refusal(promise: Promise<unknown>): Promise<Refusal> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) {
      // A frase de reserva fica de fora: a tela traduz pelo codigo.
      const rest = { ...(error.getResponse() as Record<string, unknown>) };
      delete rest.message;
      return { status: error.getStatus(), ...rest };
    }
    throw error;
  }
  throw new Error('Era para recusar e gravou.');
}

/**
 * O cliente da transacao que conta os comandos de escrita: o SQL cru e as
 * escritas nas tabelas de codigos e na trilha. As leituras passam direto.
 */
function countingTx(
  tx: Prisma.TransactionClient,
  commands: Map<string, number>,
): Prisma.TransactionClient {
  const count = (name: string) =>
    commands.set(name, (commands.get(name) ?? 0) + 1);
  const counted = new Set([
    'create',
    'createMany',
    'updateMany',
    'deleteMany',
    'upsert',
  ]);
  const delegate = (name: string, target: object) =>
    new Proxy(target, {
      get(inner, method) {
        const value: unknown = Reflect.get(inner, method);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          if (counted.has(String(method))) count(`${name}.${String(method)}`);
          return (value as (...input: unknown[]) => unknown).apply(inner, args);
        };
      },
    });
  return new Proxy(tx, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop);
      if (prop === '$executeRaw' && typeof value === 'function') {
        return (...args: unknown[]) => {
          count('$executeRaw');
          return (value as (...input: unknown[]) => unknown).apply(
            target,
            args,
          );
        };
      }
      if (
        (prop === 'productFiscalCode' ||
          prop === 'categoryFiscalCode' ||
          prop === 'auditLog') &&
        value &&
        typeof value === 'object'
      ) {
        return delegate(prop, value);
      }
      return typeof value === 'function'
        ? (value as (...input: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

/**
 * O cliente da transacao que roda `hook` logo antes de cada SQL cru de
 * escrita (o UPDATE em lote): o ponto entre o plano e a gravacao.
 */
function beforeBatchUpdate(
  tx: Prisma.TransactionClient,
  hook: () => Promise<void>,
): Prisma.TransactionClient {
  return new Proxy(tx, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop);
      if (prop === '$executeRaw' && typeof value === 'function') {
        return async (...args: unknown[]) => {
          await hook();
          return (value as (...input: unknown[]) => Promise<unknown>).apply(
            target,
            args,
          );
        };
      }
      return typeof value === 'function'
        ? (value as (...input: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

function fakeNamespace(sent: Array<{ rooms: string[]; event: string }>) {
  return {
    to: (rooms: string | string[]) => ({
      emit: (event: string) => {
        sent.push({ rooms: [rooms].flat(), event });
        return true;
      },
    }),
    adapter: { rooms: new Map() },
    server: { engine: { clientsCount: 0 } },
  } as unknown as Namespace;
}

async function seed(
  prisma: PrismaService,
  harness: TenantIntegrationHarness,
  tenantId: string,
  otherTenantId: string,
): Promise<Fixture> {
  const filial = (owner: string, name: string) =>
    prisma.branch.create({
      data: { tenantId: owner, name, slug: `fiscal-${randomUUID()}` },
    });
  const categoria = (owner: string, branchId: string, name: string) =>
    prisma.category.create({ data: { tenantId: owner, branchId, name } });
  const produto = (
    owner: string,
    branchId: string,
    categoryId: string | null,
    name: string,
    extra: { sku?: string; isActive?: boolean } = {},
  ) =>
    prisma.product.create({
      data: {
        tenantId: owner,
        branchId,
        categoryId,
        name,
        priceCents: 1_000,
        ...extra,
      },
    });

  const principal = await harness.runInTenant(tenantId, async () => {
    const branch = await filial(tenantId, 'Filial fiscal');
    const other = await filial(tenantId, 'Outra filial');
    const bebidas = await categoria(tenantId, branch.id, 'Bebidas');
    const pratos = await categoria(tenantId, branch.id, 'Pratos');
    const otherCategory = await categoria(tenantId, other.id, 'Bebidas');
    await produto(tenantId, other.id, otherCategory.id, 'Agua com gas');
    const agua = await produto(
      tenantId,
      branch.id,
      bebidas.id,
      'Agua com gas',
      {
        sku: 'AG-1',
      },
    );
    const sucoBebidas = await produto(
      tenantId,
      branch.id,
      bebidas.id,
      'Suco de laranja',
    );
    const sucoPratos = await produto(
      tenantId,
      branch.id,
      pratos.id,
      'Suco de laranja',
    );
    const parmegiana = await produto(
      tenantId,
      branch.id,
      pratos.id,
      'Parmegiana',
    );
    const semCategoria = await produto(tenantId, branch.id, null, 'Couvert');
    const inativo = await produto(tenantId, branch.id, null, 'Prato antigo', {
      isActive: false,
    });
    return {
      branchId: branch.id,
      otherBranchId: other.id,
      bebidasId: bebidas.id,
      pratosId: pratos.id,
      otherBranchCategoryId: otherCategory.id,
      aguaId: agua.id,
      sucoBebidasId: sucoBebidas.id,
      sucoPratosId: sucoPratos.id,
      parmegianaId: parmegiana.id,
      semCategoriaId: semCategoria.id,
      inativoId: inativo.id,
    };
  });
  const outro = await harness.runInTenant(otherTenantId, async () => {
    const branch = await filial(otherTenantId, 'Filial de outro tenant');
    const category = await categoria(otherTenantId, branch.id, 'Bebidas');
    const product = await produto(
      otherTenantId,
      branch.id,
      category.id,
      'Agua com gas',
    );
    return { branchId: branch.id, productId: product.id };
  });
  return {
    ...principal,
    otherTenantBranchId: outro.branchId,
    otherTenantProductId: outro.productId,
  };
}

function configService(values: Record<string, string>): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return values[key] ?? fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (values[key] !== undefined) return values[key];
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
