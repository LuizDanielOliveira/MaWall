import { ServiceUnavailableException } from '@nestjs/common';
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

/** Um insumo da ficha tecnica, como o cartao desenha a linha. */
export type ChatActionDishItem = Readonly<{
  nome: string;
  quantidade: string;
  situacao: 'estoque' | 'pouco' | 'sem_estoque' | 'novo';
  nota: string;
  custo: string | null;
}>;

export type ChatActionChange = Readonly<{
  campo: string;
  antes: string | null;
  depois: string;
  nota: string | null;
}>;

/**
 * OS MESMOS FATOS DAS LINHAS, EM CAMPOS.
 *
 * As linhas continuam sendo o texto do cartao (e o que a Sinapse le); o
 * detalhe so deixa a tela desenhar a ficha, o CMV e o antes/depois sem
 * reinterpretar frase. `etapas` e a ordem real da execucao no servidor.
 */
export type ChatActionDetail =
  | Readonly<{
      tipo: 'prato';
      nome: string;
      preco: string;
      partes: readonly string[];
      itens: readonly ChatActionDishItem[];
      custo: string | null;
      margem: string | null;
      cmv: number | null;
      porcoes: number;
      etapas: readonly string[];
    }>
  | Readonly<{
      tipo: 'mudancas';
      alvo: string | null;
      mudancas: readonly ChatActionChange[];
      etapas: readonly string[];
    }>;

export type ChatActionPreview = Readonly<{
  titulo: string;
  linhas: readonly string[];
  avisos: readonly string[];
  detalhe?: ChatActionDetail;
}>;

/** Abaixo disso o cartao avisa que o insumo acaba logo. */
const FEW_PORTIONS = 20;

/** Insumo que entra no estoque junto com o prato (ids so existem depois). */
export type NewIngredientPlan = Readonly<{
  name: string;
  unit: string;
  averageCostCents: number;
  currentStock: number;
  minimumStock: number;
}>;

export type CreateDishPayload = Readonly<{
  name: string;
  priceCents: number;
  description: string | null;
  preparationTimeMinutes: number | null;
  categoryId: string | null;
  createCategoryName: string | null;
  /**
   * Marca em que a categoria NOVA nasce (fora da loja principal). Ausente ou
   * null: loja principal, ou nenhuma categoria nova. Opcional porque o
   * rascunho gravado antes desta chave continua valido.
   */
  brandId?: string | null;
  kitchenStationId: string;
  /** Insumo novo nasce no estoque desta marca separada. Ausente: o da operacao. */
  stockBrandId?: string | null;
  newIngredients: readonly NewIngredientPlan[];
  /** Cada linha aponta para um insumo existente OU para um novo, pelo indice. */
  recipe: ReadonlyArray<{
    ingredientId: string | null;
    newIngredientIndex: number | null;
    quantity: number;
  }>;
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
      previousValues?: Readonly<
        Record<string, string | number | boolean | null>
      >;
      economics?: Readonly<{
        priceCents: number;
        costCents: number | null;
        contributionCents: number | null;
        cmvPercent: number | null;
        portions: number;
        missingCosts: readonly string[];
      }>;
    }>
  | Readonly<{
      ok: false;
      problemas: readonly string[];
      opcoes?: Readonly<Record<string, readonly string[]>>;
    }>;

export type DraftContext = Readonly<{
  prisma: Pick<
    PrismaService,
    | 'product'
    | 'category'
    | 'kitchenStation'
    | 'ingredient'
    | 'branchSettings'
    | 'brand'
  >;
  tenantId: string;
  branchId: string;
  regionalization: Regionalization;
  /** A marca ativa do painel: casa categoria so dentro dela, e cria nela. */
  brandId?: string | null;
  /**
   * Quem gerencia a filial (`branch.manage`). Categoria nova dentro de uma
   * marca e "em quais lojas", e so essa pessoa decide isso.
   */
  canChooseStores?: boolean;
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

/** Porcao pequena em kg ou l le melhor em g ou ml: "150 g", nao "0,15 kg". */
function portionQuantity(quantity: number, unit: RecipeUnit): string {
  if (unit === 'kg' && quantity < 1)
    return formatQuantity(decimal3(quantity * 1000), 'g');
  if (unit === 'l' && quantity < 1)
    return formatQuantity(decimal3(quantity * 1000), 'ml');
  return formatQuantity(quantity, unit);
}

function stockItem(
  name: string,
  quantity: number,
  unit: RecipeUnit,
  currentStock: number,
  costCents: number | null,
  regionalization: Regionalization,
): ChatActionDishItem {
  const portions = Math.floor(currentStock / quantity);
  return {
    nome: name,
    quantidade: portionQuantity(quantity, unit),
    situacao:
      portions < 1
        ? 'sem_estoque'
        : portions < FEW_PORTIONS
          ? 'pouco'
          : 'estoque',
    nota:
      portions < 1
        ? 'sem estoque agora'
        : portions < FEW_PORTIONS
          ? `dá para ${portions} ${portions === 1 ? 'porção' : 'porções'}`
          : 'no estoque',
    custo: costCents === null ? null : money(costCents, regionalization),
  };
}

/* -------------------------------------------------------------------------- */
/* Prato novo                                                                  */
/* -------------------------------------------------------------------------- */

/** O que a pessoa contou de um insumo que ainda nao existe no estoque. */
export type NewIngredientInput = Readonly<{
  unit: string;
  costPerUnitReais: number | null;
  packageQuantity: number | null;
  packageUnit: string | null;
  packagePriceReais: number | null;
  currentStock: number | null;
  minimumStock: number | null;
}>;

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
    newIngredient: NewIngredientInput | null;
  }>;
}>;

/**
 * A ficha tecnica como o modelo mandou, no formato que `draftCreateDish`
 * espera. Ela vai ao Claude sem `strict` (o esquema aninhado estoura a
 * gramatica do modo estrito), entao pode chegar com campo faltando ou tipo
 * trocado: o que nao der para ler vira vazio, e a validacao do rascunho
 * transforma o vazio em pergunta para a pessoa em vez de quebrar a ferramenta.
 */
export function readCreateDishInput(
  raw: Readonly<Record<string, unknown>>,
): CreateDishInput {
  const lines = Array.isArray(raw.ingredients) ? raw.ingredients : [];
  return {
    name: textOf(raw.name),
    priceReais: numberOrNull(raw.priceReais),
    category: textOrNull(raw.category),
    createCategoryIfMissing: raw.createCategoryIfMissing === true,
    station: textOrNull(raw.station),
    description: textOrNull(raw.description),
    preparationTimeMinutes: numberOrNull(raw.preparationTimeMinutes),
    ingredients: lines.filter(isPlainObject).map((line) => {
      const fresh = line.newIngredient;
      return {
        name: textOf(line.name),
        // Sem numero legivel, `NaN` cai em "quanto vai em uma porcao?".
        quantity: numberOrNull(line.quantity) ?? Number.NaN,
        unit: textOf(line.unit),
        newIngredient: isPlainObject(fresh)
          ? {
              unit: textOf(fresh.unit),
              costPerUnitReais: numberOrNull(fresh.costPerUnitReais),
              packageQuantity: numberOrNull(fresh.packageQuantity),
              packageUnit: textOrNull(fresh.packageUnit),
              packagePriceReais: numberOrNull(fresh.packagePriceReais),
              currentStock: numberOrNull(fresh.currentStock),
              minimumStock: numberOrNull(fresh.minimumStock),
            }
          : null,
      };
    }),
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/** Numero, ou texto de numero ("49,90"); o resto vira `null`. */
function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^\s*-?\d+([.,]\d+)?\s*$/.test(value)) {
    return null;
  }
  return Number(value.trim().replace(',', '.'));
}

const UNIT_OF_MEASURE: Readonly<Record<RecipeUnit, string>> = {
  kg: 'KG',
  g: 'G',
  l: 'L',
  ml: 'ML',
  un: 'UNIT',
  cx: 'BOX',
  pct: 'PACKAGE',
};

/** Acima disso por porcao, o cartao pede para conferir (provavel unidade trocada). */
const HIGH_PORTION: Readonly<Record<RecipeUnit, number>> = {
  kg: 1.5,
  g: 1500,
  l: 1.5,
  ml: 1500,
  un: 20,
  cx: 2,
  pct: 2,
};

function isRecipeUnit(value: string | null): value is RecipeUnit {
  return (
    value !== null &&
    (RECIPE_UNITS as readonly string[]).includes(value.toLowerCase())
  );
}

function capitalize(value: string): string {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed.charAt(0).toLocaleUpperCase('pt-BR') + trimmed.slice(1);
}

function decimal3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

type IngredientRow = {
  id: string;
  name: string;
  unit: string;
  averageCostCents: number;
  currentStock: unknown;
  isActive: boolean;
};

type PlannedIngredient = NewIngredientPlan;

/**
 * Cadastro de insumo novo a partir do que a pessoa disse. Devolve o plano ou
 * os problemas (as perguntas) — nunca inventa custo nem unidade.
 */
function planNewIngredient(
  name: string,
  input: NewIngredientInput,
  regionalization: Regionalization,
):
  | { ok: true; plan: PlannedIngredient; nota: string; avisos: string[] }
  | { ok: false; problemas: string[] } {
  const problemas: string[] = [];
  const avisos: string[] = [];
  const unitText = input.unit.toLowerCase();
  if (!isRecipeUnit(unitText)) {
    return {
      ok: false,
      problemas: [
        `Em que unidade o estoque controla "${name}"? Use kg, g, l, ml, un, cx ou pct.`,
      ],
    };
  }
  const unit = unitText;
  let costReais: number | null = null;
  let costNote = '';
  if (input.costPerUnitReais !== null && input.costPerUnitReais >= 0) {
    costReais = input.costPerUnitReais;
  } else if (
    input.packageQuantity !== null &&
    input.packageQuantity > 0 &&
    input.packagePriceReais !== null &&
    input.packagePriceReais >= 0 &&
    isRecipeUnit(input.packageUnit)
  ) {
    const factor = unitFactor(
      input.packageUnit.toLowerCase() as RecipeUnit,
      unit,
    );
    if (factor === null) {
      problemas.push(
        `O pacote de "${name}" está em ${input.packageUnit} e o estoque em ${unit}; diga o custo por ${unit}.`,
      );
    } else {
      costReais = input.packagePriceReais / (input.packageQuantity * factor);
      costNote = ` (pacote de ${formatQuantity(input.packageQuantity, input.packageUnit.toLowerCase() as RecipeUnit)} por ${money(Math.round(input.packagePriceReais * 100), regionalization)})`;
    }
  } else {
    problemas.push(
      `Quanto custa "${name}"? Diga o preço por ${unit}, ou o preço e o tamanho do pacote que você compra.`,
    );
  }
  const stock = input.currentStock ?? 0;
  const minimum = input.minimumStock ?? 0;
  if (!(stock >= 0) || !(minimum >= 0)) {
    problemas.push(`O estoque de "${name}" não pode ser negativo.`);
  }
  if (problemas.length > 0 || costReais === null) {
    return { ok: false, problemas };
  }

  // O custo medio e guardado em centavos inteiros POR UNIDADE de controle.
  // Insumo barato controlado em g ou ml perde precisao no arredondamento.
  const exactCents = costReais * 100;
  const averageCostCents = Math.round(exactCents);
  if (
    exactCents > 0 &&
    Math.abs(averageCostCents - exactCents) / exactCents > 0.02
  ) {
    avisos.push(
      `O custo de ${name} por ${unit} arredonda de ${(exactCents / 100).toLocaleString('pt-BR', { maximumFractionDigits: 4 })} para ${money(averageCostCents, regionalization)}; controlar em ${unit === 'g' ? 'kg' : unit === 'ml' ? 'l' : 'uma unidade maior'} deixa o custo exato.`,
    );
  }
  if (averageCostCents === 0) {
    avisos.push(`${name} entra com custo zero: o CMV do prato fica errado.`);
  }
  const plan: PlannedIngredient = {
    name: capitalize(name),
    unit: UNIT_OF_MEASURE[unit],
    averageCostCents,
    currentStock: decimal3(stock),
    minimumStock: decimal3(minimum),
  };
  const nota =
    `${plan.name}: controle em ${unit}, custo ${money(averageCostCents, regionalization)}/${unit}${costNote}` +
    `, estoque inicial ${formatQuantity(plan.currentStock, unit)}` +
    (plan.minimumStock > 0
      ? `, mínimo ${formatQuantity(plan.minimumStock, unit)}`
      : '');
  return { ok: true, plan, nota, avisos };
}

export async function loadDishDraftSnapshot(ctx: DraftContext) {
  const { prisma, tenantId, branchId, brandId } = ctx;
  // Marca separada baixa do estoque dela; as outras, do estoque da operacao.
  const lensBrand = brandId
    ? await prisma.brand.findFirst({
        where: { tenantId, branchId, id: brandId },
        select: { ownMenuAt: true, ownStockAt: true },
      })
    : null;
  const stockBrandId = lensBrand?.ownStockAt ? (brandId as string) : null;
  const [existing, categories, stations, ingredients, settings] =
    await Promise.all([
      prisma.product.findMany({
        // Marca separada tem o proprio cardapio: o mesmo nome em outra loja
        // nao e prato repetido.
        where: lensBrand?.ownMenuAt
          ? {
              tenantId,
              branchId,
              category: { brands: { some: { brandId: brandId as string } } },
            }
          : { tenantId, branchId },
        select: { id: true, name: true },
        orderBy: { id: 'asc' },
        take: 2_001,
      }),
      prisma.category.findMany({
        // Dentro de uma marca, so as categorias dela: a Sinapse na Dom Vitorio
        // nao pode por o prato numa categoria da Caserita.
        where: brandId
          ? { tenantId, branchId, brands: { some: { brandId } } }
          : { tenantId, branchId },
        select: { id: true, name: true, isActive: true },
        orderBy: { id: 'asc' },
        take: 501,
      }),
      prisma.kitchenStation.findMany({
        where: { tenantId, branchId, isActive: true },
        select: { id: true, name: true },
        orderBy: { id: 'asc' },
        take: 101,
      }),
      prisma.ingredient.findMany({
        where: { tenantId, branchId, brandId: stockBrandId },
        select: {
          id: true,
          name: true,
          unit: true,
          averageCostCents: true,
          currentStock: true,
          isActive: true,
        },
        orderBy: { id: 'asc' },
        take: 3_001,
      }) as Promise<IngredientRow[]>,
      prisma.branchSettings.findFirst({
        where: { tenantId, branchId },
        select: {
          timezone: true,
          currency: true,
          locale: true,
          blockSaleWithoutStock: true,
          autoMarkProductUnavailableWithoutStock: true,
        },
      }),
    ]);
  if (
    existing.length > 2000 ||
    categories.length > 500 ||
    stations.length > 100 ||
    ingredients.length > 3000
  )
    throw new ServiceUnavailableException(
      'Catálogo excede o orçamento de comparação; refine o cadastro antes de continuar. Nenhum snapshot parcial foi aprovado.',
    );
  return {
    existing,
    categories,
    stations,
    ingredients,
    settings,
    stockBrandId,
  };
}

export type DishDraftSnapshot = Awaited<
  ReturnType<typeof loadDishDraftSnapshot>
>;

export async function draftCreateDish(
  ctx: DraftContext,
  input: CreateDishInput,
  snapshot?: DishDraftSnapshot,
): Promise<DraftResult> {
  const { regionalization } = ctx;
  const {
    existing,
    categories,
    stations,
    ingredients,
    settings,
    stockBrandId,
  } = snapshot ?? (await loadDishDraftSnapshot(ctx));
  const activeIngredients = ingredients.filter((item) => item.isActive);

  const problemas: string[] = [];
  const avisos: string[] = [];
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

  // Categoria e obrigatoria aqui: prato sem categoria some no cardapio
  // agrupado e no link publico.
  let categoryId: string | null = null;
  let createCategoryName: string | null = null;
  let categoryLabel = '';
  const activeCategories = categories.filter((category) => category.isActive);
  if (!input.category) {
    problemas.push('Em qual categoria do cardápio o prato entra?');
    opcoes.categorias = activeCategories.map((category) => category.name);
  } else {
    const found = matchByName(categories, input.category);
    if ('item' in found) {
      categoryId = found.item.id;
      categoryLabel = found.item.name;
      if (!found.item.isActive) {
        avisos.push(
          `A categoria ${found.item.name} está inativa: o prato não aparece no cardápio até ela ser reativada.`,
        );
      }
    } else if ('ambiguous' in found) {
      problemas.push(
        `Mais de uma categoria parece "${input.category}". Qual delas?`,
      );
      opcoes.categorias = found.ambiguous.map((category) => category.name);
    } else if (input.createCategoryIfMissing) {
      createCategoryName = capitalize(input.category);
      if (createCategoryName.length < 2) {
        problemas.push('O nome da categoria nova precisa de 2 letras ou mais.');
      }
      // Dentro de uma marca a categoria nasce so nela, e isso e "em quais
      // lojas": decisao de quem gerencia a filial. Dito aqui, no rascunho —
      // deixar para o clique seria um 403 depois de a pessoa conferir tudo.
      if (ctx.brandId && !ctx.canChooseStores) {
        problemas.push(
          'Só quem gerencia a filial cria categoria dentro de uma marca. Use uma categoria que já existe nesta marca ou peça a quem gerencia.',
        );
      }
      categoryLabel = ctx.brandId
        ? `${createCategoryName} (categoria nova, só nesta marca)`
        : `${createCategoryName} (categoria nova)`;
    } else {
      problemas.push(
        `Não existe a categoria "${input.category}". Use uma das existentes ou confirme que quer criar essa categoria.`,
      );
      opcoes.categorias = activeCategories.map((category) => category.name);
    }
  }

  // Sem praca o prato cairia na praca padrao da filial, e quem pediu o prato ao
  // chat sabe onde ele e feito: a praca e obrigatoria aqui mesmo sendo opcional
  // no cadastro.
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

  if (input.ingredients.length === 0) {
    problemas.push(
      'Quais insumos vão no prato, e quanto de cada um por porção? Sem ficha técnica o estoque não baixa nas vendas.',
    );
  }

  const newIngredients: PlannedIngredient[] = [];
  const newIngredientNotes: string[] = [];
  const recipe: Array<{
    ingredientId: string | null;
    newIngredientIndex: number | null;
    quantity: number;
  }> = [];
  const recipeLines: string[] = [];
  const items: ChatActionDishItem[] = [];
  let recipeCostCents = 0;
  const unpriced: string[] = [];
  const portions: number[] = [];
  const seen = new Set<string>();

  for (const line of input.ingredients) {
    const unit = line.unit.toLowerCase();
    if (!isRecipeUnit(unit)) {
      problemas.push(
        `Unidade "${line.unit}" de ${line.name} não é reconhecida.`,
      );
      continue;
    }
    if (!(line.quantity > 0)) {
      problemas.push(`Quanto de ${line.name} vai em uma porção?`);
      continue;
    }

    // 1) Ja existe no estoque (nome exato, ou um unico parecido).
    const exactInactive = ingredients.find(
      (item) =>
        !item.isActive && normalizeName(item.name) === normalizeName(line.name),
    );
    const found = matchByName(activeIngredients, line.name);
    const exactActive =
      'item' in found &&
      normalizeName(found.item.name) === normalizeName(line.name);
    let existingIngredient: IngredientRow | null = null;
    if ('item' in found && (exactActive || !line.newIngredient)) {
      existingIngredient = found.item;
      if (line.newIngredient) {
        avisos.push(
          `${found.item.name} já existe no estoque; usei o cadastro existente.`,
        );
      }
    } else if (exactInactive) {
      problemas.push(
        `"${exactInactive.name}" existe no estoque mas está inativo. Reative em Estoque ou use outro insumo.`,
      );
      continue;
    } else if ('ambiguous' in found && !line.newIngredient) {
      problemas.push(
        `Qual destes é o "${line.name}"? Se não for nenhum, diga que é um insumo novo.`,
      );
      opcoes[`insumo:${line.name}`] = found.ambiguous.map((item) => item.name);
      continue;
    }

    if (existingIngredient) {
      if (seen.has(existingIngredient.id)) {
        problemas.push(
          `${existingIngredient.name} apareceu duas vezes na ficha técnica.`,
        );
        continue;
      }
      seen.add(existingIngredient.id);
      const ingredientUnit =
        UNIT_OF_INGREDIENT[existingIngredient.unit] ?? 'un';
      const quantity = convertRecipeQuantity(
        line.quantity,
        unit,
        existingIngredient.unit,
      );
      if (quantity === null) {
        problemas.push(
          `${existingIngredient.name} é controlado em ${ingredientUnit}; informe a quantidade em ${ingredientUnit}.`,
        );
        continue;
      }
      if (!(quantity >= 0.001)) {
        problemas.push(
          `A quantidade de ${existingIngredient.name} é pequena demais para a unidade ${ingredientUnit}.`,
        );
        continue;
      }
      recipe.push({
        ingredientId: existingIngredient.id,
        newIngredientIndex: null,
        quantity,
      });
      const said =
        normalizeName(existingIngredient.name) === normalizeName(line.name)
          ? ''
          : ` (você disse "${line.name}")`;
      recipeLines.push(
        `${formatQuantity(quantity, ingredientUnit)} de ${existingIngredient.name}${said}`,
      );
      if (existingIngredient.averageCostCents > 0) {
        recipeCostCents += quantity * existingIngredient.averageCostCents;
      } else {
        unpriced.push(existingIngredient.name);
      }
      portions.push(Number(existingIngredient.currentStock) / quantity);
      items.push(
        stockItem(
          existingIngredient.name,
          quantity,
          ingredientUnit,
          Number(existingIngredient.currentStock),
          existingIngredient.averageCostCents > 0
            ? Math.round(quantity * existingIngredient.averageCostCents)
            : null,
          regionalization,
        ),
      );
      if (quantity > HIGH_PORTION[ingredientUnit]) {
        avisos.push(
          `${formatQuantity(quantity, ingredientUnit)} de ${existingIngredient.name} por porção é muito; confira a unidade.`,
        );
      }
      continue;
    }

    // 2) Insumo novo: cadastra no estoque junto com o prato.
    if (!line.newIngredient) {
      problemas.push(
        `"${line.name}" não existe no estoque. Para cadastrar, preciso: a unidade de controle (kg, g, l, ml ou un), o custo por unidade ou o preço e o tamanho do pacote, e, se tiver, quanto há agora e o estoque mínimo.`,
      );
      continue;
    }
    const planned = planNewIngredient(
      line.name,
      line.newIngredient,
      regionalization,
    );
    if (!planned.ok) {
      problemas.push(...planned.problemas);
      continue;
    }
    const key = normalizeName(planned.plan.name);
    if (seen.has(key)) {
      problemas.push(
        `${planned.plan.name} apareceu duas vezes na ficha técnica.`,
      );
      continue;
    }
    seen.add(key);
    const plannedUnit = UNIT_OF_INGREDIENT[planned.plan.unit] ?? 'un';
    const quantity = convertRecipeQuantity(
      line.quantity,
      unit,
      planned.plan.unit,
    );
    if (quantity === null || !(quantity >= 0.001)) {
      problemas.push(
        `${planned.plan.name} vai ser controlado em ${plannedUnit}; informe a quantidade por porção em ${plannedUnit}.`,
      );
      continue;
    }
    const similar = activeIngredients.filter((item) => {
      const a = normalizeName(item.name);
      return a.includes(key) || key.includes(a);
    });
    if (similar.length > 0) {
      avisos.push(
        `${planned.plan.name} é parecido com ${similar.map((item) => item.name).join(', ')}, que já está no estoque; confira se não é o mesmo.`,
      );
    }
    newIngredients.push(planned.plan);
    newIngredientNotes.push(planned.nota);
    avisos.push(...planned.avisos);
    recipe.push({
      ingredientId: null,
      newIngredientIndex: newIngredients.length - 1,
      quantity,
    });
    recipeLines.push(
      `${formatQuantity(quantity, plannedUnit)} de ${planned.plan.name} (novo no estoque)`,
    );
    if (planned.plan.averageCostCents > 0) {
      recipeCostCents += quantity * planned.plan.averageCostCents;
    } else {
      unpriced.push(planned.plan.name);
    }
    portions.push(planned.plan.currentStock / quantity);
    items.push({
      nome: planned.plan.name,
      quantidade: portionQuantity(quantity, plannedUnit),
      situacao: 'novo',
      nota:
        planned.plan.currentStock > 0
          ? `novo · entram ${formatQuantity(planned.plan.currentStock, plannedUnit)}`
          : 'novo no estoque',
      custo:
        planned.plan.averageCostCents > 0
          ? money(
              Math.round(quantity * planned.plan.averageCostCents),
              regionalization,
            )
          : null,
    });
    if (quantity > HIGH_PORTION[plannedUnit]) {
      avisos.push(
        `${formatQuantity(quantity, plannedUnit)} de ${planned.plan.name} por porção é muito; confira a unidade.`,
      );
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

  // A conta do prato, como o CMV do relatorio vai ve-la.
  const costCents = Math.round(recipeCostCents);
  const costLine: string[] = [];
  if (costCents > 0 && unpriced.length === 0) {
    const cmv = Math.round((costCents / priceCents) * 100);
    costLine.push(
      `Custo por porção: ${money(costCents, regionalization)} · CMV ${cmv}% · contribuição parcial dos insumos ${money(priceCents - costCents, regionalization)} por prato (não é lucro líquido)`,
    );
    if (costCents >= priceCents) {
      avisos.push('O preço não cobre o custo dos insumos.');
    } else if (cmv > 40) {
      avisos.push(
        `CMV de ${cmv}% está alto; em restaurante o comum fica entre 25% e 35%.`,
      );
    }
  }
  const possible = portions.length > 0 ? Math.floor(Math.min(...portions)) : 0;
  const stockLine = `Com o estoque atual dá para ${possible} ${possible === 1 ? 'porção' : 'porções'}`;
  if (possible === 0) {
    if (settings?.blockSaleWithoutStock) {
      avisos.push(
        '"Bloquear venda sem estoque" está ligado: o prato só vende depois da entrada dos insumos.',
      );
    } else if (settings?.autoMarkProductUnavailableWithoutStock) {
      avisos.push(
        'O prato pode ficar indisponível automaticamente até a entrada dos insumos.',
      );
    }
  }
  if (unpriced.length > 0) {
    avisos.push(
      `Sem custo cadastrado: ${unpriced.join(', ')} (o custo do prato fica incompleto).`,
    );
  }

  const linhas = [
    `Preço: ${money(priceCents, regionalization)}`,
    `Categoria: ${categoryLabel}`,
    `Praça: ${stationLabel}`,
    ...(input.description ? [`Descrição: ${input.description.trim()}`] : []),
    ...(prep ? [`Tempo de preparo: ${prep} min`] : []),
    `Ficha técnica por porção: ${recipeLines.join('; ')}`,
    ...(newIngredientNotes.length > 0
      ? [`Novos insumos no estoque: ${newIngredientNotes.join('; ')}`]
      : []),
    ...costLine,
    stockLine,
  ];
  // A ordem de `execute` no servico: insumos, categoria, prato, ficha.
  const etapas = [
    ...newIngredients.map((plan) => `Cadastrando ${plan.name} no estoque`),
    ...(createCategoryName
      ? [
          ctx.brandId
            ? `Criando a categoria ${createCategoryName} nesta marca`
            : `Criando a categoria ${createCategoryName}`,
        ]
      : []),
    `Criando o prato ${name}`,
    ...(recipe.length > 0 ? ['Salvando a ficha técnica'] : []),
  ];
  const detalhe: ChatActionDetail = {
    tipo: 'prato',
    nome: name,
    preco: money(priceCents, regionalization),
    partes: [categoryLabel, stationLabel, ...(prep ? [`${prep} min`] : [])],
    itens: items,
    custo:
      costCents > 0 && unpriced.length === 0
        ? money(costCents, regionalization)
        : null,
    margem:
      costCents > 0 && unpriced.length === 0
        ? money(priceCents - costCents, regionalization)
        : null,
    cmv:
      costCents > 0 && unpriced.length === 0
        ? Math.round((costCents / priceCents) * 100)
        : null,
    porcoes: possible,
    etapas,
  };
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
      // A marca so importa para a categoria NOVA: o prato entra na marca pela
      // categoria, como qualquer outro.
      brandId: createCategoryName ? (ctx.brandId ?? null) : null,
      stockBrandId,
      kitchenStationId,
      newIngredients: newIngredients.map((plan) => ({
        name: plan.name,
        unit: plan.unit,
        averageCostCents: plan.averageCostCents,
        currentStock: plan.currentStock,
        minimumStock: plan.minimumStock,
      })),
      recipe,
    } satisfies CreateDishPayload,
    preview: { titulo: `Criar o prato "${name}"`, linhas, avisos, detalhe },
    permissions: [
      'product.manage',
      'inventory.manage',
      ...(createCategoryName && ctx.brandId ? ['branch.manage'] : []),
    ],
    economics: {
      priceCents,
      costCents: unpriced.length ? null : costCents,
      contributionCents: unpriced.length ? null : priceCents - costCents,
      cmvPercent: unpriced.length
        ? null
        : Math.round((costCents / priceCents) * 10_000) / 100,
      portions: possible,
      missingCosts: unpriced,
    },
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
  const mudancas: ChatActionChange[] = [];
  const change = (
    campo: string,
    antes: string | null,
    depois: string,
    nota: string | null = null,
  ) => mudancas.push({ campo, antes, depois, nota });
  const yesNo = (value: boolean) => (value ? 'sim' : 'não');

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
      change('Nome', product.name, name);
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
      change(
        'Preço',
        money(product.priceCents, regionalization),
        money(priceCents, regionalization),
        `${variation > 0 ? '+' : ''}${variation}%`,
      );
    }
  }
  if (input.description !== null) {
    const description = input.description.trim() || null;
    if (description !== product.description) {
      changes.description = description;
      linhas.push(`Descrição: ${description ?? 'sem descrição'}`);
      change('Descrição', product.description, description ?? 'sem descrição');
    }
  }
  if (input.available !== null && input.available !== product.isAvailable) {
    changes.isAvailable = input.available;
    linhas.push(
      `Disponível para venda: ${product.isAvailable ? 'sim' : 'não'} → ${input.available ? 'sim' : 'não'}`,
    );
    change(
      'Disponível para venda',
      yesNo(product.isAvailable),
      yesNo(input.available),
    );
  }
  if (input.category !== null) {
    const category = matchByName(categories, input.category);
    if ('item' in category) {
      if (category.item.id !== product.categoryId) {
        changes.categoryId = category.item.id;
        linhas.push(`Categoria: ${category.item.name}`);
        change(
          'Categoria',
          categories.find((item) => item.id === product.categoryId)?.name ??
            null,
          category.item.name,
        );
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
        change(
          'Praça',
          stations.find((item) => item.id === product.kitchenStationId)?.name ??
            null,
          station.item.name,
        );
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
      detalhe: {
        tipo: 'mudancas',
        alvo: product.name,
        mudancas,
        etapas: [`Salvando o prato ${product.name}`],
      },
    },
    permissions: ['product.manage'],
    previousValues: Object.fromEntries(
      Object.keys(changes).map((key) => [
        key,
        product[key as keyof typeof product] ?? null,
      ]),
    ),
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
  const mudancas: ChatActionChange[] = [];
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
    mudancas.push({
      campo: field.label,
      antes: displaySettingValue(setting, before),
      depois: displaySettingValue(setting, normalized.value),
      nota: null,
    });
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
      detalhe: {
        tipo: 'mudancas',
        alvo: null,
        mudancas,
        etapas: ['Salvando as configurações'],
      },
    },
    permissions: ['settings.manage'],
    previousValues: Object.fromEntries(
      Object.keys(changes).map((key) => [
        key,
        (current[key] ?? null) as SettingsValue,
      ]),
    ),
  };
}
