import { createHash, randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';

jest.setTimeout(60_000);

/**
 * O CADASTRO FISCAL CONTRA O POSTGRES DE VERDADE (nota fiscal, passo F1).
 *
 * As tres tabelas novas (emitente da filial, codigos da categoria, excecao do
 * produto) e a chave composta nova do Category. Nenhum servico escreve nelas
 * ainda: o que as protege de uma linha ruim sao as CHECKs e as chaves, e e
 * isso que se prova aqui, no banco:
 *
 *   - os formatos que o cadastro vai gravar sao ACEITOS (CNPJ numerico e
 *     alfanumerico, cadastro comecado, emitente completo e ligado, regime
 *     normal e Simples, sugestao confirmada);
 *   - cada formato invalido e recusado pela CHECK que o NOMEIA (CNPJ com
 *     digito errado, NCM e CFOP fora do formato, UF que nao e a do municipio,
 *     nota ligada com o emitente pela metade...);
 *   - 1:1 pelo unique composto, e a FK composta recusa a categoria e o produto
 *     de OUTRA filial e de OUTRO tenant;
 *   - o Category ganhou a chave (tenantId, branchId, id), unica e valida;
 *   - NENHUMA CHECK da NULL: com cada coluna anulada sobre um formato valido,
 *     a expressao instalada da TRUE ou FALSE, nunca NULL (que o PostgreSQL
 *     deixaria passar).
 */
describe('o cadastro fiscal no banco (integracao, nota fiscal F1)', () => {
  let prisma: PrismaService;
  let db: Client;
  let tenantId: string;
  let otherTenantId: string;
  let f: Fixture;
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
    prisma = harness.createPrisma(configService(databaseUrl));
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
        data: { id, name: 'Cadastro fiscal', slug: `cadastro-fiscal-${id}` },
      });
    }
    f = await seed(prisma, harness, tenantId, otherTenantId);
  });

  afterEach(async () => {
    for (const id of [tenantId, otherTenantId]) {
      await harness.runInTenant(id, () =>
        prisma.tenant.deleteMany({ where: { id } }),
      );
    }
  });

  afterAll(async () => {
    await db.end();
    await prisma.onModuleDestroy();
  });

  ti(
    'o Category ganhou a chave composta (tenantId, branchId, id), unica e valida',
    async () => {
      const indice = await db.query<{
        unique: boolean;
        valid: boolean;
        columns: string[];
      }>(
        `SELECT i.indisunique AS unique, i.indisvalid AS valid,
                ARRAY(
                  SELECT a.attname::text
                    FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
                    JOIN pg_attribute a
                      ON a.attrelid = i.indrelid AND a.attnum = k.attnum
                   ORDER BY k.ord
                ) AS columns
           FROM pg_index i
           JOIN pg_class c ON c.oid = i.indexrelid
          WHERE c.relname = 'Category_tenantId_branchId_id_key'
            AND i.indrelid = '"Category"'::regclass`,
      );
      expect(indice.rows).toEqual([
        { unique: true, valid: true, columns: ['tenantId', 'branchId', 'id'] },
      ]);
      // E e ela que a FK do codigo da categoria usa.
      const fk = await db.query<{ target: string; def: string }>(
        `SELECT confrelid::regclass::text AS target,
                pg_get_constraintdef(oid) AS def
           FROM pg_constraint
          WHERE conname = 'CategoryFiscalCode_category_scope_fkey'`,
      );
      expect(fk.rows).toEqual([
        {
          target: '"Category"',
          def: 'FOREIGN KEY ("tenantId", "branchId", "categoryId") REFERENCES "Category"("tenantId", "branchId", id) ON UPDATE CASCADE ON DELETE CASCADE',
        },
      ]);
    },
  );

  ti('os formatos do emitente que o cadastro grava sao aceitos', async () => {
    const aceitos: Array<[string, Partial<ProfileRow>]> = [
      ['emitente completo com CNPJ alfanumerico', {}],
      ['CNPJ so de digitos', { cnpj: '11222333000181' }],
      ['cadastro comecado: so a filial', profileVazio()],
      ['ligado com o emitente completo', { issuanceEnabledAt: new Date() }],
      [
        'ligado sem nome fantasia nem complemento',
        {
          issuanceEnabledAt: new Date(),
          tradeName: null,
          addressComplement: null,
        },
      ],
      [
        'regime normal em producao na ultima serie livre',
        { taxRegime: 3, sefazEnvironment: 'PRODUCAO', nfceSeries: 889 },
      ],
      [
        'Brasilia',
        {
          state: 'DF',
          cityIbgeCode: '5300108',
          cityName: 'Brasilia',
          addressPostalCode: '70040010',
        },
      ],
      [
        'as tres linhas sem produto como item, com os codigos',
        {
          serviceFeeMode: 'ITEM',
          deliveryFeeMode: 'ITEM',
          residualLineMode: 'ITEM',
          nonProductLineCodes: {
            SERVICE_FEE: { ncm: '00000000', cfop: '5102' },
            DELIVERY_FEE: { ncm: '00000000', cfop: '5102' },
            RESIDUAL: { ncm: '00000000', cfop: '5102' },
          },
        },
      ],
      [
        'linhas fora da nota',
        { deliveryFeeMode: 'OMIT', residualLineMode: 'OMIT' },
      ],
    ];
    // Uma por vez: o emitente e 1:1 com a filial.
    for (const [nome, extra] of aceitos) {
      const id = await insertProfile(db, f, extra);
      const lida = await db.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM "BranchFiscalProfile" WHERE "id" = $1`,
        [id],
      );
      expect({ nome, n: lida.rows[0].n }).toEqual({ nome, n: '1' });
      await db.query(`DELETE FROM "BranchFiscalProfile" WHERE "id" = $1`, [id]);
    }
  });

  ti(
    'cada formato invalido do emitente e recusado pela CHECK que o nomeia',
    async () => {
      const ligado = new Date();
      const recusas: Array<[string, Partial<ProfileRow>, string]> = [
        ['CNPJ com digito errado', { cnpj: '11222333000182' }, 'cnpj_check'],
        [
          'CNPJ alfanumerico com digito errado',
          { cnpj: '12ABC34501DE36' },
          'cnpj_check',
        ],
        ['CNPJ com letra minuscula', { cnpj: '12abc34501de35' }, 'cnpj_check'],
        [
          'CNPJ com letra no digito verificador',
          { cnpj: '12ABC34501DE3A' },
          'cnpj_check',
        ],
        ['CNPJ com 13 posicoes', { cnpj: '1122233300018' }, 'cnpj_check'],
        ['catorze zeros', { cnpj: '00000000000000' }, 'cnpj_check'],
        ['IE ISENTO', { stateRegistration: 'ISENTO' }, 'identity_check'],
        ['regime 5', { taxRegime: 5 }, 'identity_check'],
        ['razao social em branco', { legalName: '   ' }, 'identity_check'],
        ['nome fantasia vazio', { tradeName: '' }, 'identity_check'],
        ['CEP com hifen', { addressPostalCode: '01304-00' }, 'address_check'],
        ['IBGE com 6 digitos', { cityIbgeCode: '355030' }, 'address_check'],
        ['bairro de uma letra', { addressDistrict: 'C' }, 'address_check'],
        [
          'UF que nao existe',
          { state: 'XX', cityIbgeCode: null },
          'address_check',
        ],
        [
          'municipio de Sao Paulo com UF do Rio',
          { state: 'RJ' },
          'city_state_check',
        ],
        ['serie reservada', { nfceSeries: 900 }, 'nfce_check'],
        ['serie negativa', { nfceSeries: -1 }, 'nfce_check'],
        ['ambiente desconhecido', { sefazEnvironment: 'TESTE' }, 'nfce_check'],
        [
          'o provedor que acabou',
          { issuerProvider: 'NUVEM_FISCAL' },
          'nfce_check',
        ],
        [
          'referencia da empresa com espaco',
          { issuerCompanyRef: 'empresa 1' },
          'nfce_check',
        ],
        [
          'impressao digital em maiusculas',
          { certificateFingerprint: sha256('a1').toUpperCase() },
          'certificate_check',
        ],
        [
          'validade sem impressao digital',
          { certificateFingerprint: null },
          'certificate_check',
        ],
        [
          'impressao digital sem validade',
          { certificateValidUntil: null },
          'certificate_check',
        ],
        [
          'modo de linha desconhecido',
          { serviceFeeMode: 'INCLUDE' },
          'line_mode_check',
        ],
        [
          'taxa de entrega como item sem os codigos',
          { deliveryFeeMode: 'ITEM' },
          'line_mode_check',
        ],
        [
          'taxa de servico como item com o codigo de outra linha',
          {
            serviceFeeMode: 'ITEM',
            nonProductLineCodes: { DELIVERY_FEE: { ncm: '00000000' } },
          },
          'line_mode_check',
        ],
        ['codigos numa lista', { nonProductLineCodes: [] }, 'line_mode_check'],
        [
          'ligado sem CNPJ',
          { issuanceEnabledAt: ligado, cnpj: null },
          'enabled_check',
        ],
        [
          'ligado sem IE',
          { issuanceEnabledAt: ligado, stateRegistration: null },
          'enabled_check',
        ],
        [
          'ligado sem CEP',
          { issuanceEnabledAt: ligado, addressPostalCode: null },
          'enabled_check',
        ],
        [
          'ligado sem a empresa na Focus',
          { issuanceEnabledAt: ligado, issuerCompanyRef: null },
          'enabled_check',
        ],
        [
          'ligado sem certificado',
          {
            issuanceEnabledAt: ligado,
            certificateValidUntil: null,
            certificateFingerprint: null,
          },
          'enabled_check',
        ],
      ];
      for (const [nome, extra, restricao] of recusas) {
        const erro = await refused(insertProfile(db, f, extra));
        expect({ nome, codigo: erro.code, restricao: erro.constraint }).toEqual(
          {
            nome,
            codigo: '23514',
            restricao: `BranchFiscalProfile_${restricao}`,
          },
        );
      }
      const contagem = await db.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM "BranchFiscalProfile" WHERE "tenantId" = $1`,
        [tenantId],
      );
      expect(contagem.rows[0].n).toBe('0');
    },
  );

  ti(
    'um emitente por filial, e nunca o de uma filial de outro tenant',
    async () => {
      await insertProfile(db, f, {});
      const segundo = await refused(insertProfile(db, f, {}));
      expect(segundo).toEqual({
        code: '23505',
        constraint: 'BranchFiscalProfile_tenantId_branchId_key',
      });
      // A outra filial do mesmo tenant tem o seu proprio.
      await insertProfile(db, { ...f, branchId: f.otherBranchId }, {});
      // O tenant A escrevendo sobre a filial do tenant B.
      const cruzado = await refused(
        insertProfile(db, { ...f, branchId: f.otherTenantBranchId }, {}),
      );
      expect(cruzado).toEqual({
        code: '23503',
        constraint: 'BranchFiscalProfile_branch_scope_fkey',
      });
    },
  );

  ti(
    'parametros tributarios nullable, canonicos e limitados sao protegidos no banco das duas tabelas',
    async () => {
      for (const table of [
        'CategoryFiscalCode',
        'ProductFiscalCode',
      ] as const) {
        const id = await insertCode(db, table, f, {});
        // Existing rows have no invented default rate.
        const before = await db.query(
          `SELECT "icmsRate", "fcpRate", "cbsRate" FROM "${table}" WHERE id = $1`,
          [id],
        );
        expect(before.rows).toEqual([
          { icmsRate: null, fcpRate: null, cbsRate: null },
        ]);
        await db.query(
          `UPDATE "${table}" SET "icmsRate"='18.0000', "fcpRate"='0.0000', "fcpBaseReduction"='100.0000', "pisCst"='01', "pisCofinsBaseMode"='NET_OF_ICMS_FCP' WHERE id=$1`,
          [id],
        );
        for (const value of [
          '100.0001',
          '-1.0000',
          '1.00001',
          '1e1',
          '18',
          '01.0000',
        ]) {
          const error = await refused(
            db.query(`UPDATE "${table}" SET "icmsRate"=$1 WHERE id=$2`, [
              value,
              id,
            ]),
          );
          expect(error).toEqual({
            code: '23514',
            constraint: `${table}_icmsRate_check`,
          });
        }
        for (const [field, value, constraint] of [
          ['fcpBaseReduction', '100.0001', 'fcpBaseReduction_check'],
          ['pisCst', '50', 'tax_codes_check'],
          ['pisCofinsBaseMode', 'IMPLICIT', 'tax_codes_check'],
        ]) {
          const error = await refused(
            db.query(`UPDATE "${table}" SET "${field}"=$1 WHERE id=$2`, [
              value,
              id,
            ]),
          );
          expect(error).toEqual({
            code: '23514',
            constraint: `${table}_${constraint}`,
          });
        }
        await db.query(`DELETE FROM "${table}" WHERE id=$1`, [id]);
      }
    },
  );

  ti('os codigos da categoria que o cadastro grava sao aceitos', async () => {
    const aceitos: Array<[string, Partial<CodeRow>]> = [
      ['Simples Nacional', {}],
      [
        'regime normal com substituicao tributaria',
        { csosn: null, cstIcms: '60', cfop: '5405' },
      ],
      [
        'sugestao confirmada pelo contador',
        {
          source: 'SUGGESTED',
          confirmedAt: new Date(),
          confirmedBy: f.userRef,
        },
      ],
      ['sugestao a confirmar', { source: 'SUGGESTED' }],
      ['importado do CSV', { source: 'CSV_IMPORT' }],
      ['so o NCM', { ...codigosVazios(), ncm: '22021000' }],
      ['nada informado ainda', codigosVazios()],
      ['origem estrangeira, unidade em minusculas', { origin: 8, unit: 'kg' }],
    ];
    for (const [nome, extra] of aceitos) {
      const id = await insertCode(db, 'CategoryFiscalCode', f, extra);
      expect({ nome, id: typeof id }).toEqual({ nome, id: 'string' });
      await db.query(`DELETE FROM "CategoryFiscalCode" WHERE "id" = $1`, [id]);
    }
  });

  ti(
    'cada codigo invalido da categoria e recusado pela CHECK que o nomeia',
    async () => {
      for (const [nome, extra, restricao] of RECUSAS_DE_CODIGO) {
        const erro = await refused(
          insertCode(db, 'CategoryFiscalCode', f, extra),
        );
        expect({ nome, codigo: erro.code, restricao: erro.constraint }).toEqual(
          {
            nome,
            codigo: '23514',
            restricao: `CategoryFiscalCode_${restricao}`,
          },
        );
      }
    },
  );

  ti(
    'uma linha por categoria, e nunca a categoria de outra filial ou de outro tenant',
    async () => {
      await insertCode(db, 'CategoryFiscalCode', f, {});
      const segunda = await refused(
        insertCode(db, 'CategoryFiscalCode', f, {}),
      );
      expect(segunda).toEqual({
        code: '23505',
        constraint: 'CategoryFiscalCode_tenantId_branchId_categoryId_key',
      });
      // A categoria existe no tenant, mas e de OUTRA filial.
      const outraFilial = await refused(
        insertCode(db, 'CategoryFiscalCode', f, {
          categoryId: f.otherBranchCategoryId,
        }),
      );
      expect(outraFilial).toEqual({
        code: '23503',
        constraint: 'CategoryFiscalCode_category_scope_fkey',
      });
      // A categoria existe, mas e de OUTRO tenant: nem com a filial do tenant
      // A, nem fingindo a filial do tenant B.
      for (const branchId of [f.branchId, f.otherTenantBranchId]) {
        const outroTenant = await refused(
          insertCode(
            db,
            'CategoryFiscalCode',
            { ...f, branchId },
            { categoryId: f.otherTenantCategoryId },
          ),
        );
        expect({ branchId, erro: outroTenant }).toEqual({
          branchId,
          erro: {
            code: '23503',
            constraint: 'CategoryFiscalCode_category_scope_fkey',
          },
        });
      }
      // E os codigos somem com a categoria.
      await db.query(`DELETE FROM "Category" WHERE "id" = $1`, [f.categoryId]);
      const restantes = await db.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM "CategoryFiscalCode" WHERE "tenantId" = $1`,
        [tenantId],
      );
      expect(restantes.rows[0].n).toBe('0');
    },
  );

  ti(
    'a excecao do produto: formatos aceitos, GTIN conferido e invalidos recusados',
    async () => {
      const aceitos: Array<[string, Partial<CodeRow>]> = [
        ['excecao completa com GTIN-13', { gtin: '7891000100103' }],
        ['GTIN-8', { gtin: '12345670' }],
        ['GTIN-14', { gtin: '17891000100100' }],
        [
          'so a excecao do CEST, o resto herda',
          { ...codigosVazios(), cest: '0300700' },
        ],
      ];
      for (const [nome, extra] of aceitos) {
        const id = await insertCode(db, 'ProductFiscalCode', f, extra);
        expect({ nome, id: typeof id }).toEqual({ nome, id: 'string' });
        await db.query(`DELETE FROM "ProductFiscalCode" WHERE "id" = $1`, [id]);
      }
      const recusas: Array<[string, Partial<CodeRow>, string]> = [
        ...RECUSAS_DE_CODIGO,
        ['GTIN de 9 digitos', { gtin: '123456789' }, 'codes_check'],
        ['GTIN escrito SEM GTIN', { gtin: 'SEM GTIN' }, 'codes_check'],
      ];
      for (const [nome, extra, restricao] of recusas) {
        const erro = await refused(
          insertCode(db, 'ProductFiscalCode', f, extra),
        );
        expect({ nome, codigo: erro.code, restricao: erro.constraint }).toEqual(
          {
            nome,
            codigo: '23514',
            restricao: `ProductFiscalCode_${restricao}`,
          },
        );
      }
    },
  );

  ti(
    'uma linha por produto, e nunca o produto de outra filial ou de outro tenant',
    async () => {
      await insertCode(db, 'ProductFiscalCode', f, {});
      const segunda = await refused(insertCode(db, 'ProductFiscalCode', f, {}));
      expect(segunda).toEqual({
        code: '23505',
        constraint: 'ProductFiscalCode_tenantId_branchId_productId_key',
      });
      const outraFilial = await refused(
        insertCode(db, 'ProductFiscalCode', f, {
          productId: f.otherBranchProductId,
        }),
      );
      expect(outraFilial).toEqual({
        code: '23503',
        constraint: 'ProductFiscalCode_product_scope_fkey',
      });
      for (const branchId of [f.branchId, f.otherTenantBranchId]) {
        const outroTenant = await refused(
          insertCode(
            db,
            'ProductFiscalCode',
            { ...f, branchId },
            { productId: f.otherTenantProductId },
          ),
        );
        expect({ branchId, erro: outroTenant }).toEqual({
          branchId,
          erro: {
            code: '23503',
            constraint: 'ProductFiscalCode_product_scope_fkey',
          },
        });
      }
      await db.query(`DELETE FROM "Product" WHERE "id" = $1`, [f.productId]);
      const restantes = await db.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM "ProductFiscalCode" WHERE "tenantId" = $1`,
        [tenantId],
      );
      expect(restantes.rows[0].n).toBe('0');
    },
  );

  ti('o Prisma grava e le as tres tabelas pelas relacoes novas', async () => {
    await prisma.branchFiscalProfile.create({
      data: {
        tenantId,
        branchId: f.branchId,
        cnpj: '12ABC34501DE35',
        state: 'SP',
        cityIbgeCode: '3550308',
      },
    });
    await prisma.categoryFiscalCode.create({
      data: {
        tenantId,
        branchId: f.branchId,
        categoryId: f.categoryId,
        ncm: '21069090',
        cfop: '5102',
        csosn: '102',
        source: 'SUGGESTED',
      },
    });
    await prisma.productFiscalCode.create({
      data: {
        tenantId,
        branchId: f.branchId,
        productId: f.productId,
        gtin: '7891000100103',
      },
    });
    const produto = await prisma.product.findFirst({
      where: { tenantId, branchId: f.branchId, id: f.productId },
      select: {
        fiscalCode: { select: { ncm: true, gtin: true } },
        category: {
          select: {
            fiscalCode: { select: { ncm: true, cfop: true, source: true } },
          },
        },
        branch: {
          select: {
            fiscalProfile: {
              select: {
                cnpj: true,
                sefazEnvironment: true,
                issuerProvider: true,
                nfceSeries: true,
                serviceFeeMode: true,
                deliveryFeeMode: true,
                residualLineMode: true,
                issuanceEnabledAt: true,
              },
            },
          },
        },
      },
    });
    // O NCM nulo do produto e o que faz ele herdar o da categoria.
    expect(produto).toEqual({
      fiscalCode: { ncm: null, gtin: '7891000100103' },
      category: {
        fiscalCode: { ncm: '21069090', cfop: '5102', source: 'SUGGESTED' },
      },
      branch: {
        fiscalProfile: {
          cnpj: '12ABC34501DE35',
          sefazEnvironment: 'HOMOLOGACAO',
          issuerProvider: 'FOCUS_NFE',
          nfceSeries: 1,
          serviceFeeMode: 'OMIT',
          deliveryFeeMode: 'OTHER_EXPENSES',
          residualLineMode: 'OTHER_EXPENSES',
          issuanceEnabledAt: null,
        },
      },
    });
  });

  ti(
    'nenhuma CHECK das tres tabelas da NULL: cada coluna anulada sobre um formato valido da TRUE ou FALSE',
    async () => {
      const casos: Array<[string, Array<Record<string, unknown>>]> = [
        [
          'BranchFiscalProfile',
          [
            profileRow({}),
            profileRow({ issuanceEnabledAt: new Date() }),
            profileRow({
              serviceFeeMode: 'ITEM',
              deliveryFeeMode: 'ITEM',
              residualLineMode: 'ITEM',
              nonProductLineCodes: {
                SERVICE_FEE: {},
                DELIVERY_FEE: {},
                RESIDUAL: {},
              },
            }),
          ],
        ],
        [
          'CategoryFiscalCode',
          [
            codeRow({}),
            codeRow({ confirmedAt: new Date(), confirmedBy: 'user-1' }),
          ],
        ],
        [
          'ProductFiscalCode',
          [
            codeRow({ gtin: '7891000100103' }),
            codeRow({ csosn: null, cstIcms: '00' }),
          ],
        ],
      ];
      const nulos: string[] = [];
      const nomes: string[] = [];
      const obrigatorias: Record<string, string[]> = {};
      for (const [tabela, bases] of casos) {
        const checks = await db.query<{ name: string; def: string }>(
          `SELECT conname AS name, pg_get_constraintdef(oid) AS def
             FROM pg_constraint
            WHERE conrelid = $1::regclass AND contype = 'c'
            ORDER BY conname`,
          [`"${tabela}"`],
        );
        nomes.push(...checks.rows.map((row) => row.name));
        const columns = await db.query<{
          name: string;
          type: string;
          notNull: boolean;
        }>(
          `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
                  a.attnotnull AS "notNull"
             FROM pg_attribute a
            WHERE a.attrelid = $1::regclass
              AND a.attnum > 0 AND NOT a.attisdropped
            ORDER BY a.attnum`,
          [`"${tabela}"`],
        );
        const select = columns.rows
          .map((col, index) => `$${index + 1}::${col.type} AS "${col.name}"`)
          .join(', ');
        // Coluna NOT NULL nunca chega nula a CHECK: o proprio NOT NULL a
        // recusa antes. A lista delas e conferida abaixo, para que "pular" so
        // valha para o que o banco ja garante.
        obrigatorias[tabela] = columns.rows
          .filter((col) => col.notNull)
          .map((col) => col.name);
        for (const base of bases) {
          for (const anulada of columns.rows.filter((col) => !col.notNull)) {
            const row = { ...base, [anulada.name]: null };
            const values = columns.rows.map((col) =>
              sqlValue(col.name, row[col.name]),
            );
            for (const check of checks.rows) {
              const expression = check.def
                .replace(/^CHECK\s*/u, '')
                .replace(/\s+NOT VALID$/u, '');
              const result = await db.query<{ ok: boolean | null }>(
                `SELECT (${expression}) AS ok FROM (SELECT ${select}) AS t`,
                values,
              );
              if (result.rows[0].ok === null) {
                nulos.push(`${check.name} com ${anulada.name} nulo`);
              }
            }
          }
        }
      }
      // A lista e a prova de que o laco mediu as CHECKs que a migracao criou.
      expect(nomes).toEqual([
        'BranchFiscalProfile_address_check',
        'BranchFiscalProfile_certificate_check',
        'BranchFiscalProfile_city_state_check',
        'BranchFiscalProfile_cnpj_check',
        'BranchFiscalProfile_enabled_check',
        'BranchFiscalProfile_identity_check',
        'BranchFiscalProfile_line_mode_check',
        'BranchFiscalProfile_nfce_check',
        'CategoryFiscalCode_cbsRate_check',
        'CategoryFiscalCode_cbsReduction_check',
        'CategoryFiscalCode_codes_check',
        'CategoryFiscalCode_cofinsRate_check',
        'CategoryFiscalCode_fcpBaseReduction_check',
        'CategoryFiscalCode_fcpRate_check',
        'CategoryFiscalCode_ibsMunRate_check',
        'CategoryFiscalCode_ibsReduction_check',
        'CategoryFiscalCode_ibsUfRate_check',
        'CategoryFiscalCode_icmsBaseReduction_check',
        'CategoryFiscalCode_icmsRate_check',
        'CategoryFiscalCode_pisRate_check',
        'CategoryFiscalCode_source_check',
        'CategoryFiscalCode_tax_codes_check',
        'ProductFiscalCode_cbsRate_check',
        'ProductFiscalCode_cbsReduction_check',
        'ProductFiscalCode_codes_check',
        'ProductFiscalCode_cofinsRate_check',
        'ProductFiscalCode_fcpBaseReduction_check',
        'ProductFiscalCode_fcpRate_check',
        'ProductFiscalCode_ibsMunRate_check',
        'ProductFiscalCode_ibsReduction_check',
        'ProductFiscalCode_ibsUfRate_check',
        'ProductFiscalCode_icmsBaseReduction_check',
        'ProductFiscalCode_icmsRate_check',
        'ProductFiscalCode_pisRate_check',
        'ProductFiscalCode_source_check',
        'ProductFiscalCode_tax_codes_check',
      ]);
      // So o escopo, os carimbos e o que tem default sao NOT NULL: todo o
      // emitente e todo codigo sao anulaveis (cadastro salvo aos poucos) e por
      // isso passaram pelo laco acima.
      const comum = ['id', 'tenantId', 'branchId'];
      const codigo = ['source', 'createdAt', 'updatedAt'];
      expect(obrigatorias).toEqual({
        BranchFiscalProfile: [
          ...comum,
          'nfceSeries',
          'sefazEnvironment',
          'issuerProvider',
          'serviceFeeMode',
          'deliveryFeeMode',
          'residualLineMode',
          'createdAt',
          'updatedAt',
        ],
        CategoryFiscalCode: [...comum, 'categoryId', ...codigo],
        ProductFiscalCode: [...comum, 'productId', ...codigo],
      });
      expect(nulos).toEqual([]);
    },
  );
});

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

type Fixture = {
  tenantId: string;
  branchId: string;
  otherBranchId: string;
  otherTenantBranchId: string;
  categoryId: string;
  otherBranchCategoryId: string;
  otherTenantCategoryId: string;
  productId: string;
  otherBranchProductId: string;
  otherTenantProductId: string;
  userRef: string;
};

type ProfileRow = {
  cnpj: string | null;
  stateRegistration: string | null;
  taxRegime: number | null;
  legalName: string | null;
  tradeName: string | null;
  addressStreet: string | null;
  addressNumber: string | null;
  addressComplement: string | null;
  addressDistrict: string | null;
  addressPostalCode: string | null;
  cityIbgeCode: string | null;
  cityName: string | null;
  state: string | null;
  nfceSeries: number;
  sefazEnvironment: string;
  issuerProvider: string;
  issuerCompanyRef: string | null;
  certificateValidUntil: Date | null;
  certificateFingerprint: string | null;
  issuanceEnabledAt: Date | null;
  serviceFeeMode: string;
  deliveryFeeMode: string;
  residualLineMode: string;
  nonProductLineCodes: unknown;
};

type CodeRow = {
  categoryId: string;
  productId: string;
  ncm: string | null;
  cfop: string | null;
  csosn: string | null;
  cstIcms: string | null;
  cest: string | null;
  origin: number | null;
  unit: string | null;
  cClassTrib: string | null;
  cstIbsCbs: string | null;
  gtin: string | null;
  source: string;
  confirmedAt: Date | null;
  confirmedBy: string | null;
};

type CodeTable = 'CategoryFiscalCode' | 'ProductFiscalCode';

/** Recusas comuns a categoria e produto: o formato de cada codigo. */
const RECUSAS_DE_CODIGO: Array<[string, Partial<CodeRow>, string]> = [
  ['NCM com 7 digitos', { ncm: '2106909' }, 'codes_check'],
  ['NCM com letra', { ncm: '2106909A' }, 'codes_check'],
  ['CFOP interestadual', { cfop: '6102' }, 'codes_check'],
  ['CFOP de entrada', { cfop: '1102' }, 'codes_check'],
  ['CFOP com letra', { cfop: '51O2' }, 'codes_check'],
  ['CSOSN fora do leiaute', { csosn: '104' }, 'codes_check'],
  ['CST do ICMS fora do leiaute', { cstIcms: '99' }, 'codes_check'],
  ['CEST com 6 digitos', { cest: '170360' }, 'codes_check'],
  ['origem 9', { origin: 9 }, 'codes_check'],
  ['origem negativa', { origin: -1 }, 'codes_check'],
  ['unidade com espaco', { unit: 'U N' }, 'codes_check'],
  ['cClassTrib com letra', { cClassTrib: '00000A' }, 'codes_check'],
  ['CST do IBS/CBS com 2 digitos', { cstIbsCbs: '00' }, 'codes_check'],
  ['origem do codigo desconhecida', { source: 'IA' }, 'source_check'],
  [
    'confirmado sem quem confirmou',
    { confirmedAt: new Date() },
    'source_check',
  ],
  ['quem confirmou sem quando', { confirmedBy: 'user-1' }, 'source_check'],
];

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Um emitente completo de Sao Paulo, com o CNPJ alfanumerico do exemplo da
 * Receita (12.ABC.345/01DE-35), ainda desligado.
 */
function profileRow(extra: Partial<ProfileRow>): Record<string, unknown> {
  const agora = new Date();
  return {
    id: randomUUID(),
    tenantId: 't',
    branchId: 'b',
    cnpj: '12ABC34501DE35',
    stateRegistration: '110042490114',
    taxRegime: 1,
    legalName: 'Cantina Bella Comercio de Alimentos Ltda',
    tradeName: 'Cantina Bella',
    addressStreet: 'Rua Augusta',
    addressNumber: '1500',
    addressComplement: 'Loja 2',
    addressDistrict: 'Consolacao',
    addressPostalCode: '01304001',
    cityIbgeCode: '3550308',
    cityName: 'Sao Paulo',
    state: 'SP',
    nfceSeries: 1,
    sefazEnvironment: 'HOMOLOGACAO',
    issuerProvider: 'FOCUS_NFE',
    issuerCompanyRef: '48213',
    certificateValidUntil: new Date('2027-10-01T00:00:00.000Z'),
    certificateFingerprint: sha256('a1'),
    issuanceEnabledAt: null,
    serviceFeeMode: 'OMIT',
    deliveryFeeMode: 'OTHER_EXPENSES',
    residualLineMode: 'OTHER_EXPENSES',
    nonProductLineCodes: null,
    createdAt: agora,
    updatedAt: agora,
    ...extra,
  };
}

/** O cadastro recem-comecado: so a filial, todo o emitente nulo. */
function profileVazio(): Partial<ProfileRow> {
  return {
    cnpj: null,
    stateRegistration: null,
    taxRegime: null,
    legalName: null,
    tradeName: null,
    addressStreet: null,
    addressNumber: null,
    addressComplement: null,
    addressDistrict: null,
    addressPostalCode: null,
    cityIbgeCode: null,
    cityName: null,
    state: null,
    issuerCompanyRef: null,
    certificateValidUntil: null,
    certificateFingerprint: null,
  };
}

/** Codigos de um prato no Simples Nacional, digitados, sem confirmacao. */
function codeRow(extra: Partial<CodeRow>): Record<string, unknown> {
  const agora = new Date();
  return {
    id: randomUUID(),
    tenantId: 't',
    branchId: 'b',
    ncm: '21069090',
    cfop: '5102',
    csosn: '102',
    cstIcms: null,
    cest: '1709600',
    origin: 0,
    unit: 'UN',
    cClassTrib: '000001',
    cstIbsCbs: '000',
    source: 'MANUAL',
    confirmedAt: null,
    confirmedBy: null,
    createdAt: agora,
    updatedAt: agora,
    ...extra,
  };
}

function codigosVazios(): Partial<CodeRow> {
  return {
    ncm: null,
    cfop: null,
    csosn: null,
    cstIcms: null,
    cest: null,
    origin: null,
    unit: null,
    cClassTrib: null,
    cstIbsCbs: null,
  };
}

/** JSON vai como texto: o driver mandaria uma lista como array do Postgres. */
function sqlValue(column: string, value: unknown): unknown {
  return column === 'nonProductLineCodes' && value !== null
    ? JSON.stringify(value)
    : value;
}

async function insertRow(
  db: Client,
  table: string,
  row: Record<string, unknown>,
): Promise<string> {
  const names = Object.keys(row);
  await db.query(
    `INSERT INTO "${table}" (${names
      .map((name) => `"${name}"`)
      .join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
    names.map((name) => sqlValue(name, row[name])),
  );
  return row.id as string;
}

function insertProfile(
  db: Client,
  f: Pick<Fixture, 'tenantId' | 'branchId'>,
  extra: Partial<ProfileRow>,
): Promise<string> {
  return insertRow(db, 'BranchFiscalProfile', {
    ...profileRow(extra),
    tenantId: f.tenantId,
    branchId: f.branchId,
  });
}

function insertCode(
  db: Client,
  table: CodeTable,
  f: Pick<Fixture, 'tenantId' | 'branchId' | 'categoryId' | 'productId'>,
  extra: Partial<CodeRow>,
): Promise<string> {
  const { categoryId, productId, gtin, ...resto } = extra;
  const row: Record<string, unknown> = {
    ...codeRow(resto),
    tenantId: f.tenantId,
    branchId: f.branchId,
  };
  if (table === 'CategoryFiscalCode') {
    row.categoryId = categoryId ?? f.categoryId;
  } else {
    row.productId = productId ?? f.productId;
    row.gtin = gtin ?? null;
  }
  return insertRow(db, table, row);
}

async function refused(
  promise: Promise<unknown>,
): Promise<{ code: string; constraint: string }> {
  try {
    await promise;
  } catch (error) {
    const pg = error as { code?: string; constraint?: string };
    return { code: pg.code ?? '', constraint: pg.constraint ?? '' };
  }
  throw new Error('a escrita deveria ter sido recusada');
}

/**
 * Tenant A com duas filiais (categoria e produto em cada) e tenant B com uma
 * filial, uma categoria e um produto: o alvo das escritas cruzadas.
 */
async function seed(
  prisma: PrismaService,
  harness: TenantIntegrationHarness,
  tenantId: string,
  otherTenantId: string,
): Promise<Fixture> {
  const catalogo = (owner: string) =>
    harness.runInTenant(owner, async () => {
      const branch = await prisma.branch.create({
        data: {
          tenantId: owner,
          name: 'Filial fiscal',
          slug: `filial-fiscal-${randomUUID()}`,
        },
      });
      const category = await prisma.category.create({
        data: { tenantId: owner, branchId: branch.id, name: 'Pratos' },
      });
      const product = await prisma.product.create({
        data: {
          tenantId: owner,
          branchId: branch.id,
          categoryId: category.id,
          name: 'Parmegiana',
          priceCents: 5_900,
        },
      });
      return {
        branchId: branch.id,
        categoryId: category.id,
        productId: product.id,
      };
    });
  const principal = await catalogo(tenantId);
  const outraFilial = await catalogo(tenantId);
  const outroTenant = await catalogo(otherTenantId);
  return {
    tenantId,
    branchId: principal.branchId,
    otherBranchId: outraFilial.branchId,
    otherTenantBranchId: outroTenant.branchId,
    categoryId: principal.categoryId,
    otherBranchCategoryId: outraFilial.categoryId,
    otherTenantCategoryId: outroTenant.categoryId,
    productId: principal.productId,
    otherBranchProductId: outraFilial.productId,
    otherTenantProductId: outroTenant.productId,
    userRef: randomUUID(),
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
