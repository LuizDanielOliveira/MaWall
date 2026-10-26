import { useShellTopbarHeight } from "../../lib/use-shell-topbar-height";
import { operatorErrorMessage } from "../../lib/operator-error";
import { publishGutterCompensation } from "../../lib/scrollbar-gutter";
import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import { api, type AiVerdict } from "../../lib/api";
import { forecastRefetchDelayMs } from "../../lib/forecast-refresh";
import {
  deriveRemoteDataState,
  type RemoteDataState,
} from "../../lib/remote-data-state";
import { useOnlineStatus } from "../remote-data/use-online-status";
import "./brain-legacy.css";
import { ShiftCommand } from "./ShiftCommand";
import type { HandoffDestination } from "../../lib/shift-handoff";
import { listOf, useSource } from "./brain-sources";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { firstName } from "./sinapse-chat-model";
import { useSinapseHome, type SinapseHomeInputs } from "./sinapse-home-model";
import type { ChatDraftHandoff } from "../../lib/chat-draft-handoff";

const BrainChat = retryableLazyComponent(() =>
  import("./BrainChat").then((module) => ({ default: module.BrainChat })),
);

type SinapseView = "sinapse" | "turno";

/**
 * A idade em que a leitura do turno deixa de ser "agora": a mesma linha de
 * `buildShiftStatus` (`staleReadingMin >= 5`, shift-command-model.ts), que
 * troca o estado do Turno para "Dados desatualizados".
 */
const SHIFT_READING_STALE_MS = 5 * 60_000;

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
 *
 * Em 11/10/2026 a SINAPSE virou a tela (redesenho aprovado pelo dono): ela
 * abre primeiro, com o turno resumido no inicio dela, e o Comando do turno
 * inteiro mora na aba "Turno". As duas abas sao a MESMA tela: a conversa
 * fica montada (escondida) enquanto a pessoa consulta o turno, e a pergunta
 * feita na barra do turno chega na conversa sem se perder.
 */

export function BrainCenter({
  token,
  realtimeActive,
  onOpenTable,
  onOpenCash,
  onOpenMarketing,
  canOpenHandoffSource,
  onOpenHandoffSource,
  openChatSignal,
  draftHandoff,
  canManageInitiative,
  canManageAutopilot,
  canViewBranch,
  onRemoteStateChange,
}: {
  token: string | null;
  realtimeActive: boolean;
  /** Leva o gestor do chat/painel direto a mesa no salao (mesmo pulmao). */
  onOpenTable?: (tableId: string) => void;
  /** Navega pelo shell sem recarregar a aplicacao. */
  onOpenCash?: () => void;
  /** Campaigns remain useful when the conversational provider is unavailable. */
  onOpenMarketing?: () => void;
  canOpenHandoffSource?: (target: HandoffDestination) => boolean;
  onOpenHandoffSource?: (target: HandoffDestination) => boolean;
  /** Nonce do launcher global: muda → abre a conversa da Sinapse. */
  openChatSignal?: number;
  /** Reviewed text to edit, never the Turno bar's automatic-send channel. */
  draftHandoff?: ChatDraftHandoff | null;
  canManageInitiative: boolean;
  canManageAutopilot: boolean;
  canViewBranch: boolean;
  /**
   * O sinal "Dados" da barra do topo (OperationalDashboard), no mesmo
   * contrato das outras telas: o estado da leitura do turno e quando ela foi
   * feita.
   */
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
}) {
  const workspaceRef = useRef<HTMLDivElement>(null);
  useShellTopbarHeight(workspaceRef);
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [feedbackGiven, setFeedbackGiven] = useState<Record<string, AiVerdict>>(
    {},
  );
  const { user, authorizationIdentity } = useAuth();
  const [view, setView] = useState<SinapseView>("sinapse");
  const chatOpen = view === "sinapse";
  const [ask, setAsk] = useState<{ question: string | null; nonce: number }>({
    question: null,
    nonce: 0,
  });
  const [openDrawer, setOpenDrawer] = useState<string | null>(null);

  /*
   * As gavetas so existem no Turno. Voltar para a Sinapse fecha a gaveta
   * aberta, senao a consulta que so ela usa (piloto, conselho, cardapio)
   * continuaria rodando atras de uma tela que ninguem esta vendo.
   */
  const focusAfterView = useRef(false);
  function showView(next: SinapseView, moveFocus = false) {
    focusAfterView.current = moveFocus && next !== view;
    setView(next);
    if (next === "sinapse") setOpenDrawer(null);
  }

  /*
   * A troca de vista nao derruba o foco. O que a pessoa usou (o botao da
   * troca, a barra de pergunta do Turno) some com a vista antiga, entao o
   * foco vai para o botao apertado da vista nova. Nao vai para o campo da
   * Sinapse: com uma resposta chegando ele fica desabilitado e o perderia.
   */
  useEffect(() => {
    const root = workspaceRef.current;
    if (!focusAfterView.current || !root) return;
    focusAfterView.current = false;
    [...root.querySelectorAll<HTMLElement>('.cmd-view[aria-pressed="true"]')]
      .find((button) => button.getClientRects().length > 0)
      ?.focus({ preventScroll: true });
  }, [view]);

  /*
   * A SINAPSE VAI ATE A BORDA DA JANELA (12/10/2026). A calha da barra de
   * rolagem que a casca reserva no `html` era uma faixa de 12px na direita,
   * fora da conversa e do Historico (que nao chegava a borda). A Sinapse nao
   * rola por fora, entao enquanto ela esta na tela a calha sai, como em
   * Entregas (`html[data-sinapse-chat]`, brain-chat.css). No Turno a pagina
   * rola, e a calha volta.
   */
  useLayoutEffect(() => {
    if (!chatOpen) return;
    const root = document.documentElement;
    const releaseCompensation = publishGutterCompensation(root);
    root.dataset.sinapseChat = "";
    return () => {
      delete root.dataset.sinapseChat;
      releaseCompensation();
    };
  }, [chatOpen]);

  // Launcher global: qualquer tela pode chamar a Sinapse e cair na conversa.
  useEffect(() => {
    if (openChatSignal && openChatSignal > 0) {
      setView("sinapse");
      setOpenDrawer(null);
    }
  }, [openChatSignal]);

  // Estado neural: invalidado por evento via socket (realtime-query-router);
  // o intervalo e so heartbeat (o pulso de 10min desliza mesmo sem eventos).
  const brainQuery = useQuery({
    queryKey: ["brain", "state"],
    queryFn: () => api.brainState(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    // Ela alimenta o sinal "Dados" da barra (abaixo): o relogio para com a
    // aba escondida e o refetch de foco cobre a volta (contrato UI-01).
    refetchIntervalInBackground: false,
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
   * O SINAL "DADOS" DA BARRA LE A MESMA LEITURA DO TURNO (12/10/2026).
   *
   * O Turno dizia "Atualizado ha 90 dias" e a barra do topo seguia calada: o
   * painel so alimenta o sinal com cozinha, bar, salao ou uma tela que
   * reporte o proprio estado (como Relatorios). Esta tela agora reporta
   * igual: carregando, falha, permissao e sem rede pelo nucleo comum
   * (`deriveRemoteDataState`), e a idade e a da LEITURA (`capturedAt`, a do
   * "Atualizado ha" do Turno), nao a da ultima consulta, que pode ter acabado
   * de trazer o mesmo retrato velho. As duas vistas leem as mesmas consultas,
   * entao o sinal vale para a Sinapse e para o Turno.
   */
  const online = useOnlineStatus();
  const lastRead = brain?.capturedAt ?? briefing?.generatedAt ?? null;
  const parsedReadAt = lastRead ? Date.parse(lastRead) : Number.NaN;
  const readAt = Number.isFinite(parsedReadAt) ? parsedReadAt : 0;
  const hasReading = brain !== null;
  useEffect(() => {
    if (!onRemoteStateChange || !token) return;
    const report = () => {
      // Sem `isFetching`: a reconsulta de fundo nao rebaixa o sinal (quem
      // diz se a leitura envelheceu e o `capturedAt`), e o conteiner nao
      // redesenha a cada poll.
      const state = deriveRemoteDataState({
        signals: [
          {
            isError: brainQuery.isError,
            isSuccess: brainQuery.isSuccess,
            error: brainQuery.error,
            dataUpdatedAt: readAt,
          },
        ],
        hasData: hasReading,
        isEmpty: false,
        online,
        staleAfterMs: SHIFT_READING_STALE_MS,
      });
      onRemoteStateChange(state, readAt);
      return state;
    };
    // A leitura envelhece sem consulta nova nenhuma: no minuto em que ela
    // passa da linha, o sinal vira sozinho.
    if (report() !== "ready" || readAt === 0) return;
    const timer = window.setTimeout(
      report,
      readAt + SHIFT_READING_STALE_MS - Date.now() + 1_000,
    );
    return () => window.clearTimeout(timer);
  }, [
    onRemoteStateChange,
    token,
    online,
    hasReading,
    brainQuery.isError,
    brainQuery.isSuccess,
    brainQuery.error,
    readAt,
  ]);

  /*
   * O INICIO DA SINAPSE LE AS MESMAS FONTES DO TURNO.
   *
   * A saudacao, o pulso e as sugestoes saem das mesmas consultas (com o mesmo
   * estado de cada uma) que o Comando do turno usa: o inicio nunca mostra um
   * numero que o turno nao mostraria.
   */
  const homeInputs = useMemo<SinapseHomeInputs>(
    () => ({
      token,
      realtimeActive,
      brain,
      briefing,
      sources: shiftSources,
      actionRecommendations: listOf(actionRecsSource),
      givenVerdict,
      initiative: initiativeSource.data,
      forecast: forecastSource.data,
      economics: economicsSource.data,
      resolution: evalQuery.data?.resolution ?? null,
      autonomy: autonomySource.data,
      profile: profileSource.data,
      stock: stockSource.data,
    }),
    [
      token,
      realtimeActive,
      brain,
      briefing,
      shiftSources,
      actionRecsSource,
      givenVerdict,
      initiativeSource,
      forecastSource,
      economicsSource,
      evalQuery.data,
      autonomySource,
      profileSource,
      stockSource,
    ],
  );

  /*
   * A TROCA ENTRE SINAPSE E TURNO.
   *
   * Botoes com `aria-pressed` num grupo rotulado: sao duas vistas da mesma
   * tela, nao abas de documentos diferentes. Na Sinapse a troca mora no
   * cabecalho da conversa; no Turno, no cabecalho do painel, na altura dele.
   */
  const viewSwitch = (
    <div
      className="cmd-views"
      data-view={view}
      role="group"
      aria-label={t("brain.sinapse.view.aria")}
    >
      <button
        type="button"
        className="cmd-view"
        aria-pressed={view === "sinapse"}
        onClick={() => showView("sinapse", true)}
      >
        {t("brain.sinapse.view.sinapse")}
      </button>
      <button
        type="button"
        className="cmd-view"
        aria-pressed={view === "turno"}
        onClick={() => showView("turno", true)}
      >
        {t("brain.sinapse.view.turno")}
      </button>
      {onOpenMarketing && (
        <button type="button" className="cmd-view" onClick={onOpenMarketing}>
          {t("nav.marketing.label")}
        </button>
      )}
    </div>
  );

  /*
   * A CONVERSA E A TELA, E O TURNO E UMA ABA DELA.
   *
   * Ate 11/10/2026 a conversa abria numa coluna ao lado do painel (60/40).
   * Agora ela ocupa o workspace inteiro, com a altura da janela; cada parte
   * rola dentro de si. O Turno so e montado na aba dele, e a conversa fica
   * montada (escondida) no Turno para nao perder o que estava sendo dito.
   */
  return (
    <div
      ref={workspaceRef}
      className={`cmd-workspace${chatOpen ? " is-chat-open" : ""}`}
    >
      {!chatOpen && (
        <ShiftCommand
          handoffScope={`${user?.tenantId}:${user?.branchId}:${user?.id}:${authorizationIdentity}`}
          canOpenHandoffSource={canOpenHandoffSource}
          onOpenHandoffSource={onOpenHandoffSource}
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
            showView("sinapse", true);
          }}
          chatOpen={false}
          viewSwitch={viewSwitch}
          onOpenTable={onOpenTable}
          onOpenCash={onOpenCash}
          onDrawerChange={setOpenDrawer}
        />
      )}

      <aside
        className="cmd-chat-pane"
        hidden={!chatOpen}
        aria-label={t("brain.chat.dockAria", "Conversa com a ALI")}
      >
        <Suspense
          fallback={
            <div className="cmd-chat-loading" role="status" aria-live="polite">
              {t("shift.ask.preparing")}
            </div>
          }
        >
          <SinapsePane
            key={`${user?.tenantId}:${user?.branchId}:${user?.id}:${authorizationIdentity}`}
            memoryScope={
              user
                ? `${user.tenantId}:${user.branchId ?? ""}:${user.id}:${authorizationIdentity}`
                : ""
            }
            homeInputs={homeInputs}
            token={token}
            onOpenTable={onOpenTable}
            initialQuestion={ask.question}
            draftHandoff={chatOpen ? draftHandoff : null}
            askNonce={ask.nonce}
            userName={firstName(user?.name)}
            headerStart={viewSwitch}
          />
        </Suspense>
      </aside>
    </div>
  );
}

/**
 * O inicio e calculado aqui, ao lado da conversa, e nao no BrainCenter: o
 * relogio de 30 s do inicio redesenha so a conversa, nunca o painel do turno.
 */
function SinapsePane({
  homeInputs,
  ...chat
}: { homeInputs: SinapseHomeInputs } & Omit<
  ComponentProps<typeof BrainChat>,
  "home"
>) {
  const home = useSinapseHome(homeInputs);
  return <BrainChat {...chat} home={home} />;
}
