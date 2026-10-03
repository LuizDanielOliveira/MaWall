import { useTranslation } from "react-i18next";
import { StorefrontReviewsBlock } from "../../StorefrontReviewsBlock";
import { useStorefrontEngine } from "../engine-context";
import { usePanelChrome, usePanelTab } from "../panel-chrome";
import { PanelTab } from "../panel-kit";
import { useStorefrontShell } from "../shell-context";

/*
 * Clientes e promocoes › Avaliacoes (K6-K9): Configurar (a nota minima mora
 * SO aqui; "Mostrar a nota" mora em Jeito de mostrar › Na capa, e o painel
 * leva ate la) e Recebidas (resumo, etiquetas e as ultimas, por registro).
 */
export function AvaliacoesPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const { tab } = usePanelTab();
  const loyalty = engine.loyalty.data;
  usePanelChrome({
    footer:
      tab === "recebidas"
        ? {
            mode: "list",
            hint: t("storefrontV5.panels.avaliacoes.received.footer"),
          }
        : { mode: "simple" },
  });
  return (
    <div className="sfx-pbody sfk-pbody">
      <PanelTab tab="config">
        <StorefrontReviewsBlock
          {...engine.blockProps}
          token={engine.token}
          part="config"
          bonusPoints={
            loyalty?.enabled ? loyalty.ratingBonusPoints || null : null
          }
          onOpenRating={() => shell.openPanel("jeito", "capa")}
        />
      </PanelTab>
      <PanelTab tab="recebidas">
        <StorefrontReviewsBlock
          {...engine.blockProps}
          token={engine.token}
          part="received"
        />
      </PanelTab>
    </div>
  );
}
