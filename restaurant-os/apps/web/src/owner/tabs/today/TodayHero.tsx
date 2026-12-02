/**
 * O cabecalho do dia: "ao vivo", quanto vendeu ate agora (de `channels`, a
 * mesma fonte das celulas e de "Onde vendeu") e, embaixo, o ritmo do dia
 * (`PaceBlock`: a comparacao com o mesmo dia da semana passada e a curva).
 * A caixa do ritmo tem altura fixa: o numero grande nunca se mexe.
 *
 * Troca de marca na lente (ou virada do dia): enquanto a leitura nova nao
 * chega, o numero da chave anterior fica ESMAECIDO, o topo diz "Atualizando"
 * (sem ponto "ao vivo" e sem hora) e o odometro rola quando o novo chega.
 * A hora so aparece com dado proprio e `dataUpdatedAt > 0` (nunca a hora do
 * instante zero). Leitura nova que falha: "Tentar de novo" no lugar.
 */
import { useTranslation } from "react-i18next";
import { branchClock, queryView } from "../../../lib/owner-today-model";
import { BigMoney } from "../../ui/Money";
import { ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import { PaceBlock } from "./PaceBlock";
import type { TodayData } from "./use-today-data";

export function TodayHero({ channels, pace }: Pick<TodayData, "channels" | "pace">) {
  const { t } = useTranslation();
  const { region } = useOwner();
  const view = queryView(channels);
  const report = view.show ? channels.data : undefined;
  const time =
    view.state === "ready" && channels.dataUpdatedAt > 0
      ? branchClock(channels.dataUpdatedAt, region)
      : null;
  const live = view.live && time !== null;

  return (
    <section className="ow-hero ow-in" aria-labelledby="ow-hero-eyebrow">
      <p className="ow-eyebrow" id="ow-hero-eyebrow" data-ow-view={view.state}>
        <i className={live ? "ow-live" : "ow-live ow-live--off"} aria-hidden="true" />
        <span>
          {view.stale
            ? t("owner.today.hero.updating")
            : time
              ? t("owner.today.hero.live", { time })
              : t("owner.today.hero.waiting")}
        </span>
      </p>
      <div
        className={view.stale ? "ow-big ow-stale" : "ow-big"}
        aria-busy={view.stale || undefined}
      >
        {view.retry ? (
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
