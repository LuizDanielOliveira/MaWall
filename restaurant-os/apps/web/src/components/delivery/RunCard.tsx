import {
  memo,
  useId,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Banknote,
  Check,
  CreditCard,
  MoreHorizontal,
  Receipt,
  TriangleAlert,
} from "lucide-react";
import type {
  DeliveryCourier,
  DeliveryRunCollectBody,
  DeliveryRunResolutionMethod,
} from "../../lib/api";
import type { LiveClock } from "../../lib/live-clock.js";
import { emberPointerDown } from "../../ui/press-ember";
import {
  MAX_MONEY_INPUT_CENTS,
  formatCurrency,
  formatTime,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import type { DockRun } from "./delivery-dock-views";
import { RunLine } from "./RunLine";
import { RunPlanLine } from "./RunPlanLine";
import type { RunCollectUiState } from "./run-collect";
import {
  buildCollectBody,
  collectCta,
  paymentMethodText,
  projectedExpectedCashCents,
  resolutionsReady,
  runCodeOf,
  runPhaseLabel,
  type StopResolution,
} from "./run-collect-view";

/**
 * O CARTAO DE CORRIDA (26/09/2026) — a unidade da doca em "Na rua" e em
 * "Recolher". Uma moto, uma saida, N paradas, um retorno, um recolhimento.
 *
 * O QUE ELE E: cabecalho com quem esta na rua (foto/iniciais, nome, veiculo),
 * o codigo da corrida quando ha um persistido, "2/3 paradas", a fase e a
 * proxima acao; a LINHA da corrida (RunLine) ligada a selecao do mapa; e, em
 * "Recolher", o resumo que o servidor mandou e UM botao com o compromisso.
 *
 * O QUE ELE NAO FAZ: nao soma dinheiro (o resumo vem pronto em `collect`),
 * nao afirma presenca ("na loja" e a fase do servidor; "motoboy disse que
 * voltou" e relato), nao mostra sucesso antes da resposta do servidor, e nao
 * anima valor financeiro — o numero do botao e estavel e final.
 *
 * POR QUE `rd-row` NA RAIZ. O cartao e um item da MESMA lista que os cartoes
 * de parada: herda a superficie, a coluna de estado de 4px (`--rd-tone` por
 * `data-phase`), a transicao de vista e a economia de `content-visibility`.
 * Um segundo vocabulario de cartao seria um segundo idioma na mesma doca.
 *
 * `role`/`tabIndex` de linha ficam AQUI e nao em RoutesDeliveries.tsx de
 * proposito: os contratos daquele arquivo contam as duas familias de linha
 * (pendente e ativa) e nao podem ganhar uma terceira por acidente.
 */

/*
 * `RunCollectUiState` e `IDLE_COLLECT_STATE` moram em `run-collect.ts`: este
 * arquivo e carregado sob demanda, e quem o hospeda precisa deles antes de
 * pedir o chunk. As decisoes do cartao moram em `run-collect-view.ts` (4.8a),
 * que so este arquivo e o inspetor importam.
 */

const VEHICLE_KEY: Record<string, string> = {
  MOTO: "delivery.couriers.form.vehicleMoto",
  BIKE: "delivery.couriers.form.vehicleBike",
  CAR: "delivery.couriers.form.vehicleCar",
};

const RESOLUTION_METHODS: Array<{
  value: DeliveryRunResolutionMethod;
  labelKey: string;
  tone: "cash" | "card" | "pix" | "voucher";
}> = [
  { value: "CASH", labelKey: "delivery.collect.methodCash", tone: "cash" },
  { value: "CREDIT_MACHINE", labelKey: "delivery.collect.methodCredit", tone: "card" },
  { value: "DEBIT_MACHINE", labelKey: "delivery.collect.methodDebit", tone: "card" },
  { value: "PIX_EXTERNAL", labelKey: "delivery.collect.methodPix", tone: "pix" },
  { value: "VOUCHER", labelKey: "delivery.collect.methodVoucher", tone: "voucher" },
];

/** Iniciais como na ficha e no marcador do mapa (geo-sim.ts). */
function initialsOf(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase();
  return letters || "—";
}

export const RunCard = memo(function RunCard({
  dock,
  courier,
  view,
  selectedStopId,
  inspectorOpen,
  canCollect,
  canReplan,
  apiUnavailable,
  collectState,
  clock,
  onSelectStop,
  onToggleInspector,
  onCloseInspector,
  onCollect,
  onConfirmAgain,
  onOpenReceipt,
  onReplan,
}: {
  dock: DockRun;
  courier: DeliveryCourier | null;
  view: "onRoad" | "collect";
  selectedStopId: string | null;
  inspectorOpen: boolean;
  /** `delivery.deliver` E `delivery.return`: sem as duas o botao nao nasce. */
  canCollect: boolean;
  /** `delivery.dispatch`: o "Revisar a corrida" so nasce com ela (D12). */
  canReplan: boolean;
  /** A ultima consulta falhou por rede/servidor: nenhum comando sai daqui. */
  apiUnavailable: boolean;
  collectState: RunCollectUiState;
  clock: LiveClock;
  onSelectStop: (id: string) => void;
  onToggleInspector: (runId: string) => void;
  onCloseInspector: () => void;
  onCollect: (dock: DockRun, body: DeliveryRunCollectBody) => void;
  onConfirmAgain: (runId: string) => void;
  onOpenReceipt: (runId: string, receiptId: string) => void;
  /** Abre a previa do plano novo no inspetor (Entregas V3 5.6). */
  onReplan: (runId: string) => void;
}) {
  const { t } = useTranslation();
  // Folha do relogio: so "saiu ha N min" envelhece aqui, e so este cartao
  // repinta no tique — nunca o pai (contrato de desempenho do mapa).
  const nowMs = useSyncExternalStore(
    clock.subscribe,
    clock.getSnapshot,
    clock.getSnapshot,
  );
  const outMinutes = dock.dispatchedAt
    ? Math.max(0, Math.floor((nowMs - Date.parse(dock.dispatchedAt)) / 60_000))
    : null;
  const courierName = courier?.name ?? dock.courierName ?? t("delivery.routes.noCourier");
  const vehicleKey = courier ? VEHICLE_KEY[courier.vehicle] : undefined;
  const code = runCodeOf(dock);
  const phase = runPhaseLabel(dock);
  const phaseText = t(`delivery.run.phase.${phase}`);
  const allDelivered =
    dock.stops.length > 0 && dock.resolvedStops === dock.stops.length;
  const lead = dock.leadIndex >= 0 ? dock.stops[dock.leadIndex] : null;
  const pendingReasonText = (reason: string | null) =>
    reason
      ? t(`delivery.run.pendingReason.${reason}`, {
          defaultValue: t("delivery.collect.pendingReasonUnknown", { reason }),
        })
      : null;

  /*
   * A PROXIMA ACAO, em ordem de urgencia e SO com fato do servidor: acerto
   * pendente (o retorno ja foi registrado), relato de volta, atraso decidido
   * pelo servidor, retorno estimado (`returnDueAt`, do servidor) e, na rua, a
   * parada da vez. Nada aqui vem do relogio do tablet.
   */
  let nextAction: string | null = null;
  let nextTone: "report" | "danger" | "info" | null = null;
  if (dock.settlementPendingReason) {
    nextAction = t("delivery.run.pendingSettlement", {
      reason: pendingReasonText(dock.settlementPendingReason),
    });
    nextTone = "info";
  } else if (dock.courierReportedReturnAt) {
    nextAction = t("delivery.run.returnReported");
    nextTone = "report";
  } else if (dock.returnLate) {
    nextAction = t("delivery.routes.returnLate");
    nextTone = "danger";
  } else if (allDelivered && dock.phase !== "AT_STORE") {
    nextAction = dock.returnDueAt
      ? t("delivery.run.returnDue", { time: formatTime(dock.returnDueAt) })
      : t("delivery.run.allDelivered");
    nextTone = "info";
  } else if (lead && !allDelivered) {
    nextAction = t("delivery.run.nextStop", {
      code: lead.code,
      customer: lead.customerName,
    });
  }

  const lineStops = dock.stops.map((stop, index) => ({
    id: stop.id,
    code: stop.code,
    customerName: stop.customerName,
    done: stop.status === "DELIVERED",
    lead: index === dock.leadIndex,
  }));
  const returning =
    allDelivered ||
    dock.phase === "RETURNING" ||
    dock.phase === "AT_STORE" ||
    dock.phase === "CLOSED";
  const returned =
    dock.phase === "AT_STORE" ||
    dock.phase === "CLOSED" ||
    dock.returnedAt !== null;

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onToggleInspector(dock.id);
      return;
    }
    if (event.key === "Escape" && inspectorOpen) {
      event.preventDefault();
      onCloseInspector();
    }
  };

  return (
    <article
      className={`rd-row rd-run-card${inspectorOpen ? " is-sel" : ""}`}
      data-run-id={dock.id}
      data-phase={phase}
      data-view={view}
      data-collect={collectState.status}
      style={{ "--rd-vt": `rd-run-${dock.id}` } as CSSProperties}
      tabIndex={0}
      aria-label={t("delivery.run.cardAria", {
        courier: courierName,
        done: dock.resolvedStops,
        total: dock.totalStops,
        // O plural ("1 parada" / "2 paradas") e do catalogo, sobre o total.
        count: dock.totalStops,
        phase: phaseText,
      })}
      onKeyDown={onKeyDown}
    >
      <header className="rd-run-head">
        <span className="rd-courier-av is-sm" aria-hidden="true">
          <b>{initialsOf(courierName)}</b>
          {courier?.photoUrl && (
            <img
              className="rd-courier-photo"
              src={courier.photoUrl}
              alt=""
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
            />
          )}
        </span>
        <span className="rd-run-who">
          {/* U10: ate duas linhas na tela; o nome inteiro no titulo. */}
          <strong title={courierName}>{courierName}</strong>
          <small>
            {vehicleKey ? t(vehicleKey) : null}
            {vehicleKey && code !== null ? " · " : null}
            {code !== null ? (
              <span className="rd-run-code">
                {t("delivery.run.code", { code })}
              </span>
            ) : dock.legacy ? (
              <span
                className="rd-run-code is-legacy"
                title={t("delivery.run.legacyTitle")}
              >
                {t("delivery.run.legacyCode")}
              </span>
            ) : null}
          </small>
        </span>
        <span className="rd-run-meta">
          <b
            className="rd-run-progress"
            aria-label={t("delivery.run.stopsProgressAria", {
              done: dock.resolvedStops,
              total: dock.totalStops,
              count: dock.totalStops,
            })}
          >
            {t("delivery.run.stopsProgress", {
              done: dock.resolvedStops,
              total: dock.totalStops,
              count: dock.totalStops,
            })}
          </b>
          <em className="rd-run-phase" data-phase={phase}>
            {phaseText}
          </em>
        </span>
        <button
          type="button"
          className="rd-btn rd-run-more"
          onPointerDown={emberPointerDown}
          aria-expanded={inspectorOpen}
          aria-controls="rd-inspector"
          aria-label={t("delivery.run.openInspector")}
          title={t("delivery.run.openInspector")}
          onClick={() => onToggleInspector(dock.id)}
        >
          <MoreHorizontal size={16} aria-hidden="true" />
        </button>
      </header>

      <RunLine
        stops={lineStops}
        returning={returning}
        returned={returned}
        selectedId={selectedStopId}
        onSelect={onSelectStop}
      />

      <p className="rd-run-status">
        {outMinutes !== null && (
          <span className="rd-run-ago">
            {t("delivery.routes.dispatchedAgo", { count: outMinutes })}
          </span>
        )}
        {nextAction && (
          <span
            className="rd-run-next"
            data-tone={nextTone ?? undefined}
            title={nextAction}
          >
            {nextAction}
          </span>
        )}
      </p>

      <RunPlanLine
        dock={dock}
        canReplan={canReplan && !apiUnavailable}
        onReplan={onReplan}
      />

      {view === "collect" && (
        <CollectSection
          dock={dock}
          canCollect={canCollect}
          apiUnavailable={apiUnavailable}
          collectState={collectState}
          onCollect={onCollect}
          onConfirmAgain={onConfirmAgain}
          onOpenReceipt={onOpenReceipt}
        />
      )}
    </article>
  );
});

/**
 * O RESUMO E O BOTAO DO RECOLHIMENTO. Tudo o que aparece aqui veio do
 * servidor em `dock.collect`; o que o operador digita (forma de uma parada
 * desconhecida, valor contado numa diferenca) e mandado de volta e conferido
 * la. Estado LOCAL de proposito: uma escolha meio-feita nao pode sobreviver
 * a um refetch que trouxe outro resumo, e nao vai para a URL nem para o
 * servidor ate o clique.
 */
function CollectSection({
  dock,
  canCollect,
  apiUnavailable,
  collectState,
  onCollect,
  onConfirmAgain,
  onOpenReceipt,
}: {
  dock: DockRun;
  canCollect: boolean;
  apiUnavailable: boolean;
  collectState: RunCollectUiState;
  onCollect: (dock: DockRun, body: DeliveryRunCollectBody) => void;
  onConfirmAgain: (runId: string) => void;
  onOpenReceipt: (runId: string, receiptId: string) => void;
}) {
  const { t } = useTranslation();
  const summary = dock.collect;
  const cta = collectCta(summary);
  const unavailableId = `rd-collect-unavailable-${useId()}`;
  const [resolutions, setResolutions] = useState<
    Record<string, StopResolution | undefined>
  >({});
  const [tenderedText, setTenderedText] = useState<Record<string, string>>({});
  const [differenceOpen, setDifferenceOpen] = useState(false);
  const [receivedText, setReceivedText] = useState("");
  const [differenceNote, setDifferenceNote] = useState("");
  const codeOf = (deliveryId: string) =>
    dock.stops.find((stop) => stop.id === deliveryId)?.code ?? deliveryId;
  const busy =
    collectState.status === "collecting" ||
    collectState.status === "confirming";
  /*
   * O RECIBO QUE O SERVIDOR GRAVOU, ou nenhum: "Ver recibo" so nasce com id.
   * A releitura pos-incerteza pode dizer "recolhida" sem
   * `collectionReceiptId`, e um botao para um recibo que nao existe seria a
   * tela inventando um comprovante.
   *
   * O estado da sessao vem primeiro (e o gesto que acabou de voltar); sem
   * ele, o id que o SERVIDOR tem na corrida (Entregas V3 6.0): depois de
   * recarregar a pagina a sessao esta vazia, e a corrida recolhida com
   * acerto pendente continuava na doca sem caminho ate o proprio recibo.
   */
  const receiptId =
    ((collectState.status === "done" || collectState.status === "pending") &&
      collectState.receiptId) ||
    dock.collectionReceiptId;
  /*
   * ACERTO PENDENTE: o da sessao (200 PENDING agora ha pouco) ou o do
   * servidor (`settlementPendingReason` na corrida, que sobrevive ao
   * reload). Nos dois o botao e "Acertar agora", nunca "Recolher R$ …" — o
   * motoboy ja foi recebido; falta o caixa.
   */
  const settlementPending =
    collectState.status === "pending" || !!dock.settlementPendingReason;

  const receivedResult = differenceOpen
    ? parseMoneyInput(receivedText, {
        minCents: 0,
        maxCents: MAX_MONEY_INPUT_CENTS,
      })
    : null;
  const differenceReady =
    !differenceOpen ||
    (receivedResult?.ok === true && differenceNote.trim().length >= 3);

  const projected = summary
    ? projectedExpectedCashCents(summary, resolutions)
    : null;
  const resolved = summary ? resolutionsReady(summary, resolutions) : false;

  let label: string | null = null;
  let disabled = busy || apiUnavailable || !differenceReady;
  if (collectState.status === "collecting") label = t("delivery.collect.collecting");
  else if (collectState.status === "confirming")
    label = t("delivery.collect.confirming");
  else if (settlementPending) {
    /*
     * R2-B10 (27/09/2026): "Acertar agora" obedece a MESMA regra do botao
     * principal. Sem resumo (`unavailable`) o toque nao teria o que mandar e
     * `submit` saia calado; com bloqueio do servidor ou forma de pagamento
     * ainda sem resposta, o toque so empurraria a recusa para depois. Nos
     * tres casos o botao fica desativado e o motivo ja esta no cartao (resumo
     * indisponivel, pendencias ou a pergunta da forma de pagamento).
     */
    label = t("delivery.collect.ctaSettleNow");
    if (
      cta.kind === "unavailable" ||
      cta.kind === "blocked" ||
      (cta.kind === "resolve" && (!resolved || projected === null))
    )
      disabled = true;
  } else if (cta.kind === "blocked") {
    label = t("delivery.collect.ctaBlocked");
    disabled = true;
  } else if (cta.kind === "resolve") {
    if (!resolved || projected === null) {
      label = t("delivery.collect.ctaResolve");
      disabled = true;
    } else
      label =
        projected > 0
          ? t("delivery.collect.cta", { amount: formatCurrency(projected) })
          : t("delivery.collect.ctaNoCash");
  } else if (cta.kind === "amount")
    label = t("delivery.collect.cta", { amount: formatCurrency(cta.cents) });
  else if (cta.kind === "noCash") label = t("delivery.collect.ctaNoCash");

  const submit = () => {
    if (!summary || busy || disabled) return;
    onCollect(
      dock,
      buildCollectBody({
        summary,
        resolutions,
        difference:
          differenceOpen && receivedResult?.ok
            ? {
                receivedCashCents: receivedResult.cents,
                note: differenceNote.trim(),
              }
            : null,
      }),
    );
  };

  /*
   * A MENSAGEM DE ESTADO, uma por vez, no proprio cartao. `role="status"`
   * porque cada uma e uma mudanca util para quem acabou de apertar — e nunca
   * muda por relogio.
   */
  let message: { text: string; tone: "info" | "danger" | "success" } | null =
    null;
  switch (collectState.status) {
    case "conflict":
      message = {
        text: t(
          collectState.kind === "summaryChanged"
            ? "delivery.collect.summaryChanged"
            : "delivery.collect.versionConflict",
        ),
        tone: "danger",
      };
      break;
    case "stopsPending":
      message = {
        text: t("delivery.collect.stopsPending", {
          codes: collectState.deliveryIds.map(codeOf).join(", "),
        }),
        tone: "danger",
      };
      break;
    case "paymentUnknown":
      message = {
        text: t("delivery.collect.paymentUnknown", {
          codes: collectState.deliveryIds.map(codeOf).join(", "),
        }),
        tone: "danger",
      };
      break;
    case "alreadyCollected":
      message = { text: t("delivery.collect.alreadyCollected"), tone: "info" };
      break;
    case "differenceUnresolved":
      message = {
        text: t("delivery.collect.differenceUnresolved"),
        tone: "danger",
      };
      break;
    case "confirming":
      message = { text: t("delivery.collect.confirmingHint"), tone: "info" };
      break;
    case "uncertain":
      message = { text: t("delivery.collect.confirmingHint"), tone: "info" };
      break;
    case "pending":
      message = {
        text: t("delivery.collect.pendingSettlement", {
          reason: collectState.reason
            ? t(`delivery.run.pendingReason.${collectState.reason}`, {
                defaultValue: t("delivery.collect.pendingReasonUnknown", {
                  reason: collectState.reason,
                }),
              })
            : t("delivery.collect.pendingReasonUnknown", { reason: "" }),
        }),
        tone: "info",
      };
      break;
    case "failed":
      message = { text: collectState.message, tone: "danger" };
      break;
    default:
      break;
  }

  return (
    <section
      className="rd-collect"
      aria-label={t("delivery.routes.tabCollect")}
      aria-busy={busy || undefined}
    >
      {summary === null ? (
        <p className="rd-collect-unavailable" id={unavailableId}>
          {t("delivery.run.summaryUnavailable")}
        </p>
      ) : (
        <dl className="rd-collect-summary">
          <div className="rd-collect-cash">
            <dt>{t("delivery.collect.expectedCash")}</dt>
            <dd>
              <strong>
                {summary.expectedCashCents === null
                  ? "—"
                  : formatCurrency(summary.expectedCashCents)}
              </strong>
              <small>
                {t("delivery.collect.composition", {
                  sales: formatCurrency(summary.cashSalesCents),
                  fund: formatCurrency(summary.changeFundCents),
                })}
              </small>
            </dd>
          </div>
          {summary.electronic.length > 0 && (
            <div>
              <dt>{t("delivery.collect.electronic")}</dt>
              <dd>
                <ul className="rd-collect-list">
                  {summary.electronic.map((entry) => (
                    <li key={`${entry.deliveryId}:${entry.method}`}>
                      <span>{codeOf(entry.deliveryId)}</span>
                      <span>{paymentMethodText(t, entry.method)}</span>
                      <b>{formatCurrency(entry.cents)}</b>
                      {entry.declared && (
                        <em>{t("delivery.collect.declaredTag")}</em>
                      )}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
          {summary.prepaidCents > 0 && (
            <div>
              <dt>{t("delivery.collect.prepaid")}</dt>
              <dd>
                <b>{formatCurrency(summary.prepaidCents)}</b>
              </dd>
            </div>
          )}
          {summary.alreadySettledCents > 0 && (
            <div>
              <dt>{t("delivery.collect.alreadySettled")}</dt>
              <dd>
                <b>{formatCurrency(summary.alreadySettledCents)}</b>
              </dd>
            </div>
          )}
          {cta.kind === "blocked" && (
            <div className="rd-collect-blockers">
              <dt>{t("delivery.collect.pendingTitle")}</dt>
              <dd>
                <ul className="rd-collect-list">
                  {cta.blockers.map((blocker, index) => (
                    <li key={`${blocker.code}:${blocker.deliveryId ?? index}`}>
                      <TriangleAlert size={13} aria-hidden="true" />
                      <span>
                        {t(`delivery.collect.blocker.${blocker.code}`, {
                          code: blocker.deliveryId
                            ? codeOf(blocker.deliveryId)
                            : "",
                          defaultValue: blocker.message,
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
        </dl>
      )}

      {summary !== null && cta.kind === "resolve" && canCollect && (
        <div className="rd-collect-resolve">
          <p className="rd-collect-hint">{t("delivery.collect.resolveHint")}</p>
          {summary.unknown.map((entry) => {
            const chosen = resolutions[entry.deliveryId];
            const code = codeOf(entry.deliveryId);
            const text = tenderedText[entry.deliveryId] ?? "";
            const tendered =
              chosen?.paymentMethod === "CASH"
                ? parseMoneyInput(text, {
                    minCents: 0,
                    maxCents: MAX_MONEY_INPUT_CENTS,
                  })
                : null;
            return (
              <fieldset
                key={entry.deliveryId}
                className="rd-collect-unknown"
                data-delivery-id={entry.deliveryId}
              >
                <legend>
                  {t("delivery.collect.unknownTitle", {
                    code,
                    amount: formatCurrency(entry.remainingCents),
                  })}
                </legend>
                <div className="rd-collect-methods">
                  {RESOLUTION_METHODS.map((option) => {
                    const pressed = chosen?.paymentMethod === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        className="rd-btn rd-collect-method"
                        data-method={option.tone}
                        aria-pressed={pressed}
                        disabled={busy}
                        onPointerDown={emberPointerDown}
                        onClick={() =>
                          setResolutions((current) => ({
                            ...current,
                            [entry.deliveryId]: {
                              paymentMethod: option.value,
                              tenderedCents:
                                option.value === "CASH"
                                  ? current[entry.deliveryId]?.tenderedCents
                                  : undefined,
                            },
                          }))
                        }
                      >
                        {option.tone === "cash" ? (
                          <Banknote size={14} aria-hidden="true" />
                        ) : (
                          <CreditCard size={14} aria-hidden="true" />
                        )}
                        {t(option.labelKey)}
                      </button>
                    );
                  })}
                </div>
                {chosen?.paymentMethod === "CASH" && (
                  <label className="rd-collect-money">
                    <span>{t("delivery.collect.tendered")}</span>
                    <input
                      inputMode="decimal"
                      value={text}
                      disabled={busy}
                      aria-invalid={text.length > 0 && tendered?.ok === false}
                      aria-label={t("delivery.collect.tenderedAria", { code })}
                      onChange={(event) => {
                        const value = event.target.value.slice(0, 128);
                        setTenderedText((current) => ({
                          ...current,
                          [entry.deliveryId]: value,
                        }));
                        const parsed = parseMoneyInput(value, {
                          minCents: 0,
                          maxCents: MAX_MONEY_INPUT_CENTS,
                        });
                        setResolutions((current) => ({
                          ...current,
                          [entry.deliveryId]: {
                            paymentMethod: "CASH",
                            tenderedCents: parsed.ok ? parsed.cents : undefined,
                          },
                        }));
                      }}
                    />
                    {text.length > 0 && tendered?.ok === false && (
                      <small role="alert">
                        {t(moneyInputErrorKey(tendered.code))}
                      </small>
                    )}
                  </label>
                )}
              </fieldset>
            );
          })}
        </div>
      )}

      {summary !== null &&
        canCollect &&
        cta.kind !== "blocked" &&
        cta.kind !== "unavailable" &&
        collectState.status !== "done" && (
          <div className="rd-collect-difference">
            {differenceOpen ? (
              <>
                <label className="rd-collect-money">
                  <span>{t("delivery.collect.differenceReceived")}</span>
                  <input
                    inputMode="decimal"
                    value={receivedText}
                    disabled={busy}
                    aria-invalid={
                      receivedText.length > 0 && receivedResult?.ok === false
                    }
                    onChange={(event) =>
                      setReceivedText(event.target.value.slice(0, 128))
                    }
                  />
                  {receivedText.length > 0 && receivedResult?.ok === false && (
                    <small role="alert">
                      {t(moneyInputErrorKey(receivedResult.code))}
                    </small>
                  )}
                </label>
                <input
                  className="rd-swap-reason rd-collect-reason"
                  value={differenceNote}
                  disabled={busy}
                  maxLength={200}
                  placeholder={t("delivery.collect.differenceReason")}
                  aria-label={t("delivery.collect.differenceReasonAria")}
                  onChange={(event) => setDifferenceNote(event.target.value)}
                />
                <p className="rd-collect-hint">
                  {t("delivery.collect.differenceHint")}
                </p>
                <button
                  type="button"
                  className="rd-btn"
                  onPointerDown={emberPointerDown}
                  disabled={busy}
                  onClick={() => {
                    setDifferenceOpen(false);
                    setReceivedText("");
                    setDifferenceNote("");
                  }}
                >
                  {t("delivery.collect.differenceCancel")}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="rd-btn rd-collect-difference-toggle"
                onPointerDown={emberPointerDown}
                disabled={busy}
                onClick={() => setDifferenceOpen(true)}
              >
                {t("delivery.collect.differenceToggle")}
              </button>
            )}
          </div>
        )}

      {message && (
        <p className="rd-collect-status" data-tone={message.tone} role="status">
          {message.tone === "danger" && (
            <TriangleAlert size={14} aria-hidden="true" />
          )}
          <span>{message.text}</span>
          {collectState.status === "uncertain" && (
            <button
              type="button"
              className="rd-btn"
              onPointerDown={emberPointerDown}
              onClick={() => onConfirmAgain(dock.id)}
            >
              {t("delivery.collect.confirmAgain")}
            </button>
          )}
        </p>
      )}

      {apiUnavailable && canCollect && collectState.status !== "done" && (
        <p className="rd-collect-status" data-tone="info" role="status">
          <span>{t("delivery.collect.apiUnavailable")}</span>
        </p>
      )}

      {collectState.status === "done" ? (
        <p className="rd-collect-done" role="status">
          <Check size={16} aria-hidden="true" />
          <span>{t("delivery.collect.done")}</span>
          {receiptId && (
            <button
              type="button"
              className="rd-btn"
              onPointerDown={emberPointerDown}
              onClick={() => onOpenReceipt(dock.id, receiptId)}
            >
              <Receipt size={14} aria-hidden="true" />
              {t("delivery.run.receipt.view")}
            </button>
          )}
        </p>
      ) : (
        canCollect &&
        label !== null && (
          <div className="rd-collect-actions">
            {settlementPending && receiptId && (
              <button
                type="button"
                className="rd-btn"
                onPointerDown={emberPointerDown}
                onClick={() => onOpenReceipt(dock.id, receiptId)}
              >
                <Receipt size={14} aria-hidden="true" />
                {t("delivery.run.receipt.view")}
              </button>
            )}
            <button
              type="button"
              className="rd-btn rd-btn-primary rd-collect-cta"
              onPointerDown={emberPointerDown}
              disabled={disabled}
              aria-busy={busy || undefined}
              aria-describedby={summary === null ? unavailableId : undefined}
              title={
                summary === null
                  ? t("delivery.run.summaryUnavailable")
                  : undefined
              }
              onClick={submit}
            >
              {label}
            </button>
          </div>
        )
      )}
    </section>
  );
}
