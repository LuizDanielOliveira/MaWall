import { useTranslation } from "react-i18next";
import { Check, Clock, ScanQrCode, X, Zap } from "lucide-react";
import { formatCurrency } from "../../../../ui/formatters";
import {
  localDateKey,
  wallClock,
} from "../../../../lib/storefront-availability";
import { StorefrontSwitchField } from "../../storefront-v5-fields";
import { useStorefrontEngine } from "../engine-context";
import { storeStatus } from "../signals";
import { useSignalInputs } from "../use-signals";
import { useTableQrList } from "./board-data";
import { RecebeChoices } from "./RecebeChoices";
import { SummaryCard } from "./SummaryCard";

/*
 * O QUADRO DE PEDIDOS E ENTREGA (SPEC §3; capturas 14 e 18): os tres jeitos
 * de receber como cartoes grandes com o interruptor DENTRO do quadro (e a
 * pergunta no lugar ao desligar), a semana em sete barras com a marca de
 * agora, o chip de tempo que a capa mostra, as mesas com e sem QR e o que a
 * tela do pedido mostra.
 */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
const minutes = (hhmm: string) =>
  Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export function PedidosCards() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const inputs = useSignalInputs();
  const { view, data } = engine;
  const hours = engine.hours.data;
  const status = storeStatus(inputs);
  const tables = useTableQrList();
  const tableRows = tables.data?.tables ?? [];
  const withQr = tables.data
    ? tableRows.filter((table) => table.active).length
    : data.activeTableQrCount;
  const timezone = hours?.timezone;
  const todayKey = timezone ? localDateKey(inputs.now, timezone) : null;
  const today = todayKey
    ? new Date(`${todayKey}T12:00:00Z`).getUTCDay()
    : inputs.now.getDay();
  const nowMinutes = timezone ? minutes(wallClock(inputs.now, timezone)) : 0;
  const windows = hours?.windows ?? [];
  const summary = (() => {
    if (!hours) return undefined;
    if (!windows.length) return t("storefrontV5.cards.horarios.none");
    const byDay = WEEK.map((day) =>
      windows
        .filter((window) => window.weekday === day)
        .map((window) => `${window.opensAt}-${window.closesAt}`)
        .sort()
        .join(","),
    );
    if (byDay.every((day) => day === byDay[0]) && byDay[0])
      return t("storefrontV5.cards.horarios.everyDay", {
        hours: windows
          .filter((window) => window.weekday === WEEK[0])
          .map((window) =>
            t("storefrontV5.ops.horarios.range", {
              opens: window.opensAt,
              closes: window.closesAt,
            }),
          )
          .join(", "),
      });
    return t("storefrontV5.cards.horarios.ranges", { count: windows.length });
  })();
  const statusLabel = (() => {
    switch (status.kind) {
      case "open":
        return { tone: "ok", text: t("storefrontV5.cards.horarios.open") };
      case "closed":
        return { tone: "info", text: t("storefrontV5.cards.horarios.closed") };
      case "paused":
        return { tone: "warn", text: t("storefrontV5.cards.horarios.paused") };
      case "cashier":
        return { tone: "warn", text: t("storefrontV5.cards.horarios.cashier") };
      case "off":
        return { tone: "bad", text: t("storefrontV5.shell.status.off") };
      case "noslug":
        return { tone: "warn", text: t("storefrontV5.shell.status.noslug") };
      default:
        return null;
    }
  })();
  const tracking = [
    { field: "trackingShowsItems", on: view.trackingShowsItems },
    { field: "trackingShowsCourier", on: view.trackingShowsCourier },
    // Teto 0 = mapa desligado por orcamento no servidor (`tracking-map.ts`):
    // com o interruptor ligado e o teto em 0 o cliente NAO ve o mapa, e o
    // cartao nao pode dizer que ve.
    {
      field: "trackingShowsMap",
      on: view.trackingShowsMap && view.trackingMapMonthlyCap > 0,
    },
  ] as const;
  return (
    <div className="sfx-board sfx-board--pedidos">
      <SummaryCard
        panel="recebe"
        span={2}
        sub={false}
        note={t("storefrontV5.cards.recebe.note")}
        go={t("storefrontV5.cards.recebe.go")}
        brief={
          [
            view.acceptsPickup ? t("storefrontV5.home.modes.pickup") : null,
            view.acceptsDelivery ? t("storefrontV5.home.modes.delivery") : null,
            view.acceptsTable ? t("storefrontV5.home.modes.table") : null,
          ]
            .filter(Boolean)
            .join(" · ") || t("storefrontV5.home.modes.none")
        }
      >
        <div className="sfx-card__inner sfx-recebevis">
          <RecebeChoices compact />
          {/* No quadro, as frases curtas do desenho ("Aceitar pedidos
              sozinho"): o cartao divide a altura do quadro e nao cresce. A
              explicacao inteira mora no painel. */}
          <StorefrontSwitchField
            {...engine.blockProps}
            field="autoAccept"
            icon={<Zap size={18} />}
            label={t("storefrontV5.ops.labels.autoAccept")}
            on={t("storefrontV5.cards.recebe.autoOn", {
              count: data.autoAcceptHourlyCap,
            })}
            off={t("storefrontV5.cards.recebe.autoOff")}
          />
        </div>
      </SummaryCard>

      <SummaryCard
        panel="horarios"
        status={
          statusLabel ? (
            <span className={`sfx-pill sfx-pill--${statusLabel.tone}`}>
              {statusLabel.text}
            </span>
          ) : null
        }
        value={summary}
        sub={
          hours
            ? t("storefrontV5.cards.horarios.sub", {
                count: hours.exceptions.length,
              })
            : false
        }
        brief={summary}
      >
        {hours && windows.length ? (
          <div className="sfx-weekbar" aria-hidden="true">
            {WEEK.map((day) => (
              <span
                key={day}
                className={day === today ? "is-today" : undefined}
              >
                <i>
                  {windows
                    .filter((window) => window.weekday === day)
                    .map((window) => {
                      const start = minutes(window.opensAt);
                      const raw = minutes(window.closesAt);
                      const end = raw <= start ? 1440 : raw;
                      return (
                        <em
                          key={`${window.opensAt}-${window.closesAt}`}
                          style={{
                            top: `${(start / 1440) * 100}%`,
                            bottom: `${100 - (end / 1440) * 100}%`,
                          }}
                        />
                      );
                    })}
                  {day === today && timezone ? (
                    <u style={{ top: `${(nowMinutes / 1440) * 100}%` }} />
                  ) : null}
                </i>
                <small>{t(`storefrontV5.ops.horarios.initial.${day}`)}</small>
              </span>
            ))}
          </div>
        ) : hours ? (
          <div className="sfx-empty sfx-empty--card">
            <span className="sfx-empty__art" aria-hidden="true">
              <Clock size={22} />
            </span>
            <b>{t("storefrontV5.cards.horarios.none")}</b>
            <span>{t("storefrontV5.cards.horarios.cashierHint")}</span>
          </div>
        ) : null}
      </SummaryCard>

      <SummaryCard
        panel="tempos"
        sub={false}
        brief={t("storefrontV5.ops.tempos.prepValue", {
          min: view.prepMinutesMin,
          max: view.prepMinutesMax,
        })}
      >
        <div className="sfx-tempovis">
          <span className="sfx-tempovis__chip">
            <Clock size={16} aria-hidden="true" />
            {t("storefrontV5.ops.tempos.prepValue", {
              min: view.prepMinutesMin,
              max: view.prepMinutesMax,
            })}
          </span>
          <small>{t("storefrontV5.cards.tempos.cover")}</small>
        </div>
        <dl className="sfx-kv">
          <div>
            <dt>{t("storefrontV5.cards.tempos.delivery")}</dt>
            <dd>
              {t("storefrontV5.cards.tempos.extra", {
                count: view.deliveryExtraMinutes,
              })}
            </dd>
          </div>
          <div>
            <dt>{t("storefrontV5.cards.tempos.minimum")}</dt>
            <dd>
              {view.minOrderCents
                ? formatCurrency(view.minOrderCents)
                : t("storefrontV5.cards.tempos.noMinimum")}
            </dd>
          </div>
          <div>
            <dt>{t("storefrontV5.cards.tempos.free")}</dt>
            <dd>
              {data.freeDeliveryAboveCents != null
                ? t("storefrontV5.cards.tempos.freeAbove", {
                    amount: formatCurrency(data.freeDeliveryAboveCents),
                  })
                : t("storefrontV5.cards.tempos.freeOff")}
            </dd>
          </div>
        </dl>
      </SummaryCard>

      <SummaryCard
        panel="mesas"
        status={
          view.acceptsTable ? (
            <span className="sfx-pill sfx-pill--ok">
              <Check size={13} aria-hidden="true" />
              {t("storefrontV5.ops.board.on")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--off">
              {t("storefrontV5.ops.board.off")}
            </span>
          )
        }
        value={
          tables.data
            ? t("storefrontV5.ops.mesas.counts", {
                withQr,
                without: tableRows.length - withQr,
              })
            : t("storefrontV5.cards.mesas.withQr", { count: withQr })
        }
        sub={t("storefrontV5.cards.mesas.sub")}
        brief={t("storefrontV5.cards.mesas.withQr", { count: withQr })}
      >
        <div className="sfx-mesavis">
          <span
            className="sfx-qrthumb sfx-qrthumb--lg is-on"
            aria-hidden="true"
          >
            <ScanQrCode size={30} />
          </span>
          {tableRows.length ? (
            <span className="sfx-tablegrid" aria-hidden="true">
              {tableRows.slice(0, 10).map((table) => (
                <span
                  key={table.tableId}
                  className={table.active ? "is-qr" : undefined}
                >
                  {table.code}
                </span>
              ))}
            </span>
          ) : null}
        </div>
      </SummaryCard>

      <SummaryCard
        panel="acompanhamento"
        sub={
          view.trackingShowsMap
            ? t("storefrontV5.cards.acompanhamento.mapCap", {
                count: view.trackingMapMonthlyCap,
              })
            : t("storefrontV5.cards.acompanhamento.timeline")
        }
        brief={t("storefrontV5.cards.acompanhamento.shown", {
          count: tracking.filter((item) => item.on).length,
        })}
      >
        <ul className="sfx-trackvis">
          {tracking.map((item) => (
            <li key={item.field} className={item.on ? "is-on" : undefined}>
              {item.on ? (
                <Check size={15} aria-hidden="true" />
              ) : (
                <X size={15} aria-hidden="true" />
              )}
              {t(`storefrontV5.cards.acompanhamento.${item.field}`)}
              <span className="sfx-sr">
                {t(
                  item.on
                    ? "storefrontV5.cards.acompanhamento.shownSr"
                    : "storefrontV5.cards.acompanhamento.hiddenSr",
                )}
              </span>
            </li>
          ))}
        </ul>
      </SummaryCard>
    </div>
  );
}
