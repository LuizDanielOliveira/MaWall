/**
 * MIGRACAO OPERACIONAL DA SEGREGACAO DE FUNCAO NO CAIXA -- ferramenta, nao
 * migracao de banco.
 *
 * A migracao 20260807230000_cash_register_duty_segregation partiu
 * `cash_register.manage` em tres chaves e concedeu `withdraw` e `adjust` a todo
 * cargo que ja tinha `manage`. Compatibilidade proposital: ninguem perde poder
 * no deploy. O que ficou aberto e o outro lado -- em conta que ja existia, quem
 * fecha o caixa continua podendo sangrar e ajustar, e so uma pessoa pode
 * decidir quem perde o que: o dono daquela conta.
 *
 * Por isso a correcao NAO e um `DO $$` dentro de uma migracao. E este comando:
 *
 *   # DIAGNOSTICO (padrao) -- varre todas as contas, escreve ZERO
 *   pnpm --filter api rbac:segregate-cash
 *
 *   # DIAGNOSTICO de uma conta so
 *   pnpm --filter api rbac:segregate-cash --tenant=demo
 *
 *   # EXECUCAO -- exige alvo nomeado, ator e motivo
 *   pnpm --filter api rbac:segregate-cash --tenant=demo --execute \
 *     --actor=dono@restaurante.com.br --reason="aprovacao por e-mail 08/08/2026"
 *
 *   # EXECUCAO com escolha explicita de cargos e chaves
 *   pnpm --filter api rbac:segregate-cash --tenant=demo --execute \
 *     --role=cashier --revoke=cash_register.withdraw,cash_register.adjust \
 *     --actor=... --reason=...
 *
 * O QUE ELE FAZ, EM UMA FRASE: revoga `cash_register.withdraw` e/ou
 * `cash_register.adjust` dos cargos escolhidos, grava um AuditLog por revogacao
 * e derruba a sessao de quem foi afetado. Ele NUNCA concede nada.
 *
 * QUATRO RECUSAS DELIBERADAS:
 *
 *   1. Sem `--execute` nao existe escrita. O gate da familia
 *      (`src/database/reset-target-gate.ts`) e o mesmo dos scripts destrutivos:
 *      host EFETIVO (`?host=` vence o hostname), alvo explicito, dry-run por
 *      padrao. Ele e REUSADO, nao copiado.
 *   2. `--whole-environment --execute` e recusado. Ler a matriz do banco
 *      inteiro e legitimo; ESCREVER nele nao, porque a aprovacao e por dono, e
 *      nao existe um ator que possa assinar pela conta dos outros.
 *   3. `--execute` sem `--actor` e sem `--reason` e recusado. A evidencia que o
 *      auditor pediu e a trilha, e trilha sem quem-e-por-que nao e evidencia.
 *   4. Revogacao que deixaria a conta sem NENHUM cargo com usuario capaz de
 *      sangrar (ou ajustar) fica bloqueada e vira aviso -- ver
 *      `planCashSegregation`.
 *
 * IDEMPOTENTE: a revogacao e um `deleteMany` por (cargo, chave). Na segunda
 * rodada o vinculo ja nao existe, `count` volta zero, e entao NADA e auditado e
 * NENHUMA sessao e derrubada -- o segundo `--execute` e silencioso de verdade,
 * nao "silencioso menos a auditoria".
 */
import 'dotenv/config';
import { Prisma, PrismaClient, UserStatus } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  DestructiveScriptGateError,
  type DestructiveScriptPlan,
  describeDestructivePlan,
  resolveDestructiveScriptPlan,
} from '../src/database/reset-target-gate';
import {
  CASH_DUTY_KEYS,
  type CashSegregationSelection,
  type CashTenantPlan,
  type CashTenantSnapshot,
  DEFAULT_SELECTION,
  REVOCABLE_CASH_KEYS,
  type RevocableCashKey,
  isRevocableCashKey,
  planCashSegregation,
  renderCashSegregationReport,
} from '../src/database/cash-duty-segregation-plan';
import { lockTenantAuthorityWithin } from '../src/database/tenant-authority-lock';

export const SCRIPT_NAME = 'rbac-segregate-cash';

/** A acao gravada na trilha. Uma linha por (cargo, chave) revogado. */
export const REVOCATION_AUDIT_ACTION = 'role.permission_revoked';

/**
 * A recusa 2, escrita uma vez so. Ela e cobrada em DOIS lugares de proposito:
 * na linha de comando (antes do gate da familia) e dentro de
 * `segregateCashDuty` (que e o que um chamador programatico atinge). Uma unica
 * constante para que as duas nunca divirjam.
 */
export const CROSS_TENANT_REFUSAL =
  `${SCRIPT_NAME} nao escreve em todas as contas de uma vez: quem aprova a perda de ` +
  'poder e o dono de CADA conta. Rode o diagnostico no ambiente inteiro, colha a ' +
  'aprovacao e execute com --tenant=<slug> por conta.';

export type SegregateCashOptions = {
  selection: CashSegregationSelection;
  /** Quem mandou. Obrigatorio em `--execute`; vira `metadata.actor`. */
  actor: string;
  /** Onde esta a aprovacao do dono. Obrigatorio em `--execute`. */
  reason: string;
  now?: Date;
};

export type SegregateCashReport = {
  executed: boolean;
  plans: readonly CashTenantPlan[];
  markdown: string;
  revoked: number;
  alreadyAbsent: number;
  sessionsReset: number;
};

type RoleRow = {
  id: string;
  tenantId: string;
  key: string;
  name: string;
  isSystem: boolean;
  _count: { users: number };
  permissions: { permission: { key: string } }[];
};

export async function segregateCashDuty(
  prisma: PrismaClient,
  plan: DestructiveScriptPlan,
  options: SegregateCashOptions,
): Promise<SegregateCashReport> {
  const wholeEnvironment = plan.scope === 'whole-environment';

  // Recusa 2. Vem antes de qualquer leitura: um erro que so aparece depois de
  // varrer o banco ensina a esperar que a varredura signifique permissao.
  if (plan.execute && wholeEnvironment) {
    throw new DestructiveScriptGateError(CROSS_TENANT_REFUSAL);
  }

  if (plan.execute && (!options.actor.trim() || !options.reason.trim())) {
    throw new DestructiveScriptGateError(
      `${SCRIPT_NAME} exige --actor=<quem mandou> e --reason=<onde esta a aprovacao do dono>: ` +
        'a evidencia pedida pela auditoria e a trilha, e trilha sem autor nao e evidencia.',
    );
  }

  if (options.selection.keys.length === 0) {
    throw new DestructiveScriptGateError(
      `--revoke precisa nomear ao menos uma de ${REVOCABLE_CASH_KEYS.join(', ')}.`,
    );
  }

  const tenants = await prisma.tenant.findMany({
    // O alvo aceita slug OU id: o dono conhece o slug, o suporte conhece o id.
    where: wholeEnvironment
      ? {}
      : { OR: [{ slug: plan.tenantSlug }, { id: plan.tenantSlug }] },
    select: { id: true, slug: true, name: true },
    orderBy: { slug: 'asc' },
  });

  if (!wholeEnvironment && tenants.length === 0) {
    throw new DestructiveScriptGateError(
      `Conta "${plan.tenantSlug}" nao existe neste banco -- nada foi tocado.`,
    );
  }

  const tenantIds = tenants.map((tenant) => tenant.id);
  const roles =
    tenantIds.length === 0
      ? []
      : ((await prisma.role.findMany({
          // Resolver os ids ANTES: um slug inexistente viraria `undefined`, o
          // Prisma leria como "sem filtro" e a varredura global voltaria pela
          // porta dos fundos.
          where: { tenantId: { in: tenantIds } },
          select: {
            id: true,
            tenantId: true,
            key: true,
            name: true,
            isSystem: true,
            _count: {
              select: {
                // Usuario INACTIVE nao consegue assumir o dever depois da
                // revogacao e, portanto, nao e portador operacional.
                users: { where: { user: { status: UserStatus.ACTIVE } } },
              },
            },
            permissions: {
              where: { permission: { key: { in: [...CASH_DUTY_KEYS] } } },
              select: { permission: { select: { key: true } } },
            },
          },
          orderBy: [{ tenantId: 'asc' }, { key: 'asc' }],
        })) as unknown as RoleRow[]);

  const snapshots: CashTenantSnapshot[] = tenants.map((tenant) => ({
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    roles: roles
      .filter((role) => role.tenantId === tenant.id)
      .map((role) => ({
        id: role.id,
        key: role.key,
        name: role.name,
        isSystem: role.isSystem,
        userCount: role._count.users,
        cashKeys: role.permissions.map((link) => link.permission.key),
      })),
  }));

  const plans = snapshots.map((snapshot) =>
    planCashSegregation(snapshot, options.selection),
  );

  const generatedAt = options.now ?? new Date();

  if (!plan.execute) {
    const markdown = renderCashSegregationReport(plans, {
      target: describeDestructivePlan(plan),
      generatedAt,
      executed: false,
      selection: options.selection,
    });
    console.log(markdown);
    return {
      executed: false,
      plans,
      markdown,
      revoked: 0,
      alreadyAbsent: 0,
      sessionsReset: 0,
    };
  }

  const applied = await applyRevocations(prisma, plans, options, generatedAt);

  const markdown = renderCashSegregationReport(applied.plans, {
    target: describeDestructivePlan(plan),
    generatedAt,
    executed: true,
    selection: options.selection,
    applied: {
      revoked: applied.revoked,
      alreadyAbsent: applied.alreadyAbsent,
      sessionsReset: applied.sessionsReset,
    },
  });
  console.log(markdown);

  return {
    executed: true,
    plans: applied.plans,
    markdown,
    revoked: applied.revoked,
    alreadyAbsent: applied.alreadyAbsent,
    sessionsReset: applied.sessionsReset,
  };
}

/**
 * Cria o mesmo client sem extensoes usado pelo comando operacional. Exportar a
 * fabrica permite que a prova de banco exercite exatamente essa fronteira sem
 * espalhar construcao direta de PrismaClient pela arvore de runtime da API.
 */
export function createCashDutyCliPrisma(databaseUrl?: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
}

async function applyRevocations(
  prisma: PrismaClient,
  plans: readonly CashTenantPlan[],
  options: SegregateCashOptions,
  generatedAt: Date,
): Promise<{
  plans: CashTenantPlan[];
  revoked: number;
  alreadyAbsent: number;
  sessionsReset: number;
}> {
  const appliedPlans: CashTenantPlan[] = [];
  let revoked = 0;
  let alreadyAbsent = 0;
  let sessionsReset = 0;

  for (const tenantPlan of plans) {
    const result = await prisma.$transaction(async (tx) => {
      await lockTenantAuthorityWithin(tx, tenantPlan.tenantId);
      await lockCashAuthorityRows(tx, tenantPlan.tenantId);

      // A fotografia externa e apenas diagnostica. A autorizacao de escrita e
      // recalculada sob os locks, dentro da mesma transacao que apaga a
      // RolePermission, para que uma mudanca de portadores nunca abra TOCTOU.
      const currentPlan = await currentTenantPlan(
        tx,
        tenantPlan.tenantId,
        options.selection,
      );
      const actorUserId = await resolveActorUserId(
        tx,
        tenantPlan.tenantId,
        options.actor,
      );
      const keys = [
        ...new Set(currentPlan.revocations.map((item) => item.permissionKey)),
      ];
      const catalog =
        keys.length === 0
          ? []
          : await tx.permission.findMany({
              where: { key: { in: keys } },
              select: { id: true, key: true },
            });
      const permissionIdByKey = new Map(
        catalog.map((permission) => [permission.key, permission.id]),
      );
      const touchedRoles = new Set<string>();
      let localRevoked = 0;
      let localAbsent = 0;

      for (const item of currentPlan.revocations) {
        const permissionId = permissionIdByKey.get(item.permissionKey);
        if (!permissionId) {
          // Chave fora do catalogo do banco: nada a revogar, e conceder para
          // depois revogar seria exatamente o que esta ferramenta nao faz.
          localAbsent += 1;
          continue;
        }

        const removed = await tx.rolePermission.deleteMany({
          where: { roleId: item.roleId, permissionId },
        });
        if (removed.count === 0) {
          localAbsent += 1;
          continue;
        }

        localRevoked += removed.count;
        touchedRoles.add(item.roleId);

        await tx.auditLog.create({
          data: {
            tenantId: item.tenantId,
            branchId: null,
            userId: actorUserId,
            action: REVOCATION_AUDIT_ACTION,
            entity: 'Role',
            entityId: item.roleId,
            before: { permissionKey: item.permissionKey, granted: true },
            after: { permissionKey: item.permissionKey, granted: false },
            metadata: {
              script: SCRIPT_NAME,
              actor: options.actor,
              reason: options.reason,
              tenantSlug: item.tenantSlug,
              roleKey: item.roleKey,
              roleName: item.roleName,
              usersInRole: item.userCount,
              origin: item.origin,
              appliedAt: generatedAt.toISOString(),
            },
          },
        });
      }

      if (touchedRoles.size === 0) {
        return {
          plan: currentPlan,
          localRevoked,
          localAbsent,
          localSessions: 0,
        };
      }

      // Revogar sem derrubar a sessao seria revogar "a partir do proximo
      // login": o JWT em maos ja carrega a permissao antiga. Mesmo gesto do
      // RolesService.setPermissions, sem o realtime (que nao existe num CLI).
      const affected = await tx.userRole.findMany({
        where: {
          tenantId: currentPlan.tenantId,
          roleId: { in: [...touchedRoles] },
        },
        select: { userId: true },
      });
      const userIds = [...new Set(affected.map((link) => link.userId))];
      if (userIds.length === 0) {
        return {
          plan: currentPlan,
          localRevoked,
          localAbsent,
          localSessions: 0,
        };
      }

      await tx.refreshToken.deleteMany({ where: { userId: { in: userIds } } });
      await tx.user.updateMany({
        where: { tenantId: currentPlan.tenantId, id: { in: userIds } },
        data: { authVersion: { increment: 1 } },
      });
      return {
        plan: currentPlan,
        localRevoked,
        localAbsent,
        localSessions: userIds.length,
      };
    });

    appliedPlans.push(result.plan);
    revoked += result.localRevoked;
    alreadyAbsent += result.localAbsent;
    sessionsReset += result.localSessions;
  }

  return { plans: appliedPlans, revoked, alreadyAbsent, sessionsReset };
}

async function lockCashAuthorityRows(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<void> {
  // Segue a ordem dos writers online: primeiro as tabelas-filho que eles
  // substituem, depois User. Antecipar um lock em Role inverteria a ordem
  // contra DELETE+INSERT de RolePermission/UserRole: o writer seguraria o
  // filho e pediria KEY SHARE no pai pelo FK, enquanto o CLI faria pai->filho.
  await tx.$queryRaw(
    Prisma.sql`
      SELECT rp."id"
      FROM "RolePermission" rp
      JOIN "Role" r ON r."id" = rp."roleId"
      JOIN "Permission" p ON p."id" = rp."permissionId"
      WHERE r."tenantId" = ${tenantId}
        AND p."key" IN (${Prisma.join(CASH_DUTY_KEYS)})
      ORDER BY rp."id"
      FOR UPDATE OF rp
    `,
  );
  await tx.$queryRaw`
    SELECT ur."id"
    FROM "UserRole" ur
    JOIN "User" u
      ON u."tenantId" = ur."tenantId" AND u."id" = ur."userId"
    WHERE ur."tenantId" = ${tenantId}
      AND u."status" = 'ACTIVE'::"UserStatus"
    ORDER BY ur."id"
    FOR UPDATE OF ur
  `;
  await tx.$queryRaw`
    SELECT u."id"
    FROM "User" u
    WHERE u."tenantId" = ${tenantId}
      AND u."status" = 'ACTIVE'::"UserStatus"
    ORDER BY u."id"
    FOR UPDATE OF u
  `;
}

async function currentTenantPlan(
  tx: Prisma.TransactionClient,
  tenantId: string,
  selection: CashSegregationSelection,
): Promise<CashTenantPlan> {
  const tenant = await tx.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { id: true, slug: true, name: true },
  });
  const roles = (await tx.role.findMany({
    where: { tenantId },
    select: {
      id: true,
      tenantId: true,
      key: true,
      name: true,
      isSystem: true,
      _count: {
        select: {
          users: { where: { user: { status: UserStatus.ACTIVE } } },
        },
      },
      permissions: {
        where: { permission: { key: { in: [...CASH_DUTY_KEYS] } } },
        select: { permission: { select: { key: true } } },
      },
    },
    orderBy: { key: 'asc' },
  })) as unknown as RoleRow[];

  return planCashSegregation(
    {
      ...tenant,
      roles: roles.map((role) => ({
        id: role.id,
        key: role.key,
        name: role.name,
        isSystem: role.isSystem,
        userCount: role._count.users,
        cashKeys: role.permissions.map((link) => link.permission.key),
      })),
    },
    selection,
  );
}

async function resolveActorUserId(
  prisma: PrismaClient | Prisma.TransactionClient,
  tenantId: string,
  actor: string,
): Promise<string | null> {
  const trimmed = actor.trim();
  if (!trimmed.includes('@')) return null;
  const user = await prisma.user.findFirst({
    where: { tenantId, email: trimmed.toLowerCase() },
    select: { id: true },
  });
  // Ator que nao e usuario desta conta (operador de plataforma, por exemplo)
  // continua nomeado em `metadata.actor`; o que nao acontece e inventar um
  // userId que aponte para gente de outra conta.
  return user?.id ?? null;
}

/* ------------------------------------------------------------------ *
 * LINHA DE COMANDO
 * ------------------------------------------------------------------ */

export function parseSelection(
  argv: readonly string[],
): CashSegregationSelection {
  const revoke = listValue(argv, '--revoke');
  const keys: RevocableCashKey[] = [];
  for (const raw of revoke) {
    const candidate = raw.includes('.') ? raw : `cash_register.${raw}`;
    if (!isRevocableCashKey(candidate)) {
      throw new DestructiveScriptGateError(
        `--revoke=${raw} nao e revogavel. Aceitas: ${REVOCABLE_CASH_KEYS.join(', ')}.`,
      );
    }
    if (!keys.includes(candidate)) keys.push(candidate);
  }

  const confirmed: RevocableCashKey[] = [];
  for (const raw of listValue(argv, '--confirm-no-holder')) {
    const candidate = raw.includes('.') ? raw : `cash_register.${raw}`;
    if (!isRevocableCashKey(candidate)) {
      throw new DestructiveScriptGateError(
        `--confirm-no-holder=${raw} nao e uma chave de caixa revogavel.`,
      );
    }
    if (!confirmed.includes(candidate)) confirmed.push(candidate);
  }

  const roleKeys = [
    ...new Set([...listValue(argv, '--role'), ...listValue(argv, '--roles')]),
  ];

  return {
    keys: keys.length > 0 ? keys : DEFAULT_SELECTION.keys,
    roleKeys,
    confirmedNoHolder: confirmed,
  };
}

/**
 * O diagnostico e LEITURA e por isso o padrao dele e o banco inteiro -- e essa a
 * pergunta que o auditor faz ("qual e a matriz hoje?"). O gate da familia exige
 * alvo explicito, entao aqui a ausencia de alvo em modo leitura e traduzida
 * para `--whole-environment`. Com `--execute` nada e traduzido: o gate cobra
 * `--tenant=<slug>` e a recusa 2 barra a escrita cruzando contas.
 */
/**
 * O que a linha de comando recusa ANTES de chamar o gate da familia.
 *
 * Existe por uma razao estreita e real: a mensagem generica do gate compartilhado
 * termina oferecendo `--whole-environment` como saida para quem esqueceu o alvo.
 * Para os outros scripts destrutivos essa oferta e honesta; para este NAO e --
 * ele recusa escrita cruzando contas. Mandar o operador de um script de
 * autoridade para uma porta que nao abre e pior do que nao dizer nada, entao a
 * recusa precisa acontece aqui, e o gate segue reusado tal como esta (nenhuma
 * mensagem da familia foi forkada).
 */
export function refuseAmbiguousExecute(argv: readonly string[]): void {
  if (!argv.includes('--execute')) return;

  if (argv.includes('--all') || argv.includes('--whole-environment')) {
    throw new DestructiveScriptGateError(CROSS_TENANT_REFUSAL);
  }

  if (!argv.some((argument) => argument.startsWith('--tenant='))) {
    throw new DestructiveScriptGateError(
      `${SCRIPT_NAME} --execute exige --tenant=<slug> (uma conta por vez). ` +
        'Este comando nao aceita --whole-environment com --execute: a aprovacao da perda ' +
        'de poder e do dono de CADA conta. Para ver a matriz do banco inteiro, rode sem ' +
        '--execute.',
    );
  }
}

export function argvForGate(argv: readonly string[]): string[] {
  const hasTarget =
    argv.some((argument) => argument.startsWith('--tenant=')) ||
    argv.includes('--whole-environment') ||
    argv.includes('--all');
  const execute = argv.includes('--execute');
  const normalized = argv.map((argument) =>
    argument === '--all' ? '--whole-environment' : argument,
  );
  if (hasTarget || execute) return normalized;
  return [...normalized, '--whole-environment'];
}

function listValue(argv: readonly string[], name: string): string[] {
  const prefix = `${name}=`;
  return argv
    .filter((argument) => argument.startsWith(prefix))
    .flatMap((argument) => argument.slice(prefix.length).split(','))
    .map((value) => value.trim())
    .filter(Boolean);
}

function flagValue(argv: readonly string[], name: string): string {
  const prefix = `${name}=`;
  const hit = argv.find((argument) => argument.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : '';
}

async function main() {
  const argv = process.argv.slice(2);
  refuseAmbiguousExecute(argv);
  const plan = resolveDestructiveScriptPlan({
    scriptName: SCRIPT_NAME,
    databaseUrl: process.env.DATABASE_URL,
    argv: argvForGate(argv),
    // Leitura de plataforma e legitima; a ESCRITA cruzando contas e recusada
    // dentro de `segregateCashDuty`, onde o teste consegue prova-la.
    allowWholeEnvironment: true,
    // Cargo e `@@unique([tenantId, key])` e nao tem `branchId`: pedir --branch
    // seria uma confirmacao que o script nao pode honrar.
    scopeGranularity: 'tenant',
  });
  console.log(describeDestructivePlan(plan));

  const prisma = createCashDutyCliPrisma(process.env.DATABASE_URL);
  try {
    await segregateCashDuty(prisma, plan, {
      selection: parseSelection(argv),
      actor: flagValue(argv, '--actor'),
      reason: flagValue(argv, '--reason'),
    });
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof DestructiveScriptGateError ? error.message : error,
    );
    process.exitCode = 1;
  });
}
