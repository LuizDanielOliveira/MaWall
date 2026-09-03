/**
 * ENVIAR A RODADA — a decisao, separada da tela para poder ser provada.
 *
 * O DEFEITO QUE ELA FECHA (CACE-08, 02/09/2026). `TableOperationModal.sendDraft`
 * comecava com `if (!draftOrder || (draftOrder.items ?? []).length === 0)
 * return;` — saia SEM toast, sem erro, sem mudar estado. E `draftOrder` vinha do
 * render, refeito por um `refreshAll()` agendado com 420 ms mais a ida e volta
 * da rede; ja o BOTAO era habilitado por `padItemCount`, que soma as linhas
 * OTIMISTAS ainda nao confirmadas. Existia uma janela real (meio segundo a um
 * segundo e meio num tablet de salao) em que o botao estava aceso, o item ja
 * tinha sido gravado no servidor com sucesso, e o toque no botao nao fazia
 * absolutamente nada — em silencio. O garcom toca de novo, ou vai embora
 * achando que a comanda subiu.
 *
 * O SEGUNDO DEFEITO, no mesmo lugar: linha otimista marcada `failed` era
 * simplesmente ignorada. `pendentesValidos` a excluia do total, `aguardarFila`
 * nao a retentava, e o envio seguia com o toast "Rodada NN enviada" sem uma
 * palavra sobre o item que ficou para tras. O cliente pediu, a cozinha nunca
 * soube, e a tela disse que deu certo.
 *
 * A REGRA, e por que ela e conservadora: item otimista que falhou BLOQUEIA o
 * envio. Na duvida entre mandar uma rodada incompleta e segurar a rodada, segura
 * — a tela ja oferece "repetir" e "descartar" para cada linha falha, e as duas
 * decisoes sao do operador, nao nossas. E rascunho ausente NUNCA e silencio: ou
 * a releitura da fonte da verdade encontra o rascunho, ou o operador e avisado.
 */

export type LinhaOtimistaFalha = { key: string };

export type RoundSendDecision =
  /** Ha linha otimista que a fila nao conseguiu gravar. Nao envia. */
  | { acao: "bloqueado-por-falha"; falhas: number }
  /** A fonte da verdade nao tem rascunho com item. Avisa, nao cala. */
  | { acao: "sem-rascunho" }
  /** Pode enviar, e este e o pedido REAL a enviar. */
  | { acao: "enviar"; orderId: string };

export type RoundSendInput = {
  /** Quantas linhas otimistas estao marcadas como falhas AGORA. */
  falhas: number;
  /**
   * O rascunho relido da fonte da verdade DEPOIS de a fila drenar — nunca o
   * capturado no render, que e exatamente o que produzia o no-op silencioso.
   */
  rascunho: { id: string; items?: unknown[] | null } | null;
};

export function decideRoundSend({
  falhas,
  rascunho,
}: RoundSendInput): RoundSendDecision {
  if (falhas > 0) return { acao: "bloqueado-por-falha", falhas };
  if (!rascunho || (rascunho.items ?? []).length === 0) {
    return { acao: "sem-rascunho" };
  }
  return { acao: "enviar", orderId: rascunho.id };
}
