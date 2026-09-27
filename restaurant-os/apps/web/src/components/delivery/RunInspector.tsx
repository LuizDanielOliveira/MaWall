import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { KeyRound, LockKeyhole, Receipt, X } from "lucide-react";
import { api, type DeliveryCourier, type DeliveryDto } from "../../lib/api";
import { emberPointerDown } from "../../ui/press-ember";
import { formatCurrency, formatTime } from "../../ui/formatters";
import type { DockRun } from "./delivery-dock-views";
import { paymentMethodText, runCodeOf, runPhaseLabel } from "./run-collect";

/**
 * O INSPETOR DA CORRIDA (26/09/2026): UM painel, aberto no contexto do cartao,
 * com o detalhe de cada parada e as acoes raras — nunca um modal sobre modal.
 *
 * Ele e `aside` com `tabIndex=-1` e foco ao abrir, Escape fecha e o foco volta
 * ao botao que o abriu. NAO e modal: sem `aria-modal`, sem trava de foco, sem
 * portal — a doca e o mapa continuam operaveis ao lado, e o CTA do cartao
 * nunca fica escondido atras dele (no estreito ele vira folha e a doca cede a
 * vez por `visibility`, nao por remontagem).
 *
 * O QUE CADA PARADA MOSTRA e SO o que o servidor mandou: endereco, itens,
 * estado de pagamento, a declaracao do motoboy (forma e valor entregue —
 * declaracao, nao recebimento), o relato ("entregue pelo motoboy", "chegou")
 * e o codigo da porta pendente. A LINHA DE ACAO de cada parada e a
 * `ActiveRow` de sempre, montada por quem chama (`renderStop`): e nela, atras
 * de "Mais", que vivem as excecoes — acertar so esta parada, registrar o
 * retorno desta parada, trocar, tirar, liberar codigo, avisar.
 *
 * O RECIBO do recolhimento entra pelo mesmo painel (`receiptId`): quem
 * recebeu, quando e o resumo conferido — lido do servidor, nunca montado da
 * memoria da tela.
 */
export function RunInspector({
  runId,
  dock,
  courier,
  receiptId,
  token,
  selectedStopId,
  reportTextFor,
  renderStop,
  onClose,
  returnFocusRef,
}: {
  /**
   * O id da corrida vem SEPARADO de `dock` porque a corrida recolhida sai de
   * `runs[]` no refetch seguinte (esta fechada) — e o recibo dela precisa
   * continuar acessivel pela lista "Recolhidas nesta sessao" mesmo sem
   * cartao para ancorar.
   */
  runId: string;
  dock: DockRun | null;
  courier: DeliveryCourier | null;
  receiptId: string | null;
  token: string;
  selectedStopId: string | null;
  /** A frase do relato do motoboy, ou `null` — a mesma do cartao de parada. */
  reportTextFor: (delivery: DeliveryDto) => string | null;
  renderStop: (delivery: DeliveryDto) => ReactNode;
  onClose: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLElement>(null);
  /*
   * O FOCO SEGUE A CORRIDA MOSTRADA. O painel e um so: trocar de corrida (ou
   * abrir o recibo de outra) com ele aberto NAO remonta nada, entao o efeito
   * roda de novo por `runId`/`receiptId` — refoca o painel e guarda o gatilho
   * NOVO, para o foco voltar ao botao da corrida que estava aberta ao fechar,
   * nao ao da primeira. A devolucao so acontece quando o painel realmente
   * saiu (`panelRef.current` nulo no proximo quadro): numa troca de corrida o
   * painel continua, e o gatilho antigo nao pode roubar o foco dele.
   */
  useLayoutEffect(() => {
    const trigger = returnFocusRef.current;
    panelRef.current?.focus({ preventScroll: true });
    return () => {
      window.requestAnimationFrame(() => {
        if (panelRef.current?.isConnected) return;
        if (trigger instanceof HTMLElement && trigger.isConnected)
          trigger.focus({ preventScroll: true });
      });
    };
  }, [returnFocusRef, runId, receiptId]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  const courierName =
    courier?.name ?? dock?.courierName ?? t("delivery.routes.noCourier");
  const code = dock ? runCodeOf(dock) : null;
  const phase = dock ? runPhaseLabel(dock) : null;

  return (
    <aside
      id="rd-inspector"
      ref={panelRef}
      className="rd-inspector rd-glass"
      aria-label={t("delivery.run.inspectorAria", { courier: courierName })}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <header className="rd-inspector-head">
        <div>
          <span className="rd-eyebrow">
            {receiptId
              ? t("delivery.run.receipt.title")
              : t("delivery.run.openInspector")}
          </span>
          <strong title={courierName}>{courierName}</strong>
          <small>
            {code !== null
              ? t("delivery.run.code", { code })
              : dock?.legacy
                ? t("delivery.run.legacyCode")
                : null}
            {phase ? ` · ${t(`delivery.run.phase.${phase}`)}` : null}
          </small>
        </div>
        <button
          type="button"
          className="rd-btn rd-inspector-close"
          aria-label={t("delivery.run.closeInspector")}
          onPointerDown={emberPointerDown}
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="rd-inspector-body">
        {receiptId && (
          <ReceiptBlock token={token} runId={runId} receiptId={receiptId} />
        )}
        {dock?.stops.map((stop) => (
          <section
            key={stop.id}
            className="rd-inspector-stop"
            data-stop-id={stop.id}
            data-selected={stop.id === selectedStopId ? "" : undefined}
          >
            <StopFacts delivery={stop} reportText={reportTextFor(stop)} />
            {renderStop(stop)}
          </section>
        ))}
      </div>
    </aside>
  );
}

/**
 * OS FATOS DA PARADA, como o servidor os mandou. Nenhum campo ausente vira
 * frase: sem itens, "sem itens informados"; sem declaracao, nada; sem codigo
 * pendente, nada.
 */
function StopFacts({
  delivery,
  reportText,
}: {
  delivery: DeliveryDto;
  reportText: string | null;
}) {
  const { t } = useTranslation();
  const paymentKey =
    delivery.paymentStatus === "PREPAID"
      ? "delivery.run.facts.paymentPrepaid"
      : delivery.paymentStatus === "PAID_AT_DOOR"
        ? "delivery.run.facts.paymentPaidAtDoor"
        : "delivery.run.facts.paymentPending";
  const declaredMethod = delivery.courierDeclaredPaymentMethod ?? null;
  const declared =
    declaredMethod !== null
      ? delivery.courierDeclaredTenderedCents !== null &&
        delivery.courierDeclaredTenderedCents !== undefined
        ? t("delivery.run.facts.declaredTendered", {
            method: paymentMethodText(t, declaredMethod),
            amount: formatCurrency(delivery.courierDeclaredTenderedCents),
          })
        : t("delivery.run.facts.declared", {
            method: paymentMethodText(t, declaredMethod),
          })
      : null;
  const codeLocked = delivery.requiresCode && delivery.codeAttemptsLeft === 0;
  return (
    <dl className="rd-inspector-facts">
      <div>
        <dt>{t("delivery.run.facts.address")}</dt>
        <dd>{delivery.addressLine}</dd>
      </div>
      <div>
        <dt>{t("delivery.run.facts.items")}</dt>
        <dd>
          {delivery.items.length === 0 ? (
            t("delivery.run.facts.noItems")
          ) : (
            <ul className="rd-inspector-items">
              {delivery.items.map((item, index) => (
                <li key={`${item.name}:${index}`}>
                  <b>{item.qty}</b>
                  <span>{item.name}</span>
                </li>
              ))}
            </ul>
          )}
        </dd>
      </div>
      <div>
        <dt>{t("delivery.run.facts.payment")}</dt>
        <dd>
          <span>{t(paymentKey)}</span>
          {delivery.paymentMethod && (
            <span>{` · ${paymentMethodText(t, delivery.paymentMethod)}`}</span>
          )}
          <b>{` · ${formatCurrency(delivery.bill?.remainingCents ?? delivery.totalCents)}`}</b>
          {declared && <em className="rd-inspector-declared">{declared}</em>}
        </dd>
      </div>
      {reportText && (
        <div>
          <dt>{t("delivery.run.facts.report")}</dt>
          <dd>{reportText}</dd>
        </div>
      )}
      {delivery.requiresCode && (
        <div>
          <dt>{t("delivery.run.facts.code")}</dt>
          <dd className="rd-inspector-code" data-code={codeLocked ? "locked" : "waiting"}>
            {codeLocked ? (
              <LockKeyhole size={12} aria-hidden="true" />
            ) : (
              <KeyRound size={12} aria-hidden="true" />
            )}
            <span>
              {codeLocked
                ? t("delivery.routes.codeLocked")
                : t("delivery.routes.codeWaiting")}
            </span>
          </dd>
        </div>
      )}
    </dl>
  );
}

/**
 * O RECIBO, lido do servidor. A chave fica FORA da familia `["delivery", ...]`
 * de proposito: o recibo e imutavel e todo evento de entrega invalida aquela
 * familia inteira — refazer esta leitura a cada despacho seria trabalho sem
 * pergunta.
 */
function ReceiptBlock({
  token,
  runId,
  receiptId,
}: {
  token: string;
  runId: string;
  receiptId: string;
}) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ["delivery-run-receipt", runId, receiptId],
    queryFn: ({ signal }) => api.deliveryRunReceipt(token, runId, { signal }),
    staleTime: Number.POSITIVE_INFINITY,
  });
  return (
    <section className="rd-inspector-receipt" aria-live="polite">
      <h4>
        <Receipt size={14} aria-hidden="true" />
        {t("delivery.run.receipt.short", { code: receiptId.slice(-6).toUpperCase() })}
      </h4>
      {query.isLoading && <p role="status">{t("delivery.run.receipt.loading")}</p>}
      {query.isError && <p role="alert">{t("delivery.run.receipt.error")}</p>}
      {query.data && (
        <dl className="rd-inspector-facts">
          {/*
           * SO A HORA (Entregas V3 6.0). `collectedBy` e o `sub` do operador —
           * um UUID, nao um nome — e pinta-lo como "Recebido por 5b7d…" seria
           * a tela chamando um id de pessoa. O nome chega com o recibo v2
           * (6.2); ate la, o fato mostrado e QUANDO.
           */}
          <div>
            <dt>{t("delivery.run.receipt.collected")}</dt>
            <dd>{t("delivery.run.receipt.collectedAt", { time: formatTime(query.data.collectedAt) })}</dd>
          </div>
          <div>
            <dt>{t("delivery.collect.expectedCash")}</dt>
            <dd>
              <b>{formatCurrency(query.data.summary.expectedCashCents)}</b>
              <small>
                {t("delivery.collect.composition", {
                  sales: formatCurrency(query.data.summary.cashSalesCents),
                  fund: formatCurrency(query.data.summary.changeFundCents),
                })}
              </small>
            </dd>
          </div>
          {query.data.summary.electronic.length > 0 && (
            <div>
              <dt>{t("delivery.collect.electronic")}</dt>
              <dd>
                <ul className="rd-collect-list">
                  {query.data.summary.electronic.map((entry) => (
                    <li key={`${entry.deliveryId}:${entry.method}`}>
                      <span>{paymentMethodText(t, entry.method)}</span>
                      <b>{formatCurrency(entry.cents)}</b>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
          {query.data.summary.prepaidCents > 0 && (
            <div>
              <dt>{t("delivery.collect.prepaid")}</dt>
              <dd>
                <b>{formatCurrency(query.data.summary.prepaidCents)}</b>
              </dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}
