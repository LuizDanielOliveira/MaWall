import { useTranslation } from "react-i18next";
import { Info, TriangleAlert } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { dashboardSectionPath } from "../../../../lib/dashboard-route";
import { useStorefrontEngine } from "../engine-context";
import { useStorefrontShell } from "../shell-context";
import type { HomeAlert } from "./home-model";

/* O unico gesto que sai da aba: as estacoes moram no Cardapio. */
function StationsLink({ label }: { label: string }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="sfx-linkbtn sfx-alert__go"
      onClick={() =>
        void navigate(`${dashboardSectionPath("menu")}?tab=production`)
      }
    >
      {label}
    </button>
  );
}

/*
 * Os alertas do heroi (computador e celular). Cada um diz o que esta errado
 * em uma frase e tem UM gesto: abrir o painel que resolve, ou conferir de novo
 * a loja publicada. Vermelho e `role="alert"`; aviso e informacao, nao.
 */
export function HeroAlerts({
  alerts,
  compact,
}: {
  alerts: HomeAlert[];
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  return (
    <ul className={`sfx-alerts${compact ? " sfx-alerts--compact" : ""}`}>
      {alerts.map((alert) => (
        <li
          key={alert.id}
          className={`sfx-alert sfx-alert--${alert.tone}`}
          role={alert.tone === "bad" ? "alert" : undefined}
        >
          {alert.tone === "info" ? (
            <Info size={17} aria-hidden="true" />
          ) : (
            <TriangleAlert size={17} aria-hidden="true" />
          )}
          <span className="sfx-alert__t">
            {t(`storefrontV5.home.alerts.${alert.key}`, alert.params)}
          </span>
          {alert.action.kind === "stations" ? (
            <StationsLink
              label={t(`storefrontV5.home.alerts.${alert.action.key}`)}
            />
          ) : (
            <button
              type="button"
              className="sfx-linkbtn sfx-alert__go"
              disabled={
                alert.action.kind === "recheck" && engine.published.isFetching
              }
              onClick={() => {
                if (alert.action.kind === "recheck") {
                  void engine.published.refetch();
                  return;
                }
                if (alert.action.kind === "panel") {
                  shell.openPanel(alert.action.panel, alert.action.tab ?? null);
                }
              }}
            >
              {t(`storefrontV5.home.alerts.${alert.action.key}`)}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
