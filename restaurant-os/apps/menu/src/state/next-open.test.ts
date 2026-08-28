import assert from 'node:assert/strict';
import test from 'node:test';

import { countdownLabel, nextOpenView } from './next-open.ts';

const LOCALE = 'pt-BR';
const TZ = 'America/Sao_Paulo';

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
