/**
 * O cabecalho do dia: "ao vivo", quanto vendeu ate agora e o LUGAR reservado
 * da comparacao e do grafico (onda F5, depois do servidor da S1). O lugar tem
 * altura fixa desde ja: quando o grafico ligar, a tela nao muda de tamanho.
 */
import { useTranslation } from "react-i18next";
import { branchClock } from "../../../lib/owner-today-model";
import { OwnerIcon } from "../../ui/Icon";
import { BigMoney } from "../../ui/Money";
import { ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import type { TodayData } from "./use-today-data";

export function TodayHero({ channels }: Pick<TodayData, "channels">) {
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
      <div className="ow-reserved" data-ow-reserved="">
        <span className="ow-reserved__grid" aria-hidden="true" />
        <p data-ow-message="">
          <OwnerIcon name="chart" />
          <span>{t("owner.today.reserved.text")}</span>
        </p>
      </div>
    </section>
  );
}
