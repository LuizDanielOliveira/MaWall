import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import type { JwtPayload } from '../auth/auth.types';
import { hasExpiredProvisionalCredential } from '../auth/provisional-credential';
import {
  applyWaiterFinancialBoundary,
  FINANCIAL_ROLE_KEYS,
  WAITER_FINANCIAL_PERMISSIONS,
} from '../auth/waiter-financial-boundary';
import { AuditLogService } from '../audit/audit.service';
import { ResourceCapacityService } from '../commercial/resource-capacity.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { lockTenantAuthorityWithin } from '../database/tenant-authority-lock';
import {
  OWNER_ROLE_KEYS,
  assertNotLastActiveOwnerWithin,
  lockLastActiveOwnerInvariantWithin,
} from './last-active-owner';

/** Forma crua devolvida pela query de identidade (ver `findAuthUserById`). */
type AuthUserRow = {
  id: string;
  tenantId: string;
  branchId: string | null;
  email: string;
  name: string;
  authVersion: number | bigint | string;
  status: string;
  passwordConfiguredAt: Date | null;
  provisionalPasswordAt: Date | null;
  operationalView: string;
  roles: string[] | null;
  permissions: string[] | null;
  financialRolePermissions: string[] | null;
};
import { RealtimeService } from '../realtime/realtime.service';
import type {
  CreateUserDto,
  ResetPasswordDto,
  SetUserRolesDto,
  UpdateUserDto,
} from './dto/user.dto';
import {
  isPrivilegedProfile,
  privilegedPasswordIssue,
} from '../auth/password-policy';
import { UserAuthorizationService } from './user-authorization.service';

/**
 * CARGO DEDICADO DA VISAO DE RUA.
 *
 * A visao recorta a TELA; quem da autoridade continua sendo o RBAC. Sem um
 * cargo, ligar a visao num usuario sem permissao mostraria 9 secoes e abriria
 * 3 — portas pintadas na parede. Com ele, ligar a visao passa a ser um ato
 * completo: a pessoa ve o recorte E consegue operar dentro dele.
 *
 * O cargo e SOMADO aos que a pessoa ja tem, nunca substitui. Um gerente que
 * vira vendedor de rua por uma semana nao pode perder o cargo de gerente no
 * caminho — desligar a visao devolve o produto inteiro na hora, sem restaurar
 * nada de lugar nenhum, porque nada foi tirado.
 *
 * `isSystem: true` protege contra edicao acidental na tela de cargos: quem
 * mexer nas permissoes daqui muda o significado da visao para todo mundo.
 */
const STREET_VENDOR_ROLE_KEY = 'street_vendor';
const STREET_VENDOR_ROLE_NAME = 'Vendedor de rua';

/**
 * O minimo para operar as 9 secoes da visao, e nada alem disso.
 *
 * Deliberadamente sem `user.manage`, `role.*`, `floor_map.*`, `table.*`,
 * `kitchen.*`, `bar.*` e `delivery.*`: o vendedor vende, confere e ajusta o
 * proprio negocio — nao administra gente nem opera salao.
 *
 * Chaves inexistentes sao IGNORADAS em vez de derrubar a operacao: o catalogo
 * de permissoes varia entre instalacoes, e um deploy novo nao pode quebrar o
 * liga/desliga por causa de uma chave que ainda nao existe naquele banco.
 */
export const STREET_VENDOR_PERMISSION_KEYS = [
  'order.view',
  'order.create',
  'product.view',
  'inventory.view',
  'customer.view',
  'bill.view',
  // Vender sem poder RECEBER nao e vender. A venda direta nasce em
  // PAYMENT_REQUESTED (direct-order.service.ts): sem estas duas, cada venda de
  // rua virava conta aberta esperando um segundo humano fechar em dois atos.
  // O vendedor cobra e encerra a propria venda — que e o ato inteiro.
  'bill.payment.register',
  'bill.close',
  'cash_register.view',
  'report.view',
  'settings.view',
];

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly authorization: UserAuthorizationService,
    private readonly capacity: ResourceCapacityService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
  ) {}

  async findByEmail(email: string) {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'identity-resolution',
        owner: 'UsersService.resolveIdentity',
        reason: 'Resolver email global no início do fluxo de autenticação',
      },
      () =>
        this.prisma.user.findUnique({
          where: { email },
          include: {
            roles: {
              include: {
                role: {
                  include: {
                    permissions: {
                      include: {
                        permission: true,
                      },
                    },
                  },
                },
              },
            },
          },
        }),
    );
  }

  /**
   * Identidade + cargos + permissões numa ÚNICA ida ao banco.
   *
   * Este é o caminho mais quente do sistema: o `JwtAuthGuard` o executa em TODA
   * requisição autenticada (356 rotas), e o gateway de realtime o executa na
   * conexão e no sweep periódico de reautorização.
   *
   * Antes, era um `include` de quatro níveis
   * (user → roles → role → permissions → permission). Como o schema não habilita
   * `previewFeatures = ["relationJoins"]`, a estratégia padrão do Prisma para
   * `include` aninhado é **uma query por nível de relação** — cinco statements e
   * cinco aquisições de um pool de dez, antes de o handler começar.
   *
   * NÃO há cache aqui, de propósito. Cachear exigiria uma chave, e a única
   * disponível sem consultar o banco é o `authVersion` do próprio JWT — o que
   * inverteria a garantia: um usuário revogado (authVersion incrementado no
   * banco) continuaria batendo numa entrada de cache com a versão antiga, e a
   * comparação do guard passaria. O banco precisa continuar sendo a autoridade.
   */
  async findAuthUserById(userId: string) {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'identity-resolution',
        owner: 'UsersService.resolveIdentity',
        reason:
          'Revalidar identidade global antes de vincular o tenant da sessão',
      },
      () => this.findAuthUserByIdWithinSystemScope(userId),
    );
  }

  private async findAuthUserByIdWithinSystemScope(userId: string) {
    const rows = await this.prisma.$queryRaw<AuthUserRow[]>(Prisma.sql`
      SELECT
        u."id",
        u."tenantId",
        u."branchId",
        u."email",
        u."name",
        u."authVersion",
        u."status"::text AS "status",
        u."passwordConfiguredAt",
        u."provisionalPasswordAt",
        -- Uma coluna a mais na MESMA query. Buscar a visao num segundo SELECT
        -- custaria uma ida ao banco em cada uma das 356 rotas autenticadas, que
        -- e exatamente o que esta query foi escrita para evitar.
        u."operationalView"::text AS "operationalView",
        COALESCE(
          ARRAY(
            SELECT DISTINCT r."key"
            FROM "UserRole" ur
            JOIN "Role" r ON r."id" = ur."roleId"
            WHERE ur."userId" = u."id"
          ),
          ARRAY[]::text[]
        ) AS "roles",
        COALESCE(
          ARRAY(
            SELECT DISTINCT p."key"
            FROM "UserRole" ur
            JOIN "Role" r ON r."id" = ur."roleId"
            JOIN "RolePermission" rp ON rp."roleId" = ur."roleId"
            JOIN "Permission" p ON p."id" = rp."permissionId"
            WHERE ur."userId" = u."id"
              AND (
                r."key" <> 'waiter'
                OR p."key" NOT IN (${Prisma.join(WAITER_FINANCIAL_PERMISSIONS)})
              )
          ),
          ARRAY[]::text[]
        ) AS "permissions",
        COALESCE(
          ARRAY(
            SELECT DISTINCT p."key"
            FROM "UserRole" ur
            JOIN "Role" r ON r."id" = ur."roleId"
            JOIN "RolePermission" rp ON rp."roleId" = ur."roleId"
            JOIN "Permission" p ON p."id" = rp."permissionId"
            WHERE ur."userId" = u."id"
              AND r."key" IN (${Prisma.join(FINANCIAL_ROLE_KEYS)})
              AND p."key" IN (${Prisma.join(WAITER_FINANCIAL_PERMISSIONS)})
          ),
          ARRAY[]::text[]
        ) AS "financialRolePermissions"
      FROM "User" u
      WHERE u."id" = ${userId}
      LIMIT 1
    `);

    const user = rows[0];

    // Usuário desativado/bloqueado perde acesso imediatamente, mesmo com
    // um access token ainda válido (não dependemos da expiração do JWT).
    if (
      !user ||
      user.status !== UserStatus.ACTIVE ||
      hasExpiredProvisionalCredential(user)
    ) {
      return null;
    }

    return {
      id: user.id,
      tenantId: user.tenantId,
      branchId: user.branchId,
      email: user.email,
      name: user.name,
      // `authVersion` é `Int` no schema, mas o driver pode devolvê-lo como
      // BigInt/string em SQL bruto. O guard compara com `===` contra o número do
      // JWT, então normalizar aqui é obrigatório — sem isto toda sessão cairia.
      authVersion: Number(user.authVersion),
      // Recorte de tela, nunca de autoridade: quem consome isto no frontend
      // INTERSECTA as secoes da visao com estas mesmas `permissions`. A visao
      // some da resposta como texto simples justamente para nao virar um
      // segundo eixo de permissao por engano.
      operationalView: user.operationalView,
      roles: user.roles ?? [],
      permissions: applyWaiterFinancialBoundary(
        user.roles ?? [],
        user.permissions ?? [],
        user.financialRolePermissions ?? [],
      ),
    };
  }

  async findByTenant(tenantId: string) {
    const users = await this.prisma.user.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        name: true,
        email: true,
        status: true,
        operationalView: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        roles: {
          select: {
            role: { select: { id: true, key: true, name: true } },
          },
        },
      },
    });
    return users.map((user) => ({
      ...user,
      roles: user.roles.map((userRole) => userRole.role),
    }));
  }

  async findOneDetail(tenantId: string, id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        name: true,
        email: true,
        status: true,
        operationalView: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        roles: {
          select: {
            role: {
              select: {
                id: true,
                key: true,
                name: true,
                permissions: {
                  select: { permission: { select: { key: true } } },
                },
              },
            },
          },
        },
      },
    });
    if (!user) throw new NotFoundException('Usuário não encontrado.');

    const permissions = Array.from(
      new Set(
        user.roles.flatMap((userRole) =>
          userRole.role.permissions.map((rp) => rp.permission.key),
        ),
      ),
    ).sort();

    return {
      ...user,
      roles: user.roles.map((userRole) => ({
        id: userRole.role.id,
        key: userRole.role.key,
        name: userRole.role.name,
      })),
      permissions,
    };
  }

  async create(actor: JwtPayload, dto: CreateUserDto) {
    const email = dto.email.trim().toLowerCase();
    await this.authorization.assertCanUseEmail(actor, email);
    // `User.email` e unique GLOBAL, entao a colisao que este check existe para
    // detectar e com QUALQUER tenant — por isso o `where` nao leva tenantId.
    // A consequencia de ler a LINHA aqui e que ela pode pertencer a outro
    // cliente, e o guard de isolamento (database/tenant-guard.extension.ts)
    // classifica linha alheia devolvida como violacao kind=result: em modo
    // `enforce` este 409 legitimo viraria erro de isolamento. `count` responde
    // exatamente a pergunta do check (o e-mail ja existe?) sem materializar a
    // linha — nao ha dado alheio para vazar nem para o guard barrar. Estreitar
    // com `select` tambem esconderia a linha, mas esconderia junto a violacao:
    // cegaria o guard em vez de dispensa-lo.
    const emailTaken = await this.prisma.user.count({ where: { email } });
    if (emailTaken > 0) {
      throw new ConflictException('Já existe um usuário com este email.');
    }
    this.assertKeepsAtLeastOneRole(dto.roleIds);
    await this.assertRolesInTenant(actor.tenantId, dto.roleIds);
    await this.authorization.assertCanAssignRoles(actor, dto.roleIds);
    await this.assertPasswordStrength(actor, dto.password, {
      roleIds: dto.roleIds,
      email,
      name: dto.name,
    });

    const branch = await this.prisma.branch.findFirst({
      where: {
        tenantId: actor.tenantId,
        ...(actor.branchId ? { id: actor.branchId } : {}),
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!branch) throw new BadRequestException('Filial não encontrada.');

    const passwordHash = await argon2.hash(dto.password);
    const user = await this.prisma.$transaction(async (tx) => {
      await this.capacity.assertUserActivationAllowedWithin(tx, actor.tenantId);
      const created = await tx.user.create({
        data: {
          tenantId: actor.tenantId,
          branchId: branch.id,
          name: dto.name.trim(),
          email,
          passwordHash,
          passwordConfiguredAt: new Date(),
          status: UserStatus.ACTIVE,
        },
      });
      await tx.userRole.createMany({
        data: dto.roleIds.map((roleId) => ({
          tenantId: actor.tenantId,
          userId: created.id,
          roleId,
        })),
      });
      return created;
    });

    await this.audit(actor, 'user.created', user.id, {
      after: this.safe(user),
    });
    this.emit(actor, 'user.created', { userId: user.id });
    return this.findOneDetail(actor.tenantId, user.id);
  }

  async update(actor: JwtPayload, id: string, dto: UpdateUserDto) {
    const user = await this.getUser(actor.tenantId, id);
    await this.authorization.assertCanManageUser(actor, id);
    if (dto.email) {
      const email = dto.email.trim().toLowerCase();
      await this.authorization.assertCanUseEmail(actor, email);
      // Mesma colisao global do `create`, mesma forma. O `select: { id: true }`
      // que estava aqui tambem nao devolvia tenantId, mas por OMISSAO: o guard
      // so reconhece violacao de resultado quando a linha traz `tenantId`, entao
      // aquela forma apagava o alerta e mantinha o acesso a linha alheia.
      const clashes = await this.prisma.user.count({
        where: { email, id: { not: id } },
      });
      if (clashes > 0)
        throw new ConflictException('Já existe um usuário com este email.');
    }
    // Ligar a visao de rua ANEXA um cargo (ver `syncStreetVendorRole`): isto e
    // concessao de permissao, nao recorte de tela, e passa pelo MESMO teto de
    // `setRoles`. Sem este assert, `user.manage` viraria porta lateral para
    // distribuir `bill.close`/`bill.payment.register` a terceiros — ou a si
    // mesmo — sem possui-los.
    if (dto.operationalView === 'STREET') {
      await this.authorization.assertCanGrantPermissionKeys(
        actor,
        await this.resolveStreetVendorGrant(user.tenantId, id),
      );
    }
    let grantsChanged = false;
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.operationalView !== undefined) {
        await lockTenantAuthorityWithin(tx, user.tenantId);
      }
      let result = await tx.user.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.email !== undefined
            ? {
                email: dto.email.trim().toLowerCase(),
                authVersion: { increment: 1 },
              }
            : {}),
          ...(dto.operationalView !== undefined
            ? { operationalView: dto.operationalView }
            : {}),
        },
      });
      if (dto.operationalView !== undefined) {
        grantsChanged = await this.syncStreetVendorRole(
          tx,
          user.tenantId,
          id,
          dto.operationalView,
        );
        // MESMO PISO DE CARGO, OUTRA PORTA. Desligar a visao DESANEXA o cargo
        // dedicado; quando ele era o unico cargo da pessoa, o desligamento a
        // deixa com nenhum — o mesmo usuario preso que `setRoles` passou a
        // recusar, entrando por `PATCH /users/:id`. O COUNT so roda quando um
        // vinculo morreu de verdade (ligar nunca zera), e o throw derruba a
        // transacao inteira: ou a visao e o cargo mudam juntos, ou nada muda.
        if (grantsChanged) {
          await this.assertStillHasRoleWithin(tx, user.tenantId, id);
        }
      }
      // A visao em si e recorte de tela; o CARGO que ela anexa/desanexa nao e.
      // Quando o vinculo muda de verdade, a credencial emitida antes precisa
      // morrer — mesma cerimonia de `setRoles`, senao um access token antigo
      // segue valendo com o conjunto novo (ou com o antigo, ja revogado).
      // Trocar so a visao, sem mexer em vinculo, continua sem deslogar
      // ninguem no meio de uma venda.
      if (grantsChanged && dto.email === undefined) {
        // `updateMany` para caber o tenant no WHERE: um id sozinho nao prova a
        // quem a linha pertence, e invalidar credencial e escrita de
        // autoridade. Contagem diferente de 1 significa alvo de outra conta —
        // aborta a transacao inteira em vez de bumpar o authVersion alheio.
        const bumped = await tx.user.updateMany({
          where: { id, tenantId: user.tenantId },
          data: { authVersion: { increment: 1 } },
        });
        if (bumped.count !== 1) {
          throw new NotFoundException('Usuário não encontrado nesta conta.');
        }
        // A linha ja esta travada por este update; derivar o valor evita uma
        // ida ao banco so para a auditoria ler o numero novo.
        result = { ...result, authVersion: result.authVersion + 1 };
      }
      if (dto.email !== undefined) {
        const revokedAt = new Date();
        await tx.refreshToken.deleteMany({ where: { userId: id } });
        await tx.accountActionToken.updateMany({
          where: { userId: id, consumedAt: null, revokedAt: null },
          data: { revokedAt },
        });
      } else if (grantsChanged) {
        await tx.refreshToken.deleteMany({ where: { userId: id } });
      }
      return result;
    });
    await this.audit(actor, 'user.updated', id, {
      before: this.safe(user),
      after: this.safe(updated),
    });
    if (dto.email !== undefined) {
      this.realtimeService.disconnectUser(id, 'identity_changed');
    } else if (grantsChanged) {
      this.realtimeService.disconnectUser(id, 'roles_changed');
    }
    this.emit(actor, 'user.updated', { userId: id });
    return this.findOneDetail(actor.tenantId, id);
  }

  /**
   * Chaves que ligar a visao de rua vai CONCEDER de fato a este usuario.
   *
   * Le o cargo REAL do tenant quando ele ja existe — `isSystem` protege contra
   * clique acidental, nao contra edicao por quem tem `role.manage`, entao o
   * conjunto pode ter crescido para alem da constante — e so cai em
   * `STREET_VENDOR_PERMISSION_KEYS` quando o cargo ainda vai nascer, filtrando
   * pelo catalogo do banco exatamente como o sync faz (chave inexistente nao
   * vira permissao, logo nao entra no teto).
   *
   * Subtrai o que o alvo ja tem e devolve vazio quando o vinculo ja existe:
   * o teto vale sobre o DELTA, e religar a visao nao concede nada.
   */
  private async resolveStreetVendorGrant(tenantId: string, userId: string) {
    const role = await this.prisma.role.findFirst({
      where: { tenantId, key: STREET_VENDOR_ROLE_KEY },
      select: {
        id: true,
        permissions: { select: { permission: { select: { key: true } } } },
      },
    });

    if (role) {
      const alreadyLinked = await this.prisma.userRole.count({
        where: { tenantId, userId, roleId: role.id },
      });
      if (alreadyLinked > 0) return [];
    }

    const grantedKeys = role
      ? role.permissions.map(({ permission }) => permission.key)
      : (
          await this.prisma.permission.findMany({
            where: { key: { in: STREET_VENDOR_PERMISSION_KEYS } },
            select: { key: true },
          })
        ).map(({ key }) => key);

    const links = await this.prisma.userRole.findMany({
      where: { tenantId, userId },
      select: {
        role: {
          select: {
            permissions: { select: { permission: { select: { key: true } } } },
          },
        },
      },
    });
    const held = new Set(
      links.flatMap(({ role: linked }) =>
        linked.permissions.map(({ permission }) => permission.key),
      ),
    );
    return grantedKeys.filter((key) => !held.has(key));
  }

  /**
   * Mantem o cargo dedicado da visao de rua em dia com o campo `operationalView`.
   *
   * ADITIVO NOS DOIS SENTIDOS. Ligar ANEXA o cargo (criando-o no tenant na
   * primeira vez); desligar DESANEXA so ele e deixa todos os outros intactos.
   * O cargo em si nunca e apagado — outros usuarios podem esta-lo usando, e
   * apagar levaria junto as permissoes deles.
   *
   * IDEMPOTENTE de proposito: ligar duas vezes nao duplica vinculo e desligar
   * quem nunca teve o cargo nao falha. O admin clica o botao sem medo.
   *
   * Roda DENTRO da transacao do `update`: ou a visao e o cargo mudam juntos, ou
   * nenhum dos dois muda. Meio caminho aqui seria a pior falha possivel — uma
   * pessoa com a tela recortada e sem permissao para usar nada dela.
   *
   * Devolve `true` SOMENTE quando um vinculo nasceu ou morreu: e este booleano
   * que decide se a credencial antiga precisa ser invalidada la em cima.
   */
  private async syncStreetVendorRole(
    tx: Prisma.TransactionClient,
    tenantId: string,
    userId: string,
    view: string,
  ): Promise<boolean> {
    const role = await tx.role.findFirst({
      where: { tenantId, key: STREET_VENDOR_ROLE_KEY },
      select: { id: true },
    });

    if (view !== 'STREET') {
      if (!role) return false;
      // `tenantId` no where nao e redundancia: o gate de escopo de tenant conta
      // query sem ele, e defesa em profundidade custa nada aqui. O vinculo ja
      // seria impossivel de cruzar tenant pela FK composta [tenantId, roleId],
      // mas o codigo nao deve depender so do banco para dizer o obvio.
      const removed = await tx.userRole.deleteMany({
        where: { tenantId, userId, roleId: role.id },
      });
      return removed.count > 0;
    }

    let roleId = role?.id;
    if (!roleId) {
      const permissions = await tx.permission.findMany({
        where: { key: { in: STREET_VENDOR_PERMISSION_KEYS } },
        select: { id: true },
      });
      const created = await tx.role.create({
        data: {
          tenantId,
          key: STREET_VENDOR_ROLE_KEY,
          name: STREET_VENDOR_ROLE_NAME,
          description:
            'Cargo da visao de rua: vender, conferir e ajustar o proprio negocio. Criado automaticamente ao ligar a visao.',
          isSystem: true,
        },
      });
      if (permissions.length > 0) {
        await tx.rolePermission.createMany({
          data: permissions.map((permission) => ({
            roleId: created.id,
            permissionId: permission.id,
          })),
        });
      }
      roleId = created.id;
    }

    const existing = await tx.userRole.findFirst({
      where: { tenantId, userId, roleId },
      select: { id: true },
    });
    if (existing) return false;
    await tx.userRole.create({ data: { tenantId, userId, roleId } });
    return true;
  }

  /**
   * Corta TODAS as sessoes do usuario sem tirar a conta do ar.
   *
   * O GESTO QUE FALTAVA. Desativar ja derrubava tudo — mas desativar tira a
   * pessoa do sistema, e o caso mais comum na vida real e outro: o celular do
   * garcom sumiu, o gerente esqueceu a conta aberta no computador do salao,
   * alguem emprestou o login. O dono precisa cortar AGORA e deixar a pessoa
   * voltar com a mesma senha, sem transformar isso num incidente de RH.
   *
   * DUAS COISAS, e as duas sao necessarias:
   *  - apagar os refresh tokens impede renovar a sessao;
   *  - incrementar `authVersion` invalida NA HORA todo access token ja emitido,
   *    porque o JwtAuthGuard compara a versao contra o banco a cada requisicao.
   * So a primeira deixaria a pessoa trabalhando ate o access token expirar — e
   * "bloqueei mas ele continua lancando pedido" e pior do que nao bloquear,
   * porque o dono acredita que resolveu.
   */
  async revokeSessions(actor: JwtPayload, id: string) {
    const user = await this.getUser(actor.tenantId, id);
    await this.authorization.assertCanManageUser(actor, id);

    // `updateMany` COM tenantId, e nao `update` por id puro.
    //
    // `getUser` acima ja provou que o usuario pertence a este tenant, entao na
    // pratica o efeito e o mesmo — mas a leitura e a escrita sao dois momentos,
    // e escopo que existe so na leitura nao protege a escrita. Foi exatamente
    // este descuido que abriu um buraco no codigo de entrega de alerta em
    // 09/08/2026 (corrigido em 712fbf95): `delete({ where: { id } })` aceitava
    // um id de outro tenant. A catraca de escopo pegou a repeticao aqui.
    await this.prisma.$transaction([
      this.prisma.user.updateMany({
        where: { id, tenantId: actor.tenantId },
        data: { authVersion: { increment: 1 } },
      }),
      this.prisma.refreshToken.deleteMany({ where: { userId: id } }),
    ]);

    await this.audit(actor, 'user.sessions_revoked', id, {
      before: this.safe(user),
      after: this.safe(user),
    });
    // Derruba o socket junto: sem isto a tela do aparelho perdido continuaria
    // recebendo evento de mesa e comanda ate a proxima requisicao HTTP falhar.
    this.realtimeService.disconnectUser(id, 'sessions_revoked');
    this.emit(actor, 'user.updated', { userId: id });
    return { revoked: true };
  }

  async setStatus(actor: JwtPayload, id: string, status: UserStatus) {
    const user = await this.getUser(actor.tenantId, id);
    await this.authorization.assertCanManageUser(actor, id);
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockTenantAuthorityWithin(tx, actor.tenantId);
      await this.lockLastActiveOwnerInvariantWithin(tx, actor.tenantId);
      const current = await this.getUserOwnerStateWithin(
        tx,
        actor.tenantId,
        id,
      );
      const targetWillBeActiveOwner =
        status === UserStatus.ACTIVE &&
        current.roles.some(({ role }) => OWNER_ROLE_KEYS.includes(role.key));
      if (status !== UserStatus.ACTIVE && !targetWillBeActiveOwner) {
        await this.assertNotLastOwnerWithin(tx, actor.tenantId, id);
      }
      if (
        status === UserStatus.ACTIVE &&
        current.status !== UserStatus.ACTIVE
      ) {
        await this.capacity.assertUserActivationAllowedWithin(
          tx,
          actor.tenantId,
          id,
        );
      }
      const result = await tx.user.update({
        where: { id },
        data: { status, authVersion: { increment: 1 } },
      });
      if (status !== UserStatus.ACTIVE) {
        await tx.refreshToken.deleteMany({ where: { userId: id } });
        await tx.accountActionToken.updateMany({
          where: { userId: id, consumedAt: null, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return result;
    });
    /*
     * A TRILHA PRECISA DIZER QUAL DOS TRES ACONTECEU.
     *
     * Enquanto so existiam ativar e desativar, um ternario bastava. Com o
     * bloqueio alcancavel, o mesmo ternario passaria a gravar `user.deactivated`
     * para toda suspensao — e quem fosse investigar meses depois leria "fulano
     * foi desativado" no evento que na verdade cortou o acesso dele por
     * seguranca. Registro que descreve errado e pior que registro nenhum,
     * porque parece confiavel.
     */
    const ACAO_POR_ESTADO: Readonly<Record<UserStatus, string>> = {
      [UserStatus.ACTIVE]: 'user.activated',
      [UserStatus.INACTIVE]: 'user.deactivated',
      [UserStatus.BLOCKED]: 'user.blocked',
    };
    await this.audit(actor, ACAO_POR_ESTADO[status], id, {
      before: this.safe(user),
      after: this.safe(updated),
    });
    this.realtimeService.disconnectUser(id, 'status_changed');
    this.emit(actor, 'user.updated', { userId: id });
    return this.findOneDetail(actor.tenantId, id);
  }

  async setPassword(actor: JwtPayload, id: string, dto: ResetPasswordDto) {
    const target = await this.getUser(actor.tenantId, id);
    await this.authorization.assertCanManageUser(actor, id);
    await this.assertPasswordStrength(actor, dto.newPassword, {
      userId: id,
      email: target.email,
      name: target.name,
    });
    const passwordHash = await argon2.hash(dto.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          passwordConfiguredAt: new Date(),
          authVersion: { increment: 1 },
        },
      });
      await tx.refreshToken.deleteMany({ where: { userId: id } });
      await tx.accountActionToken.updateMany({
        where: { userId: id, consumedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
    await this.audit(actor, 'user.password_reset', id, {
      metadata: { targetUserId: id },
    });
    this.realtimeService.disconnectUser(id, 'password_changed');
    this.emit(actor, 'user.updated', { userId: id });
    return { success: true };
  }

  async setRoles(actor: JwtPayload, id: string, dto: SetUserRolesDto) {
    const user = await this.getUser(actor.tenantId, id);
    await this.authorization.assertCanManageUser(actor, id);
    this.assertKeepsAtLeastOneRole(dto.roleIds);
    await this.assertRolesInTenant(actor.tenantId, dto.roleIds);
    await this.authorization.assertCanAssignRoles(actor, dto.roleIds, id);

    const passwordResetRequired = await this.prisma.$transaction(async (tx) => {
      await lockTenantAuthorityWithin(tx, actor.tenantId);
      await this.lockLastActiveOwnerInvariantWithin(tx, actor.tenantId);
      await this.getUserOwnerStateWithin(tx, actor.tenantId, id);
      const resultingRoleKeys = await this.getRoleKeysWithin(
        tx,
        actor.tenantId,
        dto.roleIds,
      );
      const targetWillHaveOwnerRole = resultingRoleKeys.some((key) =>
        OWNER_ROLE_KEYS.includes(key),
      );
      if (!targetWillHaveOwnerRole) {
        await this.assertNotLastOwnerWithin(tx, actor.tenantId, id);
      }

      /*
       * A PROMOCAO REAVALIA A SENHA (AUTH-03, 02/09/2026).
       *
       * A senha de quem era garcom foi aceita sob o piso comum (8 caracteres).
       * Quando os cargos novos cruzam o limiar privilegiado — por chave ou por
       * permissao, ver `isPrivilegedProfile` — essa senha passa a proteger
       * gente, dinheiro e configuracao sem nunca ter sido avaliada para isso.
       * Nao existe como avalia-la agora: o servidor guarda o hash, nao a senha.
       *
       * A saida conservadora e INVALIDAR: `passwordConfiguredAt` volta a nulo
       * (a conta fica como convidada, sem senha aceita), sessoes e links
       * pendentes caem, e a proxima senha nasce por um caminho que JA avalia
       * como privilegiado — o dono redefine em Configuracoes > Usuarios
       * (`setPassword`, que le os cargos novos) ou o titular usa o link de
       * recuperacao (`identity-action.complete`, idem). Deixar a senha antiga
       * valendo "por 72h" seria liberar a mais exatamente na conta que acabou
       * de ganhar poder.
       *
       * So a TRAVESSIA dispara isto: quem ja era privilegiado teve a senha
       * avaliada no piso certo quando a definiu, e rebaixar nao amplia nada.
       */
      const wasPrivileged = await this.isPrivilegedTargetWithin(
        tx,
        actor.tenantId,
        { userId: id },
      );
      const willBePrivileged = await this.isPrivilegedTargetWithin(
        tx,
        actor.tenantId,
        { roleIds: dto.roleIds },
      );
      const passwordResetRequired = willBePrivileged && !wasPrivileged;

      await tx.userRole.deleteMany({
        where: { tenantId: actor.tenantId, userId: id },
      });
      if (dto.roleIds.length > 0) {
        await tx.userRole.createMany({
          data: dto.roleIds.map((roleId) => ({
            tenantId: actor.tenantId,
            userId: id,
            roleId,
          })),
        });
      }
      await tx.user.update({
        where: { id },
        data: {
          authVersion: { increment: 1 },
          ...(passwordResetRequired
            ? { passwordConfiguredAt: null, provisionalPasswordAt: null }
            : {}),
        },
      });
      await tx.refreshToken.deleteMany({ where: { userId: id } });
      if (passwordResetRequired) {
        // Nenhum convite ou link antigo sobrevive como segunda chave da conta
        // que acabou de ganhar poder: o proximo link nasce depois da promocao
        // e e avaliado como privilegiado ao ser consumido.
        await tx.accountActionToken.updateMany({
          where: { userId: id, consumedAt: null, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return passwordResetRequired;
    });

    await this.audit(actor, 'user.roles_updated', id, {
      before: this.safe(user),
      metadata: { roleIds: dto.roleIds, passwordResetRequired },
    });
    this.realtimeService.disconnectUser(id, 'roles_changed');
    this.emit(actor, 'user.updated', { userId: id });
    const detail = await this.findOneDetail(actor.tenantId, id);
    /*
     * A tela precisa saber que a pessoa promovida nao entra mais com a senha
     * antiga — e o dono e quem redefine (Configuracoes > Usuarios) ou o
     * titular pede o link de recuperacao. Sem este campo o desfecho so
     * apareceria quando o promovido tentasse entrar.
     */
    return { ...detail, passwordResetRequired };
  }

  private async getUser(tenantId: string, id: string) {
    const user = await this.prisma.user.findFirst({ where: { id, tenantId } });
    if (!user) throw new NotFoundException('Usuário não encontrado.');
    return user;
  }

  /**
   * Duas camadas:
   * 1. Conta privilegiada SEMPRE exige senha forte de verdade (zxcvbn ≥ 3,
   *    penalizando email/nome) — não depende de toggle. Privilegiada por chave
   *    de cargo (owner/admin/manager) OU por PERMISSAO efetiva (`user.manage`,
   *    `role.manage`, `cash_register.adjust`...; ver `password-policy.ts`):
   *    cargo criado pelo cliente carrega poder sem carregar o nome.
   * 2. Quando a filial tem "Exigir senha forte" ligado (Configurações →
   *    Segurança), exige complexidade: mín. 8 com maiúscula, minúscula e número.
   */
  private async assertPasswordStrength(
    actor: JwtPayload,
    password: string,
    target: {
      roleIds?: string[];
      userId?: string;
      email?: string;
      name?: string;
    },
  ) {
    const privileged = await this.isPrivilegedTargetWithin(
      this.prisma,
      actor.tenantId,
      target,
    );
    if (privileged) {
      const issue = privilegedPasswordIssue(password, [
        target.email,
        target.name,
      ]);
      if (issue) throw new BadRequestException(issue);
    }

    if (!actor.branchId) return;
    const settings = await this.prisma.branchSettings.findUnique({
      where: { branchId: actor.branchId },
      select: { requireStrongPassword: true },
    });
    if (!settings?.requireStrongPassword) return;
    const strong =
      password.length >= 8 &&
      /[a-z]/.test(password) &&
      /[A-Z]/.test(password) &&
      /[0-9]/.test(password);
    if (!strong) {
      throw new BadRequestException(
        'Senha forte exigida: mínimo 8 caracteres com letra maiúscula, minúscula e número.',
      );
    }
  }

  /**
   * "Este alvo e privilegiado?" — pelos cargos pedidos (`roleIds`) ou pelos
   * cargos que o usuario ja tem (`userId`). Le CHAVE e PERMISSOES de cada
   * cargo e decide pela uniao (`isPrivilegedProfile`). Aceita o client ou a
   * transacao porque `setRoles` precisa perguntar duas vezes DENTRO do lock.
   */
  private async isPrivilegedTargetWithin(
    client: Pick<Prisma.TransactionClient, 'role' | 'userRole'>,
    tenantId: string,
    target: { roleIds?: string[]; userId?: string },
  ): Promise<boolean> {
    const roleShape = {
      key: true,
      permissions: { select: { permission: { select: { key: true } } } },
    } as const;
    let roles: Array<{
      key: string;
      permissions: Array<{ permission: { key: string } }>;
    }> = [];
    if (target.roleIds?.length) {
      roles = await client.role.findMany({
        where: { tenantId, id: { in: target.roleIds } },
        select: roleShape,
      });
    } else if (target.userId) {
      const links = await client.userRole.findMany({
        where: { tenantId, userId: target.userId },
        select: { role: { select: roleShape } },
      });
      roles = links.map((link) => link.role);
    }
    return isPrivilegedProfile({
      roleKeys: roles.map((role) => role.key),
      permissionKeys: roles.flatMap((role) =>
        role.permissions.map((rp) => rp.permission.key),
      ),
    });
  }

  /**
   * PISO DE CARGO: nenhum usuario fica com a lista de cargos vazia.
   *
   * GEMEA DA REGRA QUE JA EXISTE DO LADO DO CARGO. `RolesService.withBaseAccess`
   * devolve `system.access` a qualquer cargo salvo sem ele — o sistema ja se
   * recusa a produzir cargo que nao abre nada. Faltava a metade do lado do
   * USUARIO: salvar cargos com nenhum marcado gravava zero `UserRole`, e a
   * pessoa continuava entrando (o login so checa `status = ACTIVE`) num produto
   * onde toda secao responde acesso negado. Preso por dentro, sem gesto de
   * saida, e sem nada ter avisado o admin.
   *
   * VALE PARA QUALQUER STATUS, nao so para quem esta ACTIVE. Desativar e
   * bloquear sao PORTAO, nao demolicao: o cargo tem de sobreviver ao portao
   * fechado para que reativar devolva acesso de verdade no mesmo instante. Se a
   * lista pudesse esvaziar enquanto a conta esta desativada, "reativar"
   * entregaria uma conta viva e vazia — o mesmo usuario preso, com atraso.
   *
   * OLHA SO A ENTRADA, entao dispensa transacao e leitura: nao existe estado
   * para correr contra ela, e a recusa acontece antes de qualquer escrita. A
   * invariante do ULTIMO DONO continua sendo outra coisa e continua onde
   * estava (`assertNotLastOwnerWithin`, dentro da transacao com lock): aquela
   * depende do resto do tenant, esta depende so do que foi pedido.
   *
   * A mensagem NOMEIA o gesto certo (`Desativar`/`Bloquear`, que existem em
   * `users.controller.ts`): erro que so diz "nao pode" empurra o admin a tentar
   * de novo do mesmo jeito. E nao reatribuimos cargo padrao por conta propria —
   * seria o servidor decidindo autoridade que ninguem pediu.
   */
  private assertKeepsAtLeastOneRole(roleIds: string[]) {
    if (roleIds.length > 0) return;
    throw new BadRequestException(
      'Um usuário precisa de pelo menos um cargo. Para tirar o acesso sem apagar a conta, use Desativar ou Bloquear — os cargos ficam salvos e voltam quando você reativar.',
    );
  }

  /**
   * Mesmo piso, cobrado sobre o ESTADO ja gravado dentro da transacao.
   *
   * Serve o caminho em que os cargos nao vem na requisicao: o sync do cargo da
   * visao de rua remove um vinculo que o ator nem citou. Roda depois da escrita
   * e dentro da mesma transacao, entao o `throw` faz rollback do desligamento
   * junto — a visao nao pode ficar desligada com a pessoa sem cargo nenhum.
   */
  private async assertStillHasRoleWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    userId: string,
  ) {
    const links = await tx.userRole.count({ where: { tenantId, userId } });
    if (links > 0) return;
    throw new BadRequestException(
      'Desligar a visão de rua deixaria este usuário sem nenhum cargo. Dê outro cargo a ele antes de desligar a visão — ou use Desativar/Bloquear para tirar o acesso sem apagar a conta.',
    );
  }

  private async assertRolesInTenant(tenantId: string, roleIds: string[]) {
    if (roleIds.length === 0) return;
    const count = await this.prisma.role.count({
      where: { tenantId, id: { in: roleIds } },
    });
    if (count !== new Set(roleIds).size) {
      throw new BadRequestException('Um ou mais cargos são inválidos.');
    }
  }

  /*
   * As duas invariantes do ULTIMO DONO ATIVO moram em `last-active-owner.ts`
   * desde 30/08/2026: a anonimizacao de um funcionario a pedido do titular e o
   * segundo caminho que precisa delas, e uma copia da consulta viraria duas
   * invariantes diferentes no dia em que `OWNER_ROLE_KEYS` mudasse. O
   * comportamento aqui e identico — mesmos argumentos, mesma mensagem.
   */
  private async lockLastActiveOwnerInvariantWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ) {
    await lockLastActiveOwnerInvariantWithin(tx, tenantId);
  }

  private async getUserOwnerStateWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    userId: string,
  ) {
    const user = await tx.user.findFirst({
      where: { id: userId, tenantId },
      select: {
        status: true,
        roles: { select: { role: { select: { key: true } } } },
      },
    });
    if (!user) throw new NotFoundException('Usuário não encontrado.');
    return user;
  }

  private async getRoleKeysWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    roleIds: string[],
  ) {
    if (roleIds.length === 0) return [];
    const roles = await tx.role.findMany({
      where: { tenantId, id: { in: roleIds } },
      select: { key: true },
    });
    if (roles.length !== new Set(roleIds).size) {
      throw new BadRequestException('Um ou mais cargos são inválidos.');
    }
    return roles.map((role) => role.key);
  }

  private async assertNotLastOwnerWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    userId: string,
  ) {
    await assertNotLastActiveOwnerWithin(tx, tenantId, userId);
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
      entity: 'User',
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

  private safe(user: { passwordHash?: string } & Record<string, unknown>) {
    const { passwordHash: _omit, ...rest } = user;
    void _omit;
    return rest;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
