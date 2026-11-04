import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { pickDefaultStation } from '../products/sale-availability';
import { CreateKitchenStationDto } from './dto/create-kitchen-station.dto';
import { UpdateKitchenStationDto } from './dto/update-kitchen-station.dto';

@Injectable()
export class KitchenStationsService {
  constructor(private readonly prisma: PrismaService) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  async findAll(user: JwtPayload) {
    const branchId = this.getBranchId(user);

    const stations = await this.prisma.kitchenStation.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        name: true,
        type: true,
        isActive: true,
        sortOrder: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            products: true,
            orderItems: true,
            kitchenTickets: true,
          },
        },
      },
    });
    // O painel nao reescreve a regra da praca padrao: pergunta qual e. O
    // formulario de produto novo nasce nela, e a lista mostra quem recebe o que
    // esta sem praca.
    const fallback = pickDefaultStation(
      stations.filter((station) => station.isActive),
    );
    return stations.map((station) => ({
      ...station,
      isDefault: station.id === fallback?.id,
    }));
  }

  async findOne(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);

    const station = await this.prisma.kitchenStation.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        products: {
          select: {
            id: true,
            name: true,
            priceCents: true,
            isActive: true,
            isAvailable: true,
          },
          orderBy: {
            name: 'asc',
          },
        },
      },
    });

    if (!station) {
      throw new NotFoundException('Estação não encontrada');
    }

    return station;
  }

  async create(user: JwtPayload, dto: CreateKitchenStationDto) {
    const branchId = this.getBranchId(user);

    const duplicate = await this.prisma.kitchenStation.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        name: dto.name,
      },
    });

    if (duplicate) {
      throw new ConflictException('Já existe uma estação com esse nome');
    }

    const data: Prisma.KitchenStationUncheckedCreateInput = {
      tenantId: user.tenantId,
      branchId,
      name: dto.name,
      type: dto.type,
      isActive: dto.isActive ?? true,
      sortOrder: dto.sortOrder ?? 0,
    };

    return this.prisma.kitchenStation.create({ data });
  }

  async update(user: JwtPayload, id: string, dto: UpdateKitchenStationDto) {
    const branchId = this.getBranchId(user);

    const current = await this.prisma.kitchenStation.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!current) {
      throw new NotFoundException('Estação não encontrada');
    }

    if (dto.name && dto.name !== current.name) {
      const duplicate = await this.prisma.kitchenStation.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          name: dto.name,
          NOT: {
            id,
          },
        },
      });

      if (duplicate) {
        throw new ConflictException('Já existe uma estação com esse nome');
      }
    }

    const data: Prisma.KitchenStationUncheckedUpdateInput = {};

    if (dto.name !== undefined) data.name = dto.name;
    if (dto.type !== undefined) data.type = dto.type;
    if (dto.isActive !== undefined) data.isActive = dto.isActive;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;

    return this.prisma.kitchenStation.update({
      where: { id },
      data,
    });
  }
}
