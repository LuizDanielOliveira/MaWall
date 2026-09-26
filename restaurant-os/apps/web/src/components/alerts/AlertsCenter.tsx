import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlarmClockOff,
  Ban,
  BellRing,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleSlash,
  Clock,
  Gauge,
  Layers,
  Lock,
  MessageSquarePlus,
  Radio,
  RotateCcw,
  ShieldCheck,
  Siren,
  Sparkles,
  TriangleAlert,
  UserPlus,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  ApiError,
  api,
  type AlertModule,
  type AlertSeverity,
  type OperationalAlert,
  type OperationalAlertTarget,
} from "../../lib/api";
import { useAuth } from "../../auth/use-auth";
import {
  apontaParaCobranca,
  stuckChargeHref,
  stuckKindOfAlert,
} from "../../lib/stuck-charge-link";
import { useRealtime } from "../../realtime/use-realtime";
import { useToast } from "../../ui/components";
import {
  formatDateTime,
  formatMoney,
  formatTime,
  formatAge,
  minutesSince,
} from "../../ui/formatters";
import {
  buildQueue,
  computeOperationState,
  isSnoozed,
  priorityOf,
  type OperationState,
  type Priority,
  type PriorityBucket,
  type QueueEntry,
} from "./alerts-control";
import { moduleLabel, severityLabel } from "./alerts.utils";
import "./alerts-control.css";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  oldestRemoteUpdate,
} from "../../lib/remote-data-state";

type Props = {
  token: string | null;
  canView: boolean;
  canManage: boolean;
  canViewShift: boolean;
  focusedAlertId?: string | null;
  onNavigate: (target: OperationalAlertTarget) => void;
  /**
   * O perfil abre a tela do destino? Sem isto, o botao aparece sempre (o
   * comportamento de antes). Quem monta a central passa o MESMO predicado que
   * `onNavigate` cobra, para o botao nunca prometer o que o clique nao faz.
   */
  canOpenTarget?: (target: OperationalAlertTarget) => boolean;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
};

type QueueFilter =
  "all" | "assigned_me" | "unacknowledged" | "snoozed" | "resolved_today";

const ALL_MODULES: AlertModule[] = [
  "KITCHEN",
  "BAR",
  "TABLES",
  "BILLS",
  "CASH",
  "INVENTORY",
  "RESERVATIONS",
  "WAITLIST",
  "SYSTEM",
];

const ALL_SEVERITIES: AlertSeverity[] = ["CRITICAL", "WARNING", "INFO"];

const severityIcon: Record<AlertSeverity, ReactNode> = {
  CRITICAL: <Siren size={15} />,
  WARNING: <TriangleAlert size={15} />,
  INFO: <BellRing size={15} />,
};

const stateIcon: Record<OperationState, ReactNode> = {
  standby: <Clock size={18} />,
  stable: <ShieldCheck size={18} />,
  attention: <TriangleAlert size={18} />,
  critical: <Siren size={18} />,
  offline: <WifiOff size={18} />,
};

/**
 * A DEVOLUCAO QUE ESGOTOU AS TENTATIVAS. Mesmo tipo que o servidor escreve em
 * `operational-alerts/alert.constants.ts`, e o `entityId` deste alerta carrega
 * o id do `RefundIntent` EM CLARO — e o que permite agir daqui. O `refundRef`
 * do metadata nao serve: e digest irreversivel, feito para log.
 */
const PAYMENT_REFUND_DEAD_LETTER = "PAYMENT_REFUND_DEAD_LETTER";
/**
 * Pedido do iFood retido por item sem produto (25/09/2026). O servidor manda
 * o destino (Integracoes); o texto do botao e daqui, nos dois idiomas, porque
 * e ele que diz ao turno O QUE fazer: vincular o item.
 */
const CHANNEL_ORDER_HELD = "CHANNEL_ORDER_HELD";
/**
 * Autorizacao de producao do iFood vencendo ou vencida (26/09/2026). A saida
 * e renovar no console da plataforma, que nenhuma secao do painel abre: a
 * acao principal vira frase dizendo onde, em vez de um botao que leva de
 * volta a esta tela.
 */
const CHANNEL_GRANT_TYPES = new Set([
  "CHANNEL_GRANT_EXPIRING",
  "CHANNEL_GRANT_EXPIRED",
]);

/** O piso do motivo, o mesmo que o servidor cobra antes de mexer no dinheiro. */
const REFUND_REASON_MIN = 8;

/**
 * AS DUAS SAIDAS, com as chaves ESCRITAS POR EXTENSO.
 *
 * Montar a chave com template (`alerts.refundDeadLetter.${kind}`) economizaria
 * estas linhas e custaria a unica coisa que importa numa tela de dinheiro:
 * poder procurar. Quem le o texto que apareceu para o operador e vem procurar
 * de onde ele saiu nao acha nada — e nenhum contrato consegue afirmar que a
 * acao existe, porque nao ha string para afirmar sobre.
 *
 * `destructive` mora aqui, e nao num `kind === "close"` espalhado pelo JSX: e
 * uma propriedade da acao, e e ela que decide botao vermelho, aviso de
 * irreversibilidade e ordem na lista.
 */
const REFUND_DEAD_LETTER_ACTIONS = [
  {
    kind: "redrive" as const,
    destructive: false,
    labelKey: "alerts.refundDeadLetter.redrive",
    helpKey: "alerts.refundDeadLetter.redriveHelp",
    confirmKey: "alerts.refundDeadLetter.redriveConfirm",
  },
  {
    kind: "close" as const,
    destructive: true,
    labelKey: "alerts.refundDeadLetter.close",
    helpKey: "alerts.refundDeadLetter.closeHelp",
    confirmKey: "alerts.refundDeadLetter.closeConfirm",
  },
];

/**
 * "O servidor disse que resolveu?" — a pergunta que o `onSuccess` nao fazia.
 *
 * `resolveAlert` devolve o contexto inteiro mais `resolved`, e as outras acoes
 * devolvem um alerta cru. Ler o campo com guarda, em vez de confiar no tipo do
 * union, mantem a leitura honesta se uma rota futura parar de mandar o campo:
 * ausente vira `false`, que e o lado seguro — o toast avisa que nao encerrou.
 */
function serverResolved(data: unknown): boolean {
  return Boolean(
    data &&
    typeof data === "object" &&
    (data as { resolved?: boolean }).resolved === true,
  );
}

function isToday(iso: string | null): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export function AlertsCenter({
  token,
  canView,
  canManage,
  canViewShift,
  focusedAlertId,
  onNavigate,
  canOpenTarget,
  onRemoteStateChange,
}: Props) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { connected } = useRealtime();
  const online = useOnlineStatus();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [severityFilter, setSeverityFilter] = useState<Set<AlertSeverity>>(
    new Set(),
  );
  const [moduleFilter, setModuleFilter] = useState<Set<AlertModule>>(new Set());
  const [assigneeFilter, setAssigneeFilter] = useState<
    "all" | "unassigned" | "me"
  >("all");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [ignoreFor, setIgnoreFor] = useState<string | null>(null);
  const [ignoreReason, setIgnoreReason] = useState("");
  const [snoozeFor, setSnoozeFor] = useState<string | null>(null);
  /*
   * A acao de estorno guarda o ID junto com a escolha, e nao so a escolha: o
   * painel troca de ocorrencia sem desmontar, e um formulario aberto que
   * sobrevivesse a troca deixaria o operador confirmando "encerrar sem
   * devolver" com o texto que ele escreveu para OUTRO estorno.
   */
  const [refundAction, setRefundAction] = useState<{
    id: string;
    kind: "redrive" | "close";
  } | null>(null);
  const [refundReason, setRefundReason] = useState("");
  const [noteDraft, setNoteDraft] = useState<string>("");
  const [noteEditing, setNoteEditing] = useState(false);

  const lastEventRef = useRef<string>("");
  const manageAuthorityRef = useRef(canManage);
  manageAuthorityRef.current = canManage;
  /*
   * A CHAVE DO DINHEIRO E OUTRA, e ela e cobrada aqui tambem — nao so no
   * servidor. Gerir ocorrencias (`alert-manage`) nao autoriza mexer em
   * devolucao; as duas rotas exigem `bill.payment.reverse`, a mesma chave do
   * estorno. Sem esta leitura o garcom veria dois botoes que so sabem responder
   * 403, e uma tela que oferece o que nao pode cumprir e a mesma familia de
   * defeito que esta tela acabou de consertar.
   */
  const canReverseRefund = Boolean(
    user?.permissions?.includes("bill.payment.reverse"),
  );

  const activeQuery = useQuery({
    queryKey: ["operational-alerts", "control", "active"],
    queryFn: () => api.operationalAlerts(token as string, {}),
    enabled: Boolean(token && canView),
    // Cadencia garantida < staleAfterMs (60s): mesmo com socket saudavel o
    // polling W/2 fica de retaguarda — silencio de eventos nao pode virar
    // bloqueio de comandos por "stale-refetch" eterno.
    refetchInterval: connected ? 30_000 : 20_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });

  const resolvedQuery = useQuery({
    queryKey: ["operational-alerts", "control", "resolved"],
    queryFn: () =>
      api.operationalAlerts(token as string, { status: "RESOLVED" }),
    enabled: Boolean(token && canView),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });

  const shiftQuery = useQuery({
    queryKey: ["shift-current"],
    queryFn: () => api.shiftCurrent(token as string),
    enabled: Boolean(token && canViewShift),
    retry: false,
  });

  const usersQuery = useQuery({
    queryKey: ["operational-alerts", "assignable-users"],
    queryFn: () => api.alertAssignableUsers(token as string),
    enabled: Boolean(token && canManage),
    staleTime: 5 * 60_000,
    retry: false,
  });

  const active = useMemo(() => activeQuery.data ?? [], [activeQuery.data]);
  const resolvedToday = useMemo(
    () =>
      (resolvedQuery.data ?? []).filter((alert) => isToday(alert.resolvedAt)),
    [resolvedQuery.data],
  );
  // Turno e lista de responsaveis sao contexto auxiliar. Um 403 nesses
  // endpoints nao pode esconder a fila que `alert.view` autorizou.
  const alertsSignals = [activeQuery, resolvedQuery];
  const alertsHasData =
    activeQuery.data !== undefined && resolvedQuery.data !== undefined;
  const alertsState = deriveRemoteDataState({
    signals: alertsSignals,
    hasData: alertsHasData,
    isEmpty: alertsHasData && active.length === 0 && resolvedToday.length === 0,
    online,
    staleAfterMs: 60_000,
  });
  const alertAuthorityKnown = isRemoteAuthorityKnown(alertsState);
  const alertsUpdatedAt = oldestRemoteUpdate(alertsSignals);

  useEffect(() => {
    onRemoteStateChange?.(alertsState, alertsUpdatedAt);
  }, [alertsState, alertsUpdatedAt, onRemoteStateChange]);

  // Sinaliza discretamente a chegada de novo alerta (uma única onda).
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    const signature = active
      .map((a) => a.id)
      .sort()
      .join(",");
    if (lastEventRef.current && signature !== lastEventRef.current) {
      const grew =
        active.length > lastEventRef.current.split(",").filter(Boolean).length;
      if (grew) {
        setFlash(true);
        const timer = window.setTimeout(() => setFlash(false), 1000);
        lastEventRef.current = signature;
        return () => window.clearTimeout(timer);
      }
    }
    lastEventRef.current = signature;
  }, [active]);

  // ----- Estado geral + resumo -----
  const summary = useMemo(() => {
    const criticalCount = active.filter(
      (a) => a.severity === "CRITICAL",
    ).length;
    const warningCount = active.filter((a) => a.severity === "WARNING").length;
    const actionRequiredCount = active.filter(
      (a) => a.status === "OPEN" && !isSnoozed(a) && a.severity !== "INFO",
    ).length;
    const followingCount = active.filter(
      (a) => a.status === "ACKNOWLEDGED" || a.assignedTo || isSnoozed(a),
    ).length;
    // "Atrasado" = ação crítica aberta há muito sem resposta (proxy de SLA).
    const overdueCount = active.filter(
      (a) =>
        a.severity === "CRITICAL" &&
        a.status === "OPEN" &&
        !isSnoozed(a) &&
        minutesSince(a.createdAt) >= 15,
    ).length;
    return {
      criticalCount,
      warningCount,
      actionRequiredCount,
      followingCount,
      overdueCount,
      resolvedTodayCount: resolvedToday.length,
    };
  }, [active, resolvedToday]);

  const shiftOpen: boolean | null = !canViewShift
    ? null
    : shiftQuery.isError
      ? null
      : shiftQuery.data
        ? shiftQuery.data.shift.status === "OPEN"
        : shiftQuery.isSuccess
          ? false
          : null;

  const operationState: OperationState = computeOperationState({
    connected: connected && alertAuthorityKnown,
    shiftOpen,
    criticalCount: summary.criticalCount,
    warningCount: summary.warningCount,
    overdueCount: summary.overdueCount,
  });

  // Tempo médio de resposta (reconhecimento) — só respostas do próprio dia,
  // dentro de uma janela de SLA de 24h (ignora alertas antigos reconhecidos
  // hoje, que distorceriam a média).
  const avgResponseMin = useMemo(() => {
    const acked = active
      .filter((a) => a.acknowledgedAt && isToday(a.acknowledgedAt))
      .map(
        (a) =>
          (new Date(a.acknowledgedAt as string).getTime() -
            new Date(a.createdAt).getTime()) /
          60_000,
      )
      .filter((minutes) => minutes >= 0 && minutes <= 24 * 60);
    if (acked.length === 0) return null;
    return Math.max(
      0,
      Math.round(acked.reduce((s, v) => s + v, 0) / acked.length),
    );
  }, [active]);

  // ----- Fila filtrada -----
  const filtered = useMemo(() => {
    let base = queueFilter === "resolved_today" ? resolvedToday : active;
    if (queueFilter === "assigned_me") {
      base = base.filter((a) => a.assignedTo === user?.id);
    } else if (queueFilter === "unacknowledged") {
      base = base.filter((a) => a.status === "OPEN");
    } else if (queueFilter === "snoozed") {
      base = base.filter((a) => isSnoozed(a));
    }
    if (severityFilter.size > 0) {
      base = base.filter((a) => severityFilter.has(a.severity));
    }
    if (moduleFilter.size > 0) {
      base = base.filter((a) => moduleFilter.has(a.module));
    }
    if (assigneeFilter === "unassigned") {
      base = base.filter((a) => !a.assignedTo);
    } else if (assigneeFilter === "me") {
      base = base.filter((a) => a.assignedTo === user?.id);
    }
    return base;
  }, [
    queueFilter,
    resolvedToday,
    active,
    severityFilter,
    moduleFilter,
    assigneeFilter,
    user?.id,
  ]);

  const queue: QueueEntry[] = useMemo(() => buildQueue(filtered), [filtered]);

  // Auto-seleciona a maior prioridade ao abrir/atualizar (se nada selecionado).
  const flatIds = useMemo(
    () => queue.flatMap((entry) => entry.alerts.map((a) => a.id)),
    [queue],
  );
  useEffect(() => {
    if (focusedAlertId && flatIds.includes(focusedAlertId)) {
      setSelectedId(focusedAlertId);
      return;
    }
    if (selectedId && flatIds.includes(selectedId)) return;
    const first = queue.find((entry) => !entry.isGroup);
    setSelectedId(first?.representative.id ?? flatIds[0] ?? null);
  }, [focusedAlertId, flatIds, queue, selectedId]);

  const selected = useMemo(
    () =>
      active.find((a) => a.id === selectedId) ??
      resolvedToday.find((a) => a.id === selectedId) ??
      null,
    [active, resolvedToday, selectedId],
  );

  const contextQuery = useQuery({
    queryKey: ["operational-alerts", "context", selectedId],
    queryFn: () => api.alertContext(token as string, selectedId as string),
    enabled: Boolean(token && canView && selectedId),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const contextState = selectedId
    ? deriveRemoteDataState({
        signals: [contextQuery],
        hasData: contextQuery.data !== undefined,
        isEmpty: false,
        online,
        staleAfterMs: 60_000,
      })
    : "ready-empty";
  const contextAuthorityKnown = isRemoteAuthorityKnown(contextState);

  useEffect(() => {
    setNoteEditing(false);
    setNoteDraft(selected?.note ?? "");
  }, [selectedId, selected?.note]);

  useEffect(() => {
    if (canManage) return;
    setIgnoreFor(null);
    setIgnoreReason("");
    setSnoozeFor(null);
    setNoteEditing(false);
    setNoteDraft("");
  }, [canManage]);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["operational-alerts"] });
    void queryClient.invalidateQueries({
      queryKey: ["operational-alerts-summary"],
    });
  }

  const mutate = useMutation({
    mutationFn: async (input: {
      id: string;
      kind:
        | "ack"
        | "resolve"
        | "dismiss"
        | "assign"
        | "snooze"
        | "note"
        | "refundRedrive"
        | "refundClose";
      reason?: string;
      assignedTo?: string | null;
      until?: string | null;
      note?: string;
      refundIntentId?: string;
    }) => {
      if (!token || !manageAuthorityRef.current) {
        throw new Error("Acesso restrito.");
      }
      switch (input.kind) {
        case "ack":
          return api.acknowledgeAlert(token, input.id);
        case "resolve":
          return api.resolveAlert(token, input.id);
        case "dismiss":
          return api.dismissAlert(token, input.id, input.reason);
        case "assign":
          return api.assignAlert(token, input.id, input.assignedTo ?? null);
        case "snooze":
          return api.snoozeAlert(token, input.id, input.until ?? null);
        case "note":
          return api.noteAlert(token, input.id, input.note ?? "");
        /*
         * As duas acoes do estorno morto agem sobre o `RefundIntent`, e nao
         * sobre o alerta — por isso o id vem em campo PROPRIO. Reaproveitar
         * `input.id` pouparia uma linha e trocaria, em silencio, o id de uma
         * ocorrencia pelo de uma linha de dinheiro no caminho de uma rota que
         * encerra devolucao.
         */
        case "refundRedrive":
        case "refundClose": {
          const refundIntentId = input.refundIntentId;
          if (!refundIntentId) throw new Error("Estorno sem identificador.");
          return input.kind === "refundRedrive"
            ? api.payments.redriveRefundDeadLetter(token, refundIntentId, {
                reason: input.reason ?? "",
              })
            : api.payments.closeRefundDeadLetter(token, refundIntentId, {
                reason: input.reason ?? "",
              });
        }
      }
    },
    onSuccess: (data, input) => {
      refresh();
      /*
       * O SERVIDOR TEM VOTO — e ate 29/08/2026 este handler nao o ouvia.
       *
       * `resolveAlert` responde 200 mesmo quando NAO resolve: quando `inspect`
       * diz que a causa continua ativa, o corpo volta com `resolved: false` e o
       * alerta segue OPEN. A assinatura aqui era `(_data, input)` — o corpo
       * descartado — e o toast era escolhido pelo `input`, ou seja, pelo que a
       * TELA pediu, nunca pelo que o servidor respondeu.
       *
       * O operador clicava em "Marcar resolvida", lia "Ocorrencia resolvida." e
       * o cartao continuava la. Um toast que mente e pior do que um erro:
       * ensina que a tela nao e confiavel. Foi assim que as oito ocorrencias
       * criticas de estorno acabaram DISPENSADAS na mao, com justificativas de
       * uma letra — dispensar era o unico botao com efeito.
       */
      if (input.kind === "resolve" && !serverResolved(data)) {
        toast.danger(t("alerts.toasts.resolveRefused"));
        return;
      }
      const messages: Record<string, string> = {
        ack: t("alerts.toasts.acknowledged", "Reconhecido."),
        resolve: t("alerts.toasts.resolved", "Ocorrência resolvida."),
        dismiss: t("alerts.toasts.dismissed", "Ocorrência ignorada."),
        assign: t("alerts.toasts.assigned", "Responsável atualizado."),
        snooze: t("alerts.toasts.snoozed", "Ocorrência adiada."),
        note: t("alerts.toasts.noted", "Observação salva."),
        refundRedrive: t("alerts.toasts.refundRedriven"),
        refundClose: t("alerts.toasts.refundClosed"),
      };
      toast.success(messages[input.kind]);
      if (input.kind === "dismiss" || input.kind === "resolve") {
        setIgnoreFor(null);
        setIgnoreReason("");
      }
      if (input.kind === "snooze") setSnoozeFor(null);
      if (input.kind === "note") setNoteEditing(false);
      if (input.kind === "refundRedrive" || input.kind === "refundClose") {
        setRefundAction(null);
        setRefundReason("");
      }
    },
    onError: (error: unknown) => {
      const message =
        error instanceof ApiError &&
        (error.payload as { message?: string } | undefined)?.message
          ? (error.payload as { message: string }).message
          : t("alerts.toasts.error", "Não foi possível concluir a ação.");
      toast.danger(message);
    },
  });

  const busy = mutate.isPending;

  if (!canView) {
    return (
      <div className="cc-empty-card">
        <Lock size={26} />
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("alerts.center.noPermission", "Sem acesso à central.")}</span>
      </div>
    );
  }

  const assignableUsers = canManage ? (usersQuery.data ?? []) : [];
  const nameOf = (userId: string | null): string | null => {
    if (!userId) return null;
    if (userId === user?.id) return t("alerts.control.you", "Você");
    return assignableUsers.find((u) => u.id === userId)?.name ?? null;
  };

  const snoozePresets: Array<{ key: string; minutes: number }> = [
    { key: "5m", minutes: 5 },
    { key: "15m", minutes: 15 },
    { key: "30m", minutes: 30 },
    { key: "1h", minutes: 60 },
  ];

  function doSnooze(id: string, minutes: number) {
    if (!alertAuthorityKnown) return;
    const until = new Date(Date.now() + minutes * 60_000).toISOString();
    mutate.mutate({ id, kind: "snooze", until });
  }

  return (
    <div className="alerts-tower" data-state={operationState}>
      <RemoteDataBoundary
        state={alertsState}
        updatedAt={alertsUpdatedAt}
        surface="alerts"
        onRetry={() =>
          Promise.all([
            activeQuery.refetch(),
            resolvedQuery.refetch(),
            shiftQuery.refetch(),
          ])
        }
      >
        {/* ===== Faixa de estado geral ===== */}
        <header className={`atw-state tone-${operationState}`}>
          <span className={`atw-state-icon${flash ? " is-flash" : ""}`}>
            {stateIcon[operationState]}
          </span>
          <div className="atw-state-copy">
            <strong>{t(`alerts.state.${operationState}.title`)}</strong>
            <span>{t(`alerts.state.${operationState}.body`)}</span>
          </div>
          <div className="atw-state-conn" title={connected ? "" : undefined}>
            {connected ? <Wifi size={13} /> : <WifiOff size={13} />}
            {connected
              ? t("alerts.control.live", "Ao vivo")
              : t("alerts.control.offline", "Offline")}
          </div>
        </header>

        {/* ===== Resumo operacional ===== */}
        <div className="atw-summary" role="status">
          <span className="atw-metric is-critical">
            <b>{summary.criticalCount}</b>
            {t("alerts.summary.critical", "Críticos")}
          </span>
          <span className="atw-metric is-action">
            <b>{summary.actionRequiredCount}</b>
            {t("alerts.summary.action", "Ação requerida")}
          </span>
          <span className="atw-metric is-following">
            <b>{summary.followingCount}</b>
            {t("alerts.summary.following", "Em acompanhamento")}
          </span>
          <span className="atw-metric is-resolved">
            <b>{summary.resolvedTodayCount}</b>
            {t("alerts.summary.resolvedToday", "Resolvidos hoje")}
          </span>
          {avgResponseMin !== null && (
            <span className="atw-metric atw-metric-avg">
              <Gauge size={13} />
              {t("alerts.summary.avgResponse", {
                minutes: avgResponseMin,
                defaultValue: "Resposta média: {{minutes}}min",
              })}
            </span>
          )}
          <button
            type="button"
            className="atw-refresh"
            onClick={refresh}
            title={t("alerts.control.refresh", "Atualizar")}
          >
            <Radio size={14} />
          </button>
        </div>

        {/* ===== Workspace 3 colunas ===== */}
        <div className="atw-grid">
          {/* Coluna 1 — Filtros */}
          <aside
            className="atw-filters"
            aria-label={t("alerts.filters.aria", "Filtros")}
          >
            <FilterGroup label={t("alerts.filters.myQueue", "Minha fila")}>
              {(
                [
                  [
                    "all",
                    t("alerts.filters.allOpen", "Todas abertas"),
                    active.length,
                  ],
                  [
                    "assigned_me",
                    t("alerts.filters.assignedMe", "Atribuídas a mim"),
                    active.filter((a) => a.assignedTo === user?.id).length,
                  ],
                  [
                    "unacknowledged",
                    t("alerts.filters.unacknowledged", "Não reconhecidas"),
                    active.filter((a) => a.status === "OPEN").length,
                  ],
                  [
                    "snoozed",
                    t("alerts.filters.snoozed", "Adiadas"),
                    active.filter((a) => isSnoozed(a)).length,
                  ],
                  [
                    "resolved_today",
                    t("alerts.filters.resolvedToday", "Resolvidas hoje"),
                    resolvedToday.length,
                  ],
                ] as Array<[QueueFilter, string, number]>
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  className={
                    queueFilter === key ? "atw-filter is-active" : "atw-filter"
                  }
                  onClick={() => setQueueFilter(key)}
                  aria-pressed={queueFilter === key}
                >
                  <span>{label}</span>
                  {count > 0 && <em>{count}</em>}
                </button>
              ))}
            </FilterGroup>

            <FilterGroup label={t("alerts.filters.severity", "Severidade")}>
              {ALL_SEVERITIES.map((sev) => {
                const count = active.filter((a) => a.severity === sev).length;
                const on = severityFilter.has(sev);
                return (
                  <button
                    key={sev}
                    type="button"
                    className={`atw-filter tone-${sev.toLowerCase()}${on ? " is-active" : ""}`}
                    onClick={() =>
                      setSeverityFilter((prev) => toggle(prev, sev))
                    }
                    aria-pressed={on}
                  >
                    <span>
                      {severityIcon[sev]} {severityLabel(t, sev)}
                    </span>
                    {count > 0 && <em>{count}</em>}
                  </button>
                );
              })}
            </FilterGroup>

            <FilterGroup label={t("alerts.filters.modules", "Módulos")}>
              {ALL_MODULES.map((mod) => {
                const count = active.filter((a) => a.module === mod).length;
                if (count === 0 && !moduleFilter.has(mod)) return null;
                const on = moduleFilter.has(mod);
                return (
                  <button
                    key={mod}
                    type="button"
                    className={on ? "atw-filter is-active" : "atw-filter"}
                    onClick={() => setModuleFilter((prev) => toggle(prev, mod))}
                    aria-pressed={on}
                  >
                    <span>{moduleLabel(t, mod)}</span>
                    {count > 0 && <em>{count}</em>}
                  </button>
                );
              })}
            </FilterGroup>

            <FilterGroup label={t("alerts.filters.assignee", "Responsável")}>
              {(
                [
                  ["all", t("alerts.filters.anyAssignee", "Qualquer")],
                  [
                    "unassigned",
                    t("alerts.filters.unassigned", "Sem responsável"),
                  ],
                  ["me", t("alerts.filters.mine", "Eu")],
                ] as Array<["all" | "unassigned" | "me", string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={
                    assigneeFilter === key
                      ? "atw-filter is-active"
                      : "atw-filter"
                  }
                  onClick={() => setAssigneeFilter(key)}
                  aria-pressed={assigneeFilter === key}
                >
                  <span>{label}</span>
                </button>
              ))}
            </FilterGroup>
          </aside>

          {/* Coluna 2 — Fila operacional */}
          <section
            className="atw-queue"
            aria-label={t("alerts.queue.aria", "Fila operacional")}
          >
            {queue.length === 0 ? (
              <EmptyQueue
                t={t}
                hasShift={shiftOpen !== false}
                lastResolved={resolvedToday[0] ?? null}
                monitored={ALL_MODULES.length}
              />
            ) : (
              queue.map((entry) => (
                <QueueCard
                  key={entry.key}
                  entry={entry}
                  t={t}
                  selectedId={selectedId}
                  expanded={expanded.has(entry.key)}
                  onToggleExpand={() =>
                    setExpanded((prev) => toggle(prev, entry.key))
                  }
                  onSelect={(id) => setSelectedId(id)}
                  nameOf={nameOf}
                />
              ))
            )}
          </section>

          {/* Coluna 3 — Contexto e ação */}
          <section
            className="atw-context"
            aria-label={t("alerts.context.aria", "Contexto e ação")}
          >
            {!selected ? (
              <div className="atw-context-empty">
                <Layers size={22} />
                <span>
                  {t("alerts.context.pick", "Selecione uma ocorrência.")}
                </span>
              </div>
            ) : (
              <RemoteDataBoundary
                state={contextState}
                updatedAt={contextQuery.dataUpdatedAt}
                surface="alert-context"
                onRetry={() => contextQuery.refetch()}
              >
                <ContextPanel
                  alert={selected}
                  priority={priorityOf(selected)}
                  context={contextQuery.data ?? null}
                  contextLoading={contextQuery.isLoading}
                  t={t}
                  canManage={
                    canManage && alertAuthorityKnown && contextAuthorityKnown
                  }
                  busy={busy}
                  assignableUsers={assignableUsers}
                  nameOf={nameOf}
                  onNavigate={onNavigate}
                  canOpenTarget={canOpenTarget}
                  onAck={() => mutate.mutate({ id: selected.id, kind: "ack" })}
                  onResolve={() =>
                    mutate.mutate({ id: selected.id, kind: "resolve" })
                  }
                  onAssign={(userId) =>
                    mutate.mutate({
                      id: selected.id,
                      kind: "assign",
                      assignedTo: userId,
                    })
                  }
                  snoozeOpen={snoozeFor === selected.id}
                  onOpenSnooze={() =>
                    setSnoozeFor((cur) =>
                      cur === selected.id ? null : selected.id,
                    )
                  }
                  snoozePresets={snoozePresets}
                  onSnooze={(minutes) => doSnooze(selected.id, minutes)}
                  onUnsnooze={() =>
                    mutate.mutate({
                      id: selected.id,
                      kind: "snooze",
                      until: null,
                    })
                  }
                  noteEditing={noteEditing}
                  noteDraft={noteDraft}
                  onNoteDraft={setNoteDraft}
                  onStartNote={() => setNoteEditing(true)}
                  onSaveNote={() =>
                    mutate.mutate({
                      id: selected.id,
                      kind: "note",
                      note: noteDraft,
                    })
                  }
                  ignoreOpen={ignoreFor === selected.id}
                  ignoreReason={ignoreReason}
                  onOpenIgnore={() =>
                    setIgnoreFor((cur) =>
                      cur === selected.id ? null : selected.id,
                    )
                  }
                  onIgnoreReason={setIgnoreReason}
                  onConfirmIgnore={() =>
                    mutate.mutate({
                      id: selected.id,
                      kind: "dismiss",
                      reason: ignoreReason.trim() || undefined,
                    })
                  }
                  canReverseRefund={canReverseRefund}
                  refundAction={
                    refundAction?.id === selected.id ? refundAction.kind : null
                  }
                  refundReason={refundReason}
                  onOpenRefundAction={(kind) => {
                    setRefundAction((cur) =>
                      cur?.id === selected.id && cur.kind === kind
                        ? null
                        : { id: selected.id, kind },
                    );
                    setRefundReason("");
                  }}
                  onRefundReason={setRefundReason}
                  onConfirmRefundAction={(kind) =>
                    mutate.mutate({
                      id: selected.id,
                      kind:
                        kind === "redrive" ? "refundRedrive" : "refundClose",
                      refundIntentId: selected.entityId ?? undefined,
                      reason: refundReason.trim(),
                    })
                  }
                />
              </RemoteDataBoundary>
            )}
          </section>
        </div>
      </RemoteDataBoundary>
    </div>
  );
}

function toggle<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

function FilterGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="atw-filter-group">
      <span className="atw-filter-label">{label}</span>
      {children}
    </div>
  );
}

/* ---------- Cartão da fila ---------- */
function QueueCard({
  entry,
  t,
  selectedId,
  expanded,
  onToggleExpand,
  onSelect,
  nameOf,
}: {
  entry: QueueEntry;
  t: TFunction;
  selectedId: string | null;
  expanded: boolean;
  onToggleExpand: () => void;
  onSelect: (id: string) => void;
  nameOf: (id: string | null) => string | null;
}) {
  const rep = entry.representative;
  const bucket = entry.priority.bucket;

  if (entry.isGroup) {
    return (
      <div className={`atw-card is-group tone-${entry.severity.toLowerCase()}`}>
        <button
          type="button"
          className="atw-card-head"
          onClick={onToggleExpand}
        >
          <span className="atw-card-tags">
            <em className={`atw-tag mod`}>{moduleLabel(t, entry.module)}</em>
            <em className={`atw-tag prio prio-${bucket}`}>
              {t(bucketLabelKey(bucket))}
            </em>
          </span>
          <strong>
            {t("alerts.queue.groupTitle", {
              count: entry.alerts.length,
              title: rep.title,
              defaultValue: "{{count}} · {{title}}",
            })}
          </strong>
          <span className="atw-card-expand">
            <ChevronRight
              size={16}
              style={{ transform: expanded ? "rotate(90deg)" : "none" }}
            />
          </span>
        </button>
        {expanded && (
          <div className="atw-group-items">
            {entry.alerts.map((a) => (
              <button
                key={a.id}
                type="button"
                className={
                  a.id === selectedId
                    ? "atw-group-item is-active"
                    : "atw-group-item"
                }
                onClick={() => onSelect(a.id)}
              >
                <span>{a.message}</span>
                <em>{formatAge(a.createdAt)}</em>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const assignee = nameOf(rep.assignedTo);
  const snoozed = isSnoozed(rep);
  return (
    <button
      type="button"
      id={`operational-alert-${rep.id}`}
      className={`atw-card tone-${rep.severity.toLowerCase()}${rep.id === selectedId ? " is-selected" : ""}${snoozed ? " is-snoozed" : ""}`}
      onClick={() => onSelect(rep.id)}
    >
      <span className="atw-card-tags">
        <em className="atw-tag mod">{moduleLabel(t, rep.module)}</em>
        <em className={`atw-tag prio prio-${bucket}`}>
          {t(bucketLabelKey(bucket))}
        </em>
        <em className="atw-card-age">{formatAge(rep.createdAt)}</em>
      </span>
      <strong className="atw-card-title">{rep.title}</strong>
      <span className="atw-card-msg">{rep.message}</span>
      <span className="atw-card-foot">
        <span>
          {assignee
            ? t("alerts.card.assignedTo", {
                name: assignee,
                defaultValue: "Resp.: {{name}}",
              })
            : t("alerts.card.unassigned", "Sem responsável")}
        </span>
        {snoozed && (
          <span className="atw-card-snooze">
            <AlarmClockOff size={12} />
            {t("alerts.card.snoozedUntil", {
              time: formatTime(rep.snoozedUntil),
              defaultValue: "Adiada até {{time}}",
            })}
          </span>
        )}
      </span>
    </button>
  );
}

function bucketLabelKey(bucket: PriorityBucket): string {
  const map: Record<PriorityBucket, string> = {
    critical: "alerts.priority.critical",
    high: "alerts.priority.high",
    medium: "alerts.priority.medium",
    low: "alerts.priority.low",
  };
  return map[bucket];
}

/* ---------- Painel de contexto ---------- */
type Ctx = Awaited<ReturnType<typeof api.alertContext>>;

function ContextPanel(props: {
  alert: OperationalAlert;
  priority: Priority;
  context: Ctx | null;
  contextLoading: boolean;
  t: TFunction;
  canManage: boolean;
  busy: boolean;
  assignableUsers: Array<{ id: string; name: string }>;
  nameOf: (id: string | null) => string | null;
  onNavigate: (target: OperationalAlertTarget) => void;
  canOpenTarget?: (target: OperationalAlertTarget) => boolean;
  onAck: () => void;
  onResolve: () => void;
  onAssign: (userId: string | null) => void;
  snoozeOpen: boolean;
  onOpenSnooze: () => void;
  snoozePresets: Array<{ key: string; minutes: number }>;
  onSnooze: (minutes: number) => void;
  onUnsnooze: () => void;
  noteEditing: boolean;
  noteDraft: string;
  onNoteDraft: (v: string) => void;
  onStartNote: () => void;
  onSaveNote: () => void;
  ignoreOpen: boolean;
  ignoreReason: string;
  onOpenIgnore: () => void;
  onIgnoreReason: (v: string) => void;
  onConfirmIgnore: () => void;
  canReverseRefund: boolean;
  refundAction: "redrive" | "close" | null;
  refundReason: string;
  onOpenRefundAction: (kind: "redrive" | "close") => void;
  onRefundReason: (v: string) => void;
  onConfirmRefundAction: (kind: "redrive" | "close") => void;
}) {
  const { alert, priority, context, t, canManage, busy } = props;
  const target = context?.target ?? alert.target;
  const targetLabel =
    alert.type === CHANNEL_ORDER_HELD
      ? t("alerts.actions.linkHeldChannelItem")
      : target.label;
  /*
   * COBRANCA PRESA: o alerta sabe QUAL, e a acao principal precisa abrir ela.
   *
   * `PAYMENT_CHARGE_STUCK` cai no modulo SYSTEM, e o alvo padrao de SYSTEM e a
   * propria central de ocorrencias — ou seja, o botao de acao principal levava
   * de volta para a tela onde a pessoa ja estava. O aviso dizia que ha dinheiro
   * preso e nao dizia onde olhar.
   *
   * O `metadata.attention` que o servidor grava e a MESMA chave da listagem
   * (`GET /payments/charges`), e `entityId` e o id da cobranca: os dois juntos
   * abrem o extrato do gateway ja filtrado e rolado ate a linha.
   */
  // O alerta de disputa/chargeback (02/09/2026) usa o MESMO fio: ele carrega
  // `metadata.attention = 'DISPUTE'` e o id da cobranca.
  const stuckKind = apontaParaCobranca(alert.type)
    ? stuckKindOfAlert(alert.metadata)
    : null;
  const stuckHref = apontaParaCobranca(alert.type)
    ? stuckChargeHref(stuckKind, alert.entityId)
    : null;
  const evidence = context?.details ?? {};
  /*
   * ESTORNO MORTO: os fatos vem de `context.details`, que o servidor monta
   * lendo a linha REAL do `RefundIntent` no momento do clique — e nao do
   * `metadata` congelado no dia em que o alerta nasceu. A diferenca aparece no
   * unico momento em que ela importa: entre a criacao do aviso e a leitura, o
   * estorno pode ter sido resolvido por outra pessoa, e um painel alimentado
   * pelo metadata ofereceria acoes sobre um problema que ja acabou.
   */
  const isRefundDeadLetter = alert.type === PAYMENT_REFUND_DEAD_LETTER;
  const refundAmountCents =
    typeof evidence.amountCents === "number" ? evidence.amountCents : null;
  const refundAttempts =
    typeof evidence.attempts === "number" ? evidence.attempts : null;
  const refundStoppedAt =
    typeof evidence.deadLetteredAt === "string"
      ? evidence.deadLetteredAt
      : null;
  const snoozed = isSnoozed(alert);
  const resolved = alert.status === "RESOLVED" || alert.status === "DISMISSED";

  const history: Array<{ key: string; at: string | null; by?: string | null }> =
    [
      { key: "detected", at: alert.createdAt },
      {
        key: "acknowledged",
        at: alert.acknowledgedAt,
        by: props.nameOf(alert.acknowledgedBy),
      },
      {
        key: "assigned",
        at: alert.assignedAt,
        by: props.nameOf(alert.assignedTo),
      },
      { key: "snoozed", at: snoozed ? alert.snoozedUntil : null },
      { key: "resolved", at: alert.resolvedAt },
    ];

  return (
    <div className="atw-ctx">
      {/* Cabeçalho */}
      <header className="atw-ctx-head">
        <span className="atw-ctx-tags">
          <em className={`atw-tag prio prio-${priority.bucket}`}>
            {t(bucketLabelKey(priority.bucket))}
          </em>
          <em className="atw-tag conf">
            {t(`alerts.confidence.${priority.confidence}`, priority.confidence)}
          </em>
          <em className={`atw-tag sev tone-${alert.severity.toLowerCase()}`}>
            {severityLabel(t, alert.severity)}
          </em>
          <em className="atw-tag mod">{moduleLabel(t, alert.module)}</em>
        </span>
        <h3>{alert.title}</h3>
        <div className="atw-ctx-meta">
          <span>
            <Clock size={13} /> {formatAge(alert.createdAt)}
          </span>
          <span>{t(`alerts.status.${alert.status.toLowerCase()}`)}</span>
          {alert.assignedTo && (
            <span className="is-assignee">
              {t("alerts.card.assignedTo", {
                name: props.nameOf(alert.assignedTo),
                defaultValue: "Resp.: {{name}}",
              })}
            </span>
          )}
        </div>
      </header>

      {/* Ação principal fixa no topo do painel */}
      {!resolved &&
        (stuckHref ? (
          <a className="atw-ctx-primary" href={stuckHref}>
            {t("alerts.actions.openStuckCharge")}
            <ChevronRight size={16} />
          </a>
        ) : CHANNEL_GRANT_TYPES.has(alert.type) ? (
          <p className="atw-ctx-elsewhere" role="note">
            {t("alerts.actions.renewIfoodGrantInConsole")}
          </p>
        ) : props.canOpenTarget && !props.canOpenTarget(target) ? (
          /*
           * DESTINO FORA DO PERFIL. O alerta de canal e visivel a todo o turno
           * (modulo SYSTEM), mas a acao pode morar numa tela que este perfil
           * nao abre: o item do pedido retido so se vincula em Integracoes.
           * Botao que nao leva a lugar nenhum, com o iFood contando 8 minutos,
           * parece defeito. A frase diz quem chamar.
           */
          <p className="atw-ctx-elsewhere" role="note">
            {alert.type === CHANNEL_ORDER_HELD
              ? t("alerts.actions.linkHeldChannelItemElsewhere")
              : t("alerts.actions.targetElsewhere")}
          </p>
        ) : (
          <button
            type="button"
            className="atw-ctx-primary"
            onClick={() => props.onNavigate(target)}
          >
            {targetLabel}
            <ChevronRight size={16} />
          </button>
        ))}

      {/*
        ESTORNO MORTO: as duas saidas, com o efeito escrito do lado.
        Quem le e dono de restaurante, e as tres perguntas dele sao "o que
        aconteceu", "o que eu posso fazer" e "o que acontece se eu fizer" —
        nesta ordem, e a terceira nunca fica implicita num verbo.
      */}
      {isRefundDeadLetter && !resolved && canManage && (
        <Section title={t("alerts.refundDeadLetter.title")}>
          <div className="atw-refund">
            <p className="atw-refund-what">
              {t("alerts.refundDeadLetter.what")}
            </p>
            <ul className="atw-refund-facts">
              {typeof refundAmountCents === "number" && (
                <li>
                  {t("alerts.refundDeadLetter.amount", {
                    amount: formatMoney(refundAmountCents),
                  })}
                </li>
              )}
              {refundStoppedAt && (
                <li>
                  {t("alerts.refundDeadLetter.stoppedAt", {
                    date: formatDateTime(refundStoppedAt),
                  })}
                </li>
              )}
              {typeof refundAttempts === "number" && (
                <li>
                  {t("alerts.refundDeadLetter.attempts", {
                    count: refundAttempts,
                  })}
                </li>
              )}
            </ul>

            {props.canReverseRefund ? (
              <div className="atw-refund-choices">
                {REFUND_DEAD_LETTER_ACTIONS.map((action) => {
                  const kind = action.kind;
                  const open = props.refundAction === kind;
                  const destrutivo = action.destructive;
                  const curto =
                    props.refundReason.trim().length < REFUND_REASON_MIN;
                  return (
                    <div
                      className={`atw-refund-choice${open ? " is-open" : ""}`}
                      key={kind}
                    >
                      <button
                        type="button"
                        className={`ds-btn ds-btn-sm atw-refund-trigger ${
                          destrutivo
                            ? "ds-btn-danger-outline"
                            : "ds-btn-secondary"
                        }`}
                        aria-expanded={open}
                        disabled={busy}
                        onClick={() => props.onOpenRefundAction(kind)}
                      >
                        {destrutivo ? (
                          <Ban size={14} />
                        ) : (
                          <RotateCcw size={14} />
                        )}
                        {t(action.labelKey)}
                      </button>
                      <p className="atw-refund-help">{t(action.helpKey)}</p>
                      {open && (
                        <div className="atw-refund-form">
                          {destrutivo && (
                            <p className="atw-refund-warning" role="alert">
                              <TriangleAlert size={13} />
                              {t("alerts.refundDeadLetter.closeWarning")}
                            </p>
                          )}
                          <label className="atw-refund-label">
                            {t("alerts.refundDeadLetter.reasonLabel")}
                            <textarea
                              value={props.refundReason}
                              rows={2}
                              maxLength={200}
                              placeholder={t(
                                "alerts.refundDeadLetter.reasonPlaceholder",
                              )}
                              onChange={(e) =>
                                props.onRefundReason(e.target.value)
                              }
                            />
                          </label>
                          <div className="atw-refund-form-actions">
                            <button
                              type="button"
                              className="ds-btn ds-btn-secondary ds-btn-sm"
                              disabled={busy}
                              onClick={() => props.onOpenRefundAction(kind)}
                            >
                              {t("alerts.refundDeadLetter.cancel")}
                            </button>
                            <button
                              type="button"
                              className={`ds-btn ds-btn-sm ${
                                destrutivo ? "ds-btn-danger" : "ds-btn-primary"
                              }`}
                              disabled={busy || curto}
                              onClick={() => props.onConfirmRefundAction(kind)}
                            >
                              {t(action.confirmKey)}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="atw-refund-locked">
                <Lock size={13} />
                {t("common.accessRestricted")}
              </p>
            )}
          </div>
        </Section>
      )}

      {/* Resolvida automaticamente */}
      {resolved && alert.autoResolved && (
        <div className="atw-ctx-auto">
          <CheckCircle2 size={15} />
          <div>
            <strong>
              {t("alerts.control.autoResolved", "Resolvida automaticamente")}
            </strong>
            {alert.resolvedReason && <span>{alert.resolvedReason}</span>}
          </div>
        </div>
      )}

      {/* O QUE ACONTECEU */}
      <Section title={t("alerts.ctx.what", "O que aconteceu")}>
        <p>{alert.message}</p>
      </Section>

      {/* POR QUE FOI DETECTADO */}
      {context?.message && (
        <Section title={t("alerts.ctx.why", "Por que foi detectado")}>
          <p>{context.message}</p>
        </Section>
      )}

      {/* IMPACTO */}
      <Section title={t("alerts.ctx.impact", "Impacto possível")}>
        <p>
          {t(
            `alerts.impact.${alert.module}`,
            t("alerts.impact.SYSTEM", "Operação"),
          )}
        </p>
      </Section>

      {/* EVIDÊNCIAS */}
      {Object.keys(evidence).length > 0 && (
        <Section title={t("alerts.ctx.evidence", "Evidências")}>
          <dl className="atw-evidence">
            {Object.entries(evidence)
              .filter(([, v]) => v !== null && v !== undefined && v !== "")
              .slice(0, 8)
              .map(([key, value]) => (
                <div key={key}>
                  <dt>{t(`alerts.evidence.${key}`, key)}</dt>
                  <dd>{String(value)}</dd>
                </div>
              ))}
          </dl>
        </Section>
      )}

      {/* RECOMENDAÇÃO / SINAPSE */}
      <Section title={t("alerts.ctx.recommendation", "Recomendação")}>
        <div className="atw-reco">
          <Sparkles size={15} />
          <div>
            <span>{context?.message ?? targetLabel}</span>
            <em>
              {t("alerts.confidence.label", "Confiança")}:{" "}
              {t(
                `alerts.confidence.${priority.confidence}`,
                priority.confidence,
              )}
            </em>
          </div>
        </div>
      </Section>

      {/* Nota do operador */}
      <Section title={t("alerts.ctx.note", "Observação")}>
        {props.noteEditing && canManage ? (
          <div className="atw-note-edit">
            <textarea
              value={props.noteDraft}
              rows={2}
              maxLength={500}
              onChange={(e) => props.onNoteDraft(e.target.value)}
              placeholder={t(
                "alerts.ctx.notePlaceholder",
                "Adicione uma observação…",
              )}
            />
            <button
              type="button"
              className="ds-btn ds-btn-primary ds-btn-sm"
              disabled={busy || !canManage}
              onClick={props.onSaveNote}
            >
              <Check size={14} />
              {t("common.save", "Salvar")}
            </button>
          </div>
        ) : alert.note ? (
          <p
            className="atw-note"
            onClick={canManage ? props.onStartNote : undefined}
          >
            {alert.note}
          </p>
        ) : (
          canManage && (
            <button
              type="button"
              className="atw-note-add"
              onClick={props.onStartNote}
            >
              <MessageSquarePlus size={14} />
              {t("alerts.ctx.addNote", "Adicionar observação")}
            </button>
          )
        )}
      </Section>

      {/* HISTÓRICO */}
      <Section title={t("alerts.ctx.history", "Histórico")}>
        <ul className="atw-history">
          {history
            .filter((h) => h.at)
            .map((h) => (
              <li key={h.key}>
                <span className="atw-hist-dot" />
                <span>{t(`alerts.history.${h.key}`, h.key)}</span>
                <em>
                  {formatDateTime(h.at)}
                  {h.by ? ` · ${h.by}` : ""}
                </em>
              </li>
            ))}
        </ul>
      </Section>

      {/* Ações secundárias */}
      {canManage && !resolved && (
        <div className="atw-ctx-actions">
          {alert.status === "OPEN" && (
            <button
              type="button"
              className="ds-btn ds-btn-secondary ds-btn-sm"
              disabled={busy}
              onClick={props.onAck}
            >
              <Check size={14} />
              {t("alerts.actions.acknowledge", "Reconhecer")}
            </button>
          )}

          <div className="atw-assign">
            <UserPlus size={14} />
            <select
              value={alert.assignedTo ?? ""}
              disabled={busy}
              onChange={(e) => props.onAssign(e.target.value || null)}
              aria-label={t("alerts.actions.assign", "Atribuir")}
            >
              <option value="">
                {t("alerts.filters.unassigned", "Sem responsável")}
              </option>
              {props.assignableUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </div>

          {snoozed ? (
            <button
              type="button"
              className="ds-btn ds-btn-secondary ds-btn-sm"
              disabled={busy}
              onClick={props.onUnsnooze}
            >
              <AlarmClockOff size={14} />
              {t("alerts.actions.unsnooze", "Retomar agora")}
            </button>
          ) : (
            <div className="atw-snooze">
              <button
                type="button"
                className="ds-btn ds-btn-secondary ds-btn-sm"
                disabled={busy}
                onClick={props.onOpenSnooze}
              >
                <Clock size={14} />
                {t("alerts.actions.snooze", "Adiar")}
              </button>
              {props.snoozeOpen && (
                <div className="atw-snooze-menu" role="menu">
                  {props.snoozePresets.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      disabled={busy}
                      onClick={() => props.onSnooze(p.minutes)}
                    >
                      {t(`alerts.snooze.${p.key}`, p.key)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="ds-btn ds-btn-primary ds-btn-sm"
            disabled={busy}
            onClick={props.onResolve}
          >
            <CheckCircle2 size={14} />
            {t("alerts.actions.resolve", "Marcar resolvida")}
          </button>

          <div className="atw-ignore">
            <button
              type="button"
              className="atw-ignore-trigger"
              disabled={busy}
              onClick={props.onOpenIgnore}
            >
              <CircleSlash size={13} />
              {t("alerts.actions.ignore", "Ignorar")}
            </button>
            {props.ignoreOpen && (
              <div className="atw-ignore-form">
                <textarea
                  value={props.ignoreReason}
                  rows={2}
                  maxLength={300}
                  placeholder={t(
                    "alerts.actions.ignoreReason",
                    "Motivo (obrigatório para críticos)…",
                  )}
                  onChange={(e) => props.onIgnoreReason(e.target.value)}
                />
                <button
                  type="button"
                  className="ds-btn ds-btn-danger ds-btn-sm"
                  disabled={
                    busy ||
                    (alert.severity === "CRITICAL" &&
                      !props.ignoreReason.trim())
                  }
                  onClick={props.onConfirmIgnore}
                >
                  {t("alerts.actions.confirmIgnore", "Confirmar")}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="atw-section">
      <span className="atw-section-title">{title}</span>
      {children}
    </section>
  );
}

function EmptyQueue({
  t,
  hasShift,
  lastResolved,
  monitored,
}: {
  t: TFunction;
  hasShift: boolean;
  lastResolved: OperationalAlert | null;
  monitored: number;
}) {
  if (!hasShift) {
    return (
      <div className="atw-empty">
        <Clock size={26} />
        <strong>{t("alerts.empty.standbyTitle", "Central em espera")}</strong>
        <span>
          {t(
            "alerts.empty.standbyBody",
            "Abra um turno para iniciar o monitoramento operacional.",
          )}
        </span>
      </div>
    );
  }
  return (
    <div className="atw-empty">
      <ShieldCheck size={26} />
      <strong>{t("alerts.empty.clearTitle", "Operação sem pendências")}</strong>
      <span>
        {t("alerts.empty.clearBody", "Nenhuma situação exige ação agora.")}
      </span>
      <div className="atw-empty-meta">
        {lastResolved && (
          <span>
            {t("alerts.empty.lastResolved", {
              time: formatTime(lastResolved.resolvedAt),
              defaultValue: "Última resolvida às {{time}}",
            })}
          </span>
        )}
        <span>
          {t("alerts.empty.monitored", {
            count: monitored,
            defaultValue: "{{count}} módulos monitorados",
          })}
        </span>
      </div>
    </div>
  );
}
