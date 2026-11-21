/**
 * O CARDAPIO do app do dono, em regra pura (aba Cardapio e folha do produto).
 *
 *  - Recorte por marca IGUAL ao do painel (`lib/brand-lens-scope.ts`): a regra
 *    e replicada aqui porque aquele modulo e TypeScript e importa o contexto da
 *    lente; um teste de equivalencia roda as duas lado a lado.
 *  - Agrupamento marca -> categoria na ordem do cardapio (a do servidor:
 *    categoria por `sortOrder`, produto na ordem em que veio).
 *  - Qual grupo e o de SABORES e o "A partir de" (o OFICIAL do servidor,
 *    `officialPriceFrom`, com a reserva `flavorPriceFromCents`).
 *  - O que aconteceu em cada canal depois de uma escrita (`channelNotes`).
 *  - Contadores, busca sem acento e o recorte Todos / A venda / Pausados.
 *
 * `null` na lente e "Todas as marcas"; `"none"` e a loja principal.
 */

export const OWNER_MENU_MAIN = "none";

/** Os tres recortes do seletor. */
export const OWNER_MENU_FILTERS = Object.freeze(["all", "onSale", "paused"]);

/* ------------------------------------------------------------- texto */

/** Minusculo, sem acento e sem espaco sobrando: "Muçarela " -> "mucarela". */
export function foldText(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** O nome contem a busca (sem acento, sem diferenciar maiusculas)? Busca vazia casa tudo. */
export function textMatches(name, query) {
  const wanted = foldText(query);
  return wanted === "" || foldText(name).includes(wanted);
}

/* ------------------------------------------------------ recorte por marca */

/**
 * A categoria esta na marca? Mesma regra de `categoryInBrand`:
 * "Todas" ve tudo; a loja principal ve tudo menos o escondido dela; a marca ve
 * so as categorias ligadas a ela.
 */
export function categoryInLens(category, lensBrandId) {
  if (!lensBrandId) return true;
  if (lensBrandId === OWNER_MENU_MAIN) return category?.mainStoreHidden !== true;
  return Boolean(category?.brands?.some((link) => link.brandId === lensBrandId));
}

/** O produto entra pela categoria; sem categoria, so na loja principal (`productInBrand`). */
export function productInLens(product, lensBrandId) {
  if (!product?.category) return !lensBrandId || lensBrandId === OWNER_MENU_MAIN;
  return categoryInLens(product.category, lensBrandId);
}

/* ------------------------------------------------------------- sabores */

const priceOf = (value) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
};

/** Os grupos do servidor (`GET /modifier-groups`) por id. */
export function groupsById(groups) {
  const map = new Map();
  for (const group of Array.isArray(groups) ? groups : []) {
    if (group?.id) map.set(group.id, group);
  }
  return map;
}

/** Os grupos ligados ao produto, completos e ativos, na ordem do vinculo. */
function linkedGroups(product, byId) {
  const out = [];
  for (const link of Array.isArray(product?.modifierGroups) ? product.modifierGroups : []) {
    const id = link?.modifierGroup?.id ?? link?.modifierGroupId;
    const group = id ? byId.get(id) : null;
    if (group && group.isActive !== false) out.push(group);
  }
  return out;
}

/**
 * O GRUPO DE SABORES do produto, ou `null`. O preco desses produtos mora NO
 * SABOR, nao no produto:
 *  1. grupo de metades (`builderRole === "HALVES"`): a pizza meio a meio; na
 *     de dois sabores vale o mais caro (`half`);
 *  2. produto com preco zero e um grupo obrigatorio de escolha UNICA cujas
 *     opcoes tem preco (a pizza pequena de um sabor).
 * Fora disso o produto tem preco proprio.
 *
 * @param {any} product
 * @param {Map<string, any>} byId
 * @returns {{ group: any, half: boolean } | null}
 */
export function flavorGroupOf(product, byId) {
  const linked = linkedGroups(product, byId);
  const halves = linked.find((group) => group.builderRole === "HALVES");
  if (halves) {
    return {
      group: halves,
      half: product?.builderKind === "HALF_AND_HALF" || Number(halves.maxSelected ?? 1) >= 2,
    };
  }
  if (priceOf(product?.priceCents) === 0) {
    const single = linked.find(
      (group) =>
        (group.isRequired === true || Number(group.minSelected ?? 0) >= 1) &&
        Number(group.maxSelected ?? 0) === 1 &&
        (group.modifiers ?? []).some((option) => priceOf(option?.priceCents) > 0),
    );
    if (single) return { group: single, half: false };
  }
  return null;
}

/**
 * Antes dos grupos chegarem: este produto PODE ter preco nos sabores? (a linha
 * mostra o traco de carregando no lugar do preco, em vez de um preco errado).
 */
export function mayHaveFlavors(product) {
  if (product?.builderKind === "HALF_AND_HALF") return true;
  return priceOf(product?.priceCents) === 0 && (product?.modifierGroups?.length ?? 0) > 0;
}

/** Sabores e pausados do grupo: "75 (2 pausados)". */
export function flavorCounts(group) {
  const options = Array.isArray(group?.modifiers) ? group.modifiers : [];
  return { total: options.length, paused: options.filter((option) => option?.isActive === false).length };
}

/**
 * RESERVA do "a partir de": vale quando o servidor nao manda o oficial
 * (`priceFromCents`, onda S3): servidor antigo que recusa `withPriceFrom`, ou
 * campo nulo/ausente num produto.
 *
 * O preco do produto mais o sabor A VENDA mais barato (sem o multiplicador de
 * tamanho, que o app nao le; o oficial le). Todos os sabores pausados: nao ha
 * "a partir de" (a loja tambem nao vende).
 *
 * @param {any} product
 * @param {{ group: any }} flavor
 * @returns {{ kind: "from", cents: number } | { kind: "allPaused" }}
 */
export function flavorPriceFromCents(product, flavor) {
  const onSale = (flavor?.group?.modifiers ?? []).filter((option) => option?.isActive !== false);
  if (onSale.length === 0) return { kind: "allPaused" };
  const cheapest = Math.min(...onSale.map((option) => priceOf(option.priceCents)));
  return { kind: "from", cents: priceOf(product?.priceCents) + cheapest };
}

/**
 * O "A PARTIR DE" OFICIAL que o servidor mandou (`GET /products?withPriceFrom=true`,
 * a mesma conta da loja publica), ou `null` quando nao serve: campo ausente
 * (servidor antigo, ou a lista pedida sem o parametro), `null`, nao numero, ou
 * zero/negativo (o servidor cai no preco de tabela quando a conta nao fecha, e
 * o preco de tabela de um produto com sabores e zero: isso nao e um preco).
 *
 * @param {any} product
 * @returns {number | null}
 */
export function officialPriceFrom(product) {
  const value = product?.priceFromCents;
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const cents = Math.round(value);
  return cents > 0 ? cents : null;
}

/**
 * O preco que a linha mostra.
 *  - `simple`: o preco do produto;
 *  - `from` / `allPaused`: produto com sabores. O numero do "a partir de" e o
 *    do SERVIDOR quando ele mandou (`officialPriceFrom`); senao a RESERVA
 *    `flavorPriceFromCents`. "Todos os sabores pausados" continua sendo lido
 *    dos sabores (o servidor nesse caso devolve o preco de tabela, que nao e
 *    "a partir de" de nada);
 *  - `pending`: os grupos ainda nao chegaram, o produto pode ter sabores e o
 *    servidor nao mandou o oficial.
 *
 * @param {any} product
 * @param {Map<string, any> | null} byId `null` = grupos ainda nao chegaram
 */
export function menuPrice(product, byId) {
  const official = officialPriceFrom(product);
  if (!byId) {
    if (!mayHaveFlavors(product)) return { kind: "simple", cents: priceOf(product?.priceCents) };
    return official === null ? { kind: "pending" } : { kind: "from", cents: official };
  }
  const flavor = flavorGroupOf(product, byId);
  if (!flavor) return { kind: "simple", cents: priceOf(product?.priceCents) };
  const reserve = flavorPriceFromCents(product, flavor);
  if (reserve.kind === "allPaused" || official === null) return reserve;
  return { kind: "from", cents: official };
}

/* ------------------------------------------- para onde foi a troca (canais) */

/**
 * O provedor de cada conexao, como a tela o nomeia. Provedor que a tela nao
 * conhece vira `other` e e nomeado pelo nome que o dono deu a loja.
 */
const CHANNEL_PROVIDERS = { ifood: "ifood", "ninetynine-food": "ninetyNine" };
const PROVIDER_ORDER = ["ifood", "ninetyNine", "other"];

/**
 * Cada desfecho do servidor (`products/channel-outcome.ts`) e o que a tela diz:
 *  - `sent` (SENT): o comando foi ENFILEIRADO para o canal. "Enviado", nunca
 *    "ja aparece la";
 *  - `override` (CHANNEL_PRICE_OVERRIDES, so preco): a loja tem preco PROPRIO
 *    para o item; o preco de la nao mudou;
 *  - `notOurs` (NOT_PUBLISHED_BY_US): o item existe la mas nao foi publicado
 *    pelo MaWall; o comando nao acharia o item. Mude pelo app do parceiro;
 *  - `notSupported` (NOT_SUPPORTED): o provedor nao recebe este comando (a
 *    99Food nao recebe preco nem pausa de item);
 *  - `notReleased` (PRODUCTION_GRANT_REQUIRED): o envio desta loja em
 *    producao ainda nao foi liberado;
 *  - `tooMany` (OSCILLATION_GUARD): muitas viradas na ultima hora (6 em 60
 *    min, `channel-availability.service.ts`); parou de enviar.
 * ALREADY_IN_STATE (la ja estava assim) nao diz nada, e decisao desconhecida
 * (servidor mais novo que a tela) tambem nao: melhor calar do que inventar.
 */
const CHANNEL_DECISIONS = {
  SENT: "sent",
  CHANNEL_PRICE_OVERRIDES: "override",
  NOT_PUBLISHED_BY_US: "notOurs",
  NOT_SUPPORTED: "notSupported",
  PRODUCTION_GRANT_REQUIRED: "notReleased",
  OSCILLATION_GUARD: "tooMany",
};

/** Primeiro o que pede acao do dono, depois o que foi, por ultimo o que so informa. */
const CHANNEL_GROUP_ORDER = ["notOurs", "notReleased", "tooMany", "notSupported", "sent", "override"];

/** "de N lojas" nao faz sentido para o que e do PROVEDOR inteiro. */
const PROVIDER_WIDE = new Set(["notSupported"]);

/**
 * O QUE ACONTECEU EM CADA CANAL depois de uma escrita, a partir de
 * `channels[]` da resposta (`PATCH /products/:id`, `.../availability` e
 * `.../modifiers/:id`). Uma linha por (desfecho, provedor), em ordem de
 * importancia.
 *
 * Cada linha traz a chave de texto longa (folha) e a curta (linha da lista),
 * o tom e as PARTES que o texto compoe: o provedor (`ifood`, `ninetyNine` ou
 * `other` com `name`) e a contagem de lojas:
 *  - `stores: null` quando a frase vale para TODAS as lojas daquele provedor
 *    e e uma so ("Enviado ao iFood");
 *  - `stores: { key: ...storesMany, n }` quando sao todas e mais de uma
 *    ("Enviado ao iFood de 3 lojas");
 *  - com contagem sempre (`storesOne`/`storesMany`) quando as lojas do mesmo
 *    provedor tiveram desfechos diferentes ("de 1 loja"), para nao parecer
 *    que valeu para todas.
 *
 * `channels` ausente (servidor antigo) ou lista vazia (nenhuma loja de
 * parceiro ligada ao item): nenhuma linha.
 *
 * @param {unknown} channels
 * @param {"PRICE" | "AVAILABILITY"} [change] so os desfechos desta troca
 * @returns {Array<{
 *   group: "sent" | "override" | "notOurs" | "notSupported" | "notReleased" | "tooMany",
 *   key: string,
 *   short: string,
 *   tone: "ok" | "info" | "warn",
 *   provider: "ifood" | "ninetyNine" | "other",
 *   name: string | null,
 *   stores: { key: string, n: number } | null,
 * }>}
 */
export function channelNotes(channels, change) {
  if (!Array.isArray(channels)) return [];
  /** provedor -> { name, total, grupos: Map<grupo, n> } */
  const byProvider = new Map();
  for (const item of channels) {
    if (!item || typeof item !== "object") continue;
    if (change && item.change !== change) continue;
    const group = CHANNEL_DECISIONS[item.decision];
    if (!group) continue;
    const raw = String(item.provider ?? "");
    const provider = CHANNEL_PROVIDERS[raw] ?? "other";
    // Dois provedores desconhecidos diferentes nao se misturam.
    const slot = provider === "other" ? `other:${raw}` : provider;
    let entry = byProvider.get(slot);
    if (!entry) {
      const display = typeof item.displayName === "string" && item.displayName.trim() ? item.displayName.trim() : raw || null;
      entry = { provider, name: provider === "other" ? display : null, total: 0, groups: new Map() };
      byProvider.set(slot, entry);
    }
    entry.total += 1;
    entry.groups.set(group, (entry.groups.get(group) ?? 0) + 1);
  }

  const lines = [];
  for (const entry of byProvider.values()) {
    for (const [group, n] of entry.groups) {
      let stores = null;
      if (!PROVIDER_WIDE.has(group)) {
        const all = n === entry.total;
        if (!all) stores = { key: `owner.menu.channel.stores${n === 1 ? "One" : "Many"}`, n };
        else if (n > 1) stores = { key: "owner.menu.channel.storesMany", n };
      }
      lines.push({
        group,
        key: `owner.menu.channel.long.${group}`,
        short: `owner.menu.channel.short.${group}`,
        tone: group === "sent" ? "ok" : group === "override" ? "info" : "warn",
        provider: entry.provider,
        name: entry.name,
        stores,
      });
    }
  }
  return lines.sort(
    (a, b) =>
      CHANNEL_GROUP_ORDER.indexOf(a.group) - CHANNEL_GROUP_ORDER.indexOf(b.group) ||
      PROVIDER_ORDER.indexOf(a.provider) - PROVIDER_ORDER.indexOf(b.provider),
  );
}

/**
 * Os outros grupos do produto ("Complementos deste item"), sem o de sabores:
 * nome e quantas opcoes a venda. Sem os grupos completos, so o nome.
 */
export function extraGroups(product, byId, flavorGroupId) {
  const out = [];
  for (const link of Array.isArray(product?.modifierGroups) ? product.modifierGroups : []) {
    const id = link?.modifierGroup?.id ?? link?.modifierGroupId;
    if (!id || id === flavorGroupId) continue;
    const full = byId ? byId.get(id) : null;
    if (full && full.isActive === false) continue;
    out.push({
      id,
      name: full?.name ?? link?.modifierGroup?.name ?? "",
      options: full ? (full.modifiers ?? []).filter((option) => option?.isActive !== false).length : null,
    });
  }
  return out;
}

/** Quantos itens usam o grupo (preco e pausa do sabor valem para todos eles). */
export function groupProductCount(group) {
  const counted = Number(group?._count?.products);
  if (Number.isFinite(counted) && counted > 0) return counted;
  return Array.isArray(group?.products) ? group.products.length : 0;
}

/* --------------------------------------------------------- lista da aba */

const categorySort = (a, b) =>
  (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || String(a.name).localeCompare(String(b.name), "pt-BR");

/** As marcas que contam: ativas, com id, fora a "none". */
function realBrands(brands) {
  return (Array.isArray(brands) ? brands : []).filter(
    (brand) => brand?.id && brand.id !== OWNER_MENU_MAIN && brand.isActive !== false,
  );
}

/**
 * Em quais faixas o produto aparece.
 *  - Marca na lente: so a dela. Loja principal: a principal.
 *  - "Todas": cada marca ativa que vende o produto (copias separadas aparecem
 *    cada uma na sua marca); o que nenhuma marca vende fica na loja principal;
 *    o que nem a principal vende fica em "fora das lojas".
 *  - Sem lista de marcas (sem permissao ou casa sem marca): uma faixa so.
 */
function bandKeysOf(product, lensBrandId, brands) {
  if (lensBrandId) return productInLens(product, lensBrandId) ? [lensBrandId] : [];
  if (brands.length === 0) return ["all"];
  const keys = brands.filter((brand) => productInLens(product, brand.id)).map((brand) => brand.id);
  if (keys.length > 0) return keys;
  return productInLens(product, OWNER_MENU_MAIN) ? [OWNER_MENU_MAIN] : ["orphan"];
}

/** O recorte do seletor aceita o item? */
export function inMenuFilter(available, filter) {
  if (filter === "onSale") return available;
  if (filter === "paused") return !available;
  return true;
}

/**
 * A LISTA DA ABA.
 *
 * @param {{
 *   products: readonly any[] | null | undefined,
 *   groups: readonly any[] | null | undefined,
 *   brands: readonly any[] | null | undefined,
 *   lensBrandId: string | null,
 *   query?: string,
 *   filter?: "all" | "onSale" | "paused",
 *   availableOf?: (product: any) => boolean,
 *   keep?: ReadonlySet<string>,
 * }} input
 *   `availableOf`: o estado que a TELA mostra (a chave otimista vence o
 *   servidor). `keep`: ids que continuam na lista mesmo fora do recorte (a
 *   escrita em voo e a linha que esta saindo com animacao).
 */
export function buildMenu(input) {
  const filter = input.filter ?? "all";
  const query = input.query ?? "";
  const availableOf = input.availableOf ?? ((product) => product.isAvailable !== false);
  const keep = input.keep ?? new Set();
  const byId = Array.isArray(input.groups) ? groupsById(input.groups) : null;
  const brands = realBrands(input.brands);
  const lensBrandId = input.lensBrandId ?? null;

  const counts = { all: 0, onSale: 0, paused: 0 };
  const bands = new Map();
  const bandOf = (key) => {
    let band = bands.get(key);
    if (!band) {
      const brand = brands.find((item) => item.id === key) ?? null;
      band = {
        key,
        kind: key === "all" ? "all" : key === OWNER_MENU_MAIN ? "main" : key === "orphan" ? "orphan" : "brand",
        brandId: brand?.id ?? (key === "all" || key === "orphan" || key === OWNER_MENU_MAIN ? null : key),
        name: brand?.name ?? null,
        logoUrl: brand?.logoUrl ?? null,
        coverUrl: brand?.coverUrl ?? null,
        total: 0,
        paused: 0,
        categories: new Map(),
      };
      bands.set(key, band);
    }
    return band;
  };

  const flavorHits = [];
  const wanted = foldText(query);

  for (const product of Array.isArray(input.products) ? input.products : []) {
    if (!product?.id || product.isActive === false) continue;
    const keys = bandKeysOf(product, lensBrandId, brands);
    if (keys.length === 0) continue;
    const available = availableOf(product);
    const nameHit = wanted === "" || foldText(product.name).includes(wanted);

    if (!nameHit) {
      // Busca que nao casa no nome: casa num sabor? ("tem o sabor X").
      if (byId && inMenuFilter(available, filter)) {
        const flavor = flavorGroupOf(product, byId);
        const hits = flavor ? (flavor.group.modifiers ?? []).filter((option) => foldText(option?.name).includes(wanted)) : [];
        if (hits.length > 0) {
          flavorHits.push({ key: `sabor:${product.id}`, product, available, flavorName: hits[0].name, more: hits.length - 1 });
        }
      }
      continue;
    }

    counts.all += 1;
    if (available) counts.onSale += 1;
    else counts.paused += 1;

    const show = inMenuFilter(available, filter) || keep.has(product.id);
    for (const key of keys) {
      const band = bandOf(key);
      band.total += 1;
      if (!available) band.paused += 1;
      if (!show) continue;
      const category = product.category ?? null;
      const categoryKey = category?.id ?? "__none";
      let group = band.categories.get(categoryKey);
      if (!group) {
        group = {
          key: `${key}:${categoryKey}`,
          id: category?.id ?? null,
          name: category?.name ?? null,
          sortOrder: category ? (category.sortOrder ?? 0) : Number.MAX_SAFE_INTEGER,
          items: [],
        };
        band.categories.set(categoryKey, group);
      }
      group.items.push({
        key: `${key}:${product.id}`,
        product,
        available,
        outOfFilter: !inMenuFilter(available, filter),
        price: menuPrice(product, byId),
      });
    }
  }

  const order = [...brands.map((brand) => brand.id), OWNER_MENU_MAIN, "all", "orphan"];
  const list = [...bands.values()]
    .sort((a, b) => {
      const ia = order.indexOf(a.key);
      const ib = order.indexOf(b.key);
      return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib);
    })
    .map((band) => ({
      ...band,
      categories: [...band.categories.values()].sort(categorySort),
    }));

  return {
    counts,
    // So as faixas com linha para mostrar no recorte atual.
    bands: list.filter((band) => band.categories.length > 0),
    flavorHits,
  };
}

/* ------------------------------------------------------- folha do produto */

/**
 * A marca do produto para a linha "marca · categoria": a da lente quando ela
 * vende o produto; senao a primeira marca ativa que vende; senao a principal.
 *
 * @returns {{ kind: "brand", brand: any } | { kind: "main" } | { kind: "none" }}
 */
export function productStore(product, brands, lensBrandId) {
  const real = realBrands(brands);
  if (lensBrandId && lensBrandId !== OWNER_MENU_MAIN) {
    const lens = real.find((brand) => brand.id === lensBrandId);
    if (lens && productInLens(product, lens.id)) return { kind: "brand", brand: lens };
  }
  const first = real.find((brand) => productInLens(product, brand.id));
  if (first) return { kind: "brand", brand: first };
  if (real.length === 0) return { kind: "none" };
  return productInLens(product, OWNER_MENU_MAIN) ? { kind: "main" } : { kind: "none" };
}

/** O dia `AAAA-MM-DD` deslocado `delta` dias (calendario puro, sem fuso). */
export function shiftDay(day, delta) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day ?? ""));
  if (!match) return String(day ?? "");
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + delta));
  return date.toISOString().slice(0, 10);
}

/** Vendidos e faturamento de UM produto num relatorio `/reports/products`. */
export function productSalesOf(report, productId) {
  const row = (report?.products ?? []).find((item) => item?.productId === productId);
  return { quantity: Math.max(0, Math.round(Number(row?.quantitySold ?? 0)) || 0), revenueCents: priceOf(row?.revenueCents) };
}
