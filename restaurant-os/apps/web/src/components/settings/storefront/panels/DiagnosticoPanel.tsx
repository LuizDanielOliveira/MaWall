import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { formatTime } from "../../../../ui/formatters";
import { useStorefrontEngine } from "../engine-context";
import { usePanelChrome } from "../panel-chrome";
import { diagnosticRows } from "../cards/diagnostics";

/*
 * Avancado › Diagnostico (P7, X10): o que esta CONFIGURADO contra o que a loja
 * publicada OFERECE agora, em linguagem de dono. Leitura que falhou (ou loja
 * fora do ar) e "nao conferido" — nunca reaproveita a leitura anterior, e
 * nunca vira "indisponivel" por deducao.
 */
export function DiagnosticoPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  usePanelChrome({
    footer: { mode: "list", hint: t("storefrontV5.ops.diagnostico.readOnly") },
  });
  const rows = diagnosticRows(engine, t);
  const readAt = engine.published.dataUpdatedAt;
  return (
    <div className="sfx-pbody">
      <table className="sfx-diag">
        <thead>
          <tr>
            <th scope="col">{t("storefrontV5.ops.diagnostico.item")}</th>
            <th scope="col">{t("storefrontV5.ops.diagnostico.configured")}</th>
            <th scope="col">{t("storefrontV5.ops.diagnostico.observed")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row">{row.label}</th>
              <td>{row.configured}</td>
              <td>
                <span className={`sfx-pill sfx-pill--${row.tone}`}>
                  {row.observed}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="sfx-lockline">
        <RefreshCw size={15} aria-hidden="true" />
        {engine.publishedState && readAt
          ? t("storefrontV5.ops.diagnostico.readAt", {
              time: formatTime(new Date(readAt)),
            })
          : t("storefrontV5.ops.diagnostico.notRead")}
        <button
          type="button"
          className="sfx-linkbtn"
          disabled={engine.published.isFetching}
          onClick={() => void engine.published.refetch()}
        >
          {t("storefrontV5.ops.diagnostico.recheck")}
        </button>
      </p>
    </div>
  );
}
