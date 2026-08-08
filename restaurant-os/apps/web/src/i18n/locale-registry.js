/**
 * REGISTRO DE CATÁLOGOS POR (IDIOMA, PARTE) — a coordenação que faltava.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * O DEFEITO QUE ISTO CONSERTA (encontrado pelo smoke de jornada, 07/08/2026)
 *
 * O catálogo é NÚCLEO + PARTES lazy: quem abre o app do garçom baixa a parte
 * `waiter` junto com a rota. O idioma vem das configurações da FILIAL, então o
 * app sempre sobe em pt-BR e troca quando a resposta chega. São dois eventos
 * assíncronos independentes, e eles se cruzam.
 *
 * A versão anterior decidia o que recarregar olhando o que JÁ estava carregado:
 *
 *     const openParts = LOCALE_PARTS.filter((p) => loaded.has(`${atual}:${p}`));
 *
 * Se a troca de idioma acontecesse enquanto a parte `waiter` ainda estava EM
 * VOO, ela não aparecia nessa lista — e a parte do idioma NOVO nunca era
 * pedida. Pior: quando a promessa em voo resolvia, ela registrava a parte no
 * idioma ANTIGO e marcava aquele par como carregado, de modo que nada mais
 * voltaria a pedir. O resultado ficava preso: núcleo em inglês, parte `waiter`
 * em português, tela misturada ("Table 03" ao lado de "Minhas mesas"), zero
 * erros no console. Uma filial configurada em `en-US` operava assim.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A JANELA É SIMÉTRICA — as DUAS pontas precisam de guarda
 *
 * A troca de idioma não é um instante, é um INTERVALO: `setAppLanguage` prepara
 * o catálogo novo e só depois chama `changeLanguage`. Durante esse intervalo o
 * idioma ATIVO ainda é o antigo, e uma rota lazy pode ser aberta a qualquer
 * momento dele. Há duas maneiras de uma parte cair fora da troca, e a primeira
 * versão da correção só fechava a primeira:
 *
 *   (A) parte pedida ANTES do prepare, ainda em voo quando ele começa;
 *   (B) parte pedida DEPOIS do prepare já ter olhado a lista de pedidas — seja
 *       enquanto ele ainda carrega, seja na fresta entre ele terminar e o
 *       `changeLanguage` efetivar.
 *
 * Em (B) a parte resolvia comparando com o idioma ATIVO — que ainda era o
 * antigo — concluía "nada mudou", registrava-se só em pt-BR e marcava o par
 * como carregado. Mesmo defeito, mesma tela presa misturada, mesmo silêncio no
 * console: `loaded` faz `register` retornar imediato e o `React.lazy` memoiza o
 * módulo, então `withLocalePart` não roda de novo naquela sessão de página.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A CORREÇÃO, em três regras
 *
 * 1. INTENÇÃO, não estado: o registro guarda as partes PEDIDAS (desde sempre),
 *    não as carregadas. Trocar de idioma prepara todas as pedidas no idioma
 *    novo — inclusive as que ainda estavam chegando.
 * 2. IDIOMA-ALVO explícito: `prepareLocale` marca para onde a troca está indo, e
 *    a marca só cai em `commitLocale`, DEPOIS do `changeLanguage`. Quem pede uma
 *    parte durante o intervalo confere contra o ALVO, não contra o ativo — é o
 *    que fecha a ponta (B). Sem alvo marcado, o alvo é o próprio idioma ativo.
 * 3. LAÇO, não instantâneo: `prepareLocale` repete enquanto aparecerem partes
 *    novas, em vez de tirar um retrato único da lista. Assim uma rota aberta no
 *    meio do carregamento entra no MESMO lote e a troca não acontece antes dela.
 *
 * O módulo é JS puro com dependências injetadas de propósito: é isso que
 * permite exercitar a corrida em `locale-registry.test.mjs` com relógio e
 * carregadores controlados, sem navegador e sem i18next.
 */

/**
 * @param {{
 *   loadBundle: (locale: string, part: string | null) => Promise<unknown>,
 *   applyBundle: (locale: string, bundle: unknown, part: string | null) => void,
 *   activeLocale: () => string,
 * }} dependencies
 */
export function createLocaleRegistry({
  loadBundle,
  applyBundle,
  activeLocale,
}) {
  /** Pares (idioma, parte) já aplicados ao catálogo. */
  const loaded = new Set();
  /** Carregamentos em voo, para deduplicar pedidos simultâneos. */
  const inFlight = new Map();
  /** Partes PEDIDAS em qualquer momento — a intenção, independente do idioma. */
  const requested = new Set();
  /**
   * Idioma para onde uma troca está indo, enquanto ela não efetiva. É o que
   * distingue "o idioma ativo é pt-BR" de "o idioma ativo AINDA é pt-BR".
   * @type {string | null}
   */
  let targetLocale = null;

  const keyOf = (locale, part) => `${locale}:${part ?? "core"}`;

  /** Para onde a tela vai — o alvo da troca em curso, ou o idioma de agora. */
  const destinationLocale = () => targetLocale ?? activeLocale();

  function register(locale, part) {
    const key = keyOf(locale, part);
    if (loaded.has(key)) return Promise.resolve();
    const pending = inFlight.get(key);
    if (pending) return pending;
    const promise = Promise.resolve()
      .then(() => loadBundle(locale, part))
      .then((bundle) => {
        applyBundle(locale, bundle, part);
        loaded.add(key);
      })
      .finally(() => {
        inFlight.delete(key);
      });
    inFlight.set(key, promise);
    return promise;
  }

  return {
    /** Núcleo do idioma. */
    ensureCore(locale) {
      return register(locale, null);
    },

    /**
     * Parte lazy no idioma que a tela mostra AGORA e, se uma troca estiver em
     * curso ou acontecer durante o carregamento, também no idioma de DESTINO.
     *
     * Os dois são necessários e por motivos diferentes: o de agora porque a
     * rota vai montar imediatamente e não pode exibir chave crua; o de destino
     * porque, sem ele, esta parte ficaria registrada só no idioma velho e a
     * tela travaria misturada para sempre.
     */
    async ensurePart(part) {
      requested.add(part);
      const startingLocale = activeLocale();
      await register(startingLocale, part);
      const destination = destinationLocale();
      if (destination !== startingLocale) {
        await register(destination, part);
      }
    },

    /**
     * Tudo o que o idioma novo precisa ANTES da troca: o núcleo e todas as
     * partes já pedidas — carregadas, em voo, ou pedidas enquanto isto roda.
     *
     * O núcleo vem PRIMEIRO, e não em paralelo, porque os dois se encontram na
     * mesma árvore `translation` com mesclagem profunda e sobrescrita: o
     * núcleo declara `waiter.common.*` e a parte declara o resto de `waiter`.
     * Quem chega por último vence nas chaves em comum, então a ordem é a
     * garantia de que a parte — mais específica — fique por cima.
     *
     * O laço existe porque `requested` CRESCE durante o await: uma rota aberta
     * no meio do carregamento acrescenta a parte dela depois de qualquer
     * retrato que tivéssemos tirado. O laço termina porque a lista de partes é
     * finita e cada volta só olha o que ainda não foi tratado.
     */
    async prepareLocale(locale) {
      targetLocale = locale;
      await register(locale, null);
      const handled = new Set();
      for (;;) {
        const missing = [...requested].filter((part) => !handled.has(part));
        if (missing.length === 0) break;
        missing.forEach((part) => handled.add(part));
        await Promise.all(missing.map((part) => register(locale, part)));
      }
    },

    /**
     * Encerra a troca: chamado DEPOIS do `changeLanguage`, quando o idioma ativo
     * finalmente é o alvo. Antes disso a marca precisa continuar de pé, senão a
     * fresta entre "preparei" e "troquei" volta a existir.
     *
     * Só limpa se o alvo ainda for este: duas trocas encavaladas (a filial
     * responde duas vezes, o usuário troca e desfaz) fazem a segunda mandar, e o
     * commit da primeira não pode derrubar o alvo da segunda.
     */
    commitLocale(locale) {
      if (targetLocale === locale) targetLocale = null;
    },

    /** Diagnóstico (usado nos testes e por quem for depurar a troca). */
    state() {
      return {
        loaded: [...loaded].sort(),
        requestedParts: [...requested].sort(),
        inFlight: [...inFlight.keys()].sort(),
        targetLocale,
      };
    },
  };
}
