import assert from 'node:assert/strict';
import test from 'node:test';
import { formatDateTime } from '@restaurant-os/money-core';

import {
  MAX_MONEY_INPUT_CENTS,
  brazilPhoneDigits,
  formatDecimal,
  formatStoreDate,
  formatStoreDateTime,
  isValidPhone,
  maskPhone,
  money,
  parseMoney,
  type StoreDateStyle,
} from './format.ts';

test('distancia e avaliacao preservam precisao, locale e valores especiais do Intl', () => {
  for (const locale of ['pt-BR', 'en-US', 'ar-EG']) {
    for (const value of [0, -0, 0.04, 0.05, 1.25, 4.99, 1234.56, -1.25, NaN, Infinity]) {
      assert.equal(formatDecimal(value, locale), new Intl.NumberFormat(locale, {
        maximumFractionDigits: 1,
      }).format(value));
    }
  }
  assert.throws(() => formatDecimal(1, 'invalid_locale'), RangeError);
});

test('decimal reutiliza o ultimo locale e uma configuracao invalida nao substitui o cache', () => {
  const original = Intl.NumberFormat;
  let constructions = 0;
  Intl.NumberFormat = new Proxy(original, {
    construct(target, args) { constructions += 1; return Reflect.construct(target, args); },
  });
  try {
    formatDecimal(1, 'en-US-x-decimal');
    formatDecimal(2, 'en-US-x-decimal');
    assert.equal(constructions, 1);
    assert.throws(() => formatDecimal(1, 'invalid_locale'), RangeError);
    formatDecimal(2, 'en-US-x-decimal');
    assert.equal(constructions, 2);
    formatDecimal(1, 'pt-BR');
    assert.equal(constructions, 3);
  } finally { Intl.NumberFormat = original; }
});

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

test('datas preservam os formatos publicados, locale e fuso da filial', () => {
  const formats: Record<StoreDateStyle, Intl.DateTimeFormatOptions> = {
    date: { day: '2-digit', month: '2-digit' },
    order: { weekday: 'short', day: '2-digit', month: '2-digit' },
    time: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
    localTime: { hour: '2-digit', minute: '2-digit' },
    weekday: { weekday: 'long' },
    scheduledDay: { weekday: 'long', day: '2-digit', month: '2-digit' },
    calendar: { year: 'numeric', month: '2-digit', day: '2-digit' },
    scheduled: { weekday: 'long', day: 'numeric', month: 'short' },
    dateTime: { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' },
    year: { year: 'numeric' },
  };
  for (const locale of ['pt-BR', 'en-US']) for (const timezone of ['America/Sao_Paulo', 'America/Manaus', 'America/Rio_Branco']) {
    for (const iso of ['2026-10-01T02:30:00Z', '2027-01-01T03:30:00Z']) {
      const instant = new Date(iso);
      for (const style of Object.keys(formats) as StoreDateStyle[]) {
        const expected = new Intl.DateTimeFormat(locale, { ...formats[style], timeZone: timezone }).format(instant);
        assert.equal(formatStoreDate(instant, { locale, timezone }, style), expected);
        assert.equal(formatStoreDate(instant.getTime(), { locale, timezone }, style), expected);
      }
      assert.equal(formatStoreDate(instant, { locale, timezone }), formatStoreDate(instant, { locale, timezone }, 'date'));
    }
  }
});

test('adaptador preserva formatDateTime em meia-noite, DST, limites e erros compostos', () => {
  const formats = {
    date: { day: '2-digit', month: '2-digit' },
    localTime: { hour: '2-digit', minute: '2-digit' },
    weekday: { weekday: 'long' },
    scheduledDay: { weekday: 'long', day: '2-digit', month: '2-digit' },
  } satisfies Partial<Record<StoreDateStyle, Intl.DateTimeFormatOptions>>;
  const values = [
    new Date('2026-03-08T06:59:59Z'), new Date('2026-03-08T07:00:00Z'),
    new Date('2026-11-01T05:59:59Z'), new Date('2026-11-01T06:00:00Z'),
    new Date('2027-01-01T03:00:00Z'), new Date(-8_640_000_000_000_000),
    new Date(8_640_000_000_000_000), new Date(NaN),
  ];
  const outcome = (run: () => string) => {
    try { return { value: run() }; }
    catch (error) { assert.ok(error instanceof Error); return { name: error.name, message: error.message }; }
  };
  for (const locale of ['pt-BR', 'en-US', 'en-US-u-hc-h24', 'invalid_locale']) {
    for (const timezone of ['America/New_York', 'America/Sao_Paulo', 'UTC', 'Invalid/Zone', '']) {
      for (const value of values) for (const style of Object.keys(formats) as (keyof typeof formats)[]) {
        assert.deepEqual(
          outcome(() => formatStoreDateTime(value, { locale, timezone }, style)),
          outcome(() => formatDateTime(value, { locale, timeZone: timezone }, formats[style])),
          `${locale}/${timezone}/${style}/${value.getTime()}`,
        );
      }
    }
  }
});

test('adaptador reaproveita o formatter sem reconstruir validadores no caminho valido', () => {
  const original = Intl.DateTimeFormat;
  let constructions = 0;
  Intl.DateTimeFormat = new Proxy(original, {
    construct(target, args) { constructions += 1; return Reflect.construct(target, args); },
  });
  try {
    const store = { locale: 'en-US-x-adapter', timezone: 'UTC' };
    formatStoreDateTime(new Date(0), store, 'localTime');
    formatStoreDateTime(new Date(1), store, 'localTime');
    assert.equal(constructions, 1);
  } finally { Intl.DateTimeFormat = original; }
});

test('formatadores sao reutilizados por locale/fuso/estilo, sem ocultar datas invalidas', () => {
  const original = Intl.DateTimeFormat;
  let constructions = 0;
  Intl.DateTimeFormat = new Proxy(original, {
    construct(target, args) { constructions += 1; return Reflect.construct(target, args); },
  });
  try {
    const store = { locale: 'en-US-x-unit-date', timezone: 'UTC' };
    formatStoreDate(0, store);
    formatStoreDate(1, store);
    assert.equal(constructions, 1);
    assert.throws(() => formatStoreDate(NaN, store), RangeError);
    assert.equal(constructions, 1);
    formatStoreDate(0, store, 'order');
    formatStoreDate(0, { ...store, timezone: 'America/Sao_Paulo' });
    formatStoreDate(0, { ...store, locale: 'pt-BR-x-unit-date' });
    assert.equal(constructions, 4);
    assert.throws(() => formatStoreDate(0, { ...store, timezone: 'Invalid/Zone' }), RangeError);
    assert.throws(() => formatStoreDate(0, { ...store, timezone: 'Invalid/Zone' }), RangeError);
    assert.equal(constructions, 6, 'uma configuracao invalida nao fica no cache');
    formatStoreDate(1, { ...store, locale: 'pt-BR-x-unit-date' });
    assert.equal(constructions, 6, 'o ultimo formatter valido permanece disponivel');
  } finally { Intl.DateTimeFormat = original; }
});

test('cada preset guarda apenas a ultima regiao, sem expulsar outros estilos', () => {
  const original = Intl.DateTimeFormat;
  let constructions = 0;
  Intl.DateTimeFormat = new Proxy(original, {
    construct(target, args) { constructions += 1; return Reflect.construct(target, args); },
  });
  try {
    const store = (index: number) => ({ locale: `en-US-x-cache-${index}`, timezone: 'UTC' });
    formatStoreDate(0, store(0), 'order');
    for (let index = 0; index < 34; index += 1) formatStoreDate(0, store(index));
    assert.equal(constructions, 35);
    formatStoreDate(1, store(33));
    formatStoreDate(1, store(0), 'order');
    assert.equal(constructions, 35);
    formatStoreDate(1, store(0));
    assert.equal(constructions, 36);
  } finally { Intl.DateTimeFormat = original; }
});
