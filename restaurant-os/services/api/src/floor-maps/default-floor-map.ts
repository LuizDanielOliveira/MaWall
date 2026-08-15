import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Cria um salão padrão para uma filial vazia: estações (Cozinha + Bar),
 * mapa do salão com posições e N mesas numa área principal. Reutilizado tanto
 * na criação de uma conta nova quanto no botão "Criar mapa padrão".
 */
export async function seedDefaultFloorMap(
  tx: Tx,
  tenantId: string,
  branchId: string,
  tableCount = 8,
) {
  const stationCount = await tx.kitchenStation.count({ where: { branchId } });
  if (stationCount === 0) {
    await tx.kitchenStation.createMany({
      data: [
        { tenantId, branchId, name: 'Cozinha', type: 'KITCHEN', sortOrder: 1 },
        { tenantId, branchId, name: 'Bar', type: 'BAR', sortOrder: 2 },
      ],
    });
  }

  // UM mapa ativo por filial. Sem esta desativacao, duas pessoas na janela
  // stale do editor (uma criando o mapa vazio por POST /floor-maps, outra
  // clicando em "Criar salao padrao") deixavam DOIS FloorMap com isActive
  // true, e findActive podia carregar o vazio enquanto as mesas moravam no
  // outro — planta "sem mesas" persistente, sem erro nenhum. E a mesma regra
  // que create() ja aplica, agora tambem no caminho do kit padrao (usado pelo
  // botao e pelo provisionamento de conta nova).
  await tx.floorMap.updateMany({
    where: { tenantId, branchId, isActive: true },
    data: { isActive: false },
  });

  const floorMap = await tx.floorMap.create({
    data: {
      tenantId,
      branchId,
      name: 'Layout Principal',
      version: 1,
      isActive: true,
      data: {
        version: 1,
        width: 900,
        height: 620,
        theme: 'premium-operational',
        objects: Array.from({ length: tableCount }).map((_, index) => ({
          id: `table_${String(index + 1).padStart(2, '0')}`,
          type: 'table',
          tableCode: String(index + 1).padStart(2, '0'),
          x: 80 + (index % 4) * 160,
          y: 100 + Math.floor(index / 4) * 140,
          width: 86,
          height: 86,
          rotation: 0,
          shape: 'round',
          capacity: 4,
        })),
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
        ],
      },
    },
  });

  const mainArea = await tx.floorArea.create({
    data: {
      tenantId,
      branchId,
      floorMapId: floorMap.id,
      name: 'Salão Principal',
      description: 'Área principal de atendimento.',
      sortOrder: 1,
    },
  });

  // Mesas criadas uma a uma porque o kit precisa dos ids: a planta so e
  // completa quando cada mesa tem seu FloorObject VINCULADO (tableId), como no
  // gabarito do seed demo. Sem as linhas, a conta nova dependia da geometria
  // legada em `data.objects` — uma planta que renderiza mas nao e o que toda
  // conta nova deveria ter.
  const tables = [];
  for (let index = 0; index < tableCount; index += 1) {
    tables.push(
      await tx.restaurantTable.create({
        data: {
          tenantId,
          branchId,
          floorAreaId: mainArea.id,
          code: String(index + 1).padStart(2, '0'),
          name: `Mesa ${index + 1}`,
          capacity: 4,
          minCapacity: 1,
          sortOrder: index + 1,
        },
        select: { id: true },
      }),
    );
  }

  await tx.floorObject.createMany({
    data: [
      ...tables.map((table, index) => ({
        tenantId,
        branchId,
        floorMapId: floorMap.id,
        tableId: table.id,
        type: 'table',
        label: `Mesa ${String(index + 1).padStart(2, '0')}`,
        x: 80 + (index % 4) * 160,
        y: 100 + Math.floor(index / 4) * 140,
        width: 86,
        height: 86,
        rotation: 0,
        zIndex: 10,
        metadata: { shape: 'round', capacity: 4 },
      })),
      ...DEFAULT_FIXED_OBJECTS.map((object) => ({
        tenantId,
        branchId,
        floorMapId: floorMap.id,
        type: object.type,
        label: object.label,
        x: object.x,
        y: object.y,
        width: object.width,
        height: object.height,
        rotation: 0,
        zIndex: 2,
      })),
    ],
  });

  return floorMap;
}

const DEFAULT_FIXED_OBJECTS = [
  { type: 'bar', label: 'Bar', x: 40, y: 20, width: 300, height: 54 },
  { type: 'kitchen', label: 'Cozinha', x: 560, y: 20, width: 260, height: 80 },
  {
    type: 'entrance',
    label: 'Entrada',
    x: 380,
    y: 560,
    width: 140,
    height: 40,
  },
] as const;
