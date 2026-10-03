import { formatDateTime } from '@restaurant-os/money-core';
import { t } from '../strings.ts';
import { calendarDayIn } from './next-open.ts';

/**
 * O PEDIDO PARA MAIS TARDE — o que sobrou dele na loja.
 *
 * A LOJA NAO OFERECE MAIS AGENDAMENTO (decisao do dono, 02/10/2026; R3, C9).
 * Sairam o bloco "Quando" do fechamento, os horarios publicados, o
 * "Agendar pedido" da loja fechada e, daqui, tudo o que so servia ao seletor:
 * a conversao da hora de parede em instante (`resolveSchedule`), os limites do
 * campo e as sugestoes de horario. O SERVIDOR continua aceitando
 * `scheduledFor` (nao foi removido nesta onda), e por isso ficam:
 *
 *   - `submittedScheduleProblem` e `scheduleProblemMessage`, que o envio
 *     CONGELADO (`submit`, App.tsx) ainda chama — um comando gravado antes do
 *     corte pode ser reenviado com o horario dentro;
 *   - `scheduledView`/`scheduledLabel`, a frase "Agendado para amanha as
 *     20:30" do pedido agendado que ja existe (faixa de pedido ativo e
 *     acompanhamento).
 *
 * TUDO NO FUSO DA LOJA, nunca no do aparelho: "amanha" calculado no fuso do
 * celular nomeia o dia errado para quem esta viajando.
 */

/** Espelha `SCHEDULE_MIN_LEAD_MIN` do servidor. */
export const SCHEDULE_LEAD_MINUTES = 30;
/** Espelha `SCHEDULE_MAX_LEAD_DAYS` do servidor. */
export const SCHEDULE_HORIZON_DAYS = 7;

const MINUTE_MS = 60_000;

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
  return {
    enabled: settings?.enabled !== false,
    lead: typeof lead === 'number' && Number.isSafeInteger(lead) && lead >= 0 ? lead : SCHEDULE_LEAD_MINUTES,
    days: typeof days === 'number' && Number.isSafeInteger(days) && days > 0 ? days : SCHEDULE_HORIZON_DAYS,
  };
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
  return scheduleProblem({ atMs }, nowMs, settings);
}

export type ScheduleProblem = 'invalid' | 'disabled' | 'tooSoon' | 'tooFar';

/**
 * As duas travas que a tela consegue provar, na ordem em que o servidor as
 * aplica. `null` = nada que esta loja saiba impede o envio; a agenda da filial
 * continua sendo a última palavra.
 */
export function scheduleProblem(
  choice: { atMs: number } | null,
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
 * Mesma régua de `next-open.ts` (e a mesma função de calendário, desde a R3):
 * "hoje" e "amanhã" são calculados NO FUSO DA LOJA, porque às 23h de quinta em
 * Sorocaba um celular em Lisboa já está na sexta — e "amanhã às 20:00" no fuso
 * errado marca o dia errado.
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
