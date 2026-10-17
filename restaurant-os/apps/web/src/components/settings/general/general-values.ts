import { useTranslation } from "react-i18next";
import { useGeneral, type GeneralTabContext } from "./general-context";
import {
  clockText,
  optionLabelKey,
  zoneCity,
  type GeneralFields,
} from "./general-model";

/*
 * OS VALORES EM UMA LINHA que o quadro, o celular e a conferencia dividem
 * ("Sao Paulo (BRT) · 19:41", "3 faixas · raio de 12 km"). Fora dos arquivos
 * de componente: o Fast Refresh so recarrega no lugar um arquivo que exporta
 * apenas componentes (`react-refresh/only-export-components`).
 */

/** Traduz a chave da opcao; sem chave (valor desconhecido), o valor cru. */
export function useLabel() {
  const { t } = useTranslation();
  return (key: string | null, fallback: string) => (key ? t(key) : fallback);
}

/**
 * O nome de um fuso como a pessoa o le: o rotulo do catalogo sem a sigla
 * ("Sao Paulo (BRT)" -> "Sao Paulo", com o acento do catalogo) quando e um
 * dos fusos da filial; senao a cidade do nome IANA ("America/Bahia" -> "Bahia").
 */
export function zoneName(
  fields: GeneralFields,
  timeZone: string,
  t: (key: string) => string,
): string {
  const key = optionLabelKey(fields.timezone, timeZone);
  return key ? t(key).replace(/\s*\([^)]*\)\s*$/, "") : zoneCity(timeZone);
}

/** O ponto de saida em uma linha. */
export function originValue(
  general: GeneralTabContext,
  t: (key: string) => string,
): string {
  if (general.origin === "ok")
    return (
      general.location?.data?.addressLabel ??
      t("settings.general.cards.saidaPoint")
    );
  return t(`settings.general.cards.saida_${general.origin}`);
}

/** As faixas em uma linha ("3 faixas · raio de 12 km"). */
export function zonesValue(
  config: { maxKm: number; zones: unknown[] } | undefined,
  t: (key: string, options?: Record<string, unknown>) => string,
  locale: string,
): string {
  if (!config) return t("settings.general.cards.faixasUnread");
  return t("settings.general.cards.faixasValue", {
    count: config.zones.length,
    km: config.maxKm.toLocaleString(locale),
  });
}

/** O valor de cada painel nas linhas do celular. */
export function useGeneralPanelValue() {
  const { t, i18n } = useTranslation();
  const general = useGeneral();
  const F = general.fields;
  const label = useLabel();
  return (panel: string) => {
    const regional = general.regional;
    if (panel === "fuso" && regional)
      return `${label(optionLabelKey(F.timezone, regional.timeZone), regional.timeZone)} · ${clockText(general.now, regional)}`;
    if (panel === "moeda" && regional)
      return label(
        optionLabelKey(F.currency, regional.currency),
        regional.currency,
      );
    if (panel === "idioma" && regional)
      return label(optionLabelKey(F.locale, regional.locale), regional.locale);
    if (panel === "saida") return originValue(general, t);
    if (panel === "faixas")
      return zonesValue(
        general.config?.data,
        t,
        regional?.locale ?? i18n.language,
      );
    return null;
  };
}
