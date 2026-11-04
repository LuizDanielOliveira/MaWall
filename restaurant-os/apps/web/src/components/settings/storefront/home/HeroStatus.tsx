import { useTranslation } from "react-i18next";
import { Bike, Package, ScanQrCode, type LucideIcon } from "lucide-react";
import { formatTime } from "../../../../ui/formatters";
import { wallClock } from "../../../../lib/storefront-availability";
import { useStorefrontEngine } from "../engine-context";
import { useStorefrontShell } from "../shell-context";
import { storeStatus, type FulfillmentMode } from "../signals";
import { statusText } from "../status-text";
import { StoreLinkButtons, StoreQrBox } from "../StoreLinkActions";
import { useStoreQr } from "../store-qr";
import { useSignalInputs } from "../use-signals";
import { AirConfirm, AirNotes, AirToggle } from "./AirSwitch";
import { HeroAlerts } from "./HeroAlerts";
import { fulfillmentRows, homeAlerts } from "./home-model";
import { useAirSwitch } from "./use-air-switch";

/*
 * O HEROI DO INICIO (SPEC §3, P1 + P4 + S1/S2/S3/S6/S8/S11).
 *
 * A pergunta da area e "Sua loja esta vendendo agora?" e o heroi responde em
 * uma frase, no relogio da filial, com a chave "Loja no ar" ao lado. Desligar
 * pergunta NO PROPRIO HEROI (com o foco em "Manter no ar"), nunca num modal:
 * e a unica chave da aba que zera as vendas. Ligar nao pergunta.
 *
 * Os alertas (cupom desligado na plataforma, conta exigida que nao vale,
 * hospedagem de imagens, leitura publica que falhou) tomam o lugar dos selos
 * de "como recebe": quando algo esta errado, isso e o que o dono precisa ler
 * primeiro — e cada alerta leva ao lugar que o resolve.
 */
const MODE_ICONS: Record<FulfillmentMode, LucideIcon> = {
  pickup: Package,
  delivery: Bike,
  table: ScanQrCode,
};

export function HeroStatus() {
  const { t, i18n } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const inputs = useSignalInputs();
  const status = storeStatus(inputs);
  const qr = useStoreQr(engine.publicLink);
  const air = useAirSwitch();
  const { data } = engine;

  const rows = fulfillmentRows(data, engine.publishedState);
  const alerts = homeAlerts({
    data,
    published: engine.publishedState,
    coupons: engine.coupons.data,
    publishedFailed: engine.published.isError,
    products: engine.catalog.data,
  });
  const offered = rows
    .filter((row) => row.signal !== "off")
    .map((row) => t(`storefrontV5.home.modes.${row.mode}`));
  const modesText = offered.length
    ? new Intl.ListFormat(i18n.language, {
        style: "long",
        type: "conjunction",
      }).format(offered)
    : t("storefrontV5.home.modes.none");
  const checkedAt =
    engine.publishedState && engine.published.dataUpdatedAt
      ? formatTime(new Date(engine.published.dataUpdatedAt))
      : null;
  const title =
    status.kind === "paused"
      ? t("storefrontV5.home.hero.paused", {
          time: wallClock(status.until, status.timezone),
        })
      : t(`storefrontV5.home.hero.${status.kind}`);

  return (
    <section
      className="sfx-hero"
      data-tone={status.tone}
      aria-label={t("storefrontV5.home.heroLabel")}
    >
      <div className="sfx-hero__main">
        <div className="sfx-hero__status">
          <span
            className={`sfx-dot sfx-dot--${status.tone}${status.kind === "open" ? " sfx-dot--live" : ""}`}
            aria-hidden="true"
          />
          <span className="sfx-hero__line">
            {t("storefrontV5.home.heroStatus", {
              status: statusText(t, i18n.language, status, inputs.now),
            })}
          </span>
          <AirToggle air={air} />
        </div>
        <AirNotes air={air} />
        {air.asking ? (
          <AirConfirm air={air} />
        ) : (
          <>
            <h3 className="sfx-hero__title">{title}</h3>
            {alerts.length ? (
              <HeroAlerts alerts={alerts} />
            ) : (
              <>
                <p className="sfx-hero__sub">
                  {checkedAt
                    ? t("storefrontV5.home.subChecked", {
                        modes: modesText,
                        time: checkedAt,
                      })
                    : modesText}
                </p>
                <ul
                  className="sfx-hero__modes"
                  aria-label={t("storefrontV5.home.modesLabel")}
                >
                  {rows.map(({ mode, signal }) => {
                    const Icon = MODE_ICONS[mode];
                    const tone =
                      signal === "offered"
                        ? "ok"
                        : signal === "unavailable"
                          ? "warn"
                          : signal === "off"
                            ? "off"
                            : "info";
                    return (
                      <li key={mode} className={`sfx-pill sfx-pill--${tone}`}>
                        <Icon size={14} aria-hidden="true" />
                        {signal === "off"
                          ? t(`storefrontV5.home.modesOff.${mode}`)
                          : signal === "unavailable"
                            ? t(`storefrontV5.home.modesUnavailable.${mode}`)
                            : t(`storefrontV5.home.modes.${mode}`)}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
            <div className="sfx-hero__acts">
              <StoreLinkButtons qr={qr} />
            </div>
          </>
        )}
      </div>
      <div className="sfx-hero__aside">
        <button
          type="button"
          className="sfx-hero__qr"
          aria-label={t("storefrontV5.home.qrOpen")}
          onClick={() => shell.openPanel("situacao")}
        >
          <StoreQrBox qr={qr} />
        </button>
      </div>
    </section>
  );
}
