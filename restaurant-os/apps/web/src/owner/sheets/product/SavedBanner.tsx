/**
 * A FAIXA "Preco salvo. Antes era R$ X." com o Desfazer, que desce logo
 * depois de salvar um preco (do produto ou de um sabor).
 *
 * O Desfazer (no `ProductHost`) grava o antigo com uma chave NOVA e com
 * `expectedPriceCents` (o servidor so grava se o preco ainda for o salvo; o
 * servidor antigo cai no jeito de antes, que rele e so entao grava):
 *  - deu certo: "Pronto: voltou para R$ X";
 *  - mudou no meio (outra pessoa, outro aparelho): nada foi gravado; a faixa
 *    diz que outra pessoa ja mudou o preco e mostra o atual;
 *  - falhou: a frase curta fica na faixa e "Desfazer" tenta de novo com a
 *    MESMA chave.
 *
 * Embaixo, em linha propria e mais larga, o que foi para cada canal na
 * escrita que a faixa descreve (salvar, ou desfazer): "Enviado ao iFood de 3
 * lojas.". Sem `channels` (servidor antigo) ou sem loja de parceiro: nada.
 */
import { useTranslation } from "react-i18next";
import type { OwnerChannelNote } from "../../../lib/owner-menu-model";
import type { OwnerWriteFailure } from "../../../lib/owner-price-model";
import { channelText } from "../../tabs/menu/channel-text";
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
  /** A chave do Desfazer seguro (com `expectedPriceCents`). */
  undoKey?: string;
  /** A chave do Desfazer pelo jeito antigo (servidor sem `expectedPriceCents`). */
  legacyKey?: string;
  /** O que foi para cada canal na escrita que a faixa descreve. */
  channels?: OwnerChannelNote[];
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
  const notes = saved.phase === "shown" || saved.phase === "done" ? (saved.channels ?? []) : [];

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
      {notes.length > 0 ? (
        <span className="ow-saved__channels">
          {notes.map((note) => (
            <span
              key={`${note.group}-${note.provider}-${note.name ?? ""}`}
              className={`ow-saved__channel ow-saved__channel--${note.tone}`}
              data-ow-message=""
            >
              <OwnerIcon name={note.tone === "warn" ? "alert" : "plug"} />
              <span>{channelText(t, note, "long")}</span>
            </span>
          ))}
        </span>
      ) : null}
    </div>
  );
}
