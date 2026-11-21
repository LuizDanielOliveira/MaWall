/**
 * A aba RELATORIOS do app do dono, em contas puras.
 *
 * O que a tela decide (o intervalo de datas de cada periodo, como as barras do
 * `sales-pace` casam com as do periodo anterior, quais rotulos cabem no eixo,
 * como os metodos de pagamento viram linhas, quando existe margem) mora aqui,
 * sem React e sem rede: o contrato e testavel com `node --test` e a tela so
 * desenha.
 *
 * Os numeros chegam do servidor ja calculados. Este modelo NAO refaz conta de
 * venda: so casa, recorta e distribui para a tela.
 */

export const OWNER_REPORT_PERIODS = Object.freeze(["today", "7d", "30d"]);

const PERIOD_DAYS = Object.freeze({ today: 1, "7d": 7, "30d": 30 });

const finite = (value) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/** O periodo guardado (ou qualquer lixo) vira um periodo valido; padrao "7d", como no prototipo. */
export function normalizePeriod(value) {
  return OWNER_REPORT_PERIODS.includes(value) ? value : "7d";
}

/* ------------------------------------------------------------------ datas */

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * `AAAA-MM-DD` mais `delta` dias, pela conta do CALENDARIO (sem fuso nem
 * horario de verao: o dia ja e o da filial). `null` para entrada invalida.
 */
export function shiftDay(day, delta) {
  const match = DAY_PATTERN.exec(String(day ?? ""));
  if (!match || !Number.isInteger(delta)) return null;
  const at = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(at.getTime()) || at.getUTCDate() !== Number(match[3])) return null;
  at.setUTCDate(at.getUTCDate() + delta);
  const pad = (value) => String(value).padStart(2, "0");
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

/**
 * O intervalo `from..to` (inclusive) de um periodo que TERMINA HOJE, no dia da
 * filial: "Hoje" e so hoje; "7 dias" e hoje e os 6 antes. E o mesmo recorte de
 * `current` no `sales-pace`.
 *
 * @param {string} today  `AAAA-MM-DD` da filial (`useBranchDay()`)
 * @param {"today"|"7d"|"30d"} period
 */
export function periodRange(today, period) {
  const days = PERIOD_DAYS[normalizePeriod(period)];
  const from = shiftDay(today, -(days - 1));
  if (from === null) return null;
  return { from, to: today };
}

/** Hora LOCAL (0-23) de um instante no fuso da filial; `null` se nao der para ler. */
export function localHour(iso, timeZone) {
  const at = new Date(iso);
  if (typeof iso !== "string" || Number.isNaN(at.getTime())) return null;
  try {
    const text = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      hourCycle: "h23",
    }).format(at);
    const hour = Number.parseInt(text, 10);
    return Number.isInteger(hour) ? hour % 24 : null;
  } catch {
    return null;
  }
}

/**
 * O dia LOCAL de um instante para a tela: dia da semana curto ("sex", sem o
 * ponto que o `Intl` poe), longo ("sexta-feira") e a data ("14/11").
 */
export function localDayParts(iso, timeZone, locale) {
  const at = new Date(iso);
  if (typeof iso !== "string" || Number.isNaN(at.getTime())) return null;
  try {
    const format = (options) => new Intl.DateTimeFormat(locale, { timeZone, ...options }).format(at);
    return {
      weekdayShort: format({ weekday: "short" }).replace(/\.$/, ""),
      weekdayLong: format({ weekday: "long" }),
      date: format({ day: "2-digit", month: "2-digit" }),
    };
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------- barras */

/**
 * As barras do periodo, cada uma com a MARCA do periodo anterior.
 *
 *  - Dia (`7d`/`30d`): a barra `i` casa com o balde `i` do anterior (o mesmo
 *    dia da semana, N dias antes). A ultima barra e hoje, em andamento.
 *  - Hora (`today`): casa pela HORA LOCAL (a mesma hora do dia comparado). O
 *    servidor manda hoje so ate a hora de agora; as horas seguintes em que o dia
 *    comparado vendeu entram como "ainda nao chegou" (`cents: null`), para a
 *    marca mostrar o que vem pela frente.
 *  - Balde sem venda fica na lista com zero: um dia parado aparece parado.
 *
 * `max` e a escala comum de barras e marcas (nunca zero).
 *
 * @param {any} pace  resposta de `GET /reports/sales-pace`
 */
export function paceBars(pace) {
  const kind = pace?.bucket === "hour" ? "hour" : "day";
  const timeZone = pace?.timeZone;
  const current = Array.isArray(pace?.current?.buckets) ? pace.current.buckets : [];
  const previous = Array.isArray(pace?.previous?.buckets) ? pace.previous.buckets : [];
  const bars = [];

  if (kind === "day") {
    current.forEach((bucket, index) => {
      const before = previous[index] ?? null;
      bars.push({
        start: bucket.start,
        hour: null,
        cents: finite(bucket.revenueCents),
        orders: finite(bucket.orders),
        prevCents: before ? finite(before.revenueCents) : null,
        prevStart: before ? before.start : null,
        live: index === current.length - 1,
        future: false,
      });
    });
  } else {
    const byHour = new Map();
    for (const bucket of previous) {
      const hour = localHour(bucket.start, timeZone);
      // Dia de troca de horario repete uma hora: soma as duas no mesmo traco.
      if (hour === null) continue;
      const seen = byHour.get(hour);
      byHour.set(hour, {
        start: seen ? seen.start : bucket.start,
        cents: (seen ? seen.cents : 0) + finite(bucket.revenueCents),
      });
    }
    const hours = current
      .map((bucket) => ({ bucket, hour: localHour(bucket.start, timeZone) }))
      .filter((item) => item.hour !== null);
    hours.forEach(({ bucket, hour }, index) => {
      const before = byHour.get(hour) ?? null;
      bars.push({
        start: bucket.start,
        hour,
        cents: finite(bucket.revenueCents),
        orders: finite(bucket.orders),
        prevCents: before ? before.cents : null,
        prevStart: before ? before.start : null,
        live: index === hours.length - 1,
        future: false,
      });
    });
    const lastHour = hours.length > 0 ? hours[hours.length - 1].hour : null;
    if (lastHour !== null) {
      const ahead = [...byHour.entries()]
        .filter(([hour, slot]) => hour > lastHour && slot.cents > 0)
        .map(([hour]) => hour);
      const until = ahead.length > 0 ? Math.max(...ahead) : lastHour;
      for (let hour = lastHour + 1; hour <= until; hour += 1) {
        const before = byHour.get(hour) ?? null;
        bars.push({
          start: before ? before.start : null,
          hour,
          cents: null,
          orders: null,
          prevCents: before ? before.cents : null,
          prevStart: before ? before.start : null,
          live: false,
          future: true,
        });
      }
    }
  }

  const max = Math.max(
    1,
    ...bars.map((bar) => finite(bar.cents)),
    ...bars.map((bar) => finite(bar.prevCents)),
  );
  return {
    kind,
    bars: bars.map((bar) => ({
      ...bar,
      height: bar.cents === null ? 0 : (finite(bar.cents) / max) * 100,
      mark: bar.prevCents === null ? null : (finite(bar.prevCents) / max) * 100,
    })),
    max,
    /** Nada vendido nos dois lados: a tela mostra o vazio honesto, nao barras mortas. */
    empty: bars.every((bar) => finite(bar.cents) <= 0 && finite(bar.prevCents) <= 0),
  };
}

/**
 * Os rotulos do eixo que CABEM: poucos e legiveis.
 *
 *  - ate 7 barras: todas;
 *  - mais que isso, por dia: de 7 em 7 contando de HOJE para tras (o mesmo dia
 *    da semana em todos), no maximo 5;
 *  - por hora: de `passo` em `passo` a partir da primeira, no maximo 6.
 *
 * `align` diz como o texto se encosta na coluna: a primeira na borda esquerda,
 * a ultima na direita, as do meio centradas (um rotulo mais largo que a coluna
 * nunca vaza da tela).
 *
 * @returns {{ index: number, align: "start"|"center"|"end" }[]}
 */
export function axisTicks(count, kind) {
  const n = Math.max(0, Math.floor(finite(count)));
  if (n === 0) return [];
  let indexes;
  if (n <= 7) {
    indexes = Array.from({ length: n }, (_, index) => index);
  } else if (kind === "day") {
    indexes = [];
    for (let index = n - 1; index >= 0 && indexes.length < 5; index -= 7) indexes.unshift(index);
  } else {
    const step = Math.ceil(n / 6);
    indexes = [];
    for (let index = 0; index < n; index += step) indexes.push(index);
  }
  const spread = n > 7;
  return indexes.map((index) => ({
    index,
    align: !spread ? "center" : index <= 1 ? "start" : index >= n - 2 ? "end" : "center",
  }));
}

/* ---------------------------------------------------------------- numeros */

/** Ticket medio do periodo em centavos; sem pedido nao ha media (null). */
export function periodTicketCents(report) {
  const orders = finite(report?.totals?.orders);
  if (orders <= 0) return null;
  return Math.round(finite(report?.totals?.revenueCents) / orders);
}

/**
 * Margem inteira em %: a soma de `marginCents` dos canais sobre a receita.
 * Sem BASE nao ha margem (`null`): sem receita, ou sem nenhum custo conhecido
 * (sem ficha tecnica o servidor da custo zero, e "100%" seria mentira).
 */
export function marginPercent(report) {
  const channels = Array.isArray(report?.channels) ? report.channels : [];
  const revenue = channels.reduce((sum, row) => sum + finite(row.revenueCents), 0);
  const cost = channels.reduce((sum, row) => sum + finite(row.costCents), 0);
  if (revenue <= 0 || cost <= 0) return null;
  const margin = channels.reduce((sum, row) => sum + finite(row.marginCents), 0);
  return Math.round((margin / revenue) * 100);
}

/** Minutos medios de preparo, inteiros; `null` sem amostra. */
export function prepMinutes(production) {
  const value = production?.summary?.avgPrepMinutes;
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
}

/** Atrasados: `null` quando o servidor ainda nao manda o campo (a celula some). */
export function lateTickets(production) {
  const value = production?.summary?.lateTickets;
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
}

/* ---------------------------------------------------------- mais vendidos */

/**
 * Os mais vendidos do periodo por QUANTIDADE, com o faturamento e a foto.
 * Desempate estavel: faturamento, nome, id.
 */
export function bestSellers(report, products, limit = 5) {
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
      revenueCents: finite(row.revenueCents),
      imageUrl: photos.get(row.productId) ?? null,
    }));
}

/* ------------------------------------------------------ formas de pagamento */

/**
 * Os metodos do servidor (`PaymentMethod`) agrupados como o dono fala: Pix e
 * Pix online sao "Pix"; maquininha antiga e nova sao "Credito"/"Debito".
 */
const PAYMENT_GROUP = Object.freeze({
  PIX_EXTERNAL: "pix",
  PIX_ONLINE: "pix",
  CREDIT_MACHINE: "credit",
  CARD_TERMINAL_CREDIT: "credit",
  DEBIT_MACHINE: "debit",
  CARD_TERMINAL_DEBIT: "debit",
  CARD_ONLINE: "cardOnline",
  CASH: "cash",
  CHANNEL_PREPAID: "channel",
  VOUCHER: "voucher",
  COURTESY: "courtesy",
});

export function paymentGroup(method) {
  return PAYMENT_GROUP[method] ?? "other";
}

/**
 * As linhas de "Formas de pagamento": um grupo por linha, do maior valor para
 * o menor. Valor LIQUIDO de estorno (pode ser negativo: estorno de venda de
 * outro periodo); a participacao e a barra so contam o que e positivo.
 */
export function paymentRows(report) {
  const groups = new Map();
  for (const row of Array.isArray(report?.methods) ? report.methods : []) {
    const key = paymentGroup(row?.method);
    const seen = groups.get(key) ?? { key, cents: 0, count: 0 };
    seen.cents += finite(row.amountCents);
    seen.count += finite(row.count);
    groups.set(key, seen);
  }
  const rows = [...groups.values()]
    .filter((row) => row.cents !== 0 || row.count > 0)
    .sort((a, b) => b.cents - a.cents || a.key.localeCompare(b.key));
  const positive = rows.map((row) => Math.max(0, row.cents));
  const total = positive.reduce((sum, value) => sum + value, 0);
  const max = Math.max(0, ...positive);
  // Participacao inteira que soma 100 (maior resto), so entre os positivos.
  const raw = positive.map((value) => (total > 0 ? (value / total) * 100 : 0));
  const share = raw.map(Math.floor);
  let rest = total > 0 ? 100 - share.reduce((sum, value) => sum + value, 0) : 0;
  raw
    .map((value, index) => ({ index, remainder: value - share[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index)
    .forEach(({ index }) => {
      if (rest > 0 && positive[index] > 0) {
        share[index] += 1;
        rest -= 1;
      }
    });
  return rows.map((row, index) => ({
    ...row,
    share: share[index],
    bar: max > 0 ? (positive[index] / max) * 100 : 0,
    empty: row.cents <= 0,
  }));
}

/* ------------------------------------------------- o que cada bloco mostra */

/**
 * O QUE UM BLOCO MOSTRA, dado o estado da leitura dele. Regra da aba: dado de
 * placeholder (`keepPreviousData`: o periodo ou a marca ANTERIOR) NUNCA e
 * mostrado como atual.
 *
 *  - `ready`: o dado e DESTA leitura (nao e placeholder e casa com o pedido).
 *    Uma renovacao que falhou nao apaga o dado proprio: segue `ready`.
 *  - `error`: nao ha dado proprio e a leitura falhou ("Tentar de novo").
 *  - `updating`: so ha o dado anterior (outro periodo ou marca) e a leitura
 *    nova ainda corre; o bloco fica visivelmente "atualizando", sem numero
 *    do outro periodo como se fosse este.
 *  - `loading`: nada ainda.
 *
 * @param {{ hasData: boolean, placeholder?: boolean, matches?: boolean, isError?: boolean }} state
 *   `matches`: o dado responde ao pedido de agora (mesmo periodo/intervalo).
 * @returns {"ready"|"error"|"updating"|"loading"}
 */
export function blockView(state) {
  const hasData = state?.hasData === true;
  const own = hasData && state.placeholder !== true && state.matches !== false;
  if (own) return "ready";
  if (state?.isError === true) return "error";
  if (hasData) return "updating";
  return "loading";
}

/** A resposta de `sales-pace` e do periodo pedido? */
export function paceMatches(pace, period) {
  return Boolean(pace) && pace.period === period;
}

/** A resposta de um relatorio (`period: {from, to}`) e do intervalo pedido? */
export function rangeMatches(report, range) {
  return Boolean(report && range) && report.period?.from === range.from && report.period?.to === range.to;
}
