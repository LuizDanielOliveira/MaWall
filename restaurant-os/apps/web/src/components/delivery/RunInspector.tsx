import {
  Suspense,
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  CornerUpLeft,
  KeyRound,
  LockKeyhole,
  TriangleAlert,
  X,
} from "lucide-react";
import type {
  DeliveryCourier,
  DeliveryDto,
  DeliveryIncidentBrief,
} from "../../lib/api";
import { withLocalePart } from "../../i18n";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { emberPointerDown } from "../../ui/press-ember";
import { formatCurrency } from "../../ui/formatters";
import type { DockRun } from "./delivery-dock-views";
import { sortIncidents } from "./delivery-incident-view";
import {
  paymentMethodText,
  runCodeOf,
  runPhaseLabel,
} from "./run-collect-view";
import { RunPlanLine } from "./RunPlanLine";
import type { ReplanApplied } from "./run-replan-api";
import type { IncidentPanelView } from "./DeliveryIncidentPanel";
import "./delivery-incident.css";

/*
 * O RECIBO E O HISTORICO (Entregas V3 6.3) sao chunks proprios, pedidos so no
 * modo que os desenha: abrir o inspetor de uma corrida em rota nao baixa o
 * recibo, e nada disso entra no fecho estatico de `/app/delivery`
 * (`lib/recibo-da-corrida.test.mjs`). O texto deles (`runReceipt`) ja chegou
 * com este chunk (`withLocalePart` em RoutesDeliveries.tsx).
 */
const RunReceiptView = retryableLazyComponent(() =>
  import("./run-receipt/RunReceiptView").then((module) => ({
    default: module.RunReceiptView,
  })),
);
const RunHistoryList = retryableLazyComponent(() =>
  import("./run-receipt/RunHistoryList").then((module) => ({
    default: module.RunHistoryList,
  })),
);
/*
 * O REPLANEJAMENTO (Entregas V3 5.6) e outro chunk, pedido so no modo que o
 * desenha: abrir o inspetor nao baixa o painel da previa. O texto dele
 * (`deliveryRun`) ja chegou com este chunk.
 */
const RunReplanPanel = retryableLazyComponent(() =>
  import("./RunReplanPanel").then((module) => ({
    default: module.RunReplanPanel,
  })),
);
/*
 * O PAINEL DA OCORRENCIA (Entregas V3 4.8) e outro chunk, pedido so no modo
 * que o desenha, com a parte `deliveryIncident` do catalogo (a mesma que o
 * inspetor ja trouxe para os fatos da parada): abrir o inspetor de uma
 * corrida nao baixa o painel, e nada disto entra no fecho de `/app/delivery`.
 */
const DeliveryIncidentPanel = retryableLazyComponent(
  withLocalePart("deliveryIncident", () =>
    import("./DeliveryIncidentPanel").then((module) => ({
      default: module.DeliveryIncidentPanel,
    })),
  ),
);

/**
 * O QUE O INSPETOR MOSTRA (Entregas V3 6.3): a corrida, o recibo de uma
 * corrida (pelo cartao ou pelo historico) ou o historico de corridas. O tipo
 * mora aqui e a Central o importa so como TIPO: a troca historico -> recibo ->
 * historico e montada neste chunk sob demanda, nao na rota.
 */
export type InspectorView =
  | { mode: "run"; runId: string }
  | {
      mode: "receipt";
      runId: string;
      receiptId: string | null;
      fromHistory?: boolean;
      /** O entregador da linha do historico (a corrida pode nao estar na doca). */
      courierName?: string;
    }
  | { mode: "history"; runId?: undefined }
  /** A previa e a publicacao de um plano novo (Entregas V3 5.6). */
  | { mode: "replan"; runId: string }
  /**
   * As ocorrencias (Entregas V3 4.8): a lista (sem `incidentId`) ou uma
   * ocorrencia. `runId` so filtra a lista e diz de que corrida ela veio; o
   * painel nao depende da corrida estar na doca.
   */
  | { mode: "incidents"; runId?: string; incidentId?: string };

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
 * O RECIBO CANONICO (modo `receipt`, Entregas V3 6.3) e o HISTORICO DE
 * CORRIDAS (modo `history`) entram pelo mesmo painel: o recibo e o da
 * projecao do servidor (`RunReceiptView`), com o nome de quem recebeu; o
 * historico substitui "Recolhidas nesta sessao" e sobrevive ao reload. Tocar
 * numa corrida do historico abre o recibo dela aqui mesmo.
 */
export function RunInspector({
  view,
  dock,
  courier,
  couriers,
  token,
  selectedStopId,
  reportTextFor,
  renderStop,
  canReplan,
  incidents,
  canView,
  canSearchAddress,
  deliveries,
  runInDock,
  onReplanned,
  onRunChanged,
  onClose,
  onNavigate,
  returnFocusRef,
}: {
  /**
   * O modo e a corrida. O id vem SEPARADO de `dock` porque a corrida
   * recolhida sai de `runs[]` no refetch seguinte (esta fechada) — e o recibo
   * dela continua acessivel sem cartao para ancorar.
   */
  view: InspectorView;
  dock: DockRun | null;
  courier: DeliveryCourier | null;
  /** As opcoes do filtro por entregador do historico (as da doca). */
  couriers: ReadonlyArray<{ id: string; name: string }>;
  token: string;
  selectedStopId: string | null;
  /** A frase do relato do motoboy, ou `null` — a mesma do cartao de parada. */
  reportTextFor: (delivery: DeliveryDto) => string | null;
  renderStop: (delivery: DeliveryDto) => ReactNode;
  /** `delivery.dispatch`: quem pode revisar e publicar o plano (D12). */
  canReplan: boolean;
  /** As ocorrencias ativas do instantaneo (Entregas V3 4.8). */
  incidents: readonly DeliveryIncidentBrief[] | undefined;
  /** `delivery.view`: quem abre a ocorrencia da ciencia dela (D5). */
  canView: boolean;
  /** `delivery.create`: a busca de endereco da correcao do destino (4.6). */
  canSearchAddress: boolean;
  /** As entregas do instantaneo (a correcao do destino le a versao, 4.6). */
  deliveries: readonly DeliveryDto[];
  /** A corrida esta na doca? So entao "Abrir a corrida" aparece. */
  runInDock: (runId: string) => boolean;
  /** O plano novo foi publicado: a Central rele o instantaneo. */
  onReplanned: (result: ReplanApplied) => void;
  /** A previa esbarrou numa corrida mudada: a Central rele o instantaneo. */
  onRunChanged: () => void;
  onClose: () => void;
  /** Troca o que o painel mostra (historico -> recibo -> historico). */
  onNavigate: (next: InspectorView) => void;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const { mode } = view;
  const runId = view.runId ?? null;
  const receiptId = view.mode === "receipt" ? view.receiptId : null;
  const fromHistory = view.mode === "receipt" && Boolean(view.fromHistory);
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
    // A lazy download must not override a newer gesture in another field.
    // The original trigger, a removed placeholder, or navigation inside the
    // existing inspector still transfers focus to this view.
    if (
      document.activeElement === document.body ||
      document.activeElement === trigger ||
      panelRef.current?.contains(document.activeElement)
    )
      panelRef.current?.focus({ preventScroll: true });
    return () => {
      window.requestAnimationFrame(() => {
        if (
          document.getElementById("rd-inspector") ||
          returnFocusRef.current !== trigger
        )
          return;
        returnFocusRef.current = null;
        if (trigger instanceof HTMLElement && trigger.isConnected)
          trigger.focus({ preventScroll: true });
      });
    };
  }, [returnFocusRef, mode, runId, receiptId]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };
  const knownCourier =
    courier?.name ??
    dock?.courierName ??
    (view.mode === "receipt" ? view.courierName : undefined) ??
    null;
  const courierName = knownCourier ?? t("delivery.routes.noCourier");
  const code = dock ? runCodeOf(dock) : null;
  const phase = dock ? runPhaseLabel(dock) : null;
  // Sem entregador conhecido, o titulo ja diz "Recibo da corrida": a linha de
  // cima nao repete.
  const eyebrow =
    mode === "history" ||
    mode === "incidents" ||
    (mode === "receipt" && !knownCourier)
      ? null
      : mode === "receipt"
        ? t("runReceipt.title")
        : t("delivery.run.openInspector");
  const title =
    mode === "history"
      ? t("runReceipt.history.title")
      : mode === "incidents"
        ? t("deliveryIncident.panel.title")
        : mode === "receipt"
          ? (knownCourier ?? t("runReceipt.title"))
          : courierName;
  // O painel da ocorrencia troca o que o inspetor mostra (lista <-> detalhe
  // <-> corrida), sempre pelo mesmo `onNavigate`.
  const openIncident = (next: IncidentPanelView) =>
    onNavigate({ mode: "incidents", ...next });

  return (
    <aside
      id="rd-inspector"
      ref={panelRef}
      className="rd-inspector rd-glass"
      data-mode={mode}
      aria-label={
        mode === "run"
          ? t("delivery.run.inspectorAria", { courier: courierName })
          : title
      }
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <header className="rd-inspector-head">
        <div>
          {eyebrow && <span className="rd-eyebrow">{eyebrow}</span>}
          <strong title={title}>{title}</strong>
          {mode !== "history" && mode !== "incidents" && (
            <small>
              {code !== null
                ? t("delivery.run.code", { code })
                : dock?.legacy
                  ? t("delivery.run.legacyCode")
                  : null}
              {phase ? ` · ${t(`delivery.run.phase.${phase}`)}` : null}
            </small>
          )}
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
        {mode === "receipt" && fromHistory && (
          <button
            type="button"
            className="rd-btn rd-inspector-back"
            onPointerDown={emberPointerDown}
            onClick={() => onNavigate({ mode: "history" })}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            {t("runReceipt.history.back")}
          </button>
        )}
        {mode === "history" && (
          <Suspense
            fallback={
              <InspectorLoading text={t("runReceipt.history.loading")} />
            }
          >
            <RunHistoryList
              token={token}
              couriers={couriers}
              selectedRunId={runId}
              onPick={(picked) =>
                onNavigate({
                  mode: "receipt",
                  runId: picked.runId,
                  receiptId: picked.receiptId,
                  fromHistory: true,
                  courierName: picked.courierName,
                })
              }
            />
          </Suspense>
        )}
        {mode === "receipt" && runId && (
          <Suspense
            fallback={<InspectorLoading text={t("runReceipt.loading")} />}
          >
            <RunReceiptView token={token} source="delivery" runId={runId} />
          </Suspense>
        )}
        {mode === "run" && dock && (
          <RunPlanLine
            dock={dock}
            canReplan={canReplan}
            offerAlways
            onReplan={(id) => onNavigate({ mode: "replan", runId: id })}
          />
        )}
        {mode === "incidents" && (
          <Suspense
            fallback={
              <InspectorLoading text={t("deliveryIncident.panel.loading")} />
            }
          >
            <DeliveryIncidentPanel
              token={token}
              view={{ incidentId: view.incidentId, runId: view.runId }}
              briefs={incidents}
              canView={canView}
              canDispatch={canReplan}
              canSearchAddress={canSearchAddress}
              deliveries={deliveries}
              runInDock={runInDock}
              onNavigate={openIncident}
              onOpenRun={(id) => onNavigate({ mode: "run", runId: id })}
              onChanged={onRunChanged}
            />
          </Suspense>
        )}
        {mode === "replan" && dock && (
          <Suspense
            fallback={
              <InspectorLoading text={t("deliveryRun.panel.loading")} />
            }
          >
            <RunReplanPanel
              key={dock.id}
              token={token}
              dock={dock}
              onApplied={(result) => {
                onReplanned(result);
                onNavigate({ mode: "run", runId: dock.id });
              }}
              onRunChanged={onRunChanged}
              onCancel={() => onNavigate({ mode: "run", runId: dock.id })}
            />
          </Suspense>
        )}
        {(mode === "run" || mode === "receipt") &&
          dock?.stops.map((stop) => (
            <section
              key={stop.id}
              className="rd-inspector-stop"
              data-stop-id={stop.id}
              data-selected={stop.id === selectedStopId ? "" : undefined}
            >
              <StopFacts
                delivery={stop}
                reportText={reportTextFor(stop)}
                incidents={incidents}
                onOpenIncident={(incidentId) =>
                  openIncident({ incidentId, runId: dock.id })
                }
              />
              {renderStop(stop)}
            </section>
          ))}
      </div>
    </aside>
  );
}

function InspectorLoading({ text }: { text: string }) {
  return (
    <p className="rd-inspector-loading" role="status">
      {text}
    </p>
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
  incidents,
  onOpenIncident,
}: {
  delivery: DeliveryDto;
  reportText: string | null;
  incidents: readonly DeliveryIncidentBrief[] | undefined;
  onOpenIncident: (incidentId: string) => void;
}) {
  const { t } = useTranslation();
  /*
   * A OCORRENCIA E A PORTA DA PARADA (Entregas V3 4.8). As ativas desta
   * parada, a nao vista primeiro, cada uma com "Abrir" (o painel sob
   * demanda); a tentativa encerrada ("mercadoria voltando"); e a declaracao da
   * porta como o servidor a le (desfecho e partes) — declaracao, nao
   * recebimento: quem grava dinheiro e o Recolher.
   */
  const stopIncidents = sortIncidents(
    (incidents ?? []).filter((incident) => incident.deliveryId === delivery.id),
  );
  const declaration = delivery.doorPayment?.declaration ?? null;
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
          {declaration && (
            <em className="rd-inspector-declared rd-inspector-parts">
              {`${t("deliveryIncident.facts.declaration")}: ${t(
                `deliveryIncident.facts.outcome.${declaration.outcome}`,
              )}`}
              {declaration.parts.length > 0 &&
                ` · ${declaration.parts
                  .map((part) =>
                    part.tenderedCents !== null
                      ? t("deliveryIncident.facts.partTendered", {
                          method: paymentMethodText(t, part.method),
                          amount: formatCurrency(part.amountCents),
                          tendered: formatCurrency(part.tenderedCents),
                        })
                      : t("deliveryIncident.facts.part", {
                          method: paymentMethodText(t, part.method),
                          amount: formatCurrency(part.amountCents),
                        }),
                  )
                  .join(" + ")}`}
            </em>
          )}
        </dd>
      </div>
      {delivery.attemptEndedAt && (
        <div>
          <dt>{t("deliveryIncident.facts.incident")}</dt>
          <dd className="rd-inspector-incident" data-attempt="ended">
            <CornerUpLeft size={12} aria-hidden="true" />
            <span>{t("deliveryIncident.facts.attemptEnded")}</span>
          </dd>
        </div>
      )}
      {stopIncidents.map((incident) => (
        <div key={incident.id}>
          <dt>{t("deliveryIncident.facts.incident")}</dt>
          <dd
            className="rd-inspector-incident"
            data-severity={incident.severity}
            data-unseen={incident.seenAt === null ? "" : undefined}
          >
            <TriangleAlert size={12} aria-hidden="true" />
            <span>
              {t(`deliveryIncident.kind.${incident.kind}`, {
                defaultValue: incident.kind,
              })}
              {" · "}
              {t(`deliveryIncident.status.${incident.status}`, {
                defaultValue: incident.status,
              })}
            </span>
            <button
              type="button"
              className="rd-btn"
              onPointerDown={emberPointerDown}
              onClick={() => onOpenIncident(incident.id)}
            >
              {t("deliveryIncident.facts.open")}
            </button>
          </dd>
        </div>
      ))}
      {reportText && (
        <div>
          <dt>{t("delivery.run.facts.report")}</dt>
          <dd>{reportText}</dd>
        </div>
      )}
      {delivery.requiresCode && (
        <div>
          <dt>{t("delivery.run.facts.code")}</dt>
          <dd
            className="rd-inspector-code"
            data-code={codeLocked ? "locked" : "waiting"}
          >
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
