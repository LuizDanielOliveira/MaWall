/**
 * A MAQUININHA COMO PERIFERICO — as decisoes que as duas telas compartilham.
 *
 * Existe fora dos componentes porque as mesmas tres perguntas aparecem em
 * lugares que nunca renderizam juntos: o garcom, que cobra, e o painel do
 * lojista, que pareia. Duplicar a resposta nos dois faria as telas divergirem
 * no primeiro ajuste — e a divergencia mais cara deste fluxo e silenciosa
 * (a maquininha nao acende e ninguem ve erro nenhum).
 *
 * Nada aqui fala com a rede nem com o React. Tudo e funcao pura, e por isso
 * tudo e provavel em `node:test` sem subir navegador.
 */

/** O que o servidor recusa com 503 quando nao da para falar com o aparelho. */
const UNAVAILABLE_CODE = "POINT_TERMINAL_UNAVAILABLE";

/**
 * O texto do stop-ship, que chega com 409 e nao com 503.
 *
 * Sao coisas diferentes: 503 e "esta filial nao tem como cobrar" (conta,
 * aparelho, modo), e este 409 e "o PRODUTO nao esta liberado" — a certificacao
 * de TEF ainda nao fechou. Vesti-lo de indisponibilidade da filial mandaria o
 * dono parear maquininha para destravar algo que nao depende dele.
 */
const TERMINAL_DISABLED_MESSAGE = "Cartao na maquininha indisponivel neste momento";

/**
 * A MAQUININHA SO APARECE COM AUTORIDADE EXPLICITA DO SERVIDOR.
 *
 * Identico a `canOfferPixOnline`, e nao por simetria: `TERMINAL_PAYMENTS` nasce
 * `false` e atras de `BLK_TEF_001_NOT_CERTIFIED`. Sem esta guarda, a secao
 * inteira apareceria em toda instalacao com um botao que so sabe responder 409
 * — a promessa vazia que a tela do garcom existe para nao fazer.
 *
 * Carregando, resposta antiga e erro NAO viram permissao: dinheiro nao usa
 * default otimista.
 */
export function canOfferTerminalCharge(state) {
  return (
    state?.releaseCapabilitiesKnown === true &&
    state.releaseCapabilities?.TERMINAL_PAYMENTS === true
  );
}

/**
 * A capability caiu ENTRE a leitura e o toque.
 *
 * A tela le a autoridade uma vez e o turno dura horas; desligar o stop-ship no
 * meio dele deixa um garcom com a secao aberta. O 409 precisa carregar a
 * mensagem especifica para nao vestir um conflito financeiro REAL — por
 * exemplo, outra cobranca ativa na mesma conta — de "produto desligado".
 */
export function isTerminalDisabledError(error) {
  if (error === null || typeof error !== "object") return false;
  if (error.status !== 409) return false;
  const payload =
    error.payload !== null && typeof error.payload === "object"
      ? error.payload
      : null;
  const payloadMessage =
    payload && "message" in payload ? payload.message : null;
  return (
    error.message === TERMINAL_DISABLED_MESSAGE ||
    payloadMessage === TERMINAL_DISABLED_MESSAGE
  );
}

/**
 * OS SEIS MOTIVOS, e nao um balde de "indisponivel".
 *
 * Espelha `PointUnavailableReason` do servidor. A lista e exportada porque o
 * contrato de i18n a percorre: um motivo novo do lado de la nasce aqui SEM
 * frase, e o teste reprova antes de o garcom ler a chave crua na tela.
 *
 * Nao ha default nem "outros" de proposito. Um balde faria o motivo novo cair
 * numa frase generica ("nao foi possivel cobrar"), que e exatamente a resposta
 * que nao ajuda ninguem: cada um destes tem uma saida DIFERENTE, e tres deles
 * sao resolvidos por pessoas diferentes.
 */
export const POINT_UNAVAILABLE_REASONS = Object.freeze([
  "NO_ACCOUNT_LINKED",
  "ACCOUNT_REVOKED",
  "CREDENTIAL_UNREADABLE",
  "NO_TERMINAL_PAIRED",
  "TERMINAL_NOT_ACCEPTING",
  "DISABLED_FOR_BRANCH",
  // O provedor nao respondeu ao listar aparelhos ou trocar o modo de um
  // (03/09/2026): saia como 500 em ingles; agora e o setimo motivo, com a
  // mesma saida do CREDENTIAL_UNREADABLE — esperar e tentar de novo.
  "PROVIDER_UNREACHABLE",
]);

/**
 * QUEM RESOLVE CADA MOTIVO. E o destino, nao o rotulo do botao.
 *
 *  - `LINK_ACCOUNT`: so o dono, e em outra tela (o painel vizinho de
 *    Recebimento). Nem o garcom nem esta tela conseguem consertar.
 *  - `PAIR_TERMINAL` / `ENABLE_REMOTE`: o dono, no painel de pareamento — sao
 *    botoes DIFERENTES: "procurar maquininhas" e "ligar o modo integrado" nao
 *    levam ao mesmo lugar, e trata-los como um so faria o lojista procurar um
 *    aparelho que ja esta pareado.
 *  - `RETRY`: a credencial esta ilegivel AGORA. E o unico motivo transitorio da
 *    lista, e o unico em que tocar de novo tem chance de funcionar.
 *  - `CALL_MANAGER`: desligado por decisao da filial. Nao e defeito; insistir
 *    nao muda nada.
 */
export const POINT_UNAVAILABLE_ACTION = Object.freeze({
  NO_ACCOUNT_LINKED: "LINK_ACCOUNT",
  ACCOUNT_REVOKED: "LINK_ACCOUNT",
  CREDENTIAL_UNREADABLE: "RETRY",
  NO_TERMINAL_PAIRED: "PAIR_TERMINAL",
  TERMINAL_NOT_ACCEPTING: "ENABLE_REMOTE",
  DISABLED_FOR_BRANCH: "CALL_MANAGER",
  PROVIDER_UNREACHABLE: "RETRY",
});

/**
 * O motivo que veio na recusa, ou `null` se a recusa foi outra coisa.
 *
 * Le o `code` ANTES do status: um 503 do balanceador (provedor fora do ar,
 * deploy em andamento) tambem chega como 503 e nao carrega motivo nenhum.
 * Confiar so no status vestiria uma queda de rede de "nenhuma maquininha
 * pareada" e mandaria o lojista parear um aparelho que ja esta pareado.
 *
 * Um motivo que este cliente nao conhece devolve `null`, e nao ele mesmo: sem
 * frase no catalogo, devolve-lo faria a tela imprimir a chave crua.
 */
export function pointUnavailableReason(error) {
  if (error === null || typeof error !== "object") return null;
  const payload =
    error.payload !== null && typeof error.payload === "object"
      ? error.payload
      : null;
  if (payload?.code !== UNAVAILABLE_CODE) return null;
  const reason = payload.reason;
  return POINT_UNAVAILABLE_REASONS.includes(reason) ? reason : null;
}

/**
 * A chave de frase daquele motivo, na superficie que perguntou.
 *
 * Sao dois catalogos porque sao dois carregamentos: `waiter.*` viaja na parte
 * lazy do garcom e `settings.*` na parte de Configuracoes — uma tela nunca tem
 * as chaves da outra em memoria. E o texto tambem nao serve: o garcom precisa
 * saber como cobrar ESTA conta agora, e o lojista precisa saber o que clicar.
 */
export function pointUnavailableTextKey(surface, reason) {
  if (!POINT_UNAVAILABLE_REASONS.includes(reason)) return null;
  if (surface === "waiter") {
    return `waiter.checkout.terminal.unavailable.${reason}`;
  }
  if (surface === "settings") {
    return `settings.pointTerminal.unavailable.${reason}`;
  }
  return null;
}

/**
 * A COBRANCA MORREU: nao ha mais nada para esperar dela.
 *
 * `CANCELED` e `ERROR` sao finais e SEM dinheiro. Enquanto a tela tratar uma
 * cobranca morta como viva, ela continua bloqueando o registro manual — e a
 * mesa fica presa numa espera que nunca termina, sem nenhuma forma de fechar a
 * conta. Foi o mesmo defeito que o Pix online resolveu com `pixMorto`.
 */
export function terminalChargeIsDead(charge) {
  if (!charge) return false;
  return charge.state === "CANCELED" || charge.state === "ERROR";
}

/**
 * A COBRANCA ESTA VIVA: existe dinheiro em jogo AGORA nesta conta.
 *
 * Inclui `FINISHED` ainda nao liquidado de proposito — o cliente ja pagou e o
 * servidor ainda esta gravando. Solta-la ali deixaria o garcom anotar o mesmo
 * valor a mao no segundo seguinte, e a conta receberia dois pagamentos.
 */
export function terminalChargeIsLive(charge) {
  return charge !== null && charge !== undefined && !terminalChargeIsDead(charge);
}

/**
 * VALE PERGUNTAR AO SERVIDOR DE NOVO?
 *
 * Enquanto a cobranca esta viva e ainda nao virou pagamento na comanda. Parar
 * no `FINISHED` deixaria a tela do garcom mostrando "aprovado" com a conta
 * ainda em aberto; continuar depois do `settled` seria bater no servidor para
 * sempre por uma resposta que nao muda mais.
 */
export function terminalChargeNeedsPoll(charge) {
  return terminalChargeIsLive(charge) && charge.settled !== true;
}

/**
 * O QUE FAZER COM O VEREDITO DO CANCELAMENTO — o ponto mais delicado da tela.
 *
 * Cancelar e uma CORRIDA: o garcom toca no botao no mesmo segundo em que o
 * cliente encosta o cartao. Os tres desfechos sao materialmente diferentes e
 * nenhum deles e "deu erro":
 *
 *  - `CANCELED`: a maquininha parou. Volta ao inicio, sem cobranca.
 *  - `ALREADY_PAID`: chegou tarde — O CLIENTE JA PAGOU. Este e o caso que a
 *    tela nao pode errar. Ele chega pelo caminho do botao de cancelar, e a
 *    tentacao e pintar tudo o que volta dali de vermelho; fazer isso diria ao
 *    garcom que a cobranca falhou sobre um cartao que JA foi debitado, e ele
 *    cobraria de novo. Por isso `tone: "success"` e a cobranca CONTINUA VIVA
 *    ate liquidar — quem carimba pago e o servidor, nunca este clique.
 *  - `UNKNOWN`: nao deu para saber. Nao pode dizer que cancelou nem que pagou;
 *    diz que nao deu para confirmar e manda conferir na maquininha. A cobranca
 *    fica aberta e a consulta autoritativa resolve.
 */
export function terminalCancelPlan(verdict) {
  if (verdict === "ALREADY_PAID") {
    return {
      verdict,
      keepCharge: true,
      tone: "success",
      messageKey: "waiter.checkout.terminal.cancelVerdict.alreadyPaid",
    };
  }
  if (verdict === "CANCELED") {
    return {
      verdict,
      keepCharge: false,
      tone: "neutral",
      messageKey: "waiter.checkout.terminal.cancelVerdict.canceled",
    };
  }
  /*
   * Qualquer outro valor cai aqui, e cai na FRASE DO INCERTO — nunca na do
   * cancelado. Um veredito novo do servidor que este cliente nao conhece nao
   * pode ser lido como "a maquininha parou": seria afirmar sobre dinheiro a
   * partir de uma palavra que nao entendemos.
   */
  return {
    verdict: "UNKNOWN",
    keepCharge: true,
    tone: "warning",
    messageKey: "waiter.checkout.terminal.cancelVerdict.unknown",
  };
}

/**
 * A SITUACAO QUE O PAINEL DESENHA. Deriva do retrato inteiro, e nao de um flag.
 *
 * `MODO_AUTONOMO` e o estado que mais engana e por isso tem nome proprio: a
 * maquininha esta pareada, ativa, aparece na lista — e IGNORA tudo o que o
 * sistema manda. O lojista jura que esta tudo certo, o garcom toca "Debito", e
 * nada acende no aparelho. Sem este ramo, a tela mostraria exatamente o mesmo
 * que mostra para uma maquininha funcionando.
 *
 * `INATIVA` e diferente de `SEM_MAQUININHA`: existe uma linha pareada que
 * alguem desligou. Colapsar as duas mandaria o lojista procurar um aparelho
 * que ja esta ali, esperando um clique em "ativar".
 */
export function terminalPanelSituation(view) {
  if (!view) return "SEM_CONTA";
  if (view.accountLinked !== true) return "SEM_CONTA";
  const terminals = Array.isArray(view.terminals) ? view.terminals : [];
  if (terminals.length === 0) return "SEM_MAQUININHA";
  const ativas = terminals.filter((terminal) => terminal.active === true);
  if (ativas.length === 0) return "INATIVA";
  if (!ativas.some((terminal) => terminal.acceptsRemoteOrders === true)) {
    return "MODO_AUTONOMO";
  }
  return "PRONTA";
}

/** Todas as situacoes que `terminalPanelSituation` pode devolver. */
export const TERMINAL_PANEL_SITUATIONS = Object.freeze([
  "SEM_CONTA",
  "SEM_MAQUININHA",
  "INATIVA",
  "MODO_AUTONOMO",
  "PRONTA",
]);

/**
 * O metodo com que a cobranca da maquininha entra na comanda.
 *
 * `CARD_TERMINAL_*` e NAO `*_MACHINE`, e a diferenca nao e cosmetica: as duas
 * linhas de maquininha antigas descrevem o aparelho de OUTRA adquirente, cujo
 * valor o operador digita a mao e confere no extrato dela. Esta cobranca saiu
 * do sistema e caiu na conta Mercado Pago da filial. Devolver `DEBIT_MACHINE`
 * aqui jogaria a venda na conferencia errada — e ela so apareceria como falta
 * no fechamento, semanas depois, sem nada apontando de onde veio.
 *
 * Sao dois valores e nao um porque debito liquida em D+1 e credito em D+30 (ou
 * por parcela): colapsa-los somaria dinheiro que ja esta na conta com dinheiro
 * que o provedor ainda deve.
 */
export function terminalChargeMethod(kind) {
  return kind === "debit" ? "CARD_TERMINAL_DEBIT" : "CARD_TERMINAL_CREDIT";
}
