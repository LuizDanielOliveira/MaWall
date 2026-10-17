import { useTranslation } from "react-i18next";
import type { DocumentEnvelope, OrderReceiptDocumentData } from "../../lib/api";
import { TicketDocument } from "./TicketDocument";

/** Manual non-production items follow the same clear provenance layout at the cashier. */
export function OrderReceiptDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<OrderReceiptDocumentData>;
}) {
  const { t } = useTranslation();
  const data = envelope.data;
  return (
    <TicketDocument
      envelope={{
        ...envelope,
        data: {
          ...data,
          ticketCode: data.receiptCode,
          station: t("documents.ticket.cashier"),
          table: data.table ?? t("documents.ticket.noTable"),
          attendant: data.registeredBy,
        },
      }}
    />
  );
}
