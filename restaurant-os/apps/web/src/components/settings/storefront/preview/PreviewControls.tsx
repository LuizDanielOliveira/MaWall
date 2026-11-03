import { useTranslation } from "react-i18next";
import {
  Clock,
  Smartphone,
  Sun,
  SunMoon,
  UserRound,
} from "lucide-react";
import type { PreviewProfile, PreviewSim } from "./model";

/*
 * Os controles da previa (SPEC §7): QUEM esta olhando ("Visitante novo, sem
 * conta" / "Cliente com conta"), SIMULAR o horario ("Agora · Fechada ·
 * Pausada") e ver a loja clara ou escura. Botoes de alternar (aria-pressed):
 * cada um e um alvo de Tab, sem exigir setas. Tudo so na previa: nada aqui grava,
 * e cada botao diz isso no nome acessivel. Alvos de 44 px.
 */
export function PreviewControls({
  profile,
  onProfile,
  sim,
  onSim,
  dark,
  onTheme,
  stores = [],
  store = null,
  onStore,
  mainName,
}: {
  profile: PreviewProfile;
  onProfile: (profile: PreviewProfile) => void;
  sim: PreviewSim;
  onSim: (sim: PreviewSim) => void;
  dark: boolean;
  onTheme: () => void;
  /** As marcas da filial; sem nenhuma, a escolha nem aparece. */
  stores?: readonly { id: string; name: string }[];
  store?: string | null;
  onStore?: (store: string | null) => void;
  /** O nome da loja principal, na primeira opcao. */
  mainName?: string;
}) {
  const { t } = useTranslation();
  const sims: { id: PreviewSim; key: string }[] = [
    { id: null, key: "now" },
    { id: "closed", key: "closed" },
    { id: "paused", key: "paused" },
  ];
  return (
    <div className="sfx-pvctl">
      {stores.length > 0 ? (
        <label className="sfx-pvstore">
          <span>{t("storefrontV5.preview.ctl.storeLabel")}</span>
          <select
            value={store ?? ""}
            onChange={(event) => onStore?.(event.target.value || null)}
          >
            <option value="">
              {mainName ?? t("storefrontV5.preview.ctl.storeBranch")}
            </option>
            {stores.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div
        className="sfx-pvseg sfx-pvseg--profile"
        role="group"
        aria-label={t("storefrontV5.preview.ctl.profileLabel")}
      >
        {(["guest", "member"] as const).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={profile === id}
            onClick={() => onProfile(id)}
          >
            {id === "guest" ? (
              <Smartphone size={15} aria-hidden="true" />
            ) : (
              <UserRound size={15} aria-hidden="true" />
            )}
            <span className="sfx-pvseg__lg">
              {t(`storefrontV5.preview.ctl.profile.${id}`)}
            </span>
            <span className="sfx-pvseg__md" aria-hidden="true">
              {t(`storefrontV5.preview.ctl.profileShort.${id}`)}
            </span>
          </button>
        ))}
      </div>
      <div className="sfx-pvrow">
        <div
          className="sfx-pvseg sfx-pvseg--sim"
          role="group"
          aria-label={t("storefrontV5.preview.ctl.simLabel")}
        >
          <span className="sfx-pvseg__lbl" aria-hidden="true">
            <Clock size={14} />
            <span>{t("storefrontV5.preview.ctl.sim")}</span>
          </span>
          {sims.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={sim === item.id}
              aria-label={t(`storefrontV5.preview.ctl.simAria.${item.key}`)}
              onClick={() => onSim(item.id)}
            >
              {t(`storefrontV5.preview.ctl.simOption.${item.key}`)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="sfx-btn sfx-btn--icon sfx-pvtheme"
          aria-label={t(
            dark
              ? "storefrontV5.preview.ctl.themeLight"
              : "storefrontV5.preview.ctl.themeDark",
          )}
          title={t(
            dark
              ? "storefrontV5.preview.ctl.themeLight"
              : "storefrontV5.preview.ctl.themeDark",
          )}
          onClick={onTheme}
        >
          {dark ? (
            <Sun size={18} aria-hidden="true" />
          ) : (
            <SunMoon size={18} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}
