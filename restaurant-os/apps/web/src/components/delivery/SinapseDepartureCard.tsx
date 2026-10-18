import "./substrate.css";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Bike, ChevronDown, Timer } from "lucide-react";
import "../brain/sinapse-mark.css";
import { memo, useEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type SinapseDecisionActionBody,
  type SinapseDeparturesDto,
} from "../../lib/api";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import { withLocalePart } from "../../i18n";
import { releaseCapabilityQueryPolicy } from "../../lib/effective-feature-flags";
import { emberPointerDown } from "../../ui/press-ember";
import { formatTime } from "../../ui/formatters";
import {
  OVERRIDE_REASONS,
  departureCard,
  departureState,
  lateMinutes,
  matrixSourceKey,
  missingReasonKey,
  missingStopsKey,
  newerDepartures,
  overrideReasonKey,
  qualityKey,
  reasonCatalogKey,
  waitingItemKey,
  type DepartureReason,
  type DepartureSnapshot,
  type OverrideReason,
} from "./sinapse-departures";

/**
 * O CARTAO "SAIR AGORA COM X · N PEDIDOS" (26/09/2026) — a Sinapse na vista
 * "Saidas" da doca.
 *
 * O QUE ELE E: a sugestao de saida que o servidor calculou, com a verdade
 * sobre a conta (fonte da matriz, paradas sem prontidao, o que faltou) sempre
 * a vista, a expansao "Ver plano" com as paradas em ordem, e as acoes:
 *  - "Despachar esta corrida" (8.7, PD1), SO quando o servidor disse que a
 *    sugestao e aplicavel: abre, no toque, a confirmacao (um chunk proprio,
 *    `SinapseDispatchDialog`), e e ELA que aplica a corrida inteira pelo
 *    comando canonico do despacho — ou nada;
 *  - "Ver na fila" quando nao e aplicavel: so leva a doca ao primeiro cartao
 *    sugerido. Nao grava nada (o ACCEPTED sozinho nao prova aplicacao, e o
 *    cartao novo nao o chama; a rota antiga continua para clientes antigos);
 *  - "Agora nao" (motivo -> OVERRIDDEN; fechar sem motivo -> IGNORED).
 *
 * O QUE ELE NAO FAZ: nao existe em OBSERVE (nem placeholder), nao mostra
 * sugestao expirada como atual, nao esconde `missing`/`dataQuality`, nao chama
 * qualidade desconhecida de "ok", nao reordena nada e nunca atribui parada a
 * parada no navegador.
 *
 * POR QUE CHEGA POR import(): a rota /app/delivery esta a 2 KiB do teto de
 * script. A vista "Saidas" e a vista de casa, mas o cartao so existe em
 * ASSIST — e mesmo la nada dele precisa viajar no fecho estatico da rota.
 *
 * POLLING: o proprio ritmo do instantaneo do mapa. Cada refetch da doca
 * (`snapshotUpdatedAt`) invalida `["delivery", "sinapse"]`, e ha um intervalo
 * proprio de 30 s como retaguarda. Os eventos realtime `delivery.updated` /
 * `delivery.run.updated` ja refazem o instantaneo, entao chegam aqui por ele.
 */

const SINAPSE_QUERY_KEY = ["delivery", "sinapse"] as const;
const REFETCH_MS = 30_000;
/*
 * A CONFIRMACAO DE "DESPACHAR ESTA CORRIDA" (8.7) chega por `import()` no
 * toque, com a parte `sinapseDispatch` do catalogo. O cartao guarda o
 * componente no estado: uma falha do chunk vira a frase do cartao e nao sobe
 * ate a fronteira da aplicacao.
 */
type DispatchPanel =
  typeof import("./SinapseDispatchDialog").SinapseDispatchDialog;
const loadDispatchPanel = withLocalePart("sinapseDispatch", () =>
  import("./SinapseDispatchDialog").then(
    (module) => module.SinapseDispatchDialog,
  ),
);
/*
 * O TETO DO `setTimeout`: acima de 2^31-1 ms o navegador dispara na hora, e
 * um `expiresAt` distante viraria um laco de invalidacoes. O relogio do
 * cartao acorda no teto e reavalia — nunca antes do vencimento real.
 */
const MAX_TIMEOUT_MS = 2_147_000_000;

type SinapseDepartureCardProps = {
  token: string;
  snapshot: DepartureSnapshot | null;
  /** `dataUpdatedAt` da consulta do instantaneo: o ritmo que o cartao segue. */
  snapshotUpdatedAt: number;
  /**
   * "Ver na fila": a doca leva o foco ao primeiro cartao sugerido. Nao grava
   * nada; o entregador e as paradas vao juntos para quem um dia precisar.
   */
  onPrepare: (courierId: string | null, stopIds: string[]) => void;
  /**
   * O PORTO DO FOCO: quando a decisao e registrada o cartao SOME, e se o foco
   * estava num botao dele ele cairia no `body` — o teclado perderia o lugar.
   * A doca aponta um elemento estavel dela (a aba da vista) e o foco vai
   * para la; sem prop, nada e feito (o cartao nao conhece a doca).
   */
  returnFocusTo?: RefObject<HTMLElement | null>;
};

export const SinapseDepartureCard = memo(function SinapseDepartureCard({
  token,
  snapshot,
  snapshotUpdatedAt,
  onPrepare,
  returnFocusTo,
}: SinapseDepartureCardProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  /*
   * A CAPACIDADE DE ENTREGAS DA RELEASE decide se a doca pergunta a Sinapse.
   * `unavailable` e o servidor DIZENDO que o modulo de entregas esta off nesta
   * release — sem ele nao ha corrida para sugerir e a rota nao existe; a
   * consulta nem sai. Mapa de capacidades antigo ou desconhecido = `mount`
   * (a mesma regra do link do entregador em RoutesDeliveries).
   */
  const policy = releaseCapabilityQueryPolicy(
    useEffectiveFeatureFlags(),
    "DELIVERY_ENABLED",
  );
  const query = useQuery({
    queryKey: [...SINAPSE_QUERY_KEY, "departures"],
    // P16 (27/09/2026): a resposta calculada ANTES da que esta na tela nao a
    // substitui (`newerDepartures`, por `computedAt`). O cache e lido DEPOIS
    // do await: o que vale e o que ele tem na chegada.
    queryFn: async ({ signal, queryKey }) => {
      const arrived = await api.sinapseDepartures(token, { signal });
      return newerDepartures(
        queryClient.getQueryData<SinapseDeparturesDto>(queryKey),
        arrived,
      );
    },
    enabled: Boolean(token) && policy === "mount",
    refetchInterval: REFETCH_MS,
    placeholderData: keepPreviousData,
  });

  // O ritmo do instantaneo: cada refetch da doca (depois do primeiro) puxa a
  // sugestao junto. O primeiro valor nao invalida — a consulta ja esta saindo.
  const lastSnapshotAt = useRef(snapshotUpdatedAt);
  useEffect(() => {
    if (snapshotUpdatedAt === lastSnapshotAt.current) return;
    lastSnapshotAt.current = snapshotUpdatedAt;
    void queryClient.invalidateQueries({ queryKey: SINAPSE_QUERY_KEY });
  }, [snapshotUpdatedAt, queryClient]);

  // O relogio do cartao so anda quando o plano vence: um unico timeout ate
  // `expiresAt`, que redesenha (o plano vira "expirado") e pede o proximo.
  const [nowMs, setNowMs] = useState(() => Date.now());
  const expiresAt = query.data?.expiresAt ?? null;
  useEffect(() => {
    if (!expiresAt) return;
    const expiresMs = Date.parse(expiresAt);
    // Prazo ilegivel ja e "vencido" em `departureState`: nao ha o que esperar.
    if (!Number.isFinite(expiresMs)) return;
    const delay = Math.min(
      Math.max(0, expiresMs - Date.now()) + 50,
      MAX_TIMEOUT_MS,
    );
    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
      void queryClient.invalidateQueries({ queryKey: SINAPSE_QUERY_KEY });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [expiresAt, queryClient]);

  // A decisao que o operador JA respondeu nesta sessao nao volta a aparecer
  // enquanto o servidor nao mandar uma nova.
  const [answeredDecisionId, setAnsweredDecisionId] = useState<string | null>(
    null,
  );
  const [reasonsOpen, setReasonsOpen] = useState(false);
  const rootRef = useRef<HTMLElement | null>(null);
  const notNowRef = useRef<HTMLButtonElement | null>(null);
  const firstReasonRef = useRef<HTMLButtonElement | null>(null);
  /*
   * "AGORA NAO" SO EXISTE COM O SELETOR FECHADO: ao fechar, o botao ainda nao
   * esta na arvore quando o clique/Escape roda, entao o foco e devolvido no
   * efeito seguinte, depois de ele voltar — nunca num `ref` ainda nulo.
   */
  const focusNotNowPending = useRef(false);
  useEffect(() => {
    if (reasonsOpen) {
      firstReasonRef.current?.focus();
      return;
    }
    if (focusNotNowPending.current) {
      focusNotNowPending.current = false;
      notNowRef.current?.focus();
    }
  }, [reasonsOpen]);

  /*
   * O CARTAO VAI SUMIR (resposta gravada, corrida despachada, sugestao que
   * mudou): se o foco esta nele — ou ja caiu no `body`, porque o seletor
   * fechou sobre um botao desabilitado em voo — vai para o porto da doca. Se
   * o operador ja esta noutro lugar, nada e roubado.
   */
  const settleDecision = (decisionId: string) => {
    const active = document.activeElement;
    const lost = active === null || active === document.body;
    if (
      returnFocusTo?.current &&
      (lost ||
        (active instanceof HTMLElement && rootRef.current?.contains(active)))
    ) {
      returnFocusTo.current.focus({ preventScroll: true });
    }
    setAnsweredDecisionId(decisionId);
    setReasonsOpen(false);
    void queryClient.invalidateQueries({ queryKey: SINAPSE_QUERY_KEY });
  };

  const decision = useMutation({
    mutationFn: (value: {
      decisionId: string;
      body: SinapseDecisionActionBody;
    }) => api.sinapseDecisionAction(token, value.decisionId, value.body),
    onSuccess: (_result, value) => settleDecision(value.decisionId),
  });

  /*
   * "DESPACHAR ESTA CORRIDA" (8.7): o painel de confirmacao, buscado no
   * toque. `dispatchFor` e a decisao para a qual ele esta aberto: uma decisao
   * nova (o servidor trocou a sugestao) fecha o painel sozinha.
   */
  const [DispatchView, setDispatchView] = useState<DispatchPanel | null>(null);
  const [dispatchFor, setDispatchFor] = useState<string | null>(null);
  const [dispatchLoad, setDispatchLoad] = useState<
    "idle" | "loading" | "failed"
  >("idle");
  const dispatchButtonRef = useRef<HTMLButtonElement | null>(null);
  const focusDispatchPending = useRef(false);
  useEffect(() => {
    if (dispatchFor !== null || !focusDispatchPending.current) return;
    focusDispatchPending.current = false;
    dispatchButtonRef.current?.focus();
  }, [dispatchFor]);

  const data: SinapseDeparturesDto | null = query.data ?? null;

  // Entregas desligadas na release, ou capacidades ainda carregando: silencio.
  if (policy !== "mount") return null;

  // SEM DADO E CARREGANDO: nada. Nao ha placeholder para uma coisa que pode
  // nao existir (OBSERVE). SEM DADO E COM FALHA: o erro e a saida.
  if (!data) {
    if (query.isError) {
      return (
        <div className="rd-sinapse rd-sinapse-error" role="status">
          <p>{t("delivery.sinapse.loadError")}</p>
          <button
            type="button"
            className="rd-btn"
            disabled={query.isFetching}
            onPointerDown={emberPointerDown}
            onClick={() => void query.refetch()}
          >
            {t("delivery.sinapse.retry")}
          </button>
        </div>
      );
    }
    return null;
  }

  const state = departureState(data, nowMs);
  if (state === "hidden") return null;
  if (state === "expired") {
    return (
      <p className="rd-sinapse rd-sinapse-expired" role="status">
        {t("delivery.sinapse.expired")}
      </p>
    );
  }
  const card = departureCard(data, snapshot, nowMs);
  if (!card) return null;
  if (card.decisionId !== null && card.decisionId === answeredDecisionId) {
    return null;
  }

  const courier = card.courierName ?? t("delivery.sinapse.courierFallback");
  const title =
    card.kind === "NO_COURIER"
      ? t("delivery.sinapse.noCourier")
      : card.kind === "WAIT_FOR_READY"
        ? card.departAt
          ? t("delivery.sinapse.departAt", {
              courier,
              count: card.stopCount,
              time: formatTime(card.departAt),
            })
          : t("delivery.sinapse.departWhenReady", {
              courier,
              count: card.stopCount,
            })
        : t("delivery.sinapse.departNow", { courier, count: card.stopCount });

  const dataParts: string[] = [];
  if (card.dataQuality) {
    dataParts.push(t(matrixSourceKey(card.dataQuality.matrixSource)));
    // 8.6: tempos do roteirizador sao de CARRO; buscando, a matriz e estimada.
    if ((card.dataQuality.providerArcs ?? 0) > 0) {
      dataParts.push(t("delivery.sinapse.matrixProfile"));
    }
    if (card.dataQuality.providerPending) {
      dataParts.push(t("delivery.sinapse.matrixPending"));
    }
    dataParts.push(
      t("delivery.sinapse.withoutReadyAt", {
        count: card.dataQuality.stopsWithoutReadyAt,
      }),
    );
    if (card.dataQuality.stopsWithoutPromise > 0) {
      dataParts.push(
        t("delivery.sinapse.withoutPromise", {
          count: card.dataQuality.stopsWithoutPromise,
        }),
      );
    }
    if (card.dataQuality.missingArcs > 0) {
      dataParts.push(
        t("delivery.sinapse.missingArcs", {
          count: card.dataQuality.missingArcs,
        }),
      );
    }
  } else {
    dataParts.push(t("delivery.sinapse.noPlanData"));
  }
  if (card.planStatus && card.planStatus !== "FEASIBLE") {
    dataParts.push(t(`delivery.sinapse.planStatus.${card.planStatus}`));
  }

  // O erro de gravar a resposta e DESTA decisao: uma decisao nova o apaga.
  const failedHere =
    decision.isError && decision.variables?.decisionId === card.decisionId;
  const canAct = card.decisionId !== null && !decision.isPending;
  const act = (body: SinapseDecisionActionBody) => {
    if (card.decisionId === null || decision.isPending) return;
    decision.mutate({ decisionId: card.decisionId, body });
  };
  const dispatchOpen =
    DispatchView !== null &&
    dispatchFor !== null &&
    dispatchFor === card.decisionId;
  const openDispatch = () => {
    const decisionId = card.decisionId;
    if (decisionId === null || dispatchLoad === "loading") return;
    if (DispatchView) {
      setDispatchFor(decisionId);
      return;
    }
    setDispatchLoad("loading");
    loadDispatchPanel().then(
      (View) => {
        setDispatchView(() => View);
        setDispatchFor(decisionId);
        setDispatchLoad("idle");
      },
      () => setDispatchLoad("failed"),
    );
  };
  const closeDispatch = (
    decisionId: string,
    outcome: "dispatched" | "cancelled" | "refresh",
  ) => {
    if (outcome === "cancelled") {
      focusDispatchPending.current = true;
      setDispatchFor(null);
      return;
    }
    setDispatchFor(null);
    settleDecision(decisionId);
  };
  const deliveryCode = (id: string) =>
    snapshot?.deliveries.find((delivery) => delivery.id === id)?.code ??
    t("delivery.sinapse.stopFallback");
  /*
   * OS MOTIVOS NA LINGUA DA TELA (R2-B6): com codigo, a frase e do catalogo —
   * nome e codigo do pedido do instantaneo, hora no fuso da filial, plural
   * pela contagem. Sem codigo (servidor antigo) ou com um codigo que esta
   * tela nao conhece, o texto do servidor, como sempre foi.
   */
  const stopCodeText = (code: string | null) =>
    code ?? t("delivery.sinapse.stopFallback");
  const reasonText = (reason: DepartureReason) =>
    t(
      reasonCatalogKey(reason),
      {
        code: stopCodeText(reason.stopCode),
        courier: reason.courierName ?? t("delivery.sinapse.courierFallback"),
        time: reason.at ? formatTime(reason.at) : "",
        count: reason.count ?? undefined,
        units: reason.units ?? undefined,
        limit: reason.limit ?? undefined,
        maxStops: reason.maxStops ?? undefined,
        minutes: reason.minutesAfterReady ?? undefined,
        limitMinutes: reason.limitMinutes ?? undefined,
        other: stopCodeText(reason.otherStopCode),
        tags: reason.tags ?? undefined,
        from:
          reason.from === "origin"
            ? t("delivery.sinapse.reasonCode.store")
            : stopCodeText(reason.from?.stopCode ?? null),
      },
    );
  // `missing` nunca e filtrado: so as tres contagens de paradas fora da conta
  // ganham frase; o resto segue como o servidor mandou.
  const missingText = card.missing.map((entry) => {
    const counted = missingStopsKey(entry);
    if (counted) return t(counted.key, { count: counted.count });
    const reason = missingReasonKey(entry);
    return reason ? t(reason) : entry;
  });
  const reasons = card.reasonCodes
    ? card.reasonCodes.map(reasonText)
    : card.reasons;
  const closeReasons = () => {
    focusNotNowPending.current = true;
    setReasonsOpen(false);
  };
  const Icon = card.kind === "WAIT_FOR_READY" ? Timer : Bike;

  return (
    <article
      ref={rootRef}
      className={`rd-sinapse${query.isFetching ? " is-refreshing" : ""}`}
      data-kind={card.kind}
      aria-busy={query.isFetching || undefined}
      aria-label={t("delivery.sinapse.aria")}
    >
      <header className="rd-sinapse-head">
        <span className="rd-sinapse-eyebrow">
          <span className="ros-sinapse-mark" aria-hidden="true" />
          {t("delivery.sinapse.eyebrow")}
        </span>
        <h3 className="rd-sinapse-title">
          <Icon size={16} aria-hidden="true" />
          <span>{title}</span>
        </h3>
      </header>

      {/* A VERDADE SOBRE A CONTA, sempre: fonte da matriz e contagens. */}
      {/* A carga da corrida sugerida contra o limite do entregador, com a
          unidade (8.4): "itens (aprox.)" e soma de quantidades, nao volume. */}
      {card.capacity && (
        <p className="rd-sinapse-data">
          {t("delivery.sinapse.capacityLine", {
            load: card.capacity.load,
            limit: card.capacity.limit,
            stops: card.capacity.stops,
            maxStops: card.capacity.maxStops,
          })}
        </p>
      )}
      <p className="rd-sinapse-data">{dataParts.join(" · ")}</p>
      {missingText.length > 0 && (
        <p className="rd-sinapse-missing">
          {t("delivery.sinapse.missing", { list: missingText.join(", ") })}
        </p>
      )}

      {card.kind === "WAIT_FOR_READY" && card.waitingFor.length > 0 && (
        <div className="rd-sinapse-waiting">
          <span>{t("delivery.sinapse.waitingTitle")}</span>
          <ul>
            {card.waitingFor.map((stop) => (
              <li key={stop.id}>
                {t(waitingItemKey(stop), {
                  code: stop.code ?? t("delivery.sinapse.stopFallback"),
                  time: stop.readyAt ? formatTime(stop.readyAt) : "",
                })}
              </li>
            ))}
          </ul>
        </div>
      )}

      {reasons.length > 0 && (
        <ul className="rd-sinapse-reasons">
          {reasons.map((reason, index) => (
            <li key={`${index}:${reason}`}>{reason}</li>
          ))}
        </ul>
      )}

      {/* "VER PLANO": as paradas em ordem com chegada e atraso previstos.
          Alternativas do plano nao entram nesta release. */}
      {card.stops.length > 0 && (
        <details className="rd-sinapse-plan">
          <summary className="rd-btn">
            <ChevronDown size={14} aria-hidden="true" />
            {t("delivery.sinapse.viewPlan")}
          </summary>
          <ol className="rd-sinapse-stops">
            {card.stops.map((stop, index) => {
              const late = lateMinutes(stop.lateSec);
              return (
                <li key={stop.id} data-quality={stop.quality}>
                  <strong>
                    {t("delivery.sinapse.planStop", {
                      index: index + 1,
                      code: stop.code ?? t("delivery.sinapse.stopFallback"),
                      customer:
                        stop.customerName ??
                        t("delivery.sinapse.customerFallback"),
                    })}
                  </strong>
                  <span>
                    {stop.arriveAt
                      ? t("delivery.sinapse.planArrive", {
                          time: formatTime(stop.arriveAt),
                        })
                      : t("delivery.sinapse.planArriveUnknown")}
                    {" · "}
                    {stop.lateSec === null
                      ? t("delivery.sinapse.planLateUnknown")
                      : late > 0
                        ? t("delivery.sinapse.planLate", { minutes: late })
                        : t("delivery.sinapse.planOnTime")}
                  </span>
                  <em
                    className="rd-sinapse-quality"
                    data-quality={stop.quality}
                  >
                    {t("delivery.sinapse.qualityLabel", {
                      quality: t(qualityKey(stop.quality)),
                    })}
                    {stop.qualityLimitMinutes !== null && (
                      <>
                        {" · "}
                        {stop.minutesAfterReady !== null
                          ? t("delivery.sinapse.qualityLimit", {
                              limit: stop.qualityLimitMinutes,
                              minutes: stop.minutesAfterReady,
                            })
                          : t("delivery.sinapse.qualityLimitNoTime", {
                              limit: stop.qualityLimitMinutes,
                            })}
                      </>
                    )}
                  </em>
                </li>
              );
            })}
          </ol>
        </details>
      )}

      {card.decisionId !== null && dispatchOpen && DispatchView && (
        <DispatchView
          token={token}
          approved={card}
          courierName={courier}
          stops={card.approvedStopIds.map((id) => {
            const stop = card.stops.find((item) => item.id === id);
            return {
              id,
              code: stop?.code ?? t("delivery.sinapse.stopFallback"),
              customer:
                stop?.customerName ?? t("delivery.sinapse.customerFallback"),
            };
          })}
          capacity={card.capacity}
          stopCode={deliveryCode}
          onClose={(outcome) =>
            closeDispatch(card.decisionId as string, outcome)
          }
        />
      )}
      {card.decisionId !== null && !dispatchOpen && (
        <div className="rd-sinapse-actions">
          {!reasonsOpen && card.applicable && (
            <button
              ref={dispatchButtonRef}
              type="button"
              className="rd-btn rd-btn-primary"
              disabled={!canAct || dispatchLoad === "loading"}
              aria-busy={dispatchLoad === "loading" || undefined}
              onPointerDown={emberPointerDown}
              onClick={openDispatch}
            >
              {t("delivery.sinapse.dispatchRun")}
            </button>
          )}
          {!reasonsOpen && !card.applicable && card.kind !== "NO_COURIER" && (
            <button
              type="button"
              className="rd-btn rd-btn-primary"
              onPointerDown={emberPointerDown}
              onClick={() =>
                onPrepare(
                  card.courierId,
                  card.stops.map((stop) => stop.id),
                )
              }
            >
              {t("delivery.sinapse.viewInQueue")}
            </button>
          )}
          {!reasonsOpen && (
            <button
              ref={notNowRef}
              type="button"
              className="rd-btn"
              disabled={!canAct}
              onPointerDown={emberPointerDown}
              onClick={() => setReasonsOpen(true)}
            >
              {t("delivery.sinapse.notNow")}
            </button>
          )}
          {reasonsOpen && (
            <div
              className="rd-sinapse-reason-picker"
              role="group"
              aria-label={t("delivery.sinapse.reasonTitle")}
              onKeyDown={(event) => {
                // ESCAPE SO FECHA O SELETOR e devolve o foco a "Agora nao".
                // Nao grava nada: IGNORED e uma decisao, e decisao so por
                // botao ("Fechar sem motivo"). Desistir de escolher um motivo
                // nao e dispensar a sugestao.
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  closeReasons();
                }
              }}
            >
              <span className="rd-sinapse-reason-title">
                {t("delivery.sinapse.reasonTitle")}
              </span>
              <div className="rd-sinapse-reason-chips">
                {OVERRIDE_REASONS.map((reason: OverrideReason, index) => (
                  <button
                    key={reason}
                    ref={index === 0 ? firstReasonRef : undefined}
                    type="button"
                    className="rd-btn"
                    data-reason={reason}
                    disabled={!canAct}
                    onPointerDown={emberPointerDown}
                    onClick={() =>
                      act({ action: "OVERRIDDEN", overrideReason: reason })
                    }
                  >
                    {t(overrideReasonKey(reason))}
                  </button>
                ))}
                {/* Fechar sem motivo = IGNORED: a decisao fica registrada
                    como dispensada, e o cartao some ate a proxima. */}
                <button
                  type="button"
                  className="rd-btn rd-sinapse-close"
                  disabled={!canAct}
                  onPointerDown={emberPointerDown}
                  onClick={() => {
                    act({ action: "IGNORED" });
                    closeReasons();
                  }}
                >
                  {t("delivery.sinapse.closeReasons")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {/* O chunk da confirmacao nao chegou: a frase, e o botao continua. */}
      {dispatchLoad === "failed" && !dispatchOpen && (
        <p className="rd-sinapse-action-error" role="alert">
          {t("delivery.sinapse.dispatchLoadError")}
        </p>
      )}
      {failedHere && (
        <p className="rd-sinapse-action-error" role="alert">
          {t("delivery.sinapse.actionError")}
        </p>
      )}
    </article>
  );
});
