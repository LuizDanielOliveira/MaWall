import type { Quote, QuoteRequest } from '../api';

/** Uma cotacao pedida pela tela. O token de reaproveitamento NAO vem daqui. */
export type QuoteAsk = Omit<QuoteRequest, 'previousQuoteToken'>;

/** Quem fala com o servidor. A tela passa `api.quote` amarrado ao slug. */
export type QuoteCall = (request: QuoteRequest) => Promise<Quote>;

export type QuoteMemory = {
  /**
   * Faz UMA cotacao levando junto o token da ultima que deu certo.
   *
   * Repassa o erro do servidor sem tocar em nada: a tela decide a frase, a
   * memoria nao decide nada quando a chamada falha.
   */
  quote: (call: QuoteCall, ask: QuoteAsk) => Promise<Quote>;
  /** So leitura — o que viajaria agora. Existe para os testes e para depurar. */
  replayToken: () => string | undefined;
};

/**
 * A memoria de cotacao da tela de endereco.
 *
 * POR QUE ELA E UM MODULO, e nao duas linhas dentro do componente: a unica
 * regra que ela carrega e uma regra de OMISSAO — "o token da ultima cotacao boa
 * nao morre quando a proxima falha" —, e regra de omissao escrita solta some no
 * primeiro `catch` que alguem acrescentar. Aqui nao existe caminho para apagar:
 * o token so e escrito por uma cotacao ACEITA, e nada mais no arquivo escreve
 * nele.
 *
 * O CUSTO DE ESQUECER, que e o motivo de tudo isto existir: quando a loja
 * estoura o teto de consultas pagas da hora, o servidor responde 503 — a menos
 * que o cliente mande junto uma cotacao anterior que responda exatamente ao que
 * ele esta perguntando agora (mesmo CEP, numero, pino e GPS), e ai ele devolve
 * aquela, de graca. Se a tela jogasse o token fora na PRIMEIRA recusa, o
 * cliente que so corrigiu o numero e voltou atras perderia o caminho de volta
 * para o proprio endereco que ele ja tinha cotado — o pedido morreria por um
 * teto que nem e dele, que e exatamente o que o reaproveitamento existe para
 * evitar. Guardar nao tem risco: o token e assinado, tem validade propria, e o
 * servidor sozinho recusa o que e de outra loja, o que venceu e o que nao
 * corresponde ao endereco perguntado.
 *
 * ORDEM: respostas podem chegar trocadas — o cliente digita, a cotacao antiga
 * ainda esta no ar e a nova volta primeiro. Cada chamada leva um numero, e so
 * uma resposta MAIS NOVA que a ultima aceita substitui o token. Sem isso, uma
 * resposta atrasada guardaria o token do endereco velho por cima do atual.
 * Note que a resposta atrasada nao precisa ter ganhado a disputa da TELA para
 * ser lembrada aqui: o servidor confere o endereco antes de reaproveitar, entao
 * lembrar de mais nunca mostra taxa errada — lembrar de menos e que custa um
 * pedido.
 */
export function createQuoteMemory(): QuoteMemory {
  let token: string | undefined;
  let acceptedAt = 0;
  let issued = 0;

  return {
    async quote(call, ask) {
      const mine = ++issued;
      const result = await call({ ...ask, previousQuoteToken: token });
      if (mine > acceptedAt) {
        acceptedAt = mine;
        // `|| token`: servidor sem token na resposta nao pode APAGAR o que ja
        // funcionava. Nao acontece hoje; custa uma palavra garantir.
        token = result.quoteToken || token;
      }
      return result;
    },
    replayToken: () => token,
  };
}
