import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { CourierSlip } from "../../lib/api";
import { RestaurantOsMark } from "../../design-system/v2/BrandMark";
import { formatMoney } from "./documents.utils";

/**
 * VIA DO ENTREGADOR no papel do navegador: o mesmo roteiro do ESC/POS
 * (`escpos-courier-slip.ts`) — para onde ir, o que fazer na porta, o recado e
 * o checklist —, numa folha propria (quebra de pagina antes).
 */
export function CourierSlipBlock({ slip }: { slip: CourierSlip }) {
  const { t } = useTranslation();
  const { payment, address } = slip;
  const count = slip.itemCount;
  const place = [address.district, address.city].filter(Boolean).join(" - ");
  const checks = [
    t("documents.courier.check.items", { count }),
    ...(payment.kind === "CASH" && payment.cashChangeCents
      ? [
          t("documents.courier.check.change", {
            value: formatMoney(payment.cashChangeCents),
          }),
        ]
      : []),
    ...(payment.kind === "CARD" || payment.kind === "VOUCHER"
      ? [t("documents.courier.check.machine")]
      : []),
    t("documents.courier.check.left"),
    t("documents.courier.check.delivered"),
    ...(payment.kind === "PREPAID"
      ? []
      : [t("documents.courier.check.received")]),
  ];

  return (
    <section className="doc-courier" aria-label={t("documents.courier.title")}>
      <p className="doc-courier-cut" aria-hidden="true">
        {t("documents.courier.cut")}
      </p>
      <p className="doc-courier-bar">{t("documents.courier.title")}</p>
      <p className="doc-courier-code">
        {t("documents.courier.code", { code: slip.orderCode })}
      </p>
      <p className="doc-courier-sub">
        {t("documents.courier.items", { count })}
      </p>

      <CourierStep n="1" title={t("documents.courier.step1")}>
        {slip.customerName && (
          <p className="doc-courier-name">{slip.customerName}</p>
        )}
        {slip.customerPhone && (
          <p className="doc-courier-line">
            {t("documents.courier.phone", { phone: slip.customerPhone })}
          </p>
        )}
        {address.line && <p className="doc-courier-street">{address.line}</p>}
        {address.complement && (
          <p className="doc-courier-line doc-strong">
            {t("documents.courier.complement", { value: address.complement })}
          </p>
        )}
        {place && <p className="doc-courier-line">{place}</p>}
        {address.reference && (
          <div className="doc-courier-ref">
            <span>{t("documents.courier.reference")}</span>
            <p>{address.reference}</p>
          </div>
        )}
        {slip.distanceMeters !== null && (
          <p className="doc-courier-line">
            {t("documents.courier.distance", {
              km: (slip.distanceMeters / 1000).toFixed(1).replace(".", ","),
            })}
          </p>
        )}
      </CourierStep>

      <CourierStep n="2" title={t("documents.courier.step2")}>
        {payment.kind === "PREPAID" ? (
          <>
            <p className="doc-courier-pay is-paid">
              {t("documents.courier.paid")}
            </p>
            <p className="doc-courier-center doc-strong">
              {t("documents.courier.dontCharge")}
            </p>
          </>
        ) : (
          <>
            <p className="doc-courier-center doc-strong">
              {t("documents.courier.charge")}
            </p>
            <p className="doc-courier-pay">{formatMoney(payment.totalCents)}</p>
            <p className="doc-courier-line">
              {t("documents.courier.how", {
                method: t(`documents.courier.method.${payment.kind}`),
              })}
            </p>
            {payment.kind === "CASH" &&
              (payment.cashTenderedCents && payment.cashChangeCents ? (
                <div className="doc-courier-change">
                  <span>
                    {t("documents.courier.paysWith", {
                      value: formatMoney(payment.cashTenderedCents),
                    })}
                  </span>
                  <strong>
                    {t("documents.courier.bringChange", {
                      value: formatMoney(payment.cashChangeCents),
                    })}
                  </strong>
                </div>
              ) : (
                <p className="doc-courier-line doc-strong">
                  {t("documents.courier.exact")}
                </p>
              ))}
          </>
        )}
      </CourierStep>

      {slip.customerNote && (
        <CourierStep n="3" title={t("documents.courier.step3")}>
          <p className="doc-courier-note">{slip.customerNote}</p>
        </CourierStep>
      )}

      <p className="doc-courier-bar doc-courier-bar--thin">
        {t("documents.courier.checksTitle")}
      </p>
      <ul className="doc-courier-checks">
        {checks.map((check) => (
          <li key={check}>{check}</li>
        ))}
      </ul>

      <footer className="doc-courier-sign">
        <RestaurantOsMark className="doc-mark" />
        <strong>{t("documents.printable.brand")}</strong>
        <span>{t("documents.courier.sign")}</span>
      </footer>
    </section>
  );
}

function CourierStep({
  n,
  title,
  children,
}: {
  n: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="doc-courier-step">
      <p className="doc-courier-step-head">
        <span className="doc-courier-step-n">{n}</span>
        {title}
      </p>
      {children}
    </div>
  );
}
