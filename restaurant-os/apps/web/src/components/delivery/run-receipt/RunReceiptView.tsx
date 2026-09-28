import { useContext, useEffect, useId, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Receipt } from "lucide-react";
import { AuthContext } from "../../../auth/use-auth";
import { RealtimeContext } from "../../../realtime/use-realtime";
import type { RealtimeEvent } from "../../../realtime/RealtimeProvider";
import { formatDateTime } from "../../../ui/formatters";
import {
  fetchRunReceipt,
  RUN_RECEIPT_STALE_MS,
  runReceiptQueryKey,
  type RunReceiptSource,
} from "./run-receipt-api";
import { buildRunReceiptModel, type ReceiptRow } from "./run-receipt-model";
import { canCorrectCount } from "./run-receipt-correction";
import { receiptText, receiptValueText } from "./run-receipt-text";
import { RunCountCorrection } from "./RunCountCorrection";
import "./run-receipt.css";

/**
 * O RECIBO DA CORRIDA (Entregas V3 6.3/6.4) — UM componente para a doca e
 * para o caixa.
 *
 * Le a projecao canonica do servidor pela rota da tela (`source`) e desenha,
 * nesta ordem: cabecalho (corrida, recibo, estado, revisao, entregador,
 * operador pelo NOME), os quatro horarios, a especie, eletronicos,
 * pre-pagos, pendencias, paradas, lancamentos, a linha do tempo das revisoes
 * (da mais antiga para a mais nova: o R1 aparece como foi gravado) e, num
 * bloco separado, a remuneracao do entregador. Nada aqui calcula dinheiro
 * (`run-receipt-model.ts`).
 *
 * FRESCOR FINITO E TEMPO REAL. O recibo ganha revisao (acerto do pendente,
 * fechamento pela parada, correcao): a leitura envelhece em 30 s e, quando o
 * servidor avisa `delivery.run.updated` ou `cash_register.delivery_run.updated`
 * desta corrida, e refeita na hora. O contexto do tempo real e opcional — sem
 * provedor (testes, telas sem socket) o recibo so envelhece.
 */
const RECEIPT_EVENTS = new Set([
  "delivery.run.updated",
  "cash_register.delivery_run.updated",
]);

function eventRunId(event: RealtimeEvent): string | null {
  const data = event.data;
  if (data === null || typeof data !== "object") return null;
  const runId = (data as { runId?: unknown }).runId;
  return typeof runId === "string" ? runId : null;
}

export function RunReceiptView({
  token,
  source,
  runId,
}: {
  token: string;
  source: RunReceiptSource;
  runId: string;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => runReceiptQueryKey(source, runId),
    [runId, source],
  );
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchRunReceipt(token, source, runId, signal),
    staleTime: RUN_RECEIPT_STALE_MS,
  });

  // O aviso da PROPRIA corrida refaz a leitura; os outros passam reto. A
  // lista de eventos vem da mais nova para a mais velha: le-se ate a ultima
  // ja vista.
  const events = useContext(RealtimeContext)?.events;
  const seen = useRef<RealtimeEvent | null | undefined>(undefined);
  useEffect(() => {
    if (!events) return;
    const last = seen.current;
    seen.current = events[0] ?? null;
    if (last === undefined) return;
    for (const event of events) {
      if (event === last) break;
      if (RECEIPT_EVENTS.has(event.event) && eventRunId(event) === runId) {
        void queryClient.invalidateQueries({ queryKey });
        return;
      }
    }
  }, [events, queryClient, queryKey, runId]);

  const model = useMemo(
    () => (query.data ? buildRunReceiptModel(query.data) : null),
    [query.data],
  );
  /*
   * QUEM PODE CORRIGIR A CONTAGEM (6.5): as permissoes da sessao, lidas do
   * contexto de autenticacao que o painel ja monta. Opcional como o do tempo
   * real: sem provedor (testes, superficies sem sessao) o formulario nao nasce,
   * e o servidor continua sendo quem decide (403).
   */
  const permissions = useContext(AuthContext)?.user?.permissions ?? null;

  if (!model) {
    return (
      <section className="rr-receipt" aria-live="polite">
        {query.isError ? (
          <div className="rr-status" role="alert">
            <p>{t("runReceipt.error")}</p>
            <button
              type="button"
              className="rr-btn"
              onClick={() => void query.refetch()}
            >
              {t("runReceipt.retry")}
            </button>
          </div>
        ) : (
          <p className="rr-status" role="status">
            {t("runReceipt.loading")}
          </p>
        )}
      </section>
    );
  }

  const { header } = model;
  return (
    <article
      className="rr-receipt"
      aria-labelledby={headingId}
      data-receipt-run={runId}
      data-state={header.state}
    >
      <header className="rr-head">
        <h3 id={headingId}>
          <Receipt size={15} aria-hidden="true" />
          <span>
            {header.receiptCode
              ? receiptText(t, header.receiptCode)
              : t("runReceipt.title")}
          </span>
        </h3>
        <p className="rr-run">
          <span>{receiptText(t, header.runCode)}</span>
          <span>{header.courierName}</span>
        </p>
        <p className="rr-state" data-tone={header.tone}>
          {receiptText(t, header.stateText)}
        </p>
        <p className="rr-meta">
          {header.revision && <span>{receiptText(t, header.revision)}</span>}
          {header.operator && (
            <span data-operator="">{receiptText(t, header.operator)}</span>
          )}
          {header.legacy && <span>{receiptText(t, header.legacy)}</span>}
        </p>
      </header>

      {model.sections.map((section) => (
        <section
          key={section.id}
          className="rr-section"
          data-section={section.id}
        >
          <h4>{receiptText(t, section.title)}</h4>
          <ReceiptRows rows={section.rows} />
        </section>
      ))}

      <section className="rr-section" data-section="revisions">
        <h4>{t("runReceipt.revisions.title")}</h4>
        <ol className="rr-timeline">
          {model.revisions.map((entry) => (
            <li
              key={entry.id}
              data-revision={entry.id}
              data-current={entry.current ? "" : undefined}
              data-pending={entry.pending ? "" : undefined}
            >
              <p className="rr-timeline-head">
                <b>{receiptText(t, entry.badge)}</b>
                <span>{receiptText(t, entry.kind)}</span>
                {entry.at && <time dateTime={entry.at}>{formatDateTime(entry.at)}</time>}
                {entry.actor && <span>{receiptText(t, entry.actor)}</span>}
                {entry.current && (
                  <em>{t("runReceipt.revisions.current")}</em>
                )}
              </p>
              <p className="rr-timeline-state">
                {receiptText(t, entry.settlement)}
              </p>
              <ReceiptRows rows={entry.facts} />
            </li>
          ))}
        </ol>
      </section>

      {/* A REMUNERACAO: bloco IRMAO da especie, nunca somado a ela. */}
      <section className="rr-section rr-earnings" data-section="remuneration">
        <h4>{receiptText(t, model.remuneration.title)}</h4>
        <p className="rr-tag">{receiptText(t, model.remuneration.tag)}</p>
        <ReceiptRows rows={model.remuneration.rows} />
      </section>

      {/* CORRIGIR CONTAGEM (6.5): so com as duas permissoes e uma contagem. */}
      {query.data && canCorrectCount(permissions, query.data) && (
        <RunCountCorrection
          token={token}
          projection={query.data}
          onChanged={() => void queryClient.invalidateQueries({ queryKey })}
        />
      )}
    </article>
  );
}

function ReceiptRows({ rows }: { rows: ReceiptRow[] }) {
  const { t } = useTranslation();
  return (
    <dl className="rr-rows">
      {rows.map((row) => (
        <div key={row.id} data-row={row.id} data-tone={row.tone ?? undefined}>
          <dt>{receiptText(t, row.label)}</dt>
          <dd>
            {row.value.kind === "text" ? (
              <span>{receiptValueText(t, row.value)}</span>
            ) : row.value.kind === "time" ? (
              <time dateTime={row.value.at}>
                {receiptValueText(t, row.value)}
              </time>
            ) : (
              <b>{receiptValueText(t, row.value)}</b>
            )}
            {row.note && <small>{receiptText(t, row.note)}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
