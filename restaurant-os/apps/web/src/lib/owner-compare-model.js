/**
 * A FRASE DE COMPARACAO DO APP DO DONO ("10% acima da sexta passada"), pura e
 * UMA SO para a aba Hoje e a aba Relatorios: o mesmo par de numeros nunca pode
 * virar "+12%" numa tela e "11,6%" na outra.
 *
 * Entra a resposta de `GET /reports/sales-pace` (`owner/api/pace-api.ts`).
 * O periodo em andamento e comparado com o anterior CORTADO NO MESMO HORARIO
 * (`previous.totalUntilSameTimeCents`), nunca com o anterior inteiro: as 20h,
 * "hoje" contra a sexta passada inteira daria sempre "abaixo".
 *
 * Sai a CHAVE do texto (ramo `owner.compare` do par comum) e a chave da
 * referencia; quem desenha faz:
 *
 *   const c = paceCompare(pace, { withTime: true });
 *   if (c.key) t(c.key, { percent: c.percent, ref: t(c.refKey, c.refParams) });
 *
 * A referencia tem duas familias porque o portugues muda a preposicao e o
 * genero com o dia: `of` ("da sexta passada", "do sabado passado", "dos 7 dias
 * anteriores") para acima/abaixo/igual, e `in` ("na sexta passada", "nos 7
 * dias anteriores") para "nada vendido ...".
 */

const WEEKDAY_INDEX = Object.freeze({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 });
const WEEKDAY_KEYS = Object.freeze(["sun", "mon", "tue", "wed", "thu", "fri", "sat"]);
const PERIOD_DAYS = Object.freeze({ "7d": 7, "30d": 30 });

/** Dia da semana LOCAL (0 = domingo) de um instante, no fuso da filial; `null` se nao der para ler. */
export function localWeekday(iso, timeZone) {
  const at = new Date(iso);
  if (typeof iso !== "string" || Number.isNaN(at.getTime())) return null;
  try {
    const short = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone }).format(at);
    const index = WEEKDAY_INDEX[short];
    return typeof index === "number" ? index : null;
  } catch {
    // Fuso desconhecido do aparelho: melhor "da semana passada" que um dia errado.
    return null;
  }
}

/**
 * Variacao inteira, em %, de `currentCents` sobre `previousCents`.
 * `null` quando nao existe base (anterior zero ou numero invalido).
 */
export function comparePercent(currentCents, previousCents) {
  if (!Number.isFinite(currentCents) || !Number.isFinite(previousCents)) return null;
  if (previousCents <= 0) return null;
  return Math.round(((currentCents - previousCents) / previousCents) * 100);
}

function reference(family, period, referenceStart, timeZone) {
  const days = PERIOD_DAYS[period];
  if (days) return { refKey: `owner.compare.${family}.days`, refParams: { count: days } };
  const weekday = localWeekday(referenceStart, timeZone);
  if (weekday === null) return { refKey: `owner.compare.${family}.lastWeek`, refParams: {} };
  return { refKey: `owner.compare.${family}.${WEEKDAY_KEYS[weekday]}`, refParams: {} };
}

/**
 * @param {{ period: "today"|"7d"|"30d", currentCents: number, previousCents: number,
 *   referenceStart?: string|null, timeZone?: string, withTime?: boolean }} input
 *   `withTime` acrescenta "ate esta hora" a frase (o periodo ainda esta correndo).
 */
export function compareCopy(input) {
  const { period, currentCents, previousCents, referenceStart = null, timeZone, withTime = false } = input;
  const suffix = withTime ? "Now" : "";
  const current = Number.isFinite(currentCents) ? currentCents : 0;
  const previous = Number.isFinite(previousCents) ? previousCents : 0;

  if (current <= 0 && previous <= 0) {
    // Nada dos dois lados: nao ha o que comparar, e a tela nao inventa frase.
    return { kind: "none", percent: null, key: null, refKey: null, refParams: {} };
  }
  if (previous <= 0) {
    return {
      kind: "fresh",
      percent: null,
      key: `owner.compare.fresh${suffix}`,
      ...reference("in", period, referenceStart, timeZone),
    };
  }
  const percent = comparePercent(current, previous);
  const kind = percent === 0 ? "equal" : percent > 0 ? "up" : "down";
  return {
    kind,
    percent: Math.abs(percent),
    key: `owner.compare.${kind}${suffix}`,
    ...reference("of", period, referenceStart, timeZone),
  };
}

/**
 * A comparacao de uma resposta de `sales-pace`: o periodo de agora contra o
 * anterior ATE O MESMO HORARIO. `withTime` vem ligado por padrao porque todo
 * periodo do `sales-pace` termina agora.
 */
export function paceCompare(pace, options = {}) {
  if (!pace || !pace.current || !pace.previous) {
    return { kind: "none", percent: null, key: null, refKey: null, refParams: {} };
  }
  const first = Array.isArray(pace.previous.buckets) ? pace.previous.buckets[0] : null;
  return compareCopy({
    period: pace.period,
    currentCents: pace.current.totalCents,
    previousCents: pace.previous.totalUntilSameTimeCents,
    referenceStart: first ? first.start : null,
    timeZone: pace.timeZone,
    withTime: options.withTime !== false,
  });
}
