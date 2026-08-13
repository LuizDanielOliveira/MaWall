import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Regionalization } from '@restaurant-os/money-core';
import type { PrismaService } from '../database/prisma.service';

type RegionalizationClient = Pick<
  Prisma.TransactionClient | PrismaService,
  'branch'
>;

export type BranchRegionalization = Regionalization & {
  branchId: string;
  tenantId: string;
};

export async function readBranchRegionalization(
  prisma: RegionalizationClient,
  scope: { tenantId: string; branchId: string },
): Promise<BranchRegionalization> {
  const branch = await prisma.branch.findUnique({
    where: {
      tenantId_id: { tenantId: scope.tenantId, id: scope.branchId },
    },
    select: {
      id: true,
      tenantId: true,
      timezone: true,
      currency: true,
      locale: true,
    },
  });
  if (!branch) {
    throw new BadRequestException('Filial ativa não encontrada.');
  }
  return {
    branchId: branch.id,
    tenantId: branch.tenantId,
    timeZone: branch.timezone,
    currency: branch.currency,
    locale: branch.locale,
  };
}
