import type { ReactNode } from "react";
import { Banknote, CreditCard, QrCode } from "lucide-react";
import type { Np } from "../np-context";
import type { PayMethod } from "../model/draft";
import { nudge } from "./nudge";
import { HeldRow, HeldUndo } from "./Montando";
import { LineRow, Removed } from "./SacolaLinha";

/*
 * AS PECAS DA SACOLA QUE NAO SAO COMPONENTES: a ordem das linhas, o estado da
 * observacao, as formas de pagamento, o texto do Falta, o erro do envio e o
 * aceno do botao que falta algo. Moram fora de `Sacola.tsx` para o arquivo de
 * componente so exportar componente (react-refresh); a Sacola e a Comanda viva
 * usam as mesmas pecas.
 *
 * Comentario sem acento (catraca de i18n).
 */

/**
 * As linhas da comanda em ordem: cada linha (com o Desfazer da que saiu no
 * lugar dela) e, depois, as montagens guardadas ("Montando"). A guardada que
 * esta aberta agora (retomada) fica no rascunho ate virar linha, mas aparece
 * so como a montagem aberta (nunca duas vezes). Vale para a Sacola e para a
 * Comanda viva.
 */
export function cartRows(np: Np) {
  const { ui, draft } = np;
  // A montagem em curso, mesmo com a aba Sacola por cima (L2-4).
  const building = ui.build && !ui.build.editKey ? ui.build : null;
  const rows: ReactNode[] = [];
  draft.lines.forEach((line, index) => {
    if (ui.removed && ui.removed.index === index) rows.push(<Removed key={`rm${ui.removed.line.key}`} id="np-undo-line" />);
    rows.push(<LineRow key={line.key} line={line} />);
  });
  if (ui.removed && ui.removed.index >= draft.lines.length) {
    rows.push(<Removed key={`rm${ui.removed.line.key}`} id="np-undo-line" />);
  }
  const held = draft.held ?? [];
  const openKey = building?.holdKey;
  held.forEach((item, index) => {
    if (ui.heldUndo && ui.heldUndo.index === index) rows.push(<HeldUndo key={`hu${ui.heldUndo.at}`} />);
    if (item.key !== openKey) rows.push(<HeldRow key={`h${item.key}`} held={item} />);
  });
  if (ui.heldUndo && ui.heldUndo.index >= held.length) rows.push(<HeldUndo key={`hu${ui.heldUndo.at}`} />);
  // Itens em montagem (a quantidade de cada uma, como o "montando" de hoje).
  const montando = (building ? building.qty : 0) + held.reduce((sum, item) => sum + (item.key === openKey ? 0 : item.qty), 0);
  return { rows, held, openKey, building, montando };
}

/**
 * A observacao da entrega so existe com o servidor que a guarda
 * ("delivery-note"); texto ja escrito nunca some (o botao fica e avisa).
 */
export function noteState(np: Np) {
  const { draft } = np;
  const dropped = draft.channel === "entrega" && !np.deliveryNote && Boolean(draft.note.trim());
  const allowed = draft.channel !== "entrega" || np.deliveryNote || dropped;
  return { dropped, allowed };
}

export const METHODS: Array<{ id: PayMethod; icon: typeof Banknote; key: string }> = [
  { id: "dinheiro", icon: Banknote, key: "cash" },
  { id: "cartao", icon: CreditCard, key: "card" },
  { id: "pix", icon: QrCode, key: "pix" },
];

/** "Falta: X." do que falta agora (os codigos de `rules.ts`, sem inventar nenhum). */
export function missingText(np: Np): string {
  const { t, missing } = np;
  if (!missing) return "";
  const what =
    missing.code === "finishBuild"
      ? t("novoPedido.missing.finishBuild", { name: (missing.name ?? "").slice(0, 24) })
      : missing.count !== undefined
        ? t(`novoPedido.missing.${missing.code}`, { count: missing.count })
        : t(`novoPedido.missing.${missing.code}`, {
            total: missing.total != null ? np.money(missing.total) : "",
            max: missing.max != null ? np.money(missing.max) : "",
            name: missing.name ?? "",
          });
  return t("novoPedido.missing.label", { what });
}

/** O envio parou por um motivo que nao e "falta" (outra aba, canal, incerto, recusa). */
export function submitError(np: Np): boolean {
  const state = np.draft.submit.state;
  return state === "elsewhere" || state === "unknown" || state === "refused" || np.missing?.code === "channelOff";
}

/**
 * O botao que falta algo (Comanda viva): ele balanca no lugar (o sinal da
 * casa) e o campo que o "Falta" pede acende depois que o foco chega nele.
 */
export function pointToMissing(button: Element | null) {
  nudge(button);
  window.setTimeout(() => {
    const target = document.activeElement;
    if (!(target instanceof HTMLElement) || !target.closest(".np-modal") || target.matches(".np-primary")) return;
    target.classList.remove("npk-flash");
    void target.offsetWidth;
    target.classList.add("npk-flash");
    window.setTimeout(() => target.classList.remove("npk-flash"), 1_100);
  }, 120);
}
