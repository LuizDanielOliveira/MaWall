import { useTranslation } from "react-i18next";
import type { DocumentEnvelope } from "../../../lib/api";
import type { NfceDanfeData } from "../../../lib/fiscal-api";
import { formatDateTime, formatMoney } from "../../documents/documents.utils";
import { useStoreQr } from "../storefront/store-qr";

/*
 * A PREVIA DO DANFE NFC-e (nota fiscal F5), na mesma ordem do papel da termica
 * (`renderNfceDanfe` no servidor): emitente, itens, totais, pagamentos,
 * tributos aproximados, consulta pela chave, consumidor, numero e protocolo,
 * e o QR. O conteudo e o que foi para a SEFAZ; a tela so desenha.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
export function NfceDanfeDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<NfceDanfeData>;
}) {
  const { t } = useTranslation();
  const d = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;
  const qr = useStoreQr(d.qrCodeUrl);
  const money = (cents: number) => formatMoney(cents, currency);

  return (
    <div className="doc-body doc-danfe">
      <header className="doc-danfe__emitter">
        <strong>{d.emitter.legalName}</strong>
        <span>
          {t("fiscal.danfe.cnpj", { cnpj: d.emitter.cnpj })}
          {d.emitter.stateRegistration
            ? ` · ${t("fiscal.danfe.ie", { ie: d.emitter.stateRegistration })}`
            : ""}
        </span>
        {d.emitter.address ? <span>{d.emitter.address}</span> : null}
        {d.emitter.city ? <span>{d.emitter.city}</span> : null}
      </header>
      <hr className="doc-rule" />
      <p className="doc-danfe__title">{t("fiscal.danfe.title")}</p>
      {d.environment === "HOMOLOGACAO" ? (
        <p className="doc-danfe__warning">{t("fiscal.danfe.homologation")}</p>
      ) : null}
      {d.contingency ? (
        <p className="doc-danfe__warning">{t("fiscal.danfe.contingency")}</p>
      ) : null}
      <hr className="doc-rule" />

      <table className="doc-items">
        <tbody>
          {d.items.map((item, index) => (
            <tr key={index}>
              <td className="doc-items-name">
                {item.code} {item.description}
                <small>
                  {" "}
                  {item.quantity} {item.unit} × {money(item.unitPriceCents)}
                </small>
              </td>
              <td className="doc-items-value">{money(item.totalCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <hr className="doc-rule" />

      <dl className="doc-totals">
        <div>
          <dt>{t("fiscal.danfe.itemCount")}</dt>
          <dd>{d.itemCount}</dd>
        </div>
        <div>
          <dt>{t("fiscal.danfe.gross")}</dt>
          <dd>{money(d.grossCents)}</dd>
        </div>
        {d.discountCents > 0 ? (
          <div>
            <dt>{t("fiscal.danfe.discount")}</dt>
            <dd>-{money(d.discountCents)}</dd>
          </div>
        ) : null}
        {d.otherCents > 0 ? (
          <div>
            <dt>{t("fiscal.danfe.other")}</dt>
            <dd>{money(d.otherCents)}</dd>
          </div>
        ) : null}
        <div className="doc-total">
          <dt>{t("fiscal.danfe.total")}</dt>
          <dd>{money(d.totalCents)}</dd>
        </div>
        {d.payments.map((payment, index) => (
          <div key={index}>
            <dt>{payment.label}</dt>
            <dd>{money(payment.amountCents)}</dd>
          </div>
        ))}
        {d.changeCents > 0 ? (
          <div>
            <dt>{t("fiscal.danfe.change")}</dt>
            <dd>{money(d.changeCents)}</dd>
          </div>
        ) : null}
      </dl>

      {d.approximateTaxesCents !== null ? (
        <p className="doc-danfe__center">
          {t("fiscal.danfe.taxes", { value: money(d.approximateTaxesCents) })}
        </p>
      ) : null}
      <hr className="doc-rule" />

      <p className="doc-danfe__center">
        <strong>{t("fiscal.danfe.consult")}</strong>
        {d.consultUrl ? <span>{d.consultUrl}</span> : null}
        <span className="doc-danfe__key">{d.accessKeyGroups}</span>
      </p>
      <hr className="doc-rule" />
      <p className="doc-danfe__center">
        <strong>
          {d.consumer
            ? t("fiscal.danfe.consumer", {
                kind: d.consumer.kind,
                value: d.consumer.value,
              })
            : t("fiscal.danfe.noConsumer")}
        </strong>
      </p>
      <hr className="doc-rule" />
      <p className="doc-danfe__center">
        <strong>
          {t("fiscal.danfe.number", {
            number: d.number ?? "-",
            series: d.series ?? "-",
            date: formatDateTime(d.issuedAt, tz),
          })}
        </strong>
        {d.protocol ? (
          <span>{t("fiscal.danfe.protocol", { protocol: d.protocol })}</span>
        ) : null}
        {d.authorizedAt ? (
          <span>
            {t("fiscal.danfe.authorizedAt", {
              date: formatDateTime(d.authorizedAt, tz),
            })}
          </span>
        ) : null}
      </p>
      {qr ? (
        <img
          className="doc-danfe__qr"
          src={qr}
          alt={t("fiscal.danfe.qrAlt")}
          width={160}
          height={160}
        />
      ) : null}
    </div>
  );
}
