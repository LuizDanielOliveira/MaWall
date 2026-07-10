/* -------------------------------------------------------------------------- */
/* Salão vivo — visão operacional do "Mapa do salão" (design Claude Design).   */
/* Grade de cards por mesa + zonas (Bar/Cozinha/Caixa/Entrada) + trilho de     */
/* inteligência (insight rotativo, KPIs, prioridades, riscos e atividade).     */
/* 100% dados reais: mesas/sessões/pedidos/conta via floor-intel.              */
/* O editor espacial continua no FloorMapCanvas ("Editar mapa").               */
/* -------------------------------------------------------------------------- */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Banknote,
  BrainCircuit,
  CalendarClock,
  Check,
  ChefHat,
  Clock,
  Edit3,
  Flame,
  LogIn,
  Map as MapIcon,
  Plus,
  Radar,
  RotateCcw,
  ScanLine,
  Users,
  Wine,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  api,
  type AiVerdict,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";
import { usePermissions } from "../../auth/permissions";
import {
  buildFloorCockpit,
  buildSalonInsights,
  expectedStayFromProfile,
  salonKpis,
  tableHeatBy,
  heatModeLabel,
  tableMeta,
  tableRisk,
  tableTurnPrediction,
  EXPECTED_STAY_MIN,
  type FloorCockpitAction,
  type FloorPriority,
  type HeatMode,
  type TableMeta,
} from "../../lib/floor-intel";
import { formatCurrency, formatElapsed } from "../../ui/formatters";
import { useBranchSettingsContext } from "../../app/settings-context";
import { useRealtime } from "../../realtime/RealtimeProvider";
import { salonActivityColor, useSalonActivity } from "./salon-activity";

type SalonViewMode = "operation" | "xray" | "heatmap";

type SalonViewProps = {
  token: string | null;
  tables: RestaurantTable[];
  canEdit: boolean;
  /** `ai.decisionId` presente = abertura veio de uma recomendação do cérebro. */
  onOpenTable: (tableId: string, ai?: { decisionId: string }) => void;
  onEditMap: () => void;
};

/** Item do hero: recomendação do cérebro (briefing) ou insight local (fallback). */
type HeroItem = {
  id: string;
  text: string;
  cta: string | null;
  tableId: string | null;
  severity: "info" | "warning" | "critical";
  fromAi: boolean;
};

function extractTableRef(evidenceRefs: string[]): string | null {
  const ref = evidenceRefs.find((item) => item.startsWith("table:"));
  return ref ? ref.slice("table:".length) : null;
}

const statusLabel: Record<TableStatus, string> = {
  AVAILABLE: "Livre",
  OCCUPIED: "Ocupada",
  WAITING_SERVICE: "Chamando",
  ORDER_IN_PROGRESS: "Em preparo",
  WAITING_PAYMENT: "Pagamento",
  DIRTY: "Suja",
  BLOCKED: "Bloqueada",
};

const statusToneVar: Record<TableStatus, string> = {
  AVAILABLE: "var(--st-available)",
  OCCUPIED: "var(--st-occupied)",
  WAITING_SERVICE: "var(--st-service)",
  ORDER_IN_PROGRESS: "var(--st-progress)",
  WAITING_PAYMENT: "var(--st-payment)",
  DIRTY: "var(--st-dirty)",
  BLOCKED: "var(--st-blocked)",
};

const priorityDotColor: Record<FloorPriority, string> = {
  high: "var(--danger)",
  medium: "var(--warning)",
  low: "var(--muted)",
};

const INSIGHT_ROTATION_MS = 4800;

export function SalonView({
  token,
  tables,
  canEdit,
  onOpenTable,
  onEditMap,
}: SalonViewProps) {
  const { settings: branchSettings } = useBranchSettingsContext();
  const { can } = usePermissions();
  const { connected: realtimeActive } = useRealtime();
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<SalonViewMode>("operation");
  const [heatMode, setHeatMode] = useState<HeatMode>("consumo");
  const [insightIdx, setInsightIdx] = useState(0);
  const [verdictByDecision, setVerdictByDecision] = useState<Record<string, AiVerdict>>({});

  // Cérebro operacional: mesmo queryKey da aba IA → decisão compartilhada,
  // sem duplicar chamadas ao Claude nem inflar o AiDecisionLog.
  const canUseAi = can("report.view");
  const briefingQuery = useQuery({
    queryKey: ["assistant", "briefing"],
    queryFn: () => api.assistantBriefing(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 45_000,
    // Passo 1: dirigido por evento (realtime-query-router invalida ["assistant"]);
    // o intervalo é só heartbeat lento, e o backend dedupa a decisão por hash.
    refetchInterval: realtimeActive ? 2 * 60_000 : 45_000,
  });
  const learningQuery = useQuery({
    queryKey: ["ai-learning"],
    queryFn: () => api.assistantLearning(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 60_000,
  });
  const evalQuery = useQuery({
    queryKey: ["assistant", "eval"],
    queryFn: () => api.assistantEval(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 60_000,
  });

  // Memória temporal (Fase 8-A): perfil aprendido + previsão de ocupação.
  const profileQuery = useQuery({
    queryKey: ["brain", "profile"],
    queryFn: () => api.brainProfile(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 5 * 60_000,
  });
  const forecastQuery = useQuery({
    queryKey: ["brain", "forecast"],
    queryFn: () => api.brainForecast(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  const operatingProfile = profileQuery.data ?? null;
  const occupancyForecast = forecastQuery.data ?? null;

  // Ações com um clique (Fase 8-C): recomendações executáveis do catálogo.
  const recommendationsQuery = useQuery({
    queryKey: ["assistant", "recommendations"],
    queryFn: () => api.assistantRecommendations(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 20_000,
    refetchInterval: 60_000,
  });
  const actionRecommendations = recommendationsQuery.data ?? [];

  const actionPermission: Record<string, string> = {
    "table.request_bill": "bill.request_payment",
    "table.mark_clean": "table.manage",
  };

  const applyMutation = useMutation({
    mutationFn: (id: string) => api.applyAssistantRecommendation(token as string, id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["tables"] });
      queryClient.invalidateQueries({ queryKey: ["bills"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });
  const dismissMutation = useMutation({
    mutationFn: (id: string) =>
      api.dismissAssistantRecommendation(token as string, id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });
  const actionBusy = applyMutation.isPending || dismissMutation.isPending;

  // Permanência esperada da mesa: mediana APRENDIDA do bucket (dia×hora×grupo);
  // sem perfil/amostra, cai no baseline fixo.
  const expectedStayFor = useCallback(
    (table: RestaurantTable, meta: TableMeta) => {
      const session = table.sessions?.[0];
      if (!session) return null;
      return expectedStayFromProfile(
        operatingProfile,
        new Date(session.openedAt),
        meta.partySize || table.capacity,
      );
    },
    [operatingProfile],
  );

  const briefing = canUseAi ? (briefingQuery.data ?? null) : null;
  const decisionId = briefing?.decisionId ?? null;
  const givenVerdict = decisionId ? verdictByDecision[decisionId] : undefined;

  const feedbackMutation = useMutation({
    mutationFn: (input: {
      decisionLogId: string;
      verdict: AiVerdict;
      statementRef?: string;
    }) => api.assistantFeedback(token as string, input),
    onSuccess: (_data, input) => {
      setVerdictByDecision((prev) => ({ ...prev, [input.decisionLogId]: input.verdict }));
      queryClient.invalidateQueries({ queryKey: ["assistant", "eval"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });

  // Relógio de 30s: mantém tempos ("2h13") vivos mesmo sem evento novo.
  const [, setClockTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setClockTick((tick) => tick + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const id = window.setInterval(
      () => setInsightIdx((current) => current + 1),
      INSIGHT_ROTATION_MS,
    );
    return () => window.clearInterval(id);
  }, []);

  const activeMapQuery = useQuery({
    queryKey: ["floor-map", "active"],
    queryFn: () => api.activeFloorMap(token as string),
    enabled: Boolean(token),
    retry: false,
  });
  const layoutName = activeMapQuery.data?.name ?? "Layout principal";

  const sortedTables = useMemo(
    () =>
      tables
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code)),
    [tables],
  );

  const rows = useMemo(
    () =>
      sortedTables.map((table) => {
        const meta = tableMeta(table);
        return {
          table,
          meta,
          risk: tableRisk(table, meta),
          heat: tableHeatBy(table, meta, heatMode),
          prediction: tableTurnPrediction(
            table,
            meta,
            expectedStayFor(table, meta) ?? EXPECTED_STAY_MIN,
          ),
        };
      }),
    [sortedTables, heatMode, expectedStayFor],
  );

  const kpis = useMemo(
    () => salonKpis(tables, expectedStayFor),
    [tables, expectedStayFor],
  );
  const cockpit = useMemo(() => buildFloorCockpit(tables), [tables]);

  // Hero: recomendações REAIS do cérebro (guard + aprendizado aplicados);
  // regras locais entram só como fallback quando o briefing não tem nada.
  const heroItems = useMemo<HeroItem[]>(() => {
    const tableIds = new Set(tables.map((table) => table.id));
    const fromAi: HeroItem[] = (briefing?.recommendations ?? []).map(
      (statement, index) => {
        const tableId = extractTableRef(statement.evidenceRefs);
        return {
          id: `ai-${briefing?.decisionId}-${index}`,
          text: statement.text,
          cta: tableId ? "Ir até a mesa" : null,
          tableId: tableId && tableIds.has(tableId) ? tableId : null,
          severity: statement.severity ?? "info",
          fromAi: true,
        };
      },
    );
    if (fromAi.length > 0) return fromAi;
    return buildSalonInsights(tables, kpis).map((insight) => ({
      id: insight.id,
      text: insight.text,
      cta: insight.cta,
      tableId: insight.tableId,
      severity: "info" as const,
      fromAi: false,
    }));
  }, [briefing, tables, kpis]);
  const insight = heroItems[insightIdx % heroItems.length];

  // Mesas citadas pelo cérebro no briefing atual → selo "IA" no card.
  const aiTableIds = useMemo(() => {
    const ids = new Set<string>();
    for (const statement of briefing?.recommendations ?? []) {
      const tableId = extractTableRef(statement.evidenceRefs);
      if (tableId) ids.add(tableId);
    }
    return ids;
  }, [briefing]);

  const activity = useSalonActivity(tables);

  const priorities = cockpit.actions.filter((action) => action.priority === "high");
  const risks = cockpit.actions.filter(
    (action) => action.priority !== "high" && action.kind !== "opening",
  );
  const actionCount = priorities.length + risks.length;

  const areaCount = new Set(
    tables.map((table) => table.floorArea?.name).filter(Boolean),
  ).size;

  const showTimers = branchSettings?.showTableTimers ?? true;
  const showCustomerName =
    branchSettings?.showCustomerNameOnOccupiedTable ?? false;
  const showReservationBadges =
    branchSettings?.showReservationBadgesOnMap ?? true;

  const reservationsQuery = useQuery({
    queryKey: ["floor-reservations"],
    queryFn: () => api.reservations(token as string, { status: "CONFIRMED" }),
    enabled: Boolean(token) && showReservationBadges,
    staleTime: 60_000,
  });

  // Mesas com reserva confirmada começando entre -15min e +2h.
  const reservedTableIds = useMemo(() => {
    const ids = new Set<string>();
    if (!showReservationBadges) return ids;
    const now = Date.now();
    for (const reservation of reservationsQuery.data ?? []) {
      if (!reservation.tableId || reservation.status !== "CONFIRMED") continue;
      const startsAt = new Date(reservation.startsAt).getTime();
      if (startsAt >= now - 15 * 60_000 && startsAt <= now + 120 * 60_000) {
        ids.add(reservation.tableId);
      }
    }
    return ids;
  }, [reservationsQuery.data, showReservationBadges]);

  const freeLabel = `${kpis.freeSeats} lugares livres`;
  const sujaLabel = `${kpis.dirtyTables} mesa${
    kpis.dirtyTables === 1 ? "" : "s"
  } em limpeza`;

  const cashierSignal = cockpit.areaSignals.cashier;
  const caixaLabel = `${cashierSignal.counters.waiting} conta${
    cashierSignal.counters.waiting === 1 ? "" : "s"
  } · ${formatCurrency(cashierSignal.counters.remainingCents)}`;

  return (
    <div className={`salon-page view-${viewMode}`}>
      {/* Barra de controle */}
      <div className="salon-controlbar">
        <div className="salon-controlbar-id">
          <span className="salon-controlbar-icon">
            <MapIcon size={19} />
          </span>
          <div>
            <strong>Salão visual</strong>
            <span>
              {tables.length} mesas · {areaCount || 1} área
              {areaCount === 1 ? "" : "s"} · atualizado agora
            </span>
          </div>
        </div>

        <div className="salon-controlbar-actions">
          <div className="ds-tabs" role="tablist" aria-label="Modo de visualização">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "operation"}
              className={viewMode === "operation" ? "ds-tab is-active" : "ds-tab"}
              onClick={() => setViewMode("operation")}
            >
              <Radar size={14} />
              Operação
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "xray"}
              className={viewMode === "xray" ? "ds-tab is-active" : "ds-tab"}
              onClick={() => setViewMode("xray")}
            >
              <ScanLine size={14} />
              Raio-X
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "heatmap"}
              className={viewMode === "heatmap" ? "ds-tab is-active" : "ds-tab"}
              onClick={() => setViewMode("heatmap")}
            >
              <Flame size={14} />
              Calor
            </button>
          </div>

          {viewMode === "heatmap" && (
            <div className="ds-tabs salon-heat-filter" role="tablist" aria-label="Dimensão do calor">
              {(["consumo", "permanencia", "atraso", "movimento"] as HeatMode[]).map(
                (mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={heatMode === mode}
                    className={heatMode === mode ? "ds-tab is-active" : "ds-tab"}
                    onClick={() => setHeatMode(mode)}
                  >
                    {heatModeLabel[mode]}
                  </button>
                ),
              )}
            </div>
          )}

          {canEdit && (
            <button type="button" className="ds-btn ds-btn-secondary ds-btn-md" onClick={onEditMap}>
              <Edit3 size={15} />
              Editar mapa
            </button>
          )}
        </div>
      </div>

      <div className="salon-body">
        {/* Piso do salão */}
        <section className="salon-floor">
          <div className="salon-floor-head">
            <div className="salon-floor-kicker">
              <span className="salon-blip" aria-hidden="true" />
              <span>{layoutName} · Salão</span>
            </div>
            <div className="salon-occ">
              <div className="salon-occ-copy">
                <strong>
                  {kpis.activeTables} de {kpis.totalTables} mesas ativas
                </strong>
                <span>{freeLabel}</span>
              </div>
              <div
                className="salon-occ-bar"
                role="progressbar"
                aria-valuenow={kpis.occupancyPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Ocupação do salão"
              >
                <i style={{ width: `${kpis.occupancyPct}%` }} />
              </div>
            </div>
          </div>

          {occupancyForecast && occupancyForecast.fillsInMin !== null && (
            <div
              className="salon-forecast"
              title={`Previsão do cérebro (confiança ${Math.round(occupancyForecast.confidence * 100)}%): reservas confirmadas + giro esperado do perfil da casa${
                occupancyForecast.accuracy?.maeMesas != null
                  ? ` · mira medida ±${occupancyForecast.accuracy.maeMesas} mesas`
                  : ""
              }`}
            >
              <BrainCircuit size={14} />
              <strong>Salão lota em ~{occupancyForecast.fillsInMin}min</strong>
              <span>
                {occupancyForecast.freeingBeforeFill}{" "}
                {occupancyForecast.freeingBeforeFill === 1
                  ? "mesa deve liberar"
                  : "mesas devem liberar"}{" "}
                antes · confiança {Math.round(occupancyForecast.confidence * 100)}%
              </span>
            </div>
          )}

          <div className="salon-floor-body">
            <div className="salon-grid">
              {rows.map((row, index) => {
                const { table, meta, risk, heat, prediction } = row;
                const tone = statusToneVar[table.status];
                const isFree = table.status === "AVAILABLE";
                const isOccupied = meta.occupied;
                const attention =
                  table.status === "WAITING_SERVICE" ||
                  (isOccupied && meta.orders === 0 && meta.elapsedMin > 7);
                const customerName = table.sessions?.[0]?.customer?.name ?? null;

                return (
                  <div
                    key={table.id}
                    className={attention ? "salon-cell is-attention" : "salon-cell"}
                  >
                    <button
                      type="button"
                      className={[
                        "salon-tcard",
                        `risk-${risk.level}`,
                        isFree ? "is-free" : "",
                        isOccupied ? "is-occupied" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      style={
                        {
                          "--tone": tone,
                          "--heat": heat.toFixed(3),
                          "--delay": `${Math.min(index * 35, 480)}ms`,
                        } as CSSProperties
                      }
                      onClick={() => onOpenTable(table.id)}
                    >
                      <div className="salon-tcard-top">
                        <div>
                          <strong className="salon-tcard-name">
                            {table.name ?? `Mesa ${table.code}`}
                          </strong>
                          <span className="salon-tcard-status">
                            <i aria-hidden="true" />
                            {statusLabel[table.status]}
                          </span>
                        </div>
                        <span className="salon-tcard-badges">
                          {aiTableIds.has(table.id) && (
                            <span
                              className="salon-tcard-ai"
                              title="O cérebro operacional citou esta mesa no briefing atual"
                            >
                              <BrainCircuit size={11} />
                              IA
                            </span>
                          )}
                          <span className="salon-tcard-seats">
                            <Users size={13} />
                            {table.capacity}
                          </span>
                        </span>
                      </div>

                      {showCustomerName && customerName && (
                        <span className="salon-tcard-customer">{customerName}</span>
                      )}

                      {isOccupied && (
                        <>
                          <div className="salon-tcard-meta">
                            {showTimers && (
                              <span>
                                <Clock size={12} />
                                {meta.elapsedLabel}
                              </span>
                            )}
                            <b>{formatCurrency(meta.billCents)}</b>
                          </div>
                          {prediction && (
                            <span className="salon-tcard-pred">
                              <RotateCcw size={11} />
                              {prediction.label}
                            </span>
                          )}
                        </>
                      )}

                      {isFree && (
                        <span className="salon-tcard-free">
                          <Plus size={13} />
                          Abrir atendimento
                        </span>
                      )}

                      {viewMode === "xray" && risk.level !== "calm" && (
                        <span className={`salon-risk-badge level-${risk.level}`}>
                          {risk.score}%
                        </span>
                      )}

                      {showReservationBadges && reservedTableIds.has(table.id) && (
                        <span className="salon-reservation-badge" title="Reserva próxima">
                          <CalendarClock size={12} />
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="salon-zones">
              <div className="salon-zone">
                <div className="salon-zone-head">
                  <span className="salon-zone-icon">
                    <Wine size={15} />
                  </span>
                  <div>
                    <strong>Bar</strong>
                    <span>{cockpit.areaSignals.bar.detail}</span>
                  </div>
                </div>
                <div className="salon-zone-metric">
                  <strong>{cockpit.areaSignals.bar.value}</strong>
                  <span>ativos</span>
                </div>
              </div>

              <div className="salon-zone">
                <div className="salon-zone-head">
                  <span className="salon-zone-icon">
                    <ChefHat size={15} />
                  </span>
                  <div>
                    <strong>Cozinha</strong>
                    <span>{cockpit.areaSignals.kitchen.detail}</span>
                  </div>
                </div>
                <div className="salon-zone-metric">
                  <strong>{cockpit.areaSignals.kitchen.value}</strong>
                  <span>ativos</span>
                </div>
              </div>

              <div className="salon-zone-cash">
                <span className="salon-zone-cash-icon">
                  <Banknote size={16} />
                </span>
                <div>
                  <span>Caixa</span>
                  <strong>{caixaLabel}</strong>
                </div>
              </div>
            </div>
          </div>

          <div className="salon-entrance">
            <span className="salon-entrance-icon">
              <LogIn size={16} />
            </span>
            <div>
              <strong>Entrada · recepção</strong>
              <span>
                {freeLabel} · {sujaLabel}
              </span>
            </div>
          </div>
        </section>

        {/* Trilho de inteligência */}
        <aside className="salon-rail">
          <div className="salon-hero">
            <div className="salon-hero-top">
              <span className="salon-hero-kicker">
                <i aria-hidden="true" />
                Inteligência ao vivo
              </span>
              <span className="salon-hero-badges">
                {insight?.fromAi && (
                  <span
                    className="salon-hero-source"
                    title={
                      briefing?.source === "llm"
                        ? "Recomendação redigida pelo Claude sobre evidência real, validada pelo guard"
                        : "Recomendação determinística sobre evidência real, validada pelo guard"
                    }
                  >
                    <BrainCircuit size={12} />
                    {briefing?.source === "llm" ? "IA · Claude" : "IA · regras"}
                  </span>
                )}
                <span className="salon-hero-pill">
                  {actionCount} {actionCount === 1 ? "ação" : "ações"}
                </span>
              </span>
            </div>
            <div className="salon-hero-insight">
              <span
                className={`salon-hero-radar severity-${insight?.severity ?? "info"}`}
                aria-hidden="true"
              >
                <Radar size={17} />
              </span>
              <p>{insight?.text}</p>
            </div>
            <div className="salon-hero-actions">
              <button
                type="button"
                className="salon-hero-cta"
                onClick={() => {
                  if (!insight?.tableId) return;
                  onOpenTable(
                    insight.tableId,
                    insight.fromAi && decisionId ? { decisionId } : undefined,
                  );
                }}
                disabled={!insight?.tableId}
              >
                {insight?.cta ?? "Ver no salão"}
                <ArrowRight size={14} />
              </button>
              {insight?.fromAi && decisionId && !givenVerdict && (
                <span className="salon-hero-verdicts">
                  <button
                    type="button"
                    title="A recomendação foi útil e será resolvida"
                    disabled={feedbackMutation.isPending}
                    onClick={() =>
                      feedbackMutation.mutate({
                        decisionLogId: decisionId,
                        verdict: "ACCEPTED",
                        statementRef: insight.tableId
                          ? `table:${insight.tableId}`
                          : undefined,
                      })
                    }
                  >
                    <Check size={13} />
                    Resolver
                  </button>
                  <button
                    type="button"
                    title="A recomendação não se aplica agora"
                    disabled={feedbackMutation.isPending}
                    onClick={() =>
                      feedbackMutation.mutate({
                        decisionLogId: decisionId,
                        verdict: "REJECTED",
                        statementRef: insight.tableId
                          ? `table:${insight.tableId}`
                          : undefined,
                      })
                    }
                  >
                    <X size={13} />
                    Ignorar
                  </button>
                </span>
              )}
              {insight?.fromAi && givenVerdict && (
                <span className="salon-hero-verdict-done">
                  <Check size={12} />
                  {givenVerdict === "ACCEPTED" ? "Marcada para resolver" : "Ignorada"} · a IA aprende
                </span>
              )}
            </div>
            <div className="salon-hero-divider" aria-hidden="true" />
            <div className="salon-hero-kpis">
              <div>
                <span>Ticket médio</span>
                <strong>{formatCurrency(kpis.avgTicketCents)}</strong>
              </div>
              <div>
                <span>Tempo médio</span>
                <strong>{kpis.avgStayMin ? formatElapsed(kpis.avgStayMin) : "—"}</strong>
              </div>
              <div>
                <span>{kpis.staleSessions > 0 ? "Revisar" : "Liberando"}</span>
                <strong>
                  {kpis.staleSessions > 0
                    ? `${kpis.staleSessions} ${kpis.staleSessions === 1 ? "sessão" : "sessões"}`
                    : `${kpis.releasingSoon} ${kpis.releasingSoon === 1 ? "mesa" : "mesas"}`}
                </strong>
              </div>
            </div>
            {canUseAi && learningQuery.data && (
              <div className="salon-hero-memory">
                <BrainCircuit size={12} />
                Memória da filial: {learningQuery.data.decisions} decisões ·{" "}
                {learningQuery.data.feedbacks} vereditos
                {evalQuery.data?.acceptanceRate != null &&
                  ` · ${Math.round(evalQuery.data.acceptanceRate * 100)}% aceitação`}
                {evalQuery.data?.resolution &&
                  evalQuery.data.resolution.rate !== null &&
                  ` · ${Math.round(evalQuery.data.resolution.rate * 100)}% resolvidas${
                    evalQuery.data.resolution.avgMinutes
                      ? ` em ~${evalQuery.data.resolution.avgMinutes}min`
                      : ""
                  }`}
              </div>
            )}
          </div>

          {canUseAi && actionRecommendations.length > 0 && (
            <div className="salon-card salon-actions-card">
              <div className="salon-card-head">
                <span className="salon-card-kicker is-accent">
                  <BrainCircuit size={12} />
                  Ações do cérebro
                </span>
                <span className="salon-actions-hint">1 clique · auditado</span>
              </div>
              <div className="salon-card-rows">
                {actionRecommendations.slice(0, 3).map((recommendation) => {
                  const allowed = can(
                    actionPermission[recommendation.actionKey] ?? "report.view",
                  );
                  return (
                    <div key={recommendation.id} className="salon-action-row">
                      <button
                        type="button"
                        className="salon-action-copy"
                        onClick={() =>
                          onOpenTable(recommendation.actionData.tableId, {
                            decisionId: recommendation.actionData.decisionId,
                          })
                        }
                        title="Abrir a mesa"
                      >
                        <strong>{recommendation.title}</strong>
                        <small>{recommendation.description}</small>
                      </button>
                      <span className="salon-action-buttons">
                        {allowed && (
                          <button
                            type="button"
                            className="ds-btn ds-btn-primary ds-btn-sm"
                            disabled={actionBusy}
                            onClick={() => applyMutation.mutate(recommendation.id)}
                          >
                            Aplicar
                          </button>
                        )}
                        <button
                          type="button"
                          className="salon-action-dismiss"
                          title="Descartar (a IA aprende)"
                          disabled={actionBusy}
                          onClick={() => dismissMutation.mutate(recommendation.id)}
                        >
                          <X size={14} />
                        </button>
                      </span>
                    </div>
                  );
                })}
                {applyMutation.isError && (
                  <div className="salon-card-empty">
                    {applyMutation.error instanceof Error
                      ? applyMutation.error.message
                      : "Não foi possível aplicar — o salão mudou."}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="salon-card">
            <div className="salon-card-head">
              <span className="salon-card-kicker is-danger">Prioridade agora</span>
              <div className="salon-priority-counts">
                <span style={{ color: "var(--danger)" }}>
                  <i style={{ background: "var(--danger)" }} />
                  {cockpit.priorityCounts.high}
                </span>
                <span style={{ color: "var(--warning)" }}>
                  <i style={{ background: "var(--warning)" }} />
                  {cockpit.priorityCounts.medium}
                </span>
                <span style={{ color: "var(--muted)" }}>
                  <i style={{ background: "var(--muted)" }} />
                  {cockpit.priorityCounts.low}
                </span>
              </div>
            </div>
            <div className="salon-card-rows">
              {priorities.length === 0 ? (
                <div className="salon-card-calm">
                  <Check size={15} />
                  Todas as mesas atendidas.
                </div>
              ) : (
                priorities
                  .slice(0, 4)
                  .map((action) => (
                    <ActionRow key={action.id} action={action} onOpenTable={onOpenTable} />
                  ))
              )}
            </div>
          </div>

          <div className="salon-card">
            <div className="salon-card-head">
              <span className="salon-card-kicker is-warning">Riscos</span>
            </div>
            <div className="salon-card-rows">
              {risks.length === 0 ? (
                <div className="salon-card-empty">Nenhum risco aberto no momento.</div>
              ) : (
                risks
                  .slice(0, 4)
                  .map((action) => (
                    <ActionRow key={action.id} action={action} onOpenTable={onOpenTable} />
                  ))
              )}
            </div>
          </div>

          <div className="salon-card">
            <div className="salon-card-head">
              <span className="salon-card-kicker is-live">
                <i aria-hidden="true" />
                Atividade ao vivo
              </span>
            </div>
            <div className="salon-feed">
              {activity.length === 0 ? (
                <div className="salon-card-empty">Aguardando movimento do salão…</div>
              ) : (
                activity.map((entry) => (
                  <div key={entry.id} className="salon-feed-row">
                    <span
                      className="salon-feed-dot"
                      style={{ background: salonActivityColor[entry.kind] }}
                    />
                    <span className="salon-feed-text">{entry.text}</span>
                    {entry.amount && <b>{entry.amount}</b>}
                  </div>
                ))
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Legenda */}
      <div className="salon-legend">
        <LegendDot tone="var(--st-available)" label="Disponível" />
        <LegendDot tone="var(--st-occupied)" label="Ocupada" />
        <LegendDot tone="var(--st-progress)" label="Em preparo" />
        <LegendDot tone="var(--st-payment)" label="Pagamento" />
        <LegendDot tone="var(--st-dirty)" label="Suja" />
        <LegendDot tone="var(--st-blocked)" label="Bloqueada" />
      </div>
    </div>
  );
}

function ActionRow({
  action,
  onOpenTable,
}: {
  action: FloorCockpitAction;
  onOpenTable: (tableId: string) => void;
}) {
  return (
    <button
      type="button"
      className="salon-row"
      onClick={() => action.tableId && onOpenTable(action.tableId)}
      disabled={!action.tableId}
    >
      <span
        className="salon-row-dot"
        style={{ background: priorityDotColor[action.priority] }}
      />
      <span className="salon-row-copy">
        <strong>{action.title}</strong>
        <small>{action.detail}</small>
      </span>
      <em>{action.action}</em>
    </button>
  );
}

function LegendDot({ tone, label }: { tone: string; label: string }) {
  return (
    <span className="salon-legend-item">
      <i style={{ background: tone }} />
      {label}
    </span>
  );
}
