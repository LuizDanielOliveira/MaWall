import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { PrismaService } from './prisma.service';

/**
 * Prova do backfill 20260815060000_backfill_default_floor_objects.
 *
 * Ate esta onda, o provisionamento super-admin gravava a planta default so no
 * JSON legado (`FloorMap.data.objects`/`fixedObjects`) e nenhuma linha de
 * FloorObject: toda conta nova nascia com o kit incompleto. O reparo e a
 * migracao de dados acima; este spec executa o arquivo SQL VERBATIM contra um
 * mundo semeado na forma historica e prova:
 *
 *   1. o reparo: mapa ativo sem FloorObject ganha as linhas — cada mesa do
 *      JSON vinculada a mesa REAL da filial por codigo, mais os fixos
 *      canonicos; entrada sem mesa correspondente e tipo fora do canonico NAO
 *      viram linha;
 *   2. o escopo: mapa ja tocado (com qualquer FloorObject) fica intocado, e
 *      mapa INATIVO fica fora;
 *   3. a idempotencia: rodar o arquivo de novo nao insere nada.
 *
 * SEED CRU DE PROPOSITO: o codigo atual de provisionamento ja cria as linhas
 * (default-floor-map.ts), entao so o INSERT direto reproduz a forma antiga.
 */

const MIGRATION_SQL = readFileSync(
  join(
    __dirname,
    '..',
    '..',
    'prisma',
    'migrations',
    '20260815060000_backfill_default_floor_objects',
    'migration.sql',
  ),
  'utf8',
);

const LEGACY_DATA = {
  version: 1,
  width: 900,
  height: 620,
  theme: 'premium-operational',
  objects: [
    {
      id: 'table_01',
      type: 'table',
      tableCode: '01',
      x: 80,
      y: 100,
      width: 86,
      height: 86,
      rotation: 0,
      shape: 'round',
      capacity: 4,
    },
    {
      id: 'table_02',
      type: 'table',
      tableCode: '02',
      x: 240,
      y: 100,
      width: 86,
      height: 86,
      rotation: 0,
      shape: 'round',
      capacity: 4,
    },
    {
      // Entrada legada SEM mesa correspondente: nao pode inventar vinculo.
      id: 'table_99',
      type: 'table',
      tableCode: '99',
      x: 400,
      y: 100,
      width: 86,
      height: 86,
    },
  ],
  fixedObjects: [
    {
      id: 'bar_main',
      type: 'bar',
      label: 'Bar',
      x: 40,
      y: 20,
      width: 300,
      height: 54,
    },
    {
      id: 'kitchen_main',
      type: 'kitchen',
      label: 'Cozinha',
      x: 560,
      y: 20,
      width: 260,
      height: 80,
    },
    {
      id: 'entrance_main',
      type: 'entrance',
      label: 'Entrada',
      x: 380,
      y: 560,
      width: 140,
      height: 40,
    },
    {
      // Tipo fora da lista canonica: fica fora do reparo.
      id: 'weird_main',
      type: 'dance_floor',
      label: 'Pista',
      x: 10,
      y: 10,
      width: 50,
      height: 50,
    },
  ],
};

describe('default floor objects backfill migration', () => {
  let prisma: PrismaService;
  let migrationRunner: Client;

  let tenantId: string;
  let branchIncompleteId: string;
  let branchTouchedId: string;
  let incompleteMapId: string;
  let touchedMapId: string;
  let inactiveMapId: string;
  let table01Id: string;
  let table02Id: string;
  let touchedObjectId: string;
  const tenantHarness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      tenantHarness.runInTenant(tenantId, callback),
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

    prisma = tenantHarness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();

    // O runner da migracao e um Client pg cru: o arquivo tem multiplos
    // statements (SETs + INSERT) e precisa rodar exatamente como o
    // `prisma migrate deploy` o rodaria — verbatim, sem parafrase.
    const url = new URL(databaseUrl);
    url.searchParams.delete('schema');
    migrationRunner = new Client({ connectionString: url.toString() });
    await migrationRunner.connect();
    await migrationRunner.query(`SET search_path TO public`);

    tenantId = randomUUID();
    const suffix = tenantId.slice(0, 8);
    await tenantHarness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Floor Backfill Proof',
        slug: `floor-backfill-${suffix}`,
      },
    });
    await tenantFixture.runInTenant(() => seedHistoricalWorld(suffix));
  });

  afterAll(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.floorObject.deleteMany({ where: { tenantId } });
      await prisma.restaurantTable.deleteMany({ where: { tenantId } });
      await prisma.floorArea.deleteMany({ where: { tenantId } });
      await prisma.floorMap.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
    await migrationRunner.end();
    await prisma.onModuleDestroy();
  });

  ti(
    'repairs the incomplete active map: linked table objects plus canonical fixed objects',
    async () => {
      await migrationRunner.query(MIGRATION_SQL);

      const objects = await prisma.floorObject.findMany({
        where: { floorMapId: incompleteMapId },
        orderBy: [{ type: 'asc' }, { label: 'asc' }],
      });

      const tableObjects = objects.filter((object) => object.type === 'table');
      const fixedObjects = objects.filter((object) => object.type !== 'table');

      // As duas mesas reais foram vinculadas; a entrada '99' (sem mesa) nao.
      expect(tableObjects).toHaveLength(2);
      expect(tableObjects.map((object) => object.tableId).sort()).toEqual(
        [table01Id, table02Id].sort(),
      );
      const table01 = tableObjects.find(
        (object) => object.tableId === table01Id,
      );
      expect(table01?.label).toBe('Mesa 01');
      expect(Number(table01?.x)).toBe(80);
      expect(Number(table01?.y)).toBe(100);
      expect(Number(table01?.width)).toBe(86);
      expect(table01?.metadata).toMatchObject({
        shape: 'round',
        capacity: 4,
      });

      // Fixos canonicos entram; o tipo desconhecido fica fora.
      expect(fixedObjects.map((object) => object.type).sort()).toEqual([
        'bar',
        'entrance',
        'kitchen',
      ]);
      expect(fixedObjects.every((object) => object.tableId === null)).toBe(
        true,
      );
    },
  );

  ti('leaves a map that already has any floor object untouched', async () => {
    const objects = await prisma.floorObject.findMany({
      where: { floorMapId: touchedMapId },
    });

    // So o objeto que o editor gravou; nada foi somado do JSON legado.
    expect(objects).toHaveLength(1);
    expect(objects[0]?.id).toBe(touchedObjectId);
  });

  ti('leaves an inactive empty map out of scope', async () => {
    const count = await prisma.floorObject.count({
      where: { floorMapId: inactiveMapId },
    });
    expect(count).toBe(0);
  });

  ti('is idempotent: a second run inserts nothing', async () => {
    const before = await prisma.floorObject.count({ where: { tenantId } });

    await migrationRunner.query(MIGRATION_SQL);

    const after = await prisma.floorObject.count({ where: { tenantId } });
    expect(after).toBe(before);
  });

  // -------------------------------------------------------------------------
  // Mundo historico (forma que o provisionamento atual nao produz mais)
  // -------------------------------------------------------------------------

  async function seedHistoricalWorld(suffix: string) {
    branchIncompleteId = randomUUID();
    branchTouchedId = randomUUID();
    await prisma.branch.createMany({
      data: [
        {
          id: branchIncompleteId,
          tenantId,
          name: 'Filial incompleta',
          slug: `floor-incomplete-${suffix}`,
        },
        {
          id: branchTouchedId,
          tenantId,
          name: 'Filial tocada',
          slug: `floor-touched-${suffix}`,
        },
      ],
    });

    // --- Mapa ATIVO incompleto (a vitima do kit antigo) --------------------
    incompleteMapId = randomUUID();
    await prisma.floorMap.create({
      data: {
        id: incompleteMapId,
        tenantId,
        branchId: branchIncompleteId,
        name: 'Layout Principal',
        version: 1,
        isActive: true,
        data: LEGACY_DATA,
      },
    });
    const area = await prisma.floorArea.create({
      data: {
        tenantId,
        branchId: branchIncompleteId,
        floorMapId: incompleteMapId,
        name: 'Salao Principal',
        sortOrder: 1,
      },
    });
    table01Id = randomUUID();
    table02Id = randomUUID();
    await prisma.restaurantTable.createMany({
      data: [
        {
          id: table01Id,
          tenantId,
          branchId: branchIncompleteId,
          floorAreaId: area.id,
          code: '01',
          name: 'Mesa 1',
          capacity: 4,
        },
        {
          id: table02Id,
          tenantId,
          branchId: branchIncompleteId,
          floorAreaId: area.id,
          code: '02',
          name: 'Mesa 2',
          capacity: 4,
        },
      ],
    });

    // --- Mapa ATIVO ja tocado pelo editor (guard do escopo) ----------------
    touchedMapId = randomUUID();
    await prisma.floorMap.create({
      data: {
        id: touchedMapId,
        tenantId,
        branchId: branchTouchedId,
        name: 'Layout Principal',
        version: 3,
        isActive: true,
        data: LEGACY_DATA,
      },
    });
    touchedObjectId = randomUUID();
    await prisma.floorObject.create({
      data: {
        id: touchedObjectId,
        tenantId,
        branchId: branchTouchedId,
        floorMapId: touchedMapId,
        type: 'bar',
        label: 'Bar do editor',
        x: 1,
        y: 2,
        width: 100,
        height: 40,
      },
    });

    // --- Mapa INATIVO vazio (fora do escopo) -------------------------------
    inactiveMapId = randomUUID();
    await prisma.floorMap.create({
      data: {
        id: inactiveMapId,
        tenantId,
        branchId: branchIncompleteId,
        name: 'Layout antigo',
        version: 1,
        isActive: false,
        data: LEGACY_DATA,
      },
    });
  }
});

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
