import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { requestWorkspaceNavigation } from "../../ui/workspace-navigation";
import { setCardapioExperience } from "./cardapio-preference";
import "./cardapio-door.css";

/*
 * A FAIXA acima do Cardapio de antes: um toque abre a tela nova e a escolha
 * fica neste aparelho. O texto mora na parte "menu" do catalogo, que chega
 * junto com a tela de antes (a faixa monta no mesmo Suspense dela).
 * Comentario sem acento (catraca de i18n).
 */
export function CardapioDoor() {
  const { t } = useTranslation();
  return (
    <aside className="cdp-door" aria-label={t("menu.door.label")}>
      <Sparkles aria-hidden="true" />
      <p>
        <b>{t("menu.door.title")}</b>
        <span>{t("menu.door.body")}</span>
      </p>
      <button type="button" onClick={() => requestWorkspaceNavigation(() => setCardapioExperience("novo"))}>
        {t("menu.door.try")}
      </button>
    </aside>
  );
}
