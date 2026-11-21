/**
 * "Formas de pagamento" do periodo: um grupo por linha (Pix, Credito, ...), do
 * maior valor para o menor, com a participacao e a barra relativa a maior.
 *
 * A rota NAO aceita marca (`GET /reports/payments`, da casa inteira): com uma
 * marca na lente o bloco diz "Toda a casa" no titulo, para ninguem ler o
 * numero como sendo da marca. Valor LIQUIDO de estorno; quando houve estorno,
 * uma linha curta diz quanto ja saiu.
 */
import { useTranslation } from "react-i18next";
import { paymentRows } from "../../../lib/owner-reports-model";
import { pluralSuffix } from "../../../lib/owner-today-model";
import { BarList, BarRow } from "../../ui/BarRow";
import { Empty, ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import type { ReportsData } from "./use-reports-data";

const BLOCK_HEIGHT = "13.5rem";

export function Payments({ payments }: Pick<ReportsData, "payments">) {
  const { t } = useTranslation();
  const { lens, money, count, region } = useOwner();
  const report = payments.data;
  const percent = new Intl.NumberFormat(region.locale, { style: "percent" });

  let body;
  if (payments.isError && !report) {
    body = (
      <div className="ow-card">
        <ErrorRetry
          height={BLOCK_HEIGHT}
          busy={payments.isFetching}
          onRetry={() => void payments.refetch()}
        />
      </div>
    );
  } else if (!report) {
    body = (
      <div className="ow-card ow-bars" data-ow-equal="rp-pay-loading" aria-hidden="true">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="ow-bar-row ow-rp-bar-loading">
            <Skeleton width="6rem" height="0.875rem" />
            <Skeleton width="5.5rem" height="0.875rem" />
            <span className="ow-bar-row__track" />
          </div>
        ))}
      </div>
    );
  } else {
    const rows = paymentRows(report);
    body =
      rows.length === 0 ? (
        <div className="ow-card">
          <Empty icon="cash" height={BLOCK_HEIGHT}>
            {t("owner.reports.pay.empty")}
          </Empty>
        </div>
      ) : (
        <BarList
          equal="rp-pay"
          label={t("owner.reports.pay.aria")}
          className={payments.isPlaceholderData ? "ow-rp-stale" : undefined}
        >
          {rows.map((row, index) => (
            <BarRow
              key={row.key}
              index={index}
              name={t(`owner.reports.pay.method.${row.key}`)}
              value={money(row.cents)}
              share={row.cents > 0 ? percent.format(row.share / 100) : undefined}
              bar={row.bar}
              sub={t(`owner.reports.pay.count${pluralSuffix(row.count)}`, { n: count(row.count) })}
            />
          ))}
        </BarList>
      );
  }

  const reversed = report && report.reversedCents > 0 ? report.reversedCents : 0;

  return (
    <section className="ow-rp-section ow-in" aria-labelledby="ow-rp-pay-title">
      <div className="ow-rp-sechead">
        <h2 id="ow-rp-pay-title">{t("owner.reports.pay.title")}</h2>
        {lens.brandId !== null ? (
          <span className="ow-rp-house" data-ow-house="">
            {t("owner.reports.pay.house")}
          </span>
        ) : null}
      </div>
      {body}
      {reversed > 0 ? (
        <p className="ow-rp-fine" data-ow-message="">
          {t("owner.reports.pay.reversed", { value: money(reversed) })}
        </p>
      ) : null}
    </section>
  );
}
