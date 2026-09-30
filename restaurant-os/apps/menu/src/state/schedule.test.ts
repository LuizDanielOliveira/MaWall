import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SCHEDULE_HORIZON_DAYS,
  SCHEDULE_LEAD_MINUTES,
  resolveSchedule,
  scheduleBounds,
  scheduleProblem,
  scheduleProblemMessage,
  scheduledLabel,
  scheduledView,
  suggestedSchedule,
  suggestedScheduleFromOpening,
  submittedScheduleProblem,
} from './schedule.ts';
import { t } from '../strings.ts';

test('final scheduling preflight uses the fresh server clock and rejects malformed dates', () => {
  const now = '2026-09-14T12:00:00.000Z';
  assert.equal(submittedScheduleProblem(null, now), null);
  assert.equal(submittedScheduleProblem('2026-09-14T12:30:00.000Z', now), null);
  assert.equal(submittedScheduleProblem('2026-09-14T12:29:59.000Z', now), 'tooSoon');
  assert.equal(submittedScheduleProblem('2026-09-22T12:30:00.000Z', now), 'tooFar');
  assert.equal(submittedScheduleProblem('later', now), 'invalid');
  assert.equal(submittedScheduleProblem('2026-09-14T12:30:00.000Z', 'invalid'), 'invalid');
});

test('invalid calendar days and nonexistent DST times never silently become another time', () => {
  assert.equal(resolveSchedule('2026-02-30T12:00', 'America/Sao_Paulo'), null);
  assert.equal(resolveSchedule('2026-03-08T02:30', 'America/New_York'), null);
  assert.ok(resolveSchedule('2026-03-08T03:30', 'America/New_York'));
});

/**
 * O AGENDAMENTO, do lado do cliente.
 *
 * O que estes testes protegem, e nesta ordem de importancia:
 *
 *   1. a hora escolhida vira o instante CERTO — o da loja, e nao o do
 *      aparelho. Errar aqui e mandar a cozinha preparar comida com horas de
 *      diferenca, sem nenhuma tela ficar vermelha;
 *   2. as duas travas que esta loja consegue provar (piso de antecedencia e
 *      teto de dias) sao as MESMAS do servidor;
 *   3. "hoje" e "amanha" sao calculados no fuso da filial, pela mesma regra de
 *      `next-open.ts` — no fuso errado eles nomeiam o dia errado.
 */

const LOCALE = 'pt-BR';
const SP = 'America/Sao_Paulo';
/** Fuso COM horario de verao — o Brasil nao tem desde 2019. */
const NY = 'America/New_York';

test('v5 configured lead and horizon apply to picker and fresh final preflight', () => {
  const serverNow = '2026-09-30T12:00:00.000Z';
  const now = Date.parse(serverNow);
  const settings = { enabled: true, minLeadMinutes: 10, maxDays: 14, slotMinutes: 30 };
  assert.equal(submittedScheduleProblem('2026-09-30T12:10:00.000Z', serverNow, settings), null);
  assert.equal(submittedScheduleProblem('2026-09-30T12:09:59.000Z', serverNow, settings), 'tooSoon');
  assert.equal(submittedScheduleProblem('2026-10-14T12:00:00.000Z', serverNow, settings), null);
  assert.equal(submittedScheduleProblem('2026-10-14T12:00:01.000Z', serverNow, settings), 'tooFar');
  assert.deepEqual(scheduleBounds(now, SP, settings), { min: '2026-09-30T09:10', max: '2026-10-14T09:00' });
  assert.equal(suggestedSchedule(now, SP, settings), '2026-09-30T09:30');
  assert.equal(suggestedScheduleFromOpening(now, SP, '2026-10-10T12:00:00.000Z', settings), '2026-10-10T09:00');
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

test('picker minimum rounds seconds upward instead of offering an already refused minute', () => {
  const now = Date.parse('2026-09-30T12:00:42.000Z');
  const settings = { enabled: true, minLeadMinutes: 10, maxDays: 1 };
  const bounds = scheduleBounds(now, SP, settings);
  assert.equal(bounds.min, '2026-09-30T09:11');
  assert.equal(scheduleProblem(resolveSchedule(bounds.min, SP), now, settings), null);
  assert.equal(scheduleProblem({ iso: 'invalid', atMs: NaN }, now, settings), 'invalid');
  assert.equal(scheduleProblem(resolveSchedule(bounds.min, SP), NaN, settings), 'invalid');
});

test('a hora de parede vira instante pelo relogio da LOJA', () => {
  const escolha = resolveSchedule('2026-08-29T20:00', SP);
  // ISO com fuso, como o DTO publico exige — e nao "20:00" solto.
  assert.equal(escolha?.iso, '2026-08-29T20:00:00-03:00');
  assert.equal(escolha?.atMs, Date.parse('2026-08-29T23:00:00.000Z'));
});

test('o mesmo relogio de parede muda de instante conforme o fuso da filial', () => {
  // 20:00 em Sorocaba e 20:00 em Nova York sao instantes diferentes. Quem
  // resolvesse pelo fuso do APARELHO mandaria o pedido para a hora errada de
  // uma das duas lojas — e a tela nao teria como perceber.
  assert.equal(
    resolveSchedule('2026-08-29T20:00', NY)?.atMs,
    Date.parse('2026-08-30T00:00:00.000Z'),
  );
});

test('o horario de verao nao desloca a escolha em uma hora', () => {
  /*
   * A virada de 2026 em Nova York e as 02:00 de 8 de marco (07:00Z). Um
   * palpite so — tratar a hora de parede como UTC e aplicar o deslocamento
   * daquele instante — cai do lado ERRADO da virada e devolve 11:00Z para uma
   * escolha que vale 10:00Z. Sessenta minutos de erro no unico dia do ano em
   * que ninguem ia desconfiar da tela.
   */
  const escolha = resolveSchedule('2026-03-08T06:00', NY);
  assert.equal(escolha?.iso, '2026-03-08T06:00:00-04:00');
  assert.equal(escolha?.atMs, Date.parse('2026-03-08T10:00:00.000Z'));
});

test('formato que nao e do seletor nao vira horario nenhum', () => {
  for (const entrada of [
    '',
    '2026-08-29',
    '29/08/2026 20:00',
    '2026-08-29T20:00:00',
    '2026-08-29T20:00Z',
  ]) {
    assert.equal(resolveSchedule(entrada, SP), null, entrada);
  }
  // E sem horario nao ha o que enviar: a trava fala de "escolha o dia e a
  // hora", nunca de "tente de novo".
  assert.equal(scheduleProblem(null, Date.now()), 'invalid');
  assert.equal(scheduleProblemMessage('invalid'), t.schedule.invalid);
});

test('o piso de antecedencia e o do servidor, e ele fecha no minuto', () => {
  const agora = Date.parse('2026-08-28T18:00:00.000Z');
  const escolha = (isoLocal: string) => resolveSchedule(isoLocal, SP);
  // 15:00 na loja. 15:29 e cedo demais; 15:30 passa.
  assert.equal(scheduleProblem(escolha('2026-08-28T15:29'), agora), 'tooSoon');
  assert.equal(scheduleProblem(escolha('2026-08-28T15:30'), agora), null);
  // Passado tambem e "cedo demais": a frase que resolve e a mesma.
  assert.equal(scheduleProblem(escolha('2026-08-28T09:00'), agora), 'tooSoon');
  assert.equal(
    scheduleProblemMessage('tooSoon'),
    t.schedule.tooSoon(SCHEDULE_LEAD_MINUTES),
  );
});

test('o teto de dias e o do servidor, e ele fecha no dia', () => {
  const agora = Date.parse('2026-08-28T18:00:00.000Z');
  // Sete dias exatos passam; um minuto alem, nao.
  assert.equal(
    scheduleProblem(resolveSchedule('2026-09-04T15:00', SP), agora),
    null,
  );
  assert.equal(
    scheduleProblem(resolveSchedule('2026-09-04T15:01', SP), agora),
    'tooFar',
  );
  assert.equal(
    scheduleProblemMessage('tooFar'),
    t.schedule.tooFar(SCHEDULE_HORIZON_DAYS),
  );
});

test('os limites do seletor sao o piso e o teto, em hora de parede da loja', () => {
  const agora = Date.parse('2026-08-28T18:00:00.000Z'); // 15:00 em Sorocaba
  assert.deepEqual(scheduleBounds(agora, SP), {
    min: '2026-08-28T15:30',
    max: '2026-09-04T15:00',
  });
  // O limite que o navegador recebe tem de ser ACEITAVEL pela regra que envia:
  // um `min` abaixo do piso convidaria a escolher o que o servidor recusa.
  assert.equal(
    scheduleProblem(resolveSchedule(scheduleBounds(agora, SP).min, SP), agora),
    null,
  );
  assert.equal(
    scheduleProblem(resolveSchedule(scheduleBounds(agora, SP).max, SP), agora),
    null,
  );
});

test('a sugestao arredonda o piso para cima, e nunca cai abaixo dele', () => {
  // 15:07 na loja: o piso corrido e 15:37, e a sugestao sobe para 15:45.
  const agora = Date.parse('2026-08-28T18:07:00.000Z');
  assert.equal(suggestedSchedule(agora, SP), '2026-08-28T15:45');
  assert.equal(
    scheduleProblem(resolveSchedule(suggestedSchedule(agora, SP), SP), agora),
    null,
  );
  // Piso ja redondo continua sendo o proprio piso.
  assert.equal(
    suggestedSchedule(Date.parse('2026-08-28T18:00:00.000Z'), SP),
    '2026-08-28T15:30',
  );
});

test('com a loja fechada, a sugestao e a ABERTURA e nao o piso de meia hora', () => {
  /*
   * O PEDIDO DA UMA DA MANHA (29/08/2026).
   *
   * `suggestedSchedule` responde "daqui a meia hora", que a uma da manha e
   * 01:30 — exatamente o horario que o servidor recusa. Quem chega com a loja
   * fechada precisa que o campo nasca na hora em que ela ABRE.
   */
  // 01:07 na loja; a filial reabre as 11:00 do mesmo dia.
  const madrugada = Date.parse('2026-08-28T04:07:00.000Z');
  assert.equal(
    suggestedScheduleFromOpening(
      madrugada,
      SP,
      '2026-08-28T14:00:00.000Z',
    ),
    '2026-08-28T11:00',
  );
  // E o piso normal continua valendo quando ninguem informou abertura.
  assert.equal(
    suggestedScheduleFromOpening(madrugada, SP, null),
    suggestedSchedule(madrugada, SP),
  );

  /*
   * AS DUAS GUARDAS — e sem elas a sugestao nasceria fora do `min`/`max` do
   * proprio seletor, que e um campo que abre ja invalido.
   */
  // Abertura no PASSADO (relogio adiantado, ou `/status` velho): cai no piso.
  assert.equal(
    suggestedScheduleFromOpening(
      madrugada,
      SP,
      '2026-08-28T03:00:00.000Z',
    ),
    suggestedSchedule(madrugada, SP),
  );
  // Abertura ALEM do teto de sete dias: cai no piso tambem.
  assert.equal(
    suggestedScheduleFromOpening(
      madrugada,
      SP,
      '2026-09-30T14:00:00.000Z',
    ),
    suggestedSchedule(madrugada, SP),
  );
  // Texto que nao e data nunca vira hora sugerida.
  assert.equal(
    suggestedScheduleFromOpening(madrugada, SP, 'quando der'),
    suggestedSchedule(madrugada, SP),
  );

  // E o que ela sugere PASSA nas travas da tela — uma sugestao que o proprio
  // `scheduleProblem` recusa seria um campo aceso em vermelho sozinho.
  assert.equal(
    scheduleProblem(
      resolveSchedule(
        suggestedScheduleFromOpening(
          madrugada,
          SP,
          '2026-08-28T14:00:00.000Z',
        ),
        SP,
      ),
      madrugada,
    ),
    null,
  );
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
