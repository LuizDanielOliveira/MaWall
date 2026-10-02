import type { Quote, QuoteRequest } from '../api';
import { rememberAskedCoupon, restoreCouponRule } from './coupon.ts';

/**
 * Uma cotacao pedida pela tela.
 *
 * Nem o token de reaproveitamento nem a sessao de carrinho vem daqui: os dois
 * sao memoria da SESSAO e a tela nao os escreve a mao. Tira-los do tipo e o que
 * torna isso uma regra do compilador em vez de um comentario.
 */
export type QuoteAsk = Omit<QuoteRequest, 'previousQuoteToken' | 'cartSession'>;

/** Quem fala com o servidor. A tela passa `api.quote` amarrado ao slug. */
export type QuoteCall = (request: QuoteRequest) => Promise<Quote>;

/** Como a memoria pede uma sessao nova. Devolve `null` quando nao ha. */
export type SessionRefresh = () => Promise<string | null | undefined>;

export type QuoteMemory = {
  /**
   * Faz UMA cotacao levando junto o token da ultima que deu certo e a sessao
   * de carrinho da loja.
   *
   * Repassa o erro do servidor sem tocar em nada — a tela decide a frase —,
   * com UMA excecao nomeada: sessao recusada, que a memoria tenta resolver
   * sozinha uma unica vez. Ver `quote` na implementacao.
   */
  quote: (call: QuoteCall, ask: QuoteAsk) => Promise<Quote>;
  /** So leitura — o que viajaria agora. Existe para os testes e para depurar. */
  replayToken: () => string | undefined;
  /** A sessao desta abertura da loja, se ja existe. */
  cartSession: () => string | undefined;
  /**
   * Garante que existe uma sessao ANTES de precisar dela.
   *
   * Desde 02/09/2026 a sessao nao vem mais no cabecalho da loja (ela e o que
   * tornava aquele corpo incacheavel — PUB-02), e sim de `GET /s/:slug/session`.
   * Buscar por demanda e o ponto: quem abre o link, olha o preco e fecha a aba
   * — a maioria — nunca gasta essa ida. Chamada quando o cliente entra no
   * endereco, ela tira a busca do caminho critico da primeira cotacao.
   *
   * Busca UMA vez por carga de pagina, e uma so: chamadas concorrentes esperam
   * a mesma busca, e falha nao vira laco de retentativa. Sem sessao a cotacao
   * sai assim mesmo — o servidor tolera a ausencia e a conta.
   */
  ensureSession: () => Promise<string | undefined>;
  /**
   * Guarda a sessao que veio no cabecalho da loja.
   *
   * `undefined`/`null` (API antiga) e um valor legitimo: a tela deixa de mandar
   * o campo e o servidor tolera a ausencia, contando-a. Chamar isto com nada
   * NAO pode ser o mesmo que nunca ter chamado.
   */
  adoptSession: (session: string | null | undefined) => void;
};

/**
 * O 400 que significa "sua tela esta velha", e nao "seu endereco esta errado".
 *
 * O servidor nao emite codigo para este caso — so a frase
 * `"Recarregue a pagina da loja e tente de novo."` (ver
 * `public-store.controller.ts`). Casar por mensagem e fragil, entao duas
 * defesas: a comparacao ignora acento e caixa (para sobreviver ao dia em que
 * alguem escrever "pagina" com acento), e o chamador so consulta isto quando
 * ELE mesmo mandou uma sessao — sem sessao enviada, nenhum 400 pode ser deste
 * motivo.
 *
 * Le o status por forma, e nao por `instanceof ShopError`: importar `api.ts`
 * aqui traria `import.meta.env` para dentro de um modulo que roda no
 * `node --test`, onde ele nao existe, e a regra ficaria sem teste.
 */
export function isStaleCartSession(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { status, message } = error as { status?: unknown; message?: unknown };
  if (status !== 400 || typeof message !== 'string') return false;
  const plain = message
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  return plain.includes('recarregue');
}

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
 *
 * A SESSAO DE CARRINHO mora aqui pelo mesmo motivo que o token, e nao num
 * modulo novo: o plano manda "amarrar o que existe, nao inventar identidade
 * nova", e este ja e o lugar onde vive o que a tela de endereco NAO pode
 * lembrar sozinha. Ela nao e persistida em `localStorage` de proposito — vale
 * 6 h no servidor e o cabecalho da loja e recarregado a cada abertura, entao
 * ela se renova sozinha; guardar no aparelho so criaria o caso de mandar uma
 * sessao vencida sem nunca ter recarregado a loja, que e um 400 garantido em
 * cima de um cliente que nao fez nada de errado.
 */
export function createQuoteMemory(options?: {
  /**
   * Como buscar uma sessao nova quando o servidor recusa a atual. Ausente
   * (testes antigos, telas sem loja resolvida) desliga a retentativa: o erro
   * sobe igual, sem nenhum comportamento novo.
   */
  refreshSession?: SessionRefresh;
}): QuoteMemory {
  const tokens: Partial<Record<'PICKUP' | 'DELIVERY', string>> = {};
  const previousQuotes: Partial<Record<'PICKUP' | 'DELIVERY', Quote>> = {};
  const compositions: Partial<Record<'PICKUP' | 'DELIVERY', string>> = {};
  let lastMode: 'PICKUP' | 'DELIVERY' = 'DELIVERY';
  let session: string | undefined;
  /**
   * O cabecalho da loja ja respondeu sobre a sessao?
   *
   * `adoptSession(undefined)` conta: e a resposta de uma API que NAO emite o
   * campo, e insistir numa busca depois dela seria transformar "o servidor
   * disse que nao ha" em uma requisicao por cotacao. E por isso que a bandeira
   * e "foi chamado", e nao "tem valor".
   */
  let adopted = false;
  /** Ja buscamos a sessao por conta propria — com ou sem sucesso. */
  let sought = false;
  /** A busca em voo, para chamadas concorrentes esperarem a MESMA. */
  let seeking: Promise<string | undefined> | null = null;
  let acceptedAt = 0;
  let issued = 0;

  /**
   * Devolve a busca pendente, ou `null` quando nao ha nada a fazer.
   *
   * `null` (e nao uma promessa ja resolvida) e deliberado: sem ele, TODA
   * cotacao passaria a esperar um microtask antes de sair, o que muda a ordem
   * em que duas cotacoes disparadas no mesmo tick chegam a rede — e essa ordem
   * e justamente o que a memoria de token existe para respeitar.
   */
  const sessionSearch = (): Promise<string | undefined> | null => {
    if (adopted || sought || !options?.refreshSession) return null;
    if (seeking) return seeking;
    seeking = options
      .refreshSession()
      // Falha (API anterior sem a rota, rede) nao e falha de checkout: a
      // cotacao sai SEM sessao, que e o caminho que o servidor tolera e conta.
      .catch(() => undefined)
      .then((next) => {
        // UMA busca por carga de pagina. Marcado mesmo na falha: um cliente
        // com a rota indisponivel nao pode virar um cliente que pede sessao a
        // cada endereco digitado.
        sought = true;
        seeking = null;
        if (next) session = next;
        return session;
      });
    return seeking;
  };

  return {
    async quote(call, ask) {
      const mine = ++issued;
      // A sessao e buscada ANTES da primeira tentativa para viajar junto dela.
      // Sem isto a primeira cotacao de toda visita sairia sem sessao — e a
      // defesa que a sessao existe para habilitar ficaria teorica para sempre.
      const search = sessionSearch();
      if (search) await search;
      const mode = ask.fulfillment === 'PICKUP' ? 'PICKUP' : 'DELIVERY';
      lastMode = mode;
      // Le `session` na HORA da chamada, e nao uma vez: e o que faz a segunda
      // tentativa levar a sessao renovada em vez da que acabou de ser recusada.
      let sourceQuote: Quote | undefined;
      const composition = JSON.stringify(ask.items ?? null);
      const ask1 = () => {
        // Geographic replay remains useful; a reward rule from different items does not.
        sourceQuote = compositions[mode] === composition ? previousQuotes[mode] : undefined;
        return call({
          ...ask,
          previousQuoteToken: tokens[mode],
          cartSession: session,
        });
      };

      let result: Quote;
      try {
        result = await ask1();
      } catch (error) {
        // UMA recarga, e uma so. Sem laco: se a segunda tentativa tambem
        // falhar, o erro sobe para a tela. Um cliente com o relogio errado, ou
        // uma chave trocada no servidor, nao pode virar um cliente que dispara
        // cotacao para sempre — seria transformar a defesa da cota no ataque
        // que ela existe para impedir.
        if (!options?.refreshSession || !isStaleCartSession(error)) throw error;
        session = (await options.refreshSession().catch(() => undefined)) ?? undefined;
        // Sem sessao nova, a retentativa vai SEM o campo — que e o caminho que
        // o servidor tolera e conta. Melhor uma cotacao contada que um checkout
        // morto por uma defesa nossa.
        result = await ask1();
      }

      result = restoreCouponRule(sourceQuote, result);
      // O CODIGO QUE ESTA COTACAO PERGUNTOU fica preso a ela (02/10/2026): e o
      // que permite a tela distinguir "o servidor recusou ESTE cupom" de "esta
      // cotacao nem perguntou por ele" (pedida antes do login, com outra
      // modalidade, ou por uma corrida perdida) — ver `couponSelectionState`.
      rememberAskedCoupon(result, ask.couponCode);
      if (mine > acceptedAt) {
        acceptedAt = mine;
        // `|| token`: servidor sem token na resposta nao pode APAGAR o que ja
        // funcionava. Nao acontece hoje; custa uma palavra garantir.
        tokens[mode] = result.quoteToken || tokens[mode];
        previousQuotes[mode] = result;
        compositions[mode] = composition;
      }
      return result;
    },
    replayToken: () => tokens[lastMode],
    cartSession: () => session,
    ensureSession: async () => {
      const search = sessionSearch();
      return search ? await search : session;
    },
    adoptSession: (next) => {
      session = next ?? undefined;
      adopted = true;
    },
  };
}
