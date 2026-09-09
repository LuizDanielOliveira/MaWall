import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { seedDefaultFloorMap } from './default-floor-map';
import { CreateFloorMapDto } from './dto/create-floor-map.dto';
import { SaveFloorMapLayoutDto } from './dto/save-floor-map-layout.dto';
import { SaveFloorMapStudioDto } from './dto/save-floor-map-studio.dto';
import { validateStudioLayout } from './floor-map-studio-layout';
import { UpdateFloorMapDto } from './dto/update-floor-map.dto';

const MAX_LAYOUT_OBJECTS = 500;
const MAX_LAYOUT_DATA_BYTES = 100_000;
const MAX_OBJECT_METADATA_BYTES = 16_000;

@Injectable()
export class FloorMapsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  async findActive(user: JwtPayload) {
    const branchId = this.getBranchId(user);

    const floorMap = await this.prisma.floorMap.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        isActive: true,
      },
      // Sem ordenacao, "o mapa ativo" era o que o banco entregasse primeiro:
      // se dois mapas ativos coexistirem por qualquer caminho, o salao podia
      // alternar entre a planta certa e uma planta vazia entre requisicoes.
      // O mais recente vence, que e a intencao de quem ativou por ultimo.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        areas: {
          orderBy: {
            sortOrder: 'asc',
          },
        },
        objects: {
          orderBy: [{ zIndex: 'asc' }, { createdAt: 'asc' }],
          include: {
            table: {
              select: {
                id: true,
                code: true,
                name: true,
                capacity: true,
                status: true,
                currentSessionId: true,
              },
            },
          },
        },
      },
    });

    if (!floorMap) {
      throw new NotFoundException('Mapa ativo não encontrado');
    }

    return floorMap;
  }

  /** Cria um salão padrão (mapa + 8 mesas + estações) para uma filial vazia. */
  async seedDefault(user: JwtPayload) {
    const branchId = this.getBranchId(user);

    const existingTables = await this.prisma.restaurantTable.count({
      where: { tenantId: user.tenantId, branchId },
    });
    if (existingTables > 0) {
      throw new BadRequestException(
        'Esta filial já tem mesas. Use "Editar mapa" para ajustar.',
      );
    }

    await this.prisma.$transaction((tx) =>
      seedDefaultFloorMap(tx, user.tenantId, branchId),
    );

    await this.auditLogService
      .create({
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'floor_map.default_seeded',
        entity: 'FloorMap',
      })
      .catch(() => {
        /* best-effort */
      });

    return this.findActive(user);
  }

  async findOne(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);

    const floorMap = await this.prisma.floorMap.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        areas: {
          orderBy: {
            sortOrder: 'asc',
          },
        },
        objects: {
          orderBy: [{ zIndex: 'asc' }, { createdAt: 'asc' }],
          include: {
            table: {
              select: {
                id: true,
                code: true,
                name: true,
                capacity: true,
                status: true,
                currentSessionId: true,
              },
            },
          },
        },
      },
    });

    if (!floorMap) {
      throw new NotFoundException('Mapa não encontrado');
    }

    return floorMap;
  }

  async create(user: JwtPayload, dto: CreateFloorMapDto) {
    const branchId = this.getBranchId(user);

    const floorMap = await this.prisma.$transaction(async (tx) => {
      if (dto.isActive) {
        await tx.floorMap.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            isActive: true,
          },
          data: {
            isActive: false,
          },
        });
      }

      return tx.floorMap.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          name: dto.name,
          isActive: dto.isActive ?? false,
          data: this.toJson(
            dto.data ?? {
              version: 1,
              width: 900,
              height: 620,
              theme: 'premium-operational',
              objects: [],
            },
          ),
        },
      });
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'floor_map.created',
      entity: 'FloorMap',
      entityId: floorMap.id,
      after: this.toJson(floorMap),
    });

    return floorMap;
  }

  async update(user: JwtPayload, id: string, dto: UpdateFloorMapDto) {
    const branchId = this.getBranchId(user);

    const current = await this.prisma.floorMap.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!current) {
      throw new NotFoundException('Mapa não encontrado');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.isActive) {
        await tx.floorMap.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            isActive: true,
            NOT: {
              id,
            },
          },
          data: {
            isActive: false,
          },
        });
      }

      const data: Prisma.FloorMapUncheckedUpdateInput = {};

      if (dto.name !== undefined) data.name = dto.name;
      if (dto.isActive !== undefined) data.isActive = dto.isActive;

      return tx.floorMap.update({
        where: { id },
        data,
      });
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'floor_map.updated',
      entity: 'FloorMap',
      entityId: updated.id,
      before: this.toJson(current),
      after: this.toJson(updated),
    });

    return updated;
  }

  async saveLayout(user: JwtPayload, id: string, dto: SaveFloorMapLayoutDto) {
    const branchId = this.getBranchId(user);

    const floorMap = await this.prisma.floorMap.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!floorMap) {
      throw new NotFoundException('Mapa não encontrado');
    }

    this.validateLayoutPayload(dto);
    await this.validateTableIds(user.tenantId, branchId, dto.objects);

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextVersion = dto.expectedVersion + 1;
      const claimed = await tx.floorMap.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          branchId,
          version: dto.expectedVersion,
        },
        data: {
          version: {
            increment: 1,
          },
          data: this.toJson({
            ...(dto.data ?? {}),
            version: nextVersion,
            objectsCount: dto.objects.length,
          }),
        },
      });

      if (claimed.count !== 1) {
        const latest = await tx.floorMap.findFirst({
          where: {
            id,
            tenantId: user.tenantId,
            branchId,
          },
          select: { version: true },
        });

        throw new ConflictException({
          code: 'FLOOR_MAP_VERSION_CONFLICT',
          message:
            'O mapa foi alterado por outra pessoa. Recarregue o layout antes de salvar novamente.',
          expectedVersion: dto.expectedVersion,
          currentVersion: latest?.version ?? null,
        });
      }

      await tx.floorObject.deleteMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          floorMapId: id,
        },
      });

      for (const object of dto.objects) {
        await tx.floorObject.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            floorMapId: id,
            tableId: object.tableId ?? null,
            type: object.type,
            label: object.label ?? null,
            x: object.x,
            y: object.y,
            width: object.width,
            height: object.height,
            rotation: object.rotation ?? 0,
            zIndex: object.zIndex ?? 0,
            locked: object.locked ?? false,
            metadata: object.metadata
              ? this.toJson(object.metadata)
              : undefined,
          },
        });
      }

      return { id, version: nextVersion };
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'floor_map.layout_saved',
      entity: 'FloorMap',
      entityId: updated.id,
      metadata: this.toJson({
        objectsCount: dto.objects.length,
        previousVersion: dto.expectedVersion,
        version: updated.version,
      }),
    });

    return this.findOne(user, id);
  }

  async findStudio(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    // Prisma may load the relation in a second query. Both reads must share
    // one snapshot so a concurrent save cannot pair an old version with a new layout.
    return this.prisma.$transaction(
      async (tx) => {
        const map = await tx.floorMap.findFirst({
          where: { id, tenantId: user.tenantId, branchId },
          select: {
            id: true,
            version: true,
            studio: { select: { layout: true } },
          },
        });
        if (!map) throw new NotFoundException('Mapa não encontrado');
        return {
          mapId: map.id,
          version: map.version,
          layout: map.studio?.layout ?? null,
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async saveStudio(user: JwtPayload, id: string, dto: SaveFloorMapStudioDto) {
    const branchId = this.getBranchId(user);
    const map = await this.prisma.floorMap.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
      select: { id: true },
    });
    if (!map) throw new NotFoundException('Mapa não encontrado');
    const layout = validateStudioLayout(dto.layout);
    const tableIds = layout.objects.flatMap((object) =>
      object.tableId ? [object.tableId] : [],
    );

    return this.prisma.$transaction(async (tx) => {
      // Even graphic bindings must belong to the authenticated restaurant.
      if (tableIds.length) {
        const count = await tx.restaurantTable.count({
          where: { id: { in: tableIds }, tenantId: user.tenantId, branchId },
        });
        if (count !== tableIds.length)
          throw new BadRequestException(
            'Um ou mais objetos usam mesa inválida',
          );
      }
      const claimed = await tx.floorMap.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          branchId,
          version: dto.expectedVersion,
        },
        data: { version: { increment: 1 } },
      });
      if (claimed.count !== 1) {
        const latest = await tx.floorMap.findFirst({
          where: { id, tenantId: user.tenantId, branchId },
          select: { version: true },
        });
        throw new ConflictException({
          code: 'FLOOR_MAP_VERSION_CONFLICT',
          message:
            'O mapa foi alterado por outra pessoa. Recarregue antes de salvar novamente.',
          expectedVersion: dto.expectedVersion,
          currentVersion: latest?.version ?? null,
        });
      }
      const saved = await tx.floorMapStudio.upsert({
        where: { floorMapId: id },
        create: { floorMapId: id, layout: this.toJson(layout) },
        update: { layout: this.toJson(layout) },
        select: { layout: true },
      });
      const version = dto.expectedVersion + 1;
      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'floor_map.studio_saved',
        entity: 'FloorMap',
        entityId: id,
        metadata: this.toJson({
          objectsCount: layout.objects.length,
          previousVersion: dto.expectedVersion,
          version,
        }),
      });
      return { mapId: id, version, layout: saved.layout };
    });
  }

  private async validateTableIds(
    tenantId: string,
    branchId: string,
    objects: Array<{ tableId?: string | null }>,
  ) {
    const tableIds = objects
      .map((object) => object.tableId)
      .filter((tableId): tableId is string => Boolean(tableId));

    if (tableIds.length === 0) {
      return;
    }

    const uniqueIds = Array.from(new Set(tableIds));

    const count = await this.prisma.restaurantTable.count({
      where: {
        id: {
          in: uniqueIds,
        },
        tenantId,
        branchId,
      },
    });

    if (count !== uniqueIds.length) {
      throw new BadRequestException('Um ou mais objetos usam mesa inválida');
    }
  }

  private validateLayoutPayload(dto: SaveFloorMapLayoutDto) {
    if (dto.objects.length > MAX_LAYOUT_OBJECTS) {
      throw new BadRequestException(
        `Layout excede o limite de ${MAX_LAYOUT_OBJECTS} objetos`,
      );
    }

    this.assertJsonSize('Dados do mapa', dto.data, MAX_LAYOUT_DATA_BYTES);

    const tableIds = dto.objects
      .map((object) => object.tableId)
      .filter((tableId): tableId is string => Boolean(tableId));
    const duplicatedTableId = tableIds.find(
      (tableId, index) => tableIds.indexOf(tableId) !== index,
    );

    if (duplicatedTableId) {
      throw new BadRequestException(
        'Uma mesa nao pode aparecer duas vezes no layout',
      );
    }

    for (const object of dto.objects) {
      this.assertJsonSize(
        'Metadados do objeto',
        object.metadata,
        MAX_OBJECT_METADATA_BYTES,
      );
    }
  }

  private assertJsonSize(label: string, value: unknown, maxBytes: number) {
    if (value === undefined || value === null) {
      return;
    }

    const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
    if (bytes > maxBytes) {
      throw new BadRequestException(
        `${label} excede o limite de ${maxBytes} bytes`,
      );
    }
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
