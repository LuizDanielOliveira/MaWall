import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";
import { Toggle } from "../../../../ui/components/Toggle";
import type { useAirSwitch } from "./use-air-switch";

/*
 * As duas metades da chave "Loja no ar" (heroi do computador e do celular): o
 * interruptor do design system e a pergunta no proprio cartao. O nome
 * acessivel do interruptor e so o rotulo; a pergunta e um grupo com o titulo
 * dela, e o foco cai em "Manter no ar".
 */
type AirSwitch = ReturnType<typeof useAirSwitch>;

export function AirToggle({ air, short }: { air: AirSwitch; short?: boolean }) {
  const { t } = useTranslation();
  const label = t(
    short ? "storefrontV5.home.airShort" : "storefrontV5.home.air",
  );
  return (
    <span className="sfx-air" data-field="enabled">
      <Toggle
        checked={air.enabled}
        disabled={air.disabled}
        ariaLabel={t("storefrontV5.home.air")}
        label={label}
        onChange={air.onToggle}
      />
    </span>
  );
}

export function AirConfirm({ air }: { air: AirSwitch }) {
  const { t } = useTranslation();
  return (
    <div
      className="sfx-airconfirm"
      role="group"
      aria-labelledby="sfx-air-confirm"
      // Esc e "Manter no ar", como nas perguntas da gaveta (m4 da revisao de
      // fidelidade): antes, aqui, o Esc nao fazia nada.
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        air.cancel();
      }}
    >
      <p id="sfx-air-confirm" className="sfx-airconfirm__q">
        <TriangleAlert size={18} aria-hidden="true" />
        {t("storefrontV5.home.confirm.question")}
      </p>
      <p className="sfx-airconfirm__p">{t("storefrontV5.home.confirm.body")}</p>
      <div className="sfx-airconfirm__acts">
        <button
          type="button"
          className="sfx-btn sfx-btn--danger"
          onClick={air.confirmOff}
        >
          {t("storefrontV5.home.confirm.turnOff")}
        </button>
        <button
          ref={air.keep}
          type="button"
          className="sfx-btn"
          onClick={air.cancel}
        >
          {t("storefrontV5.home.confirm.keep")}
        </button>
      </div>
    </div>
  );
}
