/**
 * Diagnostico cardapio x estoque — modulo PURO.
 *
 * Responde tres perguntas que hoje ninguem consegue responder junto, e que
 * separadas nao servem para decidir nada:
 *
 *  1. que produto do cardapio NAO tem ficha tecnica (logo, vende sem baixar
 *     estoque, e o saldo mente sem nada acusar);
 *  2. que insumo esta abaixo do minimo e QUAIS produtos ele sustenta (a lista
 *     de insumos sozinha nao diz o que vai parar de sair);
 *  3. que produto esta publicado num canal externo SEM lastro de estoque — o
 *     pior caso do delivery, porque o cliente paga por algo que acabou e a
 *     recusa vem depois do dinheiro.
 *
 * Puro de proposito: e uma decisao de leitura sobre dados que vem de quatro
 * tabelas, e o que erra caro aqui e a classificacao (dizer que um produto tem
 * lastro quando nao tem), nao a consulta.
 */

/** Produto do cardapio com o minimo que a classificacao precisa. */
export type MenuProductInput = {
  id: string;
  name: string;
  isActive: boolean;
  isAvailable: boolean;
  /** Nulo quando o produto nao tem ficha tecnica montada. */
  recipe: {
    items: Array<{ ingredientId: string; quantity: number }>;
  } | null;
};

export type IngredientInput = {
  id: string;
  name: string;
  unit: string;
  currentStock: number;
  minimumStock: number;
};

/** Produto publicado num canal externo (`IntegrationMapping` de PRODUCT). */
export type ChannelPublicationInput = {
  localProductId: string;
  channel: string;
};

export type StockCoverage =
  /** Tem ficha e todo insumo com saldo acima do minimo. */
  | 'OK'
  /** Tem ficha, mas algum insumo esta no minimo ou abaixo. */
  | 'AT_RISK'
  /** Tem ficha e algum insumo esta zerado ou negativo. */
  | 'OUT'
  /** Nao tem ficha tecnica: nao ha como saber, e nao baixa estoque. */
  | 'UNTRACKED';

export type MenuProductDiagnosis = {
  productId: string;
  name: string;
  isActive: boolean;
  isAvailable: boolean;
  coverage: StockCoverage;
  /** Canais em que este produto esta publicado. Vazio = so vende aqui. */
  channels: string[];
  /** Insumos que puxaram a classificacao para baixo, do pior para o melhor. */
  limitingIngredients: Array<{
    ingredientId: string;
    name: string;
    unit: string;
    currentStock: number;
    minimumStock: number;
  }>;
};

export type IngredientExposure = {
  ingredientId: string;
  name: string;
  unit: string;
  currentStock: number;
  minimumStock: number;
  /** Produtos que param de sair quando este insumo acabar. */
  supports: Array<{ productId: string; name: string; publishedOn: string[] }>;
};

export type MenuStockDiagnosis = {
  summary: {
    products: number;
    /** Vende sem baixar estoque. */
    untracked: number;
    /** Publicado em canal externo sem lastro de estoque — o caso mais caro. */
    publishedWithoutStock: number;
    atRisk: number;
    out: number;
    /** Insumos no minimo ou abaixo. */
    ingredientsBelowMinimum: number;
  };
  products: MenuProductDiagnosis[];
  ingredients: IngredientExposure[];
};

/**
 * `<= 0` e "acabou"; `<= minimo` e "vai acabar".
 *
 * O minimo NAO e tratado como seguro: o ponto de reposicao existe justamente
 * para avisar antes do zero, e chamar de OK um insumo que chegou nele
 * desperdicaria o unico aviso que a operacao tem.
 */
function classifyIngredient(
  ingredient: IngredientInput,
): 'OK' | 'AT_RISK' | 'OUT' {
  if (ingredient.currentStock <= 0) return 'OUT';
  if (ingredient.currentStock <= ingredient.minimumStock) return 'AT_RISK';
  return 'OK';
}

const SEVERITY: Record<StockCoverage, number> = {
  OUT: 0,
  AT_RISK: 1,
  UNTRACKED: 2,
  OK: 3,
};

export function diagnoseMenuAgainstStock(input: {
  products: MenuProductInput[];
  ingredients: IngredientInput[];
  publications: ChannelPublicationInput[];
}): MenuStockDiagnosis {
  const ingredientById = new Map(input.ingredients.map((i) => [i.id, i]));

  const channelsByProduct = new Map<string, string[]>();
  for (const publication of input.publications) {
    const list = channelsByProduct.get(publication.localProductId) ?? [];
    // Um produto pode estar no mesmo canal por dois vinculos (codigo e nome):
    // repetir o canal na lista faria a tela mostrar "iFood, iFood".
    if (!list.includes(publication.channel)) list.push(publication.channel);
    channelsByProduct.set(publication.localProductId, list);
  }

  const products: MenuProductDiagnosis[] = [];
  const supportsByIngredient = new Map<
    string,
    Array<{ productId: string; name: string; publishedOn: string[] }>
  >();

  for (const product of input.products) {
    const channels = channelsByProduct.get(product.id) ?? [];
    const recipeItems = product.recipe?.items ?? [];

    // Ficha vazia conta como AUSENTE. Uma ficha criada e nunca preenchida não
    // baixa nada — tratá-la como rastreada esconderia exatamente o produto que
    // alguém começou a configurar e deixou pela metade.
    if (recipeItems.length === 0) {
      products.push({
        productId: product.id,
        name: product.name,
        isActive: product.isActive,
        isAvailable: product.isAvailable,
        coverage: 'UNTRACKED',
        channels,
        limitingIngredients: [],
      });
      continue;
    }

    let worst: 'OK' | 'AT_RISK' | 'OUT' = 'OK';
    const limiting: MenuProductDiagnosis['limitingIngredients'] = [];

    for (const item of recipeItems) {
      const ingredient = ingredientById.get(item.ingredientId);
      // Insumo referenciado que nao existe mais na lista: trata como acabado.
      // Assumir que esta cheio seria dizer que o produto tem lastro sem ter
      // como saber — e a consequencia disso e vender o que nao pode sair.
      if (!ingredient) {
        worst = 'OUT';
        continue;
      }
      const state = classifyIngredient(ingredient);
      if (state === 'OK') continue;
      if (state === 'OUT') worst = 'OUT';
      else if (worst !== 'OUT') worst = 'AT_RISK';
      limiting.push({
        ingredientId: ingredient.id,
        name: ingredient.name,
        unit: ingredient.unit,
        currentStock: ingredient.currentStock,
        minimumStock: ingredient.minimumStock,
      });
    }

    // Pior primeiro: e o insumo que decide se o produto sai hoje.
    limiting.sort((a, b) => a.currentStock - b.currentStock);

    products.push({
      productId: product.id,
      name: product.name,
      isActive: product.isActive,
      isAvailable: product.isAvailable,
      coverage: worst,
      channels,
      limitingIngredients: limiting,
    });

    for (const item of recipeItems) {
      const list = supportsByIngredient.get(item.ingredientId) ?? [];
      list.push({
        productId: product.id,
        name: product.name,
        publishedOn: channels,
      });
      supportsByIngredient.set(item.ingredientId, list);
    }
  }

  // Só os insumos que exigem ação. A lista completa de estoque já existe em
  // outra tela; aqui ela viraria ruído em volta do que precisa de compra.
  const ingredients: IngredientExposure[] = input.ingredients
    .filter((ingredient) => classifyIngredient(ingredient) !== 'OK')
    .map((ingredient) => ({
      ingredientId: ingredient.id,
      name: ingredient.name,
      unit: ingredient.unit,
      currentStock: ingredient.currentStock,
      minimumStock: ingredient.minimumStock,
      supports: supportsByIngredient.get(ingredient.id) ?? [],
    }))
    // Quem sustenta mais produto primeiro: e a compra que destrava mais venda.
    .sort(
      (a, b) =>
        b.supports.length - a.supports.length || a.name.localeCompare(b.name),
    );

  // Pior primeiro, e dentro do mesmo grau o publicado antes do que só vende
  // aqui: errar num canal externo custa a nota do restaurante, não só a venda.
  products.sort(
    (a, b) =>
      SEVERITY[a.coverage] - SEVERITY[b.coverage] ||
      b.channels.length - a.channels.length ||
      a.name.localeCompare(b.name),
  );

  const publishedWithoutStock = products.filter(
    (product) =>
      product.channels.length > 0 &&
      (product.coverage === 'OUT' || product.coverage === 'UNTRACKED'),
  ).length;

  return {
    summary: {
      products: products.length,
      untracked: products.filter((p) => p.coverage === 'UNTRACKED').length,
      publishedWithoutStock,
      atRisk: products.filter((p) => p.coverage === 'AT_RISK').length,
      out: products.filter((p) => p.coverage === 'OUT').length,
      ingredientsBelowMinimum: ingredients.length,
    },
    products,
    ingredients,
  };
}
