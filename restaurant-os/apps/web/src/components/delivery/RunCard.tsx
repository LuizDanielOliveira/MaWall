import "./substrate.css";
import {
  memo,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Banknote,
  Check,
  CornerUpLeft,
  CreditCard,
  MoreHorizontal,
  Receipt,
  TriangleAlert,
} from "lucide-react";
import type {
  DeliveryCourier,
  DeliveryIncidentBrief,
  DeliveryRunCollectBody,
  DeliveryRunResolutionMethod,
} from "../../lib/api";
import type { LiveClock } from "../../lib/live-clock.js";
import { afterPaint, emberPointerDown } from "../../ui/press-ember";
import {
  MAX_MONEY_INPUT_CENTS,
  formatCurrency,
  formatTime,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import type { DockRun } from "./delivery-dock-views";
import {
  collectDraftKey,
  collectGestureKey,
  createDockDraftStore,
  useDockDraft,
  type DockDraftStore,
} from "./dock-drafts";
import { RunLine } from "./RunLine";
import { RunPlanLine } from "./RunPlanLine";
import {
  incidentAgeMinutes,
  incidentsOfRun,
  isMoneyPendingIncident,
} from "./delivery-incident-view";
import "./delivery-incident.css";
import type { RunCollectUiState } from "./run-collect";
import {
  buildCollectBody,
  collectCta,
  goodsPendingIds,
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
  {
    value: "CREDIT_MACHINE",
    labelKey: "delivery.collect.methodCredit",
    tone: "card",
  },
  {
    value: "DEBIT_MACHINE",
    labelKey: "delivery.collect.methodDebit",
    tone: "card",
  },
  {
    value: "PIX_EXTERNAL",
    labelKey: "delivery.collect.methodPix",
    tone: "pix",
  },
  {
    value: "VOUCHER",
    labelKey: "delivery.collect.methodVoucher",
    tone: "voucher",
  },
];

/**
 * O motivo do acerto pendente: os do 4.5 (sem pagamento, recebida em parte)
 * moram na parte `deliveryIncident`; o de sempre (caixa fechado) na
 * `delivery`. Sem texto para o codigo, o codigo cru — nunca uma frase
 * inventada.
 */
function pendingReasonOf(
  t: (key: string, options?: Record<string, unknown>) => string,
  reason: string,
): string {
  return t(`deliveryIncident.pendingReason.${reason}`, {
    defaultValue: t(`delivery.run.pendingReason.${reason}`, {
      defaultValue: t("delivery.collect.pendingReasonUnknown", { reason }),
    }),
  });
}

/**
 * O DINHEIRO QUE A OCORRENCIA DE PAGAMENTO TEM EM ABERTO, pelo resumo do
 * servidor (Entregas V3 4.8): sem pagamento, recebida em parte ou custodia.
 * Nulo quando o resumo nao diz — o chip mostra a idade, nunca um numero
 * somado aqui.
 */
function moneyOpenCents(
  dock: DockRun,
  incident: Pick<DeliveryIncidentBrief, "kind" | "deliveryId">,
): number | null {
  if (!isMoneyPendingIncident(incident.kind) || !incident.deliveryId)
    return null;
  const collect = dock.collect;
  if (!collect) return null;
  const id = incident.deliveryId;
  if (incident.kind === "PAYMENT_NOT_RECEIVED")
    return (
      collect.notReceived?.find((line) => line.deliveryId === id)?.openCents ??
      null
    );
  if (incident.kind === "PAYMENT_PARTIAL")
    return (
      collect.partial?.find((line) => line.deliveryId === id)?.openCents ?? null
    );
  return (
    collect.custody?.find((line) => line.deliveryId === id)?.amountCents ?? null
  );
}

/**
 * O BOTAO FOCADO QUE SAI DEVOLVE O FOCO AO CARTAO (V2-M06). "Recolher" some
 * quando o servidor confirma (vira "Corrida recolhida"): sem isto o foco caia
 * no `body` ainda com o cartao na tela. A limpeza do ref roda antes de o no
 * sair do documento; identidade fixa, entao so roda quando o botao sai.
 */
function holdFocusInCard(button: HTMLButtonElement | null) {
  return () => {
    if (button && document.activeElement === button)
      button.closest<HTMLElement>(".rd-run-card")?.focus();
  };
}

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

/** Stay in the visible list when a refetch removes or filters this card. */
function focusVisibleNeighbor(root: HTMLElement) {
  for (const direction of [
    "nextElementSibling",
    "previousElementSibling",
  ] as const) {
    for (let node = root[direction]; node; node = node[direction]) {
      if (
        node instanceof HTMLElement &&
        node.classList.contains("rd-row") &&
        !node.hidden
      ) {
        node.focus();
        return;
      }
    }
  }
  root.ownerDocument
    .querySelector<HTMLElement>('.rd-tab[aria-pressed="true"]')
    ?.focus();
}

export const RunCard = memo(function RunCard({
  dock,
  drafts: sharedDrafts,
  hidden = false,
  courier,
  view,
  selectedStopId,
  inspectorOpen,
  canCollect,
  canReplan,
  apiUnavailable,
  collectState,
  clock,
  incidents,
  onSelectStop,
  onToggleInspector,
  onCloseInspector,
  onCollect,
  onConfirmAgain,
  onOpenReceipt,
  onReplan,
  onOpenIncident,
}: {
  dock: DockRun;
  drafts?: DockDraftStore;
  hidden?: boolean;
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
  /**
   * As ocorrencias ATIVAS do instantaneo (Entregas V3 4.8), a lista inteira:
   * o cartao filtra as dele. A mesma referencia para todos os cartoes.
   */
  incidents: readonly DeliveryIncidentBrief[] | undefined;
  onSelectStop: (id: string) => void;
  onToggleInspector: (runId: string) => void;
  onCloseInspector: () => void;
  onCollect: (dock: DockRun, body: DeliveryRunCollectBody) => void;
  onConfirmAgain: (runId: string) => void;
  onOpenReceipt: (runId: string, receiptId: string) => void;
  /** Abre a previa do plano novo no inspetor (Entregas V3 5.6). */
  onReplan: (runId: string) => void;
  /** Abre a ocorrencia no inspetor (Entregas V3 4.8). */
  onOpenIncident: (runId: string, incidentId: string) => void;
}) {
  const { t } = useTranslation();
  const [ownDrafts] = useState(createDockDraftStore);
  const drafts = sharedDrafts ?? ownDrafts;
  useLayoutEffect(() => {
    if (!sharedDrafts)
      ownDrafts.retain([collectDraftKey(dock), collectGestureKey(dock.id)]);
  }, [sharedDrafts, ownDrafts, dock]);
  useLayoutEffect(() => () => ownDrafts.clear(), [ownDrafts]);
  /*
   * OS CHIPS DA CORRIDA (Entregas V3 4.8): as ocorrencias ativas dela — a nao
   * vista primeiro, depois a mais grave — com a idade ou o dinheiro que a
   * conta ainda deve; e a mercadoria que volta (tentativa encerrada). Tocar
   * num chip abre a ocorrencia no inspetor.
   */
  const runIncidents = incidentsOfRun(incidents, {
    id: dock.id,
    stopIds: dock.stops.map((stop) => stop.id),
  });
  /*
   * Folha do relogio: so "saiu ha N min" e a idade dos chips envelhecem aqui,
   * e so este cartao repinta no tique — nunca o pai (contrato de desempenho
   * do mapa). E so no MINUTO (V2-P11, 29/09/2026): o relogio bate a cada 1 s,
   * e assinar o milissegundo repintava todo cartao (e a linha da corrida) por
   * segundo — com mil paradas, 127 cartoes numa tarefa de 45 a 68 ms, no meio
   * de qualquer gesto. O seletor devolve os minutos que o cartao mostra; o
   * React so re-renderiza quando um deles vira.
   */
  const shownMinutes = () => {
    const at = clock.getSnapshot();
    return [dock.dispatchedAt, ...runIncidents.map((item) => item.createdAt)]
      .map((iso) => (iso ? Math.floor((at - Date.parse(iso)) / 60_000) : ""))
      .join();
  };
  useSyncExternalStore(clock.subscribe, shownMinutes, shownMinutes);
  const nowMs = clock.getSnapshot();
  const outMinutes = dock.dispatchedAt
    ? Math.max(0, Math.floor((nowMs - Date.parse(dock.dispatchedAt)) / 60_000))
    : null;
  const courierName =
    courier?.name ?? dock.courierName ?? t("delivery.routes.noCourier");
  const vehicleKey = courier ? VEHICLE_KEY[courier.vehicle] : undefined;
  const code = runCodeOf(dock);
  const phase = runPhaseLabel(dock);
  const phaseText = t(`delivery.run.phase.${phase}`);
  const allDelivered =
    dock.stops.length > 0 && dock.resolvedStops === dock.stops.length;
  const lead = dock.leadIndex >= 0 ? dock.stops[dock.leadIndex] : null;
  const pendingReasonText = (reason: string | null) =>
    reason ? pendingReasonOf(t, reason) : null;
  const goodsBack = dock.collect?.goodsToReturn ?? [];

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

  /*
   * O FOCO QUANDO O CARTAO SAI (V2-M06, Entregas V3 incremento 7).
   * Recolhida e acertada, a corrida sai da faixa no refetch, e o cartao
   * levava o foco junto: teclado e leitor de tela caiam no `body` e
   * recomecavam do topo. A limpeza de layout roda ANTES de o no sair do
   * documento: se o foco estava dentro dele, vai para o cartao vizinho da
   * mesma lista (o seguinte, senao o anterior) ou, com a faixa vazia, para a
   * aba ativa.
   */
  const rootRef = useRef<HTMLElement>(null);
  // Read before React writes `hidden`: native browsers may already have
  // blurred the control by the time layout effects run after the commit.
  const focusedBeforeHide =
    hidden && Boolean(rootRef.current?.contains(document.activeElement));
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !hidden || !focusedBeforeHide) return;
    const active = root.ownerDocument.activeElement;
    // A user who moved to the search/filter meanwhile keeps their focus.
    if (root.contains(active) || active === root.ownerDocument.body)
      focusVisibleNeighbor(root);
  }, [hidden, focusedBeforeHide]);
  useLayoutEffect(
    () => () => {
      const root = rootRef.current;
      if (!root?.contains(document.activeElement)) return;
      focusVisibleNeighbor(root);
    },
    [],
  );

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
      ref={rootRef}
      className={`rd-row rd-run-card${inspectorOpen ? " is-sel" : ""}`}
      hidden={hidden}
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

      {(runIncidents.length > 0 || goodsBack.length > 0) && (
        <ul className="rd-incident-chips">
          {runIncidents.map((incident) => {
            const stopCode = incident.deliveryId
              ? (dock.stops.find((stop) => stop.id === incident.deliveryId)
                  ?.code ?? null)
              : null;
            const kind = t(`deliveryIncident.kind.${incident.kind}`, {
              defaultValue: incident.kind,
            });
            const open = moneyOpenCents(dock, incident);
            const label =
              open !== null
                ? t("deliveryIncident.chip.amount", {
                    kind,
                    amount: formatCurrency(open),
                  })
                : incidentAgeMinutes(incident.createdAt, nowMs) > 0
                  ? t("deliveryIncident.chip.age", {
                      kind,
                      minutes: incidentAgeMinutes(incident.createdAt, nowMs),
                    })
                  : t("deliveryIncident.chip.ageNow", { kind });
            return (
              <li key={incident.id}>
                <button
                  type="button"
                  className="rd-incident-chip"
                  data-severity={incident.severity}
                  data-unseen={incident.seenAt === null ? "" : undefined}
                  aria-label={
                    stopCode
                      ? t("deliveryIncident.chip.aria", {
                          kind,
                          code: stopCode,
                        })
                      : t("deliveryIncident.chip.ariaRun", { kind })
                  }
                  onPointerDown={emberPointerDown}
                  onClick={() => onOpenIncident(dock.id, incident.id)}
                >
                  <TriangleAlert size={12} aria-hidden="true" />
                  <span>
                    {stopCode ? `${stopCode} · ` : ""}
                    {label}
                  </span>
                  {incident.seenAt === null && (
                    <em>{t("deliveryIncident.chip.unseen")}</em>
                  )}
                </button>
              </li>
            );
          })}
          {goodsBack.map((line) => (
            <li key={`goods:${line.deliveryId}`}>
              <span className="rd-incident-chip" data-kind="goods">
                <CornerUpLeft size={12} aria-hidden="true" />
                <span>
                  {t("deliveryIncident.chip.goodsReturning", {
                    code:
                      dock.stops.find((stop) => stop.id === line.deliveryId)
                        ?.code ?? line.deliveryId,
                  })}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}

      {view === "collect" && (
        <CollectSection
          dock={dock}
          drafts={drafts}
          incidents={runIncidents}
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
 * la. O rascunho sobrevive a troca de pagina na mesma montagem, mas sua
 * chave inclui corrida, versao e resumo: uma base nova nao herda escolhas.
 * Nunca vai para storage, URL ou servidor antes do clique.
 */
function CollectSection({
  dock,
  drafts,
  incidents,
  canCollect,
  apiUnavailable,
  collectState,
  onCollect,
  onConfirmAgain,
  onOpenReceipt,
}: {
  dock: DockRun;
  drafts: DockDraftStore;
  /** As ocorrencias ativas desta corrida (o tipo na pergunta da volta). */
  incidents: readonly DeliveryIncidentBrief[];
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
  const draftKey = collectDraftKey(dock);
  const gestureKey = collectGestureKey(dock.id);
  const [resolutions, setResolutions] = useDockDraft<
    Record<string, StopResolution | undefined>
  >(drafts, draftKey, "resolutions", () => ({}));
  const [tenderedText, setTenderedText] = useDockDraft<Record<string, string>>(
    drafts,
    draftKey,
    "tenderedText",
    () => ({}),
  );
  const [differenceOpen, setDifferenceOpen] = useDockDraft(
    drafts,
    draftKey,
    "differenceOpen",
    false,
  );
  const [receivedText, setReceivedText] = useDockDraft(
    drafts,
    draftKey,
    "receivedText",
    "",
  );
  const [differenceNote, setDifferenceNote] = useDockDraft(
    drafts,
    draftKey,
    "differenceNote",
    "",
  );
  const codeOf = (deliveryId: string) =>
    dock.stops.find((stop) => stop.id === deliveryId)?.code ?? deliveryId;
  /*
   * O "RECOLHENDO" ACENDE NO RENDER DO TOQUE (V3-PER01). `collectState` e da
   * pagina: marcar "collecting" la e disparar o `mutate` re-renderizava a
   * Central antes do quadro. `sending` e so deste cartao; `onCollect` (o
   * mesmo gesto: corpo, versao e chave de sempre) e o fim de `sending` saem
   * juntos depois da pintura (`afterPaint`), num render so — e dali em
   * diante o "collecting" da pagina segura (e desabilita) o botao.
   *
   * No render do toque o botao fica `aria-busy` (o CSS apaga), e nao
   * `disabled`: desabilitar o botao que tem o foco faz o Chromium tirar o
   * foco e recalcular estilo e layout DENTRO do toque (medido por trace). O
   * toque duplo morre na guarda de `submit`, que le `busy`.
   */
  const [sending, setSending] = useDockDraft(
    drafts,
    gestureKey,
    "sending",
    false,
  );
  const pageBusy =
    collectState.status === "collecting" ||
    collectState.status === "confirming";
  const busy = sending || pageBusy;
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
  /*
   * AS PARADAS PRESAS NA RUA POR OCORRENCIA (Entregas V3 4.8): a pergunta
   * "a mercadoria voltou?" mora aqui, no mesmo gesto do Recolher. Marcada, a
   * parada volta para a fila no servidor e o dinheiro dela sai do esperado
   * (`incidentOpen[].cashCents`); a forma de pagamento dela deixa de ser
   * pergunta.
   */
  const goodsIds = summary ? goodsPendingIds(summary) : [];
  const goodsBack = (deliveryId: string) =>
    resolutions[deliveryId]?.outcome === "GOODS_RETURNED";
  const onlyGoodsPending =
    goodsIds.some((id) => !goodsBack(id)) &&
    (summary?.unknown ?? []).every((entry) =>
      goodsIds.includes(entry.deliveryId),
    );

  let label: string | null = null;
  let disabled = pageBusy || apiUnavailable || !differenceReady;
  if (sending || collectState.status === "collecting")
    label = t("delivery.collect.collecting");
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
      label = onlyGoodsPending
        ? t("deliveryIncident.collect.ctaGoods")
        : t("delivery.collect.ctaResolve");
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
    if (
      !summary ||
      busy ||
      disabled ||
      drafts.read(gestureKey, "sending", false)
    )
      return;
    const body = buildCollectBody({
      summary,
      resolutions,
      difference:
        differenceOpen && receivedResult?.ok
          ? {
              receivedCashCents: receivedResult.cents,
              note: differenceNote.trim(),
            }
          : null,
    });
    setSending(true);
    afterPaint(() => {
      try {
        // Page changes keep the gesture; changed authority/session cancels it.
        if (!drafts.isRetained(draftKey) || !drafts.isRetained(gestureKey))
          return;
        onCollect(dock, body);
      } finally {
        setSending(false);
      }
    });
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
            ? pendingReasonOf(t, collectState.reason)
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
                {(summary.custodyCents ?? 0) > 0
                  ? t("deliveryIncident.collect.composition", {
                      sales: formatCurrency(summary.cashSalesCents),
                      fund: formatCurrency(summary.changeFundCents),
                      custody: formatCurrency(summary.custodyCents ?? 0),
                    })
                  : t("delivery.collect.composition", {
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
          {/*
            AS LINHAS DA PORTA E DA MERCADORIA (Entregas V3 4.4/4.5, na tela
            no 4.8), todas do servidor: a custodia (dinheiro que a conta nao
            deve mais — nunca venda), o recebido em parte, o sem pagamento e
            a mercadoria que volta para a fila.
          */}
          {(summary.custody ?? []).length > 0 && (
            <div data-line="custody">
              <dt>{t("deliveryIncident.collect.custody")}</dt>
              <dd>
                <ul className="rd-collect-list">
                  {(summary.custody ?? []).map((line) => (
                    <li key={`custody:${line.deliveryId}`}>
                      <span>{codeOf(line.deliveryId)}</span>
                      <b>{formatCurrency(line.amountCents)}</b>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
          {(summary.partial ?? []).length > 0 && (
            <div data-line="partial">
              <dt>{t("deliveryIncident.collect.partial")}</dt>
              <dd>
                <ul className="rd-collect-list">
                  {(summary.partial ?? []).map((line) => (
                    <li key={`partial:${line.deliveryId}`}>
                      <span>{codeOf(line.deliveryId)}</span>
                      <span>
                        {t("deliveryIncident.collect.partialLine", {
                          received: formatCurrency(line.receivedCents),
                          open: formatCurrency(line.openCents),
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
          {(summary.notReceived ?? []).length > 0 && (
            <div data-line="notReceived">
              <dt>{t("deliveryIncident.collect.notReceived")}</dt>
              <dd>
                <ul className="rd-collect-list">
                  {(summary.notReceived ?? []).map((line) => (
                    <li key={`notReceived:${line.deliveryId}`}>
                      <span>{codeOf(line.deliveryId)}</span>
                      <span>
                        {t("deliveryIncident.collect.notReceivedLine", {
                          amount: formatCurrency(line.openCents),
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}
          {(summary.goodsToReturn ?? []).length > 0 && (
            <div data-line="goods">
              <dt>{t("deliveryIncident.collect.goods")}</dt>
              <dd>
                <ul className="rd-collect-list">
                  {(summary.goodsToReturn ?? []).map((line) => (
                    <li key={`goods:${line.deliveryId}`}>
                      <CornerUpLeft size={13} aria-hidden="true" />
                      <span>{codeOf(line.deliveryId)}</span>
                      <span>{t("deliveryIncident.collect.goodsLine")}</span>
                    </li>
                  ))}
                </ul>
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
          {goodsIds.map((deliveryId) => {
            const code = codeOf(deliveryId);
            const kind = incidents.find(
              (incident) => incident.deliveryId === deliveryId,
            )?.kind;
            const line = (summary.incidentOpen ?? []).find(
              (entry) => entry.deliveryId === deliveryId,
            );
            const pressed = goodsBack(deliveryId);
            return (
              <fieldset
                key={`goods:${deliveryId}`}
                className="rd-collect-goods"
                data-delivery-id={deliveryId}
              >
                <legend>
                  {kind
                    ? t("deliveryIncident.collect.goodsQuestion", {
                        code,
                        kind: t(`deliveryIncident.kind.${kind}`, {
                          defaultValue: kind,
                        }),
                      })
                    : t("deliveryIncident.collect.goodsQuestionUnknown", {
                        code,
                      })}
                </legend>
                <button
                  type="button"
                  className="rd-btn rd-collect-goods-toggle"
                  aria-pressed={pressed}
                  disabled={busy}
                  onPointerDown={emberPointerDown}
                  onClick={() =>
                    setResolutions((current) => ({
                      ...current,
                      [deliveryId]: pressed
                        ? undefined
                        : { outcome: "GOODS_RETURNED" },
                    }))
                  }
                >
                  <CornerUpLeft size={14} aria-hidden="true" />
                  {t("deliveryIncident.collect.goodsReturned")}
                </button>
                <small>{t("deliveryIncident.collect.goodsHint")}</small>
                {line && line.cashCents > 0 && (
                  <strong className="rd-collect-goods-amount">
                    {t("deliveryIncident.collect.goodsLeaves", {
                      amount: formatCurrency(line.cashCents),
                    })}
                  </strong>
                )}
              </fieldset>
            );
          })}
          {summary.unknown.some(
            (entry) => !goodsIds.includes(entry.deliveryId),
          ) && (
            <p className="rd-collect-hint">
              {t("delivery.collect.resolveHint")}
            </p>
          )}
          {summary.unknown.map((entry) => {
            // A parada presa por ocorrencia nao pede forma de pagamento: ou a
            // mercadoria voltou (e nao ha o que cobrar), ou ela segue na rua.
            if (goodsIds.includes(entry.deliveryId)) return null;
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
              ref={holdFocusInCard}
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
