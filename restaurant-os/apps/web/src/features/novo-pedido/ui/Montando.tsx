import { Undo2, X } from "lucide-react";
import { useNp } from "../np-context";
import type { HeldBuild } from "../model/draft";
import { glue } from "../model/board-layout";

/*
 * A MONTAGEM GUARDADA NA SACOLA (Quadro do cardapio): uma linha da altura das
 * outras, "Montando · <produto>", com Retomar e o X que descarta com Desfazer
 * no lugar (sem toast). O nome inteiro vai no aria-label e no title.
 * Comentario sem acento (catraca de i18n).
 */
export function HeldRow({ held }: { held: HeldBuild }) {
  const np = useNp();
  const { t } = np;
  const full = [t("novoPedido.quadro.held", { name: held.name }), held.note ? t("novoPedido.cart.itemNote", { note: held.note }) : ""]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="np-line np-held-line" data-line="" data-held={held.key} data-hold="" title={full}>
      <span className="np-held-nm" aria-hidden="true">
        <b>{t("novoPedido.quadro.heldTag")}</b>
        {` · ${glue(held.name)}`}
      </span>
      <button
        type="button"
        className="np-link np-held-resume"
        aria-label={t("novoPedido.quadro.resumeAria", { name: full })}
        onClick={() => np.act.resumeBuild(held.key)}
      >
        {t("novoPedido.quadro.resume")}
      </button>
      <button
        type="button"
        className="np-icon-btn np-held-x"
        aria-label={t("novoPedido.quadro.discardAria", { name: held.name })}
        onClick={() => np.act.discardBuild(held.key)}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export function HeldUndo() {
  const np = useNp();
  const undo = np.ui.heldUndo;
  if (!undo) return null;
  return (
    <div className="np-removed" data-line="">
      <span>{np.t("novoPedido.quadro.discarded", { name: undo.build.name })}</span>
      <button type="button" id="np-undo-held" className="np-link" onClick={np.act.undoDiscardBuild}>
        <Undo2 size={16} aria-hidden="true" />
        {np.t("novoPedido.cart.undo")}
      </button>
      <i className="np-fuse" aria-hidden="true" />
    </div>
  );
}
