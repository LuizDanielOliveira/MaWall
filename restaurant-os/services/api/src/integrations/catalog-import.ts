/**
 * Espelho do cardapio do PARCEIRO para o nosso — modulo PURO.
 *
 * E o sentido inverso de `catalog-publication`, e existe pelo motivo mais
 * comum de todos: a loja ja tinha cardapio no iFood, cadastrado pelo portal,
 * antes de existir cardapio aqui. Sem este caminho o operador teria que
 * redigitar item por item para so entao poder publicar — e cada erro de
 * digitacao viraria um item duplicado na loja.
 *
 * Tres regras organizam o modulo, e as tres existem porque importar mexe em
 * DINHEIRO e em cardapio ja em operacao:
 *
 * 1. **Nunca sobrescreve o que ja foi decidido aqui.** Produto que existe
 *    localmente tem nome e preco de casa PROPRIOS: a importacao preenche o que
 *    esta vazio (categoria, descricao, foto) e nada mais. O preco do parceiro
 *    entra como preco de CANAL, que e o que ele e.
 * 2. **Nunca ressuscita o que foi arquivado.** Produto inativo aqui foi tirado
 *    do cardapio por decisao de alguem; o espelho aponta e segue.
 * 3. **Casa antes de criar.** Item do parceiro que corresponde a produto nosso
 *    vira VINCULO, nunca copia. Criar a copia daria dois produtos com o mesmo
 *    nome no cardapio e dois itens na loja do cliente.
 */

import { categoryKey } from './catalog-publication';
import type { PartnerCatalogSnapshot } from './catalog-publication';
import { productNameKey } from './channel-order-materializer';

/** Categoria local, como o planejador precisa ve-la. */
export type LocalImportCategory = {
  id: string;
  name: string;
  sortOrder: number;
  /** Falso quando a categoria existe na filial, mas fora da marca desta conexao. */
  inScope?: boolean;
};

/**
 * Produto local.
 *
 * Entram os INATIVOS de proposito: eles nao sao alvo de importacao, mas
 * precisam ser vistos para que um item do parceiro com o mesmo nome nao vire
 * um segundo produto homonimo no cardapio.
 */
export type LocalImportProduct = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  /** Preco da CASA, em centavos. Nunca e tocado pela importacao. */
  priceCents: number;
  isActive: boolean;
  categoryId: string | null;
  /** Falso quando o produto existe na filial, mas fora da marca desta conexao. */
  inScope?: boolean;
  /** Preco ja decidido para ESTE canal. null = ainda nao existe. */
  channelPriceCents: number | null;
  /** Ids dos grupos de complementos ja vinculados a este produto. */
  modifierGroupIds: string[];
  /**
   * O produto tem ficha tecnica COM pelo menos um insumo?
   *
   * E o que decide se a venda move estoque. Ficha criada e nunca preenchida
   * conta como AUSENTE — mesma regra do diagnostico cardapio x estoque: uma
   * ficha vazia nao baixa nada, e trata-la como rastreada esconderia
   * exatamente o produto que alguem comecou a configurar e deixou pela metade.
   */
  hasRecipe: boolean;
};

export type LocalImportModifierOption = {
  id: string;
  name: string;
  priceCents: number;
  isActive: boolean;
};

export type LocalImportModifierGroup = {
  id: string;
  name: string;
  minSelected: number;
  maxSelected: number;
  isRequired: boolean;
  isActive: boolean;
  /**
   * Falso quando algum produto vinculado a este grupo esta fora do recorte desta
   * conexao. O grupo e da FILIAL, nao da marca: gravar nele a opcao nova do iFood
   * da marca A a mostraria no "Molhos" que a marca B tambem vende. Fora do
   * recorte ele so e reaproveitado pelo produto que ja o carrega, e sem opcao
   * nova. Grupo sem vinculo nenhum conta como dentro do recorte.
   */
  inScope?: boolean;
  options: LocalImportModifierOption[];
};

export type LocalImportMenu = {
  categories: LocalImportCategory[];
  products: LocalImportProduct[];
  modifierGroups: LocalImportModifierGroup[];
};

/** Como o item do parceiro foi reconhecido como um produto que ja e nosso. */
export type ImportMatchSource =
  /** O `externalCode` de la e um id de produto daqui: nos publicamos este item. */
  | 'EXTERNAL_CODE'
  /** Existe vinculo gravado (`IntegrationMapping`) apontando para o produto. */
  | 'MAPPING'
  /** Mesmo nome normalizado. E a rede de seguranca para catalogo cadastrado por fora. */
  | 'NAME';

/** Campo que a importacao vai PREENCHER num produto que ja existe. */
export type ImportFill = 'CATEGORY' | 'DESCRIPTION' | 'IMAGE' | 'CHANNEL_PRICE';

/**
 * Observacao por item. Nao trava nada — muda o que o operador revisa.
 *
 * Codigo de maquina, nunca frase pronta: o texto nasce no catalogo de traducao
 * da tela, como nos impedimentos da publicacao.
 */
export type ImportItemNote =
  /**
   * O produto vai NASCER com o preco do parceiro como preco da casa. Nao ha
   * outra fonte, e o preco do marketplace costuma embutir a comissao — quem
   * nao revisar vende no salao pelo preco do iFood.
   */
  | { code: 'HOUSE_PRICE_FROM_PARTNER'; partnerCents: number }
  /**
   * Ja existe preco de canal decidido aqui e ele diverge do que esta publicado
   * la. A importacao NAO sobrescreve: quem decidiu aquele numero foi alguem.
   *
   * Desde 27/08/2026 esse "alguem" tem tela e trilha: o CRUD de preco por canal
   * (`PUT /channel-prices/connections/:publicId/products/:productId`) grava
   * `decidedBy`, e a conferencia horaria de cardapio
   * (`catalog-reconciliation.service.ts`) reabre a divergencia como pendencia
   * quando ela persiste — este aviso deixou de ser a unica vez em que alguem
   * ficava sabendo.
   */
  | { code: 'CHANNEL_PRICE_DIVERGES'; localCents: number; partnerCents: number }
  /** Preco da casa diferente do preco do parceiro. Informativo. */
  | { code: 'HOUSE_PRICE_DIFFERS'; localCents: number; partnerCents: number }
  /** Produto arquivado aqui. Espelho aponta, nao reativa. */
  | { code: 'LOCAL_PRODUCT_INACTIVE' }
  /** Item pausado no parceiro: nasce/permanece indisponivel aqui. */
  | { code: 'PARTNER_ITEM_PAUSED' }
  /**
   * O produto vai VENDER no canal sem baixar insumo nenhum.
   *
   * O parceiro nao conhece a sua ficha tecnica — nao ha de onde tira-la. Entao
   * todo produto que NASCE desta importacao nasce sem ficha, e todo produto que
   * ja existia sem ficha continua sem. Nos dois casos a venda sai do sistema sem
   * descontar um grama, em silencio, e a diferenca so aparece no inventario do
   * fim do mes — longe demais da causa para alguem ligar as duas coisas.
   *
   * Aviso, nunca impedimento: cardapio sem ficha tecnica e um estado legitimo
   * (bebida revendida, por exemplo), e travar a importacao por isso impediria
   * justamente quem esta comecando de trazer o cardapio.
   */
  | { code: 'SELLS_WITHOUT_STOCK' };

/** Motivo estruturado que impede importar UM item. */
export type ImportBlocker = {
  code:
    /** Item sem nome legivel: nao da para criar produto sem nome. */
    | 'PARTNER_ITEM_WITHOUT_NAME'
    /** Preco que nao e inteiro nao-negativo em centavos. */
    | 'PARTNER_ITEM_INVALID_PRICE'
    /**
     * Dois itens do parceiro colapsam no MESMO nome normalizado. O cardapio
     * daqui recusa nome duplicado (regra do CRUD de produtos), entao criar os
     * dois falharia no meio da importacao — e o operador ficaria com metade.
     */
    | 'DUPLICATE_PARTNER_NAME';
  partnerItemId: string;
  name: string;
};

export type ImportCategoryPlan = {
  action: 'CREATE' | 'REUSE';
  partnerCategoryId: string;
  name: string;
  /** Preenchido quando a secao ja existe aqui. */
  localCategoryId: string | null;
  sortOrder: number;
};

export type ImportOptionPlan = {
  action: 'CREATE' | 'REUSE';
  partnerOptionId: string;
  name: string;
  priceCents: number;
  localModifierId: string | null;
};

export type ImportGroupPlan = {
  action: 'CREATE' | 'REUSE';
  partnerGroupId: string;
  name: string;
  min: number;
  max: number;
  isRequired: boolean;
  localGroupId: string | null;
  /** O vinculo produto<->grupo precisa nascer? */
  linkToProduct: boolean;
  options: ImportOptionPlan[];
};

/**
 * Opcao do parceiro que NAO entra aqui: o produto ja carrega o grupo, e ele
 * tambem serve a outra loja. Criar a opcao a faria aparecer la; mover o produto
 * para uma copia do grupo perderia o que so o original tem (modo de preco, papel
 * no montador) e recusaria ticket aberto. E o pedido do canal nao depende disto:
 * complemento do iFood vira nota do item, nunca `Modifier`
 * (`channel-order-materializer.ts`).
 */
export type ImportSkippedSharedOption = {
  groupName: string;
  optionName: string;
  itemName: string;
};

export type ImportItemPlan = {
  /**
   * `CREATE` cria o produto; `COMPLETE` preenche buracos de um produto que ja
   * existe; `LINK` so grava o vinculo; `UNCHANGED` nao faz nada.
   *
   * `LINK` e `UNCHANGED` sao separados porque o vinculo e justamente o que
   * fecha o laco com a publicacao: sem ele, publicar depois criaria a copia.
   */
  action: 'CREATE' | 'COMPLETE' | 'LINK' | 'UNCHANGED';
  partnerItemId: string;
  partnerExternalCode: string | null;
  name: string;
  description: string | null;
  imageUrl: string | null;
  matchedBy: ImportMatchSource | null;
  localProductId: string | null;
  partnerPriceCents: number;
  /** Preco da casa do produto que sera CRIADO. null quando o produto ja existe. */
  housePriceCents: number | null;
  /** Preco de canal a gravar. null = nada a gravar (ja existe ou diverge). */
  channelPriceCents: number | null;
  partnerCategoryId: string | null;
  categoryName: string | null;
  /** Disponibilidade espelhada do parceiro. */
  isAvailable: boolean;
  /**
   * A importacao deve gravar o vinculo deste item?
   *
   * FALSO quando `matchedBy === 'EXTERNAL_CODE'`, e este e o campo mais
   * delicado do plano. Item casado por `externalCode` foi PUBLICADO por nos, e
   * a publicacao grava o vinculo com `externalId = id do NOSSO produto` — que e
   * exatamente a chave que o materializador usa quando o pedido chega
   * (`loadProductMappings`: `externalId` vence, `externalNameKey` e a rede de
   * seguranca). Reescrever esse vinculo com o id do item DO PARCEIRO trocaria
   * uma chave forte por uma fraca: o pedido passaria a depender do nome, e
   * renomear o produto quebraria o mapeamento sem nenhum aviso.
   *
   * FALSO tambem em `MAPPING`: ali o vinculo ja aponta para este item.
   */
  linkMapping: boolean;
  /** O que sera preenchido num produto existente. Vazio em `CREATE`. */
  fills: ImportFill[];
  groups: ImportGroupPlan[];
  notes: ImportItemNote[];
};

/** Produto nosso que nao tem correspondente no parceiro. */
export type LocalOnlyProduct = {
  localProductId: string;
  name: string;
  priceCents: number;
  isActive: boolean;
};

export type CatalogImportPlan = {
  categories: ImportCategoryPlan[];
  items: ImportItemPlan[];
  /**
   * NAO sao apagados nem publicados automaticamente. Sao a outra metade da
   * divergencia: o que existe aqui e nao existe la. Apontar e trabalho do
   * espelho; decidir e do operador.
   */
  localOnly: LocalOnlyProduct[];
  /** Categorias de outra loja que passam a aparecer na marca desta conexao. */
  sharedCategories: Array<{ localCategoryId: string; name: string }>;
  /** Ordenadas e sem repeticao: entram na assinatura do plano. */
  skippedSharedOptions: ImportSkippedSharedOption[];
  preview: {
    itemsToCreate: number;
    itemsToComplete: number;
    itemsToLink: number;
    itemsUnchanged: number;
    categoriesToCreate: number;
    groupsToCreate: number;
    optionsToCreate: number;
    /** Produtos que nascem com o preco do parceiro como preco da casa. */
    housePricesFromPartner: number;
    /** Precos de canal ja decididos aqui que divergem do publicado la. */
    channelPriceDivergences: number;
    /** Itens que nascem/ficam indisponiveis por estarem pausados la. */
    itemsPaused: number;
    /**
     * Produtos que passarao a vender no canal SEM baixar insumo.
     *
     * Conta os dois casos (nasce sem ficha, ja existia sem ficha) porque a
     * consequencia e a mesma para o dono: venda que nao move estoque. Separa-los
     * na tela seria pedir que ele fizesse a soma.
     */
    productsWithoutRecipe: number;
    localOnly: number;
  };
  blockers: ImportBlocker[];
};

/**
 * Normaliza nome de complemento/opcao para casar com o que ja existe aqui.
 *
 * Mesmo normalizador de categoria de proposito: "Ponto da carne" e "PONTO DA
 * CARNE" sao o mesmo grupo, e dois grupos homonimos no cardapio sao
 * indistinguiveis na tela de produto.
 */
export function modifierKey(name: string) {
  return categoryKey(name);
}

/**
 * Indice de produtos locais por nome normalizado, PRIMEIRA ocorrencia vencendo.
 *
 * O cardapio local ja recusa nome duplicado, mas uma base antiga pode te-lo, e
 * `new Map(pares)` faria o ULTIMO vencer em silencio — casando o item do
 * parceiro com o produto errado. Primeira ocorrencia e escolha arbitraria, mas
 * e a mesma arbitrariedade toda vez, e isso e o que importa numa comparacao
 * que roda de hora em hora.
 *
 * Generica sobre `{ id, name }` porque ha dois leitores com projecoes
 * diferentes do mesmo produto: o planejador de importacao (que precisa de
 * ficha tecnica, foto e grupos) e o espelho de reconciliacao (que so precisa de
 * nome e preco). Uma projecao unica obrigaria o segundo a carregar do banco o
 * que ele nao usa.
 */
export function indexLocalProductsByNameKey<T extends { name: string }>(
  products: readonly T[],
): Map<string, T> {
  const byNameKey = new Map<string, T>();
  for (const product of products) {
    const key = productNameKey(product.name);
    if (!byNameKey.has(key)) byNameKey.set(key, product);
  }
  return byNameKey;
}

/**
 * Casa um item do parceiro com um produto daqui, na ORDEM DE FORCA DA
 * EVIDENCIA.
 *
 * Esta escada e a decisao mais delicada do espelho, e por isso mora numa
 * funcao so: ate 27/08/2026 ela existia inline dentro de `planCatalogImport`, e
 * o espelho de reconciliacao que nasceu naquele dia precisaria de uma COPIA.
 * Duas copias de uma regra de identidade divergem, e quando divergirem a
 * reconciliacao vai acusar como "item so do parceiro" exatamente o item que a
 * importacao acabou de vincular.
 *
 * 1. `externalCode` que E um id nosso: prova direta de que nos publicamos o
 *    item. Nao ha evidencia mais forte.
 * 2. Vinculo gravado (`IntegrationMapping`). Vale mesmo sem `externalCode` — e
 *    o item cadastrado no portal que uma importacao anterior ja casou.
 * 3. Nome normalizado. A mais fraca, e a razao de o espelho existir: o cardapio
 *    cadastrado por fora nao tem nem carimbo nem vinculo.
 */
export function matchPartnerItemToLocalProduct<T extends { id: string }>(
  partnerItem: {
    id: string;
    externalCode?: string | null;
    /** Ja normalizado por `productNameKey` pelo chamador. */
    nameKey: string;
  },
  indexes: {
    byId: ReadonlyMap<string, T>;
    byNameKey: ReadonlyMap<string, T>;
    mappedProductByPartnerItem: ReadonlyMap<string, string>;
  },
): { local: T; matchedBy: ImportMatchSource } | null {
  if (partnerItem.externalCode) {
    const byExternalCode = indexes.byId.get(partnerItem.externalCode);
    if (byExternalCode) {
      return { local: byExternalCode, matchedBy: 'EXTERNAL_CODE' };
    }
  }
  const mappedId = indexes.mappedProductByPartnerItem.get(partnerItem.id);
  const byMapping = mappedId ? indexes.byId.get(mappedId) : undefined;
  if (byMapping) return { local: byMapping, matchedBy: 'MAPPING' };

  const byName = indexes.byNameKey.get(partnerItem.nameKey);
  if (byName) return { local: byName, matchedBy: 'NAME' };

  return null;
}

export function planCatalogImport(input: {
  partner: PartnerCatalogSnapshot;
  local: LocalImportMenu;
  /**
   * Vinculos ja gravados: id do item NO PARCEIRO -> id do produto AQUI.
   *
   * Vem do `IntegrationMapping` desta conexao. E o que impede a segunda
   * importacao de reoferecer como novidade o que a primeira ja casou.
   */
  mappedProductByPartnerItem: ReadonlyMap<string, string>;
}): CatalogImportPlan {
  const blockers: ImportBlocker[] = [];

  // ── Indices locais ───────────────────────────────────────────────────────
  const localCategoryByKey = new Map(
    input.local.categories.map((category) => [
      categoryKey(category.name),
      category,
    ]),
  );
  const localProductById = new Map(
    input.local.products.map((product) => [product.id, product]),
  );
  const localProductByNameKey = indexLocalProductsByNameKey(
    input.local.products,
  );
  // Por id ficam TODOS: o grupo que o proprio produto ja carrega vale mesmo fora
  // do recorte. Por nome, so os do recorte: grupo de outra loja que o produto nao
  // carrega nao e candidato a reuso, e o plano responde CREATE de outro com o
  // mesmo nome (nome de grupo nao e unico na filial). Sem isto, importar o iFood
  // da marca A escreveria a opcao nova dentro do grupo que so os produtos da
  // marca B carregam — e B passaria a oferecer algo que nunca cadastrou.
  const localGroupById = new Map(
    input.local.modifierGroups.map((group) => [group.id, group]),
  );
  const localGroupByKey = new Map<string, LocalImportModifierGroup>();
  for (const group of input.local.modifierGroups) {
    if (group.inScope === false) continue;
    const key = modifierKey(group.name);
    if (!localGroupByKey.has(key)) localGroupByKey.set(key, group);
  }

  // ── Categorias ───────────────────────────────────────────────────────────
  const categories: ImportCategoryPlan[] = [];
  const categoryPlanByPartnerId = new Map<string, ImportCategoryPlan>();
  // `sortOrder` nasce da POSICAO no parceiro: a ordem da vitrine de la e uma
  // decisao que alguem tomou, e descarta-la faria o cardapio importado nascer
  // em ordem alfabetica sem que ninguem tenha pedido isso.
  let nextSortOrder = input.local.categories.reduce(
    (highest, category) => Math.max(highest, category.sortOrder + 1),
    0,
  );
  for (const category of input.partner.categories) {
    if (!category.id) continue;
    const name = category.name.trim();
    if (!name) continue;
    const existing = localCategoryByKey.get(categoryKey(name));
    const plan: ImportCategoryPlan = {
      action: existing ? 'REUSE' : 'CREATE',
      partnerCategoryId: category.id,
      name,
      localCategoryId: existing?.id ?? null,
      sortOrder: existing ? existing.sortOrder : nextSortOrder++,
    };
    categories.push(plan);
    categoryPlanByPartnerId.set(category.id, plan);
  }

  // ── Itens ────────────────────────────────────────────────────────────────
  const items: ImportItemPlan[] = [];
  // Produtos locais ja reivindicados nesta rodada: dois itens do parceiro nao
  // podem casar com o MESMO produto daqui (aconteceria com nomes que so
  // diferem por acento). O segundo viraria uma segunda escrita no mesmo
  // produto, com o ultimo preco de canal vencendo em silencio.
  const claimedLocalProducts = new Set<string>();
  // Nomes que ja serao criados nesta rodada — inclui os que nascem agora, para
  // que dois itens novos homonimos nao colidam no unico indice de nome.
  const reservedNameKeys = new Set<string>();
  // Grupos que ja entraram como CREATE nesta rodada, para nao contar duas
  // vezes (o mesmo grupo aparece em varios itens do parceiro).
  const plannedNewGroupKeys = new Set<string>();
  const plannedNewOptionKeys = new Set<string>();
  const skippedSharedOptions: ImportSkippedSharedOption[] = [];

  for (const partnerItem of input.partner.items) {
    const name = partnerItem.name.trim();
    if (!partnerItem.id || !name) {
      blockers.push({
        code: 'PARTNER_ITEM_WITHOUT_NAME',
        partnerItemId: partnerItem.id || '(sem id)',
        name: name || '(sem nome)',
      });
      continue;
    }
    if (
      !Number.isSafeInteger(partnerItem.priceCents) ||
      partnerItem.priceCents < 0
    ) {
      blockers.push({
        code: 'PARTNER_ITEM_INVALID_PRICE',
        partnerItemId: partnerItem.id,
        name,
      });
      continue;
    }

    const nameKey = productNameKey(name);
    const notes: ImportItemNote[] = [];
    const isAvailable = partnerItem.status !== 'UNAVAILABLE';
    if (!isAvailable) notes.push({ code: 'PARTNER_ITEM_PAUSED' });

    // ── Casamento, na ordem de forca da evidencia ──────────────────────────
    // A escada mora em `matchPartnerItemToLocalProduct` porque o espelho de
    // reconciliacao usa exatamente a mesma — ver o cabecalho daquela funcao.
    const match = matchPartnerItemToLocalProduct<LocalImportProduct>(
      { id: partnerItem.id, externalCode: partnerItem.externalCode, nameKey },
      {
        byId: localProductById,
        byNameKey: localProductByNameKey,
        mappedProductByPartnerItem: input.mappedProductByPartnerItem,
      },
    );
    const matchedBy: ImportMatchSource | null = match?.matchedBy ?? null;
    const local: LocalImportProduct | undefined = match?.local;

    // Produto local ja reivindicado por outro item do parceiro nesta rodada.
    if (local && claimedLocalProducts.has(local.id)) {
      blockers.push({
        code: 'DUPLICATE_PARTNER_NAME',
        partnerItemId: partnerItem.id,
        name,
      });
      continue;
    }

    const categoryPlan = partnerItem.categoryId
      ? (categoryPlanByPartnerId.get(partnerItem.categoryId) ?? null)
      : null;

    const groups = planItemGroups({
      // Produto de outra loja continua como esta: complemento obrigatorio deste
      // iFood nao pode aparecer na venda da outra marca.
      partnerGroups: local?.inScope === false ? [] : partnerItem.optionGroups,
      local,
      itemName: name,
      localGroupById,
      localGroupByKey,
      plannedNewGroupKeys,
      plannedNewOptionKeys,
      skippedSharedOptions,
    });

    // ── Item que ja e nosso ────────────────────────────────────────────────
    if (local) {
      claimedLocalProducts.add(local.id);
      if (!local.isActive) notes.push({ code: 'LOCAL_PRODUCT_INACTIVE' });

      const fills: ImportFill[] = [];
      // Categoria: so preenche quando esta VAZIA aqui. Mover produto de secao
      // e decisao de cardapio, nao consequencia de um espelho.
      if (!local.categoryId && categoryPlan) fills.push('CATEGORY');
      // Descricao e foto seguem a mesma regra: preenchem o vazio, nunca
      // substituem o que alguem escreveu.
      if (
        !normalizedText(local.description) &&
        normalizedText(partnerItem.description)
      ) {
        fills.push('DESCRIPTION');
      }
      if (
        !normalizedText(local.imageUrl) &&
        normalizedText(partnerItem.imagePath)
      ) {
        fills.push('IMAGE');
      }

      let channelPriceCents: number | null = null;
      if (local.channelPriceCents === null) {
        // Sem preco de canal ainda: o preco do parceiro E o preco deste canal.
        // Gravar isto e o que impede a publicacao seguinte de empurrar o preco
        // do salao para a loja.
        channelPriceCents = partnerItem.priceCents;
        fills.push('CHANNEL_PRICE');
      } else if (local.channelPriceCents !== partnerItem.priceCents) {
        notes.push({
          code: 'CHANNEL_PRICE_DIVERGES',
          localCents: local.channelPriceCents,
          partnerCents: partnerItem.priceCents,
        });
      }
      if (local.priceCents !== partnerItem.priceCents) {
        notes.push({
          code: 'HOUSE_PRICE_DIFFERS',
          localCents: local.priceCents,
          partnerCents: partnerItem.priceCents,
        });
      }
      // Produto que ja existe e nunca teve ficha: a importacao nao piora nada,
      // mas passa a vende-lo no canal — e e ESTE o momento em que o dono ainda
      // pode decidir cadastrar a ficha antes de o primeiro pedido chegar.
      if (!local.hasRecipe) notes.push({ code: 'SELLS_WITHOUT_STOCK' });

      // Ver `linkMapping`: so o casamento por NOME produz vinculo novo. Os
      // outros dois ou ja tem vinculo, ou tem um MELHOR que este sobrescreveria.
      const linkMapping = matchedBy === 'NAME';
      const groupWork = groups.some(
        (group) => group.action === 'CREATE' || group.linkToProduct,
      );
      const action: ImportItemPlan['action'] =
        fills.length > 0 || groupWork
          ? 'COMPLETE'
          : linkMapping
            ? 'LINK'
            : 'UNCHANGED';

      items.push({
        action,
        partnerItemId: partnerItem.id,
        partnerExternalCode: partnerItem.externalCode,
        name,
        description: normalizedText(partnerItem.description),
        imageUrl: normalizedText(partnerItem.imagePath),
        matchedBy,
        localProductId: local.id,
        partnerPriceCents: partnerItem.priceCents,
        housePriceCents: null,
        channelPriceCents,
        partnerCategoryId: categoryPlan?.partnerCategoryId ?? null,
        categoryName: categoryPlan?.name ?? null,
        isAvailable,
        linkMapping,
        fills,
        groups,
        notes,
      });
      continue;
    }

    // ── Item novo ──────────────────────────────────────────────────────────
    if (reservedNameKeys.has(nameKey)) {
      // Dois itens NOVOS do parceiro com o mesmo nome normalizado. Criar os
      // dois quebraria no indice de nome com metade da importacao aplicada.
      blockers.push({
        code: 'DUPLICATE_PARTNER_NAME',
        partnerItemId: partnerItem.id,
        name,
      });
      continue;
    }
    reservedNameKeys.add(nameKey);
    notes.push({
      code: 'HOUSE_PRICE_FROM_PARTNER',
      partnerCents: partnerItem.priceCents,
    });
    // Produto NOVO nunca tem ficha: o parceiro nao sabe quais sao os seus
    // insumos, e nao existe de onde derivar. Ver `SELLS_WITHOUT_STOCK`.
    notes.push({ code: 'SELLS_WITHOUT_STOCK' });

    items.push({
      action: 'CREATE',
      partnerItemId: partnerItem.id,
      partnerExternalCode: partnerItem.externalCode,
      name,
      description: normalizedText(partnerItem.description),
      imageUrl: normalizedText(partnerItem.imagePath),
      matchedBy: null,
      localProductId: null,
      partnerPriceCents: partnerItem.priceCents,
      housePriceCents: partnerItem.priceCents,
      // Preco de canal nasce junto e IGUAL ao da casa: sem ele, baixar o preco
      // do salao amanha baixaria o preco no iFood na proxima publicacao.
      channelPriceCents: partnerItem.priceCents,
      partnerCategoryId: categoryPlan?.partnerCategoryId ?? null,
      categoryName: categoryPlan?.name ?? null,
      isAvailable,
      // Produto que nasce agora nao tem vinculo nenhum: este e o unico caminho
      // pelo qual o pedido futuro daquele item chega reconhecido.
      linkMapping: true,
      fills: [],
      groups,
      notes,
    });
  }

  const usedCategoryIds = new Set(
    items
      .map((item) => item.partnerCategoryId)
      .filter((id): id is string => id !== null),
  );
  // Secao do parceiro que ficou sem NENHUM item importavel nao precisa nascer
  // aqui: criar categoria vazia enche o cardapio de secoes que nao vendem.
  const usedCategories = categories.filter((category) =>
    usedCategoryIds.has(category.partnerCategoryId),
  );

  // ── Categorias que passam a ser compartilhadas ───────────────────────────
  // Nome de categoria e unico na filial e produto entra na marca pela categoria:
  // casar fora do recorte traz a categoria inteira para a loja desta marca. O
  // plano diz quais sao, e a assinatura cobre, para a tela avisar antes.
  const outOfScope = new Map(
    input.local.categories
      .filter((category) => category.inScope === false)
      .map((category) => [category.id, category.name]),
  );
  const sharedIds = new Set<string>();
  for (const category of usedCategories) {
    if (
      category.action === 'REUSE' &&
      category.localCategoryId &&
      outOfScope.has(category.localCategoryId)
    ) {
      sharedIds.add(category.localCategoryId);
    }
  }
  for (const item of items) {
    const product = item.localProductId
      ? localProductById.get(item.localProductId)
      : undefined;
    if (product?.categoryId && outOfScope.has(product.categoryId)) {
      sharedIds.add(product.categoryId);
    }
  }
  const sharedCategories = [...sharedIds]
    .map((localCategoryId) => ({
      localCategoryId,
      name: outOfScope.get(localCategoryId) as string,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));

  // ── Produtos so nossos ───────────────────────────────────────────────────
  const matchedLocalIds = new Set(
    items
      .map((item) => item.localProductId)
      .filter((id): id is string => id !== null),
  );
  const localOnly: LocalOnlyProduct[] = input.local.products
    .filter(
      (product) =>
        !matchedLocalIds.has(product.id) &&
        (product.inScope !== false ||
          (product.categoryId !== null && sharedIds.has(product.categoryId))),
    )
    .map((product) => ({
      localProductId: product.id,
      name: product.name,
      priceCents: product.priceCents,
      isActive: product.isActive,
    }));

  const allGroups = items.flatMap((item) => item.groups);
  return {
    categories: usedCategories,
    items,
    localOnly,
    sharedCategories,
    skippedSharedOptions: sortedUniqueSkippedOptions(skippedSharedOptions),
    preview: {
      itemsToCreate: items.filter((item) => item.action === 'CREATE').length,
      itemsToComplete: items.filter((item) => item.action === 'COMPLETE')
        .length,
      itemsToLink: items.filter((item) => item.action === 'LINK').length,
      itemsUnchanged: items.filter((item) => item.action === 'UNCHANGED')
        .length,
      categoriesToCreate: usedCategories.filter(
        (category) => category.action === 'CREATE',
      ).length,
      // Contados por CHAVE, nao por ocorrencia: o mesmo grupo "Ponto da carne"
      // aparece em cinco itens do parceiro e nasce UMA vez aqui.
      groupsToCreate: new Set(
        allGroups
          .filter((group) => group.action === 'CREATE')
          .map((group) => modifierKey(group.name)),
      ).size,
      optionsToCreate: new Set(
        allGroups.flatMap((group) =>
          group.options
            .filter((option) => option.action === 'CREATE')
            // Por grupo de DESTINO, como o servico escreve: dois homonimos sao
            // dois grupos, e cada um ganha a sua opcao.
            .map(
              (option) =>
                `${group.localGroupId ?? 'novo'}::${modifierKey(group.name)}::${modifierKey(option.name)}`,
            ),
        ),
      ).size,
      housePricesFromPartner: items.filter((item) =>
        item.notes.some((note) => note.code === 'HOUSE_PRICE_FROM_PARTNER'),
      ).length,
      channelPriceDivergences: items.filter((item) =>
        item.notes.some((note) => note.code === 'CHANNEL_PRICE_DIVERGES'),
      ).length,
      itemsPaused: items.filter(
        (item) => !item.isAvailable && item.action !== 'UNCHANGED',
      ).length,
      // `UNCHANGED` entra aqui, ao contrario dos outros contadores: o item que
      // ja esta espelhado e sem ficha vende sem baixar estoque do mesmo jeito.
      // Contar so o que muda esconderia metade do problema.
      productsWithoutRecipe: items.filter((item) =>
        item.notes.some((note) => note.code === 'SELLS_WITHOUT_STOCK'),
      ).length,
      localOnly: localOnly.length,
    },
    blockers,
  };
}

/** '' e null afirmam a mesma coisa. Espaco em branco tambem. */
function normalizedText(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed ? trimmed : null;
}

function sortedUniqueSkippedOptions(
  rows: readonly ImportSkippedSharedOption[],
): ImportSkippedSharedOption[] {
  const unique = new Map<string, ImportSkippedSharedOption>();
  for (const row of rows) {
    const key = [row.groupName, row.optionName, row.itemName]
      .map(modifierKey)
      .join('::');
    if (!unique.has(key)) unique.set(key, row);
  }
  return [...unique.values()].sort(
    (left, right) =>
      left.groupName.localeCompare(right.groupName) ||
      left.optionName.localeCompare(right.optionName) ||
      left.itemName.localeCompare(right.itemName),
  );
}

/**
 * Grupos de complementos de UM item.
 *
 * O modelo dos dois lados nao e o mesmo, e e isso que a funcao resolve: no
 * parceiro o grupo pertence ao item; aqui ele e da FILIAL e se liga ao produto
 * por `ProductModifierGroup`. Entao "Ponto da carne" que aparece em cinco itens
 * do iFood vira UM grupo local com cinco vinculos — nao cinco grupos homonimos.
 *
 * A escada, nesta ordem:
 * 1. o grupo que o produto JA carrega (por id, depois por nome), dentro ou fora
 *    do recorte: ligar um segundo "Molhos" o mostraria duas vezes ao cliente;
 * 2. por id (quando o parceiro carrega o NOSSO id, porque nos publicamos) e por
 *    nome normalizado, so entre os grupos do recorte;
 * 3. nenhum: CREATE de um grupo novo com o mesmo nome.
 *
 * Campo `optionGroups` AUSENTE significa que o adapter nao leu os grupos: devolve
 * lista vazia em vez de afirmar "item sem complementos", que criaria produto pela
 * metade.
 */
function planItemGroups(params: {
  partnerGroups: PartnerCatalogSnapshot['items'][number]['optionGroups'];
  local: LocalImportProduct | undefined;
  itemName: string;
  /** TODOS os grupos da filial, por id — inclusive os fora do recorte. */
  localGroupById: ReadonlyMap<string, LocalImportModifierGroup>;
  /** Por nome, so os grupos do recorte. */
  localGroupByKey: ReadonlyMap<string, LocalImportModifierGroup>;
  plannedNewGroupKeys: Set<string>;
  plannedNewOptionKeys: Set<string>;
  skippedSharedOptions: ImportSkippedSharedOption[];
}): ImportGroupPlan[] {
  if (!Array.isArray(params.partnerGroups)) return [];
  const linkedGroupIds = new Set(params.local?.modifierGroupIds ?? []);
  // Base antiga pode ter dois homonimos no mesmo produto. O do recorte vem antes
  // porque e o unico que pode receber a opcao nova; o resto mantem a ordem lida.
  const linkedGroups = [...linkedGroupIds]
    .map((id) => params.localGroupById.get(id))
    .filter((group): group is LocalImportModifierGroup => Boolean(group))
    .sort(
      (left, right) =>
        Number(left.inScope === false) - Number(right.inScope === false),
    );
  const plans: ImportGroupPlan[] = [];

  for (const partnerGroup of params.partnerGroups) {
    const name = partnerGroup.name.trim();
    if (!name) continue;
    // Grupo pausado no parceiro nao entra: seria importar para dentro do
    // cardapio uma escolha que o cliente nem enxerga hoje.
    if (partnerGroup.status === 'UNAVAILABLE') continue;

    const key = modifierKey(name);
    const groupWithPartnerId = params.localGroupById.get(partnerGroup.id);
    const localGroup =
      linkedGroups.find((group) => group.id === partnerGroup.id) ??
      linkedGroups.find((group) => modifierKey(group.name) === key) ??
      (groupWithPartnerId?.inScope === false
        ? undefined
        : groupWithPartnerId) ??
      params.localGroupByKey.get(key);

    // `min`/`max` chegam como `Number` cru do adapter: fora do formato viram
    // NaN, e NaN gravado viraria um grupo impossivel de completar no pedido.
    const min = Number.isFinite(partnerGroup.min)
      ? Math.max(0, Math.trunc(partnerGroup.min))
      : 0;
    const rawMax = Number.isFinite(partnerGroup.max)
      ? Math.trunc(partnerGroup.max)
      : 1;
    const max = Math.max(min, rawMax, 1);

    const options: ImportOptionPlan[] = [];
    for (const partnerOption of partnerGroup.options ?? []) {
      const optionName = partnerOption.name.trim();
      if (!optionName) continue;
      if (partnerOption.status === 'UNAVAILABLE') continue;
      const optionKey = modifierKey(optionName);
      const localOption = localGroup?.options.find(
        (candidate) =>
          candidate.id === partnerOption.id ||
          modifierKey(candidate.name) === optionKey,
      );
      // Grupo que tambem serve a outra loja nao ganha opcao: ela apareceria la.
      // Fica de fora e a previa diz. Ver `ImportSkippedSharedOption`.
      if (!localOption && localGroup?.inScope === false) {
        params.skippedSharedOptions.push({
          groupName: localGroup.name,
          optionName,
          itemName: params.itemName,
        });
        continue;
      }
      const priceCents =
        Number.isSafeInteger(partnerOption.priceCents) &&
        partnerOption.priceCents >= 0
          ? partnerOption.priceCents
          : 0;
      if (!localOption) params.plannedNewOptionKeys.add(`${key}::${optionKey}`);
      options.push({
        action: localOption ? 'REUSE' : 'CREATE',
        partnerOptionId: partnerOption.id,
        name: optionName,
        priceCents,
        localModifierId: localOption?.id ?? null,
      });
    }

    if (!localGroup) params.plannedNewGroupKeys.add(key);
    plans.push({
      action: localGroup ? 'REUSE' : 'CREATE',
      partnerGroupId: partnerGroup.id,
      name,
      min,
      max,
      // O parceiro nao tem campo de obrigatoriedade: `min >= 1` E a
      // obrigatoriedade dele. Gravar `isRequired: false` com `minSelected: 1`
      // criaria um grupo que a tela chama de opcional e o pedido exige.
      isRequired: min >= 1,
      localGroupId: localGroup?.id ?? null,
      linkToProduct: localGroup ? !linkedGroupIds.has(localGroup.id) : true,
      options,
    });
  }
  return plans;
}
