import { Suspense, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, type AiVerdict } from "../../lib/api";
import "./brain-legacy.css";
import { BrainDashboard, type SinapseTab } from "./BrainDashboard";
import { retryableLazyComponent } from "../../lib/retryable-lazy";

const BrainChat = retryableLazyComponent(() =>
  import("./BrainChat").then((module) => ({ default: module.BrainChat })),
);

/*
 * O "universo" (grafo vivo em DOM/SVG) FOI REMOVIDO em 10/08/2026, a pedido do
 * dono: era uma vista bonita que nao levava a decisao nenhuma. Saiu o botao, o
 * carregamento sob demanda do chunk, o modo de demonstracao que existia so para
 * abri-lo, e as consultas "profundas" que so ele consumia — essas ultimas eram
 * o custo real, porque puxavam dado pesado do servidor para alimentar orbitas.
 *
 * Os arquivos `CerebroImersivo.tsx`, `immersive-data.ts` e `universe-model.ts`
 * foram apagados junto. Codigo que ninguem alcanca nao fica "guardado por via
 * das duvidas": fica no historico do git, que e onde ele e recuperavel sem
 * confundir quem le a arvore hoje.
 */

export function BrainCenter({
  token,
  realtimeActive,
  onOpenTable,
  onOpenCash,
  openChatSignal,
  canManageInitiative,
  canManageAutopilot,
  canViewBranch,
}: {
  token: string | null;
  realtimeActive: boolean;
  /** Leva o gestor do chat/painel direto a mesa no salao (mesmo pulmao). */
  onOpenTable?: (tableId: string) => void;
  /** Navega pelo shell sem recarregar a aplicação. */
  onOpenCash?: () => void;
  /** Nonce do launcher global: muda → abre o chat da Sinapse. */
  openChatSignal?: number;
  canManageInitiative: boolean;
  canManageAutopilot: boolean;
  canViewBranch: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [feedbackGiven, setFeedbackGiven] = useState<Record<string, AiVerdict>>(
    {},
  );
  const [chatOpen, setChatOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<SinapseTab>("now");

  // Launcher global: qualquer tela pode chamar a Sinapse e cair direto no chat.
  useEffect(() => {
    if (openChatSignal && openChatSignal > 0) {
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

  /*
   * A consulta de turno atual saiu daqui junto com o universo.
   *
   * Ela existia so para dar a ele o estado honesto "turno fechado", e so era
   * ligada quando ele abria. O painel NAO dependia dela: `BrainDashboard`
   * calcula o proprio `data.shiftState` em `brain-dashboard-data.ts`, a partir
   * do briefing e da permissao de caixa. Manter a consulta aqui seria uma
   * chamada de rede a cada 30s alimentando um valor que ninguem le — e foi o
   * lint de variavel nao usada que apontou isso, depois de eu ter concluido o
   * contrario lendo o codigo.
   */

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
    enabled: Boolean(token && activeTab === "memory"),
    refetchInterval: realtimeActive ? 60_000 : 30_000,
  });

  // Fase 8: perfil aprendido, previsao de ocupacao e acoes executaveis.
  const profileQuery = useQuery({
    queryKey: ["brain", "profile"],
    queryFn: () => api.brainProfile(token as string),
    enabled: Boolean(
      token && (activeTab === "forecast" || activeTab === "memory"),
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
    enabled: Boolean(token && (activeTab === "now" || activeTab === "audit")),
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
    enabled: Boolean(token && activeTab === "forecast"),
    staleTime: 10 * 60_000,
  });
  // Degrau 4: demanda + estoque (risco de ruptura).
  const stockQuery = useQuery({
    queryKey: ["brain", "stock"],
    queryFn: () => api.brainStock(token as string),
    enabled: Boolean(token && activeTab === "forecast"),
    staleTime: 10 * 60_000,
  });
  // Resumo do dia: GET puro; geracao/LLM so ocorre por comando explicito.
  const dailyQuery = useQuery({
    queryKey: ["brain", "daily"],
    queryFn: () => api.brainDaily(token as string),
    enabled: Boolean(token && (activeTab === "now" || activeTab === "audit")),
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
    enabled: Boolean(token && activeTab === "forecast"),
    staleTime: 15 * 60_000,
  });
  // Fase 9: memoria episodica (timeline + o que a IA recorda agora).
  const episodesQuery = useQuery({
    queryKey: ["brain", "episodes"],
    queryFn: () => api.brainEpisodes(token as string),
    enabled: Boolean(
      token &&
      (activeTab === "now" || activeTab === "memory" || activeTab === "audit"),
    ),
    staleTime: 5 * 60_000,
    refetchInterval: realtimeActive ? 60_000 : false,
  });
  const recallQuery = useQuery({
    queryKey: ["brain", "recall"],
    queryFn: () => api.brainRecall(token as string),
    enabled: Boolean(token && activeTab === "memory"),
    staleTime: 60_000,
    refetchInterval: 2 * 60_000,
  });
  // Fase 9 (Salto 4): metacognicao — o que a IA sabe e nao sabe.
  const metacognitionQuery = useQuery({
    queryKey: ["brain", "metacognition"],
    queryFn: () => api.brainMetacognition(token as string),
    enabled: Boolean(token && activeTab === "health"),
    staleTime: 5 * 60_000,
  });
  // Consolidacao: padroes observacionais recorrentes.
  const hypothesesQuery = useQuery({
    queryKey: ["brain", "hypotheses"],
    queryFn: () => api.brainHypotheses(token as string),
    enabled: Boolean(token && activeTab === "health"),
    staleTime: 5 * 60_000,
  });
  // Fase 9 (Salto 3): iniciativa — nudges ativos + governanca "nao incomodar".
  const initiativeQuery = useQuery({
    queryKey: ["brain", "initiative"],
    queryFn: () => api.brainInitiative(token as string),
    enabled: Boolean(token && (activeTab === "now" || activeTab === "health")),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const initiativeMutation = useMutation({
    mutationFn: (
      patch: Partial<NonNullable<typeof initiativeQuery.data>["config"]>,
    ) => {
      if (!token || !canManageInitiative) {
        throw new Error("Acesso restrito.");
      }
      return api.setInitiativeConfig(token, patch);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["brain", "initiative"] });
    },
  });
  // Passo 2: o que a IA aprendeu que funciona (credito por tipo × contexto).
  const learningArmsQuery = useQuery({
    queryKey: ["brain", "learning"],
    queryFn: () => api.brainLearning(token as string),
    enabled: Boolean(
      token && (activeTab === "memory" || activeTab === "audit"),
    ),
    staleTime: 5 * 60_000,
  });
  // Passo 3: impacto medido da IA (quanto poupou — tempo/R$ concretizados).
  const economicsQuery = useQuery({
    queryKey: ["brain", "economics"],
    queryFn: () => api.brainEconomics(token as string),
    enabled: Boolean(
      token && (activeTab === "memory" || activeTab === "audit"),
    ),
    staleTime: 5 * 60_000,
  });
  // Associacao observacional: aceites vs nao aceites, sem claim causal.
  const observedAssociationQuery = useQuery({
    queryKey: ["brain", "observed-association"],
    queryFn: () => api.brainObservedAssociation(token as string),
    enabled: Boolean(token && activeTab === "memory"),
    staleTime: 5 * 60_000,
  });
  // Escada de autonomia por merito: a IA sobe/desce de autonomia sozinha.
  const autonomyQuery = useQuery({
    queryKey: ["brain", "autonomy"],
    queryFn: () => api.brainAutonomy(token as string),
    enabled: Boolean(token && activeTab === "autonomy"),
    staleTime: 5 * 60_000,
  });

  // Degrau 2: governanca do piloto automatico (opt-in, gate por dados).
  const autopilotQuery = useQuery({
    queryKey: ["assistant", "autopilot"],
    queryFn: () => api.autopilotGovernance(token as string),
    enabled: Boolean(token && activeTab === "autonomy"),
    refetchInterval: 60_000,
  });
  const autopilotMutation = useMutation({
    mutationFn: (input: { actionKey: string; enabled: boolean }) => {
      if (!token || !canManageAutopilot) throw new Error("Acesso restrito.");
      return api.setAutopilot(token, input);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant", "autopilot"] });
    },
  });
  const autopilotEmergencyMutation = useMutation({
    mutationFn: (command: "stop" | "resume") => {
      if (!token || !canManageAutopilot) throw new Error("Acesso restrito.");
      return command === "stop"
        ? api.emergencyStopAutopilot(token)
        : api.resumeAutopilotAfterEmergencyStop(token);
    },
    onSuccess: (governance) => {
      queryClient.setQueryData(["assistant", "autopilot"], governance);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant", "autopilot"] });
    },
  });

  const applyActionMutation = useMutation({
    mutationFn: (id: string) =>
      api.applyAssistantRecommendation(token as string, id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["tables"] });
      queryClient.invalidateQueries({ queryKey: ["bills"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });
  const dismissActionMutation = useMutation({
    mutationFn: (id: string) =>
      api.dismissAssistantRecommendation(token as string, id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });

  const feedbackMutation = useMutation({
    mutationFn: (input: { decisionLogId: string; verdict: AiVerdict }) =>
      api.assistantFeedback(token as string, input),
    onSuccess: (_data, input) => {
      setFeedbackGiven((prev) => ({
        ...prev,
        [input.decisionLogId]: input.verdict,
      }));
      queryClient.invalidateQueries({ queryKey: ["assistant", "eval"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });

  const brain = brainQuery.data ?? null;
  const briefing = briefingQuery.data ?? null;
  const learning = learningQuery.data ?? null;
  const decisionId = briefing?.decisionId ?? null;
  const givenVerdict = decisionId ? feedbackGiven[decisionId] : undefined;

  function handleFeedback(verdict: AiVerdict) {
    if (!decisionId) return;
    feedbackMutation.mutate({ decisionLogId: decisionId, verdict });
  }

  /*
   * O CHAT VIROU GAVETA, e nao mais uma tela que engole a anterior.
   *
   * Ate 10/08/2026, perguntar a Sinapse desmontava o painel inteiro e o
   * substituia pelo chat. Isso quebrava justamente o uso normal: a pergunta
   * quase sempre e SOBRE o que esta na tela ("por que a mesa 12 esta parada?"),
   * e a tela sumia no instante em que se perguntava. Voltar exigia um clique em
   * "voltar" e reconstruir o contexto de cabeca.
   *
   * Agora ele desliza pela direita e o painel continua ali, ao lado. Fechar
   * recolhe de volta para a direita. Em telas estreitas a gaveta ocupa a
   * largura toda — nao ha espaco para duas colunas, e fingir que ha produz duas
   * colunas ruins em vez de uma boa.
   */
  return (
    <div className={`syn-with-chat${chatOpen ? " is-chat-open" : ""}`}>
      <BrainDashboard
        activeTab={activeTab}
        onActiveTabChange={setActiveTab}
        token={token}
        realtimeActive={realtimeActive}
        canViewBranch={canViewBranch}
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
        canManageInitiative={canManageInitiative}
        onInitiativeConfig={
          canManageInitiative
            ? (patch) => initiativeMutation.mutate(patch)
            : undefined
        }
        learningArms={learningArmsQuery.data ?? []}
        observedAssociationArms={observedAssociationQuery.data ?? []}
        economics={economicsQuery.data ?? null}
        autonomy={autonomyQuery.data ?? null}
        onOpenTable={onOpenTable}
        autopilot={autopilotQuery.data ?? null}
        canManageAutopilot={canManageAutopilot}
        autopilotBusy={
          autopilotMutation.isPending || autopilotEmergencyMutation.isPending
        }
        onToggleAutopilot={(actionKey, enabled) => {
          if (canManageAutopilot) {
            autopilotMutation.mutate({ actionKey, enabled });
          }
        }}
        onEmergencyStopAutopilot={() => {
          if (canManageAutopilot) autopilotEmergencyMutation.mutate("stop");
        }}
        onResumeAutopilot={() => {
          if (canManageAutopilot) autopilotEmergencyMutation.mutate("resume");
        }}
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
        actionBusy={
          applyActionMutation.isPending || dismissActionMutation.isPending
        }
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
        onEnterChat={() => setChatOpen((aberto) => !aberto)}
        chatOpen={chatOpen}
        onOpenCash={onOpenCash}
      />

      {/*
        A gaveta so entra na arvore quando aberta. Manter o chat montado e
        escondido custaria as consultas dele rodando para sempre atras de uma
        tela que ninguem esta vendo.
      */}
      {chatOpen && (
        <aside
          className="syn-chat-dock"
          aria-label={t("brain.chat.dockAria", "Conversa com a Sinapse")}
        >
          <Suspense
            fallback={
              <div
                className="syn-chat-loading"
                role="status"
                aria-live="polite"
              >
                Preparando a conversa…
              </div>
            }
          >
            <BrainChat
              token={token}
              onBack={() => setChatOpen(false)}
              onOpenTable={onOpenTable}
            />
          </Suspense>
        </aside>
      )}
    </div>
  );
}
