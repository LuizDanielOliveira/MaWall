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
  const label = air.brandName
    ? t("shell.brand.airBrand", { name: air.brandName })
    : air.allCount
      ? t("shell.brand.airAll")
      : t(short ? "storefrontV5.home.airShort" : "storefrontV5.home.air");
  return (
    <span className="sfx-air" data-field="enabled">
      <Toggle
        checked={air.enabled}
        disabled={air.disabled}
        ariaLabel={
          air.brandName || air.allCount ? label : t("storefrontV5.home.air")
        }
        label={label}
        onChange={air.onToggle}
      />
    </span>
  );
}

/** Por que a chave nao obedeceu: a recusa do servidor ou a filial desligada. */
export function AirNotes({ air }: { air: AirSwitch }) {
  const { t } = useTranslation();
  if (air.error) {
    return (
      <p className="sfx-field__error" role="alert">
        {air.error}
      </p>
    );
  }
  if (!air.offByMain) return null;
  return (
    <p className="sfx-brand-note">
      <span>{t("shell.brand.allOff", { name: air.mainName })}</span>
    </p>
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
        {air.brandName
          ? t("shell.brand.confirmOffBrand", { name: air.brandName })
          : air.allCount
            ? t("shell.brand.confirmOffAll", { count: air.allCount })
            : t("storefrontV5.home.confirm.question")}
      </p>
      <p className="sfx-airconfirm__p">
        {air.brandName
          ? t("shell.brand.confirmOffBrandBody")
          : air.allCount
            ? t("shell.brand.confirmOffAllBody")
            : t("storefrontV5.home.confirm.body")}
      </p>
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
