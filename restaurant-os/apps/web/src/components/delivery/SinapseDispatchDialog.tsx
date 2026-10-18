import "./substrate.css";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bike } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch, newIdempotencyKey } from "../../lib/api";
import { serverErrorCode } from "../../lib/operator-error";
import { emberPointerDown } from "../../ui/press-ember";
import {
  dispatchRefusal,
  legSourceKey,
  parseChangeFund,
  planDispatchBody,
  type ApprovedDispatch,
  type PlanDispatchBody,
  type PlanDispatchResult,
} from "./sinapse-dispatch";
import "./sinapse-dispatch.css";

/**
 * "DESPACHAR ESTA CORRIDA" — A CONFIRMACAO NO MOMENTO DO CLIQUE (Entregas V3
 * 8.7, PD1).
 *
 * O cartao da Sinapse so oferece o botao quando o servidor disse que a
 * sugestao e aplicavel (prontidao observada, entregador presente, plano na
 * validade). O toque abre ESTE painel — buscado por `import()` so agora, com
 * a parte `sinapseDispatch` do catalogo — dentro do proprio cartao, sem
 * cobrir o mapa: o entregador, as paradas na ORDEM aprovada, a carga contra o
 * limite com a unidade, e o fundo de troco opcional.
 *
 * CONFIRMAR e UM pedido (`POST /delivery/sinapse/decisions/:id/dispatch`) com
 * uma chave de idempotencia do gesto: o servidor aplica a corrida INTEIRA pelo
 * mesmo comando do despacho, ou nada. Uma trava por gesto faz o duplo clique
 * mandar um envio so.
 *
 * DEPOIS DA RESPOSTA: a fonte de cada perna medida (rua ou linha reta) — o
 * que foi aprovado e a composicao; a geometria e medida na hora, e a tela diz
 * de onde ela veio. NA RECUSA: cada conflito nomeado por parada, "nada foi
 * despachado", e a sugestao e relida. NUNCA ha queda para atribuir parada a
 * parada: meia corrida nao existe nem no navegador.
 */

export type SinapseDispatchDialogProps = {
  token: string;
  approved: ApprovedDispatch;
  courierName: string;
  /** As paradas na ordem aprovada, com o codigo do instantaneo. */
  stops: ReadonlyArray<{ id: string; code: string; customer: string }>;
  /** A carga contra o limite do entregador; `null` sem o dado. */
  capacity: {
    load: number;
    limit: number;
    stops: number;
    maxStops: number;
  } | null;
  stopCode: (id: string) => string;
  /**
   * `dispatched`: a corrida saiu (o cartao some). `refresh`: a sugestao
   * mudou e precisa ser relida. `cancelled`: o operador desistiu; o foco
   * volta ao botao de onde o painel saiu.
   */
  onClose: (outcome: "dispatched" | "cancelled" | "refresh") => void;
};

export function SinapseDispatchDialog({
  token,
  approved,
  courierName,
  stops,
  capacity,
  stopCode,
  onClose,
}: SinapseDispatchDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const rootRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const noteId = useId();
  const fundId = useId();
  const [fund, setFund] = useState("");
  const [fundInvalid, setFundInvalid] = useState(false);
  /*
   * UM ENVIO POR GESTO. `disabled` so vale depois do render; dois toques no
   * mesmo quadro chegariam antes dele. A trava abre de novo quando o envio
   * termina sem sucesso (rede caiu): tentar de novo e outro gesto.
   */
  const sentRef = useRef(false);

  const mutation = useMutation({
    mutationFn: (value: { body: PlanDispatchBody; key: string }) =>
      apiFetch<PlanDispatchResult>(
        `/delivery/sinapse/decisions/${encodeURIComponent(
          approved.decisionId ?? "",
        )}/dispatch`,
        {
          token,
          method: "POST",
          body: value.body,
          idempotencyKey: value.key,
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["delivery", "map-snapshot"],
      });
      void queryClient.invalidateQueries({ queryKey: ["delivery", "sinapse"] });
    },
    onError: (error) => {
      // Recusa com nome: a sugestao de agora e outra, e so o servidor sabe
      // qual. Erro sem nome (rede) nao rele: o operador tenta de novo.
      if (serverErrorCode(error)) {
        void queryClient.invalidateQueries({
          queryKey: ["delivery", "sinapse"],
        });
      }
    },
    onSettled: () => {
      sentRef.current = false;
    },
  });

  // O foco vem para o painel ao abrir e de novo quando o desfecho muda (o
  // botao que tinha o foco sai da tela).
  const phase = mutation.isSuccess
    ? "done"
    : mutation.isError
      ? "refused"
      : "confirm";
  useLayoutEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, [phase]);

  const refusal = mutation.isError
    ? dispatchRefusal(mutation.error, stopCode)
    : null;
  const busy = mutation.isPending;
  const result = mutation.data ?? null;
  const legByStop = new Map(
    (result?.stops ?? []).map((stop) => [stop.id, stop.legSource] as const),
  );

  const close = (outcome: "dispatched" | "cancelled" | "refresh") => {
    if (busy) return;
    onClose(outcome);
  };
  const confirm = () => {
    if (sentRef.current || busy) return;
    const parsed = parseChangeFund(fund);
    if (!parsed.ok) {
      setFundInvalid(true);
      return;
    }
    setFundInvalid(false);
    const body = planDispatchBody(approved, parsed.cents);
    if (!body) return;
    sentRef.current = true;
    mutation.mutate({ body, key: newIdempotencyKey() });
  };

  return (
    <section
      ref={rootRef}
      className="rd-sinapse-dispatch"
      data-phase={phase}
      role="group"
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-describedby={noteId}
      aria-busy={busy || undefined}
      onKeyDown={(event) => {
        // Escape desiste da CONFIRMACAO, nao do cartao.
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        close(
          phase === "done"
            ? "dispatched"
            : refusal && refusal.kind !== "generic"
              ? "refresh"
              : "cancelled",
        );
      }}
    >
      <h4 id={titleId} className="rd-sinapse-dispatch-title">
        <Bike size={15} aria-hidden="true" />
        <span>
          {phase === "done"
            ? t("delivery.sinapseDispatch.doneTitle", { courier: courierName })
            : t("delivery.sinapseDispatch.title", { courier: courierName })}
        </span>
      </h4>

      <ol className="rd-sinapse-dispatch-stops">
        {stops.map((stop, index) => {
          const leg = legByStop.get(stop.id);
          return (
            <li key={stop.id}>
              <span>
                {t("delivery.sinapseDispatch.stop", {
                  index: index + 1,
                  code: stop.code,
                  customer: stop.customer,
                })}
              </span>
              {leg && (
                <em data-leg={leg === "straight" ? "straight" : "street"}>
                  {t(legSourceKey(leg))}
                </em>
              )}
            </li>
          );
        })}
      </ol>

      {capacity && (
        <p className="rd-sinapse-dispatch-load">
          {t("delivery.sinapseDispatch.load", capacity)}
        </p>
      )}

      {phase === "confirm" && (
        <>
          <p id={noteId} className="rd-sinapse-dispatch-note">
            {t("delivery.sinapseDispatch.note")}
          </p>
          <label className="rd-sinapse-dispatch-fund" htmlFor={fundId}>
            <span>{t("delivery.sinapseDispatch.fund")}</span>
            <input
              id={fundId}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={fund}
              disabled={busy}
              aria-invalid={fundInvalid || undefined}
              placeholder={t("delivery.sinapseDispatch.fundPlaceholder")}
              onChange={(event) => setFund(event.target.value)}
            />
          </label>
          {fundInvalid && (
            <p className="rd-sinapse-dispatch-error" role="alert">
              {t("delivery.sinapseDispatch.fundInvalid")}
            </p>
          )}
          <div className="rd-sinapse-actions">
            <button
              type="button"
              className="rd-btn"
              disabled={busy}
              onPointerDown={emberPointerDown}
              onClick={() => close("cancelled")}
            >
              {t("delivery.sinapseDispatch.cancel")}
            </button>
            <button
              type="button"
              className="rd-btn rd-btn-primary"
              disabled={busy}
              onPointerDown={emberPointerDown}
              onClick={confirm}
            >
              {busy
                ? t("delivery.sinapseDispatch.sending")
                : t("delivery.sinapseDispatch.confirm")}
            </button>
          </div>
        </>
      )}

      {phase === "done" && (
        <>
          <p id={noteId} className="rd-sinapse-dispatch-note" role="status">
            {t("delivery.sinapseDispatch.done")}
          </p>
          <div className="rd-sinapse-actions">
            <button
              type="button"
              className="rd-btn rd-btn-primary"
              onPointerDown={emberPointerDown}
              onClick={() => close("dispatched")}
            >
              {t("delivery.sinapseDispatch.close")}
            </button>
          </div>
        </>
      )}

      {phase === "refused" && refusal && (
        <>
          {refusal.kind === "generic" ? (
            <p id={noteId} className="rd-sinapse-dispatch-error" role="alert">
              {t("delivery.sinapseDispatch.error")}
            </p>
          ) : (
            <div
              id={noteId}
              className="rd-sinapse-dispatch-refusal"
              role="status"
              data-conflict=""
            >
              <strong>{t("delivery.sinapseDispatch.refusedTitle")}</strong>
              {refusal.kind === "named" ? (
                <p>{t(refusal.key)}</p>
              ) : (
                <ul>
                  {refusal.lines.map((line, index) => (
                    <li key={`${index}:${line.key}`}>
                      {t(line.key, {
                        ...line.params,
                        code:
                          line.params.code ??
                          t("delivery.sinapseDispatch.stopFallback"),
                      })}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="rd-sinapse-actions">
            {refusal.kind === "generic" ? (
              <>
                <button
                  type="button"
                  className="rd-btn"
                  onPointerDown={emberPointerDown}
                  onClick={() => close("cancelled")}
                >
                  {t("delivery.sinapseDispatch.cancel")}
                </button>
                <button
                  type="button"
                  className="rd-btn rd-btn-primary"
                  onPointerDown={emberPointerDown}
                  onClick={confirm}
                >
                  {t("delivery.sinapseDispatch.retry")}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="rd-btn rd-btn-primary"
                onPointerDown={emberPointerDown}
                onClick={() => close("refresh")}
              >
                {t("delivery.sinapseDispatch.refresh")}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
