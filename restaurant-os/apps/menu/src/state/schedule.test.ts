import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SCHEDULE_HORIZON_DAYS,
  SCHEDULE_LEAD_MINUTES,
  scheduleProblem,
  scheduleProblemMessage,
  scheduledLabel,
  scheduledView,
  submittedScheduleProblem,
} from './schedule.ts';
import { t } from '../strings.ts';

/**
 * O AGENDAMENTO, do lado do cliente, depois do corte da R3 (C9, 02/10/2026).
 *
 * A loja nao oferece mais o seletor de horario; os testes do seletor (hora de
 * parede -> instante, limites do campo, sugestoes) sairam com ele. O que estes
 * protegem e o que continua no ar:
 *
 *   1. a trava do envio CONGELADO, que ainda recebe `scheduledFor` de um
 *      comando gravado antes do corte: as mesmas regras do servidor (piso de
 *      antecedencia e teto de dias), no relogio fresco do servidor;
 *   2. "hoje" e "amanha" da frase do pedido agendado que ja existe,
 *      calculados no fuso da filial.
 */

const LOCALE = 'pt-BR';
const SP = 'America/Sao_Paulo';

test('apresentacao agendada preserva DST, ciclo local e erro de fuso antes de locale', () => {
  for (const [now, next, time] of [
    ['2026-03-08T06:30:00Z', '2026-03-08T07:30:00Z', '03:30 AM'],
    ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z', '01:30 AM'],
  ]) {
    const view = scheduledView(next, Date.parse(now), 'en-US', 'America/New_York');
    assert.equal(view?.kind, 'today');
    assert.equal(view?.time, time);
  }
  const next = '2027-01-03T03:00:00Z';
  const view = scheduledView(next, Date.parse('2026-12-31T03:00:00Z'), 'en-US', SP);
  assert.equal(view?.kind, 'other');
  assert.equal(view?.day, new Intl.DateTimeFormat('en-US', {
    timeZone: SP, weekday: 'long', day: '2-digit', month: '2-digit',
  }).format(new Date(next)));
  assert.throws(() => scheduledView(next, 0, 'invalid_locale', 'Invalid/Zone'), {
    name: 'RangeError', message: 'Invalid IANA time zone.',
  });
  assert.equal(scheduledView('invalid', 0, 'invalid_locale', 'Invalid/Zone'), null);
});

test('final scheduling preflight uses the fresh server clock and rejects malformed dates', () => {
  const now = '2026-09-14T12:00:00.000Z';
  assert.equal(submittedScheduleProblem(null, now), null);
  assert.equal(submittedScheduleProblem('2026-09-14T12:30:00.000Z', now), null);
  assert.equal(submittedScheduleProblem('2026-09-14T12:29:59.000Z', now), 'tooSoon');
  assert.equal(submittedScheduleProblem('2026-09-22T12:30:00.000Z', now), 'tooFar');
  assert.equal(submittedScheduleProblem('later', now), 'invalid');
  assert.equal(submittedScheduleProblem('2026-09-14T12:30:00.000Z', 'invalid'), 'invalid');
});

test('v5 configured lead and horizon apply to the fresh final preflight', () => {
  const serverNow = '2026-09-30T12:00:00.000Z';
  const settings = { enabled: true, minLeadMinutes: 10, maxDays: 14, slotMinutes: 30 };
  assert.equal(submittedScheduleProblem('2026-09-30T12:10:00.000Z', serverNow, settings), null);
  assert.equal(submittedScheduleProblem('2026-09-30T12:09:59.000Z', serverNow, settings), 'tooSoon');
  assert.equal(submittedScheduleProblem('2026-10-14T12:00:00.000Z', serverNow, settings), null);
  assert.equal(submittedScheduleProblem('2026-10-14T12:00:01.000Z', serverNow, settings), 'tooFar');
  assert.equal(scheduleProblemMessage('tooSoon', settings), t.schedule.tooSoon(10));
  assert.equal(scheduleProblemMessage('tooFar', settings), t.schedule.tooFar(14));
  const tightened = { ...settings, minLeadMinutes: 120, maxDays: 1 };
  assert.equal(submittedScheduleProblem('2026-09-30T12:30:00.000Z', serverNow, tightened), 'tooSoon');
  assert.equal(submittedScheduleProblem('2026-10-02T12:00:00.000Z', serverNow, tightened), 'tooFar');
});

test('turning scheduling off blocks scheduled orders but preserves immediate orders', () => {
  const settings = { enabled: false, minLeadMinutes: 30, maxDays: 7, slotMinutes: 30 };
  assert.equal(submittedScheduleProblem(null, '2026-09-30T12:00:00.000Z', settings), null);
  assert.equal(submittedScheduleProblem('2026-09-30T13:00:00.000Z', '2026-09-30T12:00:00.000Z', settings), 'disabled');
  assert.equal(scheduleProblemMessage('disabled'), t.schedule.disabled);
});

test('sem horario, ou com relogio ilegivel, a trava fala de escolher o horario', () => {
  const agora = Date.parse('2026-08-28T18:00:00.000Z');
  assert.equal(scheduleProblem(null, agora), 'invalid');
  assert.equal(scheduleProblem({ atMs: NaN }, agora), 'invalid');
  assert.equal(scheduleProblem({ atMs: agora + 60 * 60_000 }, NaN), 'invalid');
  assert.equal(scheduleProblemMessage('invalid'), t.schedule.invalid);
});

test('o piso de antecedencia e o do servidor, e ele fecha no minuto', () => {
  const agora = Date.parse('2026-08-28T18:00:00.000Z');
  const em = (minutos: number) => ({ atMs: agora + minutos * 60_000 });
  assert.equal(scheduleProblem(em(29), agora), 'tooSoon');
  assert.equal(scheduleProblem(em(30), agora), null);
  // Passado tambem e "cedo demais": a frase que resolve e a mesma.
  assert.equal(scheduleProblem(em(-360), agora), 'tooSoon');
  assert.equal(scheduleProblemMessage('tooSoon'), t.schedule.tooSoon(SCHEDULE_LEAD_MINUTES));
});

test('o teto de dias e o do servidor, e ele fecha no minuto', () => {
  const agora = Date.parse('2026-08-28T18:00:00.000Z');
  const seteDias = 7 * 24 * 60;
  assert.equal(scheduleProblem({ atMs: agora + seteDias * 60_000 }, agora), null);
  assert.equal(scheduleProblem({ atMs: agora + (seteDias + 1) * 60_000 }, agora), 'tooFar');
  assert.equal(scheduleProblemMessage('tooFar'), t.schedule.tooFar(SCHEDULE_HORIZON_DAYS));
});

test('"hoje" e "amanha" sao do calendario da LOJA, nao do UTC', () => {
  // 22:00 de sexta em Sorocaba ja e sabado em UTC. Um pedido para o meio-dia
  // de sabado e "amanha" para quem esta na loja — e um calendario em UTC
  // diria "hoje", marcando o dia errado na confirmacao.
  const agora = Date.parse('2026-08-29T01:00:00.000Z');
  const vista = scheduledView('2026-08-29T15:00:00.000Z', agora, LOCALE, SP);
  assert.equal(vista?.kind, 'tomorrow');
  assert.equal(vista?.day, t.schedule.dayTomorrow);
  assert.equal(vista?.time, '12:00');
  assert.equal(
    scheduledLabel('2026-08-29T15:00:00.000Z', agora, LOCALE, SP),
    t.schedule.when(t.schedule.dayTomorrow, '12:00'),
  );

  // O mesmo relogio, um pedido para daqui a uma hora: ainda e a sexta da loja.
  const hoje = scheduledView('2026-08-29T02:00:00.000Z', agora, LOCALE, SP);
  assert.equal(hoje?.kind, 'today');
  assert.equal(hoje?.day, t.schedule.dayToday);
  assert.equal(hoje?.time, '23:00');
});

test('fora de hoje e amanha o dia vem com data — sete dias tem duas sextas', () => {
  const agora = Date.parse('2026-08-28T18:00:00.000Z'); // sexta, 15:00
  const vista = scheduledView('2026-09-02T23:00:00.000Z', agora, LOCALE, SP);
  assert.equal(vista?.kind, 'other');
  assert.equal(vista?.time, '20:00');
  // O nome do dia sozinho e ambiguo numa janela de uma semana; a data ao lado
  // e o que separa "esta quarta" da seguinte.
  assert.match(vista?.day ?? '', /quarta-feira/);
  assert.match(vista?.day ?? '', /02\/09/);
});

test('agendamento ilegivel nao vira frase nenhuma', () => {
  const agora = Date.parse('2026-08-28T18:00:00.000Z');
  assert.equal(scheduledView('depois do almoco', agora, LOCALE, SP), null);
  assert.equal(scheduledLabel('depois do almoco', agora, LOCALE, SP), null);
});
