import { useTranslation } from "react-i18next";
import type { DocumentEnvelope, TicketDocumentData } from "../../lib/api";
import { formatDateTime } from "./documents.utils";

/** Comanda da cozinha ou do bar — sem preco, foco no preparo. */
export function TicketDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<TicketDocumentData>;
}) {
  const { t } = useTranslation();
  const d = envelope.data;
  const tz = envelope.branch.timezone;

  return (
    <div className="doc-body doc-ticket">
      <dl className="doc-meta">
        <div>
          <dt>{t("documents.ticket.table")}</dt>
          <dd>{d.table}</dd>
        </div>
        <div>
          <dt>{t("documents.ticket.order")}</dt>
          <dd>{d.orderCode}</dd>
        </div>
        <div>
          <dt>{t("documents.ticket.ticket")}</dt>
          <dd>{d.ticketCode}</dd>
        </div>
        <div>
          <dt>{t("documents.ticket.station")}</dt>
          <dd>{d.station}</dd>
        </div>
        <div>
          <dt>{t("documents.ticket.sentAt")}</dt>
          <dd>{formatDateTime(d.sentAt, tz)}</dd>
        </div>
        {d.attendant && (
          <div>
            <dt>{t("documents.ticket.attendant")}</dt>
            <dd>{d.attendant}</dd>
          </div>
        )}
      </dl>

      <hr className="doc-rule" />

      <ul className="doc-ticket-items">
        {d.items.map((item, index) => (
          <li key={index}>
            <p className="doc-ticket-line">
              <span className="doc-qty">{item.quantity}x</span>
              <span className="doc-name">{item.name}</span>
            </p>
            {item.modifiers.length > 0 && (
              <ul className="doc-ticket-mods">
                {item.modifiers.map((modifier, modIndex) => (
                  <li key={modIndex}>
                    {modifier.group}: {modifier.name}
                  </li>
                ))}
              </ul>
            )}
            {item.notes && (
              <p className="doc-ticket-note">
                {t("documents.ticket.notes", { notes: item.notes })}
              </p>
            )}
          </li>
        ))}
      </ul>

      <hr className="doc-rule" />

      <p className="doc-ticket-total">
        {t("documents.ticket.itemCount", { count: d.itemCount })}
      </p>
    </div>
  );
}
