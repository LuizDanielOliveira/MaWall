import { Feather } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { isLowPowerMode } from "../../design-system/v2/theme";
import "./personal-workspaces.css";
import {
  readPowerPreference,
  setPowerPreference,
  type PowerPreference,
} from "../../lib/power-mode";

const OPTIONS: ReadonlyArray<{ value: PowerPreference; labelKey: string }> = [
  { value: "auto", labelKey: "settings.powerMode.auto" },
  { value: "lite", labelKey: "settings.powerMode.on" },
  { value: "full", labelKey: "settings.powerMode.off" },
];

function subscribePowerMode(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-ros-power"],
  });
  return () => observer.disconnect();
}

/**
 * MODO LEVE, NA MAO DE QUEM USA O APARELHO (rodada 3, 04/10/2026).
 *
 * POR QUE EXISTE. O modo leve liga sozinho em todo Mac que nao afirma ter
 * chip Apple (lib/power-mode.js). O automatico erra nos dois sentidos: um Mac
 * com chip Apple no Brave (que esconde a arquitetura) recebe o leve sem
 * precisar, e um Windows com GPU fraca nunca recebe. Aqui a pessoa decide:
 * Automatico, Ligado ou Desligado.
 *
 * VALE SO PARA ESTE APARELHO, e por isso fica fora do salvar da filial: a
 * escolha mora no `localStorage` (`ros-power`), nao vai ao servidor, nao
 * depende de `settings.manage` e aplica na hora, sem recarregar — a folha
 * `power-lite.css` casa pelo atributo da raiz, que muda no mesmo clique.
 *
 * A LINHA DE ESTADO diz o que esta valendo AGORA. No automatico ela e a
 * unica forma de saber se o leve ligou neste aparelho.
 */
export function PowerModePanel() {
  const { t } = useTranslation();
  const titleId = useId();
  const [preference, setPreference] = useState<PowerPreference>(() =>
    readPowerPreference(),
  );
  // O atributo e a verdade, inclusive entre render e assinatura. O React
  // rele o snapshot ao assinar; promessa antiga nao pode inverter a legenda.
  const lite = useSyncExternalStore(
    subscribePowerMode,
    isLowPowerMode,
    () => false,
  );

  function choose(next: PowerPreference) {
    setPreference(next);
    void setPowerPreference(next).catch(() => undefined);
  }

  return (
    <section className="set-panel pz-power pws-power" aria-labelledby={titleId}>
      <div className="set-panel-head">
        <span className="cc-kicker">
          <Feather size={13} aria-hidden="true" />
          {t("settings.powerMode.kicker")}
        </span>
        <h3 id={titleId}>{t("settings.powerMode.title")}</h3>
        <p>{t("settings.powerMode.subtitle")}</p>
      </div>

      <div
        className="pz-power-options"
        role="radiogroup"
        aria-labelledby={titleId}
      >
        {OPTIONS.map((option) => (
          <label
            key={option.value}
            className={
              preference === option.value
                ? "pz-power-option is-active"
                : "pz-power-option"
            }
          >
            <input
              type="radio"
              name="ros-power"
              value={option.value}
              checked={preference === option.value}
              onChange={() => choose(option.value)}
            />
            <span className="pws-power-choice">
              <strong>{t(option.labelKey)}</strong>
              <small>
                {t(
                  `settings.personalWorkspace.power.${option.value === "full" ? "full" : option.value === "lite" ? "lite" : "auto"}`,
                )}
              </small>
            </span>
          </label>
        ))}
      </div>

      <div className="pws-context">
        <span className="pws-eyebrow">
          {t("settings.personalWorkspace.power.effective")}
        </span>
        <p className="pz-power-state" role="status">
          {lite
            ? t("settings.powerMode.stateOn")
            : t("settings.powerMode.stateOff")}
        </p>
        <p>{t("settings.personalWorkspace.power.immediate")}</p>
      </div>
    </section>
  );
}
