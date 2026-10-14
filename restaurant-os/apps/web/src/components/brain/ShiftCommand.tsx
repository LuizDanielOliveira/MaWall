import { DialogPresence } from "../../ui/dialog-presence";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Armchair,
  ArrowRight,
  ArrowUp,
  BarChart3,
  Bike,
  BookOpenText,
  CalendarRange,
  ChefHat,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Clock3,
  FileClock,
  Info,
  ListChecks,
  MoreHorizontal,
  Package,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Table2,
  Timer,
  TrendingUp,
  TriangleAlert,
  Users,
  UtensilsCrossed,
  Undo2,
  Wallet,
} from "lucide-react";
import {
  api,
  type AgentStatus,
  type AiRecommendationAction,
  type AiVerdict,
  type AssistantBriefing,
  type AssistantLearning,
  type AssistantResolution,
  type AutonomyLadder,
  type AutopilotGovernance,
  type Benchmark as BenchmarkData,
  type BrainOccupancyForecast,
  type BrainOperatingProfile,
  type BrainState,
  type DailySummary as DailySummaryData,
  type Deliberation,
  type EconomicsImpact,
  type Episode,
  type HypothesisSet,
  type InitiativeState,
  type LearningArm,
  type MenuMatrix,
  type ObservedAssociationArm,
  type SelfAssessment,
  type StockForecast,
} from "../../lib/api";
import { usePermissions } from "../../auth/permissions";
import {
  branchDateKey,
  currentBranchDateKey,
  formatCurrency,
  getActiveFormatting,
  formatDateTime,
  formatTime,
} from "../../ui/formatters";
import { Button, ConfirmDialog, EmptyState } from "../../ui/components";
import { useOperationalChangeMotion } from "../../ui/use-operational-change-motion";
import { Benchmark } from "./Benchmark";
import { DailySummary } from "./DailySummary";
import { MenuEngineering } from "./MenuEngineering";
import { StockRisk } from "./StockRisk";
import { ShiftAutonomy } from "./ShiftAutonomy";
import { ShiftDiagnostics } from "./ShiftDiagnostics";
import { ShiftDrawer } from "./ShiftDrawer";
import { ShiftLearnings } from "./ShiftLearnings";
import { useBrainDashboard } from "./brain-dashboard-data";
import {
  agoPhrase,
  askSuggestions,
  bucketLabel,
  buildLiveDomains,
  buildOutlook,
  buildPriorities,
  buildRecentResults,
  buildShiftStatus,
  confidenceLabel,
  shiftPhase,
  shiftPhaseLabel,
  type LiveDomain,
  type LiveDomainId,
  type Priority,
  type QueueBucket,
} from "./shift-command-model";
import { SINAPSE_NAME } from "./agents";
import {
  readable,
  useSource,
  shiftReadability,
  type Source,
} from "./brain-sources";
import "./shift-command.css";
import "./sinapse-mark.css";
import { ShiftHandoff } from "./ShiftHandoff";
import { HANDOFF_PERMISSIONS, type HandoffDestination } from "../../lib/shift-handoff";

/* -------------------------------------------------------------------------- */
/* COMANDO DO TURNO                                                            */
/*                                                                            */
/* Esta tela substitui o painel "IA operacional". A diferenca nao e de estilo: */
/* a anterior era um painel de observabilidade — Sinapse, provedor, agentes,   */
/* investigacoes, eventos processados, inferencias, custo por chamada — e para */
/* chegar a primeira decisao era preciso atravessar oito blocos e rolar a      */
/* pagina. Num restaurante em funcionamento isso nao serve.                    */
/*                                                                            */
/* A ordem agora e a ordem das perguntas de quem opera, e as quatro primeiras  */
/* cabem sem rolagem em 1366x768:                                             */
/*                                                                            */
/*   1. Como esta o turno?      -> estado + proximos 90 minutos                */
/*   2. O que esta acontecendo? -> faixa AO VIVO por area do restaurante       */
/*   3. O que fazer agora?      -> prioridade, com acao concreta no botao      */
/*   4. O que ja aconteceu?     -> resultados das acoes anteriores             */
/*                                                                            */
/* Os agentes (Sentinela, Oraculo, Estrategista, Zelador) continuam existindo, */
/* mas descem para dentro de "Como a Sinapse chegou nisso": eles explicam uma  */
/* recomendacao, nao ocupam a hierarquia principal.                            */
/* -------------------------------------------------------------------------- */

/**
 * O ESTADO das consultas que decidem o veredito do turno, ao lado dos dados ja
 * desembrulhados que o resto da tela renderiza. Quem julga le o estado; quem
 * desenha le o dado (brain-sources.ts).
 */
export type ShiftSources = {
  brain: Source<BrainState>;
  briefing: Source<AssistantBriefing>;
  actionRecommendations: Source<AiRecommendationAction[]>;
  agents: Source<AgentStatus[]>;
  forecast: Source<BrainOccupancyForecast | null>;
  stock: Source<StockForecast | null>;
  profile: Source<BrainOperatingProfile | null>;
};

export type ShiftCommandProps = {
  token: string | null;
  realtimeActive: boolean;
  canViewBranch: boolean;
  brain: BrainState | null;
  briefing: AssistantBriefing | null;
  learning: AssistantLearning | null;
  resolution: AssistantResolution | null;
  profile: BrainOperatingProfile | null;
  forecast: BrainOccupancyForecast | null;
  sources: ShiftSources;
  actionRecommendations: readonly AiRecommendationAction[];
  agents: readonly AgentStatus[];
  council: Deliberation | null;
  councilLoading: boolean;
  onDeliberate: () => void;
  menu: MenuMatrix | null;
  stock: StockForecast | null;
  daily: DailySummaryData | null;
  dailyLoading: boolean;
  onRefreshDaily: () => void;
  benchmark: BenchmarkData | null;
  episodes: readonly Episode[];
  metacognition: SelfAssessment | null;
  hypotheses: HypothesisSet | null;
  initiative: InitiativeState | null;
  initiativeBusy: boolean;
  canManageInitiative: boolean;
  onInitiativeConfig?: (patch: Partial<InitiativeState["config"]>) => void;
  learningArms: LearningArm[];
  observedAssociationArms: ObservedAssociationArm[];
  economics: EconomicsImpact | null;
  autonomy: AutonomyLadder | null;
  autopilot: AutopilotGovernance | null;
  canManageAutopilot: boolean;
  autopilotBusy: boolean;
  autopilotError: string | null;
  onToggleAutopilot: (actionKey: string, enabled: boolean) => void;
  onEmergencyStopAutopilot: () => void;
  onResumeAutopilot: () => void;
  actionBusy: boolean;
  actionError: string | null;
  onApplyAction: (id: string) => void;
  onDismissAction: (id: string) => void;
  givenVerdict?: AiVerdict;
  feedbackPending: boolean;
  onFeedback: (verdict: AiVerdict) => void;
  /** Abre a conversa; a pergunta digitada na barra vai junto. */
  onAsk: (question?: string) => void;
  chatOpen: boolean;
  /**
   * A troca entre Sinapse e Turno (11/10/2026). Mora DENTRO do cabecalho e
   * na altura dele: uma faixa propria acima do painel empurrava a decisao
   * para baixo da dobra no tablet deitado (gate de navegador).
   */
  viewSwitch?: ReactNode;
  onOpenTable?: (tableId: string) => void;
  onOpenCash?: () => void;
  handoffScope?: string;
  canOpenHandoffSource?: (target: HandoffDestination) => boolean;
  onOpenHandoffSource?: (target: HandoffDestination) => boolean;
  /**
   * Qual gaveta esta aberta. O conteiner escuta para so buscar do servidor o
   * que uma gaveta aberta realmente mostra — sem isto, resumo do dia, conselho,
   * cardapio e benchmark voltariam a ser buscados o tempo todo para alimentar
   * paineis que ninguem abriu.
   */
  onDrawerChange?: (drawer: string | null) => void;
};

type DrawerKey =
  | "summary"
  | "outlook"
  | "learnings"
  | "autonomy"
  | "diagnostics"
  | "audit"
  | "menu"
  | "benchmark"
  | "trail"
  | "domain";

export function ShiftCommand(props: ShiftCommandProps) {
  const { t } = useTranslation();
  const { can, canAll } = usePermissions();
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const timeZone = getActiveFormatting().timeZone;
  const data = useBrainDashboard(
    props.token,
    props.brain,
    props.realtimeActive,
    props.sources.brain,
    nowMs,
  );
  const [drawer, setDrawer] = useState<DrawerKey | null>(null);
  const notifyDrawer = props.onDrawerChange;
  useEffect(() => {
    notifyDrawer?.(drawer);
  }, [drawer, notifyDrawer]);
  const [trailFor, setTrailFor] = useState<Priority | null>(null);
  const [domainFor, setDomainFor] = useState<LiveDomain | null>(null);
  const [confirming, setConfirming] = useState<Priority | null>(null);
  const [draft, setDraft] = useState("");

  const canSeeDelivery = can("delivery.view");
  const branchQuery = useQuery({
    queryKey: ["branch", "current"],
    queryFn: () => api.branchesCurrent(props.token as string),
    enabled: Boolean(props.token && props.canViewBranch),
    staleTime: 5 * 60_000,
  });
  /*
   * A entrega usa a MESMA chave do painel de rotas e da visao geral. Com a
   * chave igual, o React Query devolve o que ja esta em memoria em vez de
   * abrir uma segunda chamada para o mesmo endpoint pesado.
   */
  const deliveryQuery = useQuery({
    queryKey: ["delivery", "overview"],
    queryFn: () => api.deliveryOverview(props.token as string),
    enabled: Boolean(props.token && canSeeDelivery),
    staleTime: 20_000,
    refetchInterval: props.realtimeActive ? 60_000 : 30_000,
  });
  const laborQuery = useQuery({
    queryKey: ["assistant", "labor-plan"],
    queryFn: () => api.aiLaborPlan(props.token as string),
    enabled: Boolean(props.token),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  // O PLANO DE EQUIPE SEGUE A PREVISAO. Ele e calculado sobre a previsao de
  // ocupacao (`basedOnForecastAt` = `generatedAt` dela) e so era reconsultado
  // a cada 5 min: quando a previsao vencia e era refeita, o plano ficava ate
  // 5 min preso na anterior e o tile "Equipe" apagava por esse tempo (a tela
  // so confia num plano de ate ~10 min). Previsao nova na tela, plano
  // reconsultado na hora — e so quando ele esta de fato preso na anterior.
  const queryClient = useQueryClient();
  const forecastGeneratedAt =
    props.sources.forecast.state === "ready"
      ? (props.forecast?.generatedAt ?? null)
      : null;
  const laborBasedOn = laborQuery.data?.basedOnForecastAt ?? null;
  useEffect(() => {
    if (!forecastGeneratedAt || !laborBasedOn) return;
    if (laborBasedOn === forecastGeneratedAt) return;
    void queryClient.invalidateQueries({
      queryKey: ["assistant", "labor-plan"],
      refetchType: "active",
    });
  }, [forecastGeneratedAt, laborBasedOn, queryClient]);

  const laborSource = useSource(laborQuery, { enabled: Boolean(props.token) });
  const deliverySource = useSource(deliveryQuery, {
    enabled: Boolean(props.token && canSeeDelivery),
    permitted: canSeeDelivery,
  });

  const lastRead =
    props.brain?.capturedAt ?? props.briefing?.generatedAt ?? null;
  const staleReadingMin = useStaleMinutes(lastRead);

  /*
   * O VEREDITO VEM DO ESTADO DAS CONSULTAS, nao do conteudo delas.
   *
   * Ate 02/09/2026 `degraded` era `briefing.source === "deterministic"` OU um
   * regex sobre o texto de interface do agente Zelador ("modo local").
   * Com a API fora do ar nao ha briefing nem agente: as duas condicoes viram
   * falso, e a tela dizia "Sob controle" sobre zero mesas que ninguem mediu.
   * Agora quem decide e `isError`/`isPending`/`isPaused` de cada fonte
   * (brain-sources.ts): salao e cozinha sao obrigatorias, bar e caixa
   * completam a leitura, e a inteligencia so rebaixa para "modo limitado".
   */
  const readability = useMemo(
    () =>
      shiftReadability({
        required: [data.sources.tables, data.sources.kitchen],
        contextual: [data.sources.bar, data.sources.shiftCurrent],
        intelligence: [
          props.sources.brain,
          props.sources.briefing,
          props.sources.actionRecommendations,
          props.sources.agents,
          props.sources.forecast,
        ],
      }),
    [data.sources, props.sources],
  );
  // O campo TIPADO `source` do briefing — e so quando a consulta dele e legivel.
  const providerMode = readable(props.sources.briefing)
    ? (props.briefing?.source ?? null)
    : null;

  const phase = shiftPhase(
    data.shiftState,
    data.metrics.mesasAbertas,
    new Date(nowMs),
    timeZone,
  );

  const priorities = useMemo(
    () =>
      buildPriorities({
        t,
        actions: props.actionRecommendations.filter(
          (action) => action.status === "PENDING",
        ),
        briefing: props.briefing,
        briefingAnswered: Boolean(props.givenVerdict),
        initiative: props.initiative,
        data,
        forecast:
          props.sources.forecast.state === "ready" ? props.forecast : null,
        economics: props.economics,
        resolution: props.resolution,
        autonomy: props.autonomy,
        can,
        formatMoney: (cents) => formatCurrency(cents),
        formatClock: (value) => formatTime(value),
      }),
    [
      t,
      props.actionRecommendations,
      props.briefing,
      props.givenVerdict,
      props.initiative,
      props.forecast,
      props.sources.forecast,
      props.economics,
      props.resolution,
      props.autonomy,
      data,
      can,
    ],
  );

  const status = useMemo(
    () =>
      buildShiftStatus({
        t,
        data,
        brain: props.brain,
        readability,
        providerMode,
        priorities,
        phase,
        staleReadingMin,
      }),
    [
      t,
      data,
      props.brain,
      readability,
      providerMode,
      priorities,
      phase,
      staleReadingMin,
    ],
  );

  const domains = useMemo(
    () =>
      buildLiveDomains({
        t,
        data,
        profile: props.profile,
        delivery: deliveryQuery.data ?? null,
        canSeeDelivery,
        stock: props.stock,
        stockSource: props.sources.stock,
        profileSource: props.sources.profile,
        laborSource,
        deliverySource,
        timeZone,
        now: new Date(nowMs),
        formatClock: formatTime,
        labor: laborQuery.data ?? null,
        formatMoney: (cents) => formatCurrency(cents),
      }),
    [
      t,
      data,
      props.profile,
      deliveryQuery.data,
      canSeeDelivery,
      props.stock,
      laborQuery.data,
      props.sources,
      laborSource,
      deliverySource,
      nowMs,
      timeZone,
    ],
  );

  const outlook = useMemo(
    () =>
      buildOutlook({
        t,
        forecast:
          props.sources.forecast.state === "ready" ? props.forecast : null,
        labor: laborSource.state === "ready" ? laborSource.data : null,
        now: new Date(nowMs),
      }),
    [t, props.forecast, props.sources.forecast, laborSource, nowMs],
  );

  const selectedDomain =
    domains.find((domain) => domain.id === domainFor?.id) ?? null;

  const results = useMemo(
    () => buildRecentResults({ t, episodes: props.episodes }),
    [t, props.episodes],
  );

  const [top, ...rest] = priorities;
  const suggestions = askSuggestions(t, phase);
  /** Nada a decidir, nada na fila e nada aplicado: uma faixa, nao tres cartoes. */
  const quiet = !top && rest.length === 0 && results.length === 0;
  /*
   * A AREA SOB O CURSOR ACENDE O SEU ARCO NO ANEL. O anel do estado e a faixa
   * ao vivo sao a mesma leitura em dois desenhos; passar por um bloco mostra
   * qual pedaco do restaurante ele e.
   */
  const [litDomain, setLitDomain] = useState<LiveDomainId | null>(null);

  function submitAsk(event: FormEvent) {
    event.preventDefault();
    const question = draft.trim();
    props.onAsk(question.length > 0 ? question : undefined);
    setDraft("");
  }

  function runPriority(priority: Priority) {
    if (priority.kind === "nudge") {
      if (priority.tableId) props.onOpenTable?.(priority.tableId);
      return;
    }
    setConfirming(priority);
  }

  function confirmPriority() {
    const priority = confirming;
    if (!priority) return;
    if (priority.kind === "briefing") props.onFeedback("ACCEPTED");
    else if (priority.actionId) props.onApplyAction(priority.actionId);
    setConfirming(null);
  }

  function openSummary() {
    setDrawer("summary");
    if (!props.daily) props.onRefreshDaily();
  }

  return (
    <div className="cmd" data-health={status.health} data-phase={phase}>
      {/* =================== cabecalho =================== */}
      {/*
        O NOME DA TELA VEM DO SHELL, e nao daqui.
        A barra superior ja renderiza o `h1` da secao ativa. Repetir o titulo
        aqui criava DOIS `h1` na mesma pagina: o leitor de tela anunciava dois
        documentos onde ha um, e o gate de navegador reprovou por isso. O que
        sobra neste cabecalho e o que o shell nao sabe — unidade, fase do
        turno e frescor da leitura.
      */}
      <header className="cmd-top">
        {props.viewSwitch}
        <div className="cmd-top-id">
          <p>
            <strong>
              {(props.canViewBranch ? branchQuery.data?.name : null) ??
                t("shift.branchFallback")}
            </strong>
            <span className="cmd-phase" data-phase={phase}>
              <i aria-hidden="true" />
              {shiftPhaseLabel(t, phase)}
            </span>
            {data.shiftOpenedAt && (
              <span className="cmd-opened">
                {t("shift.openedAt", {
                  time: formatTime(data.shiftOpenedAt),
                })}
              </span>
            )}
          </p>
        </div>

        <div className="cmd-top-side">
          <span
            className="cmd-freshness"
            data-fresh={
              staleReadingMin != null && staleReadingMin < 1 ? "" : undefined
            }
          >
            <Clock3 size={14} aria-hidden="true" />
            <FreshnessLabel value={lastRead} />
          </span>
          <PanelsMenu>
            {canAll(HANDOFF_PERMISSIONS) && props.onOpenHandoffSource && <MenuItem icon={<FileClock size={16} />} label={t("brain.handoff.title")} onClick={() => setHandoffOpen(true)} />}
            <MenuItem
              icon={<CalendarRange size={16} />}
              label={t("shift.menu.summary")}
              onClick={openSummary}
            />
            <MenuItem
              icon={<TrendingUp size={16} />}
              label={t("shift.menu.outlook")}
              onClick={() => setDrawer("outlook")}
            />
            <MenuItem
              icon={<BookOpenText size={16} />}
              label={t("shift.menu.learnings")}
              onClick={() => setDrawer("learnings")}
            />
            <MenuItem
              icon={<ShieldCheck size={16} />}
              label={t("shift.menu.autonomy")}
              onClick={() => setDrawer("autonomy")}
            />
            <MenuItem
              icon={<FileClock size={16} />}
              label={t("shift.menu.audit")}
              onClick={() => {
                setDrawer("audit");
                if (!props.council) props.onDeliberate();
              }}
            />
            {props.menu && (
              <MenuItem
                icon={<UtensilsCrossed size={16} />}
                label={t("shift.menu.menuEngineering")}
                onClick={() => setDrawer("menu")}
              />
            )}
            {props.benchmark && props.benchmark.branches > 1 && (
              <MenuItem
                icon={<BarChart3 size={16} />}
                label={t("shift.menu.benchmark")}
                onClick={() => setDrawer("benchmark")}
              />
            )}
            <MenuItem
              icon={<Stethoscope size={16} />}
              label={t("shift.menu.diagnostics")}
              onClick={() => setDrawer("diagnostics")}
            />
          </PanelsMenu>
        </div>
      </header>
      <DialogPresence>{handoffOpen && props.token && canAll(HANDOFF_PERMISSIONS) && props.canOpenHandoffSource && props.onOpenHandoffSource && <ShiftHandoff key={props.handoffScope} token={props.token} onClose={() => setHandoffOpen(false)} canOpenSource={props.canOpenHandoffSource} onOpenSource={props.onOpenHandoffSource} />}</DialogPresence>

      {/* =================== barra da Sinapse =================== */}
      <div className="cmd-ask-bar">
        <form className="cmd-ask" onSubmit={submitAsk}>
          <label className="cmd-ask-field">
            <span className="cmd-ask-spark ros-sinapse-mark" aria-hidden="true" />
            <span className="cmd-sr">{t("shift.ask.label")}</span>
            <input
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t("shift.ask.placeholder")}
            />
          </label>
          <Button
            type="submit"
            variant="primary"
            iconRight={<ArrowUp size={16} aria-hidden="true" />}
          >
            {props.chatOpen ? t("shift.ask.send") : t("shift.ask.open")}
          </Button>
        </form>
        <div className="cmd-ask-suggestions">
          {suggestions.map((suggestion, index) => (
            <button
              key={suggestion}
              type="button"
              style={{ "--cmd-i": index } as CSSProperties}
              onClick={() => props.onAsk(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>
      </div>

      {/* =================== estado + proximos 90 min =================== */}
      <section className="cmd-headline" aria-label={status.sentence}>
        <article className="cmd-state">
          {/*
            O ANEL DO TURNO: cada arco e uma area do restaurante, na mesma
            ordem e na mesma cor de estado da faixa ao vivo logo abaixo. Ele
            e lido por uma varredura (a Sinapse "passando" por cada area) e
            depois descansa. Decorativo: o estado em palavras esta ao lado.
          */}
          <span className="cmd-state-mark" aria-hidden="true">
            <ShiftRing domains={domains} lit={litDomain} />
            <span className="cmd-state-icon">
              {status.health === "critical" || status.health === "attention" ? (
                <TriangleAlert size={22} />
              ) : status.health === "unknown" ? (
                <CircleHelp size={22} />
              ) : status.health === "limited" ? (
                <Info size={22} />
              ) : (
                <CircleCheck size={22} />
              )}
            </span>
          </span>
          <div className="cmd-state-body">
            {/* Estado NUNCA depende so da cor: icone + palavra + frase. */}
            <header>
              <strong>{status.label}</strong>
            </header>
            <p>{status.sentence}</p>
            <div className="cmd-state-actions">
              <Button
                variant="secondary"
                size="sm"
                icon={<CalendarRange size={15} />}
                onClick={openSummary}
              >
                {t("shift.state.openSummary")}
              </Button>
              {data.shiftState === "closed" && props.onOpenCash && (
                <Button variant="primary" size="sm" onClick={props.onOpenCash}>
                  {t("shift.state.openShift")}
                </Button>
              )}
            </div>
          </div>
        </article>

        <article className="cmd-outlook" data-empty={outlook ? undefined : ""}>
          <header>
            <strong>{t("shift.outlook.title")}</strong>
            {outlook && (
              <span className="cmd-chip">
                {confidenceLabel(t, outlook.confidence)}
              </span>
            )}
            {outlook && (
              <button
                type="button"
                className="cmd-link cmd-outlook-open"
                onClick={() => setDrawer("outlook")}
                title={t("shift.outlook.open")}
              >
                {t("shift.outlook.openShort")}
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            )}
          </header>
          {outlook ? (
            <>
              <OutlookChart outlook={outlook} nowMs={nowMs} />
              <p className="cmd-outlook-reading">{outlook.reading}</p>
            </>
          ) : (
            <div className="cmd-outlook-empty">
              <svg
                className="cmd-outlook-ghost"
                viewBox="0 0 320 60"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path d="M0,50 C40,49 62,38 98,40 C134,42 152,24 192,26 C232,28 256,14 320,12" />
              </svg>
              <p className="cmd-empty-line">{t("shift.outlook.empty")}</p>
            </div>
          )}
        </article>
      </section>

      {/* =================== ao vivo =================== */}
      <section className="cmd-live" aria-labelledby="cmd-live-title">
        <h2 id="cmd-live-title" className="cmd-sr">
          {t("shift.live.title")}
        </h2>
        <ul>
          {domains.map((domain, index) => (
            <LiveTile
              key={domain.id}
              domain={domain}
              index={index}
              onLight={setLitDomain}
              onOpen={() => {
                setDomainFor(domain);
                setDrawer("domain");
              }}
            />
          ))}
        </ul>
      </section>

      {/*
        =================== prioridade + fila + resultados ===================

        TURNO CALMO NAO OCUPA MEIA TELA PARA DIZER QUE ESTA CALMO.

        Sem decisao pendente, sem fila e sem resultado, uma faixa basta. Com
        decisao, a coluna da esquerda e o que fazer AGORA e a da direita e o
        que vem depois (a fila) e o que ja aconteceu (os resultados): a fila
        deixou de ser uma caixa larga com um terco usado embaixo da dobra.

        A faixa nao repete o "Ver resumo do turno" (12/10/2026): o botao ja
        esta no cartao do estado, logo acima, e os dois juntos na mesma tela
        pareciam duas acoes diferentes.
      */}
      {quiet ? (
        <section className="cmd-allclear" aria-labelledby="cmd-allclear-title">
          <span className="cmd-allclear-mark" aria-hidden="true">
            <CircleCheck size={24} />
          </span>
          <div>
            <strong id="cmd-allclear-title">{t("shift.priority.clear")}</strong>
            <p>{t("shift.priority.clearBody")}</p>
          </div>
        </section>
      ) : (
        <section className="cmd-focus">
          <article
            className="cmd-priority"
            aria-labelledby="cmd-priority-title"
          >
            <header>
              <h2 id="cmd-priority-title">{t("shift.priority.title")}</h2>
              {priorities.length > 1 && (
                <span className="cmd-count">
                  {t("shift.priority.count", { count: priorities.length })}
                </span>
              )}
            </header>
            {top ? (
              <PriorityBody
                key={top.id}
                priority={top}
                busy={props.actionBusy || props.feedbackPending}
                onRun={() => runPriority(top)}
                onWhy={() => {
                  setTrailFor(top);
                  setDrawer("trail");
                }}
                onDismiss={
                  top.actionId
                    ? () => props.onDismissAction(top.actionId as string)
                    : top.kind === "briefing"
                      ? () => props.onFeedback("REJECTED")
                      : undefined
                }
                onOpenTable={props.onOpenTable}
              />
            ) : (
              <div className="cmd-priority-clear">
                <CircleCheck size={22} aria-hidden="true" />
                <strong>{t("shift.priority.clear")}</strong>
                <p>{t("shift.priority.clearBody")}</p>
              </div>
            )}
            {props.actionError && (
              <p className="cmd-inline-error" role="alert">
                {props.actionError}
              </p>
            )}
          </article>

          <div className="cmd-side">
            {/*
              A fila so aparece quando TEM fila. Uma caixa com titulo, borda e
              uma frase dizendo "nenhuma outra decisao" e ruido com moldura.
            */}
            {rest.length > 0 && (
              <section className="cmd-queue" aria-labelledby="cmd-queue-title">
                <header>
                  <h2 id="cmd-queue-title">
                    <ListChecks size={16} aria-hidden="true" />
                    {t("shift.queue.title")}
                  </h2>
                </header>
                {(["now", "soon", "watch"] as QueueBucket[]).map((bucket) => {
                  const items = rest.filter((item) => item.bucket === bucket);
                  if (items.length === 0) return null;
                  return (
                    <div key={bucket} className="cmd-queue-group">
                      <h3>{bucketLabel(t, bucket)}</h3>
                      <ul>
                        {items.map((item, index) => (
                          <li
                            key={item.id}
                            data-tone={item.tone}
                            style={{ "--cmd-i": index } as CSSProperties}
                          >
                            <span className="cmd-queue-dot" aria-hidden="true" />
                            <div className="cmd-queue-text">
                              <strong>{item.headline}</strong>
                              <small>{item.proposal}</small>
                            </div>
                            <div className="cmd-queue-actions">
                              <button
                                type="button"
                                className="cmd-link"
                                onClick={() => {
                                  setTrailFor(item);
                                  setDrawer("trail");
                                }}
                              >
                                {t("shift.priority.whyShort")}
                              </button>
                              <Button
                                size="sm"
                                variant={
                                  item.kind === "nudge" ? "secondary" : "primary"
                                }
                                disabled={!item.allowed || props.actionBusy}
                                onClick={() => runPriority(item)}
                              >
                                {item.allowed
                                  ? item.actionLabel
                                  : t("shift.priority.blocked")}
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </section>
            )}

            <aside className="cmd-results" aria-labelledby="cmd-results-title">
              <h2 id="cmd-results-title">{t("shift.results.title")}</h2>
              {results.length > 0 ? (
                <ul>
                  {results.map((result, index) => (
                    <li
                      key={result.id}
                      data-outcome={result.outcome}
                      style={{ "--cmd-i": index } as CSSProperties}
                    >
                      <span className="cmd-results-node" aria-hidden="true" />
                      <div>
                        <strong>{result.title}</strong>
                        <small>{result.detail}</small>
                      </div>
                      <time dateTime={result.at}>{whenLabel(result.at)}</time>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="cmd-empty-line">{t("shift.results.empty")}</p>
              )}
              {props.economics && props.economics.resolved > 0 && (
                <button
                  type="button"
                  className="cmd-link"
                  onClick={() => setDrawer("learnings")}
                >
                  {t("shift.results.openImpact")}
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              )}
            </aside>
          </div>
        </section>
      )}

      {/* =================== confirmacao antes de executar =================== */}
      <DialogPresence>{confirming && (
        <ConfirmDialog
          title={confirming.actionLabel}
          icon={<Sparkles size={18} />}
          description={
            <>
              <span className="cmd-confirm-what">{confirming.consequence}</span>
              <span className="cmd-confirm-revert">
                {confirming.reversibility === "reversible" ? (
                  <>
                    <Undo2 size={14} aria-hidden="true" />
                    {t("shift.confirm.reversible")}
                  </>
                ) : confirming.reversibility === "irreversible" ? (
                  <>
                    <TriangleAlert size={14} aria-hidden="true" />
                    {t("shift.confirm.irreversible")}
                  </>
                ) : (
                  <>
                    <CircleHelp size={14} aria-hidden="true" />
                    {t("shift.confirm.unknownRevert")}
                  </>
                )}
              </span>
            </>
          }
          confirmLabel={confirming.actionLabel}
          cancelLabel={t("shift.confirm.cancel")}
          tone={
            confirming.reversibility === "irreversible" ? "danger" : "primary"
          }
          busy={props.actionBusy || props.feedbackPending}
          onConfirm={confirmPriority}
          onClose={() => setConfirming(null)}
        />
      )}</DialogPresence>

      {/* =================== gavetas =================== */}
      <DialogPresence>{drawer === "trail" && trailFor && (
        <ShiftDrawer
          title={t("shift.priority.why")}
          subtitle={trailFor.headline}
          icon={<Sparkles size={18} />}
          onClose={() => setDrawer(null)}
        >
          <TrailBody priority={trailFor} />
        </ShiftDrawer>
      )}</DialogPresence>

      <DialogPresence>{drawer === "domain" && selectedDomain && (
        <ShiftDrawer
          title={selectedDomain.label}
          subtitle={selectedDomain.detail}
          icon={<Table2 size={18} />}
          onClose={() => setDrawer(null)}
        >
          <DomainBody
            domain={selectedDomain}
            data={data}
            stock={props.sources.stock.state === "ready" ? props.stock : null}
            labor={
              laborSource.state === "ready" && selectedDomain.hasValue
                ? laborSource.data
                : null
            }
            deliveryLate={deliveryQuery.data?.intel.late.length ?? 0}
          />
        </ShiftDrawer>
      )}</DialogPresence>

      <DialogPresence>{drawer === "summary" && (
        <ShiftDrawer
          title={t("shift.menu.summary")}
          subtitle={props.daily?.date}
          icon={<CalendarRange size={18} />}
          width="lg"
          onClose={() => setDrawer(null)}
          footer={
            <Button
              variant="secondary"
              size="sm"
              icon={<RotateCcw size={14} />}
              disabled={props.dailyLoading}
              onClick={props.onRefreshDaily}
            >
              {props.dailyLoading
                ? t("shift.summary.refreshing")
                : t("shift.summary.refresh")}
            </Button>
          }
        >
          {props.daily ? (
            <DailySummary summary={props.daily} />
          ) : (
            <p className="cmd-empty-line">
              {props.dailyLoading
                ? t("shift.summary.loading")
                : t("shift.summary.empty")}
            </p>
          )}
        </ShiftDrawer>
      )}</DialogPresence>

      <DialogPresence>{drawer === "outlook" && (
        <ShiftDrawer
          title={t("shift.menu.outlook")}
          subtitle={outlook?.reading}
          icon={<TrendingUp size={18} />}
          width="lg"
          onClose={() => setDrawer(null)}
        >
          <OutlookBody
            outlook={outlook}
            forecast={props.forecast}
            profile={props.profile}
          />
        </ShiftDrawer>
      )}</DialogPresence>

      <DialogPresence>{drawer === "learnings" && (
        <ShiftDrawer
          title={t("shift.menu.learnings")}
          subtitle={t("shift.learn.subtitle")}
          icon={<BookOpenText size={18} />}
          width="lg"
          onClose={() => setDrawer(null)}
        >
          <ShiftLearnings
            hypotheses={props.hypotheses}
            learning={props.learning}
            learningArms={props.learningArms}
            observedAssociationArms={props.observedAssociationArms}
            economics={props.economics}
          />
        </ShiftDrawer>
      )}</DialogPresence>

      <DialogPresence>{drawer === "autonomy" && (
        <ShiftDrawer
          title={t("shift.menu.autonomy")}
          subtitle={t("shift.autonomy.subtitle")}
          icon={<ShieldCheck size={18} />}
          width="lg"
          onClose={() => setDrawer(null)}
        >
          <ShiftAutonomy
            autonomy={props.autonomy}
            autopilot={props.autopilot}
            initiative={props.initiative}
            canManage={props.canManageAutopilot}
            busy={props.autopilotBusy}
            error={props.autopilotError}
            onToggle={props.onToggleAutopilot}
            onEmergencyStop={props.onEmergencyStopAutopilot}
            onResume={props.onResumeAutopilot}
            onOpenAudit={() => setDrawer("audit")}
            initiativeBusy={props.initiativeBusy}
            canManageInitiative={props.canManageInitiative}
            onInitiativeConfig={props.onInitiativeConfig}
          />
        </ShiftDrawer>
      )}</DialogPresence>

      <DialogPresence>{drawer === "diagnostics" && (
        <ShiftDrawer
          title={t("shift.menu.diagnostics")}
          subtitle={t("shift.diag.subtitle")}
          icon={<Stethoscope size={18} />}
          width="lg"
          onClose={() => setDrawer(null)}
        >
          <ShiftDiagnostics
            briefing={props.briefing}
            daily={props.daily}
            metacognition={props.metacognition}
            realtimeActive={props.realtimeActive}
            lastRead={lastRead}
          />
        </ShiftDrawer>
      )}</DialogPresence>

      <DialogPresence>{drawer === "audit" && (
        <ShiftDrawer
          title={t("shift.menu.audit")}
          subtitle={t("shift.audit.subtitle")}
          icon={<FileClock size={18} />}
          width="lg"
          onClose={() => setDrawer(null)}
        >
          <AuditBody
            episodes={props.episodes}
            council={props.council}
            councilLoading={props.councilLoading}
            onDeliberate={props.onDeliberate}
            agents={props.agents}
          />
        </ShiftDrawer>
      )}</DialogPresence>

      <DialogPresence>{drawer === "menu" && props.menu && (
        <ShiftDrawer
          title={t("shift.menu.menuEngineering")}
          icon={<UtensilsCrossed size={18} />}
          width="lg"
          onClose={() => setDrawer(null)}
        >
          <MenuEngineering matrix={props.menu} />
        </ShiftDrawer>
      )}</DialogPresence>

      <DialogPresence>{drawer === "benchmark" && props.benchmark && (
        <ShiftDrawer
          title={t("shift.menu.benchmark")}
          icon={<BarChart3 size={18} />}
          width="lg"
          onClose={() => setDrawer(null)}
        >
          <Benchmark data={props.benchmark} />
        </ShiftDrawer>
      )}</DialogPresence>
    </div>
  );
}

/* ========================================================================== */
/* Pecas                                                                      */
/* ========================================================================== */

/** O menu "Paineis": fecha ao escolher, ao clicar fora e no Esc. */
function PanelsMenu({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const menuRef = useRef<HTMLDetailsElement | null>(null);
  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    };
    const onKey = (event: KeyboardEvent) => {
      const menu = menuRef.current;
      if (event.key !== "Escape" || !menu?.open) return;
      menu.open = false;
      menu.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <details className="cmd-menu" ref={menuRef}>
      <summary aria-label={t("shift.menu.aria")}>
        <MoreHorizontal size={18} aria-hidden="true" />
        <span>{t("shift.menu.label")}</span>
      </summary>
      <div className="cmd-menu-list">{children}</div>
    </details>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.currentTarget.closest("details")?.removeAttribute("open");
        onClick();
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

/** Minutos desde a ultima leitura, recalculado sozinho a cada 30s. */
function useStaleMinutes(value: string | null): number | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!value) return null;
  const parsed = new Date(value).getTime();
  if (!Number.isFinite(parsed)) return null;
  return Math.floor(Math.max(0, Date.now() - parsed) / 60_000);
}

/**
 * "Atualizado ha 3 horas", e nao "ha 128679 minutos": a leitura parada ha
 * dias aparecia contada em minutos, um numero que ninguem le.
 */
function FreshnessLabel({ value }: { value: string | null }) {
  const { t } = useTranslation();
  const minutes = useStaleMinutes(value);
  if (minutes == null) {
    return <>{t("shift.freshness.none")}</>;
  }
  if (minutes < 1) return <>{t("shift.freshness.now")}</>;
  return <>{t("shift.freshness.ago", { ago: agoPhrase(t, minutes) })}</>;
}

/** Hora quando foi hoje (no calendario da filial); data e hora quando nao. */
function whenLabel(value: string): string {
  return branchDateKey(value) === currentBranchDateKey()
    ? formatTime(value)
    : formatDateTime(value);
}

const DOMAIN_ICON: Record<LiveDomainId, typeof Armchair> = {
  salon: Armchair,
  kitchen: ChefHat,
  orders: ReceiptText,
  delivery: Bike,
  stock: Package,
  team: Users,
  cash: Wallet,
};

/**
 * UM BLOCO DA FAIXA AO VIVO. O numero ROLA ate o valor (cada digito numa
 * coluna, como um contador), o icone gira para o lugar, e a mudanca de uma
 * leitura para a outra acende a brasa do sistema (`useOperationalChangeMotion`)
 * em vez de so trocar o texto. Passar por ele acende o arco dele no anel.
 */
function LiveTile({
  domain,
  index,
  onOpen,
  onLight,
}: {
  domain: LiveDomain;
  index: number;
  onOpen: () => void;
  onLight: (id: LiveDomainId | null) => void;
}) {
  const { t } = useTranslation();
  const tileRef = useOperationalChangeMotion<HTMLButtonElement>(
    domain.id,
    domain.hasValue ? domain.value : "",
  );
  const Icon = DOMAIN_ICON[domain.id];
  return (
    <li style={{ "--cmd-i": index } as CSSProperties}>
      <button
        ref={tileRef}
        type="button"
        data-state={domain.state}
        data-domain={domain.id}
        onClick={onOpen}
        onPointerEnter={() => onLight(domain.id)}
        onPointerLeave={() => onLight(null)}
        onFocus={() => onLight(domain.id)}
        onBlur={() => onLight(null)}
      >
        <span className="cmd-live-label">
          <span className="cmd-live-icon" aria-hidden="true">
            <Icon size={16} />
          </span>
          <span className="cmd-live-name">{domain.label}</span>
          {domain.needsAction && (
            <i
              className="cmd-live-flag"
              aria-label={t("shift.live.needsAction")}
            />
          )}
        </span>
        <strong data-empty={!domain.hasValue}>
          {domain.hasValue ? <RollingValue value={domain.value} /> : domain.value}
        </strong>
        <small>{domain.detail}</small>
        {domain.floor && <SalonFloor floor={domain.floor} />}
        {domain.comparison && (
          <em data-tone={domain.comparisonTone}>{domain.comparison}</em>
        )}
        <ChevronRight className="cmd-live-go" size={16} aria-hidden="true" />
      </button>
    </li>
  );
}

/**
 * O CONTADOR. Cada digito e uma coluna de 0 a 9 que desliza ate o valor; o
 * resto (R$, virgula, %, "min") fica parado. Quando a leitura muda, as colunas
 * rolam do valor antigo para o novo. O leitor de tela le o valor inteiro, uma
 * vez: as colunas sao decorativas.
 */
function RollingValue({ value }: { value: string }) {
  const chars = [...value];
  let digit = 0;
  return (
    <>
      <span className="cmd-sr">{value}</span>
      <span className="cmd-roll" aria-hidden="true">
        {chars.map((char, position) => {
          // Chave contada da DIREITA: "9" -> "10" mantem a coluna das unidades.
          const key = chars.length - position;
          if (char < "0" || char > "9") {
            return (
              <span key={`c${key}`} className="cmd-roll-char">
                {char}
              </span>
            );
          }
          digit += 1;
          return (
            <span
              key={`d${key}`}
              className="cmd-roll-digit"
              style={{ "--cmd-d": Number(char), "--cmd-k": digit } as CSSProperties}
            >
              <span className="cmd-roll-strip">
                {"0123456789".split("").map((n) => (
                  <span key={n}>{n}</span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </>
  );
}

/**
 * O SALAO EM MINIATURA: uma casa por mesa, acesa pelo estado dela (ocupada,
 * pedindo atendimento, esperando a conta, por limpar, livre). As casas acendem
 * em sequencia quando o bloco entra. Decorativo: o numero e a frase do bloco
 * ja dizem o mesmo em palavras.
 */
function SalonFloor({ floor }: { floor: NonNullable<LiveDomain["floor"]> }) {
  const cells: Array<"payment" | "service" | "occupied" | "dirty" | "free"> = [];
  const total =
    floor.payment + floor.service + floor.occupied + floor.dirty + floor.free;
  if (total === 0) return null;
  // Ate 32 casas; salao maior vira proporcao, sem perder quem pede atencao.
  const scale = total > 32 ? 32 / total : 1;
  const push = (kind: (typeof cells)[number], count: number) => {
    const n = count > 0 ? Math.max(1, Math.round(count * scale)) : 0;
    for (let i = 0; i < n; i += 1) cells.push(kind);
  };
  push("payment", floor.payment);
  push("service", floor.service);
  push("occupied", floor.occupied);
  push("dirty", floor.dirty);
  push("free", floor.free);
  return (
    <span className="cmd-floor" aria-hidden="true">
      {cells.slice(0, 32).map((kind, index) => (
        <i
          key={index}
          data-kind={kind}
          style={{ "--cmd-c": index } as CSSProperties}
        />
      ))}
    </span>
  );
}

/**
 * O ANEL DO TURNO. Um arco por area, na ordem da faixa ao vivo, pintado pelo
 * estado dela. Uma varredura passa e cada arco se desenha quando ela chega;
 * depois o anel so respira. A area sob o cursor engrossa o proprio arco.
 */
function ShiftRing({
  domains,
  lit,
}: {
  domains: readonly LiveDomain[];
  lit: LiveDomainId | null;
}) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const count = Math.max(domains.length, 1);
  const slot = circumference / count;
  const gap = count > 1 ? Math.min(7, slot * 0.18) : 0;
  return (
    <svg className="cmd-ring" viewBox="0 0 100 100">
      <circle className="cmd-ring-base" cx="50" cy="50" r={radius} />
      {domains.map((domain, index) => (
        <circle
          key={domain.id}
          className="cmd-ring-seg"
          data-state={domain.state}
          data-lit={lit === domain.id ? "" : undefined}
          cx="50"
          cy="50"
          r={radius}
          strokeDasharray={`${(slot - gap).toFixed(2)} ${(circumference - slot + gap).toFixed(2)}`}
          strokeDashoffset={(-index * slot - gap / 2).toFixed(2)}
          style={{ "--cmd-seg": index, "--cmd-segs": count } as CSSProperties}
        />
      ))}
      <line className="cmd-ring-sweep" x1="50" y1="50" x2="96" y2="50" />
    </svg>
  );
}

function PriorityBody({
  priority,
  busy,
  onRun,
  onWhy,
  onDismiss,
  onOpenTable,
}: {
  priority: Priority;
  busy: boolean;
  onRun: () => void;
  onWhy: () => void;
  onDismiss?: () => void;
  onOpenTable?: (tableId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="cmd-priority-body" data-tone={priority.tone}>
      <div className="cmd-priority-head">
        <span className="cmd-priority-icon" aria-hidden="true">
          {priority.tone === "critical" ? (
            <TriangleAlert size={18} />
          ) : priority.tone === "warning" ? (
            <Clock3 size={18} />
          ) : (
            <Sparkles size={18} />
          )}
        </span>
        <div className="cmd-priority-titles">
          <strong className="cmd-priority-headline">{priority.headline}</strong>
          {priority.window && (
            <span className="cmd-priority-window">
              <Timer size={14} aria-hidden="true" />
              {priority.window}
            </span>
          )}
        </div>
      </div>

      <p className="cmd-priority-proposal">{priority.proposal}</p>

      {priority.evidence.length > 0 && (
        <dl className="cmd-priority-evidence">
          {priority.evidence.slice(0, 4).map((line, index) => (
            <div
              key={`${line.label}:${line.value}`}
              style={{ "--cmd-i": index } as CSSProperties}
            >
              <dt>{line.label}</dt>
              <dd>{line.value}</dd>
            </div>
          ))}
        </dl>
      )}

      <p
        className="cmd-priority-impact"
        data-measured={priority.impact.measured}
      >
        {priority.impact.measured ? (
          <TrendingUp size={15} aria-hidden="true" />
        ) : (
          <Info size={15} aria-hidden="true" />
        )}
        <span>{priority.impact.text}</span>
      </p>

      <div className="cmd-priority-meta">
        <span>{confidenceLabel(t, priority.confidence)}</span>
        <span aria-hidden="true">·</span>
        <span>{priority.confidenceNote}</span>
      </div>

      {!priority.allowed && priority.blockedReason && (
        <p className="cmd-priority-blocked">{priority.blockedReason}</p>
      )}

      <div className="cmd-priority-actions">
        <Button
          variant="primary"
          disabled={!priority.allowed || busy}
          onClick={onRun}
        >
          {priority.allowed
            ? priority.actionLabel
            : t("shift.priority.blocked")}
        </Button>
        <Button variant="secondary" onClick={onWhy}>
          {t("shift.priority.why")}
        </Button>
        {priority.tableId && onOpenTable && (
          <Button
            variant="ghost"
            icon={<ArrowRight size={15} />}
            onClick={() => onOpenTable(priority.tableId as string)}
          >
            {t("shift.priority.openTable")}
          </Button>
        )}
        {onDismiss && (
          <Button variant="ghost" disabled={busy} onClick={onDismiss}>
            {t("shift.priority.notNow")}
          </Button>
        )}
      </div>
    </div>
  );
}

function TrailBody({ priority }: { priority: Priority }) {
  const { t } = useTranslation();
  const roleLabel: Record<string, string> = {
    observation: t("shift.trail.role.observation"),
    prediction: t("shift.trail.role.prediction"),
    recommendation: t("shift.trail.role.recommendation"),
    validation: t("shift.trail.role.validation"),
  };
  return (
    <div className="cmd-trail">
      {priority.trail.length > 0 ? (
        <ol>
          {priority.trail.map((step) => (
            <li key={`${step.role}:${step.agent}`} data-role={step.role}>
              <header>
                <strong>{roleLabel[step.role]}</strong>
                <span>{step.agent}</span>
              </header>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="cmd-empty-line">{t("shift.trail.empty")}</p>
      )}

      <section className="cmd-trail-what">
        <h3>{t("shift.trail.whatHappens")}</h3>
        <p>{priority.consequence}</p>
      </section>

      {priority.evidence.length > 0 && (
        <section className="cmd-trail-what">
          <h3>{t("shift.trail.dataUsed")}</h3>
          <dl className="cmd-priority-evidence">
            {priority.evidence.map((line) => (
              <div key={`${line.label}:${line.value}`}>
                <dt>{line.label}</dt>
                <dd>{line.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <p className="cmd-caveat">
        <Info size={14} aria-hidden="true" />
        {t("shift.trail.caveat")}
      </p>
    </div>
  );
}

/**
 * Grafico de procura × capacidade. SVG puro: sem biblioteca, com leitura em
 * texto ao lado e uma tabela alternativa para quem usa leitor de tela — um
 * grafico sem interpretacao nao e informacao, e um grafico sem tabela nao e
 * acessivel.
 *
 * O desenho (11/10/2026): a curva tem folga em cima (encostada no teto ela
 * lia como "cheio" o tempo todo), a linha de capacidade tem nome, o "agora"
 * e o pico sao pontos marcados, e o eixo diz as horas. A curva se desenha da
 * esquerda para a direita com um ponto na ponta, como uma caneta.
 */
function OutlookChart({
  outlook,
  nowMs,
}: {
  outlook: NonNullable<ReturnType<typeof buildOutlook>>;
  nowMs: number;
}) {
  const { t } = useTranslation();
  const width = 320;
  const height = 100;
  const capacity = outlook.points[0]?.capacity ?? 0;
  const peakDemand = Math.max(0, ...outlook.points.map((point) => point.demand));
  /*
   * SEM PROCURA PREVISTA NAO SE DESENHA CAIXA VAZIA.
   *
   * Com todas as janelas em zero, o SVG virava um retangulo com dois riscos e
   * nada entre eles — parecia defeito de renderizacao. A frase de leitura logo
   * abaixo ("Nenhuma pressao de ocupacao prevista...") ja diz o mesmo, melhor.
   */
  if (capacity <= 1 && peakDemand === 0) {
    return null;
  }
  // O eixo e o TEMPO (agora -> +90 min), nao a ordem das janelas.
  const series = [
    ...(outlook.nowDemand != null
      ? [{ atMin: 0, demand: outlook.nowDemand }]
      : []),
    ...outlook.points.map((point) => ({
      atMin: point.atMin,
      demand: point.demand,
    })),
  ];
  const span = Math.max(90, ...series.map((point) => point.atMin));
  const top =
    Math.max(capacity, peakDemand, outlook.nowDemand ?? 0, 1) * 1.22;
  const coords = series.map((point) => ({
    x: (point.atMin / span) * width,
    y: height - (point.demand / top) * height,
  }));
  const line = coords
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${point.x.toFixed(1)},${point.y.toFixed(1)}`,
    )
    .join(" ");
  const first = coords[0] ?? { x: 0, y: height };
  const last = coords.at(-1) ?? first;
  /* A area sob a linha da o volume: uma linha sozinha em cima do zero le como
     "grafico quebrado", e nao como "sem procura prevista". */
  const area = `${line} L${last.x.toFixed(1)},${height} L${first.x.toFixed(1)},${height} Z`;
  const capacityY = height - (capacity / top) * height;
  const peakIndex = series.findIndex(
    (point, index) =>
      point.demand === peakDemand && (outlook.nowDemand == null || index > 0),
  );
  const peak = peakIndex >= 0 ? coords[peakIndex] : null;
  const over = capacity > 0 && peakDemand >= capacity;
  const at = (value: number, total: number) =>
    `${((value / total) * 100).toFixed(2)}%`;

  return (
    <figure className="cmd-chart" data-over={over ? "" : undefined}>
      <div className="cmd-chart-plot">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={outlook.reading}
        >
          <path className="cmd-chart-area" d={area} />
          <line
            className="cmd-chart-capacity"
            x1="0"
            x2={width}
            y1={capacityY}
            y2={capacityY}
          />
        </svg>
        {/* A curva mora numa camada propria: e ela que se desenha da
            esquerda para a direita, por cima do volume ja assentado. */}
        <svg
          className="cmd-chart-line"
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path className="cmd-chart-demand" d={line} />
        </svg>
        {capacity > 0 && (
          <span
            className="cmd-chart-cap"
            style={{ "--cmd-y": at(capacityY, height) } as CSSProperties}
            aria-hidden="true"
          >
            {t("shift.outlook.capacityLine", { count: capacity })}
          </span>
        )}
        {outlook.nowDemand != null && (
          <span
            className="cmd-chart-now"
            style={
              {
                "--cmd-x": at(first.x, width),
                "--cmd-y": at(first.y, height),
              } as CSSProperties
            }
            aria-hidden="true"
          />
        )}
        {peak && (
          <span
            className="cmd-chart-peak"
            style={
              {
                "--cmd-x": at(peak.x, width),
                "--cmd-y": at(peak.y, height),
              } as CSSProperties
            }
            aria-hidden="true"
          />
        )}
      </div>
      <div className="cmd-chart-axis" aria-hidden="true">
        {series.map((point, index) => (
          <span
            key={point.atMin}
            style={
              {
                "--cmd-i": index,
                "--cmd-x": at((point.atMin / span) * width, width),
              } as CSSProperties
            }
          >
            {point.atMin === 0
              ? t("shift.outlook.now")
              : formatTime(nowMs + point.atMin * 60_000)}
          </span>
        ))}
      </div>
      <figcaption className="cmd-sr">{outlook.reading}</figcaption>
      <table className="cmd-sr">
        <caption>{t("shift.outlook.tableCaption")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("shift.outlook.when")}</th>
            <th scope="col">{t("shift.outlook.demand")}</th>
            <th scope="col">{t("shift.outlook.capacity")}</th>
          </tr>
        </thead>
        <tbody>
          {outlook.points.map((point) => (
            <tr key={point.atMin}>
              <td>{point.atMin} min</td>
              <td>{point.demand}</td>
              <td>{point.capacity}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function OutlookBody({
  outlook,
  forecast,
  profile,
}: {
  outlook: ReturnType<typeof buildOutlook>;
  forecast: BrainOccupancyForecast | null;
  profile: BrainOperatingProfile | null;
}) {
  const { t } = useTranslation();
  if (!outlook || !forecast) {
    return (
      <EmptyState
        title={t("shift.outlook.emptyTitle")}
        description={t("shift.outlook.emptyBody")}
      />
    );
  }
  return (
    <div className="cmd-outlook-full">
      <p className="cmd-outlook-reading">{outlook.reading}</p>
      {outlook.staffing && (
        <p className="cmd-outlook-staffing">
          {t("shift.outlook.staffing", {
            minutes: outlook.staffing.atMin,
            waiters: outlook.staffing.waiters,
            kitchen: outlook.staffing.kitchen,
          })}
        </p>
      )}
      <table className="cmd-table">
        <thead>
          <tr>
            <th scope="col">{t("shift.outlook.when")}</th>
            <th scope="col">{t("shift.outlook.demand")}</th>
            <th scope="col">{t("shift.outlook.free")}</th>
            <th scope="col">{t("shift.outlook.departures")}</th>
          </tr>
        </thead>
        <tbody>
          {outlook.points.map((window) => (
            <tr key={window.atMin}>
              <td>{window.atMin} min</td>
              <td>{window.demand}</td>
              <td>{window.expectedFree}</td>
              <td>{window.departures}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="cmd-caveat">
        <Info size={14} aria-hidden="true" />
        {profile
          ? t("shift.outlook.basis", {
              sessions: profile.sessionsSampled,
              days: profile.windowDays,
            })
          : t("shift.outlook.noBasis")}
      </p>
    </div>
  );
}

function DomainBody({
  domain,
  data,
  stock,
  labor,
  deliveryLate,
}: {
  domain: LiveDomain;
  data: ReturnType<typeof useBrainDashboard>;
  stock: StockForecast | null;
  labor: Awaited<ReturnType<typeof api.aiLaborPlan>> | null;
  deliveryLate: number;
}) {
  const { t } = useTranslation();

  if (!domain.hasValue) return <DomainSummary domain={domain} />;

  if (domain.id === "stock" && stock) {
    return <StockRisk forecast={stock} />;
  }

  if (domain.id === "kitchen") {
    const groups: Array<[string, typeof data.kitchenFlow.fila]> = [
      [t("shift.domain.kitchen.queue"), data.kitchenFlow.fila],
      [t("shift.domain.kitchen.making"), data.kitchenFlow.emPreparo],
      [t("shift.domain.kitchen.ready"), data.kitchenFlow.pronto],
    ];
    return (
      <div className="cmd-domain">
        <DomainSummary domain={domain} />
        {groups.map(([label, tickets]) => (
          <section key={label}>
            <h3>
              {label} <span>{tickets.length}</span>
            </h3>
            {tickets.length > 0 ? (
              <ul className="cmd-domain-tickets">
                {tickets.slice(0, 8).map((ticket) => (
                  <li key={ticket.id}>
                    <strong>{ticket.name}</strong>
                    <small>
                      {ticket.table} · {ticket.code}
                    </small>
                    <time>{ticket.elapsedLabel}</time>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cmd-empty-line">{t("shift.domain.kitchen.none")}</p>
            )}
          </section>
        ))}
      </div>
    );
  }

  if (domain.id === "team" && labor) {
    return (
      <div className="cmd-domain">
        <DomainSummary domain={domain} />
        <table className="cmd-table">
          <thead>
            <tr>
              <th scope="col">{t("shift.outlook.when")}</th>
              <th scope="col">{t("shift.domain.team.salon")}</th>
              <th scope="col">{t("shift.domain.team.kitchen")}</th>
            </tr>
          </thead>
          <tbody>
            {labor.windows
              .filter(
                (window) =>
                  window.atMin >
                  (Date.now() - Date.parse(labor.basedOnForecastAt)) / 60_000,
              )
              .map((window) => (
                <tr key={window.atMin}>
                  <td>
                    {Math.ceil(
                      window.atMin -
                        (Date.now() - Date.parse(labor.basedOnForecastAt)) /
                          60_000,
                    )}{" "}
                    min
                  </td>
                  <td>{window.waiters}</td>
                  <td>{window.kitchen}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (domain.id === "delivery") {
    return (
      <div className="cmd-domain">
        <DomainSummary domain={domain} />
        <p className="cmd-empty-line">
          {deliveryLate > 0
            ? t("shift.domain.delivery.lateBody", {
                count: deliveryLate,
              })
            : t("shift.domain.delivery.okBody")}
        </p>
      </div>
    );
  }

  return (
    <div className="cmd-domain">
      <DomainSummary domain={domain} />
      <p className="cmd-empty-line">{t("shift.domain.genericBody")}</p>
    </div>
  );
}

function DomainSummary({ domain }: { domain: LiveDomain }) {
  return (
    <div className="cmd-domain-summary" data-state={domain.state}>
      <strong>{domain.value}</strong>
      <span>{domain.detail}</span>
      {domain.comparison && <em>{domain.comparison}</em>}
    </div>
  );
}

function AuditBody({
  episodes,
  council,
  councilLoading,
  onDeliberate,
  agents,
}: {
  episodes: readonly Episode[];
  council: Deliberation | null;
  councilLoading: boolean;
  onDeliberate: () => void;
  agents: readonly AgentStatus[];
}) {
  const { t } = useTranslation();
  return (
    <div className="cmd-audit">
      <section>
        <h3>{t("shift.audit.signals")}</h3>
        <ul className="cmd-audit-signals">
          {agents.map((agent) => (
            <li key={agent.key} data-state={agent.state}>
              <strong>{agent.name}</strong>
              <small>{agent.metric}</small>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3>{t("shift.audit.timeline")}</h3>
        {episodes.length > 0 ? (
          <ol className="cmd-audit-timeline">
            {episodes.slice(0, 20).map((episode) => (
              <li key={episode.id}>
                <time dateTime={episode.at}>{formatDateTime(episode.at)}</time>
                <div>
                  <strong>{episode.action?.title ?? episode.trigger}</strong>
                  <p>{episode.context.note}</p>
                  {episode.action && (
                    <small>
                      {t("shift.audit.by", {
                        actor: episode.action.by,
                      })}
                    </small>
                  )}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="cmd-empty-line">{t("shift.audit.empty")}</p>
        )}
      </section>

      <section>
        <h3>{t("shift.audit.council")}</h3>
        {council ? (
          <>
            <p className="cmd-audit-question">{council.question}</p>
            <ol className="cmd-audit-council">
              {council.steps.map((step, index) => (
                <li key={`${step.agentKey}:${index}`}>
                  <strong>{step.agentName}</strong>
                  <p>{step.text}</p>
                </li>
              ))}
            </ol>
            <p className="cmd-audit-conclusion">{council.conclusion}</p>
          </>
        ) : (
          <p className="cmd-empty-line">
            {councilLoading
              ? t("shift.audit.councilLoading")
              : t("shift.audit.councilEmpty")}
          </p>
        )}
        <Button
          variant="secondary"
          size="sm"
          disabled={councilLoading}
          onClick={onDeliberate}
        >
          {t("shift.audit.deliberate")}
        </Button>
      </section>
    </div>
  );
}

/** Reexporta para o contrato de teste e para quem monta a tela. */
export { SINAPSE_NAME };
export type { Priority };
