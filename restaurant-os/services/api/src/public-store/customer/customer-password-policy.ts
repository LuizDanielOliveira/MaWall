import { BadRequestException } from '@nestjs/common';
import {
  CUSTOMER_PASSWORD_TOO_COMMON,
  CUSTOMER_PASSWORD_WEAKNESS_MESSAGE,
  customerPasswordCheapWeakness,
  customerPasswordComparable,
  type CustomerPasswordWeakness,
} from '@restaurant-os/contracts';
import { COMMON_CUSTOMER_PASSWORDS } from './customer-password-blocklist';

/**
 * A REGRA DA SENHA NOVA DO CLIENTE (onda R1, 02/10/2026, achado X7).
 *
 * Vale onde uma senha NASCE: o cadastro e a troca pelo link de recuperacao
 * (inclusive o "redefinir acesso" que a equipe emite). NAO vale no login nem na
 * prova de senha atual (`addRecoveryEmail`): quem ja tem uma senha fraca
 * continua entrando com ela — recusar ali trancaria para fora o cliente que
 * cadastrou antes desta regra existir, e nada no login muda o risco.
 *
 * As quatro familias baratas (repetido, sequencia, telefone e a lista curta)
 * moram em `@restaurant-os/contracts`, que a loja espelha; aqui entra a lista
 * longa, com tres leituras a mais da mesma senha:
 *
 *   - sem os sinais do FIM ("senha123!" e "senha123");
 *   - sem acento ("joão123" e "joao123");
 *   - com a troca de numero por letra que todo mundo faz ("s3nh4" e "senha",
 *     "p@ssw0rd" e "password").
 *
 * E, desde a revisao de seguranca da R1+R2 (m2, medido: "Senha@123",
 * "Mudar@2026", "admin@123", "12345a" e "102030a" passavam), mais tres:
 *
 *   - sem SIMBOLO em posicao nenhuma ("senha@123" e "senha123"): o "@" no
 *     meio e a senha-padrao mais comum de TI no Brasil, e a leitura antiga so
 *     tirava simbolo do fim;
 *   - a PALAVRA-BASE sem ate 4 digitos no fim ("mudar2026" e "mudar"): a
 *     lista nao precisa conhecer cada ano de cada palavra;
 *   - sem UM caractere na ponta ("102030a" e "102030"): uma letra pendurada
 *     numa senha da lista nao a torna outra senha.
 *
 * E a familia barata (sequencia, repeticao) vale tambem com UM caractere a
 * mais no comeco ou no fim ("12345a", "a12345", "aaaaa1"). Isto mora so aqui,
 * e nao no pacote de contratos que a loja espelha: o servidor e quem decide, e
 * a tela mostra a frase dele — sem bytes novos na loja.
 *
 * Nenhuma dessas leituras e guardada: a senha que vira hash e sempre a
 * digitada, inteira.
 */
export function customerPasswordWeakness(
  password: string,
  phone?: string | null,
): CustomerPasswordWeakness | null {
  const cheap = customerPasswordCheapWeakness(password, phone);
  if (cheap) return cheap;
  const hanging = cheapWithOneExtra(password);
  if (hanging) return hanging;
  for (const candidate of readingsOf(password)) {
    if (COMMON_CUSTOMER_PASSWORDS.has(candidate)) return 'COMMON';
  }
  return null;
}

/**
 * A recusa, com o codigo que a loja reconhece e a frase gentil do motivo.
 * `reason` viaja junto para a tela escolher a propria frase sem depender do
 * texto em portugues, que muda quando alguem melhora a escrita.
 */
export function assertCustomerPasswordAcceptable(
  password: string,
  phone?: string | null,
): void {
  const weakness = customerPasswordWeakness(password, phone);
  if (!weakness) return;
  throw new BadRequestException({
    code: CUSTOMER_PASSWORD_TOO_COMMON,
    reason: weakness,
    message: CUSTOMER_PASSWORD_WEAKNESS_MESSAGE[weakness],
  });
}

const LEET: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
};

/** Sequencia ou repeticao com UM caractere pendurado no comeco ou no fim. */
function cheapWithOneExtra(
  password: string,
): 'SEQUENCE' | 'REPEATED_CHARACTER' | null {
  const chars = Array.from(customerPasswordComparable(password));
  if (chars.length < 6) return null;
  for (const core of [chars.slice(1), chars.slice(0, -1)]) {
    const weakness = customerPasswordCheapWeakness(core.join(''));
    if (weakness === 'SEQUENCE' || weakness === 'REPEATED_CHARACTER')
      return weakness;
  }
  return null;
}

/** Os simbolos que o brasileiro usa para "complicar" a senha facil. */
const SYMBOLS = /[!@#$%&*?+]+/gu;

function readingsOf(password: string): Set<string> {
  const base = customerPasswordComparable(password);
  const readings = new Set<string>([base]);
  const unaccented = base.normalize('NFD').replace(/\p{M}+/gu, '');
  readings.add(unaccented);
  for (const value of [base, unaccented]) {
    const trimmed = value.replace(/[!@#$%*?.]+$/u, '');
    if (trimmed) readings.add(trimmed);
    // O simbolo em QUALQUER posicao ("senha@123" e "senha123").
    const unsymboled = value.replace(SYMBOLS, '');
    if (unsymboled) readings.add(unsymboled);
  }
  for (const value of [...readings]) {
    // A palavra-base sem ate 4 digitos no fim ("mudar2026" e "mudar"), so
    // quando sobra palavra do tamanho da lista (nada nela tem menos de 5).
    const word = value.replace(/\d{1,4}$/u, '');
    if (word !== value && Array.from(word).length >= 5) readings.add(word);
    // UM caractere pendurado na ponta ("102030a" e "102030").
    const chars = Array.from(value);
    if (chars.length >= 6) {
      readings.add(chars.slice(1).join(''));
      readings.add(chars.slice(0, -1).join(''));
    }
  }
  for (const value of [...readings]) {
    // A troca so faz sentido quando ha LETRA: aplicada a "102030" ela
    // inventaria "ioeoeo" e esconderia a leitura certa (que ja esta no set).
    if (/[a-z]/.test(value)) {
      readings.add(value.replace(/[013457@$]/g, (char) => LEET[char] ?? char));
    }
  }
  return readings;
}
