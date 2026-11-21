/**
 * "Onde vendeu": por canal (linhas fixas; Salao e Balcao separados quando o
 * servidor manda o valor por canal, a linha unica de antes quando nao) ou por
 * marca (com logo e
 * pedidos). O seletor so aparece com a lente em "Todas" e duas marcas ou mais.
 * Participacao que soma 100 e barra relativa a maior linha (modelo puro).
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  brandRows,
  channelRows,
  channelSplitAvailable,
  pluralSuffix,
  queryView,
  showBrandSplit,
} from "../../../lib/owner-today-model";
import { BarList, BarRow } from "../../ui/BarRow";
import { BrandMark } from "../../ui/Marks";
import { Segmented } from "../../ui/Segmented";
import { ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import type { TodayData } from "./use-today-data";

type Mode = "channel" | "brand";

export function WhereSold({ channels, pace }: Pick<TodayData, "channels" | "pace">) {
  const { t } = useTranslation();
  const { lens, money, count, region } = useOwner();
  const [chosen, setChosen] = useState<Mode>("channel");
  // Dado de OUTRA marca ou dia (placeholder): esmaecido; falha nova: erro.
  const view = queryView(channels);
  const report = view.show ? channels.data : undefined;
  const stale = view.stale ? "ow-stale" : undefined;

  const byBrand = report ? brandRows(report, lens.brands) : [];
  const split = showBrandSplit(lens.brandId, byBrand);
  const mode: Mode = split ? chosen : "channel";
  // O `sales-pace` respondeu: o servidor e o da S1, que manda o valor por canal.
  const splitChannels = report ? channelSplitAvailable(report, pace.data !== undefined) : false;
  const percent = new Intl.NumberFormat(region.locale, { style: "percent" });
  const share = (value: number) => percent.format(value / 100);

  let body;
  if (view.retry) {
    body = (
      <div className="ow-card">
        <ErrorRetry
          height="13rem"
          busy={channels.isFetching}
          onRetry={() => void channels.refetch()}
        />
      </div>
    );
  } else if (!report) {
    body = (
      <div className="ow-card ow-bars" data-ow-equal="where-loading" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="ow-bar-row ow-bar-row--loading">
            <Skeleton width="6rem" height="0.875rem" />
            <Skeleton width="5.5rem" height="0.875rem" />
            <span className="ow-bar-row__track" />
          </div>
        ))}
      </div>
    );
  } else if (mode === "channel") {
    body = (
      <BarList equal="where-channel" label={t("owner.today.where.byChannel")} className={stale}>
        {channelRows(report, { split: splitChannels }).map((row, index) => (
          <BarRow
            key={row.key}
            index={index}
            name={t(`owner.today.where.channel.${row.key}`)}
            value={money(row.revenueCents)}
            share={share(row.share)}
            bar={row.bar}
            empty={row.empty}
            emptyText={t("owner.today.where.noSale")}
          />
        ))}
      </BarList>
    );
  } else {
    body = (
      <BarList equal="where-brand" label={t("owner.today.where.byBrand")} className={stale}>
        {byBrand.map((row, index) => {
          const name = row.main ? t("owner.lens.main") : (row.name ?? "");
          return (
            <BarRow
              key={row.id}
              index={index}
              lead={<BrandMark name={name} logoUrl={row.logoUrl} size={24} />}
              name={name}
              value={money(row.totalCents)}
              share={share(row.share)}
              bar={row.bar}
              empty={row.empty}
              emptyText={t("owner.today.where.noSale")}
              sub={t(`owner.today.where.orders${pluralSuffix(row.orders)}`, {
                n: count(row.orders),
              })}
            />
          );
        })}
      </BarList>
    );
  }

  return (
    <section className="ow-section ow-in" aria-labelledby="ow-where-title">
      <div className="ow-sechead">
        <h2 id="ow-where-title">{t("owner.today.where.title")}</h2>
        {split ? (
          <Segmented<Mode>
            label={t("owner.today.where.segment")}
            value={mode}
            onChange={setChosen}
            options={[
              { value: "channel", label: t("owner.today.where.byChannel") },
              { value: "brand", label: t("owner.today.where.byBrand") },
            ]}
          />
        ) : null}
      </div>
      {body}
    </section>
  );
}
