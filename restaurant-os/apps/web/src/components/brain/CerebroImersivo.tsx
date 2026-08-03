import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  Bike,
  Boxes,
  BrainCircuit,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Coins,
  Flame,
  Frame,
  Gauge,
  History as HistoryIcon,
  Layers,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  ServerCog,
  Sparkles,
  UserRound,
  Users,
  UtensilsCrossed,
  Wine,
  X,
  type LucideIcon,
} from "lucide-react";
import type {
  Edge,
  Hub,
  ImmersiveIntel,
  ImmersiveOrb,
  Region,
  RegionKey,
} from "./immersive-data";
import type { AgentStatus, Deliberation } from "../../lib/api";
import { AGENT_FALLBACK_ICON, AGENT_ICON } from "./agents";
import {
  AGENT_SATELLITES,
  buildUniverse,
  DEMO_SCENARIOS,
  domainPosition,
  type DomainKey,
  type DomainSignal,
  HORIZONS,
  LENSES,
  type LensKey,
  ORBIT,
  PHASE_LABEL,
  PIPELINE,
  type PipelineStage,
  polar,
  regionKeyForDomain,
  TONE_LABEL,
} from "./universe-model";
import "./sinapse-live.css";

export type BrainMemory = {
  size: number;
  decisions: number;
  feedbacks: number;
  acceptanceRate: number | null;
  resolutionRate: number | null;
  avgResolutionMin: number | null;
  stayMedianMin: number | null;
};

type ShiftState = "open" | "closed" | "unknown";

type UniverseState =
  | "closed"
  | "degraded"
  | "waiting"
  | "investigating"
  | "observing"
  | "healthy";

const DOMAIN_ICON: Record<DomainKey, LucideIcon> = {
  salao: Users,
  cozinha: Flame,
  bar: Wine,
  caixa: Coins,
  delivery: Bike,
  reservas: CalendarClock,
  clientes: UserRound,
  estoque: Boxes,
  cardapio: UtensilsCrossed,
};

const STATE_META: Record<
  UniverseState,
  { label: string; degraded: boolean }
> = {
  closed: { label: "Turno fechado", degraded: false },
  degraded: { label: "Degradada", degraded: true },
  waiting: { label: "Aguardando decisão", degraded: false },
  investigating: { label: "Investigando", degraded: false },
  observing: { label: "Em observação", degraded: false },
  healthy: { label: "Saudável", degraded: false },
};

function formatClock(date: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window === "undefined"
      ? false
      : window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced;
}

export function CerebroImersivo({
  regions,
  hubs,
  edges,
  orbs,
  thoughts,
  intel,
  memory,
  agents,
  council,
  shiftState = "unknown",
  onExit,
}: {
  regions: Region[];
  hubs: Hub[];
  edges: Edge[];
  orbs: ImmersiveOrb[];
  thoughts: string[];
  intel: ImmersiveIntel;
  memory: BrainMemory | null;
  agents: AgentStatus[];
  council: Deliberation | null;
  shiftState?: ShiftState;
  onExit: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();
  const [lens, setLens] = useState<LensKey>("now");
  const [selectedDomain, setSelectedDomain] = useState<DomainKey | null>(null);
  const [selectedHubId, setSelectedHubId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<"why" | "audit">("why");
  const [horizonIndex, setHorizonIndex] = useState(0);
  const [snapshotAt, setSnapshotAt] = useState(() => new Date());

  // Fora do Demo a API entrega snapshots, não uma sequência temporal. Manter o
  // universo estático evita sugerir tráfego ou causalidade que não foi observada.
  const [demo, setDemo] = useState(false);
  const [demoScenarioIndex, setDemoScenarioIndex] = useState(0);
  const [demoStageIndex, setDemoStageIndex] = useState(0);
  const [playing, setPlaying] = useState(false);

  // Pergunte ao universo (resolvido do snapshot real, sem inventar resposta).
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState<UniverseAnswer | null>(null);
  const commandRef = useRef<HTMLInputElement | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef({ x: 0, y: 0, scale: 1 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);
  const [zoomLabel, setZoomLabel] = useState(1);

  const universe = useMemo(
    () => buildUniverse(hubs, edges, intel),
    [hubs, edges, intel],
  );

  const regionByKey = useMemo(
    () => new Map(regions.map((region) => [region.key, region])),
    [regions],
  );

  const caretaker = agents.find((agent) => agent.key === "zelador");
  const localFallback = Boolean(
    caretaker &&
      `${caretaker.metric} ${caretaker.detail}`
        .toLocaleLowerCase("pt-BR")
        .includes("modo local"),
  );
  const engineDegraded = caretaker?.state === "alert";
  const activeAgents = useMemo(
    () => agents.filter((agent) => agent.state !== "idle"),
    [agents],
  );
  const activeAgentKeys = useMemo(
    () => new Set(activeAgents.map((agent) => agent.key)),
    [activeAgents],
  );
  const engineLabel = localFallback
    ? "Fallback determinístico por regras"
    : engineDegraded
      ? "Motor de linguagem degradado"
      : caretaker
        ? "Serviço de linguagem ativo"
        : "Estado do motor não informado";

  const universeState: UniverseState = useMemo(() => {
    if (shiftState === "closed") return "closed";
    if (localFallback || engineDegraded) return "degraded";
    if (universe.totalSignals === 0 && activeAgents.length === 0)
      return "observing";
    if (universe.domains.some((domain) => domain.phase === "attention"))
      return "waiting";
    if (agents.some((agent) => agent.state === "working")) return "investigating";
    return "healthy";
  }, [
    activeAgents.length,
    agents,
    engineDegraded,
    localFallback,
    shiftState,
    universe.domains,
    universe.totalSignals,
  ]);

  const closed = universeState === "closed";
  const degraded = universeState === "degraded";
  const liveMonitoring =
    !closed && !degraded && !prefersReducedMotion &&
    (universe.totalSignals > 0 || activeAgents.length > 0);

  const activeScenario = DEMO_SCENARIOS[demoScenarioIndex];
  const activeStep = activeScenario.steps[demoStageIndex];

  const selected = selectedDomain
    ? (universe.domains.find((domain) => domain.key === selectedDomain) ?? null)
    : null;
  const selectedHub = selectedHubId
    ? (hubs.find((hub) => hub.id === selectedHubId) ?? null)
    : null;

  // Domínios silenciosos ficam discretos; só os com sinal/risco ganham presença.
  const activeDomains = useMemo(
    () => universe.domains.filter((domain) => !domain.silent),
    [universe.domains],
  );

  // No modo Demo o campo precisa conter o domínio do cenário e seus destinos,
  // mesmo silenciosos — senão o pulso e o realce apontariam para o vazio.
  const fieldDomains = useMemo(() => {
    if (!demo) return activeDomains;
    const need = new Set<DomainKey>([
      activeScenario.domain,
      ...activeScenario.steps
        .map((step) => step.target)
        .filter((target): target is DomainKey => Boolean(target)),
    ]);
    const extras = universe.domains.filter(
      (domain) => domain.silent && need.has(domain.key),
    );
    return [...activeDomains, ...extras];
  }, [activeDomains, activeScenario, demo, universe.domains]);
  const hiddenSilentCount = universe.domains.length - fieldDomains.length;

  // Hubs do recorte técnico (lente Dependências / drawer).
  const lensHubs = useMemo(() => {
    if (lens === "incidents") return hubs.filter((hub) => hub.tone === "danger");
    return hubs;
  }, [hubs, lens]);
  const visibleHubs = selectedDomain
    ? lensHubs.filter(
        (hub) => regionKeyForDomain(selectedDomain) === hub.region,
      )
    : lensHubs;

  const councilRefs = useMemo(
    () => new Set(council?.steps.flatMap((step) => step.refs) ?? []),
    [council],
  );

  const highlightDomains = useMemo(() => {
    if (answer) return new Set(answer.domains);
    if (demo)
      return new Set<DomainKey>([activeStep.target ?? activeScenario.domain]);
    // Lente Incidentes: só os domínios que pedem decisão ganham presença; se
    // não há nenhum, o conjunto vazio apaga tudo — sinal honesto de "sem incidentes".
    if (lens === "incidents")
      return new Set<DomainKey>(
        activeDomains
          .filter((domain) => domain.hubs.some((hub) => hub.tone === "danger"))
          .map((domain) => domain.key),
      );
    if (selectedDomain) return new Set<DomainKey>([selectedDomain]);
    return null;
  }, [
    answer,
    demo,
    activeStep,
    activeScenario.domain,
    lens,
    activeDomains,
    selectedDomain,
  ]);

  /* --------------------------------- efeitos ------------------------------- */

  useEffect(() => {
    const requestedDemo = sessionStorage.getItem("ros-sinapse-demo") === "1";
    if (!requestedDemo) return;
    sessionStorage.removeItem("ros-sinapse-demo");
    setDemo(true);
    setDemoStageIndex(0);
    setPlaying(!prefersReducedMotion);
  }, [prefersReducedMotion]);

  useEffect(() => {
    setSnapshotAt(new Date());
  }, [agents, council, edges, hubs, intel, orbs]);

  useEffect(() => {
    if (!prefersReducedMotion) return;
    setPlaying(false);
  }, [prefersReducedMotion]);

  useEffect(() => {
    const pauseWhenHidden = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () =>
      document.removeEventListener("visibilitychange", pauseWhenHidden);
  }, []);

  // Ciclo demonstrativo curto (8–12s): avança um estágio de cada vez.
  useEffect(() => {
    if (!demo || !playing || prefersReducedMotion) return;
    const timer = window.setInterval(() => {
      setDemoStageIndex((current) => {
        if (current < PIPELINE.length - 1) return current + 1;
        setDemoScenarioIndex((scenario) => (scenario + 1) % DEMO_SCENARIOS.length);
        return 0;
      });
    }, 1100);
    return () => window.clearInterval(timer);
  }, [demo, playing, prefersReducedMotion]);

  useEffect(() => {
    if (!selectedDomain) return;
    if (universe.domains.some((domain) => domain.key === selectedDomain)) return;
    setSelectedDomain(null);
  }, [selectedDomain, universe.domains]);

  useEffect(() => {
    if (!selectedHubId) return;
    if (hubs.some((hub) => hub.id === selectedHubId)) return;
    setSelectedHubId(null);
  }, [hubs, selectedHubId]);

  const drawerOpen = Boolean(selected || selectedHub || demo);

  /* --------------------------------- ações --------------------------------- */

  const applyView = useCallback(() => {
    const view = viewRef.current;
    if (stageRef.current) {
      stageRef.current.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    }
  }, []);

  const reframe = useCallback(() => {
    viewRef.current = { x: 0, y: 0, scale: 1 };
    setZoomLabel(1);
    applyView();
  }, [applyView]);

  const zoomBy = useCallback(
    (factor: number) => {
      const next = Math.min(2.2, Math.max(0.55, viewRef.current.scale * factor));
      viewRef.current = { ...viewRef.current, scale: next };
      setZoomLabel(Math.round(next * 100) / 100);
      applyView();
    },
    [applyView],
  );

  const onStagePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement;
      if (target.closest("button, a, input, [role='tab']")) return;
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        baseX: viewRef.current.x,
        baseY: viewRef.current.y,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [],
  );

  const onStagePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      // Atualiza o transform direto no nó — sem re-render e sem rAF (60fps).
      viewRef.current = {
        ...viewRef.current,
        x: drag.baseX + (event.clientX - drag.startX),
        y: drag.baseY + (event.clientY - drag.startY),
      };
      applyView();
    },
    [applyView],
  );

  const onStagePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
    },
    [],
  );

  const onStageWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      if (!event.ctrlKey && Math.abs(event.deltaY) < 2) return;
      zoomBy(event.deltaY < 0 ? 1.08 : 0.94);
    },
    [zoomBy],
  );

  function selectDomain(key: DomainKey) {
    setSelectedHubId(null);
    setAnswer(null);
    setDrawerTab("why");
    setSelectedDomain((current) => (current === key ? null : key));
  }

  function closeDrawer() {
    setSelectedDomain(null);
    setSelectedHubId(null);
  }

  function toggleDemo() {
    setDemo((current) => {
      const next = !current;
      setDemoStageIndex(0);
      setSelectedDomain(null);
      setSelectedHubId(null);
      setAnswer(null);
      setPlaying(next ? !prefersReducedMotion : false);
      return next;
    });
  }

  function togglePlayback() {
    if (!demo) return;
    if (prefersReducedMotion) {
      setDemoStageIndex((current) => {
        if (current < PIPELINE.length - 1) return current + 1;
        setDemoScenarioIndex((s) => (s + 1) % DEMO_SCENARIOS.length);
        return 0;
      });
      return;
    }
    setPlaying((current) => !current);
  }

  function stepDemo(offset: number) {
    setPlaying(false);
    setDemoStageIndex((current) => {
      const next = current + offset;
      if (next < 0) return 0;
      if (next > PIPELINE.length - 1) return PIPELINE.length - 1;
      return next;
    });
  }

  function changeScenario(offset: number) {
    setDemoScenarioIndex(
      (current) => (current + offset + DEMO_SCENARIOS.length) % DEMO_SCENARIOS.length,
    );
    setDemoStageIndex(0);
  }

  const runAnswer = useCallback(
    (question: string) => {
      const resolved = resolveQuestion(question, universe, intel, thoughts, council);
      setAnswer(resolved);
      setSelectedDomain(null);
      setSelectedHubId(null);
    },
    [council, intel, thoughts, universe],
  );

  function onLensChange(next: LensKey) {
    setLens(next);
    setSelectedDomain(null);
    setSelectedHubId(null);
    setAnswer(null);
    if (next !== "future") setHorizonIndex(0);
  }

  // Navegação por teclado da barra de lentes (roving tabindex, padrão APG).
  function onLensKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    let nextIndex: number;
    if (event.key === "ArrowRight" || event.key === "ArrowDown")
      nextIndex = (index + 1) % LENSES.length;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp")
      nextIndex = (index - 1 + LENSES.length) % LENSES.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = LENSES.length - 1;
    else return;
    event.preventDefault();
    onLensChange(LENSES[nextIndex].key);
    const tabs =
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
        '[role="tab"]',
      );
    tabs?.[nextIndex]?.focus();
  }

  // Navegação por teclado entre os domínios (usa a contagem REAL de nós no DOM,
  // que difere de activeDomains no modo Demo).
  function onDomainKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    const nodes =
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
        "[data-domain-node]",
      );
    const count = nodes?.length ?? 0;
    if (count === 0) return;
    let nextIndex: number;
    if (event.key === "ArrowRight" || event.key === "ArrowDown")
      nextIndex = (index + 1) % count;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp")
      nextIndex = (index - 1 + count) % count;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = count - 1;
    else return;
    event.preventDefault();
    nodes?.[nextIndex]?.focus();
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (answer) setAnswer(null);
        else if (drawerOpen) closeDrawer();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [answer, drawerOpen]);

  // O palco é remontado ao sair/voltar da lente Dependências; reconcilia o
  // transform imperativo (pan/zoom) com o estado que sobreviveu ao remount.
  useEffect(() => {
    if (lens !== "dependencies") applyView();
  }, [lens, applyView]);

  const forecastReadout = useMemo(
    () => buildForecastReadout(intel, horizonIndex),
    [intel, horizonIndex],
  );

  const rootClass = [
    "sinapse-live",
    "universo",
    `state-${universeState}`,
    liveMonitoring ? "is-live" : "is-still",
    demo ? "is-demo" : "",
    drawerOpen ? "has-drawer" : "",
    selectedDomain || selectedHub ? "has-selection" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={rootClass}>
      <header className="su-header">
        <div className="su-brand">
          <button
            type="button"
            className="su-icon-button"
            onClick={onExit}
            aria-label="Sair do universo"
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
          <span className="su-brand-mark" aria-hidden="true">
            <BrainCircuit size={20} />
          </span>
          <div className="su-brand-copy">
            <span className="su-eyebrow">IA operacional</span>
            <div className="su-brand-row">
              <h1>Universo operacional da Sinapse</h1>
              {demo && <span className="su-demo-badge">Demonstração</span>}
            </div>
          </div>
        </div>

        <div className="su-status" aria-live="polite">
          <span
            className={`su-state-chip ${STATE_META[universeState].degraded ? "is-degraded" : ""} phase-${statePhase(universeState)}`}
          >
            <CircleDot size={12} aria-hidden="true" />
            {demo ? "Cenário simulado" : STATE_META[universeState].label}
          </span>
          <span className="su-status-meta" title={caretaker?.detail}>
            <ServerCog size={12} aria-hidden="true" />
            {demo ? "Motor simulado" : engineLabel}
          </span>
          <span className="su-status-meta">
            <HistoryIcon size={12} aria-hidden="true" />
            Snapshot {formatClock(snapshotAt)}
          </span>
        </div>

        <div className="su-header-actions">
          {/* A demonstração é o único caminho para ver o universo com turno
              fechado ou sem sinal, então o controle nasce junto com o cabeçalho:
              nada de revelá-lo depois de uma animação ou de uma seleção. Quem
              usa movimento reduzido (e a auditoria de navegador, que zera a
              duração das animações) nunca veria um controle que só aparece no
              fim de um efeito. `data-sinapse-demo` é o contrato do papel —
              sobrevive a re-skin, ao contrário da classe de estilo. */}
          <button
            type="button"
            className={`su-button su-demo-button ${demo ? "is-active" : ""}`}
            data-sinapse-demo
            onClick={toggleDemo}
            aria-pressed={demo}
          >
            <Sparkles size={15} aria-hidden="true" />
            {demo ? "Encerrar demo" : "Demonstração"}
          </button>
          <button
            type="button"
            className="su-icon-button"
            onClick={reframe}
            aria-label="Reenquadrar o universo"
            title="Reenquadrar"
          >
            <Frame size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="su-icon-button"
            data-sinapse-close
            onClick={onExit}
            aria-label="Fechar universo"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      {degraded && !demo && (
        <div className="su-degraded-banner" role="status">
          <Gauge size={15} aria-hidden="true" />
          <span>
            <strong>Operação degradada.</strong>{" "}
            {localFallback
              ? "O Zelador informa que a Sinapse está usando regras determinísticas locais — nenhuma conexão de modelo de linguagem ou custo é presumido nesta tela."
              : "O motor de linguagem está sob investigação. As leituras seguem determinísticas até a recuperação."}
          </span>
        </div>
      )}

      <nav
        className="su-lensbar"
        data-sinapse-modes
        role="tablist"
        aria-label="Lentes do universo"
      >
        {LENSES.map((item, index) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={lens === item.key}
            tabIndex={lens === item.key ? 0 : -1}
            className={lens === item.key ? "is-active" : ""}
            onClick={() => onLensChange(item.key)}
            onKeyDown={(event) => onLensKeyDown(event, index)}
            title={item.hint}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <main className="su-stage-wrap">
        {lens === "dependencies" ? (
          <DependenciesLens
            hubs={visibleHubs}
            edges={edges}
            regionByKey={regionByKey}
            selectedHubId={selectedHubId}
            onSelectHub={(id) => {
              setSelectedDomain(null);
              setAnswer(null);
              setDrawerTab("why");
              setSelectedHubId(id);
            }}
          />
        ) : (
          <div
            className="su-viewport"
            onPointerDown={onStagePointerDown}
            onPointerMove={onStagePointerMove}
            onPointerUp={onStagePointerUp}
            onPointerCancel={onStagePointerUp}
            onWheel={onStageWheel}
          >
            <div className="su-stage" ref={stageRef}>
              <UniverseField
                domains={fieldDomains}
                silentCount={hiddenSilentCount}
                links={universe.links}
                highlight={highlightDomains}
                selectedDomain={selectedDomain}
                activeAgentKeys={activeAgentKeys}
                lens={lens}
                demo={demo}
                demoDomain={activeScenario.domain}
                demoTarget={activeStep.target ?? activeScenario.domain}
                demoState={activeStep.state}
                councilRefs={councilRefs}
                horizonIndex={horizonIndex}
                onSelectDomain={selectDomain}
                onDomainKeyDown={onDomainKeyDown}
              />
              <CoreNode
                state={universeState}
                engineLabel={demo ? "Motor simulado" : engineLabel}
                live={liveMonitoring}
                closedAt={closed ? formatClock(snapshotAt) : null}
                activeDomains={universe.activeDomains}
                totalDomains={universe.domains.length}
                totalSignals={universe.totalSignals}
                fillsInMin={intel.fillsInMin}
                demo={demo}
                demoStep={demo ? activeStep.label : null}
                onAsk={() => commandRef.current?.focus()}
              />
            </div>

            <button
              type="button"
              className="su-silent-chip"
              onClick={() => setLens("dependencies")}
              title="Ver domínios silenciosos no grafo técnico"
              hidden={hiddenSilentCount === 0}
            >
              <Layers size={13} aria-hidden="true" />
              {hiddenSilentCount} domínio
              {hiddenSilentCount === 1 ? "" : "s"} silencios
              {hiddenSilentCount === 1 ? "o" : "os"}
            </button>

            <div className="su-zoom">
              <button type="button" className="su-icon-button" onClick={() => zoomBy(0.9)} aria-label="Afastar o universo">
                <Minus size={15} aria-hidden="true" />
              </button>
              <span aria-hidden="true">{Math.round(zoomLabel * 100)}%</span>
              <button type="button" className="su-icon-button" onClick={() => zoomBy(1.1)} aria-label="Aproximar o universo">
                <Plus size={15} aria-hidden="true" />
              </button>
            </div>

            <p className="su-canvas-note">
              {demo
                ? `Demonstração: ${activeScenario.title}. Etapa ${demoStageIndex + 1} de ${activeScenario.steps.length}.`
                : universe.totalSignals === 0
                  ? "Núcleo em observação. Não há reprodução temporal fora do modo Demo."
                  : `${universe.totalSignals} sinais reais em ${universe.activeDomains} domínios. Não há reprodução temporal fora do modo Demo.`}
            </p>
          </div>
        )}

        {lens === "future" && !demo && (
          <FutureScrubber
            index={horizonIndex}
            onChange={setHorizonIndex}
            reduced={prefersReducedMotion}
            readout={forecastReadout}
          />
        )}

        {(lens === "memory" || lens === "learning") && !demo && (
          <LensOverlay lens={lens} memory={memory} intel={intel} />
        )}

        {demo && (
          <DemoControls
            scenarioIndex={demoScenarioIndex}
            stageIndex={demoStageIndex}
            playing={playing}
            reduced={prefersReducedMotion}
            step={activeStep}
            onToggle={togglePlayback}
            onStep={stepDemo}
            onRestart={() => {
              setDemoStageIndex(0);
              setPlaying(false);
            }}
            onScenario={changeScenario}
          />
        )}

        {/* A gaveta pertence ao PALCO, não à tela inteira. Pendurada no root
            (position: fixed), o `top: 0` dela caía sobre a faixa do cabeçalho:
            no instante em que a demonstração ligava — ela mesma abre a gaveta —
            o botão que acabara de ser clicado, o reenquadrar e o fechar ficavam
            debaixo da gaveta e paravam de receber ponteiro. Dentro de
            .su-stage-wrap (position: relative) o mesmo inset passa a valer só
            sobre o palco, que é o recorte que
            `has-drawer .su-viewport { right: … }` já pressupõe. */}
        <Drawer
          open={drawerOpen}
          tab={drawerTab}
          onTab={setDrawerTab}
          onClose={closeDrawer}
          demo={demo}
          scenario={demo ? activeScenario : null}
          step={demo ? activeStep : null}
          stageIndex={demoStageIndex}
          domain={selected}
          hub={selectedHub}
          regionName={
            selectedHub
              ? (regionByKey.get(selectedHub.region)?.name ?? selectedHub.region)
              : selected
                ? (selected.regionKey
                    ? (regionByKey.get(selected.regionKey)?.name ?? selected.label)
                    : selected.label)
                : null
          }
          intel={intel}
          council={council}
          thoughts={thoughts}
        />
      </main>

      {!demo && <PipelineRibbon council={council} selected={selected} />}

      <CommandBar
        value={query}
        answer={answer}
        onChange={setQuery}
        onSubmit={runAnswer}
        onClear={() => {
          setQuery("");
          setAnswer(null);
        }}
        inputRef={commandRef}
      />
    </div>
  );
}

function statePhase(state: UniverseState): string {
  if (state === "degraded" || state === "closed") return "silent";
  if (state === "waiting") return "attention";
  if (state === "investigating") return "inferred";
  if (state === "observing") return "observed";
  return "executed";
}

/* ============================== Campo do universo ========================== */

function UniverseField({
  domains,
  silentCount,
  links,
  highlight,
  selectedDomain,
  activeAgentKeys,
  lens,
  demo,
  demoDomain,
  demoTarget,
  demoState,
  councilRefs,
  horizonIndex,
  onSelectDomain,
  onDomainKeyDown,
}: {
  domains: DomainSignal[];
  silentCount: number;
  links: Array<{ from: DomainKey; to: DomainKey; weight: number }>;
  highlight: Set<DomainKey> | null;
  selectedDomain: DomainKey | null;
  activeAgentKeys: Set<string>;
  lens: LensKey;
  demo: boolean;
  demoDomain: DomainKey;
  demoTarget: DomainKey;
  demoState: string;
  councilRefs: Set<string>;
  horizonIndex: number;
  onSelectDomain: (key: DomainKey) => void;
  onDomainKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => void;
}) {
  const positioned = useMemo(
    () =>
      domains.map((domain) => ({
        domain,
        pos: domainPosition(domain),
      })),
    [domains],
  );
  const posByKey = useMemo(
    () => new Map(positioned.map((entry) => [entry.domain.key, entry.pos])),
    [positioned],
  );

  const orbitsToShow = [ORBIT.r1, ORBIT.r2];

  return (
    <>
      <svg
        className="su-links"
        viewBox="0 0 100 100"
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
      >
        {orbitsToShow.map((r) => (
          <circle key={r} className="su-orbit-ring" cx="50" cy="50" r={r} />
        ))}

        {/* Conexões domínio → núcleo (observadas). Espessura = pressão/sinais. */}
        {positioned.map(({ domain, pos }) => {
          const strong =
            highlight === null || highlight.has(domain.key) ? "is-strong" : "is-dim";
          const inferred = lens === "future" ? "is-inferred" : "";
          return (
            <line
              key={`core-${domain.key}`}
              className={`su-link phase-${domain.phase} ${strong} ${inferred}`}
              x1={pos.x}
              y1={pos.y}
              x2="50"
              y2="50"
              style={
                {
                  "--su-w": `${0.4 + Math.min(2.4, domain.count * 0.16 + domain.urgency * 1.4)}`,
                } as CSSProperties
              }
            />
          );
        })}

        {/* Relações domínio ↔ domínio (arestas reais entre hubs). */}
        {links.map((link) => {
          const from = posByKey.get(link.from);
          const to = posByKey.get(link.to);
          if (!from || !to) return null;
          return (
            <line
              key={`${link.from}-${link.to}`}
              className="su-link-cross"
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              style={{ "--su-w": `${0.3 + Math.min(1.4, link.weight * 0.3)}` } as CSSProperties}
            />
          );
        })}

        {/* Pulso do ciclo demonstrativo: viaja a conexão até o núcleo (CSS). */}
        {demo &&
          (() => {
            const origin = posByKey.get(demoDomain) ?? posByKey.get(demoTarget);
            if (!origin) return null;
            return (
              <line
                className={`su-pulse-line state-${demoState}`}
                x1={origin.x}
                y1={origin.y}
                x2="50"
                y2="50"
                pathLength={100}
              />
            );
          })()}

        {/* Onda única ao mudar o horizonte (Futuro), remonta e toca uma vez. */}
        {lens === "future" && (
          <circle
            key={`wave-${horizonIndex}`}
            className="su-forecast-wave"
            cx="50"
            cy="50"
            r="6"
          />
        )}
      </svg>

      {/* Satélites — agentes na borda externa (discretos até atuarem). */}
      {AGENT_SATELLITES.map((sat) => {
        const pos = polar(sat.angle, ORBIT.agents);
        return (
          <span
            key={sat.key}
            className={`su-agent-sat ${activeAgentKeys.has(sat.key) ? "is-active" : ""}`}
            style={{ left: `${pos.x}%`, top: `${pos.y}%` } as CSSProperties}
            aria-hidden="true"
            title={sat.label}
          >
            <SatelliteIcon agentKey={sat.key} />
          </span>
        );
      })}

      {/* Domínios ativos — presença normal, posição estável. */}
      {positioned.map(({ domain, pos }, index) => {
        const Icon = DOMAIN_ICON[domain.key];
        const highlighted = highlight === null || highlight.has(domain.key);
        const linkedCouncil = domain.hubs.some((hub) => councilRefs.has(hub.id));
        const isSelected = selectedDomain === domain.key;
        // Ao selecionar, o domínio se aproxima visualmente do núcleo (16%).
        const px = isSelected ? pos.x + (50 - pos.x) * 0.16 : pos.x;
        const py = isSelected ? pos.y + (50 - pos.y) * 0.16 : pos.y;
        return (
          <button
            key={domain.key}
            type="button"
            data-domain-node
            className={`su-domain phase-${domain.phase} ${isSelected ? "is-selected" : ""} ${highlighted ? "" : "is-dim"} ${linkedCouncil ? "has-council" : ""}`}
            style={
              {
                left: `${px}%`,
                top: `${py}%`,
                "--su-size": `${1 + Math.min(0.7, domain.count * 0.05)}`,
              } as CSSProperties
            }
            tabIndex={index === 0 ? 0 : -1}
            aria-pressed={selectedDomain === domain.key}
            aria-label={`${domain.label}: ${domain.headline}`}
            onClick={() => onSelectDomain(domain.key)}
            onKeyDown={(event) => onDomainKeyDown(event, index)}
          >
            <span className="su-domain-halo" aria-hidden="true" />
            <span className="su-domain-core" aria-hidden="true">
              <Icon size={17} />
              {domain.count > 0 && <b className="su-domain-count">{domain.count}</b>}
            </span>
            <span className="su-domain-tip">
              <strong>{domain.label}</strong>
              <small>{domain.headline}</small>
            </span>
          </button>
        );
      })}

      {silentCount > 0 && (
        <span className="su-silent-note" aria-hidden="true">
          {silentCount} silencioso{silentCount === 1 ? "" : "s"}
        </span>
      )}
    </>
  );
}

function SatelliteIcon({ agentKey }: { agentKey: string }) {
  const Icon = AGENT_ICON[agentKey] ?? AGENT_FALLBACK_ICON;
  return <Icon size={13} aria-hidden="true" />;
}

/* ================================== Núcleo ================================= */

function CoreNode({
  state,
  engineLabel,
  live,
  closedAt,
  activeDomains,
  totalDomains,
  totalSignals,
  fillsInMin,
  demo,
  demoStep,
  onAsk,
}: {
  state: UniverseState;
  engineLabel: string;
  live: boolean;
  closedAt: string | null;
  activeDomains: number;
  totalDomains: number;
  totalSignals: number;
  fillsInMin: number | null;
  demo: boolean;
  demoStep: string | null;
  onAsk: () => void;
}) {
  const phase = statePhase(state);
  return (
    <div
      className={`su-core phase-${phase} ${live ? "is-live" : "is-still"} ${state === "degraded" ? "is-fractured" : ""}`}
      onDoubleClick={onAsk}
      role="button"
      tabIndex={0}
      aria-label="Núcleo da Sinapse. Ative para perguntar à Sinapse."
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onAsk();
        }
      }}
    >
      <span className="su-core-ring" aria-hidden="true" />
      <span className="su-core-ring is-outer" aria-hidden="true" />
      <div className="su-core-face">
        <span className="su-core-glyph" aria-hidden="true">
          <BrainCircuit size={26} />
        </span>
        <strong>{demo ? "Cenário simulado" : STATE_META[state].label}</strong>
        {closedAt ? (
          <small>Último estado verificável de {closedAt}</small>
        ) : demo ? (
          <small>{demoStep}</small>
        ) : (
          <small>{engineLabel}</small>
        )}
        {!closedAt && !demo && (
          <span className="su-core-metric">
            {totalSignals > 0
              ? `${activeDomains}/${totalDomains} domínios · ${totalSignals} sinais`
              : fillsInMin != null
                ? `Lotação prevista em ${fillsInMin} min`
                : "Sem sinais neste snapshot"}
          </span>
        )}
      </div>
    </div>
  );
}

/* =============================== Lente Futuro ============================== */

type ForecastReadout = {
  headline: string;
  detail: string;
  available: boolean;
};

function buildForecastReadout(
  intel: ImmersiveIntel,
  index: number,
): ForecastReadout {
  const horizon = HORIZONS[index] ?? HORIZONS[0];
  if (intel.fillsInMin == null) {
    return {
      available: false,
      headline: horizon.label,
      detail: "A previsão de ocupação não está disponível neste contrato.",
    };
  }
  if (horizon.atMin == null) {
    return {
      available: true,
      headline: "Turno",
      detail: `A lotação total é prevista em ${intel.fillsInMin} min a partir de agora.`,
    };
  }
  const reached = intel.fillsInMin <= horizon.atMin;
  return {
    available: true,
    headline: horizon.label,
    detail: reached
      ? `Neste horizonte o salão deve estar lotado (previsão de lotação em ${intel.fillsInMin} min).`
      : `Ainda há folga neste horizonte; a lotação é prevista em ${intel.fillsInMin} min.`,
  };
}

function FutureScrubber({
  index,
  onChange,
  reduced,
  readout,
}: {
  index: number;
  onChange: (index: number) => void;
  reduced: boolean;
  readout: ForecastReadout;
}) {
  return (
    <section className="su-scrubber" aria-label="Horizonte de previsão">
      <div className="su-scrubber-readout">
        <span className="su-section-label">Futuro · {readout.headline}</span>
        <p className={readout.available ? "" : "is-muted"}>{readout.detail}</p>
      </div>
      <div className="su-scrubber-track" role="group" aria-label="Horizontes">
        <input
          type="range"
          min={0}
          max={HORIZONS.length - 1}
          step={1}
          value={index}
          aria-label="Horizonte da previsão de ocupação"
          aria-valuetext={HORIZONS[index]?.label}
          onChange={(event) => onChange(Number(event.target.value))}
          className={reduced ? "no-motion" : ""}
        />
        <div className="su-scrubber-stops" aria-hidden="true">
          {HORIZONS.map((horizon, i) => (
            <button
              key={horizon.key}
              type="button"
              className={i === index ? "is-active" : ""}
              onClick={() => onChange(i)}
              tabIndex={-1}
            >
              {horizon.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/* =============================== Demo controls ============================= */

function DemoControls({
  scenarioIndex,
  stageIndex,
  playing,
  reduced,
  step,
  onToggle,
  onStep,
  onRestart,
  onScenario,
}: {
  scenarioIndex: number;
  stageIndex: number;
  playing: boolean;
  reduced: boolean;
  step: (typeof DEMO_SCENARIOS)[number]["steps"][number];
  onToggle: () => void;
  onStep: (offset: number) => void;
  onRestart: () => void;
  onScenario: (offset: number) => void;
}) {
  return (
    <section className="su-demo-controls" aria-label="Controle da demonstração">
      <div className="su-demo-scenario">
        <button type="button" className="su-icon-button" onClick={() => onScenario(-1)} aria-label="Cenário anterior">
          <ChevronLeft size={15} aria-hidden="true" />
        </button>
        <span>
          Cenário {scenarioIndex + 1}/{DEMO_SCENARIOS.length}
        </span>
        <button type="button" className="su-icon-button" onClick={() => onScenario(1)} aria-label="Próximo cenário">
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
      <div className="su-demo-transport">
        <button type="button" className="su-icon-button" onClick={onRestart} aria-label="Reiniciar ciclo">
          <RotateCcw size={15} aria-hidden="true" />
        </button>
        <button type="button" className="su-icon-button" onClick={() => onStep(-1)} aria-label="Etapa anterior" disabled={stageIndex === 0}>
          <ChevronLeft size={15} aria-hidden="true" />
        </button>
        <button type="button" className="su-button su-primary-button" onClick={onToggle}>
          {reduced ? (
            <ChevronRight size={15} aria-hidden="true" />
          ) : playing ? (
            <Pause size={15} aria-hidden="true" />
          ) : (
            <Play size={15} aria-hidden="true" />
          )}
          {reduced ? "Avançar" : playing ? "Pausar" : "Reproduzir"}
        </button>
        <button type="button" className="su-icon-button" onClick={() => onStep(1)} aria-label="Próxima etapa" disabled={stageIndex >= PIPELINE.length - 1}>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
      <div className={`su-demo-current state-${step.state}`}>
        <span className="su-section-label">{PIPELINE[stageIndex]?.label}</span>
        <strong>{step.label}</strong>
        <small>{step.agent}</small>
      </div>
    </section>
  );
}

/* =============================== Lens overlay ============================= */

function LensOverlay({
  lens,
  memory,
  intel,
}: {
  lens: LensKey;
  memory: BrainMemory | null;
  intel: ImmersiveIntel;
}) {
  return (
    <section
      className="su-lens-overlay"
      aria-label={lens === "memory" ? "Memória da Sinapse" : "Aprendizado da Sinapse"}
    >
      {lens === "memory" ? (
        <>
          <span className="su-section-label">Memória e medição</span>
          {memory ? (
            <div className="su-lens-stats">
              <div>
                <strong>{memory.size.toLocaleString("pt-BR")}</strong>
                <small>registros de memória</small>
              </div>
              <div>
                <strong>{memory.decisions}</strong>
                <small>decisões</small>
              </div>
              <div>
                <strong>{memory.feedbacks}</strong>
                <small>feedbacks humanos</small>
              </div>
              {memory.acceptanceRate != null && (
                <div>
                  <strong>{Math.round(memory.acceptanceRate * 100)}%</strong>
                  <small>aceitação</small>
                </div>
              )}
              {memory.resolutionRate != null && (
                <div>
                  <strong>{Math.round(memory.resolutionRate * 100)}%</strong>
                  <small>resolvidas no mundo real</small>
                </div>
              )}
              {memory.stayMedianMin != null && (
                <div>
                  <strong>{memory.stayMedianMin} min</strong>
                  <small>permanência mediana</small>
                </div>
              )}
            </div>
          ) : (
            <p className="is-muted">A memória não trouxe métricas neste contrato.</p>
          )}
        </>
      ) : (
        <>
          <span className="su-section-label">O que a IA aprendeu que funciona</span>
          {intel.arms.length > 0 ? (
            <ul className="su-list">
              {intel.arms.map((arm, index) => (
                <li key={index}>
                  <strong>
                    {arm.label} · {arm.bucket}
                  </strong>
                  <small>
                    {Math.round(arm.rate * 100)}% em {arm.sample} casos
                  </small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="is-muted">Ainda não há crédito de aprendizado suficiente.</p>
          )}
          {intel.impact && (
            <p className="su-lens-impact">
              Impacto medido: {intel.impact.realizedMinutes} min e R${" "}
              {(intel.impact.realizedCents / 100).toFixed(2)} em{" "}
              {intel.impact.windowDays} dias.
            </p>
          )}
        </>
      )}
    </section>
  );
}

/* ============================== Pipeline ribbon =========================== */

function PipelineRibbon({
  council,
  selected,
}: {
  council: Deliberation | null;
  selected: DomainSignal | null;
}) {
  const councilStages = useMemo(() => {
    if (!council || !selected) return new Set<PipelineStage>();
    const refs = new Set(selected.hubs.map((hub) => hub.id));
    const stages = new Set<PipelineStage>();
    for (const step of council.steps) {
      if (step.refs.some((ref) => refs.has(ref))) {
        const map: Record<string, PipelineStage> = {
          observa: "perceive",
          contextualiza: "context",
          antecipa: "forecast",
          propoe: "propose",
          questiona: "verify",
          protege: "verify",
          decide: "approve",
        };
        const mapped = map[step.act];
        if (mapped) stages.add(mapped);
      }
    }
    return stages;
  }, [council, selected]);

  return (
    <section className="su-pipeline" aria-label="Pipeline verificável">
      <div className="su-pipeline-copy">
        <span className="su-section-label">Pipeline verificável</span>
        <small>
          {selected && councilStages.size > 0
            ? "Estágios marcados vêm dos atos registrados no Conselho para este domínio."
            : "O contrato não expõe o estágio de cada sinal; nenhuma etapa é presumida."}
        </small>
      </div>
      <ol>
        {PIPELINE.map((stage, index) => {
          const done = councilStages.has(stage.key);
          return (
            <li
              key={stage.key}
              className={done ? "is-complete" : ""}
              aria-label={`Etapa ${index + 1}: ${stage.label} — ${done ? "registrada" : "não registrada"}`}
            >
              <span aria-hidden="true">{done ? "✓" : index + 1}</span>
              <strong>{stage.label}</strong>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/* ================================ Command bar ============================= */

type UniverseAnswer = {
  text: string;
  domains: DomainKey[];
  evidence: string[];
};

const SUGGESTIONS = [
  "O que faço primeiro?",
  "Qual setor está sob pressão?",
  "O que deve acontecer nos próximos 40 minutos?",
  "Por que essa recomendação foi criada?",
];

function resolveQuestion(
  question: string,
  universe: ReturnType<typeof buildUniverse>,
  intel: ImmersiveIntel,
  thoughts: string[],
  council: Deliberation | null,
): UniverseAnswer {
  const q = question.toLocaleLowerCase("pt-BR");
  const ranked = [...universe.domains]
    .filter((domain) => !domain.silent)
    .sort((a, b) => b.urgency - a.urgency || b.count - a.count);

  if (q.includes("pressão") || q.includes("pressao") || q.includes("setor")) {
    const pressured = ranked.filter((domain) => domain.urgency > 0);
    if (pressured.length === 0)
      return { text: "Nenhum setor está sob pressão neste snapshot.", domains: [], evidence: [] };
    return {
      text: `Sob pressão agora: ${pressured.map((d) => d.label).join(", ")}.`,
      domains: pressured.map((d) => d.key),
      evidence: pressured.slice(0, 3).map((d) => `${d.label}: ${d.headline}`),
    };
  }

  if (q.includes("40") || q.includes("minuto") || q.includes("acontecer") || q.includes("futuro")) {
    if (intel.fillsInMin == null)
      return {
        text: "A previsão de ocupação não está disponível neste contrato.",
        domains: [],
        evidence: [],
      };
    return {
      text: `A ocupação total é prevista em ${intel.fillsInMin} min. Acompanhe salão e reservas.`,
      domains: ["salao", "reservas"],
      evidence: [`Previsão de lotação em ${intel.fillsInMin} min`],
    };
  }

  if (q.includes("por que") || q.includes("porque") || q.includes("recomend")) {
    if (council?.conclusion)
      return {
        text: council.conclusion,
        domains: ranked.slice(0, 1).map((d) => d.key),
        evidence: council.steps.slice(0, 3).map((s) => `${s.agentName}: ${s.text}`),
      };
    if (thoughts[0])
      return { text: thoughts[0], domains: ranked.slice(0, 1).map((d) => d.key), evidence: [] };
    return { text: "Nenhuma recomendação vinculada neste snapshot.", domains: [], evidence: [] };
  }

  // Padrão: "o que faço primeiro?" → o domínio de maior atenção.
  const focus = ranked[0];
  if (!focus)
    return { text: "Sem sinais suficientes neste snapshot para priorizar.", domains: [], evidence: [] };
  return {
    text: `Comece por ${focus.label}: ${focus.headline}.`,
    domains: [focus.key],
    evidence: focus.hubs.slice(0, 3).map((hub) => `${hub.name} · ${hub.message}`),
  };
}

function CommandBar({
  value,
  answer,
  onChange,
  onSubmit,
  onClear,
  inputRef,
}: {
  value: string;
  answer: UniverseAnswer | null;
  onChange: (value: string) => void;
  onSubmit: (question: string) => void;
  onClear: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    <section className="su-command" aria-label="Pergunte ao universo">
      {answer && (
        <div className="su-answer" role="status" aria-live="polite">
          <div>
            <strong>{answer.text}</strong>
            {answer.evidence.length > 0 && (
              <ul>
                {answer.evidence.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            )}
          </div>
          <button type="button" className="su-icon-button" onClick={onClear} aria-label="Limpar resposta">
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}
      <form
        className="su-command-bar"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim()) onSubmit(value.trim());
        }}
      >
        <Search size={16} aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Pergunte ao universo: o que precisa de atenção agora?"
          aria-label="Pergunte ao universo"
        />
        <div className="su-command-chips">
          {SUGGESTIONS.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              onClick={() => {
                onChange(suggestion);
                onSubmit(suggestion);
              }}
            >
              {suggestion}
            </button>
          ))}
        </div>
      </form>
    </section>
  );
}

/* ============================ Lente Dependências ========================== */

function DependenciesLens({
  hubs,
  edges,
  regionByKey,
  selectedHubId,
  onSelectHub,
}: {
  hubs: Hub[];
  edges: Edge[];
  regionByKey: Map<RegionKey, Region>;
  selectedHubId: string | null;
  onSelectHub: (id: string) => void;
}) {
  const hubById = useMemo(() => new Map(hubs.map((hub) => [hub.id, hub])), [hubs]);
  // Relações observadas (arestas reais) por hub — a leitura técnica prometida.
  const relatedByHub = useMemo(() => {
    const map = new Map<string, string[]>();
    const add = (id: string, label: string) => {
      const list = map.get(id) ?? [];
      if (!list.includes(label)) list.push(label);
      map.set(id, list);
    };
    for (const edge of edges) {
      const from = hubById.get(edge.from);
      const to = hubById.get(edge.to);
      if (from && to) {
        add(edge.from, `→ ${to.name}`);
        add(edge.to, `← ${from.name}`);
      }
    }
    return map;
  }, [edges, hubById]);
  const relationCount = edges.filter(
    (edge) => hubById.has(edge.from) && hubById.has(edge.to),
  ).length;

  return (
    <div className="su-dependencies">
      <div className="su-dependencies-head">
        <span className="su-section-label">Grafo técnico</span>
        <strong>
          {hubs.length} hub{hubs.length === 1 ? "" : "s"} · {relationCount} relaç
          {relationCount === 1 ? "ão" : "ões"} observada
          {relationCount === 1 ? "" : "s"}
        </strong>
        <p>
          A leitura técnica preservada: cada hub carrega o id real da entidade e
          suas relações observadas.{" "}
          {hubs.length > 24 ? "Mostrando 24 para manter o grafo legível." : ""}
        </p>
      </div>
      <div className="su-dependencies-grid">
        {hubs.length === 0 ? (
          <div className="su-empty">Nenhum hub disponível neste recorte.</div>
        ) : (
          visibleHubsSlice(hubs).map((hub) => {
            const relations = relatedByHub.get(hub.id) ?? [];
            return (
              <button
                key={hub.id}
                type="button"
                className={`su-hub tone-${hub.tone} ${selectedHubId === hub.id ? "is-selected" : ""}`}
                aria-pressed={selectedHubId === hub.id}
                onClick={() => onSelectHub(hub.id)}
              >
                <span className="su-hub-dot" aria-hidden="true" />
                <span className="su-hub-body">
                  <strong>{hub.name}</strong>
                  <small>
                    {regionByKey.get(hub.region)?.name ?? hub.region} ·{" "}
                    {hub.message}
                  </small>
                  <code className="su-hub-id">{hub.id}</code>
                  {relations.length > 0 && (
                    <small className="su-hub-rel">
                      {relations.slice(0, 3).join("  ")}
                      {relations.length > 3 ? ` +${relations.length - 3}` : ""}
                    </small>
                  )}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function visibleHubsSlice(visibleHubs: Hub[]): Hub[] {
  return visibleHubs.slice(0, 24);
}

/* ================================== Drawer ================================ */

function Drawer({
  open,
  tab,
  onTab,
  onClose,
  demo,
  scenario,
  step,
  stageIndex,
  domain,
  hub,
  regionName,
  intel,
  council,
  thoughts,
}: {
  open: boolean;
  tab: "why" | "audit";
  onTab: (tab: "why" | "audit") => void;
  onClose: () => void;
  demo: boolean;
  scenario: (typeof DEMO_SCENARIOS)[number] | null;
  step: (typeof DEMO_SCENARIOS)[number]["steps"][number] | null;
  stageIndex: number;
  domain: DomainSignal | null;
  hub: Hub | null;
  regionName: string | null;
  intel: ImmersiveIntel;
  council: Deliberation | null;
  thoughts: string[];
}) {
  if (!open) return null;

  const heading = demo && scenario
    ? scenario.title
    : hub
      ? hub.name
      : domain
        ? domain.label
        : "";

  return (
    <aside className="su-drawer" aria-label="Por que a Sinapse concluiu isso">
      <div className="su-drawer-head">
        <div>
          {demo && <span className="su-demo-badge">Demonstração</span>}
          <span className="su-section-label">
            {demo ? "Cenário simulado" : hub ? "Hub real" : "Domínio"}
          </span>
          <h2>{heading}</h2>
        </div>
        <button type="button" className="su-icon-button" onClick={onClose} aria-label="Fechar painel">
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="su-drawer-tabs" role="tablist" aria-label="Seções do painel">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "why"}
          className={tab === "why" ? "is-active" : ""}
          onClick={() => onTab("why")}
        >
          Por que a Sinapse concluiu isso
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "audit"}
          className={tab === "audit" ? "is-active" : ""}
          onClick={() => onTab("audit")}
        >
          Auditoria
        </button>
      </div>

      {tab === "why" ? (
        <div className="su-drawer-body">
          {demo && scenario && step ? (
            <DemoWhy scenario={scenario} step={step} stageIndex={stageIndex} />
          ) : hub ? (
            <HubWhy hub={hub} regionName={regionName} intel={intel} council={council} />
          ) : domain ? (
            <DomainWhy domain={domain} regionName={regionName} intel={intel} council={council} thoughts={thoughts} />
          ) : null}
        </div>
      ) : (
        <div className="su-drawer-body">
          <AuditPanel
            demo={demo}
            scenario={scenario}
            hub={hub}
            domain={domain}
            regionName={regionName}
            intel={intel}
          />
        </div>
      )}

      {demo && (
        <p className="su-drawer-disclaimer">
          Este cenário serve para demonstrar comportamento e não entra na
          auditoria, no caixa ou na memória real.
        </p>
      )}
    </aside>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="su-drawer-section">
      <span className="su-section-label">{label}</span>
      <div>{children}</div>
    </div>
  );
}

function DomainWhy({
  domain,
  regionName,
  intel,
  council,
  thoughts,
}: {
  domain: DomainSignal;
  regionName: string | null;
  intel: ImmersiveIntel;
  council: Deliberation | null;
  thoughts: string[];
}) {
  const relatedCouncil = council?.steps.filter((step) =>
    step.refs.some((ref) => domain.hubs.some((hub) => hub.id === ref)),
  );
  return (
    <>
      <span className={`su-state-badge phase-${domain.phase}`}>
        {PHASE_LABEL[domain.phase]}
      </span>
      <Section label="O que aconteceu">
        {domain.count > 0 ? (
          <ul className="su-list">
            {domain.hubs.slice(0, 6).map((hub) => (
              <li key={hub.id}>
                <strong>{hub.name}</strong>
                <small>{hub.message}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p>{domain.headline}</p>
        )}
      </Section>
      <Section label="Qual é a evidência">
        {relatedCouncil && relatedCouncil.length > 0 ? (
          <ul className="su-list">
            {relatedCouncil.slice(0, 4).map((step, index) => (
              <li key={index}>
                <strong>{step.agentName}</strong>
                <small>{step.text}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p>
            {domain.count} sinal{domain.count === 1 ? "" : "is"} real
            {domain.count === 1 ? "" : "s"} em {regionName ?? domain.label}. O
            evidence ledger por evento não é exposto pelo snapshot.
          </p>
        )}
      </Section>
      <Section label="Qual o impacto">
        {intel.impact ? (
          <p>
            No período de {intel.impact.windowDays} dias a Sinapse já realizou{" "}
            {intel.impact.realizedMinutes} min e R${" "}
            {(intel.impact.realizedCents / 100).toFixed(2)} (impacto global, não
            atribuído a este domínio).
          </p>
        ) : (
          <p>Impacto ainda não quantificado pelo contrato atual.</p>
        )}
      </Section>
      <Section label="Próxima ação sugerida">
        <p>
          {thoughts[0] ??
            (domain.phase === "attention"
              ? "Priorize este domínio: há sinal pedindo decisão humana."
              : "Nenhuma ação de um clique vinculada a este domínio agora.")}
        </p>
      </Section>
      <Section label="Resultado">
        <p>Não vinculado neste snapshot — o resultado real é medido após a decisão.</p>
      </Section>
    </>
  );
}

function HubWhy({
  hub,
  regionName,
  intel,
  council,
}: {
  hub: Hub;
  regionName: string | null;
  intel: ImmersiveIntel;
  council: Deliberation | null;
}) {
  const relatedCouncil = council?.steps.filter((step) => step.refs.includes(hub.id));
  return (
    <>
      <span className={`su-state-badge tone-${hub.tone}`}>{TONE_LABEL[hub.tone]}</span>
      <Section label="O que aconteceu">
        <p>
          <strong>{hub.name}</strong> — {hub.message} · progresso{" "}
          {Math.round(hub.progress * 100)}%
        </p>
      </Section>
      <Section label="Qual é a evidência">
        {relatedCouncil && relatedCouncil.length > 0 ? (
          <ul className="su-list">
            {relatedCouncil.slice(0, 4).map((step, index) => (
              <li key={index}>
                <strong>{step.agentName}</strong>
                <small>{step.text}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p>
            Origem: {regionName ?? hub.region}. Evidence ledger por evento não
            exposto; o id real do hub é {hub.id}.
          </p>
        )}
      </Section>
      <Section label="Qual o impacto">
        <p>
          {intel.confidence != null
            ? `Confiança global ${Math.round(intel.confidence * 100)}% (não atribuída a este hub).`
            : "Confiança por hub não disponível."}
        </p>
      </Section>
      <Section label="Resultado">
        <p>Não vinculado neste snapshot.</p>
      </Section>
    </>
  );
}

function DemoWhy({
  scenario,
  step,
  stageIndex,
}: {
  scenario: (typeof DEMO_SCENARIOS)[number];
  step: (typeof DEMO_SCENARIOS)[number]["steps"][number];
  stageIndex: number;
}) {
  return (
    <>
      <span className={`su-state-badge state-${step.state}`}>{step.label}</span>
      <Section label="O que aconteceu">
        <p>{step.detail}</p>
      </Section>
      <Section label="Qual é a evidência">
        <ul className="su-list">
          {scenario.steps.slice(0, stageIndex + 1).map((item, index) => (
            <li key={index}>
              <strong>{item.agent}</strong>
              <small>{item.evidence}</small>
            </li>
          ))}
        </ul>
      </Section>
      <Section label="Qual o impacto">
        <p>{scenario.confidence} · {scenario.permission}</p>
      </Section>
      <Section label="Próxima ação sugerida">
        <p>{stageIndex >= 3 ? scenario.steps[3].detail : "Ainda não produzida no ciclo."}</p>
      </Section>
      <Section label="Resultado">
        <p>{stageIndex >= 6 ? scenario.result : "Ainda não medido no ciclo."}</p>
      </Section>
    </>
  );
}

function AuditPanel({
  demo,
  scenario,
  hub,
  domain,
  regionName,
  intel,
}: {
  demo: boolean;
  scenario: (typeof DEMO_SCENARIOS)[number] | null;
  hub: Hub | null;
  domain: DomainSignal | null;
  regionName: string | null;
  intel: ImmersiveIntel;
}) {
  const rows: Array<[string, string]> = demo && scenario
    ? [
        ["ID e horário", `${scenario.eventId} · ${scenario.received}`],
        ["Origem", scenario.domain],
        ["Ferramenta", scenario.tool],
        ["Latência", scenario.latency],
        ["Custo", scenario.cost],
        ["Confiança", scenario.confidence],
        ["Permissão", scenario.permission],
        ["Limitações", "Valores simulados; fora da auditoria e do caixa reais."],
      ]
    : hub
      ? [
          ["ID", hub.id],
          ["Origem", regionName ?? hub.region],
          ["Horário por evento", "Não exposto neste snapshot"],
          ["Latência / custo", "Não exposto neste contrato"],
          [
            "Confiança",
            intel.confidence != null
              ? `${Math.round(intel.confidence * 100)}% global`
              : "Não disponível",
          ],
          ["Limitações", "Sem evidence ledger por evento; sem chain-of-thought."],
        ]
      : domain
        ? [
            ["Domínio", domain.label],
            ["Origem", regionName ?? domain.label],
            ["Sinais reais", String(domain.count)],
            ["Horário por evento", "Não exposto neste snapshot"],
            [
              "Confiança",
              intel.confidence != null
                ? `${Math.round(intel.confidence * 100)}% global`
                : "Não disponível",
            ],
            ["Limitações", "Contagem e tom derivam de hubs; sem timestamp por evento."],
          ]
        : [];

  return (
    <dl className="su-audit-list">
      {rows.map(([label, val]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{val}</dd>
        </div>
      ))}
    </dl>
  );
}
