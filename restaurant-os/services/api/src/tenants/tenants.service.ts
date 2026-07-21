import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { AccountActionTokenType } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { AuditLogService } from '../audit/audit.service';
import { IdentityActionService } from '../auth/identity-action.service';
import { CommercialProvisioningService } from '../commercial/commercial-provisioning.service';
import { ResourceCapacityService } from '../commercial/resource-capacity.service';
import { PrismaService } from '../database/prisma.service';
import { seedDefaultFloorMap } from '../floor-maps/default-floor-map';

type ProvisionTenantInput = {
  name: string;
  ownerName: string;
  ownerEmail: string;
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
    private readonly commercialProvisioning: CommercialProvisioningService,
    private readonly capacity: ResourceCapacityService,
    private readonly identityActions: IdentityActionService,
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

  /** Drill-down de um cliente: dados, usuários (com cargos), filiais e stats. */
  async tenantDetail(id: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        slug: true,
        createdAt: true,
        branches: { select: { id: true, name: true } },
        users: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            name: true,
            email: true,
            status: true,
            createdAt: true,
            roles: { select: { role: { select: { name: true } } } },
          },
        },
      },
    });

    if (!tenant) throw new NotFoundException('Cliente não encontrado.');

    const [openSessions, openRegisters] = await Promise.all([
      this.prisma.tableSession.count({
        where: { tenantId: id, status: 'OPEN' },
      }),
      this.prisma.cashRegister.count({
        where: { tenantId: id, status: 'OPEN' },
      }),
    ]);

    return {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      createdAt: tenant.createdAt,
      branches: tenant.branches,
      users: tenant.users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        status: u.status,
        createdAt: u.createdAt,
        roles: u.roles.map((r) => r.role.name),
      })),
      stats: {
        users: tenant.users.length,
        branches: tenant.branches.length,
        openSessions,
        openRegisters,
      },
    };
  }

  /** Super-admin redefine a senha de QUALQUER usuário (cross-tenant). Auditado. */
  platformResetPasswordLink(actorEmail: string, userId: string) {
    return this.identityActions.issuePlatformResetLink(actorEmail, userId);
  }

  /** Super-admin troca o e-mail (login) de qualquer usuário. Auditado. */
  async platformUpdateEmail(actorEmail: string, userId: string, email: string) {
    const normalized = (email ?? '').trim().toLowerCase();
    if (!/.+@.+\..+/.test(normalized)) {
      throw new BadRequestException('E-mail inválido.');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, tenantId: true, branchId: true, email: true },
    });
    if (!user) throw new NotFoundException('Usuário não encontrado.');

    const clash = await this.prisma.user.findFirst({
      where: { email: normalized, id: { not: userId } },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException('Já existe um usuário com este e-mail.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.user.update({
        where: { id: userId },
        data: { email: normalized, authVersion: { increment: 1 } },
      });
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.accountActionToken.updateMany({
        where: { userId, consumedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return result;
    });

    await this.auditLogService
      .create({
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId,
        action: 'platform.user_email_changed',
        entity: 'User',
        entityId: userId,
        metadata: { by: actorEmail, from: user.email, to: normalized },
      })
      .catch(() => undefined);

    return { id: updated.id, email: updated.email };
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

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });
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

    // A senha sentinela e aleatoria e desconhecida por todos. O titular define
    // a propria credencial ao consumir o convite de uso unico.
    const passwordHash = await argon2.hash(randomBytes(48).toString('hex'));

    const result = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({ data: { name, slug } });
      await this.commercialProvisioning.provisionTrialWithin(
        tx,
        tenant.id,
        actorEmail,
      );

      await this.capacity.assertBranchCreationAllowedWithin(tx, tenant.id);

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

      await this.capacity.assertUserActivationAllowedWithin(tx, tenant.id);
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
          data: {
            tenantId: tenant.id,
            userId: owner.id,
            roleId: ownerRoleId,
          },
        });
      }

      const invite = await this.identityActions.issueWithin(tx, {
        userId: owner.id,
        type: AccountActionTokenType.OWNER_INVITE,
        createdBy: actorEmail,
      });

      // Provisionamento e auditoria formam uma unica unidade: se o registro
      // obrigatorio falhar, a conta e o convite tambem sao revertidos.
      await this.auditLogService.createWithin(tx, {
        tenantId: tenant.id,
        branchId: branch.id,
        userId: owner.id,
        action: 'platform.tenant_provisioned',
        entity: 'Tenant',
        entityId: tenant.id,
        metadata: {
          name: tenant.name,
          ownerEmail: email,
          by: actorEmail,
          inviteExpiresAt: invite.expiresAt.toISOString(),
        },
      });

      return { tenant, branch, owner, invite };
    });

    return {
      id: result.tenant.id,
      name: result.tenant.name,
      slug: result.tenant.slug,
      ownerEmail: email,
      activation: {
        expiresAt: result.invite.expiresAt,
        actionUrl: this.identityActions.actionUrl(
          result.invite,
          AccountActionTokenType.OWNER_INVITE,
        ),
      },
    };
  }
}
