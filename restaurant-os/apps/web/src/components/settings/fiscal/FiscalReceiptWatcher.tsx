import { Printer } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  readBillFiscalDocument,
  readNfceDanfe,
  type FiscalDocumentView,
} from "../../../lib/fiscal-api";
import { PrintButton } from "../../documents/PrintButton";
import { FiscalProviderDanfe } from "./FiscalProviderDanfe";
import {
  alreadyPrintedHere,
  autoPrintEnabled,
  forgetWatchedBill,
  readWatchedBills,
  rememberPrinted,
  originalDanfeUrl,
  watchBill,
} from "./nfce-device";
import "./fiscal-bill-strip.css";

type Props = { token: string };

/** Quantas contas o vigia pergunta por rodada, e a cada quanto tempo. */
const POLL_MS = 3_000;
const BATCH_SIZE = 4;
const PRINTABLE = new Set(["AUTHORIZED", "CONTINGENCY"]);
const FINAL_WITHOUT_PAPER = new Set([
  "REJECTED",
  "DENIED",
  "CANCELLED",
  "DISCARDED",
]);

type Ready = { billId: string; document: FiscalDocumentView; token: string };

/*
 * O VIGIA DA NOTA (nota fiscal F5): fica ligado no painel e, para cada conta
 * FECHADA NESTE APARELHO (`mawall:bill-closed`, que `lib/api.ts` avisa no
 * fechamento da conta, da mesa e na finalizacao da venda no balcao), espera a
 * SEFAZ autorizar e abre a previa do DANFE. O operador confirma a impressao,
 * mesmo depois que a tela que fechou a conta saiu.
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
  const cursor = useRef(0);

  const refresh = useCallback(() => {
    const next = readWatchedBills();
    setWatched((previous) =>
      previous.length === next.length &&
      previous.every(
        (entry, index) =>
          entry.billId === next[index].billId && entry.at === next[index].at,
      )
        ? previous
        : next,
    );
  }, []);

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
    if (
      watched.length === 0 ||
      (ready &&
        ready.token === token &&
        (ready.document.xmlStored || originalDanfeUrl(ready.document.danfeUrl)))
    )
      return;
    let stopped = false;
    const controller = new AbortController();
    const tick = async () => {
      if (busy.current || stopped) return;
      busy.current = true;
      try {
        const entries = readWatchedBills();
        const start = cursor.current % (entries.length || 1);
        const batch = [
          ...entries.slice(start),
          ...entries.slice(0, start),
        ].slice(0, BATCH_SIZE);
        cursor.current = start + batch.length;
        for (const entry of batch) {
          if (stopped) return;
          let data;
          try {
            data = await readBillFiscalDocument(
              token,
              entry.billId,
              controller.signal,
            );
          } catch {
            continue;
          }
          // Uma troca de sessao ou uma conta nova cancela esta rodada. A
          // resposta antiga nao pode consumir a fila nem marcar impressao.
          if (stopped) return;
          const current = data.current;
          if (
            !data.enabled ||
            (current && FINAL_WITHOUT_PAPER.has(current.status))
          ) {
            forgetWatchedBill(entry.billId);
            continue;
          }
          if (!current || !PRINTABLE.has(current.status)) continue;
          if (current.status === "AUTHORIZED" && !current.xmlStored) continue;
          const forced = current.status === "CONTINGENCY";
          if (
            (autoPrintEnabled() || forced) &&
            !alreadyPrintedHere(current.id)
          ) {
            if (!stopped)
              setReady((previous) =>
                previous?.token === token &&
                previous?.document.id === current.id &&
                previous.document.danfeUrl === current.danfeUrl &&
                previous.document.status === current.status &&
                previous.document.xmlStored === current.xmlStored
                  ? previous
                  : { billId: entry.billId, document: current, token },
              );
            return;
          }
          forgetWatchedBill(entry.billId);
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
      controller.abort();
      window.clearInterval(timer);
    };
  }, [watched, ready, token, refresh]);

  if (!ready || ready.token !== token) return null;
  const { document } = ready;
  const dismiss = () => {
    forgetWatchedBill(ready.billId);
    setReady(null);
    refresh();
  };
  return (
    <div className="fbs-watch" role="status">
      <Printer size={16} aria-hidden="true" />
      <span>
        {t(`fiscal.bill.status.${document.status}`, {
          number: document.number ?? "-",
        })}
      </span>
      {document.status === "AUTHORIZED" ? (
        <PrintButton
          load={(printToken) => readNfceDanfe(printToken, document.id)}
          escposPath={`nfce/${document.id}`}
          reference={{ type: "fiscal-document", id: document.id }}
          permission="document.print_bill"
          autoOpen
          label={t("fiscal.bill.print")}
          className="fbs__btn is-primary"
          onClosed={({ impresso }) => {
            if (impresso) rememberPrinted(document.id);
            dismiss();
          }}
        />
      ) : (
        <FiscalProviderDanfe
          key={document.id}
          documentId={document.id}
          url={document.danfeUrl}
          onConfirmed={dismiss}
        />
      )}
      <button type="button" className="fbs__btn is-quiet" onClick={dismiss}>
        {t("fiscal.bill.dismiss")}
      </button>
    </div>
  );
}
