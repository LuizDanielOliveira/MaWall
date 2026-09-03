/**
 * "SAIU PAPEL?" — a maquina de estados que separa TENTAR de IMPRIMIR.
 *
 * O DEFEITO QUE ELA FECHA (02/09/2026). `PrintButton.handlePrint` gravava a
 * auditoria `document.printed` e ligava `printedOnce` ANTES de chamar
 * `window.print()`. Nada depois disso conferia coisa alguma: o listener de
 * `afterprint` so tirava uma classe de CSS. E `printedOnce` e a ENTRADA de
 * `podeCarimbarImpressao` (channel-auto-print.js), que grava carimbo
 * PERMANENTE de "esta comanda ja saiu NESTE aparelho" e derruba o claim.
 *
 * Resultado: cancelar no dialogo do sistema, impressora offline e papel
 * acabado produziam o mesmo carimbo que uma comanda impressa. O pedido saia da
 * fila de auto-print para sempre — o modo de falha que o proprio docblock de
 * `channel-auto-print.js` diz ter fechado, alcancavel de novo pelo caminho
 * "clicou Imprimir e cancelou".
 *
 * POR QUE `afterprint` NAO BASTA. Ele dispara TAMBEM no cancelamento: a
 * especificacao nao distingue "imprimiu" de "fechou o dialogo". Entao ele e
 * usado aqui como GATILHO DA PERGUNTA, nunca como resposta. Quem responde e o
 * operador, que e a unica testemunha do papel.
 *
 * FAIL-CLOSED: qualquer desfecho que nao seja um "sim" explicito deixa
 * `printedOnce` falso. Fechar a previa sem responder, responder "nao saiu" ou
 * abandonar a aba resultam em NENHUM carimbo permanente — e o claim expira e
 * devolve o pedido a fila, que e o caminho de recuperacao ja desenhado.
 */

export type PrintStage =
  /** Nada em voo. */
  | "idle"
  /** `window.print()` chamado; o dialogo do sistema esta na tela. */
  | "dialog"
  /** `afterprint` chegou: dialogo fechado, desfecho DESCONHECIDO. */
  | "asking"
  /** O operador confirmou que o papel saiu. */
  | "confirmed"
  /** O operador disse que nao saiu. */
  | "denied";

export type PrintEvent =
  | "print-requested"
  | "afterprint"
  | "paper-confirmed"
  | "paper-denied"
  | "preview-closed";

export function nextPrintStage(
  stage: PrintStage,
  event: PrintEvent,
): PrintStage {
  switch (event) {
    case "print-requested":
      return "dialog";
    case "afterprint":
      // So o dialogo em voo vira pergunta. Um `afterprint` avulso (Ctrl+P do
      // proprio operador, extensao, atalho do sistema) nao pode inventar uma
      // pergunta sobre um documento que este botao nao mandou imprimir.
      return stage === "dialog" ? "asking" : stage;
    case "paper-confirmed":
      return stage === "asking" ? "confirmed" : stage;
    case "paper-denied":
      return stage === "asking" ? "denied" : stage;
    case "preview-closed":
      // A PERGUNTA SEGURA A PREVIA (03/09/2026). Ate esta data fechar a previa
      // com a pergunta na tela devolvia o estagio a ocioso: a pergunta sumia
      // sem resposta, nenhum carimbo nascia (fail-closed, correto) e o claim
      // expirava reoferecendo a MESMA comanda — o operador via a mesma folha
      // de novo sem entender por que. Quem responde e a unica testemunha do
      // papel, entao a pergunta so sai da tela respondida; fechar em qualquer
      // outro estagio continua devolvendo a ocioso.
      return stage === "asking" ? "asking" : "idle";
    default:
      return stage;
  }
}

/** O unico estado que autoriza o carimbo permanente e a auditoria de papel. */
export function paperConfirmed(stage: PrintStage): boolean {
  return stage === "confirmed";
}

/** A previa mostra a pergunta enquanto o desfecho e desconhecido. */
export function shouldAskForPaper(stage: PrintStage): boolean {
  return stage === "asking";
}
