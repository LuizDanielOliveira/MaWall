/**
 * A aba HOJE do app do dono, em contas puras.
 *
 * Tudo o que a tela decide (o que aparece com cada permissao, que aviso sobe
 * para "Precisa de voce", como o dinheiro se divide entre os canais, quais sao
 * os tres mais pedidos, qual frase e qual plural) mora aqui, sem React e sem
 * rede: o contrato e testavel com `node --test` e a tela so desenha.
 *
 * Os numeros chegam do servidor ja calculados. Este modelo NAO refaz conta de
 * venda: so reordena, recorta e distribui para a tela.
 */

/**
 * As linhas de "Onde vendeu > Por canal", na ordem FIXA da tela (a linha nunca
 * troca de lugar quando um canal passa o outro: o dono le pela posicao).
 *
 * `INTERNAL` e uma linha so ("Balcao e salao") quando o servidor nao separa a
 * receita do pedido interno por tipo (servidor anterior a S1: `byChannel` so
 * traz contagem). Com o valor por canal, valem as cinco linhas de
 * `OWNER_CHANNEL_SPLIT_ROWS`.
 */
export const OWNER_CHANNEL_ROWS = Object.freeze([
  Object.freeze({ key: "ifood", origin: "IFOOD" }),
  Object.freeze({ key: "link", origin: "PUBLIC_LINK" }),
  Object.freeze({ key: "ninetynine", origin: "NINETYNINE_FOOD" }),
  Object.freeze({ key: "house", origin: "INTERNAL" }),
]);

/** O "loja principal" da lente: os pedidos sem marca (o mesmo `none` do servidor). */
export const OWNER_MAIN_STORE_ID = "none";

const SEVERITY_RANK = Object.freeze({ CRITICAL: 0, WARNING: 1, INFO: 2 });

/** Estados que ainda estao "em andamento" quando o servidor nao manda `activeByOrigin`. */
const ACTIVE_STATUSES = Object.freeze([
  "DRAFT",
  "SENT",
  "IN_PREPARATION",
  "PARTIALLY_READY",
  "READY",
]);

const finite = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/* ------------------------------------------------------------------ datas */

/**
 * O dia da FILIAL (`AAAA-MM-DD`) num instante. `from=to=` este dia e o "hoje"
 * que o servidor tambem resolve pelo fuso da filial.
 *
 * @param {Date | number} instant
 * @param {string} timeZone
 */
export function branchDateKey(instant, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(instant));
  const part = (type) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * "20:14" na hora da filial, nunca na do aparelho.
 *
 * @param {Date | number} instant
 * @param {{ timeZone: string, locale: string }} region
 */
export function branchClock(instant, region) {
  return new Intl.DateTimeFormat(region.locale, {
    timeZone: region.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(instant));
}

/* ---------------------------------------------------------------- numeros */

/**
 * O dinheiro em tres pecas para o numero grande: simbolo pequeno, inteiro
 * grande e centavos menores, SEM espaco entre inteiro e centavos.
 *
 * @param {number} cents
 * @param {{ locale: string, currency: string }} region
 */
export function splitMoney(cents, region) {
  const value = Math.round(finite(cents));
  const parts = new Intl.NumberFormat(region.locale, {
    style: "currency",
    currency: region.currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).formatToParts(value / 100);
  let currency = "";
  let integer = "";
  let fraction = "";
  let sign = "";
  for (const part of parts) {
    if (part.type === "currency") currency += part.value;
    else if (part.type === "integer" || part.type === "group") integer += part.value;
    else if (part.type === "decimal" || part.type === "fraction") fraction += part.value;
    else if (part.type === "minusSign") sign += part.value;
  }
  const text = parts.map((part) => part.value).join("");
  return { currency, integer: sign + integer, fraction, text };
}

/** "R$ 4.862,50", com o espaco da propria localidade. */
export function formatMoney(cents, region) {
  return splitMoney(cents, region).text;
}

/** Contagem no formato da filial ("1.234"). */
export function formatCount(value, locale) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(
    Math.round(finite(value)),
  );
}

/**
 * Participacao inteira que SOMA 100 (metodo do maior resto). Linha sem venda
 * fica com 0 e nunca recebe o ponto que sobra; tudo zero devolve tudo zero.
 *
 * @param {readonly number[]} values
 * @returns {number[]}
 */
export function sharesOf(values) {
  const clean = values.map((value) => Math.max(0, finite(value)));
  const total = clean.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return clean.map(() => 0);
  const raw = clean.map((value) => (value / total) * 100);
  const floor = raw.map(Math.floor);
  let rest = 100 - floor.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, remainder: value - floor[index] }))
    // Desempate estavel: o maior resto primeiro; empate, a linha de cima.
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order) {
    if (rest <= 0) break;
    if (clean[index] <= 0) continue;
    floor[index] += 1;
    rest -= 1;
  }
  return floor;
}

/** Largura da barra (0 a 100) proporcional a MAIOR linha, nao ao total. */
export function barPercents(values) {
  const clean = values.map((value) => Math.max(0, finite(value)));
  const max = Math.max(0, ...clean);
  return clean.map((value) => (max > 0 ? (value / max) * 100 : 0));
}

/** `Um`/`Many`: o sufixo de plural para as chaves do catalogo. Zero e plural. */
export function pluralSuffix(count) {
  return Math.round(finite(count)) === 1 ? "One" : "Many";
}

/* ------------------------------------------------ o que mostrar de uma leitura */

/**
 * O que um bloco mostra de UMA leitura do React Query. Dado de outra chave
 * (`isPlaceholderData`: a marca anterior na lente, o dia anterior na virada)
 * NUNCA aparece como atual:
 *  - `ready`: dado proprio. Se a renovacao falhou, o dado fica e o "ao vivo"
 *    apaga (`live: false`), sem botao: ele e da propria marca e do proprio dia.
 *  - `updating`: so ha o dado da chave anterior e a leitura nova esta indo. O
 *    bloco mostra o anterior ESMAECIDO (`stale`), sem "ao vivo" e sem hora;
 *    quando a nova chega, o odometro rola de um para o outro.
 *  - `error`: a leitura nova falhou e nao ha dado proprio. "Tentar de novo" no
 *    lugar do dado, nunca o numero da outra chave.
 *  - `loading`: nada ainda; o esqueleto na altura final.
 *
 * (No React Query 5 o placeholder so vale com `status === "pending"`; erro com
 * placeholder na mao e tratado assim mesmo, por defesa.)
 *
 * @param {{ data?: unknown, isPlaceholderData?: boolean, isError?: boolean } | null | undefined} query
 */
export function queryView(query) {
  const has = query?.data !== undefined && query?.data !== null;
  const placeholder = query?.isPlaceholderData === true;
  const failed = query?.isError === true;
  if (has && !placeholder) {
    return { state: "ready", show: true, stale: false, live: !failed, retry: false };
  }
  if (failed) return { state: "error", show: false, stale: false, live: false, retry: true };
  if (has) return { state: "updating", show: true, stale: true, live: false, retry: false };
  return { state: "loading", show: false, stale: false, live: false, retry: false };
}

/* ------------------------------------------------------- quem ve o que */

/**
 * O que a aba Hoje desenha com cada combinacao de permissao. Cada celula dos
 * tres numeros so existe com a permissao DELA; as que sobram dividem a linha
 * em colunas iguais.
 *
 * @param {{ sales?: boolean, liveOrders?: boolean, alerts?: boolean }} can
 */
export function todayLayout(can) {
  const sales = can?.sales === true;
  const live = can?.liveOrders === true;
  const alerts = can?.alerts === true;
  const cells = [];
  if (sales) cells.push("orders", "ticket");
  if (live) cells.push("live");
  return {
    hero: sales,
    need: alerts,
    cells,
    hot: sales,
    where: sales,
  };
}

/* ---------------------------------------------------------- tres numeros */

/** Ticket medio do dia em centavos; sem pedido nao ha media (null). */
export function averageTicketCents(report) {
  const orders = finite(report?.totals?.orders);
  if (orders <= 0) return null;
  return Math.round(finite(report?.totals?.revenueCents) / orders);
}

/**
 * Pedidos em andamento: a soma de `activeByOrigin`. Servidor anterior ao campo
 * manda so `byStatus`; ai soma os estados ativos.
 */
export function activeOrdersCount(summary) {
  if (!summary) return 0;
  if (summary.activeByOrigin && typeof summary.activeByOrigin === "object") {
    return Object.values(summary.activeByOrigin).reduce(
      (sum, value) => sum + finite(value),
      0,
    );
  }
  const byStatus = summary.byStatus ?? {};
  return ACTIVE_STATUSES.reduce((sum, status) => sum + finite(byStatus[status]), 0);
}

/* --------------------------------------------------------- precisa de voce */

/** A marca do aviso, quando o aviso tem uma (so os novos levam `metadata.brandId`). */
export function alertBrandId(alert) {
  const value = alert?.metadata?.brandId;
  return typeof value === "string" && value ? value : null;
}

/**
 * O aviso aberto mais urgente: CRITICO primeiro, depois o mais recente. Com
 * uma marca na lente, entram os avisos dela e os da casa inteira (aviso sem
 * marca vale para todas).
 *
 * @param {readonly any[] | null | undefined} alerts
 * @param {string | null} lensBrandId  `null` = todas as marcas
 */
const ACTIVE_ALERT_STATUSES = Object.freeze(["OPEN", "ACKNOWLEDGED"]);

export function pickUrgentAlert(alerts, lensBrandId) {
  const list = (Array.isArray(alerts) ? alerts : []).filter((alert) => {
    // ATIVO = aberto ou assumido: o mesmo "aberto" do sino e do filtro
    // "Abertos" da folha de avisos. Os tres numeros tem de bater.
    if (!alert) return false;
    if (alert.status && !ACTIVE_ALERT_STATUSES.includes(alert.status)) return false;
    if (lensBrandId === null) return true;
    const brand = alertBrandId(alert);
    return brand === null || brand === lensBrandId;
  });
  if (list.length === 0) return null;
  const rank = (alert) => SEVERITY_RANK[alert.severity] ?? 3;
  const time = (alert) => {
    const value = Date.parse(alert.createdAt ?? "");
    return Number.isFinite(value) ? value : 0;
  };
  // Quem ainda nao tem ninguem cuidando vem antes: e esse que "precisa de
  // voce". So quando TODOS ja foram assumidos o destaque e um assumido.
  const cared = (alert) => (alert.status === "ACKNOWLEDGED" ? 1 : 0);
  const sorted = [...list].sort(
    (a, b) =>
      cared(a) - cared(b) ||
      rank(a) - rank(b) ||
      time(b) - time(a) ||
      String(a.id).localeCompare(String(b.id)),
  );
  const alert = sorted[0];
  return {
    alert,
    others: sorted.length - 1,
    critical: alert.severity === "CRITICAL",
    wholeHouse: lensBrandId !== null && alertBrandId(alert) === null,
    cared: cared(alert) === 1,
  };
}

const MODULE_ICON = Object.freeze({
  KITCHEN: "clock",
  BAR: "clock",
  TABLES: "table",
  RESERVATIONS: "table",
  WAITLIST: "table",
  BILLS: "cash",
  CASH: "cash",
  INVENTORY: "box",
  SYSTEM: "plug",
});

/** O desenho do quadradinho do aviso, pelo modulo dele. */
export function alertIcon(module) {
  return MODULE_ICON[module] ?? "alert";
}

/** A cor do quadradinho, pela gravidade. */
export function alertTone(severity) {
  if (severity === "CRITICAL") return "crit";
  if (severity === "WARNING") return "warn";
  return "info";
}

/**
 * As frases do cartao "Precisa de voce" (chaves do catalogo + parametros).
 *
 * @param {ReturnType<typeof pickUrgentAlert>} pick
 */
export function needCopy(pick) {
  if (!pick) {
    return {
      state: "clear",
      titleKey: "owner.today.need.clearTitle",
      subKey: "owner.today.need.clearBody",
      params: {},
    };
  }
  if (pick.cared) {
    // Todos os avisos abertos ja tem alguem cuidando: a linha diz isso, em vez
    // de pedir a atencao de quem abriu o app.
    return {
      state: pick.critical ? "critical" : "alert",
      title: pick.alert.title,
      subKey:
        pick.others === 0
          ? "owner.today.need.caredOnly"
          : `owner.today.need.caredMore${pluralSuffix(pick.others)}`,
      params: { count: pick.others },
    };
  }
  const subKey =
    pick.others === 0
      ? "owner.today.need.only"
      : `owner.today.need.more${pluralSuffix(pick.others)}`;
  return {
    state: pick.critical ? "critical" : "alert",
    title: pick.alert.title,
    subKey: pick.wholeHouse ? `${subKey}House` : subKey,
    params: { count: pick.others },
  };
}

/* ---------------------------------------------------------- onde vendeu */

/**
 * "Por canal" com o servidor que separa o pedido interno (S1, 20/11/2026):
 * as cinco linhas do prototipo. O pedido interno vira "Balcao e telefone"
 * (balcao, retirada e entrega lancados no painel) e "Salao" (mesa).
 */
export const OWNER_CHANNEL_SPLIT_ROWS = Object.freeze([
  OWNER_CHANNEL_ROWS[0],
  OWNER_CHANNEL_ROWS[1],
  OWNER_CHANNEL_ROWS[2],
  Object.freeze({ key: "counter", origin: "INTERNAL" }),
  Object.freeze({ key: "dining", origin: "INTERNAL" }),
]);

const hasCents = (line) => typeof line?.revenueCents === "number" && Number.isFinite(line.revenueCents);

/**
 * Da para separar Salao x Balcao? So quando o servidor manda o VALOR por
 * canal (`byChannel[].revenueCents`). Servidor antigo manda so a contagem: a
 * linha unica "Balcao e salao" continua, sem inventar a divisao.
 *
 * Dia sem pedido interno nao traz `byChannel` nenhum; ai vale saber se o
 * servidor e o novo por outro caminho (`serverKnown`: o `sales-pace`, que
 * chegou no MESMO servidor, respondeu).
 *
 * @param {any} report  `GET /reports/channels`
 * @param {boolean} [serverKnown]
 */
export function channelSplitAvailable(report, serverKnown = false) {
  const rows = Array.isArray(report?.channels) ? report.channels : [];
  const lines = rows.flatMap((row) => (Array.isArray(row?.byChannel) ? row.byChannel : []));
  const internal = rows.find((row) => row?.origin === "INTERNAL");
  const internalLines = Array.isArray(internal?.byChannel) ? internal.byChannel : [];
  // Pedido interno com contagem e sem valor: servidor antigo, nao divide.
  if (internalLines.some((line) => !hasCents(line))) return false;
  if (finite(internal?.orders) > 0 && internalLines.length === 0) return false;
  if (lines.some(hasCents)) return true;
  return serverKnown === true;
}

/**
 * "Por canal": sempre as mesmas linhas, na ordem fixa (quatro; cinco com
 * `split`). Linha sem venda diz "Sem venda hoje" e nao recebe participacao.
 * Na divisao, o Balcao e o resto do interno depois do Salao: a soma das
 * linhas fecha no centavo com o total do dia.
 *
 * @param {any} report  `GET /reports/channels`
 * @param {{ split?: boolean }} [options]  `split` = `channelSplitAvailable(...)`
 */
export function channelRows(report, options = {}) {
  const byOrigin = new Map();
  for (const row of Array.isArray(report?.channels) ? report.channels : []) {
    byOrigin.set(row.origin, row);
  }
  const split = options.split === true;
  const internal = byOrigin.get("INTERNAL");
  const dining = (Array.isArray(internal?.byChannel) ? internal.byChannel : []).filter(
    (line) => line?.channel === "DINE_IN",
  );
  const diningCents = Math.min(
    finite(internal?.revenueCents),
    dining.reduce((acc, line) => acc + Math.max(0, finite(line.revenueCents)), 0),
  );
  const diningOrders = Math.min(
    finite(internal?.orders),
    dining.reduce((acc, line) => acc + Math.max(0, finite(line.orders)), 0),
  );
  const layout = split ? OWNER_CHANNEL_SPLIT_ROWS : OWNER_CHANNEL_ROWS;
  const cents = (row) => {
    if (row.key === "dining") return diningCents;
    if (row.key === "counter") return Math.max(0, finite(internal?.revenueCents) - diningCents);
    return finite(byOrigin.get(row.origin)?.revenueCents);
  };
  const orders = (row) => {
    if (row.key === "dining") return diningOrders;
    if (row.key === "counter") return Math.max(0, finite(internal?.orders) - diningOrders);
    return finite(byOrigin.get(row.origin)?.orders);
  };
  const values = layout.map(cents);
  const shares = sharesOf(values);
  const bars = barPercents(values);
  return layout.map((row, index) => ({
    key: row.key,
    origin: row.origin,
    revenueCents: values[index],
    orders: orders(row),
    share: shares[index],
    bar: bars[index],
    empty: values[index] <= 0,
  }));
}

/**
 * "Por marca": as marcas conhecidas (lista da lente) na ordem dela, as que so
 * o relatorio conhece depois, e a loja principal (pedidos sem marca) por
 * ultimo quando vendeu. Logo vem da lista; o relatorio so traz id e nome.
 *
 * @param {any} report  `GET /reports/channels`
 * @param {readonly any[]} brands  `GET /v1/storefront/brands` (pode ser vazia)
 */
export function brandRows(report, brands) {
  const sales = new Map();
  for (const row of Array.isArray(report?.byBrand) ? report.byBrand : []) {
    sales.set(row.brandId, row);
  }
  const rows = [];
  const seen = new Set();
  for (const brand of Array.isArray(brands) ? brands : []) {
    if (!brand?.id || brand.id === OWNER_MAIN_STORE_ID || seen.has(brand.id)) continue;
    const sale = sales.get(brand.id);
    // Marca desligada sem venda hoje nao ocupa linha.
    if (brand.isActive === false && !sale) continue;
    seen.add(brand.id);
    rows.push({
      id: brand.id,
      name: brand.name,
      logoUrl: brand.logoUrl ?? null,
      main: false,
      totalCents: finite(sale?.totalCents),
      orders: finite(sale?.orders),
    });
  }
  for (const sale of sales.values()) {
    if (seen.has(sale.brandId)) continue;
    seen.add(sale.brandId);
    rows.push({
      id: sale.brandId,
      name: sale.name,
      logoUrl: null,
      main: false,
      totalCents: finite(sale.totalCents),
      orders: finite(sale.orders),
    });
  }
  const main = report?.withoutBrand;
  if (main && finite(main.orders) > 0) {
    rows.push({
      id: OWNER_MAIN_STORE_ID,
      name: null,
      logoUrl: null,
      main: true,
      totalCents: finite(main.totalCents),
      orders: finite(main.orders),
    });
  }
  const values = rows.map((row) => row.totalCents);
  const shares = sharesOf(values);
  const bars = barPercents(values);
  return rows.map((row, index) => ({
    ...row,
    share: shares[index],
    bar: bars[index],
    empty: row.totalCents <= 0,
  }));
}

/**
 * O seletor Por canal / Por marca so aparece com a lente em "Todas" e com duas
 * marcas ou mais para comparar.
 */
export function showBrandSplit(lensBrandId, rows) {
  return lensBrandId === null && Array.isArray(rows) && rows.length >= 2;
}

/* ---------------------------------------------------------- mais pedidos */

/**
 * Os mais pedidos por QUANTIDADE (o relatorio vem ordenado por faturamento).
 * Desempate estavel: mais faturamento, depois o nome, depois o id; a lista nao
 * troca de ordem sozinha entre duas leituras iguais.
 *
 * @param {any} report  `GET /reports/products`
 * @param {readonly any[] | null | undefined} products  `GET /products` (foto)
 * @param {number} [limit]
 */
export function topProducts(report, products, limit = 3) {
  const photos = new Map();
  for (const product of Array.isArray(products) ? products : []) {
    if (product?.id) photos.set(product.id, product.imageUrl || null);
  }
  return (Array.isArray(report?.products) ? report.products : [])
    .filter((row) => finite(row.quantitySold) > 0)
    .sort(
      (a, b) =>
        finite(b.quantitySold) - finite(a.quantitySold) ||
        finite(b.revenueCents) - finite(a.revenueCents) ||
        String(a.name).localeCompare(String(b.name), "pt-BR") ||
        String(a.productId).localeCompare(String(b.productId)),
    )
    .slice(0, limit)
    .map((row) => ({
      productId: row.productId,
      name: row.name,
      quantity: finite(row.quantitySold),
      imageUrl: photos.get(row.productId) ?? null,
    }));
}

/**
 * Mesa aberta ainda nao entrou nos produtos: `products` conta o pedido interno
 * pela conta FECHADA e `channels` pela criacao. A comparacao e por QUANTIDADE
 * de itens (dinheiro nao serve: o total do pedido leva taxa de entrega e
 * desconto, que nenhum item carrega).
 */
export function openTablesPending(channelsReport, productsReport) {
  const created = (Array.isArray(channelsReport?.channels) ? channelsReport.channels : [])
    .reduce((sum, row) => sum + finite(row.itemsSold), 0);
  const counted = (Array.isArray(productsReport?.products) ? productsReport.products : [])
    .reduce((sum, row) => sum + finite(row.quantitySold), 0);
  return counted < created;
}

/* ----------------------------------------------------------- monograma */

const SMALL_WORDS = new Set(["a", "as", "o", "os", "e", "de", "da", "das", "do", "dos", "que", "the", "of", "and"]);

/** "Sabor que Vicia" -> "SV"; "Caseritta" -> "C". Marca sem logo ganha isto. */
export function monogram(name) {
  const words = String(name ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const strong = words.filter((word) => !SMALL_WORDS.has(word.toLowerCase()));
  const pick = (strong.length > 0 ? strong : words).slice(0, 2);
  return pick
    .map((word) => Array.from(word)[0] ?? "")
    .join("")
    .toLocaleUpperCase("pt-BR");
}
