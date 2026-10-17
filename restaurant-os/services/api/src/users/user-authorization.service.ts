import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { isSuperAdminEmail } from '../auth/super-admin';
import {
  applyWaiterFinancialBoundary,
  FINANCIAL_ROLE_KEYS,
} from '../auth/waiter-financial-boundary';
import { PrismaService } from '../database/prisma.service';

type AuthorizationContext = {
  id: string;
  tenantId: string;
  email: string;
  permissions: Set<string>;
};

/**
 * Política de teto de privilégio aplicada no servidor.
 *
 * Ter `user.manage`/`role.manage` autoriza administrar, mas nunca criar ou
 * atribuir um conjunto de permissões que o próprio ator não possui. Assim um
 * gerente não consegue promover a si/terceiros a owner nem tomar uma conta
 * mais privilegiada por reset de senha ou troca de e-mail.
 */
@Injectable()
export class UserAuthorizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async assertCanUseEmail(actor: JwtPayload, email: string) {
    const normalized = email.trim().toLowerCase();
    if (!this.isReservedSuperAdminEmail(normalized)) return;

    const context = await this.actorContext(actor);
    if (!this.isReservedSuperAdminEmail(context.email)) {
      throw new ForbiddenException(
        'E-mail reservado à administração da plataforma.',
      );
    }
  }

  async assertCanManageUser(actor: JwtPayload, targetUserId: string) {
    const [context, target] = await Promise.all([
      this.actorContext(actor),
      this.prisma.user.findFirst({
        where: { id: targetUserId, tenantId: actor.tenantId },
        select: {
          id: true,
          email: true,
          roles: {
            select: {
              role: {
                select: {
                  permissions: {
                    select: { permission: { select: { key: true } } },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    if (!target) {
      // O serviço chamador normalmente transforma esse caso em 404 antes.
      // Falhar fechado aqui evita bypass em usos futuros da política.
      throw new ForbiddenException('Usuário fora do escopo autorizado.');
    }

    if (
      this.isReservedSuperAdminEmail(target.email) &&
      !this.isReservedSuperAdminEmail(context.email)
    ) {
      throw new ForbiddenException(
        'Conta da plataforma não pode ser administrada por este usuário.',
      );
    }

    const targetPermissions = target.roles.flatMap(({ role }) =>
      role.permissions.map(({ permission }) => permission.key),
    );
    this.assertPermissionCeiling(context, targetPermissions);
  }

  async assertCanAssignRoles(
    actor: JwtPayload,
    roleIds: string[],
    targetUserId?: string,
  ) {
    if (targetUserId === actor.sub) {
      throw new ForbiddenException(
        'A alteração do próprio cargo exige outro administrador autorizado.',
      );
    }

    const [context, roles] = await Promise.all([
      this.actorContext(actor),
      this.prisma.role.findMany({
        where: { tenantId: actor.tenantId, id: { in: [...new Set(roleIds)] } },
        select: {
          id: true,
          permissions: {
            select: { permission: { select: { key: true } } },
          },
        },
      }),
    ]);

    if (roles.length !== new Set(roleIds).size) {
      throw new BadRequestException('Um ou mais cargos são inválidos.');
    }

    const requestedPermissions = roles.flatMap((role) =>
      role.permissions.map(({ permission }) => permission.key),
    );
    this.assertPermissionCeiling(context, requestedPermissions);
  }

  /**
   * Mesmo teto, aplicado sobre um DELTA de permissões já resolvido em chaves.
   *
   * Existe para os caminhos em que o grant não vem de um `roleId` escolhido
   * pelo ator, e sim de um cargo montado pelo SERVIDOR — hoje o sincronismo do
   * cargo da visão de rua (`operationalView=STREET`). Sem isto, administrar a
   * visão viraria uma porta lateral para conceder permissões que o próprio
   * ator não possui, contornando `assertCanAssignRoles`.
   *
   * Delta vazio é no-op deliberado: religar uma visão que já está ligada não
   * concede nada e não deve custar uma consulta de contexto.
   */
  async assertCanGrantPermissionKeys(
    actor: JwtPayload,
    permissionKeys: string[],
  ) {
    const requested = [...new Set(permissionKeys)];
    if (requested.length === 0) return;

    const context = await this.actorContext(actor);
    this.assertPermissionCeiling(context, requested);
  }

  async assertCanGrantPermissions(actor: JwtPayload, permissionIds: string[]) {
    const uniqueIds = [...new Set(permissionIds)];
    const [context, permissions] = await Promise.all([
      this.actorContext(actor),
      this.prisma.permission.findMany({
        where: { id: { in: uniqueIds } },
        select: { id: true, key: true },
      }),
    ]);

    if (permissions.length !== uniqueIds.length) {
      throw new BadRequestException('Uma ou mais permissões são inválidas.');
    }

    this.assertPermissionCeiling(
      context,
      permissions.map((permission) => permission.key),
    );
  }

  async assertCanManageRole(actor: JwtPayload, roleId: string) {
    const [context, role] = await Promise.all([
      this.actorContext(actor),
      this.prisma.role.findFirst({
        where: { id: roleId, tenantId: actor.tenantId },
        select: {
          permissions: {
            select: { permission: { select: { key: true } } },
          },
        },
      }),
    ]);

    if (!role) {
      throw new ForbiddenException('Cargo fora do escopo autorizado.');
    }

    this.assertPermissionCeiling(
      context,
      role.permissions.map(({ permission }) => permission.key),
    );
  }

  private async actorContext(actor: JwtPayload): Promise<AuthorizationContext> {
    const user = await this.prisma.user.findFirst({
      where: {
        id: actor.sub,
        tenantId: actor.tenantId,
        status: UserStatus.ACTIVE,
      },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        email: true,
        roles: {
          select: {
            role: {
              select: {
                key: true,
                permissions: {
                  select: { permission: { select: { key: true } } },
                },
              },
            },
          },
        },
      },
    });

    if (
      !user ||
      user.branchId !== actor.branchId ||
      user.email.toLowerCase() !== actor.email.toLowerCase()
    ) {
      throw new UnauthorizedException('Sessão revogada.');
    }

    return {
      id: user.id,
      tenantId: user.tenantId,
      email: user.email,
      permissions: new Set(
        applyWaiterFinancialBoundary(
          user.roles.map(({ role }) => role.key),
          user.roles.flatMap(({ role }) =>
            applyWaiterFinancialBoundary(
              [role.key],
              role.permissions.map(({ permission }) => permission.key),
            ),
          ),
          user.roles
            .filter(({ role }) => FINANCIAL_ROLE_KEYS.includes(role.key))
            .flatMap(({ role }) =>
              role.permissions.map(({ permission }) => permission.key),
            ),
        ),
      ),
    };
  }

  private assertPermissionCeiling(
    context: AuthorizationContext,
    requestedPermissions: string[],
  ) {
    if (
      requestedPermissions.some(
        (permission) => !context.permissions.has(permission),
      )
    ) {
      throw new ForbiddenException(
        'Não é permitido administrar privilégios superiores aos próprios.',
      );
    }
  }

  private isReservedSuperAdminEmail(email: string) {
    return isSuperAdminEmail(
      email,
      this.configService.get<string>('SUPER_ADMIN_EMAILS'),
    );
  }
}
