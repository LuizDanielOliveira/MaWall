import {
  accountPermissionFootprint,
  canSeeAccountSection,
  formatLongDate,
  integrationLabel,
  readAccount,
} from './account-read-model';

const now = new Date('2026-10-11T15:00:00.000Z');

function harness() {
  const prisma = {
    tenant: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ publicNetworkName: 'Cantina Exemplo' }),
    },
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        name: 'Centro',
        publicStoreLabel: null,
        timezone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      }),
      count: jest.fn().mockResolvedValue(2),
    },
    userRole: {
      findMany: jest.fn((args: { select: Record<string, unknown> }) =>
        Promise.resolve(
          'role' in args.select
            ? [{ role: { name: 'Gerente' } }]
            : [{ roleId: 'r1' }, { roleId: 'r1' }, { roleId: 'r2' }],
        ),
      ),
    },
    user: { count: jest.fn().mockResolvedValue(9) },
    role: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'r1', name: 'Gerente' },
        { id: 'r2', name: 'Garçom' },
      ]),
    },
    accountActionToken: { count: jest.fn().mockResolvedValue(1) },
    integrationConnection: {
      findMany: jest.fn().mockResolvedValue([
        {
          provider: 'ifood',
          status: 'ACTIVE',
          lastSuccessfulSyncAt: new Date('2026-10-10T12:00:00.000Z'),
        },
        {
          provider: 'nuvem-fiscal',
          status: 'DEGRADED',
          lastSuccessfulSyncAt: null,
        },
      ]),
    },
    paymentProviderAccount: {
      findFirst: jest.fn().mockResolvedValue({ status: 'ACTIVE' }),
    },
    onboardingRun: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: 'run-1', status: 'IN_PROGRESS' }),
    },
    onboardingStep: {
      findMany: jest.fn().mockResolvedValue([
        {
          key: 'catalog',
          label: 'Cardápio',
          status: 'COMPLETED',
          required: true,
        },
        {
          key: 'payments_setup',
          label: 'Pagamentos',
          status: 'PENDING',
          required: true,
        },
        // Linha gravada antes de 15/10/2026, quando a nota era obrigatoria.
        {
          key: 'fiscal_setup',
          label: 'Configuracao fiscal',
          status: 'BLOCKED',
          required: true,
        },
      ]),
    },
    plan: { findFirst: jest.fn().mockResolvedValue({ name: 'Pro' }) },
    product: { count: jest.fn().mockResolvedValue(84) },
    category: { count: jest.fn().mockResolvedValue(9) },
    kitchenStation: { count: jest.fn().mockResolvedValue(2) },
    ingredient: { count: jest.fn().mockResolvedValue(212) },
    restaurantTable: { count: jest.fn().mockResolvedValue(24) },
    courier: { count: jest.fn().mockResolvedValue(3) },
    customer: { count: jest.fn().mockResolvedValue(1_200) },
  };
  const entitlements = {
    subscriptionSummary: jest.fn().mockResolvedValue({
      subscription: {
        status: 'ACTIVE',
        planCode: 'pro',
        periodEnd: new Date('2026-11-12T12:00:00.000Z'),
        trialEndsAt: null,
        cancelAtPeriodEnd: false,
      },
      current: null,
    }),
    usageSummary: jest.fn().mockResolvedValue({
      metrics: [
        { metric: 'ai.requests.month', consumed: 42, activeReserved: 0 },
      ],
    }),
    resolveMany: jest
      .fn()
      .mockResolvedValue([
        { capability: 'ai.requests.month', enabled: true, limit: 500 },
      ]),
  };
  return { prisma, entitlements };
}

const input = (permissions: string[], actionsEnabled = false) => ({
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  subjectId: 'user-1',
  permissions,
  timeZone: 'America/Sao_Paulo',
  locale: 'pt-BR',
  now,
  actionsEnabled,
});

describe('readAccount: a conta para a Sinapse', () => {
  it('com acesso amplo, traz plano, equipe, integracoes, implantacao e tamanho', async () => {
    const { prisma, entitlements } = harness();
    const account = await readAccount(
      { prisma: prisma as never, entitlements },
      input(
        [
          'report.view',
          'settings.manage',
          'settings.view',
          'role.view',
          'product.view',
          'product.manage',
          'inventory.view',
          'table.view',
          'delivery.view',
          'customer.view',
        ],
        true,
      ),
    );

    expect(account.restaurante).toMatchObject({
      nome: 'Cantina Exemplo',
      unidadeAtual: 'Centro',
      unidades: 2,
    });
    expect(account.voce).toMatchObject({
      cargos: ['Gerente'],
      podeAlterarPelasTelas: {
        cardapio: true,
        estoque: false,
        configuracoes: true,
      },
      podeConfirmar: { cardapio: true, estoque: false, configuracoes: true },
    });
    expect(account.plano).toMatchObject({
      nome: 'Pro',
      situacao: 'ativa',
      periodoAtualTerminaEm: '12 de novembro de 2026',
      perguntasASinapseNoPeriodo: 42,
      limiteDePerguntasNoPeriodo: 500,
    });
    expect(account.equipe).toMatchObject({
      pessoasAtivas: 9,
      porCargo: [
        { cargo: 'Gerente', pessoas: 2 },
        { cargo: 'Garçom', pessoas: 1 },
      ],
      convitesPendentes: 1,
    });
    expect(account.integracoes).toMatchObject({
      conexoes: [
        { servico: 'iFood', situacao: 'funcionando' },
        { servico: 'Nota fiscal (NFC-e)', situacao: 'com problema' },
      ],
      mercadoPago: 'conectado',
    });
    expect(account.implantacao).toMatchObject({ etapasFeitas: 1, etapas: 3 });
    // A IA fala a regra de hoje: a nota fiscal e opcional mesmo na linha
    // antiga que a gravou como obrigatoria.
    expect(account.implantacao?.lista).toEqual([
      expect.objectContaining({ etapa: 'Cardápio', obrigatoria: true }),
      expect.objectContaining({ etapa: 'Pagamentos', obrigatoria: true }),
      expect.objectContaining({
        etapa: 'Configuracao fiscal',
        obrigatoria: false,
      }),
    ]);
    expect(account.tamanho).toMatchObject({
      pratosAtivos: 84,
      insumosAtivos: 212,
      mesas: 24,
      clientesAtivos: 1_200,
    });
    expect(account.ocultas).toEqual([]);
  });

  it('com as acoes desligadas (so leitura), nao promete o que a pessoa "pode confirmar"', async () => {
    const { prisma, entitlements } = harness();
    const account = await readAccount(
      { prisma: prisma as never, entitlements },
      input(['report.view', 'product.manage', 'settings.manage']),
    );

    expect(account.voce).not.toHaveProperty('podeConfirmar');
    expect(account.voce).toMatchObject({
      podeAlterarPelasTelas: {
        cardapio: true,
        estoque: false,
        configuracoes: true,
      },
      acoesDaSinapse: { situacao: 'desligadas' },
    });
    const { acoesDaSinapse } = account.voce as {
      acoesDaSinapse?: { motivo: string };
    };
    expect(acoesDaSinapse?.motivo).toContain('não é falta de permissão');
    expect(acoesDaSinapse?.motivo).not.toMatch(/administrador/i);
  });

  it('so com report.view, as secoes protegidas ficam em "ocultas" e nada vira zero', async () => {
    const { prisma, entitlements } = harness();
    const account = await readAccount(
      { prisma: prisma as never, entitlements },
      input(['report.view']),
    );

    expect(account.ocultas).toEqual([
      'plano',
      'equipe',
      'integracoes',
      'implantacao',
    ]);
    expect(account).not.toHaveProperty('plano');
    expect(account).not.toHaveProperty('equipe');
    expect(entitlements.subscriptionSummary).not.toHaveBeenCalled();
    expect(prisma.user.count).not.toHaveBeenCalled();
    // Contagem sem permissao some; zero seria um fato falso.
    expect(account.tamanho).toEqual({ ref: 'account:branch-1:tamanho' });
    expect(prisma.customer.count).not.toHaveBeenCalled();
  });

  it('nunca le nem devolve nome, e-mail ou identificador externo de pessoa', async () => {
    const { prisma, entitlements } = harness();
    const account = await readAccount(
      { prisma: prisma as never, entitlements },
      input(['report.view', 'settings.manage', 'role.view']),
    );
    const userCountArgs = JSON.stringify(prisma.user.count.mock.calls);
    expect(userCountArgs).not.toMatch(/email|name/);
    expect(JSON.stringify(account)).not.toMatch(/@|externalAccountRef/);
    // Toda consulta de modelo do restaurante leva o tenant.
    const scopedCalls: unknown[] = [
      ...(prisma.integrationConnection.findMany.mock.calls as unknown[]),
      ...(prisma.paymentProviderAccount.findFirst.mock.calls as unknown[]),
      ...(prisma.onboardingStep.findMany.mock.calls as unknown[]),
    ];
    for (const call of scopedCalls) {
      expect(JSON.stringify(call)).toContain('"tenantId":"tenant-1"');
    }
  });

  it('a resposta passa a exigir a permissao de cada secao e contagem que entrou', async () => {
    const { prisma, entitlements } = harness();
    const permissions = [
      'report.view',
      'settings.manage',
      'user.view',
      'product.view',
    ];
    const account = await readAccount(
      { prisma: prisma as never, entitlements },
      input(permissions),
    );

    // Plano e implantacao: settings.manage. Equipe: user.view (a pessoa nao
    // tem role.view, entao a pegada nao pode exigir role.view). Integracoes
    // abrem por settings.view OU settings.manage: entra a que ela tem.
    // Contagens: so as de cardapio entraram.
    expect(accountPermissionFootprint(account, permissions)).toEqual([
      'product.view',
      'settings.manage',
      'user.view',
    ]);

    const reportOnly = await readAccount(
      { prisma: prisma as never, entitlements },
      input(['report.view']),
    );
    expect(accountPermissionFootprint(reportOnly, ['report.view'])).toEqual([]);
  });

  it('nomeia as secoes pela permissao da tela e as integracoes pelo nome que a pessoa conhece', () => {
    expect(canSeeAccountSection('equipe', ['user.view'])).toBe(true);
    expect(canSeeAccountSection('plano', ['settings.view'])).toBe(false);
    expect(integrationLabel('csv-br-pos')).toBe('PDV externo');
    expect(formatLongDate(now, 'America/Sao_Paulo', 'pt-BR')).toBe(
      '11 de outubro de 2026',
    );
  });
});
