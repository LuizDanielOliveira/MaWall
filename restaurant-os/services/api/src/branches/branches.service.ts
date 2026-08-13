import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  async findCurrent(branchId: string | null) {
    if (!branchId) {
      throw new NotFoundException('Filial atual não definida para o usuário');
    }

    const branch = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: {
        id: true,
        tenantId: true,
        name: true,
        slug: true,
        timezone: true,
        currency: true,
        locale: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!branch) {
      throw new NotFoundException('Filial não encontrada');
    }

    return branch;
  }

  async findByTenant(tenantId: string) {
    return this.prisma.branch.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        tenantId: true,
        name: true,
        slug: true,
        timezone: true,
        currency: true,
        locale: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }
}
