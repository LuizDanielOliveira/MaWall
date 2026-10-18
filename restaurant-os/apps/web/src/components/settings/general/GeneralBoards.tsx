import { useTranslation } from "react-i18next";
import {
  Bike,
  CalendarClock,
  Check,
  ChevronRight,
  Info,
  Landmark,
  LoaderCircle,
  Lock,
  MapPin,
  ShieldAlert,
  X,
} from "lucide-react";
import { formatCurrency } from "../../../ui/formatters";
import { useKitShell } from "../kit/kit-context";
import { KitBoard, KitCard } from "../kit/KitCard";
import { useGeneral } from "./general-context";
import { originValue, useLabel, zoneName, zonesValue } from "./general-values";
import {
  SAMPLE_CENTS,
  clockText,
  deviceClockDiffers,
  feeForDistance,
  longDateText,
  moneyText,
  numericDateText,
  optionLabelKey,
  radiusBeyondLastZone,
  shortDateText,
  utcOffset,
  type Regional,
} from "./general-model";

/*
 * O QUE A ABA GERAL MOSTRA SEM NENHUM CLIQUE: o Inicio (o relogio da filial,
 * a conferencia "esta tudo certo?" e os tres cartoes), o quadro de Entregas,
 * o cartao-resumo do trilho, o heroi do celular e a previa "Como aparece".
 * Tudo sai do que esta GRAVADO (ou da escolha que espera o "sim", so na
 * previa); nada e inventado — o que nao foi lido aparece como nao lido.
 */

/** As linhas da conferencia do Inicio (desktop e celular). */
function Checks({ compact = false }: { compact?: boolean }) {
  const F = useGeneral().fields;
  const { t } = useTranslation();
  const shell = useKitShell();
  const general = useGeneral();
  const label = useLabel();
  const { regional, now, device } = general;
  const rows: Array<{
    id: string;
    panel: string;
    tone: "ok" | "warn" | "bad" | "busy";
    text: string;
  }> = [];
  if (regional) {
    const zone = label(
      optionLabelKey(F.timezone, regional.timeZone),
      regional.timeZone,
    );
    rows.push(
      deviceClockDiffers(now, regional.timeZone, device)
        ? {
            id: "hora",
            panel: "fuso",
            tone: "warn",
            text: t("settings.general.home.hourDevice", {
              time: clockText(now, {
                timeZone: device ?? "UTC",
                locale: regional.locale,
              }),
              zone: zoneName(general.fields, device ?? "UTC", t),
            }),
          }
        : {
            id: "hora",
            panel: "fuso",
            tone: "ok",
            text: t("settings.general.home.hourOk", {
              zone,
              offset: utcOffset(regional.timeZone, now),
            }),
          },
      {
        id: "moeda",
        panel: "moeda",
        tone: "ok",
        text: t("settings.general.home.currencyOk", {
          currency: label(
            optionLabelKey(F.currency, regional.currency),
            regional.currency,
          ),
        }),
      },
      {
        id: "idioma",
        panel: "idioma",
        tone: "ok",
        text: t("settings.general.home.localeOk", {
          locale: label(
            optionLabelKey(F.locale, regional.locale),
            regional.locale,
          ),
        }),
      },
    );
  }
  if (general.canReachDelivery) {
    const address = general.location?.data?.addressLabel;
    rows.push({
      id: "entregas",
      panel: "saida",
      tone:
        general.origin === "ok"
          ? "ok"
          : general.origin === "missing"
            ? "bad"
            : general.origin === "loading"
              ? "busy"
              : "warn",
      text:
        general.origin === "ok"
          ? t("settings.general.home.deliveryOk", {
              address: address ?? t("settings.general.cards.saidaPoint"),
            })
          : t(`settings.general.home.delivery_${general.origin}`),
    });
  }
  return (
    <ul className={`ggen-checks${compact ? " ggen-checks--compact" : ""}`}>
      {rows.map((row) => (
        <li key={row.id}>
          <button
            type="button"
            className="ggen-check"
            data-tone={row.tone}
            data-check={row.id}
            aria-haspopup="dialog"
            onClick={() => shell.openPanel(row.panel)}
          >
            <span className="ggen-check__ic" aria-hidden="true">
              {row.tone === "ok" ? (
                <Check size={14} />
              ) : row.tone === "busy" ? (
                <LoaderCircle size={14} />
              ) : row.tone === "bad" ? (
                <X size={14} />
              ) : (
                <Info size={14} />
              )}
            </span>
            <span className="ggen-check__t">{row.text}</span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function Hero() {
  const F = useGeneral().fields;
  const { t } = useTranslation();
  const general = useGeneral();
  const label = useLabel();
  const { regional, now } = general;
  if (!regional) return null;
  return (
    <section
      className="ggen-hero skit-card--span3"
      aria-labelledby="ggen-hero-title"
    >
      <div className="ggen-hero__clock">
        <p className="ggen-hero__kicker" id="ggen-hero-title">
          <span className="skit-dot skit-dot--ok" aria-hidden="true" />
          {t("settings.general.home.now")}
        </p>
        <p className="ggen-hero__time">
          <time dateTime={now.toISOString()}>{clockText(now, regional)}</time>
        </p>
        <p className="ggen-hero__date">{longDateText(now, regional)}</p>
        <ul className="ggen-hero__chips">
          <li className="skit-pill">
            {label(
              optionLabelKey(F.timezone, regional.timeZone),
              regional.timeZone,
            )}
          </li>
          <li className="skit-pill">
            {label(
              optionLabelKey(F.currency, regional.currency),
              regional.currency,
            )}
          </li>
          <li className="skit-pill">
            {label(optionLabelKey(F.locale, regional.locale), regional.locale)}
          </li>
        </ul>
      </div>
      <div className="ggen-hero__checks">
        <p className="ggen-hero__ask">{t("settings.general.home.checks")}</p>
        <Checks />
        {general.canManage ? null : (
          <p className="ggen-readonly">
            <Lock size={14} aria-hidden="true" />
            {t("settings.kit.readOnly")}
          </p>
        )}
      </div>
    </section>
  );
}

/** "Real (BRL)" -> "Real": o codigo ja esta na linha, ao lado. */
function plainName(label: string): string {
  return label.replace(/\s*\([^)]*\)\s*$/, "");
}

function ZoneList({ regional }: { regional: Regional }) {
  const F = useGeneral().fields;
  const { t } = useTranslation();
  const { now } = useGeneral();
  return (
    <ul className="ggen-opts">
      {(F.timezone.options ?? []).map((option) => (
        <li
          key={option.value}
          className={option.value === regional.timeZone ? "is-on" : undefined}
        >
          <span>
            {t(option.labelKey)}
            <small>{utcOffset(option.value, now)}</small>
          </span>
          <b>
            {clockText(now, {
              timeZone: option.value,
              locale: regional.locale,
            })}
          </b>
        </li>
      ))}
    </ul>
  );
}

function MoneyList({ regional }: { regional: Regional }) {
  const F = useGeneral().fields;
  const { t } = useTranslation();
  return (
    <ul className="ggen-opts">
      {(F.currency.options ?? []).map((option) => (
        <li
          key={option.value}
          className={option.value === regional.currency ? "is-on" : undefined}
        >
          <span>
            {option.value}
            <small>{plainName(t(option.labelKey))}</small>
          </span>
          <b>
            {moneyText(SAMPLE_CENTS, {
              currency: option.value,
              locale: regional.locale,
            })}
          </b>
        </li>
      ))}
    </ul>
  );
}

function LocaleList({ regional }: { regional: Regional }) {
  const F = useGeneral().fields;
  const { t } = useTranslation();
  const { now } = useGeneral();
  return (
    <ul className="ggen-opts ggen-opts--stack">
      {(F.locale.options ?? []).map((option) => (
        <li
          key={option.value}
          className={option.value === regional.locale ? "is-on" : undefined}
        >
          <span>
            {option.value}
            <small>{plainName(t(option.labelKey))}</small>
          </span>
          <b>
            {shortDateText(now, {
              timeZone: regional.timeZone,
              locale: option.value,
            })}
            <small>
              {moneyText(SAMPLE_CENTS, {
                currency: regional.currency,
                locale: option.value,
              })}
            </small>
          </b>
        </li>
      ))}
    </ul>
  );
}

function RegionCards() {
  const F = useGeneral().fields;
  const { t } = useTranslation();
  const general = useGeneral();
  const label = useLabel();
  const { regional, now } = general;
  if (!regional) return null;
  return (
    <>
      <KitCard
        panel="fuso"
        value={`${label(optionLabelKey(F.timezone, regional.timeZone), regional.timeZone)} · ${utcOffset(regional.timeZone, now)}`}
        sub={t(F.timezone.descriptionKey)}
        status={<FieldPill field="timezone" />}
      >
        <ZoneList regional={regional} />
      </KitCard>
      <KitCard
        panel="moeda"
        value={label(
          optionLabelKey(F.currency, regional.currency),
          regional.currency,
        )}
        sub={t("settings.config.warnings.currency")}
        status={
          <span className="skit-pill skit-pill--warn">
            <ShieldAlert size={13} aria-hidden="true" />
            {t("settings.sensitive")}
          </span>
        }
      >
        <MoneyList regional={regional} />
      </KitCard>
      <KitCard
        panel="idioma"
        value={label(
          optionLabelKey(F.locale, regional.locale),
          regional.locale,
        )}
        sub={t("settings.general.idioma.effect")}
        status={<FieldPill field="locale" />}
      >
        <LocaleList regional={regional} />
      </KitCard>
    </>
  );
}

/** O estado de gravacao do campo, no rodape do cartao (some quando nada houve). */
function FieldPill({ field }: { field: "timezone" | "currency" | "locale" }) {
  const { t } = useTranslation();
  const status = useGeneral().engine.fields[field];
  if (!status) return null;
  return (
    <span
      className={`skit-pill skit-pill--${status.state === "error" ? "bad" : status.state === "saving" ? "info" : "ok"}`}
    >
      {t(
        status.state === "error"
          ? "settings.kit.field.notSaved"
          : `settings.kit.field.${status.state}`,
      )}
    </span>
  );
}

/**
 * O Inicio da aba Geral: o heroi e os tres cartoes. A moldura da leitura
 * (carregando, falhou, velha, sem rede) e da casca (`KitShell remote`), no
 * computador e no celular.
 */
export function GeneralInicioBoard() {
  return (
    <KitBoard area="inicio" className="ggen-board ggen-board--inicio">
      <Hero />
      <RegionCards />
    </KitBoard>
  );
}

function OriginSketch() {
  const { t } = useTranslation();
  const general = useGeneral();
  const ok = general.origin === "ok";
  return (
    <div className="ggen-sketch" data-state={general.origin}>
      <span className="ggen-sketch__street ggen-sketch__street--h" />
      <span className="ggen-sketch__street ggen-sketch__street--v" />
      <span className="ggen-sketch__street ggen-sketch__street--h2" />
      <span className="ggen-sketch__street ggen-sketch__street--v2" />
      <span className="ggen-sketch__pin" aria-hidden="true">
        <MapPin size={26} />
        {ok ? (
          <span className="ggen-sketch__label">
            {t("settings.general.cards.saidaPin")}
          </span>
        ) : null}
      </span>
      <span
        className={`skit-pill ${ok ? "skit-pill--ok" : "skit-pill--bad"} ggen-sketch__flag`}
      >
        {ok
          ? t("settings.general.cards.saidaOk")
          : t("settings.general.cards.saidaMissing")}
      </span>
    </div>
  );
}

function Rings() {
  const { i18n } = useTranslation();
  const general = useGeneral();
  const config = general.config?.data;
  const locale = general.regional?.locale ?? i18n.language;
  if (!config) return <div className="ggen-rings" data-empty="true" />;
  const zones = [...config.zones].sort((a, b) => a.maxKm - b.maxKm);
  const outer = Math.max(config.maxKm, zones.at(-1)?.maxKm ?? 0) || 1;
  return (
    <div className="ggen-rings">
      <div className="ggen-rings__art" aria-hidden="true">
        {[...zones].reverse().map((zone) => (
          <span
            key={zone.maxKm}
            className="ggen-rings__ring"
            style={{ width: `${Math.max(18, (zone.maxKm / outer) * 100)}%` }}
          />
        ))}
        <span className="ggen-rings__home">
          <Bike size={14} />
        </span>
      </div>
      <ul className="ggen-opts ggen-opts--fees">
        {zones.map((zone) => (
          <li key={zone.maxKm}>
            <span>{`≤ ${zone.maxKm.toLocaleString(locale)} km`}</span>
            <b>
              {general.regional
                ? moneyText(zone.feeCents, general.regional)
                : formatCurrency(zone.feeCents)}
            </b>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function GeneralEntregasBoard() {
  const { t, i18n } = useTranslation();
  const general = useGeneral();
  const config = general.config?.data;
  const beyond = config ? radiusBeyondLastZone(config) : null;
  const locale = general.regional?.locale ?? i18n.language;
  return (
    <KitBoard area="entregas" className="ggen-board ggen-board--entregas">
      <KitCard
        panel="saida"
        value={originValue(general, t)}
        sub={t("delivery.location.subtitle")}
      >
        <OriginSketch />
      </KitCard>
      <KitCard
        panel="faixas"
        value={zonesValue(config, t, locale)}
        sub={
          beyond
            ? t("settings.general.preview.lastZone", {
                from: beyond.from.toLocaleString(locale),
                to: beyond.to.toLocaleString(locale),
              })
            : undefined
        }
      >
        <Rings />
      </KitCard>
    </KitBoard>
  );
}

/** O corpo do cartao-resumo do trilho: o relogio da filial. */
export function GeneralSummary() {
  const { t } = useTranslation();
  const { regional, now, fields } = useGeneral();
  if (!regional) return null;
  // "Sao Paulo (BRT)" -> "Sao Paulo": o trilho tem 150 px para a linha.
  const city = zoneName(fields, regional.timeZone, t);
  return (
    <div className="ggen-sum">
      <span className="ggen-sum__clock">{clockText(now, regional)}</span>
      <span className="ggen-sum__t">
        <strong>{t("settings.general.summary.now")}</strong>
        <small>{`${city} · ${regional.currency}`}</small>
      </span>
    </div>
  );
}

/** O heroi do Inicio no celular: o relogio e a conferencia. */
export function GeneralMobileHero() {
  const { t } = useTranslation();
  const general = useGeneral();
  const { regional, now } = general;
  return (
    <section
      className="ggen-mhero"
      aria-label={t("settings.general.home.checks")}
    >
      {regional ? (
        <div className="ggen-mhero__clock">
          <span className="ggen-mhero__time">{clockText(now, regional)}</span>
          <span className="ggen-mhero__date">
            {longDateText(now, regional)}
          </span>
        </div>
      ) : null}
      <Checks compact />
      {general.canView && !general.canManage ? (
        <p className="ggen-readonly">
          <Lock size={14} aria-hidden="true" />
          {t("settings.kit.readOnly")}
        </p>
      ) : null}
    </section>
  );
}

/**
 * A PREVIA "COMO APARECE": a comanda, a reserva e o fechamento de caixa no
 * fuso, na moeda e no idioma da filial (ou da escolha que espera o "sim"); em
 * Entregas, a taxa por distancia com as faixas gravadas, pela regra do
 * servidor. Numeros de exemplo, e a coluna diz isso no selo.
 */
export function GeneralPreview() {
  const { t, i18n } = useTranslation();
  const shell = useKitShell();
  const general = useGeneral();
  const deliveryArea =
    shell.route.area === "entregas" ||
    shell.route.panel === "saida" ||
    shell.route.panel === "faixas";
  if (deliveryArea || !general.shown) {
    const config = general.config?.data;
    const regional = general.shown;
    const locale = regional?.locale ?? i18n.language;
    if (!config)
      return (
        <p className="ggen-pv__empty">
          {t("settings.general.preview.noZones")}
        </p>
      );
    const zones = [...config.zones].sort((a, b) => a.maxKm - b.maxKm);
    const money = (cents: number | null) =>
      cents === null
        ? "-"
        : regional
          ? moneyText(cents, regional)
          : formatCurrency(cents);
    const sampleKm = Math.max(
      0.5,
      Math.round((zones[0]?.maxKm ?? 2) * 0.8 * 10) / 10,
    );
    const sample = feeForDistance(sampleKm, config);
    const beyond = radiusBeyondLastZone(config);
    return (
      <div className="ggen-pv">
        <article className="ggen-ticket">
          <header className="ggen-ticket__head">
            <b>{t("settings.general.preview.deliveryTitle")}</b>
          </header>
          <ul className="ggen-ticket__lines">
            {zones.map((zone) => (
              <li key={zone.maxKm}>
                <span>
                  {t("settings.general.preview.upTo", {
                    km: zone.maxKm.toLocaleString(locale),
                  })}
                </span>
                <b>{money(zone.feeCents)}</b>
              </li>
            ))}
            <li className="is-off">
              <span>
                {t("settings.general.preview.beyond", {
                  km: config.maxKm.toLocaleString(locale),
                })}
              </span>
              <b>{t("settings.general.preview.outOfRange")}</b>
            </li>
          </ul>
          {beyond ? (
            <p className="ggen-ticket__note">
              {t("settings.general.preview.lastZone", {
                from: beyond.from.toLocaleString(locale),
                to: beyond.to.toLocaleString(locale),
              })}
            </p>
          ) : null}
        </article>
        <p className="ggen-pvrow">
          <Bike size={16} aria-hidden="true" />
          {t("settings.general.preview.deliveryLine", {
            km: sampleKm.toLocaleString(locale),
            fee: money(sample.feeCents),
          })}
        </p>
      </div>
    );
  }
  const shown = general.shown;
  const now = general.now;
  const later = new Date(now.getTime() + 90 * 60_000);
  const money = (cents: number) => moneyText(cents, shown);
  return (
    <div className="ggen-pv" lang={shown.locale}>
      <article className="ggen-ticket">
        <header className="ggen-ticket__head">
          <b>{t("settings.general.preview.order")}</b>
          <time dateTime={now.toISOString()}>{clockText(now, shown)}</time>
        </header>
        <ul className="ggen-ticket__lines">
          <li>
            <span>{`2× ${t("settings.general.preview.item1")}`}</span>
            <b>{money(6580)}</b>
          </li>
          <li>
            <span>{`1× ${t("settings.general.preview.item2")}`}</span>
            <b>{money(700)}</b>
          </li>
        </ul>
        <footer className="ggen-ticket__total">
          <span>{t("settings.general.preview.total")}</span>
          <b>{money(7280)}</b>
        </footer>
      </article>
      <p className="ggen-pvrow">
        <CalendarClock size={16} aria-hidden="true" />
        <span>
          {t("settings.general.preview.reservation", {
            date: shortDateText(later, shown),
            time: clockText(later, shown),
          })}
        </span>
      </p>
      <p className="ggen-pvrow">
        <Landmark size={16} aria-hidden="true" />
        <span>
          {t("settings.general.preview.cash", {
            date: numericDateText(now, shown),
          })}
        </span>
      </p>
      <p className="ggen-pv__hint">{t("settings.general.preview.hint")}</p>
    </div>
  );
}
