/**
 * A FAIXA "Preco salvo. Antes era R$ X." com o Desfazer, que desce logo
 * depois de salvar um preco (do produto ou de um sabor).
 *
 * O Desfazer (no `ProductHost`) rele o preco no servidor antes de escrever:
 *  - ainda e o que foi salvo: grava o antigo com uma chave NOVA;
 *  - mudou no meio (outra pessoa, outro aparelho): nao desfaz em silencio, a
 *    faixa diz que o preco mudou de novo e mostra o atual;
 *  - falhou: a frase curta fica na faixa e "Desfazer" tenta de novo com a
 *    MESMA chave.
 */
import { useTranslation } from "react-i18next";
import type { OwnerWriteFailure } from "../../../lib/owner-price-model";
import { OwnerIcon } from "../../ui/Icon";
import { useOwner } from "../../use-owner";

export type SavedPrice = {
  productId: string;
  groupId: string | null;
  modifierId: string | null;
  oldCents: number;
  newCents: number;
  phase: "shown" | "checking" | "undoing" | "changed" | "done" | "failed";
  currentCents?: number;
  failure?: OwnerWriteFailure;
  undoKey?: string;
};

export function SavedBanner({ saved, onUndo }: { saved: SavedPrice; onUndo: () => void }) {
  const { t } = useTranslation();
  const { money } = useOwner();
  const working = saved.phase === "checking" || saved.phase === "undoing";

  let text: string;
  let tone: "ok" | "warn" | "fail" = "ok";
  if (saved.phase === "changed") {
    text = t("owner.menu.product.saved.changed", { price: money(saved.currentCents ?? saved.newCents) });
    tone = "warn";
  } else if (saved.phase === "done") {
    text = t("owner.menu.product.saved.done", { price: money(saved.oldCents) });
  } else if (saved.phase === "failed") {
    text = t(`owner.menu.price.failure.${saved.failure ?? "server"}`);
    tone = "fail";
  } else {
    text = t("owner.menu.product.saved.text", { price: money(saved.oldCents) });
  }
  const canUndo = saved.phase === "shown" || saved.phase === "failed" || working;

  return (
    <div className={`ow-saved ow-saved--${tone}`} role="status">
      <span className="ow-saved__icon" aria-hidden="true">
        <OwnerIcon name={tone === "ok" ? "check" : "alert"} />
      </span>
      <span className="ow-saved__text" data-ow-message="">
        {text}
      </span>
      {canUndo ? (
        <button
          type="button"
          className="ow-saved__undo"
          onClick={onUndo}
          disabled={working}
          aria-busy={working || undefined}
        >
          {working ? (
            <OwnerIcon name="retry" className="ow-icon--spin" />
          ) : null}
          {working ? t("owner.menu.product.saved.undoing") : t("owner.menu.product.saved.undo")}
        </button>
      ) : null}
    </div>
  );
}
