import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  CalendarClock,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  CreditCard,
  FileClock,
  Landmark,
  LockKeyhole,
  Play,
  RefreshCcw,
  Scale,
  ShieldAlert,
  Smartphone,
  WalletCards,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  api,
  type CashMovement,
  type CashRegisterSummary,
  type PaymentMethod,
  type ShiftSummary,
} from "../../lib/api";
import {
  CashMovementDialog,
  CloseCashDialog,
  OpenCashDialog,
  type CashActionType,
} from "./CashDialogs";
import {
  cashMovementLabel,
  formatCashDate,
  formatCashMoney,
  getCashErrorMessage,
  paymentMethodLabel,
} from "./cash.utils";

type CashTab = "current" | "history" | "shifts";
type DialogState =
  | { type: "open" }
  | { type: "movement"; movementType: CashActionType }
  | { type: "close" }
  | null;

const paymentOrder: PaymentMethod[] = [
  "CASH",
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
  "VOUCHER",
  "COURTESY",
  "PENDING",
];

export function CashCenter({
  token,
  canView,
  canManage,
  canViewShifts,
  canManageShifts,
  realtimeActive,
}: {
  token: string | null;
  canView: boolean;
  canManage: boolean;
  canViewShifts: boolean;
  canManageShifts: boolean;
  realtimeActive: boolean;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<CashTab>("current");
  const [selectedCashId, setSelectedCashId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const currentQuery = useQuery({
    queryKey: ["cash-register-current"],
    queryFn: () => api.cashRegisterCurrent(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? false : 15_000,
  });
  const historyQuery = useQuery({
    queryKey: ["cash-registers", "history"],
    queryFn: () => api.cashRegisters(token as string, { page: 1, limit: 20 }),
    enabled: Boolean(token && canView),
  });
  const selectedQuery = useQuery({
    queryKey: ["cash-register-summary", selectedCashId],
    queryFn: () =>
      api.cashRegisterSummary(token as string, selectedCashId as string),
    enabled: Boolean(token && canView && selectedCashId),
  });
  const currentShiftQuery = useQuery({
    queryKey: ["shift-current"],
    queryFn: () => api.shiftCurrent(token as string),
    enabled: Boolean(token && canViewShifts),
  });
  const shiftsQuery = useQuery({
    queryKey: ["shifts"],
    queryFn: () => api.shifts(token as string),
    enabled: Boolean(token && canViewShifts),
  });

  const current = currentQuery.data ?? null;
  const history = historyQuery.data?.data ?? [];
  const currentShift = currentShiftQuery.data ?? null;
  const shifts = shiftsQuery.data ?? [];

  useEffect(() => {
    if (!selectedCashId && history[0]) {
      setSelectedCashId(history[0].cashRegister.id);
    }
  }, [history, selectedCashId]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["cash-register-current"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-registers"] }),
      queryClient.invalidateQueries({ queryKey: ["cash-register-summary"] }),
      queryClient.invalidateQueries({ queryKey: ["shift-current"] }),
      queryClient.invalidateQueries({ queryKey: ["shifts"] }),
      queryClient.invalidateQueries({ queryKey: ["bills"] }),
    ]);
  }

  async function openCash(input: {
    openingAmountCents: number;
    note?: string;
  }) {
    if (!token) return false;
    setSaving(true);
    try {
      await api.openCashRegister(token, input);
      await refresh();
      setDialog(null);
      setTab("current");
      setMessage("Caixa aberto e movimento inicial registrado.");
      return true;
    } catch (error) {
      setMessage(getCashErrorMessage(error));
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
    if (!token || !current) return false;
    setSaving(true);
    try {
      await api.createCashMovement(token, current.cashRegister.id, input);
      await refresh();
      setDialog(null);
      setMessage("Movimentação registrada no caixa.");
      return true;
    } catch (error) {
      setMessage(getCashErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function closeCash(input: { countedCashCents: number; note?: string }) {
    if (!token || !current) return false;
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
      setMessage("Caixa fechado e conferência registrada.");
      return true;
    } catch (error) {
      setMessage(getCashErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function openShift(input: { name?: string; note?: string }) {
    if (!token) return false;
    setSaving(true);
    try {
      await api.openShift(token, input);
      await refresh();
      setMessage("Turno aberto.");
      return true;
    } catch (error) {
      setMessage(getCashErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function closeShift() {
    if (!token || !currentShift) return;
    setSaving(true);
    try {
      await api.closeShift(token, currentShift.shift.id);
      await refresh();
      setMessage("Turno fechado.");
    } catch (error) {
      setMessage(getCashErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  if (!canView) {
    return (
      <section className="cash-access-state">
        <Landmark size={28} />
        <strong>Acesso restrito</strong>
        <span>Seu perfil não pode visualizar o caixa da filial.</span>
      </section>
    );
  }

  return (
    <section className="cash-center">
      <header className="cash-center-header">
        <div>
          <span>Conferência financeira operacional</span>
          <h2>Caixa e turnos</h2>
        </div>
        <div className="cash-header-actions">
          <span
            className={realtimeActive ? "cash-live is-active" : "cash-live"}
          >
            <i />
            {realtimeActive ? "Atualização ao vivo" : "Atualização periódica"}
          </span>
          <button
            type="button"
            title="Atualizar"
            onClick={() => void refresh()}
          >
            <RefreshCcw size={15} />
          </button>
        </div>
      </header>

      <nav className="cash-tabs">
        <CashTabButton
          active={tab === "current"}
          icon={<CircleDollarSign size={16} />}
          label="Caixa atual"
          onClick={() => setTab("current")}
        />
        <CashTabButton
          active={tab === "history"}
          icon={<FileClock size={16} />}
          label="Histórico"
          onClick={() => setTab("history")}
        />
        {canViewShifts && (
          <CashTabButton
            active={tab === "shifts"}
            icon={<CalendarClock size={16} />}
            label="Turnos"
            onClick={() => setTab("shifts")}
          />
        )}
      </nav>

      {tab === "current" &&
        (currentQuery.isLoading ? (
          <CashEmpty
            icon={<RefreshCcw size={22} />}
            title="Carregando caixa..."
            description="Consultando o período financeiro atual."
          />
        ) : current ? (
          <CurrentCashView
            summary={current}
            currentShift={currentShift}
            canManage={canManage}
            onMovement={(movementType) =>
              setDialog({ type: "movement", movementType })
            }
            onClose={() => setDialog({ type: "close" })}
          />
        ) : (
          <NoOpenCash
            currentShift={currentShift}
            canManage={canManage}
            onOpen={() => setDialog({ type: "open" })}
          />
        ))}

      {tab === "history" && (
        <CashHistory
          history={history}
          selected={selectedQuery.data ?? history[0] ?? null}
          selectedId={selectedCashId}
          loading={historyQuery.isLoading}
          onSelect={setSelectedCashId}
        />
      )}

      {tab === "shifts" && canViewShifts && (
        <ShiftView
          current={currentShift}
          shifts={shifts}
          cashOpen={Boolean(current)}
          canManage={canManageShifts}
          saving={saving}
          onOpen={openShift}
          onClose={() => void closeShift()}
        />
      )}

      {dialog?.type === "open" && (
        <OpenCashDialog
          saving={saving}
          onSave={openCash}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === "movement" && (
        <CashMovementDialog
          initialType={dialog.movementType}
          saving={saving}
          onSave={createMovement}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === "close" && current && (
        <CloseCashDialog
          summary={current}
          saving={saving}
          onSave={closeCash}
          onClose={() => setDialog(null)}
        />
      )}

      {message && (
        <div className="cash-message" role="status">
          <span>{message}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label="Fechar mensagem"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </section>
  );
}

function CurrentCashView({
  summary,
  currentShift,
  canManage,
  onMovement,
  onClose,
}: {
  summary: CashRegisterSummary;
  currentShift: ShiftSummary | null;
  canManage: boolean;
  onMovement: (type: CashActionType) => void;
  onClose: () => void;
}) {
  return (
    <>
      <div className="cash-status-bar">
        <div>
          <span className="cash-open-dot" />
          <div>
            <strong>Caixa aberto</strong>
            <small>
              Desde {formatCashDate(summary.period.openedAt)} ·{" "}
              {summary.cashRegister.openedByUser?.name ?? "Operador"}
            </small>
          </div>
        </div>
        <div>
          <span>Turno</span>
          <strong>{currentShift?.shift.name ?? "Sem turno vinculado"}</strong>
        </div>
      </div>

      <div className="cash-primary-metrics">
        <CashMetric
          icon={<Banknote size={18} />}
          value={formatCashMoney(summary.cash.expectedCashCents)}
          label="Dinheiro esperado"
          tone="primary"
        />
        <CashMetric
          icon={<CircleDollarSign size={18} />}
          value={formatCashMoney(summary.cash.cashPaymentsCents)}
          label="Vendas em dinheiro"
        />
        <CashMetric
          icon={<CreditCard size={18} />}
          value={formatCashMoney(
            summary.payments.CREDIT_MACHINE.amountCents +
              summary.payments.DEBIT_MACHINE.amountCents,
          )}
          label="Cartões"
          tone="info"
        />
        <CashMetric
          icon={<Smartphone size={18} />}
          value={formatCashMoney(summary.payments.PIX_EXTERNAL.amountCents)}
          label="Pix externo"
          tone="success"
        />
      </div>

      {summary.totals.pendingBillsCount > 0 && (
        <div className="cash-pending-warning">
          <ShieldAlert size={17} />
          <div>
            <strong>
              {summary.totals.pendingBillsCount} conta(s) em pagamento
            </strong>
            <span>Resolva essas contas antes de fechar o caixa.</span>
          </div>
        </div>
      )}

      <div className="cash-workspace">
        <main className="cash-summary-panel">
          <header>
            <div>
              <span>Conferência do período</span>
              <h3>Composição da gaveta</h3>
            </div>
            {canManage && (
              <div className="cash-actions">
                <button type="button" onClick={() => onMovement("IN")}>
                  <ArrowDownToLine size={15} />
                  Entrada
                </button>
                <button type="button" onClick={() => onMovement("OUT")}>
                  <ArrowUpFromLine size={15} />
                  Saída
                </button>
                <button type="button" onClick={() => onMovement("WITHDRAWAL")}>
                  <Banknote size={15} />
                  Sangria
                </button>
                <button type="button" onClick={() => onMovement("ADJUSTMENT")}>
                  <Scale size={15} />
                  Ajuste
                </button>
              </div>
            )}
          </header>

          <dl className="cash-equation">
            <CashEquationRow
              label="Abertura"
              value={summary.cash.openingAmountCents}
            />
            <CashEquationRow
              label="Dinheiro recebido"
              value={summary.cash.cashPaymentsCents}
              positive
            />
            <CashEquationRow
              label="Entradas"
              value={summary.cash.manualInCents}
              positive
            />
            <CashEquationRow
              label="Saídas"
              value={summary.cash.manualOutCents}
              negative
            />
            <CashEquationRow
              label="Sangrias"
              value={summary.cash.withdrawalsCents}
              negative
            />
            <CashEquationRow
              label="Ajustes líquidos"
              value={summary.cash.adjustmentsCents}
              signed
            />
            <div className="cash-equation-total">
              <dt>Esperado em gaveta</dt>
              <dd>{formatCashMoney(summary.cash.expectedCashCents)}</dd>
            </div>
          </dl>

          <PaymentSummary summary={summary} />
        </main>

        <aside className="cash-movements-panel">
          <header>
            <div>
              <span>Auditoria operacional</span>
              <h3>Movimentos do caixa</h3>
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
                Fechar caixa
              </button>
            </footer>
          )}
        </aside>
      </div>
    </>
  );
}

function NoOpenCash({
  currentShift,
  canManage,
  onOpen,
}: {
  currentShift: ShiftSummary | null;
  canManage: boolean;
  onOpen: () => void;
}) {
  return (
    <div className="cash-no-open">
      <section>
        <span className="cash-no-open-icon">
          <Landmark size={25} />
        </span>
        <div>
          <span>Caixa da filial</span>
          <h3>Nenhum caixa aberto</h3>
          <p>Abra o caixa para iniciar a conferência financeira da operação.</p>
        </div>
        {canManage && (
          <button type="button" onClick={onOpen}>
            <Play size={16} />
            Abrir caixa
          </button>
        )}
      </section>
      <aside>
        <div>
          <span>Turno atual</span>
          <strong>{currentShift?.shift.name ?? "Nenhum turno aberto"}</strong>
        </div>
        <p>
          Pagamentos externos continuam registrados nas contas, mas a
          conferência da gaveta depende de um caixa aberto.
        </p>
      </aside>
    </div>
  );
}

function CashHistory({
  history,
  selected,
  selectedId,
  loading,
  onSelect,
}: {
  history: CashRegisterSummary[];
  selected: CashRegisterSummary | null;
  selectedId: string | null;
  loading: boolean;
  onSelect: (id: string) => void;
}) {
  if (loading) {
    return (
      <CashEmpty
        icon={<RefreshCcw size={22} />}
        title="Carregando histórico..."
        description="Consultando os últimos caixas da filial."
      />
    );
  }
  if (history.length === 0) {
    return (
      <CashEmpty
        icon={<FileClock size={22} />}
        title="Nenhum caixa fechado ainda"
        description="Depois do primeiro fechamento, o relatório aparecerá aqui."
      />
    );
  }
  return (
    <div className="cash-history-workspace">
      <section className="cash-history-list">
        <header>
          <strong>Últimos caixas</strong>
          <span>{history.length} período(s)</span>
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
                <strong>{formatCashDate(item.period.openedAt)}</strong>
                <small>
                  {cash.status === "OPEN" ? "Aberto" : "Fechado"} ·{" "}
                  {cash.openedByUser?.name ?? "Operador"}
                </small>
              </span>
              <span>
                <strong>
                  {formatCashMoney(item.totals.grossPaymentsCents)}
                </strong>
                <small
                  className={difference && difference < 0 ? "is-negative" : ""}
                >
                  Dif. {difference == null ? "—" : formatCashMoney(difference)}
                </small>
              </span>
            </button>
          );
        })}
      </section>
      {selected && <ClosedCashReport summary={selected} />}
    </div>
  );
}

function ClosedCashReport({ summary }: { summary: CashRegisterSummary }) {
  const difference = summary.cash.differenceCents ?? 0;
  const differenceState =
    difference === 0 ? "ok" : difference > 0 ? "over" : "short";
  return (
    <section className="cash-report">
      <header>
        <div>
          <span>Relatório do caixa</span>
          <h3>{formatCashDate(summary.period.openedAt)}</h3>
        </div>
        <span
          className={`cash-report-status is-${summary.cashRegister.status.toLowerCase()}`}
        >
          {summary.cashRegister.status === "OPEN" ? "Aberto" : "Fechado"}
        </span>
      </header>
      <div className="cash-report-metrics">
        <CashMetric
          value={formatCashMoney(summary.cash.openingAmountCents)}
          label="Abertura"
        />
        <CashMetric
          value={formatCashMoney(summary.cash.expectedCashCents)}
          label="Esperado"
          tone="primary"
        />
        <CashMetric
          value={
            summary.cash.countedCashCents == null
              ? "—"
              : formatCashMoney(summary.cash.countedCashCents)
          }
          label="Contado"
        />
        <CashMetric
          value={
            summary.cash.differenceCents == null
              ? "—"
              : formatCashMoney(summary.cash.differenceCents)
          }
          label="Diferença"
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
              ? "Caixa conferido"
              : differenceState === "over"
                ? `Sobra de ${formatCashMoney(difference)}`
                : `Falta de ${formatCashMoney(Math.abs(difference))}`}
          </strong>
          <span>
            Fechado por {summary.cashRegister.closedByUser?.name ?? "Operador"}{" "}
            em {formatCashDate(summary.period.closedAt)}
          </span>
        </div>
      </div>
      <PaymentSummary summary={summary} />
      <CashMovementsList movements={summary.movements} />
    </section>
  );
}

function PaymentSummary({ summary }: { summary: CashRegisterSummary }) {
  return (
    <section className="cash-payment-summary">
      <header>
        <strong>Pagamentos registrados</strong>
        <span>{formatCashMoney(summary.totals.grossPaymentsCents)}</span>
      </header>
      <div>
        {paymentOrder.map((method) => {
          const item = summary.payments[method];
          return (
            <article key={method}>
              <PaymentIcon method={method} />
              <span>
                <strong>{paymentMethodLabel[method]}</strong>
                <small>
                  {item.count} registro{item.count === 1 ? "" : "s"}
                </small>
              </span>
              <strong>{formatCashMoney(item.amountCents)}</strong>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function CashMovementsList({ movements }: { movements: CashMovement[] }) {
  if (movements.length === 0) {
    return (
      <div className="cash-movements-empty">
        <Clock3 size={18} />
        <strong>Nenhum movimento manual</strong>
        <span>Sangrias, entradas e saídas aparecerão aqui.</span>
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
            <strong>{cashMovementLabel[movement.type]}</strong>
            <span>{movement.reason || "Sem motivo informado"}</span>
            <small>
              {formatCashDate(movement.createdAt)} ·{" "}
              {movement.createdByUser?.name ?? "Operador"}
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

function ShiftView({
  current,
  shifts,
  cashOpen,
  canManage,
  saving,
  onOpen,
  onClose,
}: {
  current: ShiftSummary | null;
  shifts: ShiftSummary[];
  cashOpen: boolean;
  canManage: boolean;
  saving: boolean;
  onOpen: (input: { name?: string; note?: string }) => Promise<boolean>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [note, setNote] = useState("");

  if (current) {
    return (
      <div className="shift-view">
        <section className="shift-current">
          <header>
            <span className="shift-current-icon">
              <CalendarClock size={20} />
            </span>
            <div>
              <span>Turno aberto</span>
              <h3>{current.shift.name}</h3>
              <small>
                {formatCashDate(current.shift.openedAt)} ·{" "}
                {current.shift.openedByUser?.name ?? "Operador"}
              </small>
            </div>
            {canManage && (
              <button
                type="button"
                disabled={saving || cashOpen}
                onClick={onClose}
              >
                <LockKeyhole size={15} />
                Fechar turno
              </button>
            )}
          </header>
          {cashOpen && (
            <div className="shift-cash-warning">
              <ShieldAlert size={16} />
              Feche o caixa vinculado antes de encerrar o turno.
            </div>
          )}
          <div className="shift-metrics">
            <CashMetric
              value={formatCashMoney(current.totals.grossPaymentsCents)}
              label="Pagamentos"
            />
            <CashMetric
              value={current.totals.closedBillsCount}
              label="Contas fechadas"
            />
            <CashMetric value={current.totals.ordersCount} label="Pedidos" />
            <CashMetric
              value={formatCashMoney(current.totals.discountsCents)}
              label="Descontos"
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
          <span>Jornada operacional</span>
          <h3>Nenhum turno aberto</h3>
          <p>Abra um turno para agrupar caixa, contas e pedidos do período.</p>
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
              Nome do turno
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Ex.: Almoço"
              />
            </label>
            <label>
              Observação
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Opcional"
              />
            </label>
            <button type="submit" disabled={saving}>
              <Play size={15} />
              {saving ? "Abrindo..." : "Abrir turno"}
            </button>
          </form>
        )}
      </section>
      <ShiftHistory shifts={shifts} />
    </div>
  );
}

function ShiftHistory({ shifts }: { shifts: ShiftSummary[] }) {
  return (
    <section className="shift-history">
      <header>
        <strong>Histórico de turnos</strong>
        <span>{shifts.length}</span>
      </header>
      {shifts.length === 0 ? (
        <CashEmpty
          icon={<CalendarClock size={20} />}
          title="Nenhum turno fechado"
          description="Os períodos concluídos aparecerão aqui."
        />
      ) : (
        <div>
          {shifts.map((item) => (
            <article key={item.shift.id}>
              <span>
                <strong>{item.shift.name}</strong>
                <small>
                  {formatCashDate(item.shift.openedAt)} até{" "}
                  {formatCashDate(item.shift.closedAt)}
                </small>
              </span>
              <span>
                <strong>
                  {formatCashMoney(item.totals.grossPaymentsCents)}
                </strong>
                <small>{item.totals.closedBillsCount} conta(s)</small>
              </span>
              <span>
                <strong>{item.totals.ordersCount}</strong>
                <small>pedidos</small>
              </span>
              <span
                className={
                  item.totals.cashDifferenceCents < 0 ? "is-negative" : ""
                }
              >
                <strong>
                  {formatCashMoney(item.totals.cashDifferenceCents)}
                </strong>
                <small>diferença</small>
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
        <strong>{value}</strong>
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

function PaymentIcon({ method }: { method: PaymentMethod }) {
  if (method === "CASH") return <Banknote size={15} />;
  if (method === "PIX_EXTERNAL") return <Smartphone size={15} />;
  if (method === "CREDIT_MACHINE" || method === "DEBIT_MACHINE")
    return <CreditCard size={15} />;
  return <WalletCards size={15} />;
}

function MovementIcon({ type }: { type: CashMovement["type"] }) {
  if (type === "IN" || type === "OPENING") return <ArrowDownToLine size={14} />;
  if (type === "OUT") return <ArrowUpFromLine size={14} />;
  if (type === "WITHDRAWAL") return <Banknote size={14} />;
  if (type === "ADJUSTMENT") return <Scale size={14} />;
  return <LockKeyhole size={14} />;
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
