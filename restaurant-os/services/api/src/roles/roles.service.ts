import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { WAITER_FINANCIAL_PERMISSIONS } from '../auth/waiter-financial-boundary';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { lockTenantAuthorityWithin } from '../database/tenant-authority-lock';
import { RealtimeService } from '../realtime/realtime.service';
import { UserAuthorizationService } from '../users/user-authorization.service';
import {
  CreateRoleDto,
  SetRolePermissionsDto,
  UpdateRoleDto,
} from './dto/role.dto';

const PROTECTED_ROLE_KEYS = ['owner', 'admin'];

/**
 * O QUE DEFINE "ADMINISTRAR" NESTA CONTA — por PERMISSAO, nunca por chave de
 * cargo.
 *
 * `assertNotLastOwnerWithin` conta `role.key in ('owner','admin')` e por isso e
 * derrotavel por um cargo chamado "Admin" que nao tem nada dentro. A invariante
 * daqui pergunta o que importa de verdade: sobrou alguem ATIVO capaz de mexer
 * em cargo e em usuario? Sem `role.manage` ninguem devolve permissao a ninguem;
 * sem `user.manage` ninguem troca o cargo de ninguem. Zerar qualquer uma das
 * duas deixa a conta so recuperavel por acesso ao banco.
 */
const ADMINISTRATION_PERMISSION_KEYS = ['role.manage', 'user.manage'] as const;

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly authorization: UserAuthorizationService,
  ) {}

  async findAll(tenantId: string) {
    const roles = await this.prisma.role.findMany({
      where: { tenantId },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      include: {
        _count: { select: { users: true, permissions: true } },
      },
    });
    return roles.map((role) => ({
      id: role.id,
      key: role.key,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      protected: PROTECTED_ROLE_KEYS.includes(role.key),
      usersCount: role._count.users,
      permissionsCount: role._count.permissions,
    }));
  }

  async findOne(tenantId: string, id: string) {
    const role = await this.getRole(tenantId, id);
    const permissions = await this.prisma.rolePermission.findMany({
      where: { roleId: role.id },
      select: { permission: { select: { id: true, key: true } } },
    });
    return {
      id: role.id,
      key: role.key,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      protected: PROTECTED_ROLE_KEYS.includes(role.key),
      permissionIds: permissions.map((rp) => rp.permission.id),
      permissionKeys: permissions.map((rp) => rp.permission.key),
    };
  }

  async create(actor: JwtPayload, dto: CreateRoleDto) {
    const key = await this.uniqueKey(actor.tenantId, dto.name);
    if (dto.permissionIds?.length) {
      await this.assertPermissions(dto.permissionIds);
      await this.authorization.assertCanGrantPermissions(
        actor,
        dto.permissionIds,
      );
    }
    const permissionIds = await this.withBaseAccess(dto.permissionIds ?? []);
    const role = await this.prisma.$transaction(async (tx) => {
      const created = await tx.role.create({
        data: {
          tenantId: actor.tenantId,
          name: dto.name.trim(),
          key,
          description: dto.description?.trim() || null,
          isSystem: false,
        },
      });
      if (permissionIds.length) {
        await tx.rolePermission.createMany({
          data: permissionIds.map((permissionId) => ({
            roleId: created.id,
            permissionId,
          })),
        });
      }
      return created;
    });
    await this.audit(actor, 'role.created', role.id, { after: role });
    this.emit(actor, 'role.created', { roleId: role.id });
    return this.findOne(actor.tenantId, role.id);
  }

  async update(actor: JwtPayload, id: string, dto: UpdateRoleDto) {
    const role = await this.getRole(actor.tenantId, id);
    await this.authorization.assertCanManageRole(actor, id);
    if (PROTECTED_ROLE_KEYS.includes(role.key)) {
      throw new BadRequestException(
        'O cargo de administrador é protegido e não pode ser editado.',
      );
    }
    const updated = await this.prisma.role.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description?.trim() || null }
          : {}),
      },
    });
    await this.audit(actor, 'role.updated', id, {
      before: role,
      after: updated,
    });
    this.emit(actor, 'role.updated', { roleId: id });
    return this.findOne(actor.tenantId, id);
  }

  async setPermissions(
    actor: JwtPayload,
    id: string,
    dto: SetRolePermissionsDto,
  ) {
    const role = await this.getRole(actor.tenantId, id);
    await this.authorization.assertCanManageRole(actor, id);
    if (PROTECTED_ROLE_KEYS.includes(role.key)) {
      throw new BadRequestException(
        'As permissões do cargo de administrador não podem ser alteradas.',
      );
    }
    await this.assertPermissions(dto.permissionIds);
    if (role.key === 'waiter') {
      const financialGrants = await this.prisma.permission.count({
        where: {
          id: { in: dto.permissionIds },
          key: { in: [...WAITER_FINANCIAL_PERMISSIONS] },
        },
      });
      if (financialGrants > 0) {
        throw new BadRequestException(
          'O cargo Garçom solicita a conta. Para receber e concluir pagamentos, atribua um cargo de Caixa ou supervisão.',
        );
      }
    }
    await this.authorization.assertCanGrantPermissions(
      actor,
      dto.permissionIds,
    );
    const permissionIds = await this.withBaseAccess(dto.permissionIds);
    const affectedUsers = await this.prisma.userRole.findMany({
      where: { roleId: id },
      select: { userId: true },
    });

    await this.prisma.$transaction(async (tx) => {
      await lockTenantAuthorityWithin(tx, actor.tenantId);
      // Fotografia ANTES da escrita: uma conta que já estava sem administrador
      // (o último foi desativado por outro caminho) não pode ficar com todo
      // `setPermissions` travado — isso seria transformar um estado ruim em
      // estado irreparável pela UI. A invariante defende a TRANSIÇÃO, não o
      // estado herdado.
      const administrationBefore = await this.countAdministrationHoldersWithin(
        tx,
        actor.tenantId,
      );
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      if (permissionIds.length > 0) {
        await tx.rolePermission.createMany({
          data: permissionIds.map((permissionId) => ({
            roleId: id,
            permissionId,
          })),
        });
      }
      // A contagem tem de rodar DEPOIS do `createMany` e DENTRO da transação:
      // medir antes responderia a pergunta errada (o cargo que está encolhendo
      // ainda apareceria como administrador) e medir fora não faria rollback.
      // O `lockTenantAuthorityWithin` acima serializa contra
      // `UsersService.setStatus`/`setRoles`, que tomam a mesma identidade de
      // lock — então dois writers não conseguem esvaziar a administração cada
      // um de um lado ao mesmo tempo.
      const administrationAfter = await this.countAdministrationHoldersWithin(
        tx,
        actor.tenantId,
      );
      for (const key of ADMINISTRATION_PERMISSION_KEYS) {
        if (administrationBefore[key] > 0 && administrationAfter[key] === 0) {
          throw new BadRequestException(
            'Esta alteração deixaria o sistema sem nenhum administrador ativo. Dê a permissão a outro cargo ou usuário antes de removê-la daqui.',
          );
        }
      }
      // Quem usa este cargo deve recarregar a sessão para refletir as permissões.
      if (affectedUsers.length > 0) {
        await tx.user.updateMany({
          where: { id: { in: affectedUsers.map(({ userId }) => userId) } },
          data: { authVersion: { increment: 1 } },
        });
      }
      await tx.refreshToken.deleteMany({
        where: { user: { roles: { some: { roleId: id } } } },
      });
    });

    await this.audit(actor, 'role.permissions_updated', id, {
      metadata: { roleId: id, permissionIds: dto.permissionIds },
    });
    this.emit(actor, 'role.updated', { roleId: id });
    this.emit(actor, 'permissions.updated', { roleId: id });
    for (const { userId } of affectedUsers) {
      this.realtimeService.disconnectUser(userId, 'permissions_changed');
    }
    return this.findOne(actor.tenantId, id);
  }

  private async getRole(tenantId: string, id: string) {
    const role = await this.prisma.role.findFirst({ where: { id, tenantId } });
    if (!role) throw new NotFoundException('Cargo não encontrado.');
    return role;
  }

  /**
   * Quantos usuários ATIVOS desta conta portam cada chave de administração.
   *
   * Conta usuário, não cargo: a pergunta é "sobrou gente capaz de administrar",
   * e um cargo cheio sem ninguém vestindo não administra nada.
   */
  private async countAdministrationHoldersWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<Record<(typeof ADMINISTRATION_PERMISSION_KEYS)[number], number>> {
    const entries = await Promise.all(
      ADMINISTRATION_PERMISSION_KEYS.map(async (key) => {
        const holders = await tx.user.count({
          where: {
            tenantId,
            status: UserStatus.ACTIVE,
            roles: {
              some: {
                role: {
                  tenantId,
                  permissions: { some: { permission: { key } } },
                },
              },
            },
          },
        });
        return [key, holders] as const;
      }),
    );
    return Object.fromEntries(entries) as Record<
      (typeof ADMINISTRATION_PERMISSION_KEYS)[number],
      number
    >;
  }

  /** Garante a permissão base de acesso ao sistema, evitando travar o usuário. */
  private async withBaseAccess(permissionIds: string[]) {
    const base = await this.prisma.permission.findUnique({
      where: { key: 'system.access' },
      select: { id: true },
    });
    const set = new Set(permissionIds);
    if (base) set.add(base.id);
    return [...set];
  }

  private async assertPermissions(permissionIds: string[]) {
    const unique = [...new Set(permissionIds)];
    if (unique.length === 0) return;
    const count = await this.prisma.permission.count({
      where: { id: { in: unique } },
    });
    if (count !== unique.length) {
      throw new BadRequestException('Uma ou mais permissões são inválidas.');
    }
  }

  private async uniqueKey(tenantId: string, name: string) {
    const base =
      name
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'cargo';
    let key = base;
    let suffix = 1;
    // CHAVE RESERVADA CONTA COMO OCUPADA, mesmo que o cargo ainda não exista.
    // Sem isto, um tenant sem o cargo clonado que criasse "Owner" ou "Admin"
    // pela tela nasceria com uma chave que `PROTECTED_ROLE_KEYS` trata como
    // cargo do sistema: imune à edição e ao apagamento por acidente de nome, e
    // com o poder de derrotar qualquer invariante que ainda olhe `role.key`.
    while (
      PROTECTED_ROLE_KEYS.includes(key) ||
      (await this.prisma.role.findFirst({
        where: { tenantId, key },
        select: { id: true },
      }))
    ) {
      key = `${base}_${suffix++}`;
    }
    return key;
  }

  private async audit(
    actor: JwtPayload,
    action: string,
    entityId: string,
    payload: { before?: unknown; after?: unknown; metadata?: unknown },
  ) {
    await this.auditLogService.create({
      tenantId: actor.tenantId,
      branchId: actor.branchId ?? null,
      userId: actor.sub,
      action,
      entity: 'Role',
      entityId,
      before: payload.before ? this.toJson(payload.before) : undefined,
      after: payload.after ? this.toJson(payload.after) : undefined,
      metadata: payload.metadata ? this.toJson(payload.metadata) : undefined,
    });
  }

  private emit(actor: JwtPayload, event: string, data: unknown) {
    if (actor.branchId) {
      this.realtimeService.emitToBranch(
        actor.tenantId,
        actor.branchId,
        event,
        data,
      );
    }
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
