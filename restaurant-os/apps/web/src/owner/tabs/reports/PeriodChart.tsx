/**
 * AS BARRAS DO PERIODO: por hora em "Hoje", por dia em 7 e 30 dias, cada uma
 * com o TRACO do periodo anterior (a mesma hora do dia comparado; o mesmo
 * indice de dia). Divs a mao, sem biblioteca.
 *
 * - Tocar (ou arrastar) numa coluna escolhe o balde; a leitura fica FIXA em
 *   cima das barras (valor, pedidos e o do anterior), nunca um balao que
 *   flutua. A coluna inteira e o alvo (8 rem de altura), mesmo com 30 barras.
 * - Teclado: a coluna escolhida e a unica na ordem do Tab; setas, Home e End
 *   andam entre elas.
 * - Dia sem venda continua no lugar, com um traco no chao e "Sem venda".
 * - Todos os estados (carregando, erro, servidor antigo, vazio) ocupam a
 *   MESMA altura do grafico: trocar de periodo nao pula a tela.
 */
import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  axisTicks,
  localDayParts,
  paceBars,
  type OwnerPaceBar,
} from "../../../lib/owner-reports-model";
import { pluralSuffix } from "../../../lib/owner-today-model";
import { localWeekday } from "../../../lib/owner-compare-model";
import type { SalesPace } from "../../api/pace-api";
import { Empty, ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import type { OwnerBlockView } from "../../../lib/owner-reports-model";
import { statusOf, type ReportsData } from "./use-reports-data";

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
/** O cartao tem altura FIXA no CSS (`.ow-rp-chart`); todo estado a ocupa inteira. */
const CARD_HEIGHT = "100%";

const capitalize = (text: string) => (text ? text[0].toLocaleUpperCase() + text.slice(1) : text);

export function PeriodChart({ pace, view }: Pick<ReportsData, "pace"> & { view: OwnerBlockView }) {
  const { t } = useTranslation();
  // `ready`: as barras DESTE periodo. `updating`: as do periodo anterior,
  // apagadas e marcadas como ocupadas ate as novas chegarem. `error`: a
  // leitura nova falhou; nunca ficam as barras do outro periodo.
  const data = view === "ready" || view === "updating" ? pace.data : undefined;

  if (view === "error" && statusOf(pace.error) === 404) {
    // Servidor anterior a rota: estado quieto, sem vermelho e sem botao.
    return (
      <div className="ow-card ow-rp-chart ow-in" data-ow-chart="old">
        <Empty icon="chart" height={CARD_HEIGHT} className="ow-rp-quiet">
          {t("owner.reports.chart.unavailable")}
        </Empty>
      </div>
    );
  }
  if (view === "error") {
    return (
      <div className="ow-card ow-rp-chart ow-in" data-ow-chart="error">
        <ErrorRetry
          height={CARD_HEIGHT}
          busy={pace.isFetching}
          onRetry={() => void pace.refetch()}
        />
      </div>
    );
  }
  const loading = (
    <div className="ow-card ow-rp-chart ow-rp-chart--body ow-in" data-ow-chart="loading" aria-hidden="true">
      <div className="ow-rp-readout">
        <Skeleton width="8rem" height="1.25rem" />
        <Skeleton width="12rem" height="0.875rem" />
      </div>
      <div className="ow-rp-cols ow-rp-cols--loading" style={{ "--ow-n": 7 } as CSSProperties}>
        {[38, 52, 46, 61, 70, 92, 58].map((height, index) => (
          <span key={index} className="ow-rp-col">
            <span className="ow-rp-col__bar ow-skel" style={{ "--ow-h": `${height}%` } as CSSProperties} />
          </span>
        ))}
      </div>
      <div className="ow-rp-axis" />
      <div className="ow-rp-legend" />
    </div>
  );
  if (!data) return loading;

  const model = paceBars(data);
  if (model.empty || model.bars.length === 0) {
    // O vazio do periodo ANTERIOR nao e o vazio deste: espera o novo.
    if (view === "updating") return loading;
    return (
      <div className="ow-card ow-rp-chart ow-in" data-ow-chart="empty">
        <Empty icon="chart" height={CARD_HEIGHT} className="ow-rp-quiet">
          {t("owner.reports.chart.empty")}
        </Empty>
      </div>
    );
  }
  // Remonta ao trocar de periodo: a escolha volta para o balde de agora.
  return <Bars key={`${data.period}:${data.timeZone}`} pace={data} model={model} stale={view === "updating"} />;
}

function Bars({
  pace,
  model,
  stale,
}: {
  pace: SalesPace;
  model: ReturnType<typeof paceBars>;
  stale: boolean;
}) {
  const { t } = useTranslation();
  const { money, count, region } = useOwner();
  const bars = model.bars;
  const last = bars.reduce((found, bar, index) => (bar.live ? index : found), bars.length - 1);
  const [picked, setPicked] = useState<number | null>(null);
  const selected = Math.min(bars.length - 1, Math.max(0, picked ?? last));
  const group = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const hour = model.kind === "hour";
  const n = bars.length;

  const hourText = (h: number) => t("owner.reports.chart.hour", { h });
  const whenOf = (bar: OwnerPaceBar) => {
    if (hour && bar.hour !== null) {
      return bar.live
        ? t("owner.reports.chart.hourNow", { from: hourText(bar.hour) })
        : t("owner.reports.chart.hourRange", { from: hourText(bar.hour), to: hourText((bar.hour + 1) % 24) });
    }
    if (bar.live) return t("owner.reports.chart.todayNow");
    const parts = localDayParts(bar.start, pace.timeZone, region.locale);
    return parts ? capitalize(t("owner.reports.chart.dayLong", { weekday: parts.weekdayLong, date: parts.date })) : "";
  };
  const previousOf = (bar: OwnerPaceBar) => {
    if (bar.prevCents === null) return t("owner.reports.chart.previousNone");
    const value = money(bar.prevCents);
    if (hour) {
      const weekday = localWeekday(bar.prevStart, pace.timeZone);
      const ref = weekday === null ? t("owner.compare.in.lastWeek") : t(`owner.compare.in.${WEEKDAY_KEYS[weekday]}`);
      return t("owner.reports.chart.previousRef", { ref: capitalize(ref), value });
    }
    const parts = localDayParts(bar.prevStart, pace.timeZone, region.locale);
    const when = parts ? `${parts.weekdayShort}, ${parts.date}` : "";
    return t("owner.reports.chart.previousOn", { when, value });
  };
  const valueOf = (bar: OwnerPaceBar) =>
    bar.cents === null
      ? t("owner.reports.chart.future")
      : bar.cents <= 0
        ? t("owner.reports.chart.noSale")
        : money(bar.cents);
  const ordersOf = (bar: OwnerPaceBar) =>
    bar.orders === null
      ? null
      : t(`owner.reports.chart.orders${pluralSuffix(bar.orders)}`, { n: count(bar.orders) });

  const choose = (index: number, focus = false) => {
    const next = Math.min(n - 1, Math.max(0, index));
    setPicked(next);
    if (focus) {
      const buttons = group.current?.querySelectorAll<HTMLButtonElement>(".ow-rp-col");
      buttons?.[next]?.focus();
    }
  };
  const indexAt = (clientX: number) => {
    const rect = group.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return selected;
    return Math.floor(((clientX - rect.left) / rect.width) * n);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    dragging.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ponteiro que ja saiu: a escolha vale do mesmo jeito.
    }
    choose(indexAt(event.clientX));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) choose(indexAt(event.clientX));
  };
  const stop = () => {
    dragging.current = false;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = {
      ArrowLeft: selected - 1,
      ArrowRight: selected + 1,
      Home: 0,
      End: n - 1,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    choose(moves[event.key], true);
  };

  const bar = bars[selected];
  const orders = ordersOf(bar);
  const ticks = axisTicks(n, model.kind);
  const tickLabel = (index: number) => {
    const item = bars[index];
    if (hour) return item.hour === null ? "" : hourText(item.hour);
    if (item.live) return t("owner.reports.chart.today");
    const parts = localDayParts(item.start, pace.timeZone, region.locale);
    if (!parts) return "";
    return n <= 7 ? parts.weekdayShort : parts.date;
  };
  const style = { "--ow-n": n } as CSSProperties;

  return (
    <div
      className={stale ? "ow-card ow-rp-chart ow-rp-chart--body ow-rp-chart--stale ow-in" : "ow-card ow-rp-chart ow-rp-chart--body ow-in"}
      data-ow-chart={stale ? "updating" : "bars"}
      aria-busy={stale || undefined}
    >
      <div className="ow-rp-readout" aria-live="polite">
        <p className="ow-rp-readout__main">
          <b className={bar.cents === null || bar.cents <= 0 ? "ow-rp-readout__none" : undefined}>{valueOf(bar)}</b>
          <span>{whenOf(bar)}</span>
        </p>
        <p className="ow-rp-readout__sub">
          {orders ? <span>{orders}</span> : null}
          <span className="ow-rp-readout__prev">
            <i className="ow-rp-swatch" aria-hidden="true" />
            {previousOf(bar)}
          </span>
        </p>
      </div>
      <div
        ref={group}
        className={n > 10 ? "ow-rp-cols ow-rp-cols--dense" : "ow-rp-cols"}
        role="group"
        aria-label={t(hour ? "owner.reports.chart.hourAria" : "owner.reports.chart.dayAria")}
        style={style}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        onKeyDown={onKeyDown}
      >
        {bars.map((item, index) => {
          const classes = ["ow-rp-col"];
          if (index === selected) classes.push("ow-rp-col--on");
          if (item.cents !== null && item.cents <= 0) classes.push("ow-rp-col--zero");
          if (item.future) classes.push("ow-rp-col--future");
          const columnStyle = {
            "--ow-i": index,
            "--ow-h": `${item.cents === null ? 0 : Math.max(item.cents > 0 ? 2.5 : 0, item.height)}%`,
            "--ow-m": `${item.mark ?? 0}%`,
          } as CSSProperties;
          const spoken = [whenOf(item), valueOf(item), ordersOf(item), previousOf(item)]
            .filter(Boolean)
            .join(". ");
          return (
            <button
              key={item.start ?? `h${item.hour}`}
              type="button"
              className={classes.join(" ")}
              style={columnStyle}
              tabIndex={index === selected ? 0 : -1}
              aria-pressed={index === selected}
              aria-label={spoken}
              onClick={() => choose(index)}
            >
              <span className="ow-rp-col__bar" />
              {item.mark !== null ? <span className="ow-rp-col__mark" /> : null}
            </button>
          );
        })}
      </div>
      <div className={n > 7 ? "ow-rp-axis ow-rp-axis--spread" : "ow-rp-axis"} style={style} aria-hidden="true">
        {ticks.map((tick) => (
          <span
            key={tick.index}
            className={`ow-rp-tick ow-rp-tick--${tick.align}${tick.index === selected ? " ow-rp-tick--on" : ""}`}
            style={{ "--ow-c": tick.index, gridColumn: tick.index + 1 } as CSSProperties}
          >
            {tickLabel(tick.index)}
          </span>
        ))}
      </div>
      <p className="ow-rp-legend">
        <i className="ow-rp-swatch" aria-hidden="true" />
        <span>{t("owner.reports.chart.legend")}</span>
      </p>
    </div>
  );
}
