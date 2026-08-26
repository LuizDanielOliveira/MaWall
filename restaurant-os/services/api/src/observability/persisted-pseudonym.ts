import { createHmac } from 'node:crypto';

/**
 * PSEUDONIMO QUE VAI PARA O BANCO — e por que ele NAO pode ser o de log.
 *
 * `pseudonymousOperationalRef` existe para LOG, e faz a escolha certa para
 * log: sem `LOG_PSEUDONYM_KEY` configurada, ele cai para uma chave aleatoria
 * de processo e segue produzindo pseudonimos. Log e efemero, o processo e o
 * mesmo, e um pseudonimo instavel entre reinicios nao estraga nada que se leia
 * numa janela de minutos.
 *
 * COLUNA E OUTRA COISA. Um pseudonimo gravado com chave efemera fica no banco
 * para sempre e deixa de casar com qualquer pseudonimo futuro do MESMO
 * endereco: duas linhas do mesmo visitante, escritas antes e depois de um
 * deploy, viram duas pessoas diferentes. A coluna existe justamente para
 * responder "e o mesmo de novo?", e a resposta passaria a ser sempre "nao".
 *
 * Pior: isso nao se parece com defeito. A coluna tem um valor, o formato esta
 * certo, nada fica vermelho. Quem investigar um abuso vai concluir que sao
 * remetentes distintos.
 *
 * POR ISSO ESTA FUNCAO DEVOLVE `null` EM VEZ DE UM VALOR INSTAVEL. Sem chave
 * estavel, a coluna diz honestamente "nao registrado", que e verdade e que
 * ninguem confunde com dado. Guardar o endereco cru para "nao perder o dado"
 * seria trocar uma ausencia declarada por dado pessoal em texto claro — a
 * escolha que este arquivo existe para nao deixar ninguem fazer de novo.
 */

/** Piso de material de chave. Abaixo disso o HMAC nao vale a pena. */
const MIN_KEY_BYTES = 32;

/** Tamanho gravado. 24 hex = 96 bits: sobra para nao colidir, cabe em index. */
const REF_LENGTH = 24;

/**
 * Pseudonimo estavel de um endereco IP, ou `null` quando nao ha como produzir
 * um que dure.
 *
 * O `domain` separa universos: o mesmo endereco vira referencias diferentes em
 * `auth.password-reset` e em `signup`. Sem ele, uma tabela vazada permitiria
 * cruzar as duas e reconstituir o percurso de uma pessoa entre superficies que
 * nunca deveriam se falar.
 */
export function persistedIpPseudonym(
  ip: string | null | undefined,
  domain: string,
  configuredKey: string | undefined,
): string | null {
  const endereco = ip?.trim();
  if (!endereco) return null;
  if (!configuredKey || Buffer.byteLength(configuredKey) < MIN_KEY_BYTES) {
    return null;
  }
  return createHmac('sha256', configuredKey)
    .update(`${domain} ${endereco.toLowerCase()}`)
    .digest('hex')
    .slice(0, REF_LENGTH);
}
