import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useTransition,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, type AiVerdict } from "../../lib/api";
import "./brain-legacy.css";
import {
  BrainDashboard,
  type SinapseTab,
} from "./BrainDashboard";
import { BrainChat } from "./BrainChat";
import { useImmersiveUniverse } from "./immersive-data";

// O fluxo vivo fica em um chunk próprio: a Central abre imediatamente e o
// grafo operacional DOM/SVG só é baixado quando o gestor pede essa profundidade.
let immersiveModulePromise:
  | ReturnType<typeof importImmersiveModule>
  | undefined;

function importImmersiveModule() {
  return import("./CerebroImersivo");
}

function loadImmersiveModule() {
  immersiveModulePromise ??= importImmersiveModule();
  return immersiveModulePromise;
}

const CerebroImersivo = lazy(() =>
  loadImmersiveModule().then((module) => ({
    default: module.CerebroImersivo,
  })),
);

export function BrainCenter({
  token,
  realtimeActive,
  onOpenTable,
  onOpenCash,
  openChatSignal,
}: {
  token: string | null;
  realtimeActive: boolean;
  /** Leva o gestor do chat/painel direto a mesa no salao (mesmo pulmao). */
  onOpenTable?: (tableId: string) => void;
  /** Navega pelo shell sem recarregar a aplicação. */
  onOpenCash?: () => void;
  /** Nonce do launcher global: muda → abre o chat da Sinapse. */
  openChatSignal?: number;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [feedbackGiven, setFeedbackGiven] = useState<Record<string, AiVerdict>>({});
  const [immersiveOpen, setImmersiveOpen] = useState(false);
  const [immersiveLoading, setImmersiveLoading] = useState(false);
  const [immersiveLoadError, setImmersiveLoadError] = useState<string | null>(
    null,
  );
  const [chatOpen, setChatOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<SinapseTab>("now");
  const [, startImmersiveTransition] = useTransition();
  const deepDataRequested = immersiveOpen || immersiveLoading;

  // Launcher global: qualquer tela pode chamar a Sinapse e cair direto no chat.
  useEffect(() => {
    if (openChatSignal && openChatSignal > 0) {
      setImmersiveOpen(false);
      setChatOpen(true);
    }
  }, [openChatSignal]);

  // Estado neural: invalidado por evento via socket (realtime-query-router);
  // o intervalo e so heartbeat (o pulso de 10min desliza mesmo sem eventos).
  const brainQuery = useQuery({
    queryKey: ["brain", "state"],
    queryFn: () => api.brainState(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
  });

  // Turno atual: alimenta o estado honesto "turno fechado" do universo.
  // Compartilha a chave de cache com o painel; só busca ao entrar no universo.
  const shiftCurrentQuery = useQuery({
    queryKey: ["shift-current", "brain"],
    queryFn: () => api.shiftCurrent(token as string),
    enabled: Boolean(token && deepDataRequested),
    refetchInterval: realtimeActive ? false : 30_000,
  });
  const shiftState: "open" | "closed" | "unknown" =
    shiftCurrentQuery.isLoading || shiftCurrentQuery.isError
      ? "unknown"
      : shiftCurrentQuery.data
        ? "open"
        : "closed";

  // Passo 1: o briefing e DIRIGIDO POR EVENTO (o realtime-query-router invalida
  // ["assistant"] quando a operacao muda). Com realtime ativo nao ha metronomo;
  // o intervalo vira so um heartbeat lento de seguranca (ou fallback sem socket).
  const briefingQuery = useQuery({
    queryKey: ["assistant", "briefing"],
    queryFn: () => api.assistantBriefing(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 2 * 60_000 : 30_000,
  });

  const evalQuery = useQuery({
    queryKey: ["assistant", "eval"],
    queryFn: () => api.assistantEval(token as string),
    enabled: Boolean(token),
    refetchInterval: 30_000,
  });

  // Memoria de aprendizado: o que o feedback humano ja ensinou a IA.
  const learningQuery = useQuery({
    queryKey: ["ai-learning"],
    queryFn: () => api.assistantLearning(token as string),
    enabled: Boolean(
      token && (activeTab === "memory" || deepDataRequested),
    ),
    refetchInterval: realtimeActive ? 60_000 : 30_000,
  });

  // Fase 8: perfil aprendido, previsao de ocupacao e acoes executaveis.
  const profileQuery = useQuery({
    queryKey: ["brain", "profile"],
    queryFn: () => api.brainProfile(token as string),
    enabled: Boolean(
      token &&
        (activeTab === "forecast" ||
          activeTab === "memory" ||
          deepDataRequested),
    ),
    staleTime: 5 * 60_000,
  });
  const forecastQuery = useQuery({
    queryKey: ["brain", "forecast"],
    queryFn: () => api.brainForecast(token as string),
    enabled: Boolean(token),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  const actionRecsQuery = useQuery({
    queryKey: ["assistant", "recommendations"],
    queryFn: () => api.assistantRecommendations(token as string),
    enabled: Boolean(token),
    staleTime: 20_000,
    refetchInterval: 60_000,
  });
  // SINAPSE: status vivo dos agentes reais.
  const agentsQuery = useQuery({
    queryKey: ["brain", "agents"],
    queryFn: () => api.brainAgents(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 30_000 : 15_000,
  });
  // O Conselho: GET apenas le o ultimo materializado; polling nao cria decisoes.
  const councilQuery = useQuery({
    queryKey: ["brain", "council"],
    queryFn: () => api.brainCouncil(token as string),
    enabled: Boolean(
      token &&
        (activeTab === "now" ||
          activeTab === "audit" ||
          deepDataRequested),
    ),
    staleTime: 60_000,
    refetchInterval: 3 * 60_000,
  });
  const councilMutation = useMutation({
    mutationFn: () => api.createBrainCouncilDeliberation(token as string),
    onSuccess: (deliberation) => {
      queryClient.setQueryData(["brain", "council"], deliberation);
    },
  });
  // Degrau 4: engenharia de cardapio (matriz margem × popularidade).
  const menuQuery = useQuery({
    queryKey: ["brain", "menu"],
    queryFn: () => api.brainMenu(token as string),
    enabled: Boolean(
      token && (activeTab === "forecast" || deepDataRequested),
    ),
    staleTime: 10 * 60_000,
  });
  // Degrau 4: demanda + estoque (risco de ruptura).
  const stockQuery = useQuery({
    queryKey: ["brain", "stock"],
    queryFn: () => api.brainStock(token as string),
    enabled: Boolean(
      token && (activeTab === "forecast" || deepDataRequested),
    ),
    staleTime: 10 * 60_000,
  });
  // Resumo do dia: GET puro; geracao/LLM so ocorre por comando explicito.
  const dailyQuery = useQuery({
    queryKey: ["brain", "daily"],
    queryFn: () => api.brainDaily(token as string),
    enabled: Boolean(
      token &&
        (activeTab === "now" ||
          activeTab === "audit" ||
          deepDataRequested),
    ),
    staleTime: 15 * 60_000,
  });
  const dailyMutation = useMutation({
    mutationFn: () => api.refreshBrainDaily(token as string),
    onSuccess: (summary) => {
      queryClient.setQueryData(["brain", "daily"], summary);
    },
  });
  // Degrau 5: benchmark multi-filial (agregacao, so leitura).
  const benchmarkQuery = useQuery({
    queryKey: ["brain", "benchmark"],
    queryFn: () => api.brainBenchmark(token as string),
    enabled: Boolean(
      token && (activeTab === "forecast" || deepDataRequested),
    ),
    staleTime: 15 * 60_000,
  });
  // Fase 9: memoria episodica (timeline + o que a IA recorda agora).
  const episodesQuery = useQuery({
    queryKey: ["brain", "episodes"],
    queryFn: () => api.brainEpisodes(token as string),
    enabled: Boolean(
      token &&
        (activeTab === "now" ||
          activeTab === "memory" ||
          activeTab === "audit" ||
          deepDataRequested),
    ),
    staleTime: 5 * 60_000,
    refetchInterval: realtimeActive ? 60_000 : false,
  });
  const recallQuery = useQuery({
    queryKey: ["brain", "recall"],
    queryFn: () => api.brainRecall(token as string),
    enabled: Boolean(
      token && (activeTab === "memory" || deepDataRequested),
    ),
    staleTime: 60_000,
    refetchInterval: 2 * 60_000,
  });
  // Fase 9 (Salto 4): metacognicao — o que a IA sabe e nao sabe.
  const metacognitionQuery = useQuery({
    queryKey: ["brain", "metacognition"],
    queryFn: () => api.brainMetacognition(token as string),
    enabled: Boolean(
      token && (activeTab === "health" || deepDataRequested),
    ),
    staleTime: 5 * 60_000,
  });
  // Consolidacao: padroes observacionais recorrentes.
  const hypothesesQuery = useQuery({
    queryKey: ["brain", "hypotheses"],
    queryFn: () => api.brainHypotheses(token as string),
    enabled: Boolean(
      token && (activeTab === "health" || deepDataRequested),
    ),
    staleTime: 5 * 60_000,
  });
  // Fase 9 (Salto 3): iniciativa — nudges ativos + governanca "nao incomodar".
  const initiativeQuery = useQuery({
    queryKey: ["brain", "initiative"],
    queryFn: () => api.brainInitiative(token as string),
    enabled: Boolean(
      token &&
        (activeTab === "now" ||
          activeTab === "health" ||
          deepDataRequested),
    ),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const initiativeMutation = useMutation({
    mutationFn: (patch: Partial<NonNullable<typeof initiativeQuery.data>["config"]>) =>
      api.setInitiativeConfig(token as string, patch),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["brain", "initiative"] });
    },
  });
  // Passo 2: o que a IA aprendeu que funciona (credito por tipo × contexto).
  const learningArmsQuery = useQuery({
    queryKey: ["brain", "learning"],
    queryFn: () => api.brainLearning(token as string),
    enabled: Boolean(
      token &&
        (activeTab === "memory" ||
          activeTab === "audit" ||
          deepDataRequested),
    ),
    staleTime: 5 * 60_000,
  });
  // Passo 3: impacto medido da IA (quanto poupou — tempo/R$ concretizados).
  const economicsQuery = useQuery({
    queryKey: ["brain", "economics"],
    queryFn: () => api.brainEconomics(token as string),
    enabled: Boolean(
      token &&
        (activeTab === "memory" ||
          activeTab === "audit" ||
          deepDataRequested),
    ),
    staleTime: 5 * 60_000,
  });
  // Associacao observacional: aceites vs nao aceites, sem claim causal.
  const observedAssociationQuery = useQuery({
    queryKey: ["brain", "observed-association"],
    queryFn: () => api.brainObservedAssociation(token as string),
    enabled: Boolean(
      token && (activeTab === "memory" || deepDataRequested),
    ),
    staleTime: 5 * 60_000,
  });
  // Escada de autonomia por merito: a IA sobe/desce de autonomia sozinha.
  const autonomyQuery = useQuery({
    queryKey: ["brain", "autonomy"],
    queryFn: () => api.brainAutonomy(token as string),
    enabled: Boolean(
      token && (activeTab === "autonomy" || deepDataRequested),
    ),
    staleTime: 5 * 60_000,
  });

  // Degrau 2: governanca do piloto automatico (opt-in, gate por dados).
  const autopilotQuery = useQuery({
    queryKey: ["assistant", "autopilot"],
    queryFn: () => api.autopilotGovernance(token as string),
    enabled: Boolean(
      token && (activeTab === "autonomy" || deepDataRequested),
    ),
    refetchInterval: 60_000,
  });
  const autopilotMutation = useMutation({
    mutationFn: (input: { actionKey: string; enabled: boolean }) =>
      api.setAutopilot(token as string, input),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant", "autopilot"] });
    },
  });
  const autopilotEmergencyMutation = useMutation({
    mutationFn: (command: "stop" | "resume") =>
      command === "stop"
        ? api.emergencyStopAutopilot(token as string)
        : api.resumeAutopilotAfterEmergencyStop(token as string),
    onSuccess: (governance) => {
      queryClient.setQueryData(["assistant", "autopilot"], governance);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant", "autopilot"] });
    },
  });

  const applyActionMutation = useMutation({
    mutationFn: (id: string) => api.applyAssistantRecommendation(token as string, id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["tables"] });
      queryClient.invalidateQueries({ queryKey: ["bills"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });
  const dismissActionMutation = useMutation({
    mutationFn: (id: string) => api.dismissAssistantRecommendation(token as string, id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });

  const feedbackMutation = useMutation({
    mutationFn: (input: { decisionLogId: string; verdict: AiVerdict }) =>
      api.assistantFeedback(token as string, input),
    onSuccess: (_data, input) => {
      setFeedbackGiven((prev) => ({ ...prev, [input.decisionLogId]: input.verdict }));
      queryClient.invalidateQueries({ queryKey: ["assistant", "eval"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });

  const brain = brainQuery.data ?? null;
  const briefing = briefingQuery.data ?? null;
  const learning = learningQuery.data ?? null;
  const decisionId = briefing?.decisionId ?? null;
  const givenVerdict = decisionId ? feedbackGiven[decisionId] : undefined;

  const universe = useImmersiveUniverse(token, immersiveOpen, brain, briefing, realtimeActive);

  function handleFeedback(verdict: AiVerdict) {
    if (!decisionId) return;
    feedbackMutation.mutate({ decisionLogId: decisionId, verdict });
  }

  async function openImmersive() {
    if (immersiveLoading || immersiveOpen) return;
    setImmersiveLoadError(null);
    setImmersiveLoading(true);
    try {
      await loadImmersiveModule();
      startImmersiveTransition(() => setImmersiveOpen(true));
    } catch {
      immersiveModulePromise = undefined;
      setImmersiveLoadError(
        t(
          "brain.center.immersiveLoadError",
          "Não foi possível abrir o universo. Tente novamente.",
        ),
      );
    } finally {
      setImmersiveLoading(false);
    }
  }

  if (chatOpen) {
    return (
      <BrainChat
        token={token}
        onBack={() => setChatOpen(false)}
        onOpenTable={onOpenTable}
      />
    );
  }

  if (immersiveOpen) {
    return (
      <Suspense
        fallback={
          <div className="bi-loading">
            <span className="bi-loading-orb" />
            <p>{t("brain.center.enteringBrain")}</p>
          </div>
        }
      >
        <CerebroImersivo
          regions={universe.regions}
          hubs={universe.hubs}
          edges={universe.edges}
          orbs={universe.orbs}
          thoughts={universe.thoughts}
          intel={universe.intel}
          agents={agentsQuery.data ?? []}
          council={councilQuery.data ?? null}
          shiftState={shiftState}
          memory={
            learning
              ? {
                  size: learning.memorySize,
                  decisions: learning.decisions,
                  feedbacks: learning.feedbacks,
                  acceptanceRate: evalQuery.data?.acceptanceRate ?? null,
                  resolutionRate: evalQuery.data?.resolution?.rate ?? null,
                  avgResolutionMin: evalQuery.data?.resolution?.avgMinutes ?? null,
                  stayMedianMin: profileQuery.data?.stayOverallMin ?? null,
                }
              : null
          }
          onExit={() => setImmersiveOpen(false)}
        />
      </Suspense>
    );
  }

  return (
    <BrainDashboard
      activeTab={activeTab}
      onActiveTabChange={setActiveTab}
      token={token}
      realtimeActive={realtimeActive}
      brain={brain}
      briefing={briefing}
      learning={learning}
      acceptanceRate={evalQuery.data?.acceptanceRate ?? null}
      resolution={evalQuery.data?.resolution ?? null}
      profile={profileQuery.data ?? null}
      forecast={forecastQuery.data ?? null}
      actionRecommendations={actionRecsQuery.data ?? []}
      agents={agentsQuery.data ?? []}
      council={councilQuery.data ?? null}
      councilLoading={councilQuery.isFetching || councilMutation.isPending}
      onDeliberate={() => councilMutation.mutate()}
      menu={menuQuery.data ?? null}
      stock={stockQuery.data ?? null}
      daily={dailyQuery.data ?? null}
      dailyLoading={dailyQuery.isFetching || dailyMutation.isPending}
      onRefreshDaily={() => dailyMutation.mutate()}
      benchmark={benchmarkQuery.data ?? null}
      episodes={episodesQuery.data ?? []}
      recall={recallQuery.data ?? []}
      metacognition={metacognitionQuery.data ?? null}
      hypotheses={hypothesesQuery.data ?? null}
      initiative={initiativeQuery.data ?? null}
      initiativeBusy={initiativeMutation.isPending}
      onInitiativeConfig={(patch) => initiativeMutation.mutate(patch)}
      learningArms={learningArmsQuery.data ?? []}
      observedAssociationArms={observedAssociationQuery.data ?? []}
      economics={economicsQuery.data ?? null}
      autonomy={autonomyQuery.data ?? null}
      onOpenTable={onOpenTable}
      autopilot={autopilotQuery.data ?? null}
      autopilotBusy={
        autopilotMutation.isPending || autopilotEmergencyMutation.isPending
      }
      onToggleAutopilot={(actionKey, enabled) =>
        autopilotMutation.mutate({ actionKey, enabled })
      }
      onEmergencyStopAutopilot={() =>
        autopilotEmergencyMutation.mutate("stop")
      }
      onResumeAutopilot={() => autopilotEmergencyMutation.mutate("resume")}
      autopilotError={
        autopilotEmergencyMutation.isError
          ? autopilotEmergencyMutation.error instanceof Error
            ? autopilotEmergencyMutation.error.message
            : t("brain.center.autopilotError")
          : autopilotMutation.isError
            ? autopilotMutation.error instanceof Error
              ? autopilotMutation.error.message
              : t("brain.center.autopilotError")
            : null
      }
      actionBusy={applyActionMutation.isPending || dismissActionMutation.isPending}
      actionError={
        applyActionMutation.isError
          ? applyActionMutation.error instanceof Error
            ? applyActionMutation.error.message
            : t("brain.center.applyError")
          : null
      }
      onApplyAction={(id) => applyActionMutation.mutate(id)}
      onDismissAction={(id) => dismissActionMutation.mutate(id)}
      givenVerdict={givenVerdict}
      feedbackPending={feedbackMutation.isPending}
      onFeedback={handleFeedback}
      onEnterCerebro={() => void openImmersive()}
      immersiveLoading={immersiveLoading}
      immersiveLoadError={immersiveLoadError}
      onEnterChat={() => setChatOpen(true)}
      onOpenCash={onOpenCash}
    />
  );
}
