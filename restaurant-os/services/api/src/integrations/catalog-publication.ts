/**
 * Plano de publicacao do nosso cardapio num canal externo — modulo PURO.
 *
 * Publicar cardapio e a operacao de integracao com maior efeito comercial
 * direto: um preco errado publicado vende no prejuizo, e um item publicado sem
 * querer aparece para o cliente antes de qualquer revisao. Por isso a decisao
 * de O QUE publicar vive aqui, sem rede e sem banco, e o resultado e um plano
 * que alguem confirma — nao uma chamada que acontece.
 *
 * A regra que organiza o modulo: `externalCode` recebe o NOSSO id de produto.
 * E isso que faz o pedido voltar ja mapeado e encerra de vez o problema de
 * codigo instavel do parceiro (ver `productNameKey` no materializador, que e a
 * rede de seguranca para quem NAO publicou por aqui).
 */

/** Opcao de um grupo de complementos, como vive no nosso banco. */
export type LocalModifierOption = {
  imageUrl?: string | null;
  imageCache?: LocalImageCache | null;
  id: string;
  name: string;
  /** Em centavos, como todo dinheiro interno. */
  priceCents: number;
  isActive: boolean;
  sortOrder: number;
};

/**
 * Grupo de complementos vinculado a um produto.
 *
 * `sortOrder` e o do VINCULO (`ProductModifierGroup`), nao o do grupo: o mesmo
 * grupo pode aparecer em posicoes diferentes em produtos diferentes, e e a
 * posicao no produto que o cliente ve no app.
 */
export type LocalModifierGroup = {
  id: string;
  name: string;
  isRequired: boolean;
  minSelected: number;
  maxSelected: number;
  isActive: boolean;
  sortOrder: number;
  options: LocalModifierOption[];
};

/**
 * O que ja sabemos sobre a foto publicada deste produto neste canal.
 *
 * E o cache gravado no metadata do vinculo apos um upload bem-sucedido. Sem
 * ele, o plano nao teria como afirmar que a foto do parceiro e a nossa — URL
 * de CDN nao carrega o hash — e todo produto com foto viraria UPDATE eterno.
 */
export type LocalImageCache = {
  /** URL local que originou o upload. */
  sourceUrl: string;
  /** sha256 dos bytes enviados. */
  sha256: string;
  /** Caminho relativo devolvido pelo upload (`<merchant>/<arquivo>`). */
  partnerPath: string;
};

/** Produto do nosso cardapio, como o planejador precisa ver. */
export type LocalMenuProduct = {
  id: string;
  name: string;
  description: string | null;
  /** Preco da casa, em centavos. Nunca e sobrescrito por preco de canal. */
  priceCents: number;
  isActive: boolean;
  isAvailable: boolean;
  categoryId: string;
  categoryName: string;
  /**
   * Preco especifico deste canal, em centavos. Ausente = usa o preco da casa.
   *
   * Existe porque marketplace cobra comissao: publicar o preco do salao
   * significa vender no canal com a margem reduzida pela taxa, e o restaurante
   * costuma querer compensar isso no preco de la.
   */
  channelPriceCents?: number | null;
  /** Grupos de complementos do produto. Ausente = produto sem complementos. */
  modifierGroups?: LocalModifierGroup[];
  /** Foto local do produto. Ausente/null = produto sem foto aqui. */
  imageUrl?: string | null;
  /** Cache da ultima foto enviada a este canal (ver `LocalImageCache`). */
  imageCache?: LocalImageCache | null;
};

/** Grupo de complementos como o parceiro o expoe na leitura do catalogo. */
export type PartnerOptionGroup = {
  id: string;
  name: string;
  min: number;
  max: number;
  sequence?: number;
  status?: 'AVAILABLE' | 'UNAVAILABLE';
  /**
   * Ausente = o adapter nao leu as opcoes. Sem elas nao ha como afirmar que o
   * grupo esta igual, e o item vira UPDATE conservador.
   */
  options?: Array<{
    imagePath?: string | null;
    id: string;
    productId?: string | null;
    sequence?: number;
    name: string;
    priceCents: number;
    status?: 'AVAILABLE' | 'UNAVAILABLE';
  }>;
};

/** O que ja existe no catalogo do parceiro, lido antes de planejar. */
export type PartnerCatalogSnapshot = {
  categories: Array<{
    id: string;
    name: string;
    externalCode?: string | null;
    /**
     * Secao pausada no portal engole os itens publicados nela: eles sobem,
     * o relatorio diz PUBLISHED, e o cliente nao ve nada. Opcional porque nem
     * todo adapter sabe informar — ausencia significa "nao sei", nunca "ativa".
     */
    status?: 'AVAILABLE' | 'UNAVAILABLE';
  }>;
  items: Array<{
    id: string;
    /** Raw response evidence; display normalization must never prove a write. */
    publicationStateVerified?: boolean;
    publicationEvidenceComplete?: boolean;
    /** Partner product identity used by the bulk price contract. */
    productId?: string | null;
    externalCode: string | null;
    name: string;
    priceCents: number;
    status: 'AVAILABLE' | 'UNAVAILABLE';
    categoryId: string | null;
    /**
     * Opcional de proposito: `null` afirma "sem descricao la"; campo AUSENTE
     * afirma "o parceiro nao contou". Um adapter que nao le descricao nao pode
     * fazer todo item com descricao local virar UPDATE eterno.
     */
    description?: string | null;
    /**
     * Mesma convencao da descricao: `null` afirma "sem foto la"; AUSENTE
     * afirma "o adapter nao le foto". Quando presente, e a URL de CDN que o
     * parceiro devolve — que TERMINA com o caminho relativo devolvido pelo
     * upload, e e por esse sufixo que o cache local reconhece a propria foto.
     */
    imagePath?: string | null;
    /**
     * AUSENTE = o adapter nao le grupos. Lista (mesmo vazia) = leitura real.
     * A distincao importa porque grupo e parte do payload publicado: sem saber
     * o que esta la, "igual" seria chute.
     */
    optionGroups?: PartnerOptionGroup[];
  }>;
};

/**
 * Limites do catalogo do parceiro, conferidos AQUI e nao so la.
 *
 * O iFood recusa nome acima de 100 caracteres e descricao acima de 500 com um
 * 400 por item — depois do clique, no relatorio, um item por vez. Conferir no
 * plano transforma a recusa num impedimento que o operador ve ANTES de
 * publicar, com o tamanho atual e o teto na mesma linha. Exportados porque o
 * blocker carrega o teto (`limit`): um numero escrito a mao na prosa da tela
 * mentiria nos dois idiomas no dia em que o parceiro mudasse a regra.
 */
export const PARTNER_NAME_MAX_CHARS = 100;
export const PARTNER_DESCRIPTION_MAX_CHARS = 500;

/**
 * Motivo estruturado que impede publicar.
 *
 * Codigo de maquina, nunca frase pronta: o texto que o operador le nasce no
 * catalogo de traducao da tela. Uma frase montada aqui chegaria crua (e num
 * idioma so) na unica faixa que explica como destravar a publicacao.
 */
export type PublicationBlocker = {
  /**
   * `REQUIRED_GROUP_WITHOUT_OPTIONS` substituiu `REQUIRED_MODIFIER_GROUPS`:
   * grupo obrigatorio agora SOBE junto com o item, entao ter grupo deixou de
   * ser impedimento. O que continua travando e grupo obrigatorio sem NENHUMA
   * opcao ativa — publicado assim, o cliente nao consegue completar o pedido
   * (o app exige a escolha e nao ha o que escolher).
   *
   * `ZERO_PRICE` e separado de `INVALID_PRICE` de proposito: zero e um preco
   * que alguem DECIDIU (brinde, item de campanha) e continua sendo lido como
   * zero — nunca cai para o preco da casa. So que o parceiro exige preco
   * positivo no item, entao a decisao nao tem como subir: o blocker diz isso
   * com o nome do produto, em vez de deixar o 400 do parceiro explicar.
   *
   * `NAME_TOO_LONG` / `DESCRIPTION_TOO_LONG` carregam `length` (tamanho atual)
   * e `limit` (teto do parceiro) para a tela dizer quanto cortar.
   */
  code:
    | 'INVALID_PRICE'
    | 'ZERO_PRICE'
    | 'NAME_TOO_LONG'
    | 'DESCRIPTION_TOO_LONG'
    | 'MISSING_CATEGORY'
    | 'REQUIRED_GROUP_WITHOUT_OPTIONS';
  /** Nome do produto ou da secao, para o operador achar o alvo no cardapio. */
  name: string;
  priceCents?: number;
  /** Grupo que causou o impedimento, quando o alvo e um grupo. */
  groupName?: string;
  /** Tamanho atual do campo que estourou, em caracteres. */
  length?: number;
  /** Teto do parceiro para esse campo, em caracteres. */
  limit?: number;
};

/** Aviso que nao trava a publicacao, mas muda a decisao de quem revisa. */
export type PublicationWarning = {
  code: 'PARTNER_CATEGORY_PAUSED';
  name: string;
};

export type CategoryPlan = {
  action: 'CREATE' | 'REUSE';
  name: string;
  /** Preenchido quando a categoria ja existe no parceiro. */
  partnerCategoryId: string | null;
  localCategoryId: string;
};

/** Opcao de complemento como ela SERA publicada. */
export type ItemOptionPlan = {
  imageUrl?: string | null;
  imageCache?: LocalImageCache | null;
  localModifierId: string;
  name: string;
  priceCents: number;
  sequence: number;
};

/** Grupo de complementos como ele SERA publicado (so opcoes ativas). */
export type ItemOptionGroupPlan = {
  localGroupId: string;
  name: string;
  min: number;
  max: number;
  sequence: number;
  options: ItemOptionPlan[];
};

export type ItemPlan = {
  action: 'CREATE' | 'UPDATE' | 'UNCHANGED';
  localProductId: string;
  /** `externalCode` que sera gravado: o nosso id. */
  externalCode: string;
  partnerItemId: string | null;
  name: string;
  description: string | null;
  priceCents: number;
  /** De onde o preco veio — vai para a pre-visualizacao. */
  priceSource: 'CHANNEL' | 'HOUSE';
  status: 'AVAILABLE' | 'UNAVAILABLE';
  localCategoryId: string;
  categoryName: string;
  /** Diferenca de preco em relacao ao que esta publicado hoje. */
  priceDeltaCents: number | null;
  /** Grupos que sobem com o item. Vazio = item simples. */
  optionGroups: ItemOptionGroupPlan[];
  /** Foto local que o pipeline de imagem vai subir. null = sem foto aqui. */
  imageUrl: string | null;
};

/** Item que existe no parceiro e nao corresponde a nada nosso. */
export type OrphanItem = {
  partnerItemId: string;
  name: string;
  externalCode: string | null;
  priceCents: number;
};

export type PublicationPlan = {
  categories: CategoryPlan[];
  items: ItemPlan[];
  /**
   * NAO sao removidos automaticamente.
   *
   * Apagar item do catalogo do parceiro por ausencia no nosso cardapio faria um
   * produto legitimo desaparecer da loja no primeiro erro de mapeamento. O
   * plano aponta; a remocao e decisao humana e separada.
   */
  orphans: OrphanItem[];
  preview: {
    categoriesToCreate: number;
    itemsToCreate: number;
    itemsToUpdate: number;
    itemsUnchanged: number;
    /** Itens que subiriam pausados por estarem indisponiveis aqui. */
    itemsPublishedPaused: number;
    priceIncreases: number;
    priceDecreases: number;
    /** Maior variacao de preco, em centavos. Ancora a revisao humana. */
    largestPriceSwingCents: number;
    orphans: number;
  };
  /** Motivos que impedem publicar. Vazio = plano executavel. */
  blockers: PublicationBlocker[];
  /** Avisos que nao travam, mas precisam aparecer na revisao. */
  warnings: PublicationWarning[];
};

/**
 * Normaliza nome de categoria para casar com o que ja existe no parceiro.
 *
 * Exportado porque quem EXECUTA o plano precisa deduplicar as criacoes com
 * exatamente este normalizador: `plan.categories` tem uma entrada por categoria
 * LOCAL, entao duas categorias locais chamadas "Bebidas" e "BEBIDAS" viram duas
 * entradas CREATE com o mesmo nome. Um segundo normalizador que divergisse deste
 * criaria duas secoes identicas na loja do cliente — o iFood nao deduplica por
 * nome.
 */
export function categoryKey(name: string) {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function planCatalogPublication(input: {
  products: LocalMenuProduct[];
  partner: PartnerCatalogSnapshot;
  /**
   * Vinculo ja gravado: id do produto AQUI -> id do item NO PARCEIRO.
   *
   * Existe por causa do espelho inverso (`catalog-import`). Item cadastrado no
   * portal do parceiro nao carrega o nosso `externalCode`, entao casar SO por
   * `externalCode` classificaria como CREATE um item que ja esta la — e a
   * publicacao criaria a segunda copia dele na loja do cliente.
   *
   * Com o vinculo, o mesmo item vira UPDATE com `partnerItemId`, e o PUT
   * carimba o nosso `externalCode` no item existente. E esse carimbo que
   * ENCERRA a dependencia do vinculo: da proxima vez o `externalCode` sozinho
   * ja casa.
   *
   * Opcional de proposito — quem nao importou nada nao muda de comportamento.
   */
  mappedPartnerItemByLocalProduct?: ReadonlyMap<string, string>;
}): PublicationPlan {
  const blockers: PublicationBlocker[] = [];
  const warnings: PublicationWarning[] = [];

  // Produto inativo nao vai para o canal de jeito nenhum: e cardapio
  // arquivado, e publicar ressuscitaria item que o restaurante tirou.
  const publishable = input.products.filter((product) => product.isActive);

  // Primeira ocorrencia vence, e as demais viram SOMBRA apontada como orfa.
  // `new Map(pares)` colapsaria duplicata em silencio (o ultimo vence): a copia
  // engolida continuaria vendendo na loja com o preco antigo sem aparecer em
  // NENHUMA lista da revisao — nem no plano, nem nos orfaos.
  const partnerByExternalCode = new Map<
    string,
    PartnerCatalogSnapshot['items'][number]
  >();
  const shadowedPartnerItemIds = new Set<string>();
  for (const item of input.partner.items) {
    if (!item.externalCode) continue;
    if (partnerByExternalCode.has(item.externalCode)) {
      shadowedPartnerItemIds.add(item.id);
      continue;
    }
    partnerByExternalCode.set(item.externalCode, item);
  }
  // Indice por id DO PARCEIRO: e por ele que o vinculo alcanca o item, porque
  // o vinculo guarda o id de la, nao o `externalCode` (que e justamente o que
  // ainda nao existe no item cadastrado por fora).
  const partnerById = new Map(
    input.partner.items.map((item) => [item.id, item]),
  );
  const partnerCategoryByKey = new Map(
    input.partner.categories.map((category) => [
      categoryKey(category.name),
      category,
    ]),
  );

  // ── Categorias ───────────────────────────────────────────────────────────
  const categories: CategoryPlan[] = [];
  const categoryPlanByLocalId = new Map<string, CategoryPlan>();
  for (const product of publishable) {
    if (categoryPlanByLocalId.has(product.categoryId)) continue;
    const existing = partnerCategoryByKey.get(
      categoryKey(product.categoryName),
    );
    const plan: CategoryPlan = {
      action: existing ? 'REUSE' : 'CREATE',
      name: product.categoryName,
      partnerCategoryId: existing?.id ?? null,
      localCategoryId: product.categoryId,
    };
    categories.push(plan);
    categoryPlanByLocalId.set(product.categoryId, plan);
    if (existing?.status === 'UNAVAILABLE') {
      // Publicar dentro de secao pausada "da certo" (o PUT responde 2xx) e o
      // item fica invisivel para o cliente. Sem este aviso o relatorio diria
      // sucesso sobre um cardapio que ninguem consegue ver.
      warnings.push({ code: 'PARTNER_CATEGORY_PAUSED', name: existing.name });
    }
  }

  // ── Itens ────────────────────────────────────────────────────────────────
  const items: ItemPlan[] = [];
  for (const product of publishable) {
    // `channelPriceCents` de 0 e um preco VALIDO de LER (brinde, item de
    // campanha). Testar por veracidade transformaria zero em "sem preco de
    // canal" e publicaria o preco do salao no lugar — sobre uma decisao de
    // alguem. O que o zero VIRA (impedimento `ZERO_PRICE`, porque o parceiro
    // nao aceita item sem preco) e decidido logo abaixo, ja com o zero lido.
    const hasChannelPrice =
      product.channelPriceCents !== null &&
      product.channelPriceCents !== undefined;
    const priceCents = hasChannelPrice
      ? (product.channelPriceCents as number)
      : product.priceCents;
    const priceSource: ItemPlan['priceSource'] = hasChannelPrice
      ? 'CHANNEL'
      : 'HOUSE';

    if (!Number.isSafeInteger(priceCents) || priceCents < 0) {
      blockers.push({
        code: 'INVALID_PRICE',
        name: product.name,
        priceCents,
      });
      continue;
    }
    if (priceCents === 0) {
      // Zero continua sendo zero (ver o comentario acima: nunca vira preco da
      // casa), mas nao publica — o parceiro recusa item com preco zero. O
      // brinde se monta como promocao no portal de la; aqui ele e impedimento
      // nomeado, nao um 400 generico depois do clique.
      blockers.push({
        code: 'ZERO_PRICE',
        name: product.name,
        priceCents,
      });
      continue;
    }

    // Tamanho ANTES do PUT: o parceiro recusa nome > 100 e descricao > 500
    // com um 400 por item. Os dois sao conferidos juntos para o operador ver
    // tudo que precisa cortar naquele produto numa leitura so.
    const tooLong: PublicationBlocker[] = [];
    if (product.name.length > PARTNER_NAME_MAX_CHARS) {
      tooLong.push({
        code: 'NAME_TOO_LONG',
        name: product.name,
        length: product.name.length,
        limit: PARTNER_NAME_MAX_CHARS,
      });
    }
    const descriptionLength = product.description?.length ?? 0;
    if (descriptionLength > PARTNER_DESCRIPTION_MAX_CHARS) {
      tooLong.push({
        code: 'DESCRIPTION_TOO_LONG',
        name: product.name,
        length: descriptionLength,
        limit: PARTNER_DESCRIPTION_MAX_CHARS,
      });
    }
    if (tooLong.length > 0) {
      blockers.push(...tooLong);
      continue;
    }

    const grouped = planItemOptionGroups(product.modifierGroups ?? []);
    if (grouped.requiredWithoutOptions.length > 0) {
      // Grupo obrigatorio sem opcao ativa: o item subiria exigindo uma escolha
      // que nao existe, e o cliente nao conseguiria fechar o pedido. E o unico
      // caso de complemento que ainda trava — grupo com opcoes agora PUBLICA.
      for (const groupName of grouped.requiredWithoutOptions) {
        blockers.push({
          code: 'REQUIRED_GROUP_WITHOUT_OPTIONS',
          name: product.name,
          groupName,
        });
      }
      continue;
    }

    // Indisponivel aqui sobe PAUSADO, nao e omitido. Omitir deixaria o item
    // visivel no parceiro com o estado antigo — e o cliente pediria algo que
    // acabou.
    const status: ItemPlan['status'] = product.isAvailable
      ? 'AVAILABLE'
      : 'UNAVAILABLE';

    const imageUrl = product.imageUrl ?? null;
    // `externalCode` primeiro (prova direta de que o item e nosso), vinculo
    // depois (item que a importacao casou e que ainda nao foi carimbado).
    const mappedPartnerItemId =
      input.mappedPartnerItemByLocalProduct?.get(product.id) ?? null;
    const partnerItem =
      partnerByExternalCode.get(product.id) ??
      (mappedPartnerItemId
        ? (partnerById.get(mappedPartnerItemId) ??
          // Copia de marca separada herdou o vinculo CARIMBADO pela
          // publicacao: o `externalId` guardado e o id do produto antigo, que
          // e exatamente o `externalCode` que esta la. Sem esta busca a copia
          // viraria CREATE e o item antigo ficaria orfao, vendendo ao preco
          // de antes.
          partnerByExternalCode.get(mappedPartnerItemId))
        : undefined);
    if (!partnerItem) {
      items.push({
        action: 'CREATE',
        localProductId: product.id,
        externalCode: product.id,
        partnerItemId: null,
        name: product.name,
        description: product.description,
        priceCents,
        priceSource,
        status,
        localCategoryId: product.categoryId,
        categoryName: product.categoryName,
        priceDeltaCents: null,
        optionGroups: grouped.groups,
        imageUrl,
      });
      continue;
    }

    const delta = priceCents - partnerItem.priceCents;
    const sameName = partnerItem.name === product.name;
    // Categoria e descricao ENTRAM na comparacao: as duas fazem parte do
    // payload publicado. Compara-las fora deixaria o plano dizer "ja esta
    // igual ao seu" sobre um item comprovadamente diferente — a descricao
    // velha ficaria na loja para sempre, e um produto movido de secao criaria
    // a secao nova VAZIA no parceiro com o item preso na antiga.
    const categoryPlan = categoryPlanByLocalId.get(product.categoryId);
    const sameCategory =
      categoryPlan?.action === 'REUSE' &&
      categoryPlan.partnerCategoryId !== null &&
      partnerItem.categoryId === categoryPlan.partnerCategoryId;
    // Campo AUSENTE no snapshot significa "o parceiro nao contou": comparar
    // contra um null inventado condenaria todo item com descricao local a
    // UPDATE eterno.
    const sameDescription =
      partnerItem.description === undefined ||
      normalizedDescription(partnerItem.description) ===
        normalizedDescription(product.description);
    // O item so esta "igual ao nosso" se ele CARREGA o nosso codigo. Um item
    // casado por vinculo tem o preco e o nome certos e mesmo assim precisa de
    // UPDATE: e o PUT que grava `externalCode` nele. Sem esta condicao o plano
    // diria UNCHANGED para sempre, o carimbo nunca aconteceria, e o pedido
    // continuaria voltando do parceiro sem codigo que este sistema reconheca.
    const sameExternalCode = partnerItem.externalCode === product.id;
    const unchanged =
      sameExternalCode &&
      delta === 0 &&
      sameName &&
      partnerItem.status === status &&
      sameCategory &&
      sameDescription &&
      sameOptionGroups(partnerItem.optionGroups, grouped.groups) &&
      samePublishedPhoto(imageUrl, product.imageCache ?? null, partnerItem);
    items.push({
      action: unchanged ? 'UNCHANGED' : 'UPDATE',
      localProductId: product.id,
      externalCode: product.id,
      partnerItemId: partnerItem.id,
      name: product.name,
      description: product.description,
      priceCents,
      priceSource,
      status,
      localCategoryId: product.categoryId,
      categoryName: product.categoryName,
      priceDeltaCents: delta,
      optionGroups: grouped.groups,
      imageUrl,
    });
  }

  // ── Orfaos ───────────────────────────────────────────────────────────────
  const ourIds = new Set(publishable.map((product) => product.id));
  // Itens que o VINCULO ja reivindicou. Sem esta lista, todo item importado
  // apareceria como "existe so no parceiro" na revisao seguinte — a
  // importacao acabaria de casa-lo e a publicacao o chamaria de estranho.
  const mappedPartnerItemIds = new Set(
    publishable
      .map((product) => input.mappedPartnerItemByLocalProduct?.get(product.id))
      .filter((id): id is string => Boolean(id)),
  );
  const orphans: OrphanItem[] = input.partner.items
    .filter((item) => {
      // Copia SOMBRA de externalCode duplicado: o plano so atualiza a copia
      // escolhida, entao esta continuaria vendendo com o preco antigo. Vai
      // para os orfaos porque e ali que a revisao humana olha o que o plano
      // nao toca.
      if (shadowedPartnerItemIds.has(item.id)) return true;
      if (item.externalCode && ourIds.has(item.externalCode)) return false;
      // Vinculo da publicacao herdado por uma copia: o codigo antigo e o
      // id mapeado, e o item e nosso.
      if (item.externalCode && mappedPartnerItemIds.has(item.externalCode))
        return false;
      return !mappedPartnerItemIds.has(item.id);
    })
    .map((item) => ({
      partnerItemId: item.id,
      name: item.name,
      externalCode: item.externalCode,
      priceCents: item.priceCents,
    }));

  const changed = items.filter((item) => item.action !== 'UNCHANGED');
  const deltas = changed
    .map((item) => item.priceDeltaCents)
    .filter((delta): delta is number => delta !== null && delta !== 0);

  return {
    categories,
    items,
    orphans,
    preview: {
      categoriesToCreate: categories.filter((c) => c.action === 'CREATE')
        .length,
      itemsToCreate: items.filter((i) => i.action === 'CREATE').length,
      itemsToUpdate: items.filter((i) => i.action === 'UPDATE').length,
      itemsUnchanged: items.filter((i) => i.action === 'UNCHANGED').length,
      itemsPublishedPaused: changed.filter((i) => i.status === 'UNAVAILABLE')
        .length,
      priceIncreases: deltas.filter((delta) => delta > 0).length,
      priceDecreases: deltas.filter((delta) => delta < 0).length,
      largestPriceSwingCents: deltas.reduce(
        (largest, delta) => Math.max(largest, Math.abs(delta)),
        0,
      ),
      orphans: orphans.length,
    },
    blockers,
    warnings,
  };
}

/** '' e null afirmam a mesma coisa — item sem descricao. */
function normalizedDescription(value: string | null | undefined) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed ? trimmed : null;
}

/**
 * Decide quais grupos de complementos sobem com o produto.
 *
 * Tres regras, todas com consequencia direta na loja:
 * - Opcao INATIVA fica de fora: ela foi tirada do cardapio aqui, e publica-la
 *   deixaria o cliente pagar por um adicional que a cozinha nao faz mais.
 * - Grupo inativo, ou sem NENHUMA opcao ativa, nao sobe. Se era obrigatorio,
 *   vira impedimento (`requiredWithoutOptions`): publicado, o app exigiria uma
 *   escolha impossivel e o pedido nunca fecharia.
 * - `min` de grupo obrigatorio e `max(1, minSelected)`: `isRequired` com
 *   `minSelected: 0` existe no nosso modelo, mas no parceiro `min: 0` significa
 *   opcional — publicar assim silenciaria a obrigatoriedade.
 *
 * Ordenacao SEMPRE por (sortOrder, name, id): `sequence` entra no payload e no
 * fingerprint, e uma ordem dependente do banco faria preview e publish
 * assinarem planos diferentes para o mesmo cardapio.
 */
export function planItemOptionGroups(groups: LocalModifierGroup[]): {
  groups: ItemOptionGroupPlan[];
  /** Nomes dos grupos obrigatorios que ficaram sem opcao ativa. */
  requiredWithoutOptions: string[];
} {
  const planned: ItemOptionGroupPlan[] = [];
  const requiredWithoutOptions: string[] = [];

  const ordered = sortedBySortOrder(groups);
  for (const group of ordered) {
    // Grupo desativado e cardapio arquivado, igual a produto inativo: nao
    // sobe e nao trava — travar por um grupo que o restaurante REMOVEU
    // congelaria a publicacao por uma decisao ja tomada.
    if (!group.isActive) continue;
    const required = group.isRequired || group.minSelected > 0;
    const activeOptions = sortedBySortOrder(
      group.options.filter((option) => option.isActive),
    );
    if (activeOptions.length === 0) {
      if (required) requiredWithoutOptions.push(group.name);
      continue;
    }
    const min = required ? Math.max(1, group.minSelected) : group.minSelected;
    planned.push({
      localGroupId: group.id,
      name: group.name,
      min,
      // `max` nunca abaixo do `min`: um grupo "escolha no minimo 1, no maximo
      // 0" e impossivel de completar e o parceiro recusaria ou, pior,
      // aceitaria e travaria o pedido do cliente.
      max: Math.max(group.maxSelected, min),
      sequence: planned.length,
      options: activeOptions.map((option, index) => ({
        localModifierId: option.id,
        ...(option.imageUrl
          ? { imageUrl: option.imageUrl, imageCache: option.imageCache ?? null }
          : {}),
        name: option.name,
        priceCents: option.priceCents,
        sequence: index,
      })),
    });
  }
  return { groups: planned, requiredWithoutOptions };
}

function sortedBySortOrder<
  T extends { sortOrder: number; name: string; id: string },
>(values: readonly T[]): T[] {
  return [...values].sort(
    (left, right) =>
      left.sortOrder - right.sortOrder ||
      left.name.localeCompare(right.name) ||
      left.id.localeCompare(right.id),
  );
}

/**
 * Os grupos do parceiro ja sao exatamente o que vamos publicar?
 *
 * Compara nome, min, max e o CONJUNTO de opcoes (nome + preco), casando por
 * id — os ids la sao os nossos, entao id igual e a ancora certa. `sequence`
 * fica DE FORA de proposito: provado contra a API real que a listagem
 * (`categories?includeItems=true`) reindexa `sequence`/`index` numa ordem
 * propria, diferente da que o `GET items/{id}` devolve para o MESMO item.
 * Compara-la condenaria itens intactos a UPDATE eterno.
 *
 * Parceiro que NAO informou grupos (campo ausente): sem grupos locais, nada a
 * publicar e nada a comparar — passa, no mesmo espirito da descricao ausente.
 * COM grupos locais, "igual" seria chute: vira UPDATE conservador, que e
 * idempotente porque os ids publicados sao os nossos.
 */
export function sameOptionGroups(
  partnerGroups: PartnerOptionGroup[] | undefined,
  planned: ItemOptionGroupPlan[],
): boolean {
  if (partnerGroups === undefined) return planned.length === 0;
  if (partnerGroups.length !== planned.length) return false;
  const partnerById = new Map(partnerGroups.map((group) => [group.id, group]));
  for (const group of planned) {
    const partner = partnerById.get(group.localGroupId);
    if (!partner) return false;
    if (partner.name !== group.name) return false;
    if (partner.min !== group.min || partner.max !== group.max) return false;
    // Publication preserves existing group/option pauses. Only explicit
    // availability commands may resume a shared resource.
    if (partner.options === undefined) return false;
    if (partner.options.length !== group.options.length) return false;
    const optionById = new Map(
      partner.options.map((option) => [option.id, option]),
    );
    for (const option of group.options) {
      const partnerOption = optionById.get(option.localModifierId);
      if (!partnerOption) return false;
      if (partnerOption.name !== option.name) return false;
      if (partnerOption.priceCents !== option.priceCents) return false;
      if (
        !samePublishedPhoto(
          option.imageUrl ?? null,
          option.imageCache ?? null,
          partnerOption,
        )
      )
        return false;
    }
  }
  return true;
}

/**
 * A foto do parceiro ja e a nossa?
 *
 * So afirma "sim" quando consegue PROVAR: o cache do ultimo upload guarda a
 * URL de origem e o caminho que o parceiro devolveu, e a URL de CDN da leitura
 * termina com esse caminho. Qualquer elo faltando vira UPDATE conservador — o
 * pipeline de foto do publish decide por hash se o upload e mesmo necessario,
 * entao o custo do conservadorismo e um PUT idempotente, nunca um upload
 * repetido.
 *
 * Sem foto local, a foto NUNCA pesa na comparacao: nao removemos do parceiro
 * uma foto que alguem subiu pelo portal, pelo mesmo motivo que orfaos nao sao
 * apagados — ausencia aqui nao prova erro la.
 */
export function samePublishedPhoto(
  imageUrl: string | null,
  cache: LocalImageCache | null,
  partnerItem: { imagePath?: string | null },
): boolean {
  if (!imageUrl) return true;
  const partnerPath = partnerItem.imagePath;
  // Campo ausente = adapter nao le foto. Diferente da descricao, aqui o
  // conservadorismo e barato (o pipeline de hash evita upload repetido) e o
  // risco do "passa" e real: um produto com foto local ficaria sem foto na
  // loja para sempre, com o preview dizendo "nada a publicar".
  if (partnerPath === undefined || partnerPath === null) return false;
  if (!cache) return false;
  if (cache.sourceUrl !== imageUrl) return false;
  return (
    partnerPath === cache.partnerPath ||
    partnerPath.endsWith(`/${cache.partnerPath}`)
  );
}

/**
 * Grupos de complementos e opcoes que JA existem no parceiro, pelos NOSSOS ids
 * (o PUT publica `ModifierGroup.id` e `Modifier.id` como ids de la).
 *
 * Existe porque o `PUT /items` de item NOVO e uma criacao em lote: tudo que
 * vem em `products[]` / `optionGroups[]` / `options[]` e INSERIDO, e o
 * parceiro recusa o lote inteiro quando um desses ids ja existe ("A constraint
 * failed for the requested payload, a product with the id '...' already
 * exists"). Grupo compartilhado ("Ponto da carne" em todo lanche, "Gelo e
 * limao" em toda bebida) e o caso NORMAL de cardapio — e sem esta lista o
 * segundo lanche nunca sobe, porque a opcao dele ja foi criada pelo primeiro.
 * Provado na loja de teste em 11/09/2026: 6 itens publicados e 2 recusados
 * exatamente pelos ids das opcoes "Com gelo" (3 produtos) e "Mal passada"
 * (2 produtos).
 */
export type PartnerSharedIds = {
  groupIds: ReadonlySet<string>;
  optionIds: ReadonlySet<string>;
};

const EMPTY_SHARED_IDS: PartnerSharedIds = {
  groupIds: new Set<string>(),
  optionIds: new Set<string>(),
};

/**
 * Junta os grupos e as opcoes de TODOS os itens do instantaneo do parceiro.
 *
 * Devolve `Set` mutavel de proposito: quem executa a publicacao acrescenta o
 * que cada PUT aceito criou, para o item seguinte da mesma cadeia ja
 * encontrar o grupo como existente. Grupo sem `options` (adapter que nao leu)
 * conta como existente mesmo assim — o id do grupo e o que o lote recusaria.
 */
export function collectPartnerSharedIds(
  partner: Pick<PartnerCatalogSnapshot, 'items'>,
): { groupIds: Set<string>; optionIds: Set<string> } {
  const groupIds = new Set<string>();
  const optionIds = new Set<string>();
  for (const item of partner.items) {
    for (const group of item.optionGroups ?? []) {
      if (group.id) groupIds.add(group.id);
      for (const option of group.options ?? []) {
        if (option.id) optionIds.add(option.id);
      }
    }
  }
  return { groupIds, optionIds };
}

/**
 * Corpo do `PUT /catalog/v2.0/merchants/{merchantId}/items`.
 *
 * O iFood separa OFERTA de COISA: `item` e a oferta (preco, categoria, status)
 * e `product` e a coisa (nome, descricao). Os dois sao obrigatorios na mesma
 * chamada, e o item aponta para o produto por `productId`.
 *
 * O NOSSO id de produto vira o `id` do produto no iFood, e nao apenas o
 * `externalCode`. Isso e possivel porque nossos ids ja sao UUID — que e o que a
 * API exige — e torna a publicacao IDEMPOTENTE: republicar atualiza o mesmo
 * produto em vez de criar um duplicado, sem precisar guardar um segundo
 * identificador que muda quando o item e recriado.
 *
 * `externalCode` segue nos dois porque e o campo que volta no pedido, e e por
 * ele que o materializador casa o item com o produto local.
 *
 * Complementos seguem a MESMA estrategia de identidade: `ModifierGroup.id` e
 * `Modifier.id` (UUIDs nossos) viram `id` E `externalCode` do grupo e da
 * opcao. Republicar atualiza o mesmo grupo em vez de duplicar, e a opcao volta
 * no pedido ja reconhecivel. O formato e o provado contra a API real:
 * - cada OPCAO exige uma entrada propria em `products` (`{ id, externalCode,
 *   name }`) — a opcao e um produto no modelo do iFood;
 * - o grupo precisa de `optionIds`; sem eles a API recusa com "Options
 *   provided in payload but no optionGroups have optionIds";
 * - o produto PRINCIPAL referencia os grupos por `{ id, min, max, sequence }`.
 *
 * `imagePath` e o caminho relativo devolvido pelo endpoint de upload; quem o
 * resolve e o pipeline de foto do servico (download, hash, cache) — este
 * modulo so o coloca no lugar certo do payload.
 */
/** Entrada de `products` no PUT: o produto principal ou uma opcao. */
type UpsertProductEntry = {
  id: string;
  externalCode: string;
  name: string;
  description?: string;
  imagePath?: string;
  optionGroups?: Array<{
    id: string;
    min: number;
    max: number;
    sequence: number;
  }>;
};

export function buildItemUpsertPayload(
  item: ItemPlan,
  partnerCategoryId: string,
  imagePath: string | null = null,
  existing: PartnerSharedIds = EMPTY_SHARED_IDS,
  optionImagePaths: ReadonlyMap<string, string> = new Map(),
  freshPartner?: PartnerCatalogSnapshot,
) {
  const groups = item.optionGroups;
  // Item NOVO (sem `partnerItemId`): o lote INSERE tudo que vier, e insercao
  // de id existente derruba o lote inteiro (ver `PartnerSharedIds`). Grupo
  // que ja vive no parceiro entra so como REFERENCIA no produto principal
  // (`products[0].optionGroups`), sem reaparecer em `optionGroups`/`options`;
  // opcao cujo produto ja existe nao ganha entrada em `products`. Item que
  // JA existe (UPDATE) segue com o payload inteiro: nesse modo o parceiro
  // atualiza em vez de inserir, e e por esse caminho que uma opcao nova entra
  // num grupo compartilhado.
  const creating = item.partnerItemId === null;
  const remoteItem = freshPartner?.items.find(
    (entry) => entry.id === item.partnerItemId,
  );
  const remoteGroups = new Map(
    freshPartner?.items
      .flatMap((entry) => entry.optionGroups ?? [])
      .map((group) => [group.id, group]),
  );
  const remoteOptions = new Map(
    [...remoteGroups.values()]
      .flatMap((group) => group.options ?? [])
      .map((option) => [option.id, option]),
  );
  const productId = remoteItem?.productId ?? item.localProductId;
  const newGroups = creating
    ? groups.filter((group) => !existing.groupIds.has(group.localGroupId))
    : groups;
  const needsProductEntry = (option: ItemOptionPlan) =>
    !creating || !existing.optionIds.has(option.localModifierId);
  const products: UpsertProductEntry[] = [
    {
      id: productId,
      externalCode: item.externalCode,
      name: item.name,
      ...(item.description ? { description: item.description } : {}),
      ...(imagePath || remoteItem?.imagePath
        ? { imagePath: imagePath ?? remoteItem!.imagePath! }
        : {}),
      ...(groups.length > 0
        ? {
            optionGroups: groups.map((group) => ({
              id: group.localGroupId,
              min: group.min,
              max: group.max,
              sequence: group.sequence,
            })),
          }
        : {}),
    },
    ...groups.flatMap((group) =>
      group.options.filter(needsProductEntry).map((option) => ({
        id:
          remoteOptions.get(option.localModifierId)?.productId ??
          option.localModifierId,
        externalCode: option.localModifierId,
        name: option.name,
        ...(optionImagePaths.has(option.localModifierId) ||
        remoteOptions.get(option.localModifierId)?.imagePath
          ? {
              imagePath:
                optionImagePaths.get(option.localModifierId) ??
                remoteOptions.get(option.localModifierId)!.imagePath!,
            }
          : {}),
      })),
    ),
  ];
  return {
    item: {
      ...(item.partnerItemId ? { id: item.partnerItemId } : {}),
      type: 'DEFAULT' as const,
      categoryId: partnerCategoryId,
      status: remoteItem?.status ?? item.status,
      // A API do iFood fala em unidade monetaria, nao em centavos. Dividir aqui
      // e o unico lugar onde a conversao acontece.
      price: { value: (remoteItem?.priceCents ?? item.priceCents) / 100 },
      externalCode: item.externalCode,
      productId,
    },
    products,
    optionGroups: newGroups.map((group) => ({
      id: group.localGroupId,
      name: group.name,
      externalCode: group.localGroupId,
      status:
        remoteGroups.get(group.localGroupId)?.status ?? ('AVAILABLE' as const),
      sequence: group.sequence,
      min: group.min,
      max: group.max,
      optionIds: group.options.map((option) => option.localModifierId),
    })),
    options: newGroups.flatMap((group) =>
      group.options.map((option) => ({
        id: option.localModifierId,
        groupId: group.localGroupId,
        status:
          remoteOptions.get(option.localModifierId)?.status ??
          ('AVAILABLE' as const),
        sequence: option.sequence,
        // Mesma fronteira de dinheiro do item: centavos viram unidade
        // monetaria SO aqui.
        price: {
          value:
            (remoteOptions.get(option.localModifierId)?.priceCents ??
              option.priceCents) / 100,
        },
        externalCode: option.localModifierId,
        productId:
          remoteOptions.get(option.localModifierId)?.productId ??
          option.localModifierId,
      })),
    ),
  };
}

/** Ignore commercial values here: existing prices and pauses travel via PATCH. */
export function needsCatalogStructurePut(
  item: ItemPlan,
  categoryId: string,
  partner: PartnerCatalogSnapshot,
  imagePath: string | null,
  optionImagePaths: ReadonlyMap<string, string>,
): boolean {
  const remote = partner.items.find((entry) => entry.id === item.partnerItemId);
  if (!remote) return true;
  if (
    remote.externalCode !== item.externalCode ||
    remote.name !== item.name ||
    remote.categoryId !== categoryId ||
    (remote.description !== undefined &&
      normalizedDescription(remote.description) !==
        normalizedDescription(item.description))
  )
    return true;
  const photoChanged = (
    desired: string | null | undefined,
    existing: string | null | undefined,
  ) =>
    Boolean(
      desired && desired !== existing && !existing?.endsWith(`/${desired}`),
    );
  if (photoChanged(imagePath, remote.imagePath)) return true;
  if (!remote.optionGroups) return item.optionGroups.length > 0;
  if (remote.optionGroups.length !== item.optionGroups.length) return true;
  return item.optionGroups.some((group) => {
    const prior = remote.optionGroups!.find(
      (entry) => entry.id === group.localGroupId,
    );
    return (
      !prior ||
      prior.name !== group.name ||
      prior.min !== group.min ||
      prior.max !== group.max ||
      !prior.options ||
      prior.options.length !== group.options.length ||
      group.options.some((option) => {
        const old = prior.options!.find(
          (entry) => entry.id === option.localModifierId,
        );
        return (
          !old ||
          old.name !== option.name ||
          photoChanged(
            optionImagePaths.get(option.localModifierId),
            old.imagePath,
          )
        );
      })
    );
  });
}

/**
 * Classe de recusa do parceiro, para a tela traduzir.
 *
 * A homologacao do catalogo cobra que CONFLICT / NOT_FOUND / VALIDATION_ERROR
 * cheguem ao operador como mensagem — nao como o JSON em ingles do 4xx. O
 * texto original continua indo junto (em `detail`), porque e nele que esta o
 * campo recusado; a classe e o que a tela sabe explicar em portugues.
 *
 * `PARTNER_REJECTED` e o resto: 4xx que nao cabe nas tres classes (401/403 de
 * credencial, 405, ...). Continua sendo recusa definitiva — repetir da o mesmo
 * resultado — so nao tem explicacao melhor que "o parceiro recusou".
 */
export type PartnerRejectionKey =
  | 'PARTNER_CONFLICT'
  | 'PARTNER_NOT_FOUND'
  | 'PARTNER_VALIDATION'
  | 'PARTNER_REJECTED';

const PARTNER_REJECTION_KEYS: ReadonlySet<string> =
  new Set<PartnerRejectionKey>([
    'PARTNER_CONFLICT',
    'PARTNER_NOT_FOUND',
    'PARTNER_VALIDATION',
    'PARTNER_REJECTED',
  ]);

const CONFLICT_PHRASES = /conflict|already[ _-]?exist|duplicat/i;
const NOT_FOUND_PHRASES =
  /not[ _-]?found|does not exist|no such|not_in_catalog/i;
const VALIDATION_CODES = /validation|bad[ _-]?request|invalid|unprocessable/i;
const VALIDATION_PHRASES =
  /invalid|is not valid|must be|required|too long|exceed|max(?:imum)? (?:length|size)|not a /i;

/**
 * Classifica uma recusa a partir do que o parceiro devolveu.
 *
 * PURA e com tres sinais em ordem de confianca: o status HTTP (409 e 404 sao
 * inequivocos), depois o `code`/`errorType` do corpo (o iFood manda
 * `Conflict`, `NotFound`, `VALIDATION_ERROR`, `BadRequest`), depois frases da
 * mensagem ("already exists", "not found", "must be a UUID"). As frases de
 * conflito e de ausencia vencem o 400 generico de proposito: um 400 dizendo
 * "category not found" e uma secao que sumiu do portal, nao um payload errado
 * — e o conserto e outro (reler o plano, nao editar o item).
 */
export function classifyPartnerRejection(input: {
  status?: number | null;
  code?: string | null;
  message?: string | null;
}): PartnerRejectionKey {
  const status = input.status ?? null;
  const code = input.code ?? '';
  const message = input.message ?? '';
  const text = `${code} ${message}`;

  if (status === 409) return 'PARTNER_CONFLICT';
  if (status === 404) return 'PARTNER_NOT_FOUND';
  if (CONFLICT_PHRASES.test(text)) return 'PARTNER_CONFLICT';
  if (NOT_FOUND_PHRASES.test(text)) return 'PARTNER_NOT_FOUND';
  if (
    status === 400 ||
    status === 422 ||
    VALIDATION_CODES.test(code) ||
    VALIDATION_PHRASES.test(message)
  ) {
    return 'PARTNER_VALIDATION';
  }
  return 'PARTNER_REJECTED';
}

/**
 * Formato UNICO da recusa no diario: `<classe> HTTP <status>: <motivo>`.
 *
 * O desfecho de comando (`CommandOutcome`) so carrega uma string, entao a
 * classe viaja dentro dela — com prefixo estavel para `parsePartnerRejection`
 * recupera-la sem reclassificar, e com o status e o motivo em seguida para o
 * diario continuar legivel por quem le a coluna crua.
 */
export function formatPartnerRejection(
  status: number,
  key: PartnerRejectionKey,
  detail: string,
): string {
  return `${key} HTTP ${status}: ${detail}`;
}

/**
 * Recupera classe e motivo de um erro de recusa, venha ele de onde vier.
 *
 * Aceita o formato de `formatPartnerRejection`, o formato antigo `HTTP 400:
 * motivo` (fixtures e diarios gravados antes desta classe) e texto livre sem
 * status (`IFOOD_ITEM_NOT_IN_CATALOG:prod-1`). Quando a classe nao veio
 * pronta, reclassifica pelo status e pela mensagem — a tela precisa de UMA
 * resposta para qualquer string que o diario devolva.
 *
 * `detail` e o que sobra depois do prefixo: o texto do parceiro, que e o que
 * a tela mostra em fonte pequena abaixo da classe traduzida.
 */
export function parsePartnerRejection(error: string): {
  outcomeKey: PartnerRejectionKey;
  detail: string;
} {
  const match =
    /(?:^|\s)(?:(PARTNER_[A-Z_]+) )?HTTP (\d{3})(?::\s*([\s\S]*))?$/.exec(
      error,
    );
  if (!match) {
    return {
      outcomeKey: classifyPartnerRejection({ message: error }),
      detail: error,
    };
  }
  const [, key, statusText, rest] = match;
  const status = Number(statusText);
  const detail = (rest ?? '').trim() || `HTTP ${status}`;
  if (key && PARTNER_REJECTION_KEYS.has(key)) {
    return { outcomeKey: key as PartnerRejectionKey, detail };
  }
  return {
    outcomeKey: classifyPartnerRejection({ status, message: detail }),
    detail,
  };
}
