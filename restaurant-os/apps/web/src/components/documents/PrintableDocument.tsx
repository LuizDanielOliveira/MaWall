import { Suspense } from "react";
import { useTranslation } from "react-i18next";
import type {
  CashSummaryDocumentData,
  DailyReportDocumentData,
  DocumentEnvelope,
  FinalBillDocumentData,
  PaymentReceiptDocumentData,
  PreBillDocumentData,
  PurchaseOrderDocumentData,
  TicketDocumentData,
  OrderReceiptDocumentData,
} from "../../lib/api";
import { CashSummaryDocument } from "./CashSummaryDocument";
import { DailyReportDocument } from "./DailyReportDocument";
import { FinalBillDocument } from "./FinalBillDocument";
import { PaymentReceiptDocument } from "./PaymentReceiptDocument";
import { PreBillDocument } from "./PreBillDocument";
import { PurchaseOrderDocument } from "./PurchaseOrderDocument";
import { TicketDocument } from "./TicketDocument";
import { OrderReceiptDocument } from "./OrderReceiptDocument";
import type { NfceDanfeData } from "../../lib/fiscal-api";
import { formatDateTime } from "./documents.utils";
import { retryableLazyComponent } from "../../lib/retryable-lazy";

// A previa do DANFE so carrega quando uma nota abre: todo botao de imprimir
// (entregas, caixa, mesa) traz este arquivo, e a nota e uma parte pequena.
const NfceDanfeDocument = retryableLazyComponent(() =>
  import("../settings/fiscal/NfceDanfeDocument").then((module) => ({
    default: module.NfceDanfeDocument,
  })),
);

function DocumentBody({ envelope }: { envelope: DocumentEnvelope }) {
  switch (envelope.type) {
    case "ORDER_RECEIPT":
      return (
        <OrderReceiptDocument
          envelope={envelope as DocumentEnvelope<OrderReceiptDocumentData>}
        />
      );
    case "KITCHEN_TICKET":
    case "BAR_TICKET":
      return (
        <TicketDocument
          envelope={envelope as DocumentEnvelope<TicketDocumentData>}
        />
      );
    case "CUSTOMER_PRE_BILL":
      return (
        <PreBillDocument
          envelope={envelope as DocumentEnvelope<PreBillDocumentData>}
        />
      );
    case "CUSTOMER_FINAL_BILL":
      return (
        <FinalBillDocument
          envelope={envelope as DocumentEnvelope<FinalBillDocumentData>}
        />
      );
    case "PAYMENT_RECEIPT":
      return (
        <PaymentReceiptDocument
          envelope={envelope as DocumentEnvelope<PaymentReceiptDocumentData>}
        />
      );
    case "CASH_REGISTER_SUMMARY":
      return (
        <CashSummaryDocument
          envelope={envelope as DocumentEnvelope<CashSummaryDocumentData>}
        />
      );
    case "DAILY_REPORT":
      return (
        <DailyReportDocument
          envelope={envelope as DocumentEnvelope<DailyReportDocumentData>}
        />
      );
    case "PURCHASE_ORDER":
      return (
        <PurchaseOrderDocument
          envelope={envelope as DocumentEnvelope<PurchaseOrderDocumentData>}
        />
      );
    case "NFCE_DANFE":
      return (
        <Suspense fallback={null}>
          <NfceDanfeDocument
            envelope={envelope as DocumentEnvelope<NfceDanfeData>}
          />
        </Suspense>
      );
    default:
      return null;
  }
}

/** Wrapper de impressao: aplica layout (termico/A4), cabecalho e rodape. */
export function PrintableDocument({
  envelope,
  reprint = false,
}: {
  envelope: DocumentEnvelope;
  reprint?: boolean;
}) {
  const { t } = useTranslation();
  const layoutClass = envelope.layout === "a4" ? "print-a4" : "print-thermal";

  return (
    <div className={`print-area doc ${layoutClass}`}>
      <header className="doc-head">
        <p className="doc-branch">{envelope.branch.name.toUpperCase()}</p>
        <h1 className="doc-title">{envelope.title.toUpperCase()}</h1>
        {reprint && (
          <p className="doc-reprint">
            {t("documents.printable.reprint")} ·{" "}
            {formatDateTime(envelope.issuedAt, envelope.branch.timezone)}
          </p>
        )}
      </header>

      <DocumentBody envelope={envelope} />

      {envelope.footer.length > 0 && (
        <footer className="doc-foot">
          {envelope.footer.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </footer>
      )}
    </div>
  );
}
