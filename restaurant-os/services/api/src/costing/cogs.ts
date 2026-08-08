import { Prisma } from '@prisma/client';

/**
 * AUTORIDADE ÚNICA DE CUSTO (COGS).
 * =================================
 *
 * Antes deste arquivo existiam TRÊS custos divergentes para o mesmo prato, e
 * dois deles apareciam no MESMO relatório (`ReportsService.full()` devolve
 * `overview` e `products` lado a lado):
 *
 *   1. `StockMovement.unitCostCents` — média móvel do ingrediente no instante
 *      da baixa (vira `overview.inventory.cmvCents`);
 *   2. `Product.costCents` — custo manual digitado (virava
 *      `products[].costCents` e `channels[].costCents`);
 *   3. o custo derivado da receita — `Σ(quantidade × averageCostCents)` —
 *      que só a tela de ficha técnica (`RecipesService`) calculava.
 *
 * O dono lia margem 62% numa aba e 41% na outra, para o mesmo prato, no mesmo
 * dia. Não havia bug de conta: havia três respostas para uma pergunta só.
 *
 * PRECEDÊNCIA (explícita, documentada, e a MESMA em todo ponto de leitura):
 *
 *   FROZEN  > RECIPE > MANUAL > UNKNOWN
 *
 *   FROZEN  — `OrderItem.unitCostSnapshotCents`, congelado no envio
 *             (`StockService.freezeConsumptionSnapshot`). É a autoridade
 *             máxima para QUALQUER item já vendido: o passado não muda quando
 *             o cadastro muda. É também o custo que a baixa de estoque grava
 *             em `StockMovement.unitCostCents`.
 *   RECIPE  — soma da receita VIVA × `Ingredient.averageCostCents`. Vale para
 *             o que ainda não foi vendido: ficha técnica, engenharia de
 *             cardápio, simulação de preço.
 *   MANUAL  — `Product.costCents`. DEPRECIADO como fonte direta; sobrevive
 *             como último degrau, para o prato sem receita cadastrada.
 *   UNKNOWN — nenhuma das três. Devolve `0` com `known: false`. Quem consome
 *             NÃO deve inventar margem: um custo desconhecido tratado como
 *             zero produz "margem 100%", que é a mentira mais cara do
 *             relatório.
 *
 * ZERO NÃO É RESPOSTA — EM NENHUM DEGRAU.
 * ---------------------------------------
 * `Ingredient.averageCostCents` e `Product.costCents` nascem em 0 no schema, e
 * ficam em 0 para quem monta a ficha técnica antes de precificar o estoque (ou
 * dá entrada sem digitar preço unitário: `StockService.manualIn` preserva a
 * média nesse caso). Por isso NENHUM degrau responde com zero: cada um só fala
 * quando produziu um número POSITIVO. Um degrau que responde zero com
 * `known: true` não só mente — ele atropela o degrau de baixo, que talvez
 * soubesse.
 *
 * Quando a receita sabe de ALGUMA coisa mas não de tudo (parte dos
 * ingredientes sem preço), ela responde o que sabe e MARCA o veredito com
 * `partial: true` + `unpricedLines`. O número é um PISO, e quem exibe precisa
 * poder dizer isso.
 *
 * O QUE ESTA AUTORIDADE GARANTE — E O QUE NÃO GARANTE.
 * ---------------------------------------------------
 * GARANTE: a mesma BASE DE CUSTO POR UNIDADE em todo ponto de leitura, e que a
 * baixa de estoque grave exatamente esse unitário no razão.
 *
 * NÃO GARANTE que `Σ products[].costCents` seja igual a
 * `overview.inventory.cmvCents`. Os agregados continuam diferindo, e não é
 * arredondamento:
 *
 *   * ESCOPO — `ReportsService.products()` recorta por `bill.closedAt` e só
 *     enxerga venda com sessão de mesa; o CMV recorta por
 *     `stockMovement.createdAt` e inclui balcão (`direct-order.service.ts`) e
 *     pedido de canal/delivery, que não têm `session.bill`.
 *   * COBERTURA — prato sem receita (degraus MANUAL/UNKNOWN) não gera
 *     `StockMovement` nenhum: o custo dele entra em `products[]` e em nada no
 *     CMV.
 *   * ARREDONDAMENTO — `products` faz `round(Σ linhas) × qty`; o razão faz
 *     `Σ round(linha × qty)` (`StockService.calculateTotalCost`, ROUND_HALF_UP
 *     por movimento).
 *
 * Isso está provado em `cogs-authority.spec.ts` ("os agregados divergem por
 * escopo e por cobertura"), para que ninguém gaste um dia caçando um bug que
 * não existe — ou "conserte" um dos dois lados. Reconciliar de verdade exigiria
 * um `cmvReconciliation` explícito no `overview()`.
 *
 * REGRA DE OURO: nenhum leitor pode ler `Product.costCents`, a receita ou o
 * snapshot por conta própria. Todos passam por `resolveUnitCogs`. O spec
 * `cogs-authority.spec.ts` prova que os pontos de leitura concordam.
 */

/** Degraus da precedência, do mais forte para o mais fraco. */
export type CogsSource = 'FROZEN' | 'RECIPE' | 'MANUAL' | 'UNKNOWN';

/** Origem gravável no snapshot do item (FROZEN é o resultado, não a origem). */
export type FrozenCogsSource = Extract<
  CogsSource,
  'RECIPE' | 'MANUAL' | 'UNKNOWN'
>;

export interface CogsVerdict {
  /** COGS de UMA unidade, em centavos. `0` quando `known` é falso. */
  unitCostCents: number;
  /** Degrau que respondeu. */
  source: CogsSource;
  /** Falso = custo não cadastrado. NÃO calcule margem. */
  known: boolean;
  /**
   * Quando `source === 'FROZEN'`, qual degrau produziu o número congelado.
   * Serve para o relatório dizer "congelado a partir da receita" sem que o
   * leitor precise reabrir a receita de ontem.
   */
  frozenFrom?: FrozenCogsSource;
  /**
   * A receita respondeu, mas parte dos ingredientes está sem preço:
   * `unitCostCents` é um PISO, não o custo. Ausente (e não `false`) quando a
   * resposta é completa — assim `toEqual` de veredito completo continua limpo
   * e o campo só aparece quando tem o que dizer.
   */
  partial?: boolean;
  /** Quantas linhas da receita estão sem preço. Só existe junto de `partial`. */
  unpricedLines?: number;
}

/** Uma linha de receita — viva (do Prisma) ou congelada (do snapshot). */
export interface RecipeCostLine {
  ingredientId: string;
  ingredientName: string;
  /** Quantidade por UMA unidade do produto. */
  quantityPerUnit: Prisma.Decimal;
  /** Custo médio do ingrediente, em centavos, na unidade da receita. */
  unitCostCents: number;
}

/** Forma bruta das linhas congeladas em `OrderItem.recipeSnapshot` (JSON). */
export interface FrozenRecipeLine {
  ingredientId: string;
  ingredientName: string;
  /** Decimal serializado como string — JSON não tem decimal exato. */
  quantityPerUnit: string;
  unitCostCents: number;
}

export interface ResolveUnitCogsInput {
  /** `OrderItem.unitCostSnapshotCents`. */
  frozenUnitCostCents?: number | null;
  /** `OrderItem.costSourceSnapshot`. */
  frozenSource?: string | null;
  /** Linhas da receita VIVA (vazio/ausente = produto sem receita). */
  recipeLines?: RecipeCostLine[] | null;
  /** `Product.costCents` (DEPRECIADO — último degrau). */
  manualCostCents?: number | null;
}

const UNKNOWN: CogsVerdict = {
  unitCostCents: 0,
  source: 'UNKNOWN',
  known: false,
};

function isFrozenSource(value: unknown): value is FrozenCogsSource {
  return value === 'RECIPE' || value === 'MANUAL' || value === 'UNKNOWN';
}

/** O que a receita sabe — e o que ela NÃO sabe. */
export interface RecipeCostBreakdown {
  /** Soma das linhas, arredondada UMA vez, no fim. */
  totalCents: number;
  /** Linhas cujo ingrediente tem preço (`unitCostCents > 0`). */
  pricedLines: number;
  /** Linhas cujo ingrediente ainda está sem preço. */
  unpricedLines: number;
}

/**
 * Custo de UMA unidade a partir das linhas da receita, COM a procedência.
 *
 * Arredonda uma ÚNICA vez, no fim: arredondar linha a linha (como a ficha
 * técnica fazia) empurra até meio centavo por ingrediente para dentro do CMV
 * — num prato de 12 ingredientes isso é 6 centavos por unidade que ninguém
 * consegue explicar de onde vieram.
 *
 * A contagem de linhas SEM preço é o que separa "custa R$ 0,00" de "ninguém
 * precificou os ingredientes ainda". Sem ela, o degrau RECIPE respondia zero
 * com `known: true` e atropelava um custo manual válido.
 *
 * Devolve `null` para receita ausente ou vazia, que é diferente de custo zero.
 */
export function recipeCostBreakdown(
  lines: RecipeCostLine[] | null | undefined,
): RecipeCostBreakdown | null {
  if (!lines || lines.length === 0) return null;
  let total = new Prisma.Decimal(0);
  let pricedLines = 0;
  let unpricedLines = 0;
  for (const line of lines) {
    if (Number.isFinite(line.unitCostCents) && line.unitCostCents > 0) {
      pricedLines += 1;
      total = total.plus(line.quantityPerUnit.mul(line.unitCostCents));
    } else {
      unpricedLines += 1;
    }
  }
  return {
    totalCents: Math.round(total.toNumber()),
    pricedLines,
    unpricedLines,
  };
}

/**
 * Só o total da receita. Mantido para quem exibe o custo da ficha técnica e
 * não precisa da procedência; a DECISÃO de custo é sempre de `resolveUnitCogs`.
 */
export function recipeUnitCostCents(
  lines: RecipeCostLine[] | null | undefined,
): number | null {
  return recipeCostBreakdown(lines)?.totalCents ?? null;
}

/**
 * A ÚNICA função que decide quanto custa uma unidade de um item.
 *
 * Toda leitura de custo do sistema — relatórios, ficha técnica, engenharia de
 * cardápio, baixa de estoque — passa por aqui.
 */
export function resolveUnitCogs(input: ResolveUnitCogsInput): CogsVerdict {
  // 1. CONGELADO NO PEDIDO. Vence tudo. Só um número gravado conta: um
  //    snapshot com `costSourceSnapshot = 'UNKNOWN'` significa "no envio o
  //    custo já era desconhecido" e continua desconhecido para sempre — não
  //    cai para a receita de hoje, que é justamente o passado sendo reescrito.
  if (isFrozenSource(input.frozenSource)) {
    if (input.frozenSource === 'UNKNOWN') {
      return { ...UNKNOWN, source: 'FROZEN', frozenFrom: 'UNKNOWN' };
    }
    const frozen = input.frozenUnitCostCents;
    if (typeof frozen === 'number' && Number.isFinite(frozen) && frozen >= 0) {
      return {
        unitCostCents: Math.round(frozen),
        source: 'FROZEN',
        known: true,
        frozenFrom: input.frozenSource,
      };
    }
  }

  // 2. RECEITA VIVA — e só quando ela produziu um número POSITIVO a partir de
  //    alguma linha precificada.
  //
  //    Uma receita cadastrada cujos ingredientes ainda estão em
  //    `averageCostCents = 0` soma zero. Responder RECIPE aqui era o defeito
  //    mais caro do arquivo: o veredito saía `{ 0, RECIPE, known: true }`,
  //    ATROPELAVA um custo manual válido, e — congelado no envio — fossilizava
  //    o zero como verdade permanente daquele item. No relatório do dono isso
  //    aparece como margem 100% com `unitsWithoutCost: 0`, ou seja, o sistema
  //    AFIRMANDO que conhece um custo que ninguém cadastrou.
  //
  //    Receita PARCIAL (algumas linhas com preço, outras sem) continua sendo a
  //    melhor resposta disponível — mas sai marcada como piso.
  const recipe = recipeCostBreakdown(input.recipeLines);
  if (recipe !== null && recipe.pricedLines > 0 && recipe.totalCents > 0) {
    return recipe.unpricedLines > 0
      ? {
          unitCostCents: recipe.totalCents,
          source: 'RECIPE',
          known: true,
          partial: true,
          unpricedLines: recipe.unpricedLines,
        }
      : { unitCostCents: recipe.totalCents, source: 'RECIPE', known: true };
  }

  // 3. CUSTO MANUAL (depreciado). Zero aqui NÃO é custo: é o default da coluna
  //    para quem nunca digitou nada.
  const manual = input.manualCostCents;
  if (typeof manual === 'number' && Number.isFinite(manual) && manual > 0) {
    return { unitCostCents: Math.round(manual), source: 'MANUAL', known: true };
  }

  // 4. DESCONHECIDO — honesto.
  return UNKNOWN;
}

/** COGS da LINHA (unidade × quantidade). Sempre derivado do unitário. */
export function resolveLineCogs(
  input: ResolveUnitCogsInput,
  quantity: number,
): CogsVerdict & { lineCostCents: number } {
  const verdict = resolveUnitCogs(input);
  return {
    ...verdict,
    lineCostCents: verdict.unitCostCents * quantity,
  };
}

// ---------------------------------------------------------------------------
// Adaptadores — a mesma forma de dado para todos os leitores.
// ---------------------------------------------------------------------------

/**
 * `select` de OrderItem que traz TUDO que `resolveUnitCogs` precisa.
 *
 * Existe para que nenhum relatório invente o próprio `select` e acabe
 * carregando só `product.costCents` — que foi exatamente como os três custos
 * divergiram. Quem lê custo de item vendido espalha isto no seu `select`.
 */
export const ORDER_ITEM_COGS_SELECT = {
  unitCostSnapshotCents: true,
  costSourceSnapshot: true,
  // As LINHAS congeladas, e não só o total: é delas que sai o "parcial" de um
  // item já vendido. Não há coluna `partial` — não precisa haver, porque o
  // snapshot já guarda o preço de cada ingrediente no momento da venda.
  recipeSnapshot: true,
  product: {
    select: {
      costCents: true,
      recipe: {
        select: {
          items: {
            select: {
              ingredientId: true,
              quantity: true,
              ingredient: { select: { name: true, averageCostCents: true } },
            },
          },
        },
      },
    },
  },
} as const;

/** Forma que `ORDER_ITEM_COGS_SELECT` produz (o que os leitores recebem). */
export interface OrderItemCogsShape {
  unitCostSnapshotCents: number | null;
  costSourceSnapshot: string | null;
  /** `OrderItem.recipeSnapshot`. Opcional: item legado tem `null`. */
  recipeSnapshot?: unknown;
  product: {
    costCents: number;
    recipe: {
      items: Array<{
        ingredientId: string;
        quantity: Prisma.Decimal;
        ingredient: { name: string; averageCostCents: number };
      }>;
    } | null;
  };
}

/** Normaliza linhas de receita VIVA (Prisma) para o formato da autoridade. */
export function liveRecipeLines(
  recipe: OrderItemCogsShape['product']['recipe'],
): RecipeCostLine[] | null {
  if (!recipe || recipe.items.length === 0) return null;
  return recipe.items.map((item) => ({
    ingredientId: item.ingredientId,
    ingredientName: item.ingredient.name,
    quantityPerUnit: item.quantity,
    unitCostCents: item.ingredient.averageCostCents,
  }));
}

/** COGS unitário de um item VENDIDO. Entrada canônica dos relatórios. */
export function resolveOrderItemCogs(item: OrderItemCogsShape): CogsVerdict {
  const verdict = resolveUnitCogs({
    frozenUnitCostCents: item.unitCostSnapshotCents,
    frozenSource: item.costSourceSnapshot,
    recipeLines: liveRecipeLines(item.product.recipe),
    manualCostCents: item.product.costCents,
  });

  // O CONGELADO TAMBÉM PRECISA DIZER QUE É PARCIAL.
  //
  // O snapshot guarda um total, não um "parcial" — mas guarda as LINHAS, com o
  // preço de cada ingrediente NA HORA DA VENDA. Reler dali é o que impede um
  // item vendido com ingrediente sem preço de se apresentar, para sempre, como
  // custo apurado. Nenhuma coluna nova para isso.
  if (verdict.source !== 'FROZEN' || verdict.frozenFrom !== 'RECIPE') {
    return verdict;
  }
  const frozen = recipeCostBreakdown(thawRecipeLines(item.recipeSnapshot));
  if (frozen === null || frozen.unpricedLines === 0) return verdict;
  return { ...verdict, partial: true, unpricedLines: frozen.unpricedLines };
}

/**
 * COGS unitário de um produto do CATÁLOGO (nada vendido ainda).
 *
 * Sem degrau FROZEN por definição: não existe pedido. Usado pela ficha técnica
 * e pela engenharia de cardápio.
 */
export function resolveProductCogs(product: {
  costCents: number | null;
  recipe: OrderItemCogsShape['product']['recipe'];
}): CogsVerdict {
  return resolveUnitCogs({
    recipeLines: liveRecipeLines(product.recipe),
    manualCostCents: product.costCents,
  });
}

/** Serializa linhas vivas para gravar em `OrderItem.recipeSnapshot`. */
export function freezeRecipeLines(
  lines: RecipeCostLine[] | null,
): FrozenRecipeLine[] | null {
  if (!lines || lines.length === 0) return null;
  return lines.map((line) => ({
    ingredientId: line.ingredientId,
    ingredientName: line.ingredientName,
    quantityPerUnit: line.quantityPerUnit.toString(),
    unitCostCents: line.unitCostCents,
  }));
}

/**
 * Lê `OrderItem.recipeSnapshot` de volta para linhas utilizáveis.
 *
 * Devolve `null` (e nunca lança) para snapshot ausente, malformado ou vazio —
 * quem chama decide se cai para a receita viva. Uma exceção aqui derrubaria a
 * baixa de estoque de um pedido inteiro por causa de um JSON torto.
 */
export function thawRecipeLines(value: unknown): RecipeCostLine[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const lines: RecipeCostLine[] = [];
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) return null;
    const line = raw as Partial<FrozenRecipeLine>;
    if (
      typeof line.ingredientId !== 'string' ||
      typeof line.ingredientName !== 'string' ||
      typeof line.unitCostCents !== 'number' ||
      (typeof line.quantityPerUnit !== 'string' &&
        typeof line.quantityPerUnit !== 'number')
    ) {
      return null;
    }
    let quantity: Prisma.Decimal;
    try {
      quantity = new Prisma.Decimal(line.quantityPerUnit);
    } catch {
      return null;
    }
    lines.push({
      ingredientId: line.ingredientId,
      ingredientName: line.ingredientName,
      quantityPerUnit: quantity,
      unitCostCents: line.unitCostCents,
    });
  }
  return lines;
}
