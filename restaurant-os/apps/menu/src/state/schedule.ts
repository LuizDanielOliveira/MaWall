import { formatDateTime } from '@restaurant-os/money-core';
import { t } from '../strings.ts';

/**
 * O PEDIDO PARA MAIS TARDE — e as travas que esta tela consegue PROVAR.
 *
 * O servidor aceita `scheduledFor` (ISO com fuso) há meses e a loja nunca
 * ofereceu. Três regras decidem lá: antecedência mínima, teto de dias e a
 * AGENDA da filial. As duas primeiras vêm da configuração pública e cabem aqui — quem
 * escolhe "daqui a dez minutos" precisa descobrir isso antes de preencher o
 * formulário inteiro. As janelas publicadas ajudam o seletor, mas exceções e
 * mudanças posteriores ainda dependem do servidor. O pré-envio recebe a
 * configuração e o relógio frescos; a agenda da filial tem a palavra final.
 *
 * TUDO NO FUSO DA LOJA, nunca no do aparelho. O cliente pode estar viajando ou
 * com o relógio errado: "sábado às 20h" digitado em Lisboa vale para a cozinha
 * em Sorocaba, e converter pelo fuso do celular mandaria o pedido para quatro
 * horas antes do que a pessoa escolheu.
 *
 * Puro de propósito, como `next-open.ts`: recebe o relógio como argumento e
 * devolve dados. É o que deixa o piso, o teto e a virada de calendário com
 * teste de verdade em vez de "parece certo na tela".
 */

/** Espelha `SCHEDULE_MIN_LEAD_MIN` do servidor. */
export const SCHEDULE_LEAD_MINUTES = 30;
/** Espelha `SCHEDULE_MAX_LEAD_DAYS` do servidor. */
export const SCHEDULE_HORIZON_DAYS = 7;

const MINUTE_MS = 60_000;
/**
 * O passo do horário SUGERIDO quando o cliente toca em "Agendar".
 *
 * Nada valida contra ele — é só a primeira sugestão. "20:15" convida a
 * escolher; "20:07", que é o piso corrido, parece defeito de arredondamento.
 */
const SUGGESTION_STEP_MINUTES = 15;

/** Optional v5 public configuration; missing fields retain the legacy policy. */
export type ScheduleSettings = {
  enabled?: boolean;
  minLeadMinutes?: number;
  maxDays?: number;
  slotMinutes?: number;
} | null;

function schedulePolicy(settings?: ScheduleSettings) {
  const lead = settings?.minLeadMinutes;
  const days = settings?.maxDays;
  const step = settings?.slotMinutes;
  return {
    enabled: settings?.enabled !== false,
    lead: typeof lead === 'number' && Number.isSafeInteger(lead) && lead >= 0 ? lead : SCHEDULE_LEAD_MINUTES,
    days: typeof days === 'number' && Number.isSafeInteger(days) && days > 0 ? days : SCHEDULE_HORIZON_DAYS,
    step: typeof step === 'number' && Number.isSafeInteger(step) && step > 0 ? step : SUGGESTION_STEP_MINUTES,
  };
}

/** O formato exato que `<input type="datetime-local">` lê e escreve. */
const LOCAL_INPUT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** A hora de parede de um instante NO FUSO dado, no formato do input. */
function wallClockIn(timeZone: string, atMs: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    // `hour12: false` ainda devolve "24" para a meia-noite em parte dos ICU;
    // h23 é o único ciclo que nunca produz uma hora que o input recusa.
    hourCycle: 'h23',
  }).formatToParts(atMs);
  const piece = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${piece('year')}-${piece('month')}-${piece('day')}T${piece('hour')}:${piece('minute')}`;
}

/** "-03:00" — o deslocamento do fuso da loja NAQUELE instante. */
function offsetIn(timeZone: string, atMs: number): string | null {
  const name = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'longOffset',
  })
    .formatToParts(atMs)
    .find((part) => part.type === 'timeZoneName')?.value;
  if (!name) return null;
  // O próprio UTC se apresenta como "GMT", sem número nenhum.
  if (name === 'GMT') return '+00:00';
  const match = /^GMT([+-])(\d{2}):?(\d{2})$/.exec(name);
  return match ? `${match[1]}${match[2]}:${match[3]}` : null;
}

/** A data-calendário no fuso da loja, comparável por igualdade. */
function calendarDayIn(timeZone: string, atMs: number): string {
  return wallClockIn(timeZone, atMs).slice(0, 10);
}

/** O horário escolhido, já resolvido para um instante e para o corpo do POST. */
export type ScheduleChoice = {
  /** ISO 8601 COM fuso — o formato que o DTO público exige. */
  iso: string;
  atMs: number;
};

/**
 * A hora de parede escolhida vira instante — pelo relógio da LOJA.
 *
 * A segunda passada existe por causa do horário de verão: o primeiro palpite
 * usa o deslocamento de um instante que pode estar do outro lado da virada, e
 * aplicá-lo cegamente erraria a escolha em uma hora inteira. Na virada em que a
 * hora escolhida não existe, as duas passadas divergem e a última vence — o
 * servidor ainda confere contra a agenda, que é quem decide de verdade.
 */
export function resolveSchedule(
  local: string,
  timeZone: string,
): ScheduleChoice | null {
  if (!LOCAL_INPUT.test(local)) return null;
  const naive = Date.parse(`${local}:00Z`);
  if (!Number.isFinite(naive)) return null;
  let offset = offsetIn(timeZone, naive);
  if (!offset) return null;
  let atMs = Date.parse(`${local}:00${offset}`);
  if (!Number.isFinite(atMs)) return null;
  const settled = offsetIn(timeZone, atMs);
  if (settled && settled !== offset) {
    const corrected = Date.parse(`${local}:00${settled}`);
    if (Number.isFinite(corrected)) {
      offset = settled;
      atMs = corrected;
    }
  }
  // Dates normalized by Date.parse and nonexistent DST wall times are not
  // what the customer selected. Never silently move their order to another hour.
  if (wallClockIn(timeZone, atMs) !== local) return null;
  return { iso: `${local}:00${offset}`, atMs };
}

/** Final preflight uses the fresh server clock, not the device's wall clock. */
export function submittedScheduleProblem(
  scheduledFor: string | null,
  serverNow: string,
  settings?: ScheduleSettings,
): ScheduleProblem | null {
  if (scheduledFor === null) return null;
  const atMs = Date.parse(scheduledFor);
  const nowMs = Date.parse(serverNow);
  if (!Number.isFinite(atMs) || !Number.isFinite(nowMs)) return 'invalid';
  return scheduleProblem({ iso: scheduledFor, atMs }, nowMs, settings);
}

export type ScheduleProblem = 'invalid' | 'disabled' | 'tooSoon' | 'tooFar';

/**
 * As duas travas que a tela consegue provar, na ordem em que o servidor as
 * aplica. `null` = nada que esta loja saiba impede o envio; a agenda da filial
 * continua sendo a última palavra.
 */
export function scheduleProblem(
  choice: ScheduleChoice | null,
  nowMs: number,
  settings?: ScheduleSettings,
): ScheduleProblem | null {
  const policy = schedulePolicy(settings);
  if (!policy.enabled) return 'disabled';
  if (!choice || !Number.isFinite(choice.atMs) || !Number.isFinite(nowMs)) return 'invalid';
  const minutes = (choice.atMs - nowMs) / MINUTE_MS;
  if (minutes < policy.lead) return 'tooSoon';
  if (minutes > policy.days * 24 * 60) return 'tooFar';
  return null;
}

/** A frase da recusa que a própria tela mediu. */
export function scheduleProblemMessage(problem: ScheduleProblem, settings?: ScheduleSettings): string {
  const policy = schedulePolicy(settings);
  if (problem === 'disabled') return t.schedule.disabled;
  if (problem === 'tooSoon') {
    return t.schedule.tooSoon(policy.lead);
  }
  if (problem === 'tooFar') return t.schedule.tooFar(policy.days);
  return t.schedule.invalid;
}

/**
 * Os limites do seletor, em hora de parede da loja.
 *
 * O navegador recusa sozinho o que está fora deles — é a trava mais barata que
 * existe, e ela não substitui `scheduleProblem`: `min`/`max` são atributos, e
 * atributo contornado nunca pode ser a única guarda.
 */
export function scheduleBounds(
  nowMs: number,
  timeZone: string,
  settings?: ScheduleSettings,
): { min: string; max: string } {
  const policy = schedulePolicy(settings);
  return {
    min: wallClockIn(timeZone, Math.ceil((nowMs + policy.lead * MINUTE_MS) / MINUTE_MS) * MINUTE_MS),
    max: wallClockIn(
      timeZone,
      nowMs + policy.days * 24 * 60 * MINUTE_MS,
    ),
  };
}

/** O primeiro horário oferecido: o piso, arredondado para cima. */
export function suggestedSchedule(nowMs: number, timeZone: string, settings?: ScheduleSettings): string {
  const policy = schedulePolicy(settings);
  const floor = nowMs + policy.lead * MINUTE_MS;
  const step = policy.step * MINUTE_MS;
  return wallClockIn(timeZone, Math.ceil(floor / step) * step);
}

/**
 * A SUGESTÃO DE QUEM CHEGOU COM A LOJA FECHADA (29/08/2026).
 *
 * `suggestedSchedule` oferece "daqui a meia hora", que é a resposta certa para
 * quem está com a loja aberta e a PIOR possível para quem abriu o link à uma da
 * manhã: 01:30 é justamente o horário que o servidor vai recusar, e a pessoa
 * levaria a recusa depois de preencher o formulário inteiro.
 *
 * `nextOpenAt` é o instante em que a loja volta a receber — o MESMO campo que o
 * cartão de loja fechada já usa para dizer "Abre novamente amanhã às 18:00", e
 * ele já vem no payload de `GET /status`. Reusá-lo aqui não inventa contrato
 * nenhum: a sugestão passa a ser a primeira hora em que a agenda aceita.
 *
 * AS DUAS GUARDAS, e as duas importam:
 *
 *   - abertura no PASSADO (relógio do aparelho adiantado, ou um `nextOpenAt`
 *     velho de um `/status` que não revalidou) cai no piso normal — sugerir uma
 *     hora que já passou é o defeito que esta função existe para evitar;
 *   - abertura além do TETO de dias cai no piso normal também: uma loja que só
 *     reabre daqui a três semanas não tem horário agendável nenhum, e o campo
 *     precisa nascer com um valor que o `min`/`max` do navegador aceite.
 *
 * A sugestão continua sendo só uma sugestão: `scheduleProblem` mede de novo no
 * envio, e o servidor tem a palavra final contra a agenda de verdade.
 */
export function suggestedScheduleFromOpening(
  nowMs: number,
  timeZone: string,
  nextOpenAt: string | null,
  settings?: ScheduleSettings,
): string {
  const policy = schedulePolicy(settings);
  if (nextOpenAt) {
    const openMs = Date.parse(nextOpenAt);
    const floor = nowMs + policy.lead * MINUTE_MS;
    const ceiling = nowMs + policy.days * 24 * 60 * MINUTE_MS;
    if (Number.isFinite(openMs) && openMs >= floor && openMs <= ceiling) {
      return wallClockIn(timeZone, openMs);
    }
  }
  return suggestedSchedule(nowMs, timeZone, settings);
}

export type ScheduledView = {
  kind: 'today' | 'tomorrow' | 'other';
  /** "20:00" no fuso da loja. */
  time: string;
  /** "hoje", "amanhã" ou "sexta-feira, 29/08" — a peça do meio da frase. */
  day: string;
};

/**
 * O agendamento como a CONFIRMAÇÃO precisa dizê-lo.
 *
 * Mesma régua de `next-open.ts`: "hoje" e "amanhã" são calculados NO FUSO DA
 * LOJA, porque às 23h de quinta em Sorocaba um celular em Lisboa já está na
 * sexta — e "amanhã às 20:00" no fuso errado marca o dia errado.
 */
export function scheduledView(
  scheduledFor: string,
  nowMs: number,
  locale: string,
  timeZone: string,
): ScheduledView | null {
  const atMs = Date.parse(scheduledFor);
  if (!Number.isFinite(atMs)) return null;
  const options = { locale, timeZone };
  const time = formatDateTime(new Date(atMs), options, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const today = calendarDayIn(timeZone, nowMs);
  const day = calendarDayIn(timeZone, atMs);
  const tomorrow = calendarDayIn(timeZone, nowMs + 24 * 60 * MINUTE_MS);
  if (day === today) return { kind: 'today', time, day: t.schedule.dayToday };
  if (day === tomorrow) {
    return { kind: 'tomorrow', time, day: t.schedule.dayTomorrow };
  }
  // Fora da dupla hoje/amanhã o dia da semana sozinho é ambíguo numa janela de
  // sete dias: a data ao lado é o que separa "esta sexta" da seguinte.
  return {
    kind: 'other',
    time,
    day: formatDateTime(new Date(atMs), options, {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
    }),
  };
}

/** "hoje às 20:00" — o agendamento em uma linha, para dentro de uma frase. */
export function scheduledLabel(
  scheduledFor: string,
  nowMs: number,
  locale: string,
  timeZone: string,
): string | null {
  const view = scheduledView(scheduledFor, nowMs, locale, timeZone);
  return view ? t.schedule.when(view.day, view.time) : null;
}
