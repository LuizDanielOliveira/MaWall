import { Feather } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { isLowPowerMode } from "../../design-system/v2/theme";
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
  const [lite, setLite] = useState(() => isLowPowerMode());

  // No boot o automatico do Mac espera a dica de arquitetura (milissegundos):
  // se a tela abrir antes, a linha de estado acompanha o atributo da raiz.
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setLite(isLowPowerMode()));
    observer.observe(root, { attributes: true, attributeFilter: ["data-ros-power"] });
    return () => observer.disconnect();
  }, []);

  function choose(next: PowerPreference) {
    setPreference(next);
    void setPowerPreference(next).then(
      (mode) => setLite(mode === "lite"),
      () => setLite(isLowPowerMode()),
    );
  }

  return (
    <section className="set-panel pz-power" aria-labelledby={titleId}>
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
            <span>{t(option.labelKey)}</span>
          </label>
        ))}
      </div>

      <p className="pz-power-state" role="status">
        {lite
          ? t("settings.powerMode.stateOn")
          : t("settings.powerMode.stateOff")}
      </p>
    </section>
  );
}
