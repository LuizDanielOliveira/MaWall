import "./substrate.css";
import { DialogPresence } from "../../ui/dialog-presence";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import "./shift-close.css";
import "../../features/commerce/commerce-v2.css";
import { formatDateTime as fmtDateTime } from "../../ui/formatters";
import { RollingNumber } from "../../ui/components/RollingNumber";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  CalendarClock,
  CheckCircle2,
  CircleDollarSign,
  Copy,
  Clock3,
  CreditCard,
  FileClock,
  Landmark,
  Link2Off,
  LockKeyhole,
  Play,
  Printer,
  RefreshCcw,
  ReceiptText,
  Scale,
  ShieldAlert,
  Smartphone,
  X,
} from "lucide-react";
import {
  Suspense,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type Bill,
  type CashMovement,
  type CashRegisterSummary,
  type PaymentMethod,
  type PendingBillsSummary,
  type ShiftSummary,
} from "../../lib/api";
import { PrintButton } from "../documents/PrintButton";
import {
  CashMovementDialog,
  CloseCashDialog,
  OpenCashDialog,
  type CashActionType,
} from "./CashDialogs";
import { UnlinkedPaymentsDialog } from "./UnlinkedPaymentsDialog";
import { CashWalletPanel } from "./CashWalletPanel";
import { CashReceiptsSummary as PaymentSummary } from "./CashReceiptsSummary";
import { cardReceiptsCents, cashSummaryText } from "./cash-receipts";
import { PendingBillsPanel } from "./PendingBillsPanel";
import { useAuth } from "../../auth/use-auth";
import { EffectiveFeatureFlagsContext } from "../../app/use-effective-feature-flags";
import { releaseCapabilityQueryPolicy } from "../../lib/effective-feature-flags";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { withLocalePart } from "../../i18n";
import type { BillPaymentTarget } from "../billing/payment-balances";
import { StuckChargesSection } from "../reports/GatewayPanel";
import {
  dashboardSectionPath,
  dashboardTablePath,
} from "../../lib/dashboard-route";
import {
  SHIFT_FORCE_REASON_MIN_LENGTH,
  forceIsPossible,
  forceReasonIsUsable,
  readShiftCloseBlockers,
  type ShiftCloseBlockers,
} from "../../lib/shift-close-blockers";
import {
  cashMovementLabel,
  formatCashDate,
  formatCashMoney,
  getCashErrorMessage,
  paymentMethodLabel,
  pendingBillNotice,
  type Translator,
} from "./cash.utils";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import {
  aggregateRemoteDataSources,
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  oldestRemoteUpdate,
  type RemoteDataState,
} from "../../lib/remote-data-state";

/*
 * AS CORRIDAS NO CAIXA (Entregas V3 6.4): as recolhidas que esperam o caixa,
 * em "O que precisa de voce", e os recolhimentos de cada caixa no detalhe
 * dele. O painel, o recibo e o texto deles (`runReceipt`) chegam por import()
 * so quando a Central de Entregas esta ligada nesta release — nada disso
 * entra na abertura da rota (`lib/recibo-da-corrida.test.mjs`).
 */
const loadDeliveryRuns = () =>
  withLocalePart(
    "runReceipt",
    () => import("../delivery/run-receipt/CashDeliveryRuns"),
  )();
const DeliveryRunsPendingPanel = retryableLazyComponent(() =>
  loadDeliveryRuns().then((module) => ({
    default: module.DeliveryRunsPendingPanel,
  })),
);
const CashRegisterRunsSection = retryableLazyComponent(() =>
  loadDeliveryRuns().then((module) => ({
    default: module.CashRegisterRunsSection,
  })),
);
const DELIVERY_SETTLE_PERMISSIONS = [
  "delivery.view",
  "delivery.deliver",
  "delivery.return",
];

type CashTab = "current" | "history" | "shifts";
type DialogState =
  | { type: "open" }
  | { type: "movement"; movementType: CashActionType }
  | { type: "close" }
  | null;

export function CashCenter({
  token,
  canView,
  canManage,
  canWithdraw,
  canAdjust,
  canViewShifts,
  canManageShifts,
  realtimeActive,
  focusedCashRegisterId,
  onRemoteStateChange,
}: {
  token: string | null;
  canView: boolean;
  /** `cash_register.manage` — abrir, fechar, reabrir e CONFERIR a gaveta. */
  canManage: boolean;
  /**
   * SEGREGACAO DE FUNCAO (P0-06). `cash_register.withdraw` autoriza tirar
   * dinheiro: sangria, saida e retirada da carteira. `cash_register.adjust`
   * autoriza reescrever o saldo esperado. As duas chaves nascem concedidas a
   * quem ja tinha `manage` (migracao compativel) e existem para poder ser
   * REVOGADAS de quem confere — a API recusa em 403 mesmo com a tela aberta;
   * aqui a tela apenas para de oferecer o que a API nao vai aceitar.
   */
  canWithdraw: boolean;
  canAdjust: boolean;
  canViewShifts: boolean;
  canManageShifts: boolean;
  realtimeActive: boolean;
  focusedCashRegisterId?: string | null;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canReceiveBill = Boolean(user?.permissions?.includes("bill.payment.register") &&
    user?.permissions?.includes("bill.view"));
  const canCloseBill = Boolean(user?.permissions?.includes("bill.close"));
  // Sem o provedor de flags (ha testes do caixa montados sem ele) as corridas
  // nao montam; com ele, so se a capacidade de entregas nao estiver desligada.
  const featureFlags = useContext(EffectiveFeatureFlagsContext);
  const deliveryRunsEnabled =
    featureFlags !== null &&
    releaseCapabilityQueryPolicy(featureFlags, "DELIVERY_ENABLED") === "mount";
  // O acerto e o "Acertar agora" da aba Recolher: o caminho ate la so para
  // quem pode acertar na Central (as mesmas permissoes do botao de la).
  const deliverySettleHref = DELIVERY_SETTLE_PERMISSIONS.every((permission) =>
    user?.permissions?.includes(permission),
  )
    ? dashboardSectionPath("delivery")
    : null;
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const [tab, setTab] = useState<CashTab>("current");
  const [selectedCashId, setSelectedCashId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /**
   * A LISTA do que segura o turno, vinda do proprio corpo da recusa
   * (`SHIFT_CLOSE_BLOCKED`). Enquanto ela existe, a tela abre o caminho de
   * `force` com motivo obrigatorio — o unico que o servidor aceita.
   */
  const [shiftBlockers, setShiftBlockers] = useState<ShiftCloseBlockers | null>(
    null,
  );
  const [reviewOpen, setReviewOpen] = useState(false);
  const [linkingBusy, setLinkingBusy] = useState(false);
  const pendingBillInFlight = useRef(false);
  // A ULTIMA conta pendente saiu: o painel desmonta e o foco cairia no body.
  // Ele vai para o aviso do Caixa, onde esta a resposta do gesto.
  const focusMessageAfterPending = useRef(false);
  const messageRef = useRef<HTMLDivElement | null>(null);

  // Cadencia garantida < staleAfterMs (30s no agregado, 60s no detalhe):
  // retaguarda W/2 mesmo com realtime — silencio de eventos nao pode congelar
  // o caixa em stale-refetch com comandos bloqueados.
  const currentQuery = useQuery({
    queryKey: ["cash-register-current"],
    queryFn: () => api.cashRegisterCurrent(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? 15_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const historyQuery = useQuery({
    queryKey: ["cash-registers", "history"],
    queryFn: () => api.cashRegisters(token as string, { page: 1, limit: 20 }),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? 15_000 : 10_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const unlinkedPaymentsQuery = useQuery({
    queryKey: ["cash-register-unlinked-payments"],
    queryFn: () => api.cashRegisterUnlinkedPayments(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? 15_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const pendingBillsQuery = useQuery({
    queryKey: ["cash-register-pending-bills"],
    queryFn: () => api.cashRegisterPendingBills(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? 15_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const walletQuery = useQuery({
    queryKey: ["cash-wallet"],
    queryFn: () => api.cashWallet(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? 15_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const selectedQuery = useQuery({
    queryKey: ["cash-register-summary", selectedCashId],
    queryFn: () =>
      api.cashRegisterSummary(token as string, selectedCashId as string),
    enabled: Boolean(token && canView && selectedCashId),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
    refetchIntervalInBackground: false,
  });
  const currentShiftQuery = useQuery({
    queryKey: ["shift-current"],
    queryFn: () => api.shiftCurrent(token as string),
    enabled: Boolean(token && canViewShifts),
    refetchInterval: realtimeActive ? 15_000 : 5_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
  const shiftsQuery = useQuery({
    queryKey: ["shifts"],
    queryFn: () => api.shifts(token as string),
    enabled: Boolean(token && canViewShifts),
    refetchInterval: realtimeActive ? 15_000 : 10_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });

  const current = currentQuery.data ?? null;
  const history = historyQuery.data?.data ?? [];
  const currentShift = currentShiftQuery.data ?? null;
  const shifts = shiftsQuery.data ?? [];
  /**
   * AUTORIDADE POR PAINEL. Antes, as sete queries dividiam um boundary unico:
   * um timeout na carteira, nas pendencias, nos orfaos ou nos turnos derrubava
   * `cashState` para "unavailable" e o boundary substituia TODA a tela —
   * inclusive o painel NoOpenCash, que carrega o unico botao de abrir o
   * primeiro caixa. Beco sem saida: a acao que destrava o dia sumia por causa
   * de um painel acessorio. Agora o estado principal (abrir/fechar caixa) sai
   * apenas de currentQuery+historyQuery, e cada acessorio responde pela SUA
   * fonte. requireCashAuthority() continua sendo o gate dos COMANDOS, so que
   * cada comando pergunta a autoridade da fonte que ele usa.
   */
  const cashSignals = [currentQuery, historyQuery];
  const cashHasData =
    currentQuery.dataUpdatedAt > 0 && historyQuery.data !== undefined;
  const cashState = deriveRemoteDataState({
    signals: cashSignals,
    hasData: cashHasData,
    isEmpty: cashHasData && current === null && history.length === 0,
    online,
    staleAfterMs: 30_000,
  });
  const cashAuthorityKnown = isRemoteAuthorityKnown(cashState);
  const cashUpdatedAt = oldestRemoteUpdate(cashSignals);

  // Cada acessorio deriva do SEU proprio signal, com a mesma janela de 30s do
  // painel principal (a cadencia de cada query e W/2, conferida pelo contrato
  // ui-01-stale-cadence).
  const unlinkedState = deriveRemoteDataState({
    signals: [unlinkedPaymentsQuery],
    hasData: unlinkedPaymentsQuery.data !== undefined,
    isEmpty: false,
    online,
    staleAfterMs: 30_000,
  });
  const unlinkedAuthorityKnown = isRemoteAuthorityKnown(unlinkedState);
  const pendingBillsState = deriveRemoteDataState({
    signals: [pendingBillsQuery],
    hasData: pendingBillsQuery.data !== undefined,
    isEmpty: false,
    online,
    staleAfterMs: 30_000,
  });
  const pendingBillsAuthorityKnown = isRemoteAuthorityKnown(pendingBillsState);
  const walletState = deriveRemoteDataState({
    signals: [walletQuery],
    hasData: walletQuery.data !== undefined,
    isEmpty: false,
    online,
    staleAfterMs: 30_000,
  });
  const walletAuthorityKnown = isRemoteAuthorityKnown(walletState);
  const shiftSignals = [currentShiftQuery, shiftsQuery];
  const shiftsState = deriveRemoteDataState({
    signals: shiftSignals,
    hasData:
      currentShiftQuery.dataUpdatedAt > 0 && shiftsQuery.data !== undefined,
    isEmpty: false,
    online,
    staleAfterMs: 30_000,
  });
  const shiftsAuthorityKnown =
    canViewShifts && isRemoteAuthorityKnown(shiftsState);

  const selectedCashState = selectedCashId
    ? deriveRemoteDataState({
        signals: [selectedQuery],
        hasData: selectedQuery.data !== undefined,
        isEmpty: false,
        online,
        staleAfterMs: 60_000,
      })
    : "ready-empty";

  // O sinal "Dados" do AppShell continua falando pela tela INTEIRA: separar os
  // boundaries nao pode fazer um painel saudavel esconder um painel quebrado.
  const shellState = aggregateRemoteDataSources([
    { state: cashState, updatedAt: cashUpdatedAt },
    { state: unlinkedState, updatedAt: unlinkedPaymentsQuery.dataUpdatedAt },
    { state: pendingBillsState, updatedAt: pendingBillsQuery.dataUpdatedAt },
    { state: walletState, updatedAt: walletQuery.dataUpdatedAt },
    {
      state: shiftsState,
      updatedAt: oldestRemoteUpdate(shiftSignals),
      enabled: canViewShifts,
    },
  ]) ?? { state: cashState, updatedAt: cashUpdatedAt };
  const shellRemoteState = shellState.state;
  const shellUpdatedAt = shellState.updatedAt;

  useEffect(() => {
    onRemoteStateChange?.(shellRemoteState, shellUpdatedAt);
  }, [shellRemoteState, shellUpdatedAt, onRemoteStateChange]);

  /**
   * Gate dos comandos financeiros. O padrao e a autoridade do caixa (abrir,
   * fechar, movimentar); cada comando acessorio passa a autoridade da fonte
   * que ele de fato manipula, para nao bloquear uma acao por causa de um
   * painel que nem participa dela.
   */
  function requireCashAuthority(known: boolean = cashAuthorityKnown): boolean {
    if (known) return true;
    setMessage(
      t("remoteData.authorityRequired", {
        defaultValue:
          "Atualize os dados antes de executar um comando financeiro.",
      }),
    );
    return false;
  }

  // Caixas disponiveis para vincular pagamentos orfaos (aberto primeiro).
  const registerOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; status: string }>();
    for (const summary of [...(current ? [current] : []), ...history]) {
      const register = summary.cashRegister;
      if (!map.has(register.id)) {
        const stamp =
          register.closedAt ?? register.openedAt ?? register.createdAt;
        const date = stamp ? fmtDateTime(stamp) : null;
        map.set(register.id, {
          id: register.id,
          name: date ? `${register.name} · ${date}` : register.name,
          status: register.status,
        });
      }
    }
    return [...map.values()].sort((a, b) =>
      a.status === b.status ? 0 : a.status === "OPEN" ? -1 : 1,
    );
  }, [current, history]);

  useEffect(() => {
    if (!selectedCashId && history[0]) {
      setSelectedCashId(history[0].cashRegister.id);
    }
  }, [history, selectedCashId]);

  useEffect(() => {
    if (!focusedCashRegisterId) return;
    setTab("history");
    setSelectedCashId(focusedCashRegisterId);
  }, [focusedCashRegisterId]);

  // O aviso some sozinho em 6 s, como sempre — MENOS o que nao pode passar
  // batido: a recusa que subiu porque a linha saiu, o desfecho incerto e o
  // sucesso so confirmado DEPOIS de uma resposta perdida. Esses ficam ate a
  // pessoa dispensar (ou outro aviso tomar o lugar).
  const [stickyMessage, setStickyMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!message || message === stickyMessage) return;
    const timer = window.setTimeout(() => setMessage(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [message, stickyMessage]);

  function announcePending(text: string, sticky: boolean) {
    setStickyMessage(sticky ? text : null);
    setMessage(text);
    focusMessageAfterPending.current = true;
  }

  /**
   * A recusa e da LINHA enquanto a linha existe. Se, relida a lista, a conta
   * saiu das pendentes, a mesma frase vai para o aviso do Caixa (senao ela
   * sumiria junto com a linha, sem ninguem ver).
   */
  async function refusalPlace(billId: string, text: string, pending?: PendingBillsSummary | null) {
    const after = pending !== undefined ? pending : await api.cashRegisterPendingBills(token as string).catch(() => null);
    if (after && !after.bills.some((entry) => entry.id === billId)) {
      announcePending(text, true);
      return null;
    }
    return text;
  }

  // Depois da recarga: so quando a lista ficou vazia (o painel saiu) e o foco
  // caiu no body. Com outra conta na lista, quem decide o foco e o painel.
  const pendingCount = pendingBillsQuery.data?.count ?? 0;
  useEffect(() => {
    if (!focusMessageAfterPending.current || linkingBusy) return;
    focusMessageAfterPending.current = false;
    if (pendingCount === 0 && document.activeElement === document.body) messageRef.current?.focus();
  }, [linkingBusy, message, pendingCount]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["cash-register-current"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-registers"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-register-summary"] }),
      queryClient.invalidateQueries({
        queryKey: ["cash-register-unlinked-payments"],
      }),
      queryClient.invalidateQueries({ queryKey: ["cash-wallet"] }),
      queryClient.invalidateQueries({
        queryKey: ["cash-register-pending-bills"],
      }),
      queryClient.invalidateQueries({ queryKey: ["shift-current"] }),
      queryClient.invalidateQueries({ queryKey: ["shifts"] }),
      queryClient.invalidateQueries({ queryKey: ["bills"] }),
    ]);
  }

  async function linkPayments(cashRegisterId: string, paymentIds: string[]) {
    if (!token || !requireCashAuthority(unlinkedAuthorityKnown)) return;
    setLinkingBusy(true);
    try {
      const result = await api.linkCashRegisterPayments(
        token,
        cashRegisterId,
        paymentIds,
      );
      await refresh();
      setReviewOpen(false);
      setMessage(t("cash.center.linkedSuccess", { count: result.linked }));
    } catch (error) {
      setMessage(getCashErrorMessage(t, error));
    } finally {
      setLinkingBusy(false);
    }
  }

  async function reviewOutside(paymentIds: string[]) {
    if (!token || !requireCashAuthority(unlinkedAuthorityKnown)) return;
    setLinkingBusy(true);
    try {
      const result = await api.markPaymentsReviewedOutside(token, paymentIds);
      await refresh();
      setReviewOpen(false);
      setMessage(t("cash.center.reviewedSuccess", { count: result.reviewed }));
    } catch (error) {
      setMessage(getCashErrorMessage(t, error));
    } finally {
      setLinkingBusy(false);
    }
  }

  async function ignorePayments(paymentIds: string[], note: string) {
    if (!token || !requireCashAuthority(unlinkedAuthorityKnown)) return;
    setLinkingBusy(true);
    try {
      const result = await api.ignorePayments(token, paymentIds, note);
      await refresh();
      setReviewOpen(false);
      setMessage(t("cash.center.ignoredSuccess", { count: result.ignored }));
    } catch (error) {
      setMessage(getCashErrorMessage(t, error));
    } finally {
      setLinkingBusy(false);
    }
  }

  /* ------------------------------------------- contas que travam o caixa */

  function updatePendingBalance(bill: Bill) {
    queryClient.setQueryData<PendingBillsSummary>(["cash-register-pending-bills"], (current) => {
      if (!current) return current;
      const bills = current.bills.map((entry) => entry.id === bill.id
        ? { ...entry, status: bill.status, totalCents: bill.totalCents,
          paidCents: bill.paidCents, remainingCents: Math.max(0, bill.totalCents - bill.paidCents) }
        : entry).filter((entry) => entry.status !== "CLOSED" && entry.status !== "CANCELLED");
      return { count: bills.length, bills,
        remainingCents: bills.reduce((sum, entry) => sum + entry.remainingCents, 0) };
    });
  }

  async function closePendingBill(billId: string) {
    if (!token || !canCloseBill || pendingBillInFlight.current ||
      !requireCashAuthority(pendingBillsAuthorityKnown)) return;
    const bill = pendingBillsQuery.data?.bills.find((entry) => entry.id === billId);
    if (!bill || bill.remainingCents > 0) return;
    pendingBillInFlight.current = true;
    setLinkingBusy(true);
    try {
      updatePendingBalance(await api.closeBill(token, billId));
      setMessage(t("cash.pending.closedSuccess"));
    } catch (error) {
      setMessage(t("cash.pending.closePending", { detail: getCashErrorMessage(t, error) }));
    } finally {
      await refresh().catch(() => undefined);
      pendingBillInFlight.current = false;
      setLinkingBusy(false);
    }
  }

  /**
   * "Fechar sem receber" a conta de uma entrega cancelada, sem pagamento: o
   * servidor a cancela pelo CAS de `paidCents: 0` e ela sai das pendentes.
   */
  async function voidPendingBill(billId: string): Promise<string | null> {
    if (!token || !canCloseBill || pendingBillInFlight.current ||
      !requireCashAuthority(pendingBillsAuthorityKnown)) return null;
    const bill = pendingBillsQuery.data?.bills.find((entry) => entry.id === billId);
    if (!bill?.deliveryCancelled || bill.paidCents > 0) return null;
    pendingBillInFlight.current = true;
    setLinkingBusy(true);
    try {
      updatePendingBalance(await api.closeBill(token, billId, { voidCancelledDelivery: true }));
      announcePending(t("cash.pending.voidedSuccess"), false);
      return null;
    } catch (error) {
      const after = await api.cashRegisterPendingBills(token).catch(() => null);
      // Resposta que nao chegou (rede, tempo, servidor fora, ou cortada no meio
      // do corpo — `malformed`): o desfecho e ambiguo. Sair das pendentes NAO
      // prova "fechada sem receber": a conta tambem sai quando RECEBEU (outro
      // caixa, o Pix online liquidado). So a conta relida, cancelada e sem
      // pagamento, prova; senao a frase e neutra.
      const kind = (error as { kind?: unknown } | null)?.kind;
      const ambiguous = kind === "network" || kind === "timeout" || kind === "unavailable" || kind === "malformed";
      if (ambiguous && after && !after.bills.some((entry) => entry.id === billId)) {
        const reread = await api.bill(token, billId).catch(() => null);
        const voided = reread?.status === "CANCELLED" && reread.paidCents === 0;
        announcePending(t(voided ? "cash.pending.voidedSuccess" : "cash.pending.voidedUncertain"), true);
        return null;
      }
      // A recusa e da LINHA enquanto ela existe; se a linha saiu, vai para o aviso.
      return refusalPlace(billId, pendingBillNotice(t, error), after);
    } finally {
      await refresh().catch(() => undefined);
      pendingBillInFlight.current = false;
      setLinkingBusy(false);
    }
  }

  /** Register only the displayed target. Closing has a separate recovery action. */
  async function settlePendingBill(billId: string, method: PaymentMethod, target: BillPaymentTarget,
    acknowledgeCancelledDelivery = false): Promise<boolean | string> {
    if (!token || !canReceiveBill || pendingBillInFlight.current ||
      !requireCashAuthority(pendingBillsAuthorityKnown) || target.amountCents <= 0) return false;
    pendingBillInFlight.current = true;
    setLinkingBusy(true);
    let registered: Bill | null = null;
    try {
      const payment = {
        method,
        amountCents: target.amountCents,
        note: t("cash.pending.paymentNote"),
        ...(target.billSplitId ? { billSplitId: target.billSplitId } : {}),
        ...(acknowledgeCancelledDelivery ? { acknowledgeCancelledDelivery: true } : {}),
      };
      const result = await api.registerBillPayment(token, billId, payment);
      registered = result.bill;
      updatePendingBalance(registered);
      await api.confirmBillPaymentIntent(
        billId,
        payment,
        result.idempotencyKey,
      );
      if (registered.paidCents >= registered.totalCents && canCloseBill) {
        updatePendingBalance(await api.closeBill(token, billId));
        announcePending(t("cash.pending.settledSuccess", { amount: formatCashMoney(target.amountCents) }), false);
      } else {
        setMessage(t(registered.paidCents >= registered.totalCents
          ? "cash.pending.recordedClosePending" : "cash.pending.recordedSuccess", {
          amount: formatCashMoney(target.amountCents),
        }));
      }
      return true;
    } catch (error) {
      // Nada registrado: a recusa volta para a LINHA (string) — ou para o aviso
      // se a linha saiu. Registrado e o passo seguinte falhou: o aviso de
      // sempre, que diz o que ja entrou.
      // (A linha saiu: para o painel o gesto acabou — `true` fecha e leva o foco adiante.)
      if (!registered) return (await refusalPlace(billId, pendingBillNotice(t, error))) ?? true;
      setMessage(t(registered.paidCents >= registered.totalCents ? "cash.pending.closePending" : "cash.pending.recordedRefreshPending", {
        detail: getCashErrorMessage(t, error),
      }));
      return true;
    } finally {
      await refresh().catch(() => undefined);
      pendingBillInFlight.current = false;
      setLinkingBusy(false);
    }
  }

  /* ----------------------------------------------------------- carteira */

  async function holdInWallet(paymentIds: string[], reason: string) {
    if (!token || !requireCashAuthority(unlinkedAuthorityKnown)) return;
    setLinkingBusy(true);
    try {
      const result = await api.cashWalletHold(token, paymentIds, reason);
      await refresh();
      setReviewOpen(false);
      setMessage(
        t("cash.wallet.heldSuccess", {
          count: result.held,
          amount: formatCashMoney(result.amountCents),
        }),
      );
    } catch (error) {
      setMessage(getCashErrorMessage(t, error));
    } finally {
      setLinkingBusy(false);
    }
  }

  /** Varre a carteira para o caixa ABERTO — o gesto de abrir o dia seguinte. */
  async function settleWallet() {
    // Varredura le a carteira E escreve no caixa aberto: as duas autoridades.
    if (
      !token ||
      !current ||
      !requireCashAuthority(cashAuthorityKnown && walletAuthorityKnown)
    ) {
      return;
    }
    setLinkingBusy(true);
    try {
      const result = await api.cashWalletSettle(
        token,
        current.cashRegister.id,
        [],
      );
      await refresh();
      setMessage(
        t("cash.wallet.settledSuccess", {
          count: result.count,
          amount: formatCashMoney(result.amountCents),
        }),
      );
    } catch (error) {
      setMessage(getCashErrorMessage(t, error));
    } finally {
      setLinkingBusy(false);
    }
  }

  async function withdrawWallet(entryIds: string[], note: string) {
    if (!token || !requireCashAuthority(walletAuthorityKnown)) return;
    setLinkingBusy(true);
    try {
      const result = await api.cashWalletWithdraw(token, entryIds, note);
      await refresh();
      setMessage(
        t("cash.wallet.withdrawnSuccess", {
          count: result.withdrawn,
          amount: formatCashMoney(result.amountCents),
        }),
      );
    } catch (error) {
      setMessage(getCashErrorMessage(t, error));
    } finally {
      setLinkingBusy(false);
    }
  }

  async function openCash(input: {
    openingAmountCents: number;
    note?: string;
  }) {
    if (!token || !requireCashAuthority()) return false;
    setSaving(true);
    try {
      await api.openCashRegister(token, input);
      await refresh();
      setDialog(null);
      setTab("current");
      setMessage(t("cash.center.openSuccess"));
      return true;
    } catch (error) {
      setMessage(getCashErrorMessage(t, error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function createMovement(input: {
    type: CashActionType;
    amountCents: number;
    adjustmentDirection?: "IN" | "OUT";
    reason?: string;
    note?: string;
  }) {
    if (!token || !current || !requireCashAuthority()) return false;
    setSaving(true);
    try {
      await api.createCashMovement(token, current.cashRegister.id, input);
      await refresh();
      setDialog(null);
      setMessage(t("cash.center.movementSuccess"));
      return true;
    } catch (error) {
      setMessage(getCashErrorMessage(t, error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function closeCash(input: {
    countedCashCents: number;
    note?: string;
    methodConfirmations?: Array<{
      method: PaymentMethod;
      confirmedAmountCents: number;
    }>;
  }) {
    if (!token || !current || !requireCashAuthority()) return false;
    setSaving(true);
    try {
      const result = await api.closeCashRegister(
        token,
        current.cashRegister.id,
        input,
      );
      await refresh();
      setSelectedCashId(result.cashRegister.id);
      setDialog(null);
      setTab("history");
      setMessage(t("cash.center.closeSuccess"));
      return true;
    } catch (error) {
      setMessage(getCashErrorMessage(t, error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function openShift(input: { name?: string; note?: string }) {
    if (!token || !requireCashAuthority(shiftsAuthorityKnown)) return false;
    setSaving(true);
    try {
      await api.openShift(token, input);
      await refresh();
      setMessage(t("cash.center.shiftOpenSuccess"));
      return true;
    } catch (error) {
      setMessage(getCashErrorMessage(t, error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  /**
   * FECHAR O TURNO, COM A SAIDA QUE O SERVIDOR OFERECE.
   *
   * Ate 03/09/2026 esta funcao chamava `api.closeShift(token, id)` e mais
   * nada: sem `force`, sem campo de motivo e jogando fora o corpo da recusa.
   * O servidor recusa com `SHIFT_CLOSE_BLOCKED` + a lista do que falta e
   * aceita `{ force: true, forceReason }` como unica saida — que nao existia
   * na tela. Uma pendencia herdada travava o fechamento e, com ele, o
   * congelamento do relatorio do dia.
   */
  async function closeShift(
    input: { force?: boolean; forceReason?: string } = {},
  ) {
    if (!token || !currentShift || !requireCashAuthority(shiftsAuthorityKnown))
      return false;
    setSaving(true);
    try {
      await api.closeShift(token, currentShift.shift.id, input);
      setShiftBlockers(null);
      await refresh();
      setMessage(t("cash.center.shiftCloseSuccess"));
      return true;
    } catch (error) {
      // Bloqueio nao e falha opaca: e a lista que o gerente precisa LER.
      setShiftBlockers(readShiftCloseBlockers(error));
      setMessage(getCashErrorMessage(t, error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  if (!canView) {
    return (
      <section className="commerce-v2 commerce-v2--cash cash-access-state">
        <Landmark size={28} />
        <strong>{t("cash.center.restricted")}</strong>
        <span>{t("cash.center.restrictedBody")}</span>
      </section>
    );
  }

  return (
    <section className="commerce-v2 commerce-v2--cash cash-center ros-cascade">
      <header className="cash-center-header">
        <div>
          <span>{t("cash.center.kicker")}</span>
          <h2>{t("cash.center.title")}</h2>
          <p>{t("cash.center.subtitle")}</p>
        </div>
        <div className="cash-header-actions">
          <span
            className={realtimeActive ? "cash-live is-active" : "cash-live"}
          >
            <i />
            {realtimeActive
              ? t("cash.center.liveOn")
              : t("cash.center.liveOff")}
          </span>
          <button
            type="button"
            title={t("cash.center.refresh")}
            onClick={() => void refresh()}
          >
            <RefreshCcw size={15} />
          </button>
          {tab === "history" && selectedCashId && (
            <PrintButton
              load={(token) => api.documents.cashSummary(token, selectedCashId)}
              escposPath={`cash-registers/${selectedCashId}/summary`}
              reference={{
                type: "cash_register",
                id: selectedCashId as string,
              }}
              permission="document.print_cash"
              label={t("cash.center.printSummary")}
            />
          )}
        </div>
      </header>

      <nav className="cash-tabs">
        <CashTabButton
          active={tab === "current"}
          icon={<CircleDollarSign size={16} />}
          label={t("cash.center.tabCurrent")}
          onClick={() => setTab("current")}
        />
        <CashTabButton
          active={tab === "history"}
          icon={<FileClock size={16} />}
          label={t("cash.center.tabHistory")}
          onClick={() => setTab("history")}
        />
        {canViewShifts && (
          <CashTabButton
            active={tab === "shifts"}
            icon={<CalendarClock size={16} />}
            label={t("cash.center.tabShifts")}
            onClick={() => setTab("shifts")}
          />
        )}
      </nav>

      <DialogPresence>{reviewOpen && (
        <UnlinkedPaymentsDialog
          records={unlinkedPaymentsQuery.data?.records ?? []}
          registers={registerOptions}
          busy={linkingBusy}
          onLink={(cashRegisterId, paymentIds) =>
            void linkPayments(cashRegisterId, paymentIds)
          }
          onReviewOutside={(paymentIds) => void reviewOutside(paymentIds)}
          onHoldInWallet={(paymentIds, reason) =>
            void holdInWallet(paymentIds, reason)
          }
          onIgnore={(paymentIds, note) => void ignorePayments(paymentIds, note)}
          onClose={() => setReviewOpen(false)}
        />
      )}</DialogPresence>

      {/* Painel principal: abrir/fechar caixa e historico. Depende SO de
        currentQuery+historyQuery — nenhum acessorio pode apagar o botao de
        abrir o primeiro caixa. */}
      {tab !== "shifts" && (
        <RemoteDataBoundary
          state={cashState}
          updatedAt={cashUpdatedAt}
          surface="cash"
          onRetry={refresh}
        >
          {tab === "current" &&
            (currentQuery.isLoading ? (
              <CashEmpty
                icon={<RefreshCcw size={22} />}
                title={t("cash.center.loadingTitle")}
                description={t("cash.center.loadingBody")}
              />
            ) : current ? (
              <>
                <CurrentCashView
                  summary={current}
                  currentShift={currentShift}
                  canManage={canManage && cashAuthorityKnown}
                  canWithdraw={canWithdraw && cashAuthorityKnown}
                  canAdjust={canAdjust && cashAuthorityKnown}
                  onMovement={(movementType) =>
                    setDialog({ type: "movement", movementType })
                  }
                  onClose={() => setDialog({ type: "close" })}
                />
                {deliveryRunsEnabled && token && (
                  <Suspense fallback={null}>
                    <CashRegisterRunsSection
                      token={token}
                      cashRegisterId={current.cashRegister.id}
                      realtimeActive={realtimeActive}
                    />
                  </Suspense>
                )}
              </>
            ) : (
              <NoOpenCash
                currentShift={currentShift}
                lastCash={history[0] ?? null}
                canManage={canManage && cashAuthorityKnown}
                onOpen={() => setDialog({ type: "open" })}
              />
            ))}

          {tab === "history" && (
            <CashHistory
              history={history}
              selected={
                selectedCashId
                  ? (selectedQuery.data ?? null)
                  : (history[0] ?? null)
              }
              selectedId={selectedCashId}
              loading={historyQuery.isLoading}
              detailState={selectedCashState}
              detailUpdatedAt={selectedQuery.dataUpdatedAt}
              onRetryDetail={() => selectedQuery.refetch()}
              onSelect={setSelectedCashId}
            />
          )}
          {/* Os recolhimentos do caixa aberto no detalhe do historico. */}
          {tab === "history" &&
            deliveryRunsEnabled &&
            token &&
            (selectedCashId ?? history[0]?.cashRegister.id) && (
              <Suspense fallback={null}>
                <CashRegisterRunsSection
                  token={token}
                  cashRegisterId={
                    (selectedCashId ?? history[0]?.cashRegister.id) as string
                  }
                  realtimeActive={realtimeActive}
                />
              </Suspense>
            )}

          <DialogPresence>{dialog?.type === "open" && (
            <OpenCashDialog
              saving={saving}
              onSave={openCash}
              onClose={() => setDialog(null)}
            />
          )}</DialogPresence>
          <DialogPresence>{dialog?.type === "movement" && (
            <CashMovementDialog
              initialType={dialog.movementType}
              saving={saving}
              onSave={createMovement}
              onClose={() => setDialog(null)}
            />
          )}</DialogPresence>
          <DialogPresence>{dialog?.type === "close" && current && (
            <CloseCashDialog
              summary={current}
              saving={saving}
              onSave={closeCash}
              onClose={() => setDialog(null)}
            />
          )}</DialogPresence>
        </RemoteDataBoundary>
      )}

      {/*
        O QUE PRECISA DE VOCE — os quatro avisos num lugar so (08/09/2026).
        =====================================================================
        Os quatro paineis de excecao (orfaos, contas que travam o fechamento,
        dinheiro preso no gateway, carteira) vinham ANTES do caixa: quem abria
        a tela atravessava ate quatro blocos de aviso antes de ver se o caixa
        estava aberto e quanto havia na gaveta. Foi assim que ela foi
        reportada — "mais simples no sentido de entender o que ta acontecendo".

        A ordem passa a ser a da pergunta: primeiro O QUE E (o caixa), depois O
        QUE PRECISA DE VOCE. Nenhum painel saiu e nenhum perdeu conteudo; eles
        ganharam um cabecalho que diz por que estao juntos.

        So na aba do caixa ATUAL. Em "Historico" leem-se caixas fechados e em
        "Turnos" a escala: um aviso sobre o dinheiro de agora no meio deles e
        ruido. "Caixa atual" e a aba que abre por padrao.

        Cada painel some sozinho quando nao tem o que dizer, e por isso o
        cabecalho e condicionado no CSS a existir um irmao depois dele: um
        "O que precisa de voce" sozinho, sem nada embaixo, seria pior que
        cabecalho nenhum.
      */}
      {tab === "current" && (
        <div className="cash-exceptions">
          <header className="cash-exceptions-head">
            <h3>{t("cash.center.exceptionsTitle")}</h3>
            <p>{t("cash.center.exceptionsDesc")}</p>
          </header>
          {/* Pagamentos orfaos: fonte propria, boundary propria. */}
          <CashPanelBoundary
            state={unlinkedState}
            updatedAt={unlinkedPaymentsQuery.dataUpdatedAt}
            surface="cash-unlinked-payments"
            onRetry={() => unlinkedPaymentsQuery.refetch()}
          >
            {(unlinkedPaymentsQuery.data?.count ?? 0) > 0 && (
              <div className="cash-unlinked-warning">
                <Link2Off size={17} />
                <div>
                  <strong>
                    {t("cash.center.unlinkedWarningTitle", {
                      count: unlinkedPaymentsQuery.data?.count ?? 0,
                    })}
                  </strong>
                  <span>
                    {t("cash.center.unlinkedWarningBody", {
                      amount: formatCashMoney(
                        unlinkedPaymentsQuery.data?.amountCents ?? 0,
                      ),
                    })}
                  </span>
                </div>
                {canManage && unlinkedAuthorityKnown && (
                  <button
                    type="button"
                    className="cash-unlinked-review-btn"
                    onClick={() => setReviewOpen(true)}
                  >
                    {t("cash.center.review")}
                  </button>
                )}
              </div>
            )}
          </CashPanelBoundary>

          {/* As contas que travam o fechamento, com o caminho para resolver cada
            uma. Substitui o aviso que dizia "resolva" sem dizer o que. */}
          <CashPanelBoundary
            state={pendingBillsState}
            updatedAt={pendingBillsQuery.dataUpdatedAt}
            surface="cash-pending-bills"
            onRetry={() => pendingBillsQuery.refetch()}
          >
            {pendingBillsQuery.data && pendingBillsQuery.data.count > 0 && (
              <PendingBillsPanel
                bills={pendingBillsQuery.data.bills}
                remainingCents={pendingBillsQuery.data.remainingCents}
                busy={linkingBusy}
                canReceive={canReceiveBill && pendingBillsAuthorityKnown}
                canClose={canCloseBill && pendingBillsAuthorityKnown}
                onLoadBill={(billId) => api.bill(token as string, billId)}
                onSettle={settlePendingBill}
                onCloseBill={(billId) => void closePendingBill(billId)}
                onVoidBill={voidPendingBill}
                onOpenBill={(bill) => {
                  // Mesa aberta vai para o mapa do salao, onde a conta tem contexto
                  // (itens, divisao, desconto). Sem mesa, o pedido vive em Pedidos.
                  window.location.assign(
                    bill.tableId
                      ? dashboardTablePath("floor", bill.tableId)
                      : dashboardSectionPath("orders"),
                  );
                }}
              />
            )}
          </CashPanelBoundary>

          {/* As corridas recolhidas cujo dinheiro espera o caixa (6.4): some
            quando nao ha nenhuma. */}
          {deliveryRunsEnabled && token && (
            <Suspense fallback={null}>
              <DeliveryRunsPendingPanel
                token={token}
                realtimeActive={realtimeActive}
                settleHref={deliverySettleHref}
              />
            </Suspense>
          )}

          {/*
            DINHEIRO PRESO NO GATEWAY, na tela de quem o destrava.
            =====================================================================
            A fila nasceu na aba Gateway dos relatorios, e ali ela e completa. Mas
            Relatorios exige `report.view` e a rota exige `bill.payment.register`
            (`payments.controller.ts`): um operador de caixa com a chave de receber
            dinheiro e sem a de ler relatorio nao alcancaria a fila em lugar
            nenhum — cobranca paga que o dominio recusou registrar e, justamente,
            o defeito que se resolve com o caixa aberto.

            E o MESMO componente, nao uma segunda leitura: duas telas mostrando o
            mesmo dinheiro com codigos diferentes divergem no primeiro conserto.
            `quiet` faz dele um acessorio silencioso aqui — sem permissao ou sem
            nada preso, ele nao ocupa espaco; com falha na leitura, ele fala.
          */}
          <StuckChargesSection token={token} quiet />

          <CashPanelBoundary
            state={walletState}
            updatedAt={walletQuery.dataUpdatedAt}
            surface="cash-wallet"
            onRetry={() => walletQuery.refetch()}
          >
            {walletQuery.data && (
              <CashWalletPanel
                wallet={walletQuery.data}
                busy={linkingBusy}
                canManage={canManage && walletAuthorityKnown}
                canRemoveCash={canWithdraw && walletAuthorityKnown}
                hasOpenRegister={current !== null}
                onSettle={() => void settleWallet()}
                onWithdraw={(entryIds, note) => void withdrawWallet(entryIds, note)}
              />
            )}
          </CashPanelBoundary>
        </div>
      )}

      {/* Turnos: aba propria, fonte propria. A falha do caixa nao apaga o
        turno, e a falha do turno nao apaga o caixa. */}
      {tab === "shifts" && canViewShifts && (
        <RemoteDataBoundary
          state={shiftsState}
          updatedAt={oldestRemoteUpdate(shiftSignals)}
          surface="cash-shifts"
          onRetry={() =>
            Promise.all([currentShiftQuery.refetch(), shiftsQuery.refetch()])
          }
        >
          <ShiftView
            current={currentShift}
            shifts={shifts}
            cashOpen={Boolean(current)}
            canManage={canManageShifts && shiftsAuthorityKnown}
            saving={saving}
            blockers={shiftBlockers}
            onOpen={openShift}
            onClose={closeShift}
          />
        </RemoteDataBoundary>
      )}

      {message && (
        <div className="cash-message" role="status" ref={messageRef} tabIndex={-1}>
          <span>{message}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label={t("cash.center.closeMessage")}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * Boundary de painel ACESSORIO (orfaos, pendencias, carteira).
 *
 * Cada painel responde pela sua fonte: falha/indisponibilidade/stale aparecem
 * com Retry no lugar do proprio painel, em vez de derrubarem a tela inteira.
 * A unica excecao e "initial-loading": um painel que NUNCA carregou nao afirma
 * nada, e empilhar tres caixas de "carregando" acima das abas seria ruido, nao
 * honestidade — o painel principal ja mostra o carregamento da tela. Assim que
 * a primeira resposta chega (ou falha), o estado passa a ser exibido.
 */
function CashPanelBoundary({
  state,
  updatedAt,
  surface,
  onRetry,
  children,
}: {
  state: RemoteDataState;
  updatedAt: number;
  surface: string;
  onRetry: () => Promise<unknown> | unknown;
  children: ReactNode;
}) {
  if (state === "initial-loading") return null;
  return (
    <RemoteDataBoundary
      state={state}
      updatedAt={updatedAt}
      surface={surface}
      onRetry={onRetry}
    >
      {children}
    </RemoteDataBoundary>
  );
}

function CurrentCashView({
  summary,
  currentShift,
  canManage,
  canWithdraw,
  canAdjust,
  onMovement,
  onClose,
}: {
  summary: CashRegisterSummary;
  currentShift: ShiftSummary | null;
  canManage: boolean;
  canWithdraw: boolean;
  canAdjust: boolean;
  onMovement: (type: CashActionType) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <div className="cash-status-bar">
        <div>
          <span className="cash-open-dot" />
          <div>
            <strong>{t("cash.current.open")}</strong>
            <small>
              {t("cash.current.since", {
                date: formatCashDate(t, summary.period.openedAt),
              })}{" "}
              ·{" "}
              {summary.cashRegister.openedByUser?.name ??
                t("cash.common.operatorFallback")}
            </small>
          </div>
        </div>
        <div>
          <span>{t("cash.current.shift")}</span>
          <strong>
            {currentShift?.shift.name ?? t("cash.current.noShift")}
          </strong>
        </div>
      </div>

      <div className="cash-primary-metrics">
        <CashMetric
          icon={<Banknote size={18} />}
          value={formatCashMoney(summary.cash.expectedCashCents)}
          label={t("cash.current.expectedCash")}
          tone="primary"
        />
        <CashMetric
          icon={<CircleDollarSign size={18} />}
          value={formatCashMoney(summary.cash.cashPaymentsCents)}
          label={t("cash.current.cashSales")}
        />
        <CashMetric
          icon={<CreditCard size={18} />}
          value={formatCashMoney(cardReceiptsCents(summary.payments))}
          label={t("cash.current.cards")}
          tone="info"
        />
        <CashMetric
          icon={<Smartphone size={18} />}
          value={formatCashMoney(summary.payments.PIX_EXTERNAL.amountCents)}
          label={t("cash.current.pixExternal")}
          tone="success"
        />
      </div>

      {summary.totals.pendingBillsCount > 0 && (
        <div className="cash-pending-warning">
          <ShieldAlert size={17} />
          <div>
            <strong>
              {t("cash.current.pendingBills", {
                count: summary.totals.pendingBillsCount,
              })}
            </strong>
            <span>{t("cash.current.pendingBillsBody")}</span>
          </div>
        </div>
      )}

      <div className="cash-workspace">
        <section
          className="cash-summary-panel"
          aria-labelledby="cash-composition-title"
        >
          <header>
            <div>
              <span>{t("cash.current.periodKicker")}</span>
              <h3 id="cash-composition-title">
                {t("cash.current.compositionTitle")}
              </h3>
            </div>
            {/* Cada botao atras da SUA chave: quem so confere ve a entrada e
                nao ve sangria, saida nem ajuste — a mesma regra que o
                CashMovementAuthorityGuard aplica na API. */}
            {(canManage || canWithdraw || canAdjust) && (
              <div className="cash-actions">
                {canManage && (
                  <button type="button" onClick={() => onMovement("IN")}>
                    <ArrowDownToLine size={15} />
                    {t("cash.movement.in")}
                  </button>
                )}
                {canWithdraw && (
                  <>
                    <button type="button" onClick={() => onMovement("OUT")}>
                      <ArrowUpFromLine size={15} />
                      {t("cash.movement.out")}
                    </button>
                    <button
                      type="button"
                      onClick={() => onMovement("WITHDRAWAL")}
                    >
                      <Banknote size={15} />
                      {t("cash.movement.withdrawal")}
                    </button>
                  </>
                )}
                {canAdjust && (
                  <button
                    type="button"
                    onClick={() => onMovement("ADJUSTMENT")}
                  >
                    <Scale size={15} />
                    {t("cash.movement.adjustment")}
                  </button>
                )}
              </div>
            )}
          </header>

          <dl className="cash-equation">
            <CashEquationRow
              label={t("cash.equation.opening")}
              value={summary.cash.openingAmountCents}
            />
            <CashEquationRow
              label={t("cash.equation.cashReceived")}
              value={summary.cash.cashPaymentsCents}
              positive
            />
            <CashEquationRow
              label={t("cash.equation.inflows")}
              value={summary.cash.manualInCents}
              positive
            />
            <CashEquationRow
              label={t("cash.equation.outflows")}
              value={summary.cash.manualOutCents}
              negative
            />
            <CashEquationRow
              label={t("cash.equation.withdrawals")}
              value={summary.cash.withdrawalsCents}
              negative
            />
            <CashEquationRow
              label={t("cash.equation.netAdjustments")}
              value={summary.cash.adjustmentsCents}
              signed
            />
            <div className="cash-equation-total">
              <dt>{t("cash.current.expectedCash")}</dt>
              <dd>{formatCashMoney(summary.cash.expectedCashCents)}</dd>
            </div>
          </dl>
        </section>

        <aside className="cash-movements-panel">
          <header>
            <div>
              <span>{t("cash.current.auditKicker")}</span>
              <h3>{t("cash.current.movementsTitle")}</h3>
            </div>
            <strong>{summary.movements.length}</strong>
          </header>
          <CashMovementsList movements={summary.movements} />
          {canManage && (
            <footer>
              <button
                type="button"
                className="cash-close-button"
                disabled={summary.totals.pendingBillsCount > 0}
                onClick={onClose}
              >
                <LockKeyhole size={15} />
                {t("cash.current.closeCash")}
              </button>
            </footer>
          )}
        </aside>
      </div>

      <PaymentSummary summary={summary} />
    </>
  );
}

function NoOpenCash({
  currentShift,
  lastCash,
  canManage,
  onOpen,
}: {
  currentShift: ShiftSummary | null;
  lastCash: CashRegisterSummary | null;
  canManage: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="cash-no-open">
      <section>
        <span className="cash-no-open-icon">
          <Landmark size={25} />
        </span>
        <div>
          <span>{t("cash.noOpen.kicker")}</span>
          <h3>{t("cash.noOpen.title")}</h3>
          <p>{t("cash.noOpen.body")}</p>
        </div>
        {canManage && (
          <button type="button" onClick={onOpen}>
            <Play size={16} />
            {t("cash.noOpen.openCash")}
          </button>
        )}
      </section>
      <aside>
        <div>
          <span>{t("cash.noOpen.currentShift")}</span>
          <strong>
            {currentShift?.shift.name ?? t("cash.noOpen.noShift")}
          </strong>
        </div>
        <div>
          <span>{t("cash.noOpen.lastClose")}</span>
          <strong>
            {lastCash?.period.closedAt
              ? formatCashDate(t, lastCash.period.closedAt)
              : t("cash.noOpen.noClose")}
          </strong>
          {lastCash?.cash.differenceCents != null && (
            <small>
              {t("cash.noOpen.drawerDifference", {
                amount: formatCashMoney(lastCash.cash.differenceCents),
              })}
            </small>
          )}
        </div>
        <p>{t("cash.noOpen.externalNote")}</p>
      </aside>
    </div>
  );
}

function CashHistory({
  history,
  selected,
  selectedId,
  loading,
  detailState,
  detailUpdatedAt,
  onRetryDetail,
  onSelect,
}: {
  history: CashRegisterSummary[];
  selected: CashRegisterSummary | null;
  selectedId: string | null;
  loading: boolean;
  detailState: ReturnType<typeof deriveRemoteDataState>;
  detailUpdatedAt: number;
  onRetryDetail: () => Promise<unknown>;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();

  if (loading) {
    return (
      <CashEmpty
        icon={<RefreshCcw size={22} />}
        title={t("cash.history.loadingTitle")}
        description={t("cash.history.loadingBody")}
      />
    );
  }
  if (history.length === 0) {
    return (
      <CashEmpty
        icon={<FileClock size={22} />}
        title={t("cash.history.emptyTitle")}
        description={t("cash.history.emptyBody")}
      />
    );
  }
  return (
    <div className="cash-history-workspace">
      <section className="cash-history-list">
        <header>
          <strong>{t("cash.history.lastRegisters")}</strong>
          <span>{t("cash.history.periods", { count: history.length })}</span>
        </header>
        {history.map((item) => {
          const cash = item.cashRegister;
          const difference = item.cash.differenceCents;
          return (
            <button
              type="button"
              key={cash.id}
              className={selectedId === cash.id ? "is-selected" : ""}
              onClick={() => onSelect(cash.id)}
            >
              <span>
                <strong>{formatCashDate(t, item.period.openedAt)}</strong>
                <small>
                  {cash.status === "OPEN"
                    ? t("cash.common.open")
                    : t("cash.common.closed")}{" "}
                  ·{" "}
                  {cash.openedByUser?.name ?? t("cash.common.operatorFallback")}
                </small>
              </span>
              <span>
                <strong title={t("cash.receipts.net")}>
                  {formatCashMoney(item.totals.netPaymentsCents ?? item.totals.grossPaymentsCents)}
                </strong>
                <small
                  className={difference && difference < 0 ? "is-negative" : ""}
                >
                  {t("cash.history.diff", {
                    value:
                      difference == null ? "—" : formatCashMoney(difference),
                  })}
                </small>
              </span>
            </button>
          );
        })}
      </section>
      <RemoteDataBoundary
        state={detailState}
        updatedAt={detailUpdatedAt}
        surface="cash-history-detail"
        onRetry={onRetryDetail}
      >
        {selected && <ClosedCashReport summary={selected} />}
      </RemoteDataBoundary>
    </div>
  );
}

function ClosedCashReport({ summary }: { summary: CashRegisterSummary }) {
  const { t } = useTranslation();
  const [copyState, setCopyState] = useState<"copied" | "failed" | null>(null);
  const difference = summary.cash.differenceCents ?? 0;
  const differenceState =
    difference === 0 ? "ok" : difference > 0 ? "over" : "short";
  return (
    <section
      className="cash-report"
      id={`cash-report-${summary.cashRegister.id}`}
    >
      <header>
        <div>
          <span>{t("cash.report.kicker")}</span>
          <h3>{formatCashDate(t, summary.period.openedAt)}</h3>
        </div>
        <div className="cash-report-actions">
          <button
            type="button"
            title={t("cash.report.copyTitle")}
            aria-label={t("cash.report.copyTitle")}
            onClick={() => {
              void copyCashSummary(t, summary).then(
                () => setCopyState("copied"),
                () => setCopyState("failed"),
              );
            }}
          >
            <Copy size={15} />
          </button>
          <button
            type="button"
            title={t("cash.report.printTitle")}
            aria-label={t("cash.report.printTitle")}
            onClick={printCashReport}
          >
            <Printer size={15} />
          </button>
          <span
            className={`cash-report-status is-${summary.cashRegister.status.toLowerCase()}`}
          >
            {summary.cashRegister.status === "OPEN"
              ? t("cash.common.open")
              : t("cash.common.closed")}
          </span>
        </div>
      </header>

      {copyState && <p className="cash-receipts-note" role="status">{t(copyState === "copied" ? "cash.receipts.copied" : "cash.receipts.copyFailed")}</p>}

      <CashReportBlock
        icon={<Banknote size={17} />}
        eyebrow={t("cash.report.conferenceEyebrow")}
        title={t("cash.report.drawerConference")}
      >
        {summary.cashRegister.status === "CLOSED" && <p className="cash-receipts-note">{t("cash.receipts.closedDrawerBasis")}</p>}
        <div className="cash-report-metrics">
          <CashMetric
            value={formatCashMoney(summary.cash.openingAmountCents)}
            label={t("cash.report.openingCash")}
          />
          <CashMetric
            value={formatCashMoney(summary.cash.expectedCashCents)}
            label={t("cash.report.expectedDrawer")}
            tone="primary"
          />
          <CashMetric
            value={
              summary.cash.countedCashCents == null
                ? "—"
                : formatCashMoney(summary.cash.countedCashCents)
            }
            label={t("cash.report.countedDrawer")}
          />
          <CashMetric
            value={
              summary.cash.differenceCents == null
                ? "—"
                : formatCashMoney(summary.cash.differenceCents)
            }
            label={t("cash.report.drawerDifference")}
            tone={
              differenceState === "short"
                ? "danger"
                : differenceState === "over"
                  ? "warning"
                  : "success"
            }
          />
        </div>

        <div className={`cash-report-difference is-${differenceState}`}>
          {differenceState === "ok" ? (
            <CheckCircle2 size={18} />
          ) : (
            <ShieldAlert size={18} />
          )}
          <div>
            <strong>
              {differenceState === "ok"
                ? t("cash.report.drawerChecked")
                : differenceState === "over"
                  ? t("cash.report.surplusOf", {
                      amount: formatCashMoney(difference),
                    })
                  : t("cash.report.shortageOf", {
                      amount: formatCashMoney(Math.abs(difference)),
                    })}
            </strong>
            <span>
              {t("cash.report.closedBy", {
                name:
                  summary.cashRegister.closedByUser?.name ??
                  t("cash.common.operatorFallback"),
                date: formatCashDate(t, summary.period.closedAt),
              })}
            </span>
          </div>
        </div>
      </CashReportBlock>

      <CashReportBlock
        icon={<CreditCard size={17} />}
        eyebrow={t("cash.report.receiptsEyebrow")}
        title={t("cash.report.paymentsTitle")}
      >
        <PaymentSummary summary={summary} embedded />
      </CashReportBlock>

      {summary.reconciliations.length > 0 && (
        <CashReportBlock
          icon={<Scale size={17} />}
          eyebrow={t("cash.report.externalEyebrow")}
          title={t("cash.report.methodConference")}
        >
          <MethodReconciliationTable summary={summary} />
        </CashReportBlock>
      )}

      <CashReportBlock
        icon={<ReceiptText size={17} />}
        eyebrow={t("cash.report.auditEyebrow")}
        title={t("cash.report.drawerMovements")}
      >
        <CashMovementsList movements={summary.movements} />
      </CashReportBlock>
    </section>
  );
}

function CashReportBlock({
  icon,
  eyebrow,
  title,
  children,
}: {
  icon: ReactNode;
  eyebrow: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="cash-report-block">
      <header>
        <span>{icon}</span>
        <div>
          <small>{eyebrow}</small>
          <strong>{title}</strong>
        </div>
      </header>
      {children}
    </section>
  );
}

function MethodReconciliationTable({
  summary,
}: {
  summary: CashRegisterSummary;
}) {
  const { t } = useTranslation();

  return (
    <div className="cash-reconciliation-table">
      <div className="cash-reconciliation-head">
        <span>{t("cash.common.method")}</span>
        <span>{t("cash.common.system")}</span>
        <span>{t("cash.common.confirmed")}</span>
        <span>{t("cash.common.difference")}</span>
      </div>
      {summary.reconciliations.map((item) => (
        <div key={item.id}>
          <strong>{paymentMethodLabel(t, item.method)}</strong>
          <span>{formatCashMoney(item.systemAmountCents)}</span>
          <span>{formatCashMoney(item.confirmedAmountCents)}</span>
          <span
            className={
              item.differenceCents === 0
                ? "is-positive"
                : item.differenceCents < 0
                  ? "is-negative"
                  : "is-warning"
            }
          >
            {formatCashMoney(item.differenceCents)}
          </span>
        </div>
      ))}
    </div>
  );
}

async function copyCashSummary(t: Translator, summary: CashRegisterSummary) {
  await navigator.clipboard.writeText(cashSummaryText(t, summary));
}

function CashMovementsList({ movements }: { movements: CashMovement[] }) {
  const { t } = useTranslation();

  if (movements.length === 0) {
    return (
      <div className="cash-movements-empty">
        <Clock3 size={18} />
        <strong>{t("cash.movements.emptyTitle")}</strong>
        <span>{t("cash.movements.emptyBody")}</span>
      </div>
    );
  }
  return (
    <div className="cash-movements-list">
      {movements.map((movement) => (
        <article key={movement.id}>
          <span
            className={`cash-movement-icon is-${movement.type.toLowerCase()}`}
          >
            <MovementIcon type={movement.type} />
          </span>
          <div>
            <strong>{cashMovementLabel(t, movement.type)}</strong>
            <span>{movement.reason || t("cash.movements.noReason")}</span>
            <small>
              {formatCashDate(t, movement.createdAt)} ·{" "}
              {movement.createdByUser?.name ??
                t("cash.common.operatorFallback")}
            </small>
          </div>
          <strong
            className={
              movement.type === "OUT" ||
              movement.type === "WITHDRAWAL" ||
              movement.amountCents < 0
                ? "is-negative"
                : ""
            }
          >
            {formatCashMoney(Math.abs(movement.amountCents))}
          </strong>
        </article>
      ))}
    </div>
  );
}

/**
 * O QUE FALTA, E A SAIDA — o painel que a recusa do fechamento abre.
 *
 * A recusa do servidor traz um contador por tipo. Mostra-los um a um e o que
 * transforma "resolva antes de encerrar" em uma lista acionavel; e o motivo
 * obrigatorio e o preco de atropelar a guarda, cobrado aqui com o mesmo
 * minimo que a API cobra (`SHIFT_FORCE_REASON_MIN_LENGTH`) para nao gastar
 * uma ida ao servidor so para ouvir "curto demais". Quem decide continua
 * sendo a API: a tela nunca fecha o turno por conta propria.
 *
 * O QUE NAO SE FORCA. Caixa aberto e dinheiro que ninguem contou: o servidor
 * recusa com `SHIFT_CLOSE_CASH_OPEN` e motivo nenhum derruba essa recusa
 * (`forceIsPossible`). Com caixa aberto o painel mostra a lista e diz onde
 * esta a saida — a tela do caixa —, sem oferecer campo de motivo nem botao de
 * forcar. Sugerir que dez caracteres de texto resolvem a gaveta aberta seria
 * pior do que nao ter saida nenhuma.
 *
 * DOIS GESTOS PARA FORCAR, NAO UM. Motivo utilizavel E confirmacao marcada:
 * encerrar o turno congela o relatorio do dia e nao existe reabrir neste
 * dominio, entao o botao nao pode acordar so porque alguem digitou.
 */
function ShiftCloseBlockersPanel({
  blockers,
  saving,
  forceReason,
  motivoServe,
  confirmado,
  onForceReasonChange,
  onConfirmadoChange,
  onForce,
}: {
  blockers: ShiftCloseBlockers;
  saving: boolean;
  forceReason: string;
  motivoServe: boolean;
  /** A caixa de confirmacao marcada — o segundo gesto, alem do motivo. */
  confirmado: boolean;
  onForceReasonChange: (value: string) => void;
  onConfirmadoChange: (value: boolean) => void;
  onForce: () => void;
}) {
  const { t } = useTranslation();
  const reasonId = useId();
  const hintId = useId();
  const confirmId = useId();
  const podeForcar = forceIsPossible(blockers);
  const linhas: string[] = [];
  if (blockers.openCashRegisters > 0) {
    linhas.push(
      t("cash.shift.blockerCashRegisters", {
        count: blockers.openCashRegisters,
      }),
    );
  }
  if (blockers.openTableSessions > 0) {
    linhas.push(
      t("cash.shift.blockerTableSessions", {
        count: blockers.openTableSessions,
      }),
    );
  }
  if (blockers.unsettledBills > 0) {
    linhas.push(
      t("cash.shift.blockerBills", { count: blockers.unsettledBills }),
    );
  }
  if (blockers.pendingKitchenTickets > 0) {
    linhas.push(
      t("cash.shift.blockerTickets", { count: blockers.pendingKitchenTickets }),
    );
  }

  return (
    <section
      className="shift-close-blockers"
      aria-label={t("cash.shift.blockedTitle")}
    >
      <div className="shift-close-blockers-head">
        <ShieldAlert size={16} />
        <strong>{t("cash.shift.blockedTitle")}</strong>
      </div>
      <ul className="shift-close-blockers-list">
        {linhas.map((linha) => (
          <li key={linha}>{linha}</li>
        ))}
      </ul>
      {podeForcar ? (
        <>
          <label className="shift-force-label" htmlFor={reasonId}>
            {t("cash.shift.forceReasonLabel")}
          </label>
          <input
            id={reasonId}
            className="shift-force-input"
            value={forceReason}
            onChange={(event) => onForceReasonChange(event.target.value)}
            placeholder={t("cash.shift.forceReasonPlaceholder")}
            minLength={SHIFT_FORCE_REASON_MIN_LENGTH}
            aria-describedby={hintId}
            aria-invalid={forceReason.length > 0 && !motivoServe}
          />
          <p id={hintId} className="shift-force-hint">
            {motivoServe
              ? t("cash.shift.forceHint")
              : t("cash.shift.forceReasonTooShort", {
                  count: SHIFT_FORCE_REASON_MIN_LENGTH,
                })}
          </p>
          <label className="shift-force-confirm" htmlFor={confirmId}>
            <input
              id={confirmId}
              type="checkbox"
              checked={confirmado}
              onChange={(event) => onConfirmadoChange(event.target.checked)}
            />
            {t("cash.shift.forceConfirm", { count: blockers.total })}
          </label>
          <button
            type="button"
            className="shift-force-button"
            disabled={saving || !motivoServe || !confirmado}
            onClick={onForce}
          >
            <LockKeyhole size={15} />
            {t("cash.shift.forceClose")}
          </button>
        </>
      ) : (
        <p className="shift-force-hint">
          {t("cash.shift.cashNotForceable", {
            count: blockers.openCashRegisters,
          })}
        </p>
      )}
    </section>
  );
}

function ShiftView({
  current,
  shifts,
  cashOpen,
  canManage,
  saving,
  blockers,
  onOpen,
  onClose,
}: {
  current: ShiftSummary | null;
  shifts: ShiftSummary[];
  cashOpen: boolean;
  canManage: boolean;
  saving: boolean;
  /** O que o servidor disse que segura o turno; `null` = nada pendente. */
  blockers: ShiftCloseBlockers | null;
  onOpen: (input: { name?: string; note?: string }) => Promise<boolean>;
  onClose: (input?: {
    force?: boolean;
    forceReason?: string;
  }) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [forceReason, setForceReason] = useState("");
  /** O segundo gesto do fechamento a forca: motivo escrito E confirmado. */
  const [forceConfirmado, setForceConfirmado] = useState(false);
  const motivoServe = forceReasonIsUsable(forceReason);

  if (current) {
    return (
      <div className="shift-view">
        <section className="shift-current">
          <header>
            <span className="shift-current-icon">
              <CalendarClock size={20} />
            </span>
            <div>
              <span>{t("cash.shift.openTitle")}</span>
              <h3>{current.shift.name}</h3>
              <small>
                {formatCashDate(t, current.shift.openedAt)} ·{" "}
                {current.shift.openedByUser?.name ??
                  t("cash.common.operatorFallback")}
              </small>
            </div>
            {canManage && (
              <button
                type="button"
                disabled={saving || cashOpen}
                onClick={() => void onClose()}
              >
                <LockKeyhole size={15} />
                {t("cash.shift.closeShift")}
              </button>
            )}
          </header>
          {cashOpen && (
            <div className="shift-cash-warning">
              <ShieldAlert size={16} />
              {t("cash.shift.closeCashFirst")}
            </div>
          )}
          {canManage && blockers && blockers.total > 0 && (
            <ShiftCloseBlockersPanel
              blockers={blockers}
              saving={saving}
              forceReason={forceReason}
              motivoServe={motivoServe}
              confirmado={forceConfirmado}
              onForceReasonChange={setForceReason}
              onConfirmadoChange={setForceConfirmado}
              onForce={() => {
                void onClose({
                  force: true,
                  forceReason: forceReason.trim(),
                }).then((fechou) => {
                  if (!fechou) return;
                  setForceReason("");
                  setForceConfirmado(false);
                });
              }}
            />
          )}
          <div className="shift-metrics">
            <CashMetric
              value={formatCashMoney(current.totals.grossPaymentsCents)}
              label={t("cash.shift.payments")}
            />
            <CashMetric
              value={current.totals.closedBillsCount}
              label={t("cash.shift.closedBills")}
            />
            <CashMetric
              value={current.totals.ordersCount}
              label={t("cash.shift.orders")}
            />
            <CashMetric
              value={formatCashMoney(current.totals.discountsCents)}
              label={t("cash.shift.discounts")}
            />
          </div>
        </section>
        <ShiftHistory
          shifts={shifts.filter((item) => item.shift.id !== current.shift.id)}
        />
      </div>
    );
  }

  return (
    <div className="shift-view">
      <section className="shift-open-panel">
        <span className="shift-current-icon">
          <CalendarClock size={20} />
        </span>
        <div>
          <span>{t("cash.shift.journeyKicker")}</span>
          <h3>{t("cash.shift.noneOpen")}</h3>
          <p>{t("cash.shift.openHint")}</p>
        </div>
        {canManage && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void onOpen({
                name: name.trim() || undefined,
                note: note.trim() || undefined,
              }).then((saved) => {
                if (saved) {
                  setName("");
                  setNote("");
                }
              });
            }}
          >
            <label>
              {t("cash.shift.name")}
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("cash.shift.namePlaceholder")}
              />
            </label>
            <label>
              {t("cash.shift.note")}
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={t("cash.shift.optional")}
              />
            </label>
            <button type="submit" disabled={saving}>
              <Play size={15} />
              {saving ? t("cash.shift.opening") : t("cash.shift.openShift")}
            </button>
          </form>
        )}
      </section>
      <ShiftHistory shifts={shifts} />
    </div>
  );
}

function ShiftHistory({ shifts }: { shifts: ShiftSummary[] }) {
  const { t } = useTranslation();

  return (
    <section className="shift-history">
      <header>
        <strong>{t("cash.shift.historyTitle")}</strong>
        <span>{shifts.length}</span>
      </header>
      {shifts.length === 0 ? (
        <CashEmpty
          icon={<CalendarClock size={20} />}
          title={t("cash.shift.historyEmptyTitle")}
          description={t("cash.shift.historyEmptyBody")}
        />
      ) : (
        <div>
          {shifts.map((item) => (
            <article key={item.shift.id}>
              <span>
                <strong>{item.shift.name}</strong>
                <small>
                  {t("cash.shift.range", {
                    from: formatCashDate(t, item.shift.openedAt),
                    to: formatCashDate(t, item.shift.closedAt),
                  })}
                </small>
              </span>
              <span>
                <strong>
                  {formatCashMoney(item.totals.grossPaymentsCents)}
                </strong>
                <small>
                  {t("cash.shift.bills", {
                    count: item.totals.closedBillsCount,
                  })}
                </small>
              </span>
              <span>
                <strong>{item.totals.ordersCount}</strong>
                <small>{t("cash.shift.ordersLabel")}</small>
              </span>
              <span
                className={
                  item.totals.cashDifferenceCents < 0 ? "is-negative" : ""
                }
              >
                <strong>
                  {formatCashMoney(item.totals.cashDifferenceCents)}
                </strong>
                <small>{t("cash.shift.differenceLabel")}</small>
              </span>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function CashTabButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={active ? "is-active" : ""}
      onClick={onClick}
    >
      {icon}
      {label}
    </button>
  );
}

function CashMetric({
  icon,
  value,
  label,
  tone = "",
}: {
  icon?: ReactNode;
  value: ReactNode;
  label: string;
  tone?: string;
}) {
  return (
    <div className={tone ? `cash-metric is-${tone}` : "cash-metric"}>
      {icon && <span>{icon}</span>}
      <div>
        <strong>
          {/* Dinheiro ja formatado rola digito a digito a cada venda
              (Movimento Brasa); um no React (esqueleto, aviso) passa direto. */}
          {typeof value === "string" ? <RollingNumber value={value} /> : value}
        </strong>
        <small>{label}</small>
      </div>
    </div>
  );
}

function CashEquationRow({
  label,
  value,
  positive = false,
  negative = false,
  signed = false,
}: {
  label: string;
  value: number;
  positive?: boolean;
  negative?: boolean;
  signed?: boolean;
}) {
  const prefix = negative
    ? "−"
    : positive && value > 0
      ? "+"
      : signed && value > 0
        ? "+"
        : "";
  return (
    <div>
      <dt>{label}</dt>
      <dd
        className={
          negative && value > 0
            ? "is-negative"
            : signed && value < 0
              ? "is-negative"
              : positive && value > 0
                ? "is-positive"
                : ""
        }
      >
        {prefix}
        {formatCashMoney(Math.abs(value))}
      </dd>
    </div>
  );
}

function MovementIcon({ type }: { type: CashMovement["type"] }) {
  if (type === "IN" || type === "OPENING") return <ArrowDownToLine size={14} />;
  if (type === "OUT") return <ArrowUpFromLine size={14} />;
  if (type === "WITHDRAWAL") return <Banknote size={14} />;
  if (type === "ADJUSTMENT") return <Scale size={14} />;
  return <LockKeyhole size={14} />;
}

function printCashReport() {
  const cleanup = () => document.body.classList.remove("printing-cash-report");
  window.addEventListener("afterprint", cleanup, { once: true });
  document.body.classList.add("printing-cash-report");
  window.requestAnimationFrame(() => window.print());
}

function CashEmpty({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="cash-empty">
      {icon}
      <strong>{title}</strong>
      <span>{description}</span>
    </div>
  );
}
