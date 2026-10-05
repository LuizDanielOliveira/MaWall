import { useShellTopbarHeight } from "../../lib/use-shell-topbar-height";
import { operatorErrorMessage } from "../../lib/operator-error";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, type AiVerdict } from "../../lib/api";
import { forecastRefetchDelayMs } from "../../lib/forecast-refresh";
import "./brain-legacy.css";
import { ShiftCommand } from "./ShiftCommand";
import { listOf, useSource } from "./brain-sources";
import { retryableLazyComponent } from "../../lib/retryable-lazy";

const BrainChat = retryableLazyComponent(() =>
  import("./BrainChat").then((module) => ({ default: module.BrainChat })),
);

/*
 * O painel "IA operacional" (`BrainDashboard`) FOI SUBSTITUIDO em 16/08/2026
 * pelo COMANDO DO TURNO (`ShiftCommand`), a pedido do dono.
 *
 * O diagnostico que motivou a troca nao foi de acabamento: a tela mostrava a IA
 * funcionando (Sinapse, provedor, agentes, investigacoes, eventos processados,
 * inferencias, custo por chamada) quando devia mostrar o RESTAURANTE
 * funcionando. Para chegar a primeira decisao era preciso atravessar oito
 * blocos e rolar a pagina; a recomendacao que evita um atraso tinha o mesmo
 * peso visual de "0 eventos processados"; o erro cru do provedor ocupava uma
 * faixa inteira acima da operacao; e a conversa abria numa coluna de 400px que
 * espremia o painel sem caber uma resposta.
 *
 * As seis abas (`now/forecast/memory/autonomy/health/audit`) sairam junto. Elas
 * eram a arvore de arquivos do backend virada menu: quem opera nao procura
 * "memoria", procura "o que eu faco agora". O conteudo continua todo acessivel,
 * mas em GAVETAS abertas sob demanda — e por isso as consultas que so alimentam
 * gaveta agora dependem de `openDrawer` em vez de `activeTab`.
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
  /** Navega pelo shell sem recarregar a aplicacao. */
  onOpenCash?: () => void;
  /** Nonce do launcher global: muda → abre a conversa da Sinapse. */
  openChatSignal?: number;
  canManageInitiative: boolean;
  canManageAutopilot: boolean;
  canViewBranch: boolean;
}) {
  const workspaceRef = useRef<HTMLDivElement>(null);
  useShellTopbarHeight(workspaceRef);
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [feedbackGiven, setFeedbackGiven] = useState<Record<string, AiVerdict>>(
    {},
  );
  const [chatOpen, setChatOpen] = useState(false);
  const [ask, setAsk] = useState<{ question: string | null; nonce: number }>({
    question: null,
    nonce: 0,
  });
  const [openDrawer, setOpenDrawer] = useState<string | null>(null);

  // Launcher global: qualquer tela pode chamar a Sinapse e cair na conversa.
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

  /*
   * SEMPRE LIGADAS porque a tela principal depende delas.
   *
   * `profile` da a comparacao "vs o normal deste horario" do salao, `stock` e
   * um dos blocos AO VIVO, `economics` e o que permite afirmar impacto medido
   * em vez de inventado, e `autonomy` e de onde sai a confianca de cada acao.
   * Todas tem `staleTime` largo — sao leituras derivadas, nao pulso.
   * Profile, economics e autonomy ainda nao recebem revisoes do servidor:
   * um heartbeat em primeiro plano limita a idade sem refetch por pedido.
   */
  const profileQuery = useQuery({
    queryKey: ["brain", "profile"],
    queryFn: () => api.brainProfile(token as string),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
  });
  const stockQuery = useQuery({
    queryKey: ["brain", "stock"],
    queryFn: () => api.brainStock(token as string),
    enabled: Boolean(token),
    staleTime: 10 * 60_000,
  });
  const economicsQuery = useQuery({
    queryKey: ["brain", "economics"],
    queryFn: () => api.brainEconomics(token as string),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
  });
  const autonomyQuery = useQuery({
    queryKey: ["brain", "autonomy"],
    queryFn: () => api.brainAutonomy(token as string),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
  });
  const forecastQuery = useQuery({
    queryKey: ["brain", "forecast"],
    queryFn: () => api.brainForecast(token as string),
    enabled: Boolean(token),
    staleTime: 60_000,
    // Reconsulta no vencimento que o servidor declarou (validUntil), nunca
    // mais tarde que os 5 min de antes: ver lib/forecast-refresh.js.
    refetchInterval: (query) =>
      forecastRefetchDelayMs(query.state.data, Date.now(), 5 * 60_000),
  });
  const actionRecsQuery = useQuery({
    queryKey: ["assistant", "recommendations"],
    queryFn: () => api.assistantRecommendations(token as string),
    enabled: Boolean(token),
    staleTime: 20_000,
    refetchInterval: 60_000,
  });
  const agentsQuery = useQuery({
    queryKey: ["brain", "agents"],
    queryFn: () => api.brainAgents(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 30_000 : 15_000,
  });
  // Episodios alimentam "Resultados recentes" na tela principal.
  const episodesQuery = useQuery({
    queryKey: ["brain", "episodes"],
    queryFn: () => api.brainEpisodes(token as string),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
    refetchInterval: realtimeActive ? 60_000 : false,
  });
  const initiativeQuery = useQuery({
    queryKey: ["brain", "initiative"],
    queryFn: () => api.brainInitiative(token as string),
    enabled: Boolean(token),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  /* ---- SO QUANDO A GAVETA ABRE ---- */

  // A governanca do piloto so aparece dentro da gaveta de autonomia. Ligada
  // sempre, ela era uma chamada a cada 60s alimentando uma tela fechada.
  const autopilotQuery = useQuery({
    queryKey: ["assistant", "autopilot"],
    queryFn: () => api.autopilotGovernance(token as string),
    enabled: Boolean(token && openDrawer === "autonomy"),
    refetchInterval: openDrawer === "autonomy" ? 60_000 : false,
  });

  // O Conselho: GET apenas le o ultimo materializado; polling nao cria decisoes.
  const councilQuery = useQuery({
    queryKey: ["brain", "council"],
    queryFn: () => api.brainCouncil(token as string),
    enabled: Boolean(token && openDrawer === "audit"),
    staleTime: 60_000,
  });
  const councilMutation = useMutation({
    mutationFn: () => api.createBrainCouncilDeliberation(token as string),
    onSuccess: (deliberation) => {
      queryClient.setQueryData(["brain", "council"], deliberation);
    },
  });
  const menuQuery = useQuery({
    queryKey: ["brain", "menu"],
    queryFn: () => api.brainMenu(token as string),
    enabled: Boolean(token && openDrawer === "menu"),
    staleTime: 10 * 60_000,
  });
  // Resumo do dia: GET puro; geracao/LLM so ocorre por comando explicito.
  const dailyQuery = useQuery({
    queryKey: ["brain", "daily"],
    queryFn: () => api.brainDaily(token as string),
    enabled: Boolean(
      token && (openDrawer === "summary" || openDrawer === "diagnostics"),
    ),
    staleTime: 15 * 60_000,
  });
  const dailyMutation = useMutation({
    mutationFn: () => api.refreshBrainDaily(token as string),
    onSuccess: (summary) => {
      queryClient.setQueryData(["brain", "daily"], summary);
    },
  });
  const benchmarkQuery = useQuery({
    queryKey: ["brain", "benchmark"],
    queryFn: () => api.brainBenchmark(token as string),
    enabled: Boolean(token && openDrawer === "benchmark"),
    staleTime: 15 * 60_000,
  });
  const metacognitionQuery = useQuery({
    queryKey: ["brain", "metacognition"],
    queryFn: () => api.brainMetacognition(token as string),
    enabled: Boolean(token && openDrawer === "diagnostics"),
    staleTime: 5 * 60_000,
  });
  const hypothesesQuery = useQuery({
    queryKey: ["brain", "hypotheses"],
    queryFn: () => api.brainHypotheses(token as string),
    enabled: Boolean(token && openDrawer === "learnings"),
    staleTime: 5 * 60_000,
  });
  const learningQuery = useQuery({
    queryKey: ["ai-learning"],
    queryFn: () => api.assistantLearning(token as string),
    enabled: Boolean(token && openDrawer === "learnings"),
    staleTime: 60_000,
  });
  const learningArmsQuery = useQuery({
    queryKey: ["brain", "learning"],
    queryFn: () => api.brainLearning(token as string),
    enabled: Boolean(token && openDrawer === "learnings"),
    staleTime: 5 * 60_000,
  });
  const observedAssociationQuery = useQuery({
    queryKey: ["brain", "observed-association"],
    queryFn: () => api.brainObservedAssociation(token as string),
    enabled: Boolean(token && openDrawer === "learnings"),
    staleTime: 5 * 60_000,
  });

  /* ---- mutacoes ---- */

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

  /*
   * O ESTADO VIAJA COM O DADO.
   *
   * Ate 02/09/2026 este conteiner passava `query.data ?? null` (ou `?? []`)
   * para a tela e descartava `isError`, `isPending` e `isPaused`. A tela nao
   * tinha como distinguir "carregando", "sem dado", "sem permissao" e "API
   * caida" — e escolhia mostrar zero e chamar o zero de "sob controle". O
   * envelope (brain-sources.ts) leva o estado junto: quem julga o turno le o
   * estado, quem desenha continua lendo o dado.
   */
  const enabled = Boolean(token);
  const brainSource = useSource(brainQuery, { enabled });
  const briefingSource = useSource(briefingQuery, { enabled });
  const profileSource = useSource(profileQuery, { enabled });
  const stockSource = useSource(stockQuery, { enabled });
  const economicsSource = useSource(economicsQuery, { enabled });
  const autonomySource = useSource(autonomyQuery, { enabled });
  const forecastSource = useSource(forecastQuery, { enabled });
  const actionRecsSource = useSource(actionRecsQuery, { enabled });
  const agentsSource = useSource(agentsQuery, { enabled });
  const episodesSource = useSource(episodesQuery, { enabled });
  const initiativeSource = useSource(initiativeQuery, { enabled });
  const shiftSources = useMemo(
    () => ({
      brain: brainSource,
      briefing: briefingSource,
      actionRecommendations: actionRecsSource,
      agents: agentsSource,
      forecast: forecastSource,
      stock: stockSource,
      profile: profileSource,
    }),
    [
      brainSource,
      briefingSource,
      actionRecsSource,
      agentsSource,
      forecastSource,
      stockSource,
      profileSource,
    ],
  );

  const brain = brainSource.data;
  const briefing = briefingSource.data;
  const decisionId = briefing?.decisionId ?? null;
  const givenVerdict = decisionId ? feedbackGiven[decisionId] : undefined;

  function handleFeedback(verdict: AiVerdict) {
    if (!decisionId) return;
    feedbackMutation.mutate({ decisionLogId: decisionId, verdict });
  }

  /*
   * A CONVERSA E UM WORKSPACE, NAO UMA COLUNA DE 400px.
   *
   * A gaveta antiga tinha largura fixa: espremia o painel de um lado e nao
   * cabia uma resposta com evidencia do outro — as duas coisas ao mesmo tempo,
   * que e o pior resultado possivel. Agora a divisao e proporcional (60/40) e o
   * painel ao lado sabe que encolheu, entao ele mesmo se reorganiza em vez de
   * so espremer as colunas que tinha.
   *
   * Em telas estreitas a conversa ocupa tudo: fingir duas colunas onde nao
   * cabem produz duas colunas ruins em vez de uma boa.
   */
  return (
    <div
      ref={workspaceRef}
      className={`cmd-workspace${chatOpen ? " is-chat-open" : ""}`}
    >
      <ShiftCommand
        token={token}
        realtimeActive={realtimeActive}
        canViewBranch={canViewBranch}
        brain={brain}
        briefing={briefing}
        sources={shiftSources}
        learning={learningQuery.data ?? null}
        resolution={evalQuery.data?.resolution ?? null}
        profile={profileSource.data}
        forecast={forecastSource.data}
        actionRecommendations={listOf(actionRecsSource)}
        agents={listOf(agentsSource)}
        council={councilQuery.data ?? null}
        councilLoading={councilQuery.isFetching || councilMutation.isPending}
        onDeliberate={() => councilMutation.mutate()}
        menu={menuQuery.data ?? null}
        stock={stockSource.data}
        daily={dailyQuery.data ?? null}
        dailyLoading={dailyQuery.isFetching || dailyMutation.isPending}
        onRefreshDaily={() => dailyMutation.mutate()}
        benchmark={benchmarkQuery.data ?? null}
        episodes={listOf(episodesSource)}
        metacognition={metacognitionQuery.data ?? null}
        hypotheses={hypothesesQuery.data ?? null}
        initiative={initiativeSource.data}
        initiativeBusy={initiativeMutation.isPending}
        canManageInitiative={canManageInitiative}
        onInitiativeConfig={
          canManageInitiative
            ? (patch) => initiativeMutation.mutate(patch)
            : undefined
        }
        learningArms={learningArmsQuery.data ?? []}
        observedAssociationArms={observedAssociationQuery.data ?? []}
        economics={economicsSource.data}
        autonomy={autonomySource.data}
        autopilot={autopilotQuery.data ?? null}
        canManageAutopilot={canManageAutopilot}
        autopilotBusy={
          autopilotMutation.isPending || autopilotEmergencyMutation.isPending
        }
        autopilotError={
          autopilotEmergencyMutation.isError
            ? operatorErrorMessage(
                autopilotEmergencyMutation.error,
                t,
                t("brain.center.autopilotError"),
              )
            : autopilotMutation.isError
              ? operatorErrorMessage(
                  autopilotMutation.error,
                  t,
                  t("brain.center.autopilotError"),
                )
              : null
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
        actionBusy={
          applyActionMutation.isPending || dismissActionMutation.isPending
        }
        actionError={
          applyActionMutation.isError
            ? operatorErrorMessage(
                applyActionMutation.error,
                t,
                t("brain.center.applyError"),
              )
            : null
        }
        onApplyAction={(id) => applyActionMutation.mutate(id)}
        onDismissAction={(id) => dismissActionMutation.mutate(id)}
        givenVerdict={givenVerdict}
        feedbackPending={feedbackMutation.isPending}
        onFeedback={handleFeedback}
        onAsk={(question) => {
          setAsk((current) => ({
            question: question ?? null,
            nonce: current.nonce + 1,
          }));
          setChatOpen(true);
        }}
        chatOpen={chatOpen}
        onOpenTable={onOpenTable}
        onOpenCash={onOpenCash}
        onDrawerChange={setOpenDrawer}
      />

      {/*
        A conversa so entra na arvore quando aberta. Manter o chat montado e
        escondido custaria as consultas dele rodando para sempre atras de uma
        tela que ninguem esta vendo.
      */}
      {chatOpen && (
        <aside
          className="cmd-chat-pane"
          aria-label={t("brain.chat.dockAria", "Conversa com a Sinapse")}
        >
          <Suspense
            fallback={
              <div
                className="cmd-chat-loading"
                role="status"
                aria-live="polite"
              >
                {t("shift.ask.preparing")}
              </div>
            }
          >
            <BrainChat
              token={token}
              onBack={() => {
                setChatOpen(false);
                setAsk({ question: null, nonce: 0 });
              }}
              onOpenTable={onOpenTable}
              initialQuestion={ask.question}
              askNonce={ask.nonce}
            />
          </Suspense>
        </aside>
      )}
    </div>
  );
}
