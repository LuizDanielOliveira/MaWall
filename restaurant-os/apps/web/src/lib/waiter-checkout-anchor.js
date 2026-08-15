/**
 * A QUEM PERTENCE O VALOR NO CAMPO DE RECEBIMENTO — uma decisao so, testavel.
 *
 * POR QUE ISTO EXISTE. A tela de recebimento tinha DOIS efeitos disputando o
 * mesmo estado: um semeava o campo com o restante da conta (guardado por
 * `[bill?.id]`) e outro limpava tudo quando a SESSAO mudava (guardado por
 * `[tableSession?.id]`). Eles pareciam independentes e nao eram.
 *
 * `GET /api/tables` traz a conta EMBUTIDA na sessao aberta
 * (tables.service.ts: `sessions.select.bill`). Entao, na resposta dessa
 * unica requisicao, `tableSession?.id` e `bill?.id` deixam de ser nulos NO
 * MESMO commit. React roda efeitos na ordem de declaracao: o de semeadura
 * escrevia "132,00" no campo e o de reset, logo em seguida, escrevia "" e
 * zerava o ref da semeadura. Nenhuma dependencia mudava depois disso, entao
 * nenhum dos dois voltava a rodar.
 *
 * O resultado era o pior defeito possivel no caminho do dinheiro: o garcom
 * abria «Receber» e encontrava o campo VAZIO e a CTA cinza — `amountCents`
 * nulo desabilita o botao — sem uma linha dizendo por que. So saia dali quem
 * adivinhasse tocar num atalho de valor. O gate de navegador, que clica direto
 * na CTA, viu; o smoke de jornada nao viu porque toca em «Pagamento total»
 * antes, que e justamente o atalho que contorna o defeito.
 *
 * A correcao nao e reordenar os efeitos: ordem de declaracao e invisivel e a
 * proxima refatoracao a quebra de novo, em silencio, no fluxo mais critico do
 * sistema. A correcao e existir UMA decisao, pura, que recebe o que a tela ja
 * ancorou e o alvo atual e devolve o que fazer. Sem efeito que desfaz efeito.
 */

/**
 * @typedef {object} CheckoutAnchor
 * @property {string | null} sessionId sessao cujo estado da tela ja foi montado
 * @property {string | null} billId conta cujo valor ja foi semeado no campo
 */

/** Nada ancorado ainda — o estado com que a tela nasce. */
export const EMPTY_CHECKOUT_ANCHOR = Object.freeze({
  sessionId: null,
  billId: null,
});

/**
 * O que a tela deve fazer diante do alvo atual.
 *
 * @param {CheckoutAnchor} anchor o que ja esta ancorado na tela
 * @param {object} target
 * @param {string | null | undefined} target.sessionId sessao aberta da mesa
 * @param {string | null | undefined} target.billId conta da sessao
 * @param {number} target.remainingCents restante do alvo de cobranca AGORA
 * @returns {{
 *   changed: boolean,
 *   anchor: CheckoutAnchor,
 *   resetSession: boolean,
 *   seedCents: number | null,
 *   clearAmount: boolean,
 * }}
 */
export function nextCheckoutAnchor(anchor, target) {
  const sessionId = target?.sessionId ?? null;
  const billId = target?.billId ?? null;

  /*
   * SEM SESSAO NAO SE ANCORA NADA — e, sobretudo, nao se DESANCORA.
   *
   * Este ramo protege o fim da jornada. Ao liberar a mesa, o servidor fecha a
   * sessao e `GET /api/tables` volta sem sessao aberta: `sessionId` cai de "S"
   * para `null`. Tratar isso como "mudou de mesa" faria a tela limpar
   * `releaseComplete` e o recibo de «Mesa liberada» — que a tela acabou de
   * conquistar — virava "Mesa sem atendimento aberto", um beco logo apos o
   * sucesso. Mesa nenhuma tambem e o estado de carregamento e o de mesa
   * inexistente: nenhum dos tres e lugar de reancorar cobranca.
   */
  if (sessionId === null) {
    return {
      changed: false,
      anchor,
      resetSession: false,
      seedCents: null,
      clearAmount: false,
    };
  }

  const sessionChanged = anchor.sessionId !== sessionId;
  const billChanged = anchor.billId !== billId;

  /*
   * NADA MUDOU DE ALVO: nao toque no campo.
   *
   * Este ramo e o que preserva o valor digitado quando so o `remainingCents`
   * se move — refetch ao voltar do foco depois da maquininha, outro operador
   * lancando um item. Reescrever ali trocaria "R$ 200,00 que o cliente
   * entregou" pelo restante novo debaixo do dedo do garcom, e o troco sairia
   * errado. Quem avisa que a conta se moveu e a faixa `remainingChanged`, que
   * bloqueia a CTA e oferece o novo valor.
   */
  if (!sessionChanged && !billChanged) {
    return {
      changed: false,
      anchor,
      resetSession: false,
      seedCents: null,
      clearAmount: false,
    };
  }

  return {
    changed: true,
    anchor: { sessionId, billId },
    // Trocar de mesa nao pode carregar recibo, divisao nem confirmacao de
    // liberacao da mesa anterior.
    resetSession: sessionChanged,
    // Ha conta: o campo nasce com o alvo de cobranca. Este e o caminho de
    // chegada normal — e o que ficava vazio.
    seedCents: billId === null ? null : target.remainingCents,
    // Mesa nova SEM conta: o campo da mesa anterior tem de sair da tela. Sem
    // conta e sem troca de mesa nao ha o que limpar.
    clearAmount: billId === null && sessionChanged,
  };
}
