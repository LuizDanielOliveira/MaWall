/**
 * DINHEIRO DA API DE ORDERS — reais em TEXTO, e nunca por ponto flutuante.
 *
 * A API legada da maquininha (`mercadopago-point.client.ts`) recebe `amount`
 * em CENTAVOS inteiros. A API de Orders (`POST /v1/orders`) recebe
 * `transactions.payments[].amount` em REAIS, como STRING, "com duas casas ou
 * nenhuma" (referencia de criar order). E o risco 1 da especificacao: a unidade
 * se inverte entre os dois trilhos, no mesmo host e com a mesma credencial, e
 * errar nao levanta excecao nenhuma — cobra R$ 0,54 de uma conta de R$ 54,00,
 * ou R$ 5.400,00 dela.
 *
 * Por isso a conversao mora aqui, sozinha, e e feita por ARITMETICA DE TEXTO:
 * `cents / 100` produz 11.290000000000001 para alguns valores e `toFixed`
 * esconde o problema em vez de resolve-lo. Dividir a string em parte inteira e
 * centavos nao tem casa decimal para errar.
 *
 * As duas funcoes sao puras e nao conhecem o provedor: quem decide o que fazer
 * com uma recusa e o adapter (`mercadopago-point-orders.client.ts`).
 * Comentario sem acento de proposito (catraca de i18n).
 */

/**
 * O maior valor que a ida aceita: o maior inteiro exato do JavaScript. O teto
 * de NEGOCIO (R$ 1.000.000,00, o mesmo CHECK `PaymentCharge_amount_money01`)
 * e do adapter; aqui so se recusa o que nao e dinheiro.
 */
const MAX_CENTS = Number.MAX_SAFE_INTEGER;

/**
 * Reais na volta: inteiro sem zero a esquerda, e ZERO ou DUAS casas, com ponto.
 *
 * Fica de fora, de proposito:
 *  - "54.0" (uma casa): a doc so fala em duas ou nenhuma, e aceitar uma casa
 *    abriria a porta para "54.5" ser lido como 5405 por um parser descuidado;
 *  - "54,00" (virgula): e o formato da TELA, nunca o do provedor — se chegar,
 *    alguem trocou a fonte do numero;
 *  - "1e3", "+54", " 54": notacao que `Number()` aceitaria e o dinheiro nao;
 *  - negativos: valor de cobranca nunca e negativo; estorno tem rota propria.
 */
const REAIS = /^(0|[1-9][0-9]{0,14})(?:\.([0-9]{2}))?$/;

/**
 * Centavos -> reais em texto, sempre com duas casas: 5400 -> "54.00".
 *
 * Lanca `RangeError` para o que nao e centavo: fracao, zero, negativo, `NaN`,
 * infinito, inteiro inexato. Lancar, e nao devolver nulo, porque o chamador e
 * o corpo de uma ORDER: nao existe "mandar sem valor".
 */
export function centsToReaisString(cents: number): string {
  if (
    typeof cents !== 'number' ||
    !Number.isInteger(cents) ||
    cents <= 0 ||
    cents > MAX_CENTS
  ) {
    throw new RangeError(
      'Valor da order precisa ser inteiro positivo em centavos.',
    );
  }
  const digitos = String(cents).padStart(3, '0');
  return `${digitos.slice(0, -2)}.${digitos.slice(-2)}`;
}

/**
 * Reais em texto -> centavos: "54.00" -> 5400, "54" -> 5400, "0.07" -> 7.
 *
 * Devolve `null`, e nao lanca, para tudo que nao esta no formato do provedor:
 * quem le uma RESPOSTA decide se a ausencia do valor derruba a leitura (o
 * `amount` da order derruba) ou so vira "nao informado" (o `paid_amount` de uma
 * order que ainda nao foi paga). So aceita `string`: numero cru seria a porta
 * de entrada do ponto flutuante que este arquivo existe para manter fora.
 */
export function reaisStringToCents(reais: unknown): number | null {
  if (typeof reais !== 'string') return null;
  const partes = REAIS.exec(reais);
  if (!partes) return null;
  const inteiro = partes[1];
  const centavos = partes[2] ?? '00';
  const total = Number(inteiro) * 100 + Number(centavos);
  return Number.isSafeInteger(total) ? total : null;
}
