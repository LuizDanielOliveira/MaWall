import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { seedDefaultFloorMap } from '../floor-maps/default-floor-map';

type ProvisionTenantInput = {
  name: string;
  ownerName: string;
  ownerEmail: string;
  ownerPassword: string;
  branchName?: string;
};

function slugify(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'conta'
  );
}

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
  ) {}

  async findCurrent(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        updatedAt: true,
        branches: {
          select: {
            id: true,
            name: true,
            slug: true,
            timezone: true,
            currency: true,
          },
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });

    if (!tenant) {
      throw new NotFoundException('Empresa não encontrada');
    }

    return tenant;
  }

  /** Lista todas as contas (somente super-admin da plataforma). */
  async listAll() {
    return this.prisma.tenant.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        _count: { select: { users: true, branches: true } },
      },
    });
  }

  /** Relatório geral: contagens agregadas de toda a plataforma. */
  async platformOverview() {
    const [tenants, users, branches, openSessions, openRegisters] =
      await Promise.all([
        this.prisma.tenant.count(),
        this.prisma.user.count(),
        this.prisma.branch.count(),
        this.prisma.tableSession.count({ where: { status: 'OPEN' } }),
        this.prisma.cashRegister.count({ where: { status: 'OPEN' } }),
      ]);

    return { tenants, users, branches, openSessions, openRegisters };
  }

  /**
   * Cria uma conta nova (tenant) completa: clona os cargos+permissões da
   * conta-modelo, cria a filial e o usuário dono. Tudo numa transação.
   */
  async provision(input: ProvisionTenantInput, actorEmail: string) {
    const email = input.ownerEmail.trim().toLowerCase();
    const name = input.name.trim();
    if (name.length < 2) {
      throw new BadRequestException('Nome da conta muito curto.');
    }

    const existingUser = await this.prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      throw new ConflictException('Já existe um usuário com esse e-mail.');
    }

    // Conta-modelo: a mais antiga que tenha cargos (a conta semeada).
    const template = await this.prisma.tenant.findFirst({
      where: { roles: { some: {} } },
      orderBy: { createdAt: 'asc' },
      include: { roles: { include: { permissions: true } } },
    });
    if (!template) {
      throw new BadRequestException(
        'Não há conta-modelo para clonar os cargos.',
      );
    }
    const ownerRoleTemplate =
      template.roles.find((role) => role.key === 'owner') ?? template.roles[0];

    let slug = slugify(name);
    if (await this.prisma.tenant.findUnique({ where: { slug } })) {
      slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const passwordHash = await argon2.hash(input.ownerPassword);

    const result = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({ data: { name, slug } });

      const branch = await tx.branch.create({
        data: {
          tenantId: tenant.id,
          name: (input.branchName ?? 'Matriz').trim() || 'Matriz',
          slug: slugify(input.branchName ?? 'matriz'),
        },
      });

      // Conta nova já nasce operacional: estações + mapa do salão padrão.
      await seedDefaultFloorMap(tx, tenant.id, branch.id);

      // Clona cada cargo do template + suas permissões para o novo tenant.
      let ownerRoleId = '';
      for (const role of template.roles) {
        const created = await tx.role.create({
          data: {
            tenantId: tenant.id,
            key: role.key,
            name: role.name,
            description: role.description,
            isSystem: role.isSystem,
          },
        });
        if (role.id === ownerRoleTemplate.id) {
          ownerRoleId = created.id;
        }
        if (role.permissions.length > 0) {
          await tx.rolePermission.createMany({
            data: role.permissions.map((rp) => ({
              roleId: created.id,
              permissionId: rp.permissionId,
            })),
          });
        }
      }

      const owner = await tx.user.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          name: input.ownerName.trim() || name,
          email,
          passwordHash,
          status: 'ACTIVE',
        },
      });
      if (ownerRoleId) {
        await tx.userRole.create({
          data: { userId: owner.id, roleId: ownerRoleId },
        });
      }

      return { tenant, branch, owner };
    });

    await this.auditLogService
      .create({
        tenantId: result.tenant.id,
        branchId: result.branch.id,
        userId: result.owner.id,
        action: 'platform.tenant_provisioned',
        entity: 'Tenant',
        entityId: result.tenant.id,
        metadata: { name: result.tenant.name, ownerEmail: email, by: actorEmail },
      })
      .catch(() => {
        /* auditoria best-effort */
      });

    return {
      id: result.tenant.id,
      name: result.tenant.name,
      slug: result.tenant.slug,
      ownerEmail: email,
    };
  }
}
