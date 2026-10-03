import assert from 'node:assert/strict';
import test from 'node:test';
import { isPasswordTooCommonCode, passwordTooCommon, PASSWORD_TOO_COMMON_MESSAGE } from './password-rules.ts';

/**
 * O ESPELHO BARATO DA REGRA DA API (X7, 02/10/2026). So os tres casos que se
 * decidem sem lista: tudo igual, sequencia inteira, o proprio telefone. O resto
 * (a lista de senhas comuns) e do servidor — e tudo que NAO cai aqui tem de
 * passar, porque a regra do dono continua "senha facil, de 5 caracteres".
 */

test('todos os caracteres iguais', () => {
  for (const weak of ['aaaaa', '11111', '!!!!!', '     ', '😀😀😀😀😀', 'AAAAAA', 'zzzzzzzzzzzz']) assert.equal(passwordTooCommon(weak), true, weak);
});

test('sequencia direta inteira, subindo ou descendo, em digitos (9 → 0 incluido) ou letras', () => {
  for (const weak of ['12345', '123456', '1234567890', '67890', '54321', '0987654321', 'abcde', 'ABCDEF', 'fedcba', 'qrstu']) assert.equal(passwordTooCommon(weak), true, weak);
});

test('o proprio telefone digitado, com ou sem mascara, DDD ou 55', () => {
  for (const weak of ['11987654321', '(11) 98765-4321', '5511987654321', '+55 11 98765-4321', '987654321']) assert.equal(passwordTooCommon(weak, '(11) 98765-4321'), true, weak);
  // Sem telefone para comparar, numero comum nao e telefone.
  assert.equal(passwordTooCommon('11987654320', ''), false);
  // Com letras no meio ja nao e "o telefone".
  assert.equal(passwordTooCommon('11987654321a', '11987654321'), false);
});

test('o que nao e um dos tres casos passa: a regra continua facil', () => {
  for (const ok of ['gato7', 'casa1', 'Az9!k', ' áéí ', '♥️♥️a', 'casa12345', '12346', 'abcdf', 'aaaab', '13579', 'senha123', 'ab'.repeat(64)]) assert.equal(passwordTooCommon(ok, '11987654321'), false, ok);
  assert.equal(passwordTooCommon(''), false);
});

test('o codigo da API e reconhecido com ou sem o prefixo do modulo de conta', () => {
  assert.equal(isPasswordTooCommonCode('PASSWORD_TOO_COMMON'), true);
  assert.equal(isPasswordTooCommonCode('CUSTOMER_PASSWORD_TOO_COMMON'), true);
  assert.equal(isPasswordTooCommonCode('PASSWORD_TOO_COMMONLY'), false);
  assert.equal(isPasswordTooCommonCode('http_422'), false);
  assert.equal(isPasswordTooCommonCode(null), false);
});

test('a frase nao culpa e diz o que fazer', () => {
  assert.match(PASSWORD_TOO_COMMON_MESSAGE, /Evite sequências como 12345, caracteres repetidos e o seu telefone\./);
  assert.doesNotMatch(PASSWORD_TOO_COMMON_MESSAGE, /inválid|errad|fraca demais/i);
});
