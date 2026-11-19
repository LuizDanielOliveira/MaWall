import { useTranslation } from "react-i18next";
import { requestWorkspaceNavigation } from "../../../ui/workspace-navigation";
import { setCardapioExperience } from "../cardapio-preference";
import type { Place } from "../model/lugares";

/*
 * LUGAR QUE AINDA NAO CHEGOU: vazio honesto, com a contagem real e o caminho
 * de volta para a tela de antes, onde isso ja se faz.
 * Comentario sem acento (catraca de i18n).
 */
export function PlaceSoon({ place, count }: { place: Exclude<Place, "produtos">; count: number }) {
  const { t } = useTranslation();
  return (
    <div className="cdp-place">
      <div className="cdp-head">
        <div>
          <h3>{t(`cardapio.place.${place}`)}</h3>
          <p>{t(`cardapio.soon.${place}`, { count })}</p>
        </div>
      </div>
      <div className="cdp-card cdp-empty">
        <p>{t("cardapio.soon.body")}</p>
        <button type="button" className="cdp-btn" onClick={() => requestWorkspaceNavigation(() => setCardapioExperience("antigo"))}>
          {t("cardapio.soon.useOld")}
        </button>
      </div>
    </div>
  );
}
