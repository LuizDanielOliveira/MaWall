import type { PrismaService } from '../../database/prisma.service';
import type { EntitlementsService } from '../../commercial/entitlements.service';
import { canonicalStepRequired } from '../../onboarding/onboarding-steps';

/**
 * A CONTA PARA A SINAPSE.
 *
 * "O que voce sabe da minha conta?" responde daqui: o restaurante, o seu
 * papel, o plano, a equipe, as integracoes, a implantacao e o tamanho do
 * cadastro. Cada secao so entra se a pessoa pode ver a tela equivalente; a que
 * fica de fora aparece em `ocultas`, para a Sinapse dizer que existe mas que o
 * acesso dela nao alcanca.
 *
 * Privacidade: nenhum nome de pessoa, e-mail, telefone, endereco ou
 * identificador externo sai daqui. A equipe vira contagem por cargo, o
 * Mercado Pago vira "conectado ou nao" (o apelido da conta e do titular) e o
 * restaurante usa o nome publico, porque o nome legal pode ser o de uma
 * pessoa fisica.
 */

type EntitlementsReader = Pick<
  EntitlementsService,
  'subscriptionSummary' | 'usageSummary' | 'resolveMany'
>;

export type AccountReadDeps = Readonly<{
  prisma: PrismaService;
  entitlements?: EntitlementsReader | null;
}>;

export type AccountReadInput = Readonly<{
  tenantId: string;
  branchId: string;
  subjectId: string;
  permissions: readonly string[];
  timeZone: string;
  locale: string;
  now: Date;
  /**
   * As acoes da Sinapse (preparar e a pessoa confirmar) existem nesta
   * instalacao. Sem elas a leitura nao diz o que a pessoa "pode confirmar":
   * isso fazia a Sinapse prometer um cartao que nunca vinha.
   */
  actionsEnabled?: boolean;
}>;

export const ACCOUNT_SECTIONS = [
  'plano',
  'equipe',
  'integracoes',
  'implantacao',
] as const;
export type AccountSection = (typeof ACCOUNT_SECTIONS)[number];

/** A permissao da tela que mostra cada secao hoje. */
const SECTION_PERMISSIONS: Readonly<Record<AccountSection, readonly string[]>> =
  {
    plano: ['settings.manage'],
    equipe: ['role.view', 'user.view'],
    integracoes: ['settings.view', 'settings.manage'],
    implantacao: ['settings.manage'],
  };

/** A permissao da tela de cada contagem do tamanho do cadastro. */
const SIZE_PERMISSIONS = {
  pratosAtivos: 'product.view',
  categoriasAtivas: 'product.view',
  pracasDeProducao: 'product.view',
  insumosAtivos: 'inventory.view',
  mesas: 'table.view',
  entregadoresAtivos: 'delivery.view',
  clientesAtivos: 'customer.view',
} as const satisfies Readonly<Record<string, string>>;
type SizeKey = keyof typeof SIZE_PERMISSIONS;

const SUBSCRIPTION_STATUS: Readonly<Record<string, string>> = {
  TRIAL: 'em período de teste',
  ACTIVE: 'ativa',
  PAST_DUE: 'com pagamento atrasado',
  LIMITED: 'limitada por pagamento atrasado',
  SUSPENSION_SCHEDULED: 'com suspensão agendada',
  SUSPENDED: 'suspensa',
  CANCELLED: 'cancelada',
};

const CONNECTION_STATUS: Readonly<Record<string, string>> = {
  DRAFT: 'em configuração',
  ACTIVE: 'funcionando',
  DEGRADED: 'com problema',
  PAUSED: 'pausada',
  DISCONNECTED: 'desconectada',
};

const ONBOARDING_RUN_STATUS: Readonly<Record<string, string>> = {
  NOT_STARTED: 'não começou',
  IN_PROGRESS: 'em andamento',
  BLOCKED: 'travada',
  READY: 'pronta para entrar no ar',
  COMPLETED: 'concluída',
  CANCELLED: 'cancelada',
};

const ONBOARDING_STEP_STATUS: Readonly<Record<string, string>> = {
  PENDING: 'pendente',
  IN_PROGRESS: 'em andamento',
  BLOCKED: 'travada',
  COMPLETED: 'feita',
  SKIPPED: 'pulada',
};

/** Nome que a pessoa reconhece; o codigo do adaptador nao diz nada a ela. */
export function integrationLabel(provider: string): string {
  const normalized = provider.toLowerCase();
  if (normalized === 'ifood') return 'iFood';
  if (normalized === 'nuvem-fiscal') return 'Nota fiscal (NFC-e)';
  if (normalized.includes('pos')) return 'PDV externo';
  return provider;
}

export function canSeeAccountSection(
  section: AccountSection,
  permissions: readonly string[],
): boolean {
  return SECTION_PERMISSIONS[section].some((permission) =>
    permissions.includes(permission),
  );
}

/**
 * O QUE ESTA LEITURA PASSA A EXIGIR DE QUEM LER A RESPOSTA DEPOIS.
 *
 * A conversa guarda uma pegada de permissoes (todas exigidas): quem recebe a
 * conversa compartilhada, ou a mesma pessoa com outro cargo, so le se ainda
 * tiver cada uma. O plano, a equipe e as contagens saem de telas protegidas,
 * entao a permissao de cada secao e de cada contagem que ENTROU na resposta
 * vai para a pegada. Numa secao que abre por mais de uma permissao entra a
 * que a pessoa tem (a pegada e "todas", entao tem de ser uma que ela tem).
 */
export function accountPermissionFootprint(
  account: Readonly<{ tamanho: Readonly<Record<string, unknown>> }> &
    Partial<Readonly<Record<AccountSection, unknown>>>,
  permissions: readonly string[],
): string[] {
  const used = new Set<string>();
  for (const section of ACCOUNT_SECTIONS) {
    if (!account[section]) continue;
    const granted = SECTION_PERMISSIONS[section].find((permission) =>
      permissions.includes(permission),
    );
    if (granted) used.add(granted);
  }
  for (const key of Object.keys(account.tamanho)) {
    if (key in SIZE_PERMISSIONS) used.add(SIZE_PERMISSIONS[key as SizeKey]);
  }
  return [...used].sort();
}

export async function readAccount(
  deps: AccountReadDeps,
  input: AccountReadInput,
) {
  const { prisma } = deps;
  const { tenantId, branchId, subjectId, permissions, now } = input;
  const can = (permission: string) => permissions.includes(permission);
  const date = (value: Date | null | undefined) =>
    value ? formatLongDate(value, input.timeZone, input.locale) : null;

  const [tenant, branch, branchCount, myRoles] = await Promise.all([
    prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { publicNetworkName: true },
    }),
    prisma.branch.findFirst({
      where: { id: branchId, tenantId },
      select: {
        name: true,
        publicStoreLabel: true,
        timezone: true,
        currency: true,
        locale: true,
      },
    }),
    prisma.branch.count({ where: { tenantId } }),
    prisma.userRole.findMany({
      where: { tenantId, userId: subjectId },
      select: { role: { select: { name: true } } },
    }),
  ]);

  const ref = `account:${branchId}`;
  const ocultas = ACCOUNT_SECTIONS.filter(
    (section) => !canSeeAccountSection(section, permissions),
  );

  const [plano, equipe, integracoes, implantacao, tamanho] = await Promise.all([
    canSeeAccountSection('plano', permissions)
      ? readPlan(deps, tenantId, now, date, `${ref}:plano`)
      : Promise.resolve(null),
    canSeeAccountSection('equipe', permissions)
      ? readTeam(prisma, tenantId, branchId, now, `${ref}:equipe`)
      : Promise.resolve(null),
    canSeeAccountSection('integracoes', permissions)
      ? readIntegrations(prisma, tenantId, branchId, date, `${ref}:integracoes`)
      : Promise.resolve(null),
    canSeeAccountSection('implantacao', permissions)
      ? readOnboarding(prisma, tenantId, branchId, `${ref}:implantacao`)
      : Promise.resolve(null),
    readSize(prisma, tenantId, branchId, can),
  ]);

  return {
    ref,
    restaurante: {
      ref: `${ref}:restaurante`,
      nome:
        tenant?.publicNetworkName?.trim() ||
        branch?.publicStoreLabel?.trim() ||
        branch?.name ||
        null,
      unidadeAtual: branch?.name ?? null,
      unidades: branchCount,
      fusoHorario: branch?.timezone ?? input.timeZone,
      moeda: branch?.currency ?? null,
      idioma: branch?.locale ?? input.locale,
    },
    voce: {
      ref: `${ref}:voce`,
      cargos: [...new Set(myRoles.map((entry) => entry.role.name))],
      permissoes: permissions.length,
      // O que a pessoa muda pelas telas, pela permissao dela.
      podeAlterarPelasTelas: {
        cardapio: can('product.manage'),
        estoque: can('inventory.manage'),
        configuracoes: can('settings.manage'),
      },
      // "Pode confirmar" so existe quando as acoes da Sinapse existem; no
      // modo so leitura a leitura diz isso, e que nao e falta de permissao.
      ...(input.actionsEnabled
        ? {
            podeConfirmar: {
              cardapio: can('product.manage'),
              estoque: can('inventory.manage'),
              configuracoes: can('settings.manage'),
            },
          }
        : {
            acoesDaSinapse: {
              situacao: 'desligadas',
              motivo:
                'modo só leitura desta instalação: a ALI lê, analisa e planeja, e a mudança é feita pelas telas; não é falta de permissão',
            },
          }),
    },
    ...(plano ? { plano } : {}),
    ...(equipe ? { equipe } : {}),
    ...(integracoes ? { integracoes } : {}),
    ...(implantacao ? { implantacao } : {}),
    tamanho: { ref: `${ref}:tamanho`, ...tamanho },
    ocultas,
    observacao:
      ocultas.length > 0
        ? 'As secoes em "ocultas" existem, mas o acesso desta pessoa nao alcanca a tela delas.'
        : null,
  };
}

async function readPlan(
  deps: AccountReadDeps,
  tenantId: string,
  now: Date,
  date: (value: Date | null | undefined) => string | null,
  ref: string,
) {
  const entitlements = deps.entitlements;
  if (!entitlements) return null;
  const [summary, usage, limits] = await Promise.all([
    entitlements.subscriptionSummary(tenantId, now),
    entitlements.usageSummary(tenantId, now),
    entitlements.resolveMany(tenantId, ['ai.requests.month'], now),
  ]);
  const subscription = summary.subscription ?? summary.current;
  if (!subscription) {
    return {
      ref,
      situacao: 'sem assinatura registrada',
    };
  }
  const plan = await deps.prisma.plan.findFirst({
    where: { code: subscription.planCode },
    select: { name: true },
  });
  const aiRequests = usage.metrics.find(
    (metric) => metric.metric === 'ai.requests.month',
  );
  const aiLimit = limits.find(
    (entry) => entry.capability === 'ai.requests.month',
  );
  return {
    ref,
    nome: plan?.name ?? subscription.planCode,
    situacao: SUBSCRIPTION_STATUS[subscription.status] ?? subscription.status,
    periodoAtualTerminaEm: date(subscription.periodEnd),
    cancelaNoFimDoPeriodo: subscription.cancelAtPeriodEnd,
    testeTerminaEm: date(subscription.trialEndsAt),
    perguntasASinapseNoPeriodo: aiRequests?.consumed ?? 0,
    limiteDePerguntasNoPeriodo:
      aiLimit && aiLimit.enabled && typeof aiLimit.limit === 'number'
        ? aiLimit.limit
        : null,
  };
}

async function readTeam(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  now: Date,
  ref: string,
) {
  const [active, inBranch, roles, assignments, invites] = await Promise.all([
    prisma.user.count({ where: { tenantId, status: 'ACTIVE' } }),
    prisma.user.count({ where: { tenantId, branchId, status: 'ACTIVE' } }),
    prisma.role.findMany({
      where: { tenantId },
      select: { id: true, name: true },
    }),
    prisma.userRole.findMany({
      where: { tenantId, user: { tenantId, status: 'ACTIVE' } },
      select: { roleId: true },
    }),
    prisma.accountActionToken.count({
      where: {
        type: 'OWNER_INVITE',
        consumedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
        user: { tenantId },
      },
    }),
  ]);
  const roleName = new Map(roles.map((role) => [role.id, role.name]));
  const perRole = new Map<string, number>();
  for (const assignment of assignments) {
    const name = roleName.get(assignment.roleId);
    if (!name) continue;
    perRole.set(name, (perRole.get(name) ?? 0) + 1);
  }
  return {
    ref,
    pessoasAtivas: active,
    pessoasAtivasNestaUnidade: inBranch,
    porCargo: [...perRole.entries()]
      .sort((left, right) => right[1] - left[1])
      .map(([cargo, pessoas]) => ({ cargo, pessoas })),
    convitesPendentes: invites,
  };
}

async function readIntegrations(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  date: (value: Date | null | undefined) => string | null,
  ref: string,
) {
  const [connections, mercadoPago] = await Promise.all([
    prisma.integrationConnection.findMany({
      where: { tenantId, branchId },
      select: {
        provider: true,
        status: true,
        lastSuccessfulSyncAt: true,
      },
      orderBy: { createdAt: 'asc' },
      take: 20,
    }),
    prisma.paymentProviderAccount.findFirst({
      where: { tenantId, branchId, provider: 'mercadopago' },
      select: { status: true },
    }),
  ]);
  return {
    ref,
    conexoes: connections.map((connection) => ({
      servico: integrationLabel(connection.provider),
      situacao: CONNECTION_STATUS[connection.status] ?? connection.status,
      ultimaSincronizacao: date(connection.lastSuccessfulSyncAt),
    })),
    mercadoPago:
      mercadoPago?.status === 'ACTIVE'
        ? 'conectado'
        : mercadoPago
          ? 'vínculo pendente ou interrompido'
          : 'não conectado',
  };
}

async function readOnboarding(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  ref: string,
) {
  const run = await prisma.onboardingRun.findFirst({
    where: { tenantId, OR: [{ branchId }, { branchId: null }] },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true },
  });
  if (!run) return null;
  const steps = await prisma.onboardingStep.findMany({
    where: { tenantId, runId: run.id },
    orderBy: { sortOrder: 'asc' },
    select: { key: true, label: true, status: true, required: true },
    take: 20,
  });
  return {
    ref,
    situacao: ONBOARDING_RUN_STATUS[run.status] ?? run.status,
    etapasFeitas: steps.filter((step) => step.status === 'COMPLETED').length,
    etapas: steps.length,
    lista: steps.map((step) => ({
      etapa: step.label,
      situacao: ONBOARDING_STEP_STATUS[step.status] ?? step.status,
      // A lista canonica, nao a linha gravada: a nota fiscal e opcional desde
      // 15/10/2026, inclusive nas execucoes abertas antes disso.
      obrigatoria: canonicalStepRequired(step.key, step.required),
    })),
  };
}

async function readSize(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  can: (permission: string) => boolean,
) {
  const count = (key: SizeKey, query: () => Promise<number>) =>
    can(SIZE_PERMISSIONS[key]) ? query() : Promise.resolve(null);
  const [pratos, categorias, pracas, insumos, mesas, entregadores, clientes] =
    await Promise.all([
      count('pratosAtivos', () =>
        prisma.product.count({ where: { tenantId, branchId, isActive: true } }),
      ),
      count('categoriasAtivas', () =>
        prisma.category.count({
          where: { tenantId, branchId, isActive: true },
        }),
      ),
      count('pracasDeProducao', () =>
        prisma.kitchenStation.count({
          where: { tenantId, branchId, isActive: true },
        }),
      ),
      count('insumosAtivos', () =>
        prisma.ingredient.count({
          where: { tenantId, branchId, isActive: true },
        }),
      ),
      count('mesas', () =>
        prisma.restaurantTable.count({ where: { tenantId, branchId } }),
      ),
      count('entregadoresAtivos', () =>
        prisma.courier.count({ where: { tenantId, branchId, isActive: true } }),
      ),
      count('clientesAtivos', () =>
        prisma.customer.count({
          where: { tenantId, branchId, status: 'ACTIVE' },
        }),
      ),
    ]);
  // Contagem sem permissao some do objeto em vez de virar zero: zero seria
  // um fato falso sobre o restaurante.
  return Object.fromEntries(
    Object.entries({
      pratosAtivos: pratos,
      categoriasAtivas: categorias,
      pracasDeProducao: pracas,
      insumosAtivos: insumos,
      mesas,
      entregadoresAtivos: entregadores,
      clientesAtivos: clientes,
    }).filter(([, value]) => value !== null),
  ) as Partial<Record<string, number>>;
}

/** "12 de novembro de 2026": o modelo cita a data sem fazer conta de fuso. */
export function formatLongDate(
  value: Date,
  timeZone: string,
  locale: string,
): string {
  try {
    return new Intl.DateTimeFormat(locale || 'pt-BR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone,
    }).format(value);
  } catch {
    return value.toISOString().slice(0, 10);
  }
}
