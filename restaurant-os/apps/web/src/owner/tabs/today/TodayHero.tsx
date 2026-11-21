/**
 * O cabecalho do dia: "ao vivo", quanto vendeu ate agora (de `channels`, a
 * mesma fonte das celulas e de "Onde vendeu") e, embaixo, o ritmo do dia
 * (`PaceBlock`: a comparacao com o mesmo dia da semana passada e a curva).
 * A caixa do ritmo tem altura fixa: o numero grande nunca se mexe.
 */
import { useTranslation } from "react-i18next";
import { branchClock } from "../../../lib/owner-today-model";
import { BigMoney } from "../../ui/Money";
import { ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import { PaceBlock } from "./PaceBlock";
import type { TodayData } from "./use-today-data";

export function TodayHero({ channels, pace }: Pick<TodayData, "channels" | "pace">) {
  const { t } = useTranslation();
  const { region } = useOwner();
  const report = channels.data;
  const failed = channels.isError && !report;
  const time = report ? branchClock(channels.dataUpdatedAt, region) : null;

  return (
    <section className="ow-hero ow-in" aria-labelledby="ow-hero-eyebrow">
      <p className="ow-eyebrow" id="ow-hero-eyebrow">
        <i className={report && !channels.isError ? "ow-live" : "ow-live ow-live--off"} aria-hidden="true" />
        <span>{time ? t("owner.today.hero.live", { time }) : t("owner.today.hero.waiting")}</span>
      </p>
      <div className="ow-big">
        {failed ? (
          <ErrorRetry
            inline
            busy={channels.isFetching}
            onRetry={() => void channels.refetch()}
          />
        ) : report ? (
          <BigMoney cents={report.totals.revenueCents} />
        ) : (
          <Skeleton width="13rem" height="2.875rem" />
        )}
      </div>
      <PaceBlock pace={pace} />
    </section>
  );
}
