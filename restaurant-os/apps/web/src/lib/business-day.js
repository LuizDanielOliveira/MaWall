/**
 * O INICIO DO DIA NO FUSO DA FILIAL, e nao no do aparelho.
 *
 * Contas e Pedidos definiam "hoje" com `setHours(0, 0, 0, 0)`, cada um por
 * conta propria, no fuso do APARELHO: dois operadores no mesmo turno, com
 * tablets em fusos diferentes, viam "hoje" diferente; e um tablet configurado
 * errado cortava o dia da filial no lugar errado. O fuso da filial ja viaja
 * na regionalizacao (`configureFormatting`) — e a mesma regua que formata a
 * hora nas duas telas.
 *
 * O que este modulo NAO decide: se o dia comercial comeca a meia-noite ou no
 * turno. Isso e regra de produto, e continua registrada como aberta.
 */

const PARTS = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
};

function wallClock(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, ...PARTS }).formatToParts(date);
  const read = (type) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour") % 24,
    minute: read("minute"),
    second: read("second"),
  };
}

/**
 * O instante (UTC) em que comeca o dia civil de `now` no fuso dado.
 * Fuso invalido ou ausente cai no fuso do aparelho — nunca lanca no meio de
 * uma tela de dinheiro.
 * @param {Date} now
 * @param {string | undefined} timeZone
 * @returns {Date}
 */
export function startOfDayInTimeZone(now, timeZone) {
  if (!timeZone) {
    const local = new Date(now);
    local.setHours(0, 0, 0, 0);
    return local;
  }
  let wall;
  try {
    wall = wallClock(now, timeZone);
  } catch {
    const local = new Date(now);
    local.setHours(0, 0, 0, 0);
    return local;
  }
  // O relogio de parede lido como UTC menos o instante real = deslocamento do
  // fuso neste momento. A meia-noite de parede menos esse deslocamento e a
  // meia-noite real — e uma segunda passada corrige a virada de horario de
  // verao entre o instante e a meia-noite.
  const wallAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const offsetMs = wallAsUtc - now.getTime();
  const midnightWall = Date.UTC(wall.year, wall.month - 1, wall.day, 0, 0, 0);
  let candidate = new Date(midnightWall - offsetMs);
  const check = wallClock(candidate, timeZone);
  if (check.hour !== 0 || check.minute !== 0 || check.day !== wall.day) {
    const checkAsUtc = Date.UTC(check.year, check.month - 1, check.day, check.hour, check.minute, check.second);
    candidate = new Date(candidate.getTime() - (checkAsUtc - midnightWall));
  }
  return candidate;
}

/**
 * O `from` de um periodo de lista ("today", "24h", "7d") como ISO, no fuso
 * da filial para "today". Uma funcao so para Contas e Pedidos.
 * @param {"today" | "24h" | "7d"} period
 * @param {{ now?: Date, timeZone?: string }} [options]
 * @returns {{ from: string }}
 */
export function periodRangeFrom(period, options = {}) {
  const now = options.now ?? new Date();
  if (period === "today") {
    return { from: startOfDayInTimeZone(now, options.timeZone).toISOString() };
  }
  const hours = period === "24h" ? 24 : 7 * 24;
  return { from: new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString() };
}
