import { Printer } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  readBillFiscalDocument,
  readNfceDanfe,
  type FiscalDocumentView,
} from "../../../lib/fiscal-api";
import { PrintButton } from "../../documents/PrintButton";
import {
  alreadyPrintedHere,
  autoPrintEnabled,
  forgetWatchedBill,
  readWatchedBills,
  rememberPrinted,
  watchBill,
} from "./nfce-device";
import "./fiscal-bill-strip.css";

type Props = { token: string };

/** Quantas contas o vigia pergunta por vez, e a cada quanto tempo. */
const POLL_MS = 3_000;
const PARALLEL = 4;
const PRINTABLE = new Set(["AUTHORIZED", "CONTINGENCY"]);
const FINAL_WITHOUT_PAPER = new Set([
  "REJECTED",
  "DENIED",
  "CANCELLED",
  "DISCARDED",
]);

type Ready = { billId: string; document: FiscalDocumentView };

/*
 * O VIGIA DA NOTA (nota fiscal F5): fica ligado no painel e, para cada conta
 * FECHADA NESTE APARELHO (`mawall:bill-closed`, que `lib/api.ts` avisa no
 * fechamento da conta, da mesa e no pagamento que quita o balcao), espera a
 * SEFAZ autorizar e abre a impressao do DANFE. Assim o papel sai mesmo quando
 * a tela que fechou ja saiu (o modal da mesa fecha junto com a conta).
 *
 *  - impressao automatica DESLIGADA neste aparelho: so a CONTINGENCIA abre
 *    (o papel e obrigatorio); a autorizada fica para o botao da conta;
 *  - uma vez por nota neste aparelho (a mesma memoria do quadro da conta);
 *  - a conta com a nota desligada, recusada, ou que nao sai em 3 minutos sai
 *    da lista sem barulho (a recusa aparece na conta e em Notas do dia).
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
export function FiscalReceiptWatcher({ token }: Props) {
  const { t } = useTranslation();
  const [watched, setWatched] = useState(readWatchedBills);
  const [ready, setReady] = useState<Ready | null>(null);
  const busy = useRef(false);

  const refresh = useCallback(() => setWatched(readWatchedBills()), []);

  useEffect(() => {
    const onClosed = (event: Event) => {
      const billId = (event as CustomEvent<{ billId?: unknown }>).detail
        ?.billId;
      if (typeof billId === "string" && billId) {
        watchBill(billId);
        refresh();
      }
    };
    window.addEventListener("mawall:bill-closed", onClosed);
    return () => window.removeEventListener("mawall:bill-closed", onClosed);
  }, [refresh]);

  useEffect(() => {
    if (watched.length === 0 || ready) return;
    let stopped = false;
    const tick = async () => {
      if (busy.current || stopped) return;
      busy.current = true;
      try {
        for (const entry of watched.slice(0, PARALLEL)) {
          if (stopped) return;
          let data;
          try {
            data = await readBillFiscalDocument(token, entry.billId);
          } catch {
            continue;
          }
          const current = data.current;
          if (!data.enabled || (current && FINAL_WITHOUT_PAPER.has(current.status))) {
            forgetWatchedBill(entry.billId);
            continue;
          }
          if (!current || !PRINTABLE.has(current.status)) continue;
          forgetWatchedBill(entry.billId);
          const forced = current.status === "CONTINGENCY";
          if ((autoPrintEnabled() || forced) && !alreadyPrintedHere(current.id)) {
            rememberPrinted(current.id);
            if (!stopped) setReady({ billId: entry.billId, document: current });
            return;
          }
        }
      } finally {
        busy.current = false;
        if (!stopped) refresh();
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [watched, ready, token, refresh]);

  if (!ready) return null;
  const { document } = ready;
  return (
    <div className="fbs-watch" role="status">
      <Printer size={16} aria-hidden="true" />
      <span>
        {t(`fiscal.bill.status.${document.status}`, {
          number: document.number ?? "-",
        })}
      </span>
      <PrintButton
        load={(printToken) => readNfceDanfe(printToken, document.id)}
        escposPath={`nfce/${document.id}`}
        reference={{ type: "fiscal-document", id: document.id }}
        permission="document.print_bill"
        autoOpen
        label={t("fiscal.bill.print")}
        className="fbs__btn is-primary"
        onClosed={() => setReady(null)}
      />
      <button
        type="button"
        className="fbs__btn is-quiet"
        onClick={() => setReady(null)}
      >
        {t("fiscal.bill.dismiss")}
      </button>
    </div>
  );
}
