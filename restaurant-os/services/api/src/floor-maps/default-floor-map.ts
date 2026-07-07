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

  await tx.restaurantTable.createMany({
    data: Array.from({ length: tableCount }).map((_, index) => ({
      tenantId,
      branchId,
      floorAreaId: mainArea.id,
      code: String(index + 1).padStart(2, '0'),
      name: `Mesa ${index + 1}`,
      capacity: 4,
      minCapacity: 1,
      sortOrder: index + 1,
    })),
  });

  return floorMap;
}
