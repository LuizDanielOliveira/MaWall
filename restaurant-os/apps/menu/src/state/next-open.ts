import { formatDateTime } from '@restaurant-os/money-core';

/**
 * O "QUANDO ABRE" DO CARTÃO FECHADO.
 *
 * A loja fechada respondia com uma linha corrida ("Abre novamente em
 * sexta-feira, 23:50") que obrigava o cliente a fazer duas contas de cabeça:
 * que dia é hoje, e quanto falta. As duas contas são NOSSAS:
 *
 *   - `kind` diz se a abertura é HOJE, AMANHÃ ou noutro dia — comparando
 *     datas-calendário NO FUSO DA LOJA, nunca no do aparelho: às 23h de
 *     quinta em Sorocaba, um celular em Lisboa já está na sexta, e "hoje"
 *     calculado no fuso errado promete a abertura do dia errado.
 *   - `countdown` é o quanto falta, já em prosa ("2 h 15 min") — e só existe
 *     quando falta MENOS DE 12 HORAS. "em 96 h" não é uma espera, é uma data
 *     disfarçada de número; acima da régua o dia+hora dizem melhor.
 *
 * Puro de propósito: recebe o relógio como argumento e devolve dados, não
 * JSX — é o que deixa a régua das 12 horas e a virada de calendário com teste
 * de verdade em vez de "parece certo na tela".
 */

export const COUNTDOWN_CEILING_MS = 12 * 60 * 60 * 1000;

export type NextOpenView = {
  kind: 'today' | 'tomorrow' | 'other';
  /** "23:50" no fuso da loja. */
  time: string;
  /** "sexta-feira" — só interessa quando `kind` é `other`. */
  weekday: string;
  /** "2 h 15 min" | "35 min" — `null` quando falta 12 h ou mais. */
  countdown: string | null;
};

/**
 * A data-calendário de um instante NO FUSO dado, comparável por igualdade.
 * Exportada na R3 (C8): o agendamento usava uma cópia própria da mesma conta.
 */
export function calendarDayIn(timeZone: string, atMs: number): string {
  // en-CA porque o formato é ISO (2026-08-28) — estável para comparar.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(atMs);
}

/** "2 h 15 min", "1 h", "35 min" — nunca "0 min": arredonda para cima. */
export function countdownLabel(remainingMs: number): string {
  const minutes = Math.max(1, Math.ceil(remainingMs / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} h`;
  return `${hours} h ${rest} min`;
}

export function nextOpenView(
  nextOpenAt: string,
  nowMs: number,
  locale: string,
  timeZone: string,
): NextOpenView | null {
  const openMs = Date.parse(nextOpenAt);
  // Passado ou ilegível = promessa que não dá para fazer: melhor a linha nem
  // existir do que dizer "abre há dez minutos".
  if (!Number.isFinite(openMs) || openMs <= nowMs) return null;

  const openDate = new Date(openMs);
  const options = { locale, timeZone };
  const time = formatDateTime(openDate, options, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const weekday = formatDateTime(openDate, options, { weekday: 'long' });

  const today = calendarDayIn(timeZone, nowMs);
  const openDay = calendarDayIn(timeZone, openMs);
  const tomorrow = calendarDayIn(timeZone, nowMs + 24 * 60 * 60 * 1000);

  const remainingMs = openMs - nowMs;
  return {
    kind: openDay === today ? 'today' : openDay === tomorrow ? 'tomorrow' : 'other',
    time,
    weekday,
    countdown:
      remainingMs < COUNTDOWN_CEILING_MS ? countdownLabel(remainingMs) : null,
  };
}
