import assert from 'node:assert/strict';
import test from 'node:test';

import { calendarDayIn, countdownLabel, nextOpenView } from './next-open.ts';

const LOCALE = 'pt-BR';
const TZ = 'America/Sao_Paulo';

test('calendario reutilizado mantem en-CA, viradas locais e rejeicao de fuso/data', () => {
  for (const zone of [TZ, 'America/New_York', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    for (const iso of ['2026-03-08T06:59:59Z', '2026-03-08T07:00:00Z', '2026-11-01T06:00:00Z', '2027-01-01T03:00:00Z']) {
      const at = Date.parse(iso);
      assert.equal(calendarDayIn(zone, at), new Intl.DateTimeFormat('en-CA', {
        timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(at));
    }
  }
  assert.throws(() => calendarDayIn('Invalid/Zone', 0), RangeError);
  assert.throws(() => calendarDayIn(TZ, NaN), RangeError);
});

test('abertura em DST mantem hora local, ciclo do locale e contagem por instante', () => {
  for (const [now, next, time] of [
    ['2026-03-08T06:30:00Z', '2026-03-08T07:30:00Z', '03:30 AM'],
    ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z', '01:30 AM'],
  ]) {
    const view = nextOpenView(next, Date.parse(now), 'en-US', 'America/New_York');
    assert.equal(view?.kind, 'today');
    assert.equal(view?.time, time);
    assert.equal(view?.countdown, '1 h');
  }
  assert.throws(() => nextOpenView('2026-03-08T07:30:00Z', 0, 'invalid_locale', 'Invalid/Zone'), {
    name: 'RangeError', message: 'Invalid IANA time zone.',
  });
  assert.equal(nextOpenView('invalid', 0, 'invalid_locale', 'Invalid/Zone'), null);
});

test('abertura no mesmo dia da loja e "hoje", com contagem', () => {
  // 15:00 em Sorocaba; abre 19:16 do MESMO dia.
  const view = nextOpenView(
    '2026-08-28T22:16:00.000Z',
    Date.parse('2026-08-28T18:00:00.000Z'),
    LOCALE,
    TZ,
  );
  assert.equal(view?.kind, 'today');
  assert.equal(view?.time, '19:16');
  assert.equal(view?.countdown, '4 h 16 min');
});

test('o "hoje" e do fuso da LOJA, nao do relogio UTC', () => {
  // 22:00 de sexta em Sorocaba = 01:00 de sabado em UTC. A abertura 23:50
  // ainda e HOJE para quem esta na loja — um calendario em UTC diria "amanha".
  const view = nextOpenView(
    '2026-08-29T02:50:00.000Z',
    Date.parse('2026-08-29T01:00:00.000Z'),
    LOCALE,
    TZ,
  );
  assert.equal(view?.kind, 'today');
  assert.equal(view?.time, '23:50');
  assert.equal(view?.countdown, '1 h 50 min');
});

test('dia seguinte e "amanha"; 12 h ou mais calam a contagem', () => {
  const view = nextOpenView(
    '2026-08-29T14:00:00.000Z', // 11:00 de sabado na loja
    Date.parse('2026-08-28T20:00:00.000Z'), // 17:00 de sexta
    LOCALE,
    TZ,
  );
  assert.equal(view?.kind, 'tomorrow');
  // Faltam 18 h: "em 18 h" e uma data disfarcada, nao uma espera.
  assert.equal(view?.countdown, null);
});

test('amanha DE MADRUGADA ainda mostra contagem quando falta pouco', () => {
  const view = nextOpenView(
    '2026-08-29T04:00:00.000Z', // 01:00 de sabado na loja
    Date.parse('2026-08-29T01:30:00.000Z'), // 22:30 de sexta
    LOCALE,
    TZ,
  );
  assert.equal(view?.kind, 'tomorrow');
  assert.equal(view?.countdown, '2 h 30 min');
});

test('outro dia da semana traz o nome do dia e nenhuma contagem', () => {
  const view = nextOpenView(
    '2026-08-31T22:16:00.000Z', // segunda 19:16 na loja
    Date.parse('2026-08-28T18:00:00.000Z'), // sexta 15:00
    LOCALE,
    TZ,
  );
  assert.equal(view?.kind, 'other');
  assert.equal(view?.weekday, 'segunda-feira');
  assert.equal(view?.time, '19:16');
  assert.equal(view?.countdown, null);
});

test('abertura no passado ou ilegivel nao vira promessa', () => {
  const now = Date.parse('2026-08-28T18:00:00.000Z');
  assert.equal(nextOpenView('2026-08-28T17:00:00.000Z', now, LOCALE, TZ), null);
  assert.equal(nextOpenView('invalido', now, LOCALE, TZ), null);
});

test('contagem arredonda para cima e nunca diz "0 min"', () => {
  assert.equal(countdownLabel(30_000), '1 min');
  assert.equal(countdownLabel(90_000), '2 min');
  assert.equal(countdownLabel(59 * 60_000 + 59_000), '1 h');
  assert.equal(countdownLabel(60 * 60_000), '1 h');
  assert.equal(countdownLabel(2 * 60 * 60_000 + 15 * 60_000), '2 h 15 min');
});
