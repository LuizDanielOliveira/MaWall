import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_MONEY_INPUT_CENTS,
  brazilPhoneDigits,
  isValidPhone,
  maskPhone,
  money,
  parseMoney,
} from './format.ts';

test('+55 via paste/autofill e normalizado antes do corte de 11 digitos', () => {
  for (const input of [
    '+55 11 98765-4321',
    '5511987654321',
    '(11) 98765-4321',
  ]) {
    assert.equal(brazilPhoneDigits(input), '11987654321');
    assert.equal(maskPhone(input), '(11) 98765-4321');
    assert.equal(isValidPhone(input), true);
  }
});

test('codigo de pais nao e confundido com DDD nem aceito pela metade', () => {
  assert.equal(brazilPhoneDigits('+55 11 9876-5432'), '1198765432');
  assert.equal(isValidPhone('+55 1 9876-5432'), false);
});

test('dinheiro segue locale e currency da filial sem adivinhar separador', () => {
  assert.equal(
    money(123_456, { locale: 'pt-BR', currency: 'BRL' }).replace(/\s/g, ' '),
    'R$ 1.234,56',
  );
  assert.equal(
    money(123_456, { locale: 'en-US', currency: 'USD' }),
    '$1,234.56',
  );
  assert.deepEqual(
    parseMoney('1.234,56', { locale: 'pt-BR', currency: 'BRL' }),
    { ok: true, cents: 123_456 },
  );
  assert.deepEqual(
    parseMoney('1,234.56', { locale: 'pt-BR', currency: 'BRL' }),
    { ok: false, code: 'INVALID_FORMAT' },
  );
});

test('parser monetario recusa negativos, fracoes extras e teto excedido', () => {
  const regionalization = { locale: 'pt-BR', currency: 'BRL' };
  assert.equal(parseMoney('-1,00', regionalization).ok, false);
  assert.deepEqual(parseMoney('1,001', regionalization), {
    ok: false,
    code: 'TOO_MANY_FRACTION_DIGITS',
  });
  assert.deepEqual(
    parseMoney('1.000.000,01', regionalization, {
      maxCents: MAX_MONEY_INPUT_CENTS,
    }),
    { ok: false, code: 'OUT_OF_RANGE' },
  );
});
