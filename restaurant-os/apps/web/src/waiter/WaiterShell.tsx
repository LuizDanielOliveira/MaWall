import { DialogPresence, DialogSurface } from "../ui/dialog-presence";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  CloudOff,
  LayoutGrid,
  LogOut,
  RefreshCw,
  UserRound,
  Vibrate,
  VibrateOff,
  Wifi,
  X,
} from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../auth/use-auth";
import { retryableLazyComponent } from "../lib/retryable-lazy";
import { haptic, hapticsEnabled, setHapticsEnabled } from "../lib/haptics";
import { watchKeyboardInset } from "../lib/keyboard-inset";
import { useRealtime } from "../realtime/use-realtime";
import { StandaloneHelpEntry } from "../components/help/StandaloneHelpEntry";
import {
  clearDroppedCount,
  flushOfflineQueue,
  offlineQueueScopeFor,
  offlineQueueSnapshot,
  orphanOfflineQueues,
  registerOfflineFlushToken,
  useOfflineQueue,
} from "./offline-queue";
import { useWaiterDemo } from "./waiter-demo-data";
import {
  isWaiterOnly,
  prioritiesFromTables,
  useWaiterClock,
  useWaiterTables,
} from "./waiter-data";

/**
 * "Meus dados" TAMBEM aqui, e nao so no painel.
 *
 * O garcom e a pessoa cujo direito de titular corria mais risco de existir so
 * no papel: a rota do servidor pede `system.access` — o piso que todo cargo
 * tem —, mas quem trabalha por este app nunca abre o menu da conta do painel.
 * Sem este botao, a porta ficaria aberta para quem menos precisa dela.
 *
 * Sob demanda, como no painel: o chunk do garcom e o segundo maior do produto e
 * a tela abre uma vez na vida.
 */
const MyPersonalDataModal = retryableLazyComponent(
  () => import("../components/privacy/MyPersonalDataModal"),
);

type ConnectionState =
  | "synced"
  | "syncing"
  | "pending"
  | "offline"
  | "degraded"
  | "conflict"
  | "failed"
  /** O aparelho recusa gravar: nem pendencia nem falha, e um defeito local. */
  | "blocked";

type LogoutGuard = "idle" | "flushing" | "confirm";

export function WaiterShell() {
  const { t } = useTranslation();
  const { user, logout, token } = useAuth();
  const { demoMode, enterDemo, exitDemo } = useWaiterDemo();
  const realtime = useRealtime();
  const { data: tables } = useWaiterTables();
  const offlineScope = useMemo(() => offlineQueueScopeFor(user), [user]);
  const offline = useOfflineQueue(offlineScope);
  const browserOnline = useBrowserOnlineStatus();
  const location = useLocation();
  const previousAppliedRef = useRef(offline.appliedCount);
  const [syncConfirmation, setSyncConfirmation] = useState<number | null>(null);

  // `blocked` vem ANTES de tudo que fala de rede: um aparelho que nao grava
  // nao tem pendencia nem falha de sincronizacao, tem defeito local. Cair em
  // `pending` deixava a faixa "N aguardam confirmacao" eterna sobre acoes que
  // o servidor JA aplicou — e o garcom relancava tudo na mao, em dobro.
  const connectivityState: ConnectionState = offline.storageBlocked
    ? "blocked"
    : !browserOnline
      ? "offline"
      : offline.conflictCount > 0
        ? "conflict"
        : offline.droppedCount > 0
          ? "failed"
          : offline.flushing || realtime.connecting
            ? "syncing"
            : offline.pending.length > 0
              ? "pending"
              : !realtime.connected
                ? "degraded"
                : "synced";

  const connectionLabel =
    connectivityState === "offline"
      ? offline.pending.length > 0
        ? t("waiter.offline.offlinePending", {
            count: offline.pending.length,
          })
        : t("waiter.offline.offline")
      : connectivityState === "syncing"
        ? t("waiter.offline.syncing")
        : connectivityState === "pending"
          ? t("waiter.offline.pending", {
              count: offline.pending.length,
            })
          : connectivityState === "blocked"
            ? t("waiter.shell.storageBlocked")
            : connectivityState === "conflict"
              ? t("waiter.shell.syncConflict")
              : connectivityState === "failed"
                ? t("waiter.shell.syncFailed")
                : connectivityState === "degraded"
                  ? t("waiter.shell.reconnecting")
                  : t("waiter.shell.online");

  const ownOnly = isWaiterOnly(user);
  const now = useWaiterClock();
  const priorities = useMemo(
    () =>
      prioritiesFromTables(
        tables ?? [],
        user?.id,
        ownOnly,
        user?.permissions,
        now,
      ),
    [tables, user?.id, user?.permissions, ownOnly, now],
  );
  const priorityCount = priorities.length;

  useEffect(() => {
    registerOfflineFlushToken(token ?? null, offlineScope);
    if (token && offlineScope && browserOnline && offline.pending.length > 0) {
      void flushOfflineQueue(token, offlineScope);
    }
    return () => registerOfflineFlushToken(null, null);
  }, [token, offlineScope, browserOnline, offline.pending.length]);

  useEffect(() => {
    const applied = offline.appliedCount - previousAppliedRef.current;
    previousAppliedRef.current = offline.appliedCount;
    if (applied > 0 && browserOnline) {
      setSyncConfirmation((current) => (current ?? 0) + applied);
      const timer = window.setTimeout(() => setSyncConfirmation(null), 2_400);
      return () => window.clearTimeout(timer);
    }
  }, [browserOnline, offline.appliedCount]);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    const main = document.querySelector<HTMLElement>(".wt-main");
    if (main) main.scrollTop = 0;
  }, [location.pathname]);

  // Montado uma vez para o app inteiro: enquanto o teclado virtual estiver
  // aberto, `--wt-keyboard-inset` levanta as barras fixas (carrinho, acoes,
  // navegacao) e as folhas de baixo para cima. Sem isso o CTA fica ATRAS do
  // teclado no iOS, que nao implementa `interactive-widget`.
  useEffect(() => watchKeyboardInset(), []);

  const retryConnection = () => {
    if (!browserOnline) return;
    if (offline.pending.length > 0 && token && offlineScope) {
      void flushOfflineQueue(token, offlineScope);
    }
    if (!realtime.connected) realtime.reconnect();
  };

  const [logoutGuard, setLogoutGuard] = useState<LogoutGuard>("idle");
  const [personalDataOpen, setPersonalDataOpen] = useState(false);
  const pendingByLabel = useMemo(() => {
    const totals = new Map<string, number>();
    for (const entry of offline.pending) {
      totals.set(entry.labelKey, (totals.get(entry.labelKey) ?? 0) + 1);
    }
    return [...totals.entries()];
  }, [offline.pending]);

  /**
   * Sair com fila pendente NAO pode ser silencioso.
   *
   * O `logout` nao limpa o localStorage, entao a fila sobrevive — mas escopada
   * no usuario que saiu. Quem entra depois calcula outro escopo e ve 0
   * pendentes: os itens do cliente ficam invisiveis para o restaurante inteiro.
   *
   * O flush e AGUARDADO antes do logout, nunca disparado em paralelo: a
   * passada nao reconsulta o contexto dentro do laco, entao ela continuaria
   * depois de o cookie ser limpo. (401 hoje mantem o item na fila em vez de
   * dead-letterar, mas correr contra o logout ainda produziria uma passada
   * inutil e um estado que a tela nao consegue explicar.)
   */
  const handleLogout = async () => {
    if (offline.pending.length === 0) {
      logout();
      return;
    }
    if (browserOnline && token && offlineScope) {
      setLogoutGuard("flushing");
      try {
        await flushOfflineQueue(token, offlineScope);
      } catch {
        // Rede caiu no meio: a decisao continua sendo do snapshot real.
      }
    }
    // Snapshot RELIDO: o valor do render que abriu o menu ja envelheceu.
    if (offlineQueueSnapshot(offlineScope).pending.length === 0) {
      setLogoutGuard("idle");
      logout();
      return;
    }
    setLogoutGuard("confirm");
  };

  // Filas de OUTROS operadores neste mesmo aparelho e filial. Read-only por
  // construcao: drenar a fila alheia sob a sessao atual executaria o trabalho
  // de um sob a identidade de outro. O aviso serve para CHAMAR aquele operador.
  const orphans = useMemo(
    () => orphanOfflineQueues(offlineScope),
    // A fila alheia so muda quando aquele operador loga; recalcular junto com
    // a propria pendencia e barato e mantem o aviso vivo apos um logout local.
    [offlineScope, offline.pending.length],
  );

  const connectionIcon =
    connectivityState === "synced" ? (
      <Wifi size={15} />
    ) : connectivityState === "offline" ? (
      <CloudOff size={15} />
    ) : connectivityState === "failed" || connectivityState === "conflict" ? (
      <AlertTriangle size={15} />
    ) : (
      <RefreshCw size={15} />
    );

  return (
    <div className="wt-app" data-ui-version="2">
      <header className="wt-header wt-mobile-header">
        <div className="wt-brand" aria-label={t("waiter.shell.brandAria")}>
          <NexMesaLogo />
          <div>
            <strong>Restaurant OS</strong>
            <span>{t("waiter.shell.mode")}</span>
          </div>
        </div>

        <div className="wt-header-actions">
          <StandaloneHelpEntry audience="waiter" compact />
          {/* Volatil como o aviso la embaixo: o selo troca de estado sozinho
              (`is-syncing` <-> `is-degraded`) sem ninguem tocar em nada. */}
          <button
            type="button"
            data-visual-volatile="true"
            className={`wt-connection-control wt-offline-badge is-${connectivityState}`}
            onClick={retryConnection}
            disabled={
              connectivityState === "synced" ||
              connectivityState === "offline" ||
              connectivityState === "failed" ||
              connectivityState === "conflict" ||
              // Nada a re-tentar: o problema e o armazenamento do aparelho.
              connectivityState === "blocked"
            }
            aria-label={connectionLabel}
            title={connectionLabel}
          >
            <span className="wt-connection-dot" aria-hidden="true" />
            {connectivityState !== "synced" && connectionIcon}
            <span className="wt-connection-label">{connectionLabel}</span>
          </button>

          <details className="wt-profile-menu">
            <summary aria-label={t("waiter.shell.profileMenu")}>
              <UserRound size={18} />
              <ChevronDown size={13} aria-hidden="true" />
            </summary>
            <div className="wt-profile-popover">
              <div className="wt-profile-identity">
                <strong>
                  {user?.name ?? t("waiter.shell.waiterFallback")}
                </strong>
                <span>{user?.email}</span>
              </div>
              <HapticsToggle />
              {/* Sem guarda de permissao: a rota exige `system.access`, e
                  condicionar um direito do titular a qualquer privilegio a mais
                  seria fechar a porta que o servidor abriu. */}
              <button
                type="button"
                onClick={(event) => {
                  // O popover e um `<details>` nao controlado: sem isto, fechar
                  // o modal devolve a tela com o menu ainda aberto por cima do
                  // salao.
                  event.currentTarget
                    .closest("details")
                    ?.removeAttribute("open");
                  setPersonalDataOpen(true);
                }}
              >
                <UserRound size={17} />
                {t("shell.user.personalData")}
              </button>
              {import.meta.env.DEV && !demoMode && (
                <button type="button" onClick={enterDemo}>
                  <CheckCircle2 size={17} />
                  {t("waiter.demo.enter")}
                </button>
              )}
              {demoMode && (
                <button type="button" onClick={exitDemo}>
                  <X size={17} />
                  {t("waiter.demo.exit")}
                </button>
              )}
              <button
                type="button"
                disabled={logoutGuard === "flushing"}
                onClick={() => void handleLogout()}
              >
                <LogOut size={17} />
                {logoutGuard === "flushing"
                  ? t("waiter.shell.logoutFlushing")
                  : t("waiter.shell.logout")}
              </button>
            </div>
          </details>
        </div>
      </header>

      <DialogPresence>{personalDataOpen && token && (
        <Suspense fallback={null}>
          <MyPersonalDataModal
            token={token}
            onClose={() => setPersonalDataOpen(false)}
          />
        </Suspense>
      )}</DialogPresence>

      {demoMode && (
        <div className="wt-demo-banner" role="status">
          <span>
            <strong>{t("waiter.demo.bannerTitle")}</strong>
            {t("waiter.demo.bannerBody")}
          </span>
          <button type="button" onClick={exitDemo}>
            {t("waiter.demo.exit")}
          </button>
        </div>
      )}

      {connectivityState !== "synced" && (
        <ConnectionNotice
          state={connectivityState}
          pending={offline.pending.length}
          dropped={offline.droppedCount}
          // Item a item, e nao so o total: "2 acoes nao foram aplicadas" nao
          // diz ao garcom QUAL prato ficou de fora da comanda que ja subiu.
          droppedItems={offline.dropped
            .filter((entry) => entry.reason === "server_rejected")
            .map((entry) => entry.summary ?? t(entry.labelKey))}
          conflicts={offline.conflictCount}
          stale={offline.staleCount}
          onRetry={retryConnection}
          onAcknowledge={() => offlineScope && clearDroppedCount(offlineScope)}
        />
      )}

      {orphans.items > 0 && (
        <div className="wt-connection-notice is-conflict" role="alert">
          <AlertTriangle size={17} />
          <span>
            {t("waiter.shell.orphanQueueBody", {
              count: orphans.items,
              operators: orphans.operators,
            })}
          </span>
        </div>
      )}

      {syncConfirmation !== null && (
        <div className="wt-sync-confirmation" role="status" aria-live="polite">
          <CheckCircle2 size={16} />
          {t("waiter.shell.actionsSynced", {
            count: syncConfirmation,
          })}
        </div>
      )}

      <main className="wt-main" id="waiter-main">
        <Outlet />
      </main>

      <DialogPresence>{logoutGuard === "confirm" && (
        <div className="wt-sheet-backdrop">
          <DialogSurface as="div"
            className="wt-sheet wt-sheet-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="wt-logout-guard-title"
          >
            <div className="wt-sheet-body">
              <strong id="wt-logout-guard-title">
                {t("waiter.shell.logoutPendingTitle")}
              </strong>
              <p>
                {t("waiter.shell.logoutPendingBody", {
                  count: offline.pending.length,
                })}
              </p>
              <ul className="wt-logout-guard-list">
                {pendingByLabel.map(([labelKey, count]) => (
                  <li key={labelKey}>
                    {t(labelKey)} · {count}
                  </li>
                ))}
              </ul>
              {/* A verdade operacional que ate agora so existia no comentario
                  do kernel. Prometer a MESA seria mentira: o item guarda o
                  path com orderId, e offline o nome da mesa pode nem estar em
                  cache. Contagem e rotulo sao o maximo honesto. */}
              <p>{t("waiter.shell.logoutPendingWarning")}</p>
            </div>
            <div className="wt-sheet-foot">
              <button
                type="button"
                className="wt-link-danger"
                onClick={() => {
                  setLogoutGuard("idle");
                  logout();
                }}
              >
                {t("waiter.shell.logoutAnyway")}
              </button>
              <button
                type="button"
                className="wt-btn wt-btn-primary"
                onClick={() => setLogoutGuard("idle")}
              >
                {t("waiter.shell.logoutStay")}
              </button>
            </div>
          </DialogSurface>
        </div>
      )}</DialogPresence>

      <nav className="wt-bottomnav" aria-label={t("waiter.shell.mainNavAria")}>
        <NavLink
          to="/tables"
          className={({ isActive }) => `wt-tab${isActive ? " active" : ""}`}
        >
          <LayoutGrid size={22} />
          <span>{t("waiter.shell.tables")}</span>
        </NavLink>
        <NavLink
          to="/orders"
          className={({ isActive }) => `wt-tab${isActive ? " active" : ""}`}
        >
          <AlertTriangle size={22} />
          <span>{t("waiter.shell.priorities")}</span>
          {priorityCount > 0 && (
            <b aria-label={String(priorityCount)}>
              {Math.min(priorityCount, 99)}
            </b>
          )}
        </NavLink>
      </nav>
    </div>
  );
}

function ConnectionNotice({
  state,
  pending,
  dropped,
  droppedItems,
  conflicts,
  stale,
  onRetry,
  onAcknowledge,
}: {
  state: ConnectionState;
  pending: number;
  dropped: number;
  /** Resumos legiveis das acoes que o servidor RECUSOU (sem corpo nem IDs). */
  droppedItems: string[];
  conflicts: number;
  stale: number;
  onRetry: () => void;
  onAcknowledge: () => void;
}) {
  const { t } = useTranslation();
  const canRetry = state === "pending" || state === "degraded";
  const body =
    state === "blocked"
      ? t("waiter.shell.storageBlockedBody")
      : state === "offline"
        ? t("waiter.shell.offlineBody")
        : state === "conflict"
          ? t("waiter.shell.conflictBody", {
              count: conflicts,
            })
          : state === "failed"
            ? // Acao ANTIGA e acao RECUSADA nao sao a mesma noticia: uma foi
              // retirada por idade e pode ser refeita agora; a outra o servidor
              // negou. Dizer "nao foi aplicada" para as duas apaga a diferenca
              // que decide o que o garcom faz em seguida.
              stale > 0 && stale === dropped
              ? t("waiter.shell.staleBody", { count: stale })
              : t("waiter.shell.failedBody", {
                  count: dropped,
                })
            : state === "pending"
              ? t("waiter.shell.pendingBody", {
                  count: pending,
                })
              : state === "degraded"
                ? t("waiter.shell.realtimeBody")
                : t("waiter.shell.syncingBody");

  return (
    // Volatil pelo mesmo motivo do selo do shell: o estado de conexao troca
    // sozinho, e com ele o texto, o tom e o botao de repetir. Marcar aqui tira
    // esta faixa da evidencia de regressao visual sem tirar nada da tela.
    <div
      className={`wt-connection-notice is-${state}`}
      data-visual-volatile="true"
      role={
        state === "failed" || state === "conflict" || state === "blocked"
          ? "alert"
          : "status"
      }
    >
      {state === "offline" ? (
        <CloudOff size={17} />
      ) : state === "failed" || state === "conflict" || state === "blocked" ? (
        <AlertTriangle size={17} />
      ) : (
        <RefreshCw size={17} />
      )}
      <span>
        {body}
        {(state === "failed" || state === "conflict") &&
          droppedItems.length > 0 && (
            <ul className="wt-connection-notice-items">
              {droppedItems.slice(0, 8).map((item, index) => (
                <li key={`${index}-${item}`}>
                  {t("waiter.shell.rejectedItem", { item })}
                </li>
              ))}
            </ul>
          )}
      </span>
      {canRetry && (
        <button type="button" onClick={onRetry}>
          {t("waiter.shell.retry")}
        </button>
      )}
      {(state === "failed" || state === "conflict") && (
        <button
          type="button"
          onClick={onAcknowledge}
          aria-label={t("waiter.offline.droppedAria", { count: dropped })}
        >
          {t("waiter.shell.dismiss")}
        </button>
      )}
    </div>
  );
}

function useBrowserOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const markOnline = () => setOnline(true);
    const markOffline = () => setOnline(false);
    window.addEventListener("online", markOnline);
    window.addEventListener("offline", markOffline);
    return () => {
      window.removeEventListener("online", markOnline);
      window.removeEventListener("offline", markOffline);
    };
  }, []);

  return online;
}

function HapticsToggle() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(hapticsEnabled);

  const toggle = () => {
    const next = !enabled;
    setHapticsEnabled(next);
    setEnabled(next);
    if (next) haptic("confirm");
  };

  return (
    <button type="button" aria-pressed={enabled} onClick={toggle}>
      {enabled ? <Vibrate size={17} /> : <VibrateOff size={17} />}
      <span>
        {t("waiter.haptics.label")} ·{" "}
        {enabled
          ? t("waiter.haptics.feedbackOn")
          : t("waiter.haptics.feedbackOff")}
      </span>
    </button>
  );
}

function NexMesaLogo() {
  return (
    <span className="wt-logo" aria-hidden="true">
      R
    </span>
  );
}
