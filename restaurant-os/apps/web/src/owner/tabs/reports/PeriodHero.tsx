/**
 * O cabecalho do periodo: quanto vendeu (o mesmo numero grande da aba Hoje) e a
 * frase de comparacao UNICA do app (`paceCompare`, a mesma da aba Hoje).
 *
 * A PILULA e a mesma da aba Hoje (`tabs/today/PaceBlock.tsx`): a mesma frase
 * (sem "ate esta hora": o rotulo de cima ja diz a hora), as mesmas setas e as
 * mesmas cores. Descer e ambar (atencao, nao alarme), subir e verde, igual e
 * "sem venda nos dois lados" sao neutros. Sempre ha pilula quando o
 * `sales-pace` respondeu; nunca fica um buraco no lugar dela.
 *
 * O total vem do `sales-pace` ou, enquanto ele nao chega (ou num servidor
 * anterior a rota, 404), de `reports/channels` do mesmo intervalo (mesma regra
 * de venda); sem o `sales-pace` a pilula nao aparece e a faixa dela fica com a
 * altura reservada (chegar ou sumir nao empurra o grafico).
 */
import { useTranslation } from "react-i18next";
import { paceCompare } from "../../../lib/owner-compare-model";
import type { OwnerReportPeriod } from "../../../lib/owner-reports-model";
import { branchClock } from "../../../lib/owner-today-model";
import { BigMoney } from "../../ui/Money";
import { ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import type { ReportsData } from "./use-reports-data";

/** As setas da pilula, as mesmas da aba Hoje. */
const ARROW = {
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  flat: "M5 12h14",
} as const;

export function PeriodHero({
  period,
  pace,
  channels,
}: { period: OwnerReportPeriod } & Pick<ReportsData, "pace" | "channels">) {
  const { t } = useTranslation();
  const { region } = useOwner();
  const paceData = pace.data;
  const paceGone = !paceData && pace.isError;
  const report = channels.data;
  // As duas leituras usam a MESMA regra de venda e fecham no centavo: quem
  // chegar primeiro mostra o numero.
  const total = paceData ? paceData.current.totalCents : report ? report.totals.revenueCents : null;
  const failed = total === null && paceGone && channels.isError && !report;

  let eyebrow: string;
  if (period === "today") {
    const at = paceData ? Date.parse(paceData.asOf) : report ? channels.dataUpdatedAt : NaN;
    eyebrow = Number.isFinite(at)
      ? t("owner.reports.hero.today", { time: branchClock(at, region) })
      : t("owner.reports.hero.todayWaiting");
  } else {
    eyebrow = t(period === "7d" ? "owner.reports.hero.week" : "owner.reports.hero.month");
  }

  const compare = paceData ? paceCompare(paceData, { withTime: false }) : null;
  const tone: keyof typeof ARROW =
    compare?.kind === "up" || compare?.kind === "fresh"
      ? "up"
      : compare?.kind === "down"
        ? "down"
        : "flat";
  const sentence =
    compare?.key && compare.refKey
      ? t(compare.key, { percent: compare.percent, ref: t(compare.refKey, compare.refParams) })
      : t("owner.reports.hero.none");

  return (
    <section className="ow-rp-hero ow-in" aria-labelledby="ow-rp-eyebrow">
      <p className="ow-rp-eyebrow" id="ow-rp-eyebrow">
        {eyebrow}
      </p>
      <div className="ow-rp-big">
        {failed ? (
          <ErrorRetry
            inline
            busy={pace.isFetching || channels.isFetching}
            onRetry={() => {
              void pace.refetch();
              void channels.refetch();
            }}
          />
        ) : total !== null ? (
          <BigMoney cents={total} />
        ) : (
          <Skeleton width="13rem" height="2.875rem" />
        )}
      </div>
      <div className="ow-rp-delta-slot">
        {compare ? (
          <p className={`ow-rp-delta ow-rp-delta--${tone}`} data-ow-message="" data-ow-delta={compare.kind}>
            <svg className="ow-rp-delta__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d={ARROW[tone]} />
            </svg>
            <span>{sentence}</span>
          </p>
        ) : null}
      </div>
    </section>
  );
}
