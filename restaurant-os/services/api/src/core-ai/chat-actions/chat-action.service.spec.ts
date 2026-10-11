import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ChatActionService } from './chat-action.service';

const user = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'gestor@example.com',
};

const createDishAction = (overrides: Record<string, unknown> = {}) => ({
  id: '0b5a6c1e-1111-4111-8111-111111111111',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  conversationId: 'conversation-1',
  createdByUserId: 'user-1',
  actionKey: 'menu.create_dish',
  payload: {
    name: 'Risoto de cogumelos',
    priceCents: 4_990,
    description: null,
    preparationTimeMinutes: 20,
    categoryId: null,
    createCategoryName: 'Risotos',
    kitchenStationId: 'station-1',
    newIngredients: [
      {
        name: 'Cogumelo shitake',
        unit: 'KG',
        averageCostCents: 6_000,
        currentStock: 2,
        minimumStock: 0.5,
      },
    ],
    recipe: [
      { ingredientId: 'ing-arroz', newIngredientIndex: null, quantity: 0.15 },
      { ingredientId: null, newIngredientIndex: 0, quantity: 0.1 },
    ],
  },
  preview: {
    titulo: 'Criar o prato "Risoto de cogumelos"',
    linhas: ['Preço: R$ 49,90'],
    avisos: [],
  },
  status: 'PROPOSED',
  expiresAt: new Date(Date.now() + 30 * 60_000),
  confirmedAt: null,
  result: null,
  errorMessage: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

function harness(options: { aiMode?: string; rows?: unknown[] } = {}) {
  const rows = [...(options.rows ?? [createDishAction()])];
  let current = rows[0] as Record<string, unknown> | undefined;
  const prisma = {
    aiChatAction: {
      create: jest.fn((args: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: 'new-action', ...args.data }),
      ),
      findFirst: jest.fn(() => Promise.resolve(current ?? null)),
      updateMany: jest.fn(
        (args: {
          where: { status?: string };
          data: Record<string, unknown>;
        }) => {
          if (!current) return Promise.resolve({ count: 0 });
          if (args.where.status && current.status !== args.where.status) {
            return Promise.resolve({ count: 0 });
          }
          current = { ...current, ...args.data };
          return Promise.resolve({ count: 1 });
        },
      ),
      findMany: jest.fn(() => Promise.resolve(current ? [current] : [])),
    },
  };
  const config = {
    get: jest.fn((key: string) =>
      key === 'AI_MODE'
        ? (options.aiMode ?? 'confirm')
        : key === 'AI_PROVIDER'
          ? 'anthropic'
          : undefined,
    ),
  };
  const audit = { create: jest.fn().mockResolvedValue(undefined) };
  const products = {
    create: jest.fn().mockResolvedValue({ id: 'prod-9' }),
    update: jest.fn().mockResolvedValue({ name: 'Picanha' }),
  };
  const categories = { create: jest.fn().mockResolvedValue({ id: 'cat-9' }) };
  const recipes = { update: jest.fn().mockResolvedValue({}) };
  const ingredients = {
    create: jest.fn().mockResolvedValue({ id: 'ing-novo' }),
  };
  const settings = {
    getBranchSettings: jest.fn().mockResolvedValue({ serviceFeePercent: 10 }),
    updateBranchSettings: jest.fn().mockResolvedValue({}),
  };
  const service = new ChatActionService(
    prisma as never,
    config as never,
    audit as never,
    products as never,
    categories as never,
    recipes as never,
    ingredients as never,
    settings as never,
  );
  return {
    service,
    prisma,
    audit,
    products,
    categories,
    recipes,
    ingredients,
    settings,
    current: () => current,
  };
}

const ALL = ['report.view', 'product.manage', 'inventory.manage'];

describe('ChatActionService: preparar', () => {
  const ctx = {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    subjectId: 'user-1',
    conversationId: 'conversation-1',
    permissions: ['report.view', 'settings.manage'],
    regionalization: {
      locale: 'pt-BR',
      currency: 'BRL',
      timeZone: 'America/Sao_Paulo',
    },
  };

  it('so existe com AI_MODE=confirm', async () => {
    expect(harness({ aiMode: 'read-only' }).service.enabled()).toBe(false);
    expect(harness({ aiMode: 'confirm' }).service.enabled()).toBe(true);
    const h = harness({ aiMode: 'read-only' });
    const out = await h.service.prepare(ctx, 'prepare_settings_change', {
      changes: [{ setting: 'serviceFeePercent', value: '12' }],
    });
    expect(out.status).toBe('indisponivel');
    // Modo da instalacao, nao permissao: nada de mandar procurar administrador.
    const { mensagem } = out as { mensagem?: string };
    expect(mensagem).toContain('modo só leitura');
    expect(mensagem).toContain('não é falta de permissão');
    expect(mensagem).toContain('caminho exato na tela');
    expect(mensagem).not.toMatch(/administrador/i);
    expect(h.prisma.aiChatAction.create).not.toHaveBeenCalled();
  });

  it('grava o rascunho validado e devolve o cartao para confirmar', async () => {
    const h = harness();
    const out = await h.service.prepare(ctx, 'prepare_settings_change', {
      changes: [{ setting: 'serviceFeePercent', value: '12' }],
    });
    expect(out).toMatchObject({
      ref: 'action:new-action',
      status: 'pronto_para_confirmar',
      linhas: ['Taxa de serviço padrão: 10 % → 12 %'],
    });
    expect(h.prisma.aiChatAction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        conversationId: 'conversation-1',
        createdByUserId: 'user-1',
        actionKey: 'settings.update',
        payload: { changes: { serviceFeePercent: 12 } },
      }) as unknown,
    });
    // Nada mudou: preparar nunca chama o servico da tela.
    expect(h.settings.updateBranchSettings).not.toHaveBeenCalled();
  });

  it('nao prepara o que a pessoa nao pode confirmar', async () => {
    const h = harness();
    const out = await h.service.prepare(
      { ...ctx, permissions: ['report.view'] },
      'prepare_settings_change',
      { changes: [{ setting: 'serviceFeePercent', value: '12' }] },
    );
    expect(out).toMatchObject({ status: 'sem_permissao' });
    // Diz qual permissao falta, pelo nome da tela de cargos, e onde se libera.
    const { mensagem } = out as { mensagem?: string };
    expect(mensagem).toContain(
      'falta a permissão "Gerenciar configurações da filial"',
    );
    expect(mensagem).toContain(
      'Quem tem "Gerenciar perfis e permissões" libera em Configurações > Usuários e cargos.',
    );
    expect(h.prisma.aiChatAction.create).not.toHaveBeenCalled();
  });
});

describe('ChatActionService: confirmar', () => {
  it('cadastra o insumo novo, a categoria, o prato e a ficha pelos servicos da tela', async () => {
    const h = harness();
    const card = await h.service.confirm(user, ALL, createDishAction().id);

    expect(h.ingredients.create).toHaveBeenCalledWith(user, {
      name: 'Cogumelo shitake',
      unit: 'KG',
      averageCostCents: 6_000,
      currentStock: 2,
      minimumStock: 0.5,
    });

    expect(h.categories.create).toHaveBeenCalledWith(user, { name: 'Risotos' });
    expect(h.products.create).toHaveBeenCalledWith(user, {
      name: 'Risoto de cogumelos',
      priceCents: 4_990,
      kitchenStationId: 'station-1',
      categoryId: 'cat-9',
      preparationTimeMinutes: 20,
    });
    // O insumo novo entra na ficha pelo id que o cadastro acabou de criar.
    expect(h.recipes.update).toHaveBeenCalledWith(user, 'prod-9', {
      items: [
        { ingredientId: 'ing-arroz', quantity: 0.15 },
        { ingredientId: 'ing-novo', quantity: 0.1 },
      ],
    });
    expect(card).toMatchObject({
      status: 'EXECUTED',
      resultado:
        'Prato "Risoto de cogumelos" criado no cardápio, com a ficha técnica e 1 insumo novo no estoque.',
      link: '/app/menu',
    });
    expect(h.audit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        action: 'ai.chat_action.executed',
        entity: 'AiChatAction',
        metadata: expect.objectContaining({ viaSinapse: true }) as unknown,
      }),
    );
  });

  it('confere a permissao de quem clica, nao a de quem pediu', async () => {
    const h = harness();
    await expect(
      h.service.confirm(
        user,
        ['report.view', 'product.manage'],
        createDishAction().id,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.products.create).not.toHaveBeenCalled();
    expect(h.current()?.status).toBe('PROPOSED');
  });

  it('segundo clique devolve o mesmo resultado sem criar outro prato', async () => {
    const h = harness();
    await h.service.confirm(user, ALL, createDishAction().id);
    const again = await h.service.confirm(user, ALL, createDishAction().id);
    expect(again.status).toBe('EXECUTED');
    expect(h.products.create).toHaveBeenCalledTimes(1);
  });

  it('acao expirada ou cancelada nao executa', async () => {
    const expired = harness({
      rows: [createDishAction({ expiresAt: new Date(Date.now() - 1_000) })],
    });
    await expect(
      expired.service.confirm(user, ALL, createDishAction().id),
    ).rejects.toBeInstanceOf(ConflictException);

    const cancelled = harness();
    await cancelled.service.cancel(user, createDishAction().id);
    await expect(
      cancelled.service.confirm(user, ALL, createDishAction().id),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(cancelled.products.create).not.toHaveBeenCalled();
  });

  it('so quem pediu enxerga e confirma a acao', async () => {
    const h = harness();
    await h.service.confirm(user, ALL, createDishAction().id);
    expect(h.prisma.aiChatAction.findFirst).toHaveBeenCalledWith({
      where: {
        id: createDishAction().id,
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        createdByUserId: 'user-1',
      },
    });
  });
});
