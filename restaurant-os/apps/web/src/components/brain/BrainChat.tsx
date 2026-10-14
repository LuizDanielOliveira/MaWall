import { DialogPresence, DialogSurface } from "../../ui/dialog-presence";
import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  chatHistoryState,
  createLatestChatOperation,
  retryQuestionForTurn,
} from "../../lib/chat-interactions";
import {
  ArrowRight,
  BookOpen,
  Ellipsis,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Globe,
  History,
  Info,
  Lightbulb,
  RotateCcw,
  Search,
  Square,
  SquarePen,
  Table2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type AiVerdict,
  type ChatActionCard,
  type ChatCapabilities,
  type ChatChart,
  type ChatClaim,
  type ChatClarification,
  type ChatMemoryProposal,
  type ChatStreamClaim,
  type ChatConversationSummary,
  type ChatHistoryMessage,
  type ChatProgress,
  type ChatProgressStep,
  type ChatReply,
  type ChatSource,
} from "../../lib/api";
import type { ChatStreamEvent } from "../../lib/sse-stream";
import {
  ChatAttachments,
  ChatAttachmentButton,
  ChatAttachmentSource,
} from "./ChatAttachments";
import { useChatAttachments } from "./use-chat-attachments";
import { ChatClarificationCard } from "./ChatClarificationCard";
import { ChatMemoryProposalCard, SinapseMemoryPanel } from "./SinapseMemory";
import { Markdown } from "./Markdown";
import { ChatActionCards } from "./ChatActionCards";
import { SINAPSE_NAME, type Translator } from "./agents";
import {
  branchDateKey,
  currentBranchDateKey,
  formatDateWithWeekday,
  formatMonthDay,
  formatNumber,
  formatTime,
} from "../../ui/formatters";
import { SinapseCharts } from "./SinapseChart";
import { SinapseFeedback, type FeedbackDetails } from "./SinapseFeedback";
import { VoiceDraftInput } from "./VoiceDraftInput";
import type { OrbState } from "./SinapseOrb";
import { SinapseMascot } from "./SinapseMascot";
import {
  SINAPSE_MASCOT_ACTIVE,
  type SinapseMascotStatus,
} from "./sinapse-mascot-contract";
import { useSinapseMascotBroadcast } from "./sinapse-mascot-status";
import { SinapseHero, SinapseNudges } from "./SinapseHome";
import { SinapseSteps } from "./SinapseSteps";
import {
  answerBlocks,
  blocksFromStreamedClaims,
  streamedClaimText,
  conversationTitle,
  groupConversations,
  mergeSteps,
  safeSourceUrl,
  searchingWeb,
  settleSteps,
  sourceKind,
  stepLabelKey,
} from "./sinapse-chat-model";
import type { SinapseHome } from "./sinapse-home-model";
import { travelFrom, useStillness } from "./use-sinapse-motion";
import "./brain-chat.css";

/**
 * A SINAPSE (redesenho de 11/10/2026, aprovado pelo dono no prototipo).
 *
 * Uma tela so, com dois momentos. No INICIO: a esfera, a saudacao, o pulso
 * do turno, o campo no centro e tres sugestoes. Na CONVERSA: o campo desce
 * para o rodape, a esfera pousa ao lado da resposta e cada resposta mostra
 * os passos reais que a Sinapse deu, os numeros que tem fonte, as fontes
 * (com o link da pagina, quando vem da internet), o cartao da acao preparada
 * e ate tres perguntas para continuar.
 *
 * O chat continua sobre a MESMA verdade do briefing: cada resposta vem de
 * tool-use nos servicos de evidencia, e o servidor so devolve citacao que
 * conferiu. A tela nunca inventa fonte: citacao sem claim nao aparece.
 */

type ChatRequestPayload = {
  question: string;
  conversationId?: string;
  clientRequestId: string;
  webSearch: boolean;
  deepThinking: boolean;
  files?: readonly File[];
};

type Turn = {
  retryPayload?: ChatRequestPayload;
  attachmentCount?: number;
  streamClaims?: ChatStreamClaim[];
  clarification?: ChatClarification;
  memoryProposal?: ChatMemoryProposal;
  interruption?: string;
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt?: string;
  pending?: boolean;
  error?: boolean;
  retryQuestion?: string;
  source?: "llm" | "deterministic";
  sources?: ChatSource[];
  claims?: ChatClaim[];
  toolsUsed?: string[];
  followUps?: string[];
  feedbackDecisionId?: string | null;
  actions?: ChatActionCard[];
  /** Graficos montados pelo servidor com os dados que a Sinapse leu. */
  charts?: ChatChart[];
  requestId?: string;
  steps?: ChatProgressStep[];
  startedAt?: number;
  elapsedMs?: number;
  webSearch?: boolean;
  deepThinking?: boolean;
  /** Chegou nesta sessao: acende em ordem. Reaberta do historico, nao. */
  live?: boolean;
  /** Primeira resposta, pedida do inicio: espera a esfera grande pousar. */
  arriving?: boolean;
  /** Uma acao desta resposta acabou de ser confirmada aqui (anel verde). */
  doneAt?: number;
};

type Flight = {
  shell: DOMRect | null;
  row: DOMRect | null;
  text: DOMRect | null;
  orb: DOMRect | null;
  userTurnId: string | null;
  pendingTurnId: string | null;
};

/** Primeiro passo enquanto o servidor ainda nao contou nenhum. */
const FIRST_STEP: ChatProgressStep = {
  key: "think",
  tool: null,
  state: "running",
  detail: null,
};

/*
 * As chamadas moram aqui, e nao em `lib/api.ts`, de proposito: o cliente da
 * API entra no pacote de TODAS as telas, e estas so existem na tela de IA.
 */
async function askSinapse(
  token: string,
  body: {
    question: string;
    conversationId?: string;
    clientRequestId: string;
    webSearch: boolean;
    deepThinking: boolean;
  },
  signal: AbortSignal,
  streaming: boolean,
  onEvent: (event: ChatStreamEvent) => void,
  onFallback: () => void,
  files?: readonly File[],
) {
  const fallback = () => {
    onFallback();
    return api.request<ChatReply>("/assistant/chat", {
      method: "POST",
      token,
      body,
      idempotencyKey: body.clientRequestId,
      // O prazo profundo configuravel chega a 300 s; preserve 5 s de margem.
      timeoutMs: body.deepThinking ? 305_000 : body.webSearch ? 80_000 : 45_000,
      signal,
    });
  };
  if (!streaming && !files?.length) return fallback();
  const { streamChat } = await import("../../lib/sse-stream");
  return streamChat({
    body,
    signal,
    onEvent,
    files,
    onIdle: (progressSignal) =>
      readProgress(token, body.clientRequestId, progressSignal),
    fallback,
  });
}

function readProgress(token: string, requestId: string, signal?: AbortSignal) {
  return api.request<ChatProgress>(
    `/assistant/chat/requests/${encodeURIComponent(requestId)}/progress`,
    { token, signal },
  );
}

function readCapabilities(token: string) {
  return api.request<ChatCapabilities>("/assistant/chat/capabilities", {
    token,
  });
}

export function BrainChat({
  token,
  memoryScope,
  onOpenTable,
  initialQuestion,
  askNonce = 0,
  home = null,
  userName = null,
  headerStart,
}: {
  token: string | null;
  memoryScope: string;
  onOpenTable?: (tableId: string) => void;
  /**
   * Pergunta digitada na barra do Comando do turno. A barra e o chat sao a
   * MESMA conversa: quem escreveu "onde esta o gargalo?" na tela nao deveria
   * ter de escrever de novo aqui dentro.
   */
  initialQuestion?: string | null;
  /**
   * Muda a cada pergunta enviada pela barra. E um contador, e nao o texto, que
   * dispara o envio — senao perguntar duas vezes a MESMA coisa (comum quando a
   * operacao mudou no meio) nao mandaria nada na segunda vez.
   */
  askNonce?: number;
  /** Saudacao, pulso e sugestoes do inicio (derivados no BrainCenter). */
  home?: SinapseHome | null;
  /** Primeiro nome de quem esta usando, para a saudacao. */
  userName?: string | null;
  /** Inicio do cabecalho: a troca entre Sinapse e Turno. */
  headerStart?: ReactNode;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  // A pesquisa na web comeca LIGADA (decisao do dono, 12/10/2026: "tem que
  // ja ter tudo ativado"). Ligada, ela so oferece a ferramenta: a Sinapse
  // pesquisa quando a pergunta pede (onde comprar, preco de mercado) e
  // responde do restaurante quando nao pede. Quem quiser desliga no globo.
  const [webSearch, setWebSearch] = useState(() => {
    try {
      return sessionStorage.getItem("sinapse:web-search") !== "off";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem("sinapse:web-search", webSearch ? "on" : "off");
    } catch {
      /* Memory still preserves the choice in this chat. */
    }
  }, [webSearch]);
  const [streaming, setStreaming] = useState(false);
  const [conversationMenu, setConversationMenu] = useState(false);
  const [memoryPanel, setMemoryPanel] = useState<
    "restaurant" | "conversation" | null
  >(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const closeMemory = useCallback(() => {
    setMemoryPanel(null);
    menuTriggerRef.current?.focus({ preventScroll: true });
  }, []);
  const [deepThinking, setDeepThinking] = useState(false);
  const [focused, setFocused] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [conversationMeta, setConversationMeta] = useState<{
    title: string;
    createdAt: string;
  } | null>(null);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [mascotTurnId, setMascotTurnId] = useState<string | null>(null);
  const [historySelection, setHistorySelection] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [feedbackBusy, setFeedbackBusy] = useState<Record<string, boolean>>({});
  const feedbackInFlight = useRef(new Set<string>());
  const historyOperation = useRef(createLatestChatOperation());
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [feedbackByTurn, setFeedbackByTurn] = useState<
    Record<string, AiVerdict>
  >({});
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLFormElement | null>(null);
  const shellRef = useRef<HTMLSpanElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const heroOrbRef = useRef<HTMLSpanElement | null>(null);
  const historyPanelRef = useRef<HTMLElement | null>(null);
  const historyTriggerRef = useRef<HTMLButtonElement | null>(null);
  const requestControllerRef = useRef<AbortController | null>(null);
  const activeRequestIdRef = useRef<string | null>(null);
  const flightRef = useRef<Flight | null>(null);
  const forceScrollRef = useRef(false);

  const isHome = turns.length === 0;
  const pending = activeRequestId !== null;
  const still = useStillness(rootRef, pending);
  const activeTurn = pending
    ? turns.find((turn) => turn.requestId === activeRequestId && turn.pending)
    : undefined;
  // O menu acompanha os fatos do chat, inclusive as frases ja recebidas por SSE.
  const mascot = useSinapseMascotBroadcast(
    pending
      ? activeTurn?.streamClaims?.length
        ? "responding"
        : searchingWeb(activeTurn?.steps ?? [])
          ? "searching"
          : "thinking"
      : focused || draft.trim().length > 0
        ? "focused"
        : "idle",
  );

  /* ---------------------------- capacidades ---------------------------- */

  // O botao de web e o de pensar mais a fundo so aparecem quando funcionam.
  // Uma falha passageira (a API reiniciando num deploy) nao pode sumir com os
  // botoes pela sessao inteira: tenta de novo duas vezes, com folga.
  const capabilitiesQuery = useQuery({
    queryKey: ["assistant", "chat-capabilities"],
    queryFn: () => readCapabilities(token as string),
    enabled: Boolean(token),
    staleTime: 10 * 60_000,
    retry: 2,
    retryDelay: 4_000,
  });
  const canUseWeb = capabilitiesQuery.data?.webSearch === true;
  const canThinkDeep = capabilitiesQuery.data?.deepThinking === true;
  const canAttach = capabilitiesQuery.data?.attachments === true;
  const attachments = useChatAttachments({ enabled: canAttach });

  /* ----------------------- os passos, ao vivo ----------------------- */

  // Enquanto a resposta nao chega, le os passos reais do servidor. Comeca a
  // cada 1,5 s e alarga para 2,5 s depois de 15 s (a pesquisa longa nao
  // precisa de mais leitura, e o limite por IP e compartilhado na loja).
  const progressStartedAt = useRef(0);
  const progressQuery = useQuery({
    queryKey: ["assistant", "chat-progress", activeRequestId],
    queryFn: () => readProgress(token as string, activeRequestId as string),
    enabled: Boolean(token && activeRequestId) && !streaming,
    refetchInterval: () =>
      Date.now() - progressStartedAt.current < 15_000 ? 1_500 : 2_500,
    retry: false,
    gcTime: 0,
  });
  const progressSteps = progressQuery.data?.steps;
  useEffect(() => {
    if (!progressSteps || !activeRequestId) return;
    setTurns((prev) =>
      prev.map((turn) =>
        turn.requestId === activeRequestId && turn.pending
          ? { ...turn, steps: mergeSteps(turn.steps ?? [], progressSteps) }
          : turn,
      ),
    );
  }, [progressSteps, activeRequestId]);

  /* ------------------------------ historico ------------------------------ */

  // Historico de conversas (so busca quando o gestor abre o painel).
  const historyQuery = useQuery({
    queryKey: ["assistant", "chat-history"],
    queryFn: () => api.assistantChatHistory(token as string),
    enabled: Boolean(token) && historyOpen,
    staleTime: 30_000,
    retry: (failureCount, error) =>
      chatHistoryState({ isError: true, error }) !== "forbidden" &&
      failureCount < 2,
  });

  /** Abre uma conversa passada como ponto de partida do thread atual. */
  async function loadFromHistory(item: ChatConversationSummary) {
    if (!token) return;
    setHistorySelection(item.id);
    setHistoryError(null);
    const result = await historyOperation.current.run(() =>
      api.assistantChatMessages(token, item.id),
    );
    if (result.status === "stale") return;
    setHistorySelection(null);
    if (result.status === "error") {
      setHistoryError(
        operatorErrorMessage(result.error, t, t("brain.chat.historyLoadError")),
      );
      return;
    }
    setTurns(result.value.map(historyMessageToTurn));
    mascot.reset();
    setMascotTurnId(null);
    setConversationId(item.id);
    setConversationMeta({ title: item.title, createdAt: item.createdAt });
    closeHistory();
    setDraft("");
  }

  const closeHistory = useCallback(() => {
    historyOperation.current.invalidate();
    setHistorySelection(null);
    setHistoryError(null);
    setHistoryFilter("");
    setHistoryOpen(false);
  }, []);

  // O historico em dias (Hoje, Ontem, datas), ja filtrado pela busca.
  const historyData = historyQuery.data;
  const historyCount = historyData?.length ?? 0;
  const historyGroups = useMemo(
    () =>
      groupConversations(historyData ?? [], {
        query: historyFilter,
        dayKey: (iso) => branchDateKey(new Date(iso)),
        dayLabel: (iso) => formatDateWithWeekday(iso),
        today: currentBranchDateKey(),
        yesterday: branchDateKey(new Date(Date.now() - 86_400_000)),
        todayLabel: t("brain.chat.historyToday"),
        yesterdayLabel: t("brain.chat.historyYesterday"),
      }),
    [historyData, historyFilter, t],
  );
  // A ordem de entrada da lista inteira, atravessando os dias.
  const historyOrder = useMemo(
    () =>
      new Map(
        historyGroups
          .flatMap((group) => group.items)
          .map((item, index) => [item.id, index]),
      ),
    [historyGroups],
  );

  const askMutation = useMutation({
    mutationFn: (input: ChatRequestPayload & { signal: AbortSignal }) =>
      askSinapse(
        token as string,
        {
          question: input.question,
          conversationId: input.conversationId,
          clientRequestId: input.clientRequestId,
          webSearch: input.webSearch,
          deepThinking: input.deepThinking,
        },
        input.signal,
        capabilitiesQuery.data?.streaming === true,
        (event) => {
          if (
            input.signal.aborted ||
            activeRequestIdRef.current !== input.clientRequestId
          )
            return;
          if (event.event === "ready") {
            if (event.data.conversationId)
              setConversationId(event.data.conversationId);
            return;
          }
          setTurns((current) =>
            current.map((turn) => {
              if (turn.requestId !== input.clientRequestId || !turn.pending)
                return turn;
              if (event.event === "progress")
                return {
                  ...turn,
                  steps: mergeSteps(turn.steps ?? [], event.data.steps),
                };
              if (event.event === "reset")
                return {
                  ...turn,
                  streamClaims: [],
                  content: "",
                  claims: [],
                  sources: [],
                };
              if (event.event !== "claim") return turn;
              const claims = [
                ...(turn.streamClaims ?? []).filter(
                  (claim) => claim.index !== event.data.index,
                ),
                event.data,
              ].sort((a, b) => a.index - b.index);
              const sources = [
                ...new Map(
                  [...(turn.sources ?? []), ...event.data.sources].map(
                    (source) => [source.ref, source],
                  ),
                ).values(),
              ];
              return {
                ...turn,
                streamClaims: claims,
                claims,
                sources,
                content: streamedClaimText(claims),
              };
            }),
          );
        },
        () => setStreaming(false),
        input.files,
      ),
  });

  /* ------------------------------ rolagem ------------------------------ */

  /*
   * ROLAR ATE O FIM SO QUANDO A PESSOA JA ESTAVA PERTO DO FIM.
   *
   * Quem subiu para reler uma resposta (copiar um numero, por exemplo) nao
   * pode ser puxado de volta quando a proxima chega. A distancia ate o fim e
   * lida a cada rolagem, ANTES de o novo turno entrar no DOM — depois dele o
   * `scrollHeight` ja cresceu e a conta mentiria. A propria pergunta sempre
   * rola: quem acabou de enviar quer ver o que enviou. Quando a resposta
   * chega, a vista vai ao COMECO dela (quem pergunta le de cima para baixo).
   * E a suavizacao respeita `prefers-reduced-motion`.
   */
  const nearEndRef = useRef(true);
  function trackScroll(event: React.UIEvent<HTMLDivElement>) {
    const node = event.currentTarget;
    nearEndRef.current =
      node.scrollHeight - node.scrollTop - node.clientHeight < 120;
  }
  const lastTurn = turns.at(-1);
  const lastAnsweredId =
    lastTurn?.role === "assistant" &&
    (!lastTurn.pending || Boolean(lastTurn.streamClaims?.length))
      ? lastTurn.id
      : null;
  const streamedCount = lastTurn?.streamClaims?.length ?? 0;
  const pendingSteps = lastTurn?.pending ? (lastTurn.steps?.length ?? 0) : 0;
  const seenAnswerRef = useRef<string | null>(null);
  useEffect(() => {
    const node = scrollRef.current;
    // O inicio nao rola: a esfera e a saudacao comecam no lugar delas.
    if (!node || turns.length === 0) return;
    const forced = forceScrollRef.current;
    forceScrollRef.current = false;
    const answerArrived =
      lastAnsweredId !== null && lastAnsweredId !== seenAnswerRef.current;
    seenAnswerRef.current = lastAnsweredId;
    if (!forced && !nearEndRef.current) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    let top = node.scrollHeight;
    if (!forced && answerArrived) {
      const answer = node.querySelector<HTMLElement>(
        `[data-turn="${lastAnsweredId}"]`,
      );
      const question = answer?.previousElementSibling as HTMLElement | null;
      const anchor = question ?? answer;
      if (anchor) top = Math.min(top, Math.max(0, anchor.offsetTop - 16));
    }
    node.scrollTo({ top, behavior: reduced ? "auto" : "smooth" });
  }, [turns.length, lastAnsweredId, pendingSteps, streamedCount]);

  /* --------------------- a viagem (inicio -> conversa) --------------------- */

  function measureFlight(
    userTurnId: string | null,
    pendingTurnId: string | null,
  ) {
    flightRef.current = {
      shell: shellRef.current?.getBoundingClientRect() ?? null,
      row: rowRef.current?.getBoundingClientRect() ?? null,
      text: textareaRef.current?.getBoundingClientRect() ?? null,
      orb: heroOrbRef.current?.getBoundingClientRect() ?? null,
      userTurnId,
      pendingTurnId,
    };
  }

  useLayoutEffect(() => {
    const flight = flightRef.current;
    if (!flight) return;
    flightRef.current = null;
    const scroller = scrollRef.current;
    if (scroller && flight.userTurnId) {
      // A conversa ja comeca no fim: a viagem mede o lugar definitivo.
      scroller.scrollTop = scroller.scrollHeight;
    }
    travelFrom(shellRef.current, flight.shell, { scale: true });
    travelFrom(rowRef.current, flight.row);
    if (flight.userTurnId && scroller) {
      const bubble = scroller.querySelector<HTMLElement>(
        `[data-turn="${flight.userTurnId}"] .bchat-bubble`,
      );
      travelFrom(bubble, flight.text, { duration: 860 });
    }
    if (flight.pendingTurnId && flight.orb && scroller) {
      const orb = scroller.querySelector<HTMLElement>(
        `[data-turn="${flight.pendingTurnId}"] .bchat-mascot`,
      );
      // A esfera que viaja nao "nasce" de novo (ver `replaceEntrance`).
      travelFrom(orb, flight.orb, {
        scale: true,
        duration: 1_050,
        replaceEntrance: true,
      });
    }
  });

  /* ------------------------------ ciclo ------------------------------ */

  useEffect(() => {
    if (!historyOpen) return;
    const panel = historyPanelRef.current;
    const historyTrigger = historyTriggerRef.current;
    const first = panel?.querySelector<HTMLElement>(
      "button, [href], input, [tabindex]:not([tabindex='-1'])",
    );
    // O painel ainda esta entrando pela direita: focar sem rolar nada.
    first?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeHistory();
        historyTrigger?.focus();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          "button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex='-1'])",
        ),
      );
      if (focusable.length === 0) return;
      const firstItem = focusable[0];
      const lastItem = focusable.at(-1);
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem?.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      historyTrigger?.focus();
    };
  }, [historyOpen, closeHistory]);

  useEffect(
    () => () => {
      requestControllerRef.current?.abort();
      historyOperation.current.invalidate();
    },
    [token],
  );

  // O campo cresce com o texto (ate um teto) e volta a uma linha quando vazio.
  useLayoutEffect(() => {
    const field = textareaRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, 192)}px`;
  }, [draft, isHome]);

  function send(question: string, retryTurn?: Turn) {
    const retry = retryTurn?.retryPayload;
    const trimmed = (retry?.question ?? question).trim();
    if (
      !trimmed ||
      activeRequestIdRef.current ||
      !token ||
      (!retry && attachments.isProcessing)
    )
      return;
    mascot.reset();
    const startedAt = Date.now();
    const payload: ChatRequestPayload = retry ?? {
      question: trimmed,
      conversationId,
      clientRequestId: crypto.randomUUID(),
      webSearch: capabilitiesQuery.data?.webSearch !== false && webSearch,
      deepThinking: canThinkDeep && deepThinking,
      files: canAttach
        ? attachments.attachments.map((item) => item.file)
        : undefined,
    };
    const userTurn: Turn = {
      id: `u-${startedAt}`,
      role: "user",
      content: trimmed,
      attachmentCount: payload.files?.length,
      createdAt: new Date(startedAt).toISOString(),
      live: true,
    };
    const pendingId = retry && retryTurn ? retryTurn.id : `a-${startedAt}`;
    const {
      clientRequestId,
      webSearch: useWeb,
      deepThinking: useDeep,
    } = payload;
    const controller = new AbortController();
    requestControllerRef.current = controller;
    activeRequestIdRef.current = clientRequestId;
    progressStartedAt.current = startedAt;
    if (!retry) measureFlight(userTurn.id, isHome ? pendingId : null);
    forceScrollRef.current = true;
    setActiveRequestId(clientRequestId);
    setMascotTurnId(pendingId);
    setStreaming(capabilitiesQuery.data?.streaming === true);
    setActionError(null);
    if (!conversationMeta) {
      setConversationMeta({
        title: trimmed,
        createdAt: userTurn.createdAt as string,
      });
    }
    const pendingTurn: Turn = {
      id: pendingId,
      role: "assistant",
      content: "",
      pending: true,
      retryQuestion: trimmed,
      retryPayload: payload,
      requestId: clientRequestId,
      startedAt,
      steps: [],
      webSearch: useWeb,
      deepThinking: useDeep,
      live: true,
      arriving: isHome,
    };
    setTurns((prev) =>
      retry
        ? prev.map((turn) => (turn.id === pendingId ? pendingTurn : turn))
        : [...prev, userTurn, pendingTurn],
    );
    if (!retry) setDraft("");

    askMutation.mutate(
      {
        ...payload,
        signal: controller.signal,
      },
      {
        onSuccess: (reply) => {
          if (!controller.signal.aborted) {
            setMascotTurnId(pendingId);
            mascot.mark("responding", 2_600);
          }
          if (
            !retry ||
            (attachments.attachments.length === (payload.files?.length ?? 0) &&
              attachments.attachments.every(
                (item, index) => item.file === payload.files?.[index],
              ))
          )
            attachments.clearAttachments();
          void queryClient.invalidateQueries({
            queryKey: ["assistant", "chat-history"],
          });
          setConversationId(reply.conversationId);
          const elapsedMs = Date.now() - startedAt;
          setTurns((prev) =>
            prev.map((turn) =>
              turn.id === pendingId
                ? {
                    ...turn,
                    retryPayload: undefined,
                    content: reply.answer,
                    source: reply.source,
                    sources: reply.sources,
                    claims: reply.claims,
                    toolsUsed: reply.toolsUsed,
                    feedbackDecisionId: reply.feedbackDecisionId,
                    actions: reply.actions,
                    followUps: reply.followUps ?? [],
                    charts: reply.charts ?? [],
                    clarification: reply.clarification,
                    memoryProposal: reply.memoryProposal,
                    streamClaims: undefined,
                    pending: false,
                    elapsedMs,
                    steps: settleSteps(turn.steps ?? []),
                  }
                : turn,
            ),
          );
          // A fotografia final dos passos: o ultimo pode ter entrado depois
          // da ultima leitura. Sem ela, fica o que ja estava na tela.
          void readProgress(token, clientRequestId)
            .then((progress) =>
              setTurns((prev) =>
                prev.map((turn) =>
                  turn.id === pendingId
                    ? {
                        ...turn,
                        steps: settleSteps(
                          mergeSteps(turn.steps ?? [], progress.steps),
                        ),
                      }
                    : turn,
                ),
              ),
            )
            .catch(() => undefined);
        },
        onError: (error) => {
          // Cancelar nao e falha e nunca dispara a reacao de erro.
          if (!controller.signal.aborted) {
            setMascotTurnId(pendingId);
            mascot.mark("error", 4_200);
          } else mascot.reset();
          setTurns((prev) =>
            prev.map((turn) =>
              turn.id === pendingId
                ? {
                    ...turn,
                    content:
                      turn.content ||
                      (controller.signal.aborted
                        ? t("brain.chat.interrupted")
                        : operatorErrorMessage(
                            error,
                            t,
                            t("brain.chat.answerError"),
                          )),
                    interruption: turn.content
                      ? controller.signal.aborted
                        ? t("brain.chat.interrupted")
                        : operatorErrorMessage(
                            error,
                            t,
                            t("brain.chat.answerError"),
                          )
                      : undefined,
                    pending: false,
                    error: true,
                    steps: settleSteps(turn.steps ?? []),
                  }
                : turn,
            ),
          );
        },
        onSettled: () => {
          setActiveRequestId(null);
          setStreaming(false);
          activeRequestIdRef.current = null;
          requestControllerRef.current = null;
        },
      },
    );
  }

  /*
   * A pergunta vinda da barra dispara quando o CONTADOR muda. O `sendRef`
   * existe porque `send` e recriado a cada render: usa-lo como dependencia
   * reenviaria a pergunta a cada tecla digitada no campo.
   */
  const sendRef = useRef(send);
  sendRef.current = send;
  const firedNonceRef = useRef(-1);
  useEffect(() => {
    if (firedNonceRef.current === askNonce) return;
    const question = initialQuestion?.trim();
    if (!question || !token) return;
    firedNonceRef.current = askNonce;
    // Com uma resposta ainda chegando, a pergunta da barra nao se perde: vai
    // para o campo (depois do que ja estava escrito), pronta para enviar.
    if (activeRequestIdRef.current) {
      setDraft((current) =>
        current.trim() ? `${current.trimEnd()}\n${question}` : question,
      );
      return;
    }
    sendRef.current(question);
  }, [askNonce, initialQuestion, token]);

  async function stop() {
    if (!activeRequestId || !token) return;
    mascot.reset();
    requestControllerRef.current?.abort();
    await api
      .cancelAssistantChat(token, activeRequestId)
      .catch(() => undefined);
  }

  function startNewConversation() {
    if (pending) return;
    mascot.reset();
    measureFlight(null, null);
    setMascotTurnId(null);
    setTurns([]);
    setConversationId(undefined);
    setConversationMeta(null);
    setDraft("");
    setActionError(null);
  }

  async function copyTurn(turn: Turn) {
    setActionError(null);
    try {
      await navigator.clipboard.writeText(turn.content);
      setCopiedTurnId(turn.id);
      window.setTimeout(() => setCopiedTurnId(null), 1_500);
    } catch {
      setActionError(t("brain.chat.copyError"));
    }
  }

  async function giveFeedback(turn: Turn, verdict: AiVerdict, details?: FeedbackDetails): Promise<boolean> {
    if (
      !token ||
      !turn.feedbackDecisionId ||
      feedbackInFlight.current.has(turn.id)
    )
      return false;
    feedbackInFlight.current.add(turn.id);
    setFeedbackBusy((current) => ({ ...current, [turn.id]: true }));
    setActionError(null);
    try {
      await api.assistantFeedback(token, {
        decisionLogId: turn.feedbackDecisionId,
        verdict,
        ...details,
      });
      setFeedbackByTurn((current) => ({ ...current, [turn.id]: verdict }));
      return true;
    } catch (error) {
      setActionError(
        operatorErrorMessage(error, t, t("brain.chat.feedbackError")),
      );
      return false;
    } finally {
      feedbackInFlight.current.delete(turn.id);
      setFeedbackBusy((current) => ({ ...current, [turn.id]: false }));
    }
  }

  function updateCard(turnId: string, updated: ChatActionCard) {
    setTurns((prev) =>
      prev.map((candidate) =>
        candidate.id === turnId
          ? {
              ...candidate,
              actions: candidate.actions?.some((card) => card.id === updated.id)
                ? candidate.actions.map((card) => card.id === updated.id ? updated : card)
                : [...(candidate.actions ?? []), updated],
            }
          : candidate,
      ),
    );
  }

  /** "Ajustar": o pedido de ajuste comeca no campo, com o cursor no fim. */
  function adjustCard(card: ChatActionCard) {
    setDraft(t("brain.sinapse.action.adjustDraft", { title: card.titulo }));
    window.requestAnimationFrame(() => {
      const field = textareaRef.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    });
  }

  const historyState = chatHistoryState(historyQuery);
  const title = conversationTitle(conversationMeta?.title);
  const heroOrbState: OrbState = still
    ? "still"
    : focused || draft.trim().length > 0
      ? "listening"
      : "idle";
  /*
   * O convite animado e o texto de apoio do campo sao a MESMA frase em dois
   * desenhos: quem decide qual aparece e uma condicao so. Antes o convite
   * seguia o foco do campo e o apoio seguia o foco do formulario, e com o foco
   * num botao do campo (pesquisa na web) os dois apareciam um por cima do outro.
   */
  const showHint = isHome && !draft && !focused;

  return (
    <div
      ref={rootRef}
      className={`brain-chat ${isHome ? "is-home" : "is-thread"}`}
      data-still={still ? "" : undefined}
    >
      <header className="bchat-head">
        <div className="bchat-head-start">
          {headerStart ?? (
            <span className="bchat-brand">
              <strong>{SINAPSE_NAME}</strong>
            </span>
          )}
        </div>
        {!isHome && title && (
          <div className="bchat-title">
            <div className="bchat-title-text">
              <strong>{title}</strong>
              {conversationMeta && (
                <span>
                  {formatWhen(
                    t,
                    lastTurnAt(turns) ?? conversationMeta.createdAt,
                  )}
                </span>
              )}
            </div>
          </div>
        )}
        <div className="bchat-head-tools">
          {(conversationId || capabilitiesQuery.data?.memory) && (
            <div className="bchat-menu">
              <button
                type="button"
                className="bchat-tool-btn"
                ref={menuTriggerRef}
                aria-label={t("brain.chat.memory.menu")}
                aria-expanded={conversationMenu}
                onClick={() => setConversationMenu((value) => !value)}
              >
                <Ellipsis size={19} aria-hidden="true" />
              </button>
              {conversationMenu && (
                <div
                  className="bchat-menu-options"
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setConversationMenu(false);
                      (
                        event.currentTarget
                          .previousElementSibling as HTMLElement
                      )?.focus();
                    }
                  }}
                >
                  {conversationId && (
                    <button
                      type="button"
                      onClick={() => {
                        setConversationMenu(false);
                        setMemoryPanel("conversation");
                      }}
                    >
                      <BookOpen size={16} aria-hidden="true" />
                      {t("brain.chat.memory.conversation")}
                    </button>
                  )}
                  {capabilitiesQuery.data?.memory && (
                    <button
                      type="button"
                      onClick={() => {
                        setConversationMenu(false);
                        setMemoryPanel("restaurant");
                      }}
                    >
                      <BookOpen size={16} aria-hidden="true" />
                      {t("brain.chat.memory.title")}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <button
            ref={historyTriggerRef}
            type="button"
            className={`bchat-tool-btn${historyOpen ? " is-active" : ""}`}
            disabled={pending}
            onClick={() =>
              historyOpen ? closeHistory() : setHistoryOpen(true)
            }
            title={t("brain.chat.historyTitle")}
          >
            <History size={17} aria-hidden="true" />
            <span>{t("brain.chat.history")}</span>
          </button>
          {!isHome && (
            <button
              type="button"
              className="bchat-tool-btn"
              disabled={pending}
              onClick={startNewConversation}
              title={t("brain.chat.newChatTitle")}
            >
              <SquarePen size={17} aria-hidden="true" />
              <span>{t("brain.chat.newChat")}</span>
            </button>
          )}
        </div>
      </header>

      <div
        className="bchat-scroll"
        ref={scrollRef}
        onScroll={trackScroll}
        aria-busy={pending}
      >
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {pending
            ? t("brain.chat.liveThinking")
            : turns.at(-1)?.role === "assistant"
              ? t("brain.chat.liveReady")
              : ""}
        </div>
        {isHome ? (
          <SinapseHero
            ref={heroOrbRef}
            home={home}
            name={userName}
            orbState={heroOrbState}
          />
        ) : (
          <div className="bchat-thread">
            {turns.map((turn, index) =>
              turn.role === "user" ? (
                <div
                  key={turn.id}
                  className={`bchat-turn is-user${turn.live ? " is-live" : ""}`}
                  data-turn={turn.id}
                >
                  <div className="bchat-bubble">
                    <p className="bchat-text">{turn.content}</p>
                    {Boolean(turn.attachmentCount) && (
                      <small className="bchat-attachment-count">
                        {t("brain.attachments.label")} · {turn.attachmentCount}
                      </small>
                    )}
                  </div>
                </div>
              ) : (
                <AssistantTurn
                  key={turn.id}
                  turn={turn}
                  token={token}
                  conversationId={conversationId}
                  memoryScope={memoryScope}
                  canManageMemory={
                    capabilitiesQuery.data?.memoryManage === true
                  }
                  isLast={index === turns.length - 1}
                  mascotStatus={
                    turn.id === mascotTurnId
                      ? mascot.status
                      : !pending &&
                          index === turns.length - 1 &&
                          mascot.status === "focused"
                        ? "focused"
                        : "idle"
                  }
                  still={still}
                  busy={pending}
                  copied={copiedTurnId === turn.id}
                  verdict={feedbackByTurn[turn.id]}
                  feedbackBusy={Boolean(feedbackBusy[turn.id])}
                  onCopy={() => void copyTurn(turn)}
                  onFeedback={(verdict, details) => giveFeedback(turn, verdict, details)}
                  onRetry={(question) => send(question, turn)}
                  onAsk={(question) => send(question)}
                  onOpenTable={onOpenTable}
                  onCardChange={(card) => updateCard(turn.id, card)}
                  onAdjust={adjustCard}
                  onDone={() => {
                    // O cartao so chama aqui depois do EXECUTED do servidor.
                    if (!activeRequestIdRef.current) {
                      setMascotTurnId(turn.id);
                      mascot.mark("success", 2_400);
                    }
                    setTurns((prev) =>
                      prev.map((candidate) =>
                        candidate.id === turn.id
                          ? { ...candidate, doneAt: Date.now() }
                          : candidate,
                      ),
                    );
                  }}
                />
              ),
            )}
          </div>
        )}
      </div>

      {actionError && (
        <p className="bchat-text is-error bchat-error-line" role="alert">
          {actionError}
        </p>
      )}

      <form
        ref={composerRef}
        onPaste={(event) => {
          if (!pending) attachments.onPaste(event);
        }}
        onDrop={(event) => {
          if (!pending) attachments.onDrop(event);
        }}
        onDragOver={attachments.onDragOver}
        className={`bchat-composer ${isHome ? "is-home" : "is-dock"}${pending ? " is-busy" : ""}${draft ? "" : " is-empty"}`}
        onSubmit={(event) => {
          event.preventDefault();
          send(draft);
        }}
      >
        <span
          className="bchat-composer-shell"
          ref={shellRef}
          aria-hidden="true"
        >
          <span className="bchat-composer-glow" />
        </span>
        <label className="sr-only" htmlFor="sinapse-chat-question">
          {t("brain.chat.questionLabel", { name: SINAPSE_NAME })}
        </label>
        {canAttach &&
          (attachments.attachments.length > 0 ||
            attachments.error ||
            attachments.isProcessing) && (
            <ChatAttachments
              attachments={attachments.attachments}
              onRemove={(id) => {
                if (!pending) attachments.removeAttachment(id);
              }}
              isProcessing={attachments.isProcessing}
              error={attachments.error}
            />
          )}
        <div className="bchat-composer-row" ref={rowRef}>
          {showHint && <ComposerHint paused={still || pending} />}
          <textarea
            id="sinapse-chat-question"
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                send(draft);
              }
            }}
            placeholder={
              showHint
                ? undefined
                : isHome
                  ? t("brain.sinapse.placeholderHome", { name: SINAPSE_NAME })
                  : t("brain.sinapse.placeholder")
            }
            disabled={pending}
          />
          {(canUseWeb || canThinkDeep || canAttach) && (
            <div className="bchat-composer-tools">
              {canAttach && (
                <ChatAttachmentButton
                  onFiles={(files) => void attachments.addFiles(files)}
                  disabled={
                    pending ||
                    attachments.isProcessing ||
                    attachments.attachments.length >= 3
                  }
                />
              )}
              {canUseWeb && (
                <button
                  type="button"
                  className="bchat-toggle is-web"
                  aria-pressed={webSearch}
                  aria-label={t("brain.sinapse.toggle.web")}
                  title={t("brain.sinapse.toggle.webHint")}
                  onClick={() => setWebSearch((value) => !value)}
                >
                  <Globe size={16} aria-hidden="true" />
                  <span className="bchat-toggle-label">
                    {t("brain.sinapse.toggle.web")}
                  </span>
                </button>
              )}
              {canThinkDeep && (
                <button
                  type="button"
                  className="bchat-toggle is-deep"
                  aria-pressed={deepThinking}
                  aria-label={t("brain.sinapse.toggle.deep")}
                  title={t("brain.sinapse.toggle.deepHint")}
                  onClick={() => setDeepThinking((value) => !value)}
                >
                  <Lightbulb size={16} aria-hidden="true" />
                  <span className="bchat-toggle-label">
                    {t("brain.sinapse.toggle.deep")}
                  </span>
                </button>
              )}
            </div>
          )}
          {pending ? (
            <button
              type="button"
              className="bchat-send is-stop"
              data-action="stop"
              onClick={() => void stop()}
              aria-label={t("brain.chat.stopAria")}
            >
              <Square size={14} fill="currentColor" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="submit"
              className="bchat-send"
              disabled={!draft.trim() || attachments.isProcessing}
              aria-label={t("brain.chat.sendAria")}
            >
              <ArrowUp size={18} aria-hidden="true" />
            </button>
          )}
        </div>
        <VoiceDraftInput key={`${memoryScope}:${conversationId ?? "draft"}`} disabled={pending || attachments.isProcessing} onInsert={(text) => {
          setDraft(current => current.trim() ? `${current}\n${text}` : text);
          textareaRef.current?.focus();
        }} />
      </form>

      {isHome && (
        <SinapseNudges
          home={home}
          disabled={pending || !token}
          canUseWeb={canUseWeb}
          onAsk={(question) => send(question)}
        />
      )}

      <DialogPresence>{memoryPanel && token && (
        <SinapseMemoryPanel
          mode={memoryPanel}
          token={token}
          memoryScope={memoryScope}
          conversationId={conversationId}
          canManage={capabilitiesQuery.data?.memoryManage === true}
          onClose={closeMemory}
        />
      )}</DialogPresence>
      <DialogPresence>{historyOpen && (
        <DialogSurface as="div"
          className="bchat-history"
          role="dialog"
          aria-label={t("brain.chat.historyAria")}
          aria-modal="true"
        >
          <div
            className="bchat-history-overlay"
            onClick={closeHistory}
            aria-hidden="true"
          />
          <aside className="bchat-history-panel" ref={historyPanelRef}>
            <header className="bchat-history-head">
              <div className="bchat-history-heading">
                <strong>
                  <History size={16} aria-hidden="true" />
                  {t("brain.chat.previousChats")}
                </strong>
                {historyCount > 0 && (
                  <span className="bchat-history-count">
                    {t("brain.chat.historyCount", { count: historyCount })}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={closeHistory}
                title={t("brain.chat.close")}
                aria-label={t("brain.chat.close")}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </header>
            <p className="bchat-history-intro">
              {t("brain.chat.historyIntro")}
            </p>
            <button
              type="button"
              className="bchat-history-new"
              onClick={() => {
                closeHistory();
                startNewConversation();
              }}
            >
              <SquarePen size={17} aria-hidden="true" />
              {t("brain.chat.newChatTitle")}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
            {historyCount > 0 && (
              <label className="bchat-history-search">
                <Search size={16} aria-hidden="true" />
                <span className="sr-only">{t("brain.chat.historySearch")}</span>
                <input
                  type="search"
                  value={historyFilter}
                  onChange={(event) => setHistoryFilter(event.target.value)}
                  placeholder={t("brain.chat.historySearch")}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
            {historyError && (
              <p
                className="bchat-text is-error bchat-history-error"
                role="alert"
              >
                {historyError}
              </p>
            )}
            <div className="bchat-history-list">
              {historyState === "error" || historyState === "forbidden" ? (
                <div role="alert">
                  <p>
                    {historyState === "forbidden"
                      ? t("api.errors.forbidden")
                      : t("brain.chat.historyLoadError")}
                  </p>
                  {historyState === "error" && (
                    <button
                      type="button"
                      className="bchat-tool-btn"
                      disabled={historyQuery.isFetching}
                      aria-busy={historyQuery.isFetching}
                      onClick={() => void historyQuery.refetch()}
                    >
                      {t("brain.chat.retry")}
                    </button>
                  )}
                </div>
              ) : historyState === "loading" ? (
                <p className="bchat-history-empty">{t("common.loading")}</p>
              ) : historyState === "empty" ? (
                <p className="bchat-history-empty">
                  {t("brain.chat.historyEmpty")}
                </p>
              ) : historyGroups.length === 0 ? (
                <p className="bchat-history-empty" role="status">
                  {t("brain.chat.historyNoMatch", {
                    query: historyFilter.trim(),
                  })}
                </p>
              ) : (
                historyGroups.map((group) => (
                  <section
                    key={group.key}
                    className="bchat-history-group"
                    aria-label={group.label}
                  >
                    <h3 className="bchat-history-day">{group.label}</h3>
                    <ul>
                      {group.items.map((item) => {
                        const current = item.id === conversationId;
                        const loading = historySelection === item.id;
                        const preview = historyPreview(item.preview);
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              className={`bchat-history-item${current ? " is-current" : ""}`}
                              style={
                                {
                                  "--bchat-i": historyOrder.get(item.id) ?? 0,
                                } as React.CSSProperties
                              }
                              onClick={() => loadFromHistory(item)}
                              aria-busy={loading}
                              aria-current={current ? "true" : undefined}
                            >
                              <span className="bchat-history-row">
                                <span className="bchat-history-q">
                                  {item.title}
                                </span>
                                <time
                                  className="bchat-history-time"
                                  dateTime={item.updatedAt}
                                >
                                  {formatTime(new Date(item.updatedAt))}
                                </time>
                              </span>
                              {preview && (
                                <span className="bchat-history-preview">
                                  {preview}
                                </span>
                              )}
                              {(current || item.shared || loading) && (
                                <span className="bchat-history-tags">
                                  {current && (
                                    <span className="bchat-history-tag is-current">
                                      {t("brain.chat.historyOpenNow")}
                                    </span>
                                  )}
                                  {item.shared && (
                                    <span className="bchat-history-tag">
                                      {t("brain.chat.historyShared")}
                                    </span>
                                  )}
                                  {loading && (
                                    <span className="bchat-history-tag is-loading">
                                      {t("common.loading")}
                                    </span>
                                  )}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))
              )}
            </div>
          </aside>
        </DialogSurface>
      )}</DialogPresence>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Uma resposta da Sinapse                                                   */
/* ------------------------------------------------------------------------ */

/** Quanto a resposta leva para acender inteira (ms), para o resto esperar. */
const BLOCK_STEP_MS = 90;

function AssistantTurn({
  turn,
  token,
  memoryScope,
  conversationId,
  canManageMemory,
  isLast,
  mascotStatus,
  still,
  busy,
  copied,
  verdict,
  feedbackBusy,
  onCopy,
  onFeedback,
  onRetry,
  onAsk,
  onOpenTable,
  onCardChange,
  onAdjust,
  onDone,
}: {
  turn: Turn;
  token: string | null;
  memoryScope: string;
  conversationId?: string;
  canManageMemory: boolean;
  isLast: boolean;
  mascotStatus: SinapseMascotStatus;
  still: boolean;
  busy: boolean;
  copied: boolean;
  verdict: AiVerdict | undefined;
  feedbackBusy: boolean;
  onCopy: () => void;
  onFeedback: (verdict: AiVerdict, details?: FeedbackDetails) => Promise<boolean>;
  onRetry: (question: string) => void;
  onAsk: (question: string) => void;
  onOpenTable?: (tableId: string) => void;
  onCardChange: (card: ChatActionCard) => void;
  onAdjust: (card: ChatActionCard) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const steps = turn.steps ?? [];
  const shownSteps = turn.pending && steps.length === 0 ? [FIRST_STEP] : steps;
  const [expanded, setExpanded] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [doneFlash, setDoneFlash] = useState(false);
  const lastConfirmedAt = useRef(turn.doneAt);
  const wasPending = useRef(Boolean(turn.pending));

  const blocks = useMemo(
    () =>
      turn.streamClaims?.length
        ? blocksFromStreamedClaims(turn.streamClaims, turn.sources ?? [])
        : turn.pending || turn.error
          ? []
          : answerBlocks(turn.content, turn.claims ?? [], turn.sources ?? []),
    [
      turn.pending,
      turn.error,
      turn.content,
      turn.claims,
      turn.sources,
      turn.streamClaims,
    ],
  );
  const revealMs = 300 + Math.min(blocks.length, 12) * BLOCK_STEP_MS;

  // Os passos saem com um esmaecer curto enquanto a resposta acende no lugar.
  useEffect(() => {
    if (turn.pending) {
      wasPending.current = true;
      return;
    }
    if (!wasPending.current) return;
    wasPending.current = false;
    if (!turn.live) return;
    setLeaving(true);
    const leave = window.setTimeout(() => setLeaving(false), 420);
    return () => {
      window.clearTimeout(leave);
    };
  }, [turn.pending, turn.live, turn.error, revealMs]);

  // So a confirmacao do servidor permite um gesto de sucesso nesta resposta.
  useEffect(() => {
    if (!turn.doneAt || turn.doneAt === lastConfirmedAt.current) return;
    lastConfirmedAt.current = turn.doneAt;
    setDoneFlash(true);
    const timer = window.setTimeout(() => setDoneFlash(false), 2_400);
    return () => window.clearTimeout(timer);
  }, [turn.doneAt]);

  const responseStatus: SinapseMascotStatus = turn.pending
    ? turn.streamClaims?.length
      ? "responding"
      : searchingWeb(steps)
        ? "searching"
        : "thinking"
    : doneFlash
      ? "success"
      : turn.clarification && isLast && mascotStatus === "idle"
        ? "focused"
        : mascotStatus;
  const mascotPaused =
    !SINAPSE_MASCOT_ACTIVE ||
    still ||
    (!turn.pending &&
      !doneFlash &&
      (responseStatus === "idle" || (!isLast && responseStatus === "focused")));
  const mascotAnimated =
    turn.pending ||
    doneFlash ||
    isLast ||
    (responseStatus !== "idle" && responseStatus !== "focused");

  const runningStep = [...shownSteps]
    .reverse()
    .find((step) => step.state === "running");
  const stepsId = `bchat-steps-${turn.id}`;
  const showSteps =
    (Boolean(turn.pending) && !turn.streamClaims?.length) ||
    leaving ||
    expanded;
  const webSources = (turn.sources ?? []).filter(
    (source) => sourceKind(source.ref) === "web",
  ).length;
  const retryQuestion = retryQuestionForTurn(turn);
  const answered = !turn.pending && !turn.error;

  return (
    <div
      className={`bchat-turn is-assistant${turn.live ? " is-live" : ""}${turn.pending ? " is-pending" : ""}${turn.streamClaims?.length ? " is-streaming" : ""}${turn.pending && turn.arriving ? " is-arriving" : ""}`}
      data-turn={turn.id}
      style={{ "--bchat-reveal": `${revealMs}ms` } as React.CSSProperties}
    >
      <div className="bchat-who">
        <SinapseMascot
          variant="sidebar"
          className="bchat-response-mascot"
          status={responseStatus}
          paused={mascotPaused}
          animated={Boolean(mascotAnimated)}
          interactive={false}
          intensity={0.65}
        />
        <strong>{SINAPSE_NAME}</strong>
        <span className="bchat-who-status">
          {turn.pending && turn.streamClaims?.length ? (
            <span className="bchat-who-thinking">
              {t("brain.chat.stream.speaking")}
            </span>
          ) : turn.pending ? (
            <span className="bchat-who-thinking">
              {t(
                runningStep && runningStep.key !== "think"
                  ? stepLabelKey(runningStep, Boolean(turn.deepThinking))
                  : turn.deepThinking
                    ? "brain.sinapse.status.thinkingDeep"
                    : "brain.sinapse.status.thinking",
              )}
            </span>
          ) : answered && steps.length > 0 ? (
            <button
              type="button"
              className="bchat-who-meta"
              aria-expanded={expanded}
              aria-controls={stepsId}
              onClick={() => setExpanded((value) => !value)}
            >
              {thoughtLabel(t, turn, steps.length)}
              {webSources > 0 &&
                ` · ${t("brain.sinapse.webSourcesMeta", { count: webSources })}`}
              {turn.source === "deterministic" &&
                t("brain.chat.localModeSuffix")}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          ) : answered && turn.source === "deterministic" ? (
            <span className="bchat-who-meta is-static">
              {t("brain.chat.sourceDeterministic")}
            </span>
          ) : null}
        </span>
      </div>

      <div className="bchat-body">
        {showSteps && (
          <SinapseSteps
            id={stepsId}
            steps={shownSteps}
            deepThinking={Boolean(turn.deepThinking)}
            leaving={leaving && !expanded}
          />
        )}
        {(!turn.pending || blocks.length > 0) && (
          <div className="bchat-bubble">
            {turn.error && blocks.length === 0 ? (
              <p className="bchat-text is-error">{turn.content}</p>
            ) : (
              <div className="bchat-answer">
                {blocks.map((block, index) => (
                  <div
                    key={index}
                    className={`bchat-block is-${block.kind}`}
                    style={{ "--bchat-i": index } as React.CSSProperties}
                  >
                    {block.kind === "suggestion" && (
                      <span className="bchat-block-tag">
                        <Lightbulb size={13} aria-hidden="true" />
                        {t("brain.sinapse.suggestion")}
                      </span>
                    )}
                    {block.kind === "uncertainty" && (
                      <span className="bchat-block-tag is-quiet">
                        <Info size={13} aria-hidden="true" />
                        {t("brain.sinapse.uncertainty")}
                      </span>
                    )}
                    <Markdown
                      text={block.text}
                      highlights={block.highlights}
                      trailing={
                        block.citations.length > 0 ? (
                          <Citations
                            numbers={block.citations}
                            sources={turn.sources ?? []}
                          />
                        ) : undefined
                      }
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {turn.interruption && (
        <p className="bchat-interruption" role="status">
          <Info size={15} aria-hidden="true" />
          {turn.interruption}
        </p>
      )}
      {answered && turn.clarification && (
        <ChatClarificationCard
          key={turn.clarification.id}
          card={turn.clarification}
          disabled={busy || !isLast}
          onSubmit={onAsk}
        />
      )}
      {answered && turn.memoryProposal && token && (
        <ChatMemoryProposalCard
          proposal={turn.memoryProposal}
          token={token}
          memoryScope={memoryScope}
          canManage={canManageMemory}
          conversationId={conversationId}
        />
      )}
      {answered && (turn.charts?.length ?? 0) > 0 && (
        <SinapseCharts charts={turn.charts ?? []} live={Boolean(turn.live)} />
      )}

      {answered && (turn.sources?.length ?? 0) > 0 && (
        <SourceList
          sources={turn.sources ?? []}
          onOpenTable={onOpenTable}
          token={token}
          conversationId={conversationId}
        />
      )}

      {answered && turn.actions && turn.actions.length > 0 && token && (
        <ChatActionCards
          token={token}
          cards={turn.actions}
          live={Boolean(turn.live)}
          onChange={onCardChange}
          onAdjust={onAdjust}
          onDone={onDone}
        />
      )}

      {answered &&
        isLast &&
        !turn.clarification &&
        (turn.followUps?.length ?? 0) > 0 && (
          <nav
            className="bchat-followups"
            aria-label={t("brain.sinapse.continueAria")}
          >
            <span className="bchat-followups-label">
              {t("brain.sinapse.continue")}
            </span>
            <ul>
              {(turn.followUps ?? []).map((question, index) => (
                <li
                  key={question}
                  style={{ "--bchat-i": index } as React.CSSProperties}
                >
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onAsk(question)}
                  >
                    <span>{question}</span>
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}

      {!turn.pending && (
        <div className="bchat-answer-actions">
          {answered && (
            <button
              type="button"
              onClick={onCopy}
              aria-label={t("brain.chat.copyResponse")}
            >
              {copied ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Copy size={14} aria-hidden="true" />
              )}
              {copied ? t("brain.chat.copied") : t("brain.chat.copy")}
            </button>
          )}
          {turn.feedbackDecisionId && (
            <SinapseFeedback verdict={verdict} busy={feedbackBusy} onFeedback={onFeedback} />
          )}
          {retryQuestion && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onRetry(retryQuestion)}
            >
              <RotateCcw size={14} aria-hidden="true" /> {t("brain.chat.retry")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function thoughtLabel(t: Translator, turn: Turn, count: number): string {
  if (turn.elapsedMs == null) {
    return t("brain.sinapse.thoughtSteps", { count });
  }
  const seconds = formatNumber(turn.elapsedMs / 1_000, {
    maximumFractionDigits: 1,
  });
  return t("brain.sinapse.thought", { seconds, count });
}

/** O numero da fonte colado ao texto que ela sustenta. */
function Citations({
  numbers,
  sources,
}: {
  numbers: readonly number[];
  sources: readonly ChatSource[];
}) {
  const { t } = useTranslation();
  return (
    <span className="bchat-cites">
      {numbers.map((number, index) => {
        const source = sources[number - 1];
        if (!source) return null;
        const web = sourceKind(source.ref) === "web";
        return (
          <span
            key={number}
            className={`bchat-cite${web ? " is-web" : ""}`}
            style={{ "--bchat-c": index } as React.CSSProperties}
          >
            <span aria-hidden="true">{number}</span>
            <span className="sr-only">
              {t("brain.sinapse.sourceN", { n: number })}
            </span>
            <span className="bchat-cite-pop" aria-hidden="true">
              {source.label}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** As fontes da resposta: a da web abre a pagina; a da mesa abre o salao. */
function SourceList({
  sources,
  onOpenTable,
  token,
  conversationId,
}: {
  sources: readonly ChatSource[];
  token: string | null;
  conversationId?: string;
  onOpenTable?: (tableId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <ul className="bchat-sources" aria-label={t("brain.sinapse.sourcesAria")}>
      {sources.map((source, index) => {
        const number = index + 1;
        const kind = sourceKind(source.ref);
        const url = safeSourceUrl(source);
        const tableId =
          kind === "table" ? source.ref.slice("table:".length) : null;
        const content = (
          <>
            <span className="bchat-source-n" aria-hidden="true">
              {number}
            </span>
            <span className="sr-only">
              {t("brain.sinapse.sourceN", { n: number })}
            </span>
            {kind === "web" && <Globe size={13} aria-hidden="true" />}
            {kind === "table" && <Table2 size={13} aria-hidden="true" />}
            {["memory", "calc", "doc"].includes(kind) && (
              <span>{t(`brain.chat.sourceKind.${kind}`)}</span>
            )}
            <span className="bchat-source-label">{source.label}</span>
            {url && <ArrowUpRight size={13} aria-hidden="true" />}
          </>
        );
        return (
          <li
            key={source.ref}
            style={{ "--bchat-i": index } as React.CSSProperties}
          >
            {url ? (
              <a
                className="bchat-source is-web"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                title={source.label}
              >
                {content}
              </a>
            ) : kind === "doc" && token && conversationId ? (
              <ChatAttachmentSource
                token={token}
                conversationId={conversationId}
                source={source}
              >
                {content}
              </ChatAttachmentSource>
            ) : tableId && onOpenTable ? (
              <button
                type="button"
                className="bchat-source is-table"
                title={t("brain.common.openTableInSalon")}
                onClick={() => onOpenTable(tableId)}
              >
                {content}
              </button>
            ) : (
              <span className="bchat-source" title={source.label}>
                {content}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * O CONVITE DO CAMPO VAZIO: "Peca para a Sinapse ..." com um exemplo que se
 * escreve sozinho e troca a cada 4,5 s. Decorativo (o campo tem rotulo
 * proprio); para quando a tela fica parada, e com movimento reduzido mostra
 * o primeiro exemplo sem digitar.
 */
const HINT_KEYS = [
  "brain.sinapse.hint.compare",
  "brain.sinapse.hint.profit",
  "brain.sinapse.hint.web",
  "brain.sinapse.hint.howTo",
] as const;

function ComposerHint({ paused }: { paused: boolean }) {
  const { t } = useTranslation();
  const list = HINT_KEYS.map((key) => t(key));
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (paused || list.length < 2) return;
    const timer = window.setInterval(
      () => setIndex((current) => (current + 1) % list.length),
      4_500,
    );
    return () => window.clearInterval(timer);
  }, [paused, list.length]);
  const example = list[index % Math.max(list.length, 1)] ?? "";
  return (
    <span className="bchat-hint" aria-hidden="true">
      <span className="bchat-hint-lead">{t("brain.sinapse.hintLead")}</span>
      <span
        key={example}
        className="bchat-hint-example"
        style={{ "--bchat-chars": example.length } as React.CSSProperties}
      >
        {example}
      </span>
    </span>
  );
}

/** Data curta e amigavel para o historico ("hoje 14:32" / "07/07 14:32"). */
/**
 * A previa do historico em texto corrido: a ultima mensagem sem marcacao de
 * markdown nem numero de fonte, que no painel so atrapalham a leitura.
 */
function historyPreview(text: string | null | undefined): string {
  return (text ?? "")
    .replace(/\[[a-z]*:?[\w:-]*\d*\]/gi, "")
    .replace(/[*_`#>|]+/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

/*
 * A hora da ULTIMA mensagem, a mesma que o Historico mostra (ele lista pela
 * ultima atividade, `updatedAt`). O cabecalho mostrava a hora de inicio, e a
 * mesma conversa aparecia com duas horas diferentes (12:42 e 12:43).
 */
function lastTurnAt(turns: readonly Turn[]): string | undefined {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const at = turns[index]?.createdAt;
    if (at) return at;
  }
  return undefined;
}

function formatWhen(t: Translator, iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sameDay = branchDateKey(d) === currentBranchDateKey();
  const time = formatTime(d);
  if (sameDay) return t("brain.chat.todayAt", { time });
  return `${formatMonthDay(d)} ${time}`;
}

function historyMessageToTurn(message: ChatHistoryMessage): Turn {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    createdAt: message.createdAt,
    ...(message.role === "assistant"
      ? {
          source: message.source,
          sources: message.sources ?? [],
          claims: message.claims ?? [],
          followUps: message.followUps ?? [],
          feedbackDecisionId: message.feedbackDecisionId ?? null,
          charts: message.charts ?? [],
          clarification: message.clarification,
          memoryProposal: message.memoryProposal,
        }
      : {}),
    ...(message.actions?.length ? { actions: message.actions } : {}),
  };
}
