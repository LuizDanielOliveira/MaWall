import { useTranslation } from "react-i18next";
import { Check, ChevronRight } from "lucide-react";
import { useStorefrontShell } from "../shell-context";
import { essentials, linkSignal } from "../signals";
import { useStorefrontEngine } from "../engine-context";
import { useSignalInputs } from "../use-signals";

/*
 * Inicio › Pronta para vender (P6): SO os 8 essenciais contam (SPEC §5). Cada
 * linha leva ao painel e a aba que resolvem o item. "Nao conferido" e uma
 * leitura que nao chegou — nem feito, nem falta.
 */
export function ProntaPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const inputs = useSignalInputs();
  const live = linkSignal(engine.data) === "live";
  const list = essentials(inputs);
  return (
    <div className="sfx-pbody">
      <p className="sfx-phint">{t("storefrontV5.panels.pronta.intro")}</p>
      <ol className="sfx-list">
        {list.map((item, index) => {
          const label = t(
            `storefrontV5.shell.essentials.${item.id === "pagamento" && live ? "pagamentoLive" : item.id}`,
          );
          const tone =
            item.done === true ? "ok" : item.done === false ? "warn" : "off";
          return (
            <li key={item.id}>
              <button
                type="button"
                className="sfx-li"
                onClick={() => shell.openPanel(item.panel, item.tab)}
              >
                <span className={`sfx-li__n sfx-li__n--${tone}`} aria-hidden="true">
                  {item.done ? <Check size={14} /> : index + 1}
                </span>
                <span className="sfx-li__t">
                  <strong>{label}</strong>
                </span>
                <span className={`sfx-pill sfx-pill--${tone}`}>
                  {t(`storefrontV5.panels.pronta.state.${tone}`)}
                </span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
