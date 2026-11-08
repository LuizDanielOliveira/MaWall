/**
 * IMPRIMIR PELA JANELA DO SISTEMA, SEM INTERROGATORIO.
 *
 * De 02/09 a 07/11/2026 a previa perguntava "A comanda saiu no papel?" depois
 * de todo dialogo do sistema, e a pergunta SEGURAVA a previa: Fechar, X e Esc
 * nao respondiam ate alguem clicar "Sim, saiu". No tema escuro a faixa ainda
 * saia branca (a cor dela, `--ros-surface-2`, nao existe no tema e caia no
 * branco do fallback), com o "Nao saiu" e a explicacao em letra clara sobre o
 * branco. O dono chamou de modal bugado: a cada comanda automatica, a mesma
 * pergunta numa faixa branca.
 *
 * DECISAO DO DONO (07/11/2026): o dialogo do sistema fechou, a impressao conta
 * como feita e a previa fecha sozinha. `afterprint` dispara tambem no
 * cancelamento; quem cancela de proposito fechou a comanda, e se o papel nao
 * saiu o botao Imprimir do cartao (Cozinha, Bar, Pedidos) imprime de novo.
 *
 * O que continua valendo: um `afterprint` avulso (Ctrl+P do operador,
 * extensao, atalho do sistema) nao conta como impressao de um documento que
 * este botao nao mandou imprimir, e o clique em Imprimir sozinho nao e papel.
 */

export type PrintStage =
  /** Nada em voo. */
  | "idle"
  /** `window.print()` chamado; o dialogo do sistema esta na tela. */
  | "dialog"
  /** O dialogo deste botao fechou: a impressao conta como feita. */
  | "printed";

export type PrintEvent = "print-requested" | "afterprint" | "preview-closed";

export function nextPrintStage(
  stage: PrintStage,
  event: PrintEvent,
): PrintStage {
  switch (event) {
    case "print-requested":
      return "dialog";
    case "afterprint":
      return stage === "dialog" ? "printed" : stage;
    case "preview-closed":
      return "idle";
    default:
      return stage;
  }
}

/** O dialogo do sistema esta aberto: nada mais imprime ate ele fechar. */
export function printDialogOpen(stage: PrintStage): boolean {
  return stage === "dialog";
}

/** O unico estado que autoriza o carimbo de impressa e a auditoria. */
export function printFinished(stage: PrintStage): boolean {
  return stage === "printed";
}
