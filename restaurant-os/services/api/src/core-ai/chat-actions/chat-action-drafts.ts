import { formatMoney, type Regionalization } from '@restaurant-os/money-core';
import type { PrismaService } from '../../database/prisma.service';
import {
  AI_EDITABLE_SETTINGS,
  displaySettingValue,
  normalizeSettingValue,
  type SettingsValue,
} from './settings-catalog';

/**
 * O QUE A SINAPSE PREPARA, VALIDADO PELO SERVIDOR.
 *
 * O modelo fala em nomes ("arroz arbóreo, 150 g"); aqui cada nome vira o id
 * certo da filial, cada quantidade vira a unidade do insumo (a ficha tecnica
 * guarda a quantidade na unidade do insumo, sem conversao em lugar nenhum) e
 * cada problema volta em portugues para a Sinapse perguntar ao gestor. Nada
 * aqui escreve: o rascunho so vira efeito quando a pessoa confirma.
 */

export const CHAT_ACTION_KEYS = [
  'menu.create_dish',
  'menu.update_dish',
  'settings.update',
] as const;
export type ChatActionKey = (typeof CHAT_ACTION_KEYS)[number];

export type ChatActionPreview = Readonly<{
  titulo: string;
  linhas: readonly string[];
  avisos: readonly string[];
}>;

export type CreateDishPayload = Readonly<{
  name: string;
  priceCents: number;
  description: string | null;
  preparationTimeMinutes: number | null;
  categoryId: string | null;
  createCategoryName: string | null;
  kitchenStationId: string;
  recipe: ReadonlyArray<{ ingredientId: string; quantity: number }>;
}>;

export type UpdateDishPayload = Readonly<{
  productId: string;
  changes: Readonly<{
    name?: string;
    priceCents?: number;
    description?: string | null;
    isAvailable?: boolean;
    categoryId?: string;
    kitchenStationId?: string;
  }>;
}>;

export type SettingsPayload = Readonly<{
  changes: Readonly<Record<string, SettingsValue>>;
}>;

export type ChatActionPayload =
  CreateDishPayload | UpdateDishPayload | SettingsPayload;

export type DraftResult =
  | Readonly<{
      ok: true;
      actionKey: ChatActionKey;
      payload: ChatActionPayload;
      preview: ChatActionPreview;
      permissions: readonly string[];
    }>
  | Readonly<{
      ok: false;
      problemas: readonly string[];
      opcoes?: Readonly<Record<string, readonly string[]>>;
    }>;

type DraftContext = Readonly<{
  prisma: PrismaService;
  tenantId: string;
  branchId: string;
  regionalization: Regionalization;
}>;

export const RECIPE_UNITS = ['kg', 'g', 'l', 'ml', 'un', 'cx', 'pct'] as const;
type RecipeUnit = (typeof RECIPE_UNITS)[number];

const UNIT_OF_INGREDIENT: Readonly<Record<string, RecipeUnit>> = {
  KG: 'kg',
  G: 'g',
  L: 'l',
  ML: 'ml',
  UNIT: 'un',
  BOX: 'cx',
  PACKAGE: 'pct',
};

/** Fator para levar `from` a `to`, ou null quando nao ha conversao honesta. */
function unitFactor(from: RecipeUnit, to: RecipeUnit): number | null {
  if (from === to) return 1;
  if (from === 'g' && to === 'kg') return 0.001;
  if (from === 'kg' && to === 'g') return 1000;
  if (from === 'ml' && to === 'l') return 0.001;
  if (from === 'l' && to === 'ml') return 1000;
  return null;
}

export function convertRecipeQuantity(
  quantity: number,
  from: RecipeUnit,
  ingredientUnit: string,
): number | null {
  const to = UNIT_OF_INGREDIENT[ingredientUnit];
  if (!to) return null;
  const factor = unitFactor(from, to);
  if (factor === null) return null;
  return Math.round(quantity * factor * 1000) / 1000;
}

function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Nome exato (sem acento e caixa) ganha. Sem exato, aceita UM candidato que
 * contenha o nome pedido; dois ou mais viram pergunta, nunca chute.
 */
export function matchByName<T extends { name: string }>(
  items: readonly T[],
  wanted: string,
): { item: T } | { ambiguous: readonly T[] } | { missing: true } {
  const target = normalizeName(wanted);
  if (!target) return { missing: true };
  const exact = items.filter((item) => normalizeName(item.name) === target);
  if (exact.length === 1) return { item: exact[0] };
  if (exact.length > 1) return { ambiguous: exact };
  const partial = items.filter((item) =>
    normalizeName(item.name).includes(target),
  );
  if (partial.length === 1) return { item: partial[0] };
  if (partial.length > 1) return { ambiguous: partial };
  return { missing: true };
}

/** Espaco comum: o cartao e o texto da Sinapse citam o mesmo "R$ 49,90". */
function money(cents: number, regionalization: Regionalization): string {
  return formatMoney(cents, regionalization).replace(/\u00a0/g, ' ');
}

function reaisToCents(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

function formatQuantity(quantity: number, unit: RecipeUnit): string {
  return `${quantity.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${unit}`;
}

/* -------------------------------------------------------------------------- */
/* Prato novo                                                                  */
/* -------------------------------------------------------------------------- */

export type CreateDishInput = Readonly<{
  name: string;
  priceReais: number | null;
  category: string | null;
  createCategoryIfMissing: boolean;
  station: string | null;
  description: string | null;
  preparationTimeMinutes: number | null;
  ingredients: ReadonlyArray<{
    name: string;
    quantity: number;
    unit: string;
  }>;
}>;

export async function draftCreateDish(
  ctx: DraftContext,
  input: CreateDishInput,
): Promise<DraftResult> {
  const { prisma, tenantId, branchId, regionalization } = ctx;
  const [existing, categories, stations, ingredients] = await Promise.all([
    prisma.product.findMany({
      where: { tenantId, branchId },
      select: { name: true },
      take: 2_000,
    }),
    prisma.category.findMany({
      where: { tenantId, branchId },
      select: { id: true, name: true, isActive: true },
      take: 500,
    }),
    prisma.kitchenStation.findMany({
      where: { tenantId, branchId, isActive: true },
      select: { id: true, name: true },
      take: 100,
    }),
    prisma.ingredient.findMany({
      where: { tenantId, branchId, isActive: true },
      select: { id: true, name: true, unit: true, averageCostCents: true },
      take: 2_000,
    }),
  ]);

  const problemas: string[] = [];
  const opcoes: Record<string, string[]> = {};

  const name = input.name.replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 120) {
    problemas.push('Qual o nome do prato? Ele precisa ter de 2 a 120 letras.');
  } else if (
    existing.some(
      (product) => normalizeName(product.name) === normalizeName(name),
    )
  ) {
    problemas.push(
      `Já existe um produto chamado "${name}" no cardápio. Escolha outro nome ou peça para alterar o existente.`,
    );
  }

  const priceCents = reaisToCents(input.priceReais);
  if (priceCents === null) {
    problemas.push('Qual o preço de venda do prato?');
  } else if (priceCents < 1 || priceCents > 100_000_000) {
    problemas.push('O preço precisa ser maior que zero.');
  }

  let categoryId: string | null = null;
  let createCategoryName: string | null = null;
  let categoryLabel = 'Sem categoria';
  if (input.category) {
    const found = matchByName(categories, input.category);
    if ('item' in found) {
      categoryId = found.item.id;
      categoryLabel = found.item.name;
    } else if ('ambiguous' in found) {
      problemas.push(
        `Mais de uma categoria parece "${input.category}". Qual delas?`,
      );
      opcoes.categorias = found.ambiguous.map((category) => category.name);
    } else if (input.createCategoryIfMissing) {
      createCategoryName = input.category.replace(/\s+/g, ' ').trim();
      if (createCategoryName.length < 2) {
        problemas.push('O nome da categoria nova precisa de 2 letras ou mais.');
      }
      categoryLabel = `${createCategoryName} (categoria nova)`;
    } else {
      problemas.push(
        `Não existe a categoria "${input.category}". Use uma das existentes ou confirme que quer criar essa categoria.`,
      );
      opcoes.categorias = categories
        .filter((category) => category.isActive)
        .map((category) => category.name);
    }
  }

  // Sem praca o prato nao vende (o pedido recusa produto sem praca), entao a
  // praca e obrigatoria aqui mesmo sendo opcional no cadastro.
  let kitchenStationId: string | null = null;
  let stationLabel = '';
  if (input.station) {
    const found = matchByName(stations, input.station);
    if ('item' in found) {
      kitchenStationId = found.item.id;
      stationLabel = found.item.name;
    } else {
      problemas.push(`Em qual praça o prato é preparado?`);
      opcoes.pracas = stations.map((station) => station.name);
    }
  } else if (stations.length === 1) {
    kitchenStationId = stations[0].id;
    stationLabel = stations[0].name;
  } else if (stations.length === 0) {
    problemas.push(
      'A filial não tem praça de produção ativa. Cadastre uma em Cardápio antes de criar o prato.',
    );
  } else {
    problemas.push('Em qual praça o prato é preparado?');
    opcoes.pracas = stations.map((station) => station.name);
  }

  const recipe: Array<{ ingredientId: string; quantity: number }> = [];
  const recipeLines: string[] = [];
  let recipeCostCents = 0;
  const unpriced: string[] = [];
  for (const line of input.ingredients) {
    const unit = line.unit.toLowerCase() as RecipeUnit;
    if (!RECIPE_UNITS.includes(unit)) {
      problemas.push(
        `Unidade "${line.unit}" de ${line.name} não é reconhecida.`,
      );
      continue;
    }
    const found = matchByName(ingredients, line.name);
    if ('missing' in found) {
      problemas.push(
        `Não existe "${line.name}" no estoque. Cadastre o insumo em Estoque ou troque por outro.`,
      );
      continue;
    }
    if ('ambiguous' in found) {
      problemas.push(`Qual destes é o "${line.name}"?`);
      opcoes[`insumo:${line.name}`] = found.ambiguous.map((item) => item.name);
      continue;
    }
    const ingredient = found.item;
    if (recipe.some((item) => item.ingredientId === ingredient.id)) {
      problemas.push(
        `${ingredient.name} apareceu duas vezes na ficha técnica.`,
      );
      continue;
    }
    const quantity = convertRecipeQuantity(
      line.quantity,
      unit,
      ingredient.unit,
    );
    const ingredientUnit = UNIT_OF_INGREDIENT[ingredient.unit] ?? 'un';
    if (quantity === null) {
      problemas.push(
        `${ingredient.name} é controlado em ${ingredientUnit}; informe a quantidade em ${ingredientUnit}.`,
      );
      continue;
    }
    if (!(quantity >= 0.001)) {
      problemas.push(
        `A quantidade de ${ingredient.name} precisa ser maior que zero.`,
      );
      continue;
    }
    recipe.push({ ingredientId: ingredient.id, quantity });
    recipeLines.push(
      `${formatQuantity(quantity, ingredientUnit)} de ${ingredient.name}`,
    );
    if (ingredient.averageCostCents > 0) {
      recipeCostCents += quantity * ingredient.averageCostCents;
    } else {
      unpriced.push(ingredient.name);
    }
  }

  const prep = input.preparationTimeMinutes;
  if (prep !== null && (!Number.isInteger(prep) || prep < 1 || prep > 600)) {
    problemas.push(
      'O tempo de preparo precisa ser em minutos inteiros, de 1 a 600.',
    );
  }

  if (problemas.length > 0 || priceCents === null || !kitchenStationId) {
    return {
      ok: false,
      problemas,
      ...(Object.keys(opcoes).length > 0 ? { opcoes } : {}),
    };
  }

  const costCents = Math.round(recipeCostCents);
  const linhas = [
    `Preço: ${money(priceCents, regionalization)}`,
    `Categoria: ${categoryLabel}`,
    `Praça: ${stationLabel}`,
    ...(input.description ? [`Descrição: ${input.description.trim()}`] : []),
    ...(prep ? [`Tempo de preparo: ${prep} min`] : []),
    recipe.length > 0
      ? `Ficha técnica: ${recipeLines.join('; ')}`
      : 'Ficha técnica: sem insumos (o estoque não vai baixar nas vendas)',
    ...(recipe.length > 0 && costCents > 0
      ? [
          `Custo estimado: ${money(costCents, regionalization)} · margem ${Math.round(((priceCents - costCents) / priceCents) * 100)}%`,
        ]
      : []),
  ];
  const avisos = [
    ...(unpriced.length > 0
      ? [
          `Sem custo cadastrado: ${unpriced.join(', ')} (o custo fica incompleto).`,
        ]
      : []),
  ];
  return {
    ok: true,
    actionKey: 'menu.create_dish',
    payload: {
      name,
      priceCents,
      description: input.description?.trim() || null,
      preparationTimeMinutes: prep,
      categoryId,
      createCategoryName,
      kitchenStationId,
      recipe,
    } satisfies CreateDishPayload,
    preview: { titulo: `Criar o prato "${name}"`, linhas, avisos },
    permissions:
      recipe.length > 0
        ? ['product.manage', 'inventory.manage']
        : ['product.manage'],
  };
}

/* -------------------------------------------------------------------------- */
/* Mudar um prato                                                              */
/* -------------------------------------------------------------------------- */

export type UpdateDishInput = Readonly<{
  dish: string;
  newName: string | null;
  priceReais: number | null;
  description: string | null;
  available: boolean | null;
  category: string | null;
  station: string | null;
}>;

export async function draftUpdateDish(
  ctx: DraftContext,
  input: UpdateDishInput,
): Promise<DraftResult> {
  const { prisma, tenantId, branchId, regionalization } = ctx;
  const [products, categories, stations] = await Promise.all([
    prisma.product.findMany({
      where: { tenantId, branchId, isActive: true },
      select: {
        id: true,
        name: true,
        priceCents: true,
        description: true,
        isAvailable: true,
        categoryId: true,
        kitchenStationId: true,
      },
      take: 2_000,
    }),
    prisma.category.findMany({
      where: { tenantId, branchId, isActive: true },
      select: { id: true, name: true },
      take: 500,
    }),
    prisma.kitchenStation.findMany({
      where: { tenantId, branchId, isActive: true },
      select: { id: true, name: true },
      take: 100,
    }),
  ]);

  const found = matchByName(products, input.dish);
  if ('missing' in found) {
    return {
      ok: false,
      problemas: [`Não encontrei "${input.dish}" no cardápio ativo.`],
    };
  }
  if ('ambiguous' in found) {
    return {
      ok: false,
      problemas: [`Qual destes pratos?`],
      opcoes: { pratos: found.ambiguous.map((product) => product.name) },
    };
  }
  const product = found.item;
  const problemas: string[] = [];
  const opcoes: Record<string, string[]> = {};
  const changes: Record<string, unknown> = {};
  const linhas: string[] = [];

  if (input.newName !== null) {
    const name = input.newName.replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 120) {
      problemas.push('O nome novo precisa ter de 2 a 120 letras.');
    } else if (
      products.some(
        (other) =>
          other.id !== product.id &&
          normalizeName(other.name) === normalizeName(name),
      )
    ) {
      problemas.push(`Já existe um produto chamado "${name}".`);
    } else if (name !== product.name) {
      changes.name = name;
      linhas.push(`Nome: ${product.name} → ${name}`);
    }
  }
  const priceCents = reaisToCents(input.priceReais);
  if (input.priceReais !== null) {
    if (priceCents === null || priceCents < 1 || priceCents > 100_000_000) {
      problemas.push('O preço precisa ser maior que zero.');
    } else if (priceCents !== product.priceCents) {
      changes.priceCents = priceCents;
      const variation = Math.round(
        ((priceCents - product.priceCents) / Math.max(1, product.priceCents)) *
          100,
      );
      linhas.push(
        `Preço: ${money(product.priceCents, regionalization)} → ${money(priceCents, regionalization)} (${variation > 0 ? '+' : ''}${variation}%)`,
      );
    }
  }
  if (input.description !== null) {
    const description = input.description.trim() || null;
    if (description !== product.description) {
      changes.description = description;
      linhas.push(`Descrição: ${description ?? 'sem descrição'}`);
    }
  }
  if (input.available !== null && input.available !== product.isAvailable) {
    changes.isAvailable = input.available;
    linhas.push(
      `Disponível para venda: ${product.isAvailable ? 'sim' : 'não'} → ${input.available ? 'sim' : 'não'}`,
    );
  }
  if (input.category !== null) {
    const category = matchByName(categories, input.category);
    if ('item' in category) {
      if (category.item.id !== product.categoryId) {
        changes.categoryId = category.item.id;
        linhas.push(`Categoria: ${category.item.name}`);
      }
    } else {
      problemas.push(`Qual categoria?`);
      opcoes.categorias = categories.map((item) => item.name);
    }
  }
  if (input.station !== null) {
    const station = matchByName(stations, input.station);
    if ('item' in station) {
      if (station.item.id !== product.kitchenStationId) {
        changes.kitchenStationId = station.item.id;
        linhas.push(`Praça: ${station.item.name}`);
      }
    } else {
      problemas.push(`Qual praça?`);
      opcoes.pracas = stations.map((item) => item.name);
    }
  }

  if (problemas.length > 0) {
    return {
      ok: false,
      problemas,
      ...(Object.keys(opcoes).length > 0 ? { opcoes } : {}),
    };
  }
  if (Object.keys(changes).length === 0) {
    return {
      ok: false,
      problemas: [`"${product.name}" já está assim; não há nada para mudar.`],
    };
  }
  return {
    ok: true,
    actionKey: 'menu.update_dish',
    payload: {
      productId: product.id,
      changes: changes as UpdateDishPayload['changes'],
    },
    preview: {
      titulo: `Alterar o prato "${product.name}"`,
      linhas,
      avisos:
        'priceCents' in changes
          ? [
              'O preço novo vale para os próximos pedidos e é enviado aos canais de venda ligados ao prato.',
            ]
          : [],
    },
    permissions: ['product.manage'],
  };
}

/* -------------------------------------------------------------------------- */
/* Configuracoes                                                               */
/* -------------------------------------------------------------------------- */

const TRUE_WORDS = /^(true|sim|s|ligar|ligado|ativar|ativo|on)$/i;
const FALSE_WORDS =
  /^(false|n[aã]o|n|desligar|desligado|desativar|inativo|off)$/i;

/** O modelo manda tudo como texto; aqui vira o tipo do campo. */
export function parseSettingText(key: string, text: string): unknown {
  const field = AI_EDITABLE_SETTINGS[key];
  const trimmed = text.trim();
  if (!field) return trimmed;
  if (field.kind === 'boolean') {
    if (TRUE_WORDS.test(trimmed)) return true;
    if (FALSE_WORDS.test(trimmed)) return false;
    return trimmed;
  }
  if (field.kind === 'int' || field.kind === 'number') {
    return Number(trimmed.replace('%', '').replace(',', '.').trim());
  }
  if (field.kind === 'color' && /^(nenhuma|null|sem cor)$/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function draftSettingsChange(
  current: Readonly<Record<string, unknown>>,
  requested: ReadonlyArray<{ setting: string; value: string }>,
): DraftResult {
  const problemas: string[] = [];
  const changes: Record<string, SettingsValue> = {};
  const linhas: string[] = [];
  const avisos: string[] = [];
  for (const { setting, value } of requested) {
    const normalized = normalizeSettingValue(
      setting,
      parseSettingText(setting, value),
    );
    if (!normalized.ok) {
      problemas.push(normalized.problem);
      continue;
    }
    const field = AI_EDITABLE_SETTINGS[setting];
    const before = current[setting] ?? null;
    if (before === normalized.value) continue;
    changes[setting] = normalized.value;
    linhas.push(
      `${field.label}: ${displaySettingValue(setting, before)} → ${displaySettingValue(setting, normalized.value)}`,
    );
    if (field.sensivel) {
      avisos.push(
        `${field.label} é um controle de dinheiro do salão e do caixa.`,
      );
    }
    if (setting === 'serviceFeePercent') {
      avisos.push('A taxa nova vale para as contas abertas a partir de agora.');
    }
  }
  if (problemas.length > 0) return { ok: false, problemas };
  if (Object.keys(changes).length === 0) {
    return {
      ok: false,
      problemas: ['As configurações já estão com esses valores.'],
    };
  }
  return {
    ok: true,
    actionKey: 'settings.update',
    payload: { changes } satisfies SettingsPayload,
    preview: {
      titulo:
        linhas.length === 1
          ? `Mudar uma configuração`
          : `Mudar ${linhas.length} configurações`,
      linhas,
      avisos,
    },
    permissions: ['settings.manage'],
  };
}
