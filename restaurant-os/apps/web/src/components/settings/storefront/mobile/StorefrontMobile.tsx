import { useBrandLens } from "../../../../lib/brand-lens";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CirclePause,
  Copy,
  Eye,
  Link2,
  LoaderCircle,
  ScanQrCode,
  Search,
  Smartphone,
  TriangleAlert,
} from "lucide-react";
import { wallClock } from "../../../../lib/storefront-availability";
import { formatCurrency } from "../../../../ui/formatters";
import {
  STOREFRONT_AREAS,
  STOREFRONT_PANELS,
  panelsOfArea,
  type StorefrontAreaId,
} from "../areas";
import { useStorefrontEngine } from "../engine-context";
import { AirConfirm, AirNotes, AirToggle } from "../home/AirSwitch";
import { HeroAlerts } from "../home/HeroAlerts";
import {
  PAUSE_PRESETS,
  homeAlerts,
  pauseRemainingMinutes,
  visiblePayments,
} from "../home/home-model";
import { Ring } from "../home/Ring";
import { FunnelMeasurement } from "../home/FunnelMeasurement";
import { useAirSwitch } from "../home/use-air-switch";
import { useStorePause } from "../home/use-pause";
import type { SettingsValueContext } from "../index/settings-index";
import { SaveSummary } from "../SaveSummary";
import { useStorefrontShell } from "../shell-context";
import { hasStoreAddress, areaIssues, essentials, storeStatus } from "../signals";
import { StorefrontIcon } from "../storefront-icons";
import { statusText, useNow } from "../status-text";
import { Crumb } from "../StorefrontNav";
import { useSignalInputs } from "../use-signals";
import { panelSummary } from "./panel-summary";
import "../storefront-home.css";

/*
 * O CELULAR (390 px, SPEC §2 e capturas 70-82): tres camadas.
 *
 *  1. Inicio — a migalha, o heroi (situacao, chave "No ar", link, o que o
 *     cliente paga, as vendas de 24 h), Pausar, Pronta para vender e a grade
 *     2×3 das seis areas, cada uma dizendo "Em dia" ou quantas coisas pedem
 *     atencao. Embaixo, "Ver como o cliente ve" e a busca.
 *  2. Area — ate 6 cartoes de uma linha, cada um com o VALOR ATUAL.
 *  3. Painel — a gaveta vira folha cheia (StorefrontDrawer).
 *
 * Nada aqui grava por conta propria: a chave "No ar" e a pausa usam os MESMOS
 * ganchos do Inicio do computador (`use-air-switch`, `use-pause`), e cada
 * cartao abre o MESMO painel do quadro. O rodape usa a largura inteira: o
 * canto de 96 px que ele guardava para o botao da Sinapse acabou com o botao
 * (decisao do dono, 03/10/2026).
 */
export function StorefrontMobile({
  settingsNav,
  onShowPreview,
}: {
  settingsNav?: ReactNode;
  onShowPreview: () => void;
}) {
  const shell = useStorefrontShell();
  return shell.route.area === "inicio" ? (
    <MobileHome settingsNav={settingsNav} onShowPreview={onShowPreview} />
  ) : (
    <MobileArea area={shell.route.area} onShowPreview={onShowPreview} />
  );
}

/**
 * A sessao sendo confirmada e a falha de gravacao, no topo das duas camadas
 * do celular (no computador elas moram no palco).
 */
function MobileNotes() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  if (engine.transitionBlocked)
    return (
      <p className="sfx-session" role="status">
        <LoaderCircle className="sfx-spin" size={16} aria-hidden="true" />
        {t("storefrontV5.shell.stage.session")}
      </p>
    );
  if (engine.failure && !shell.route.panel)
    return (
      <p className="sfx-failure" role="alert">
        <TriangleAlert size={16} aria-hidden="true" />
        {engine.failure}
      </p>
    );
  return null;
}

function useValueContext(): SettingsValueContext {
  const engine = useStorefrontEngine();
  const inputs = useSignalInputs();
  return {
    data: engine.data,
    hours: inputs.hours,
    published: inputs.published,
    coupons: inputs.coupons,
    loyalty: engine.loyalty.data,
    paymentStates: inputs.paymentStates,
    storeName: engine.storeName,
    accentColor: engine.accentColor,
    essentialsDone: essentials(inputs).filter((item) => item.done === true)
      .length,
    now: inputs.now,
  };
}

function MobileHome({
  settingsNav,
  onShowPreview,
}: {
  settingsNav?: ReactNode;
  onShowPreview: () => void;
}) {
  const { t } = useTranslation();
  const shell = useStorefrontShell();
  const inputs = useSignalInputs();
  const list = essentials(inputs);
  const done = list.filter((item) => item.done === true).length;
  const next =
    list.find((item) => item.done === false) ??
    list.find((item) => item.done !== true);
  const live = inputs.data.enabled && Boolean(inputs.data.slug);
  // A pergunta de tirar do ar ocupa o lugar de Pausar e Pronta (captura 78):
  // no telefone, a decisao que zera as vendas nao divide a tela com atalhos.
  const air = useAirSwitch();
  return (
    <div className="sfx-mhome">
      <div className="sfx-mtop">
        <Crumb settingsNav={settingsNav} />
        <SaveSummary />
      </div>
      <MobileNotes />
      <MobileHero air={air} />
      {live && !air.asking ? <MobilePause /> : null}
      {air.asking ? null : (
        <button
          type="button"
          className="sfx-mrow sfx-mready"
          onClick={() =>
            next
              ? shell.openPanel(next.panel, next.tab)
              : shell.openPanel("pronta")
          }
        >
          <Ring
            done={done}
            total={list.length}
            tone={next ? "warn" : "ok"}
            size="sm"
            showTotal={false}
          />
          <span className="sfx-mready__t">
            <b>
              {next
                ? t(
                    live
                      ? "storefrontV5.home.ready.missingLive"
                      : "storefrontV5.home.ready.missingOff",
                    {
                      count: list.filter((item) => item.done !== true).length,
                    },
                  )
                : t("storefrontV5.home.ready.title")}
            </b>
            <small>
              {next
                ? t("storefrontV5.journey.next", {
                    step: t(`storefrontV5.shell.essentials.${next.id}`),
                  })
                : t("storefrontV5.shell.mobile.allEssentials", {
                    total: list.length,
                  })}
            </small>
          </span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      )}
      <nav className="sfx-mgrid" aria-label={t("storefrontV5.shell.nav.group")}>
        {STOREFRONT_AREAS.filter((item) => item.id !== "inicio").map((item) => (
          <MobileAreaTile key={item.id} area={item.id} />
        ))}
      </nav>
      <div className="sfx-mfoot">
        <button
          type="button"
          className="sfx-btn sfx-btn--primary"
          onClick={onShowPreview}
        >
          <Smartphone size={16} aria-hidden="true" />
          {t("storefrontV5.shell.preview.show")}
        </button>
        <button
          type="button"
          className="sfx-btn sfx-btn--icon"
          aria-label={t("storefrontV5.shell.nav.index")}
          aria-keyshortcuts="/"
          data-sfx-action="index"
          onClick={() => shell.openIndex()}
        >
          <Search size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function MobileHero({ air }: { air: ReturnType<typeof useAirSwitch> }) {
  const { t, i18n } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const inputs = useSignalInputs();
  const status = storeStatus(inputs);
  const [copied, setCopied] = useState(false);
  const { data } = engine;
  const { activeBrand } = useBrandLens();
  const live = data.enabled && Boolean(data.slug);
  const alerts = homeAlerts({
    data,
    published: engine.publishedState,
    coupons: engine.coupons.data,
    publishedFailed: engine.published.isError,
    products: engine.catalog.data,
  }).filter((alert) => alert.tone === "bad");
  const pays = visiblePayments(engine.paymentStates);
  const funnel = data.funnel;
  const line = live
    ? t("storefrontV5.home.heroStatus", {
        status: statusText(t, i18n.language, status, inputs.now),
      })
    : statusText(t, i18n.language, status, inputs.now);
  return (
    <section
      className="sfx-hero sfx-mhero"
      data-tone={status.tone}
      aria-label={t("storefrontV5.home.heroLabel")}
    >
      <div className="sfx-hero__status">
        <span
          className={`sfx-dot sfx-dot--${status.tone}${status.kind === "open" ? " sfx-dot--live" : ""}`}
          aria-hidden="true"
        />
        <span className="sfx-hero__line">{line}</span>
        {hasStoreAddress(data) ? <AirToggle air={air} short /> : null}
      </div>
      <AirNotes air={air} />
      {activeBrand ? (
        <p className="sfx-brand-note">
          <span>{t("shell.brand.homeShared")}</span>
        </p>
      ) : null}
      {air.asking ? (
        <AirConfirm air={air} />
      ) : (
        <>
          <div className="sfx-mhero__link">
            {data.slug && engine.publicLink ? (
              <a
                className="sfx-link__url"
                href={engine.publicLink}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={t("storefrontV5.shell.link.openAria", {
                  url: engine.publicLink,
                })}
              >
                <span className="sfx-link__pre">…/pedir/</span>
                <strong>{engine.publicSlug}</strong>
              </a>
            ) : (data.brandStoreCount ?? 0) > 0 ? (
              <button
                type="button"
                className="sfx-btn sfx-mhero__noslug"
                onClick={() => shell.openPanel("marcas")}
              >
                {t("storefrontV5.shell.store.brands", {
                  count: data.brandStoreCount,
                })}
              </button>
            ) : (
              <button
                type="button"
                className="sfx-btn sfx-mhero__noslug"
                onClick={() => shell.openPanel("endereco", "endereco")}
              >
                <Link2 size={16} aria-hidden="true" />
                {t("storefrontV5.shell.store.chooseAddress")}
              </button>
            )}
            <button
              type="button"
              className="sfx-btn sfx-btn--icon"
              disabled={!engine.publicLink}
              aria-label={
                copied
                  ? t("storefrontV5.shell.link.copied")
                  : t("storefrontV5.shell.link.copyAria")
              }
              onClick={() => {
                if (!engine.publicLink) return;
                navigator.clipboard
                  ?.writeText(engine.publicLink)
                  .then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 2000);
                  })
                  .catch(() => undefined);
              }}
            >
              {copied ? (
                <Check size={18} aria-hidden="true" />
              ) : (
                <Copy size={18} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className="sfx-btn sfx-btn--icon"
              disabled={!data.slug}
              aria-label={t("storefrontV5.shell.link.qrAria")}
              onClick={() => shell.openPanel("situacao")}
            >
              <ScanQrCode size={18} aria-hidden="true" />
            </button>
          </div>
          {alerts.length ? <HeroAlerts alerts={alerts} compact /> : null}
          {live && !alerts.length ? (
            <>
              <ul
                className={`sfx-mpays${pays.length ? "" : " is-bad"}`}
                aria-label={t("storefrontV5.home.pay.title")}
              >
                {pays.length ? (
                  pays.map((method) => (
                    <li key={method}>
                      <Check size={13} aria-hidden="true" />
                      {t(`storefrontV5.shell.mobile.pay.${method}`)}
                    </li>
                  ))
                ) : (
                  <li>
                    <TriangleAlert size={13} aria-hidden="true" />
                    {t("storefrontV5.shell.mobile.noPays")}
                  </li>
                )}
              </ul>
              {funnel ? (
                <div className="sfx-mfunnel">
                  <b>
                    {t("storefrontV5.shell.mobile.funnelWindow", {
                      hours: funnel.windowHours,
                    })}
                  </b>{" "}
                  {t("storefrontV5.shell.mobile.funnel", {
                    visits: funnel.visits,
                    orders: funnel.orders,
                  })}
                  <FunnelMeasurement />
                  {activeBrand ? (
                    <small>{t("shell.brand.funnelAll")}</small>
                  ) : null}
                  <small className="sfx-funnel-coverage">{t("storefrontV5.home.funnel.coverageUnknown")}</small>
                </div>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

function MobilePause() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const now = useNow(15_000);
  const hours = engine.hours.data;
  const remaining = pauseRemainingMinutes(hours, now);
  const pause = useStorePause();
  const disabled = pause.blocked || !hours;
  if (remaining !== null && hours?.pause) {
    return (
      <div className="sfx-mrow sfx-mpaused" role="status">
        <CirclePause size={18} aria-hidden="true" />
        <span className="sfx-mpaused__t">
          {t("storefrontV5.shell.mobile.paused", {
            time: wallClock(new Date(hours.pause.until), hours.timezone),
          })}
        </span>
        <button
          type="button"
          className="sfx-btn sfx-btn--primary"
          disabled={disabled || pause.pending}
          onClick={() => pause.run({ minutes: 0 })}
        >
          {pause.pendingMinutes === 0 ? (
            <LoaderCircle className="sfx-spin" size={16} aria-hidden="true" />
          ) : null}
          {t("storefrontV5.shell.mobile.reopen")}
        </button>
        {pause.error ? (
          <p className="sfx-tile__error" role="alert">
            {pause.error}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div
      className="sfx-mrow sfx-mpause"
      role="group"
      aria-label={t("storefrontV5.home.pause.title")}
    >
      <span className="sfx-mpause__l">
        <CirclePause size={18} aria-hidden="true" />
        {t("storefrontV5.shell.mobile.pause")}
      </span>
      {PAUSE_PRESETS.map((minutes) => (
        <button
          key={minutes}
          type="button"
          className="sfx-btn sfx-mpause__b"
          disabled={disabled || pause.pending}
          aria-label={t("storefrontV5.home.pause.presetAria", {
            count: minutes,
          })}
          onClick={() => pause.run({ minutes })}
        >
          {pause.pendingMinutes === minutes ? (
            <LoaderCircle className="sfx-spin" size={16} aria-hidden="true" />
          ) : (
            t(`storefrontV5.shell.mobile.preset.${minutes}`)
          )}
        </button>
      ))}
      {pause.error ? (
        <p className="sfx-tile__error" role="alert">
          {pause.error}
        </p>
      ) : null}
    </div>
  );
}

function MobileAreaTile({ area }: { area: StorefrontAreaId }) {
  const { t } = useTranslation();
  const shell = useStorefrontShell();
  const inputs = useSignalInputs();
  const def = STOREFRONT_AREAS.find((item) => item.id === area)!;
  const issues = areaIssues(area, inputs);
  return (
    <button
      type="button"
      className={`sfx-mtile sfx-tone--${area}`}
      data-area={area}
      onClick={() => shell.goArea(area)}
    >
      <span className="sfx-navi__ic">
        <StorefrontIcon name={def.icon} />
      </span>
      <span className="sfx-mtile__t">
        <b>{t(`storefrontV5.areas.${area}.label`)}</b>
        <small>
          <span
            className={`sfx-dot sfx-dot--${issues.tone ?? "ok"}`}
            aria-hidden="true"
          />
          {issues.count
            ? t("storefrontV5.shell.mobile.areaIssues", {
                count: issues.count,
              })
            : t("storefrontV5.shell.mobile.areaOk")}
        </small>
      </span>
    </button>
  );
}

function MobileArea({
  area,
  onShowPreview,
}: {
  area: StorefrontAreaId;
  onShowPreview: () => void;
}) {
  const { t, i18n } = useTranslation();
  const shell = useStorefrontShell();
  const engine = useStorefrontEngine();
  const context = useValueContext();
  const tools = {
    t,
    locale: i18n.language,
    money: formatCurrency,
    clock: wallClock,
  };
  return (
    <div className={`sfx-marea sfx-tone--${area}`}>
      <header className="sfx-mahead">
        <button
          type="button"
          className="sfx-btn sfx-btn--icon sfx-btn--ghost"
          aria-label={t("storefrontV5.shell.mobile.back")}
          onClick={() => shell.goArea("inicio")}
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <div className="sfx-mahead__t">
          <h2 id="sfx-area-title">{t(`storefrontV5.areas.${area}.label`)}</h2>
          <p>{t(`storefrontV5.areas.${area}.question`)}</p>
        </div>
        <button
          type="button"
          className="sfx-btn sfx-btn--icon"
          aria-label={t("storefrontV5.shell.preview.show")}
          onClick={onShowPreview}
        >
          <Eye size={18} aria-hidden="true" />
        </button>
      </header>
      <MobileNotes />
      <ul className="sfx-mlist" aria-labelledby="sfx-area-title">
        {panelsOfArea(area).map((panel) => (
          <li key={panel}>
            <button
              type="button"
              className="sfx-mcard"
              data-panel={panel}
              onClick={() => shell.openPanel(panel)}
            >
              <span className="sfx-mcard__ic" aria-hidden="true">
                {panel === "cor" && engine.accentColor ? (
                  <span
                    className="sfx-mcard__swatch"
                    style={{ background: engine.accentColor }}
                  />
                ) : (
                  <StorefrontIcon
                    name={STOREFRONT_PANELS[panel].icon}
                    size={22}
                  />
                )}
              </span>
              <span className="sfx-mcard__t">
                <b>{t(`storefrontV5.panels.${panel}.title`)}</b>
                <small>{panelSummary(panel, context, tools)}</small>
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
