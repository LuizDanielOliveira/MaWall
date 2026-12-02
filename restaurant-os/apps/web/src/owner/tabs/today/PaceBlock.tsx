/**
 * O RITMO DO DIA no cabecalho de Hoje (onda F5): a comparacao "ate esta hora"
 * logo abaixo do numero grande e a curva do dia arrastavel embaixo dela.
 *
 * Tudo numa caixa de ALTURA FIXA (`.ow-pace`, a mesma do lugar reservado da
 * F1): carregando, falhou, servidor antigo e pronto ocupam o mesmo espaco, e
 * a tela nao pula quando o dado chega.
 *
 * A frase e a do modelo comum (`paceCompare`, a MESMA da aba Relatorios), sem
 * "ate esta hora": a legenda logo abaixo ja diz "Sexta passada ate 20:14" e a
 * frase cabe numa linha a 360 px. Arrastando, a frase acompanha a hora
 * escolhida (a mesma conta, com os dois acumulados daquela hora).
 */
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { compareCopy, paceCompare, type OwnerCompare } from "../../../lib/owner-compare-model";
import { paceCurve, referenceDayKey } from "../../../lib/owner-pace-model";
import { branchClock, queryView } from "../../../lib/owner-today-model";
import { DayCurve } from "../../ui/DayCurve";
import { OwnerIcon } from "../../ui/Icon";
import { ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import { errorStatus, type TodayData } from "./use-today-data";

const ARROW = {
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  flat: "M5 12h14",
};

function tone(kind: OwnerCompare["kind"]): keyof typeof ARROW {
  if (kind === "up" || kind === "fresh") return "up";
  if (kind === "down") return "down";
  return "flat";
}

function Unavailable() {
  const { t } = useTranslation();
  return (
    <div className="ow-reserved" data-ow-pace="unavailable">
      <span className="ow-reserved__grid" aria-hidden="true" />
      <p data-ow-message="">
        <OwnerIcon name="chart" />
        <span>{t("owner.today.reserved.text")}</span>
      </p>
    </div>
  );
}

export function PaceBlock({ pace }: Pick<TodayData, "pace">) {
  const { t } = useTranslation();
  const { region, money } = useOwner();
  const [picked, setPicked] = useState<number | null>(null);
  // Ritmo de OUTRA marca ou dia (placeholder): esmaecido e sem arrasto ate o
  // novo chegar; se o novo falhar, "Tentar de novo" (ou o estado do 404).
  const view = queryView(pace);
  const data = view.show ? pace.data : undefined;
  const curve = useMemo(() => (data ? paceCurve(data) : null), [data]);

  if (!data) {
    if (view.retry && errorStatus(pace.error) === 404) return <Unavailable />;
    if (view.retry) {
      return (
        <div className="ow-pace ow-pace--error" data-ow-pace="error">
          <ErrorRetry
            className="ow-pace__error"
            message={t("owner.today.pace.error")}
            busy={pace.isFetching}
            onRetry={() => void pace.refetch()}
          />
        </div>
      );
    }
    return (
      <div className="ow-pace" data-ow-pace="loading" aria-hidden="true">
        <Skeleton width="13.5rem" height="1.75rem" />
        <span className="ow-pace__skel">
          <Skeleton width="9rem" height="0.875rem" />
          <Skeleton width="100%" height="3.625rem" />
          <Skeleton width="100%" height="0.75rem" />
        </span>
      </div>
    );
  }
  // Resposta que nao da para desenhar (periodo errado, hora ilegivel): o
  // mesmo estado quieto do servidor antigo, nunca um grafico inventado.
  if (!curve) return <Unavailable />;

  const dayKey = referenceDayKey(data);
  const referenceStart = data.previous.buckets[0]?.start ?? null;
  const nowClock = branchClock(Date.parse(data.asOf), { locale: region.locale, timeZone: data.timeZone });
  const stopLabel = (index: number) => {
    const stop = curve.stops[index];
    return stop.now ? nowClock : t("owner.today.curve.hour", { hour: (stop.minute / 60) % 24 });
  };
  const ofRef = t(`owner.compare.of.${dayKey}`);
  const cents = (value: number) => money(Math.round(value));

  const chosen = picked === null ? null : curve.stops[Math.min(picked, curve.stops.length - 1)];
  const compare =
    chosen && !chosen.now
      ? compareCopy({
          period: "today",
          currentCents: chosen.todayCents,
          previousCents: chosen.previousCents,
          referenceStart,
          timeZone: data.timeZone,
          withTime: false,
        })
      : paceCompare(data, { withTime: false });
  const sentence =
    compare.key && compare.refKey
      ? t(compare.key, { percent: compare.percent, ref: t(compare.refKey, compare.refParams) })
      : t("owner.today.pace.none");
  const direction = tone(compare.kind);

  return (
    <div
      className={view.stale ? "ow-pace ow-stale" : "ow-pace"}
      data-ow-pace={view.stale ? "updating" : "ready"}
      data-ow-compare={compare.kind}
      aria-busy={view.stale || undefined}
    >
      <p className={`ow-delta ow-delta--${direction}`} data-ow-message="">
        <svg className="ow-delta__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d={ARROW[direction]} />
        </svg>
        <span>{sentence}</span>
      </p>
      <DayCurve
        curve={curve}
        label={t("owner.today.pace.aria", { ref: ofRef })}
        todayLabel={t("owner.today.curve.today")}
        previousLabel={t("owner.today.curve.previousUntil", {
          day: t(`owner.today.curve.day.${dayKey}`),
          time: nowClock,
        })}
        stopLabel={stopLabel}
        untilLabel={(time) => t("owner.today.curve.until", { time })}
        tickLabel={(minute) => t("owner.today.curve.hour", { hour: (minute / 60) % 24 })}
        money={cents}
        valueText={(index) =>
          t("owner.today.pace.valueText", {
            time: stopLabel(index),
            today: cents(curve.stops[index].todayCents),
            previous: cents(curve.stops[index].previousCents),
            ref: ofRef,
          })
        }
        onPick={setPicked}
      />
    </div>
  );
}
