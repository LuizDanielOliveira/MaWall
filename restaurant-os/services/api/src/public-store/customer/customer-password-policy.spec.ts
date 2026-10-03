import { BadRequestException } from '@nestjs/common';
import {
  CUSTOMER_PASSWORD_TOP_COMMON,
  customerPasswordComparable,
} from '@restaurant-os/contracts';
import { COMMON_CUSTOMER_PASSWORDS } from './customer-password-blocklist';
import {
  assertCustomerPasswordAcceptable,
  customerPasswordWeakness,
} from './customer-password-policy';

/**
 * A REGRA DA SENHA NOVA (onda R1, 02/10/2026, achado X7): facil para quem
 * pede (5 caracteres, sem composicao — decisao do dono), mas nunca uma das
 * que qualquer um adivinha.
 */
describe('senha do cliente: facil, mas nao adivinhavel (X7)', () => {
  const phone = '+5511987654321';

  it('a lista longa tem mil e tantas entradas, todas comparaveis e acima do piso', () => {
    expect(COMMON_CUSTOMER_PASSWORDS.size).toBeGreaterThanOrEqual(1_000);
    for (const entry of COMMON_CUSTOMER_PASSWORDS) {
      expect({ entry, comparable: customerPasswordComparable(entry) }).toEqual({
        entry,
        comparable: entry,
      });
      expect(Array.from(entry).length).toBeGreaterThanOrEqual(5);
    }
    // A lista curta da loja e um subconjunto da longa: as duas pontas nunca
    // discordam sobre uma senha que a loja ja recusa.
    for (const entry of CUSTOMER_PASSWORD_TOP_COMMON) {
      expect(COMMON_CUSTOMER_PASSWORDS.has(entry)).toBe(true);
    }
  });

  it.each([
    // Os exemplos do pedido do dono.
    ['12345', 'SEQUENCE'],
    ['123456', 'SEQUENCE'],
    ['senha', 'COMMON'],
    ['abcde', 'SEQUENCE'],
    ['qwerty', 'COMMON'],
    ['iloveyou', 'COMMON'],
    ['102030', 'COMMON'],
    // Brasileiras e variacoes.
    ['Senha123', 'COMMON'],
    ['flamengo2026', 'COMMON'],
    ['Te Amo', 'COMMON'],
    ['jesus123', 'COMMON'],
    ['147258369', 'COMMON'],
    // As tres leituras extras da lista longa.
    ['senha123!', 'COMMON'],
    ['s3nh4', 'COMMON'],
    ['p@ssw0rd', 'COMMON'],
    ['mamãe123', 'COMMON'],
    // Repetido, sequencia e o telefone.
    ['aaaaa', 'REPEATED_CHARACTER'],
    ['0000000', 'REPEATED_CHARACTER'],
    ['98765', 'SEQUENCE'],
    ['zyxwv', 'SEQUENCE'],
    ['1234567890', 'SEQUENCE'],
    ['11987654321', 'PHONE'],
    ['987654321', 'PHONE'],
    ['+55 (11) 98765-4321', 'PHONE'],
    // m2 da revisao de seguranca da R1+R2: os dez que a sonda mediu passando.
    ['senha@123', 'COMMON'],
    ['Senha@123', 'COMMON'],
    ['mudar@123', 'COMMON'],
    ['Mudar@2026', 'COMMON'],
    ['brasil@123', 'COMMON'],
    ['admin@123', 'COMMON'],
    ['senha#123', 'COMMON'],
    ['102030a', 'COMMON'],
    ['12345a', 'SEQUENCE'],
    ['a12345', 'SEQUENCE'],
    ['aaaaa1', 'REPEATED_CHARACTER'],
  ])('%p e recusada por %s', (password, reason) => {
    expect(customerPasswordWeakness(password, phone)).toBe(reason);
  });

  it.each([
    'gato azul',
    'pizza de domingo',
    'minhacasa7',
    'batata frita 2',
    'xk7p2',
    'carambola',
    // As leituras novas do m2 nao viram regra de composicao: simbolo, digito
    // e letra pendurada numa senha que NAO e da lista continuam passando.
    'moqueca@domingo',
    'abacate7x',
    'casa da vovo 22',
  ])('%p passa: facil de lembrar, nao da lista', (password) => {
    expect(customerPasswordWeakness(password, phone)).toBeNull();
  });

  it('a recusa e um 400 com codigo fixo, motivo e frase gentil em portugues', () => {
    let error: unknown;
    try {
      assertCustomerPasswordAcceptable('12345', phone);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'PASSWORD_TOO_COMMON',
      reason: 'SEQUENCE',
      message: expect.stringContaining('fáceis de adivinhar') as unknown,
    });
    expect(() =>
      assertCustomerPasswordAcceptable('pizza de domingo', phone),
    ).not.toThrow();
  });
});
