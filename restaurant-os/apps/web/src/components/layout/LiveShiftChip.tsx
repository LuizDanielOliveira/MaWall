import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  DoorClosed,
  DoorOpen,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { trapTabKey } from "../../lib/focus-trap";
import { formatElapsed, formatTime, minutesSince } from "../../ui/formatters";
import "./live-shift-chip.css";

export type LiveConnectionState =
  "connected" | "syncing" | "degraded" | "offline" | "error";

/** Intl com fallback: locale inválido nunca derruba a topbar. */
function makeFormatter(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(locale, options);
  } catch {
    return new Intl.DateTimeFormat(undefined, options);
  }
}

function safeFormat(
  formatter: Intl.DateTimeFormat,
  iso: string | null | undefined,
): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return formatter.format(date);
}

/**
 * Chip da topbar que apresenta, sem misturar os conceitos, o estado da
 * sincronização e o estado do turno. O ponto sempre representa conectividade;
 * a segunda linha sempre representa o turno operacional.
 * Substitui o chip estático de turno e o botão "Atualizar" permanentes.
 */
export function LiveShiftChip(props: {
  token: string | null;
  canViewShift: boolean;
  canCloseShift: boolean;
  connection: LiveConnectionState;
  lastEventAt: string | null;
  transport: string | null;
  disconnectReason: string | null;
  onSyncNow: () => Promise<void> | void;
  onReconnect: () => void;
  onViewActivity: () => void;
  onGoToCash: () => void;
}): JSX.Element {
  const {
    token,
    canViewShift,
    canCloseShift,
    connection,
    lastEventAt,
    transport,
    disconnectReason,
    onSyncNow,
    onReconnect,
    onViewActivity,
    onGoToCash,
  } = props;
  const { t, i18n } = useTranslation();

  const [open, setOpen] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  // tick reinicia a animação quando eventos chegam em sequência; active
  // é removido no onAnimationEnd — nunca vira loop.
  const [wave, setWave] = useState({ tick: 0, active: false });
  const [, setMinuteTick] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const prevEventRef = useRef<string | null>(lastEventAt);
  const popoverId = useId();
  const titleId = useId();

  // queryKey EXATA "shift-current": o roteador realtime já a invalida a cada
  // evento relevante — nenhum refetchInterval aqui.
  const shiftQuery = useQuery({
    queryKey: ["shift-current"],
    queryFn: () => api.shiftCurrent(token as string),
    enabled: Boolean(token && canViewShift),
    // Sem tempestade de retry se a permissão faltar — o realtime reinvalida.
    retry: false,
  });

  // Cache compartilhado com o dashboard/caixa (mesma queryKey, também
  // invalidada pelo realtime). Se o usuário não tiver cash_register.view a
  // chamada falha — o erro apenas omite a linha "Caixa" (sem inventar dado).
  const cashQuery = useQuery({
    queryKey: ["cash-register-current"],
    queryFn: () => api.cashRegisterCurrent(token as string),
    enabled: Boolean(token && canViewShift),
    retry: false,
  });

  const summary = shiftQuery.data ?? null;
  const shift = summary?.shift ?? null;
  const hasOpenShift = Boolean(shift && shift.status === "OPEN");
  const shiftKnown = shiftQuery.isSuccess;

  // NEW_EVENT: uma onda única quando lastEventAt MUDA com conexão ativa.
  useEffect(() => {
    if (lastEventAt === prevEventRef.current) return;
    prevEventRef.current = lastEventAt;
    if (!lastEventAt || connection !== "connected") return;
    setWave((prev) => ({ tick: prev.tick + 1, active: true }));
  }, [lastEventAt, connection]);

  // Duração corrida do turno: re-render por minuto só enquanto o popover
  // está aberto com turno em andamento.
  useEffect(() => {
    if (!open || !hasOpenShift) return;
    const id = window.setInterval(() => setMinuteTick((v) => v + 1), 60_000);
    return () => window.clearInterval(id);
  }, [open, hasOpenShift]);

  // Fecha por Esc (devolvendo o foco ao chip) e por clique fora.
  useEffect(() => {
    if (!open) return;
    function onMouseDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) dialogRef.current?.focus({ preventScroll: true });
  }, [open]);

  const shortDateFormatter = useMemo(
    () =>
      makeFormatter(i18n.language, {
        weekday: "short",
        day: "numeric",
        month: "short",
      }),
    [i18n.language],
  );
  const clockFormatter = useMemo(
    () =>
      makeFormatter(i18n.language, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
    [i18n.language],
  );

  const stateLabel = {
    connected: t("shell.live.stateConnected", {
      defaultValue: "Sincronizado",
    }),
    syncing: t("shell.live.stateSyncing", { defaultValue: "Sincronizando" }),
    degraded: t("shell.live.stateDegraded", {
      defaultValue: "Sincronização instável",
    }),
    offline: t("shell.live.stateOffline", { defaultValue: "Offline" }),
    error: t("shell.live.stateError", {
      defaultValue: "Falha na sincronização",
    }),
  }[connection];

  const shiftLine =
    hasOpenShift && shift
      ? `${t("shell.live.shiftCurrent", { defaultValue: "Turno atual" })} · ${safeFormat(shortDateFormatter, shift.openedAt)}`
      : shiftKnown
        ? t("shell.live.shiftClosed", { defaultValue: "Turno fechado" })
        : "—";

  const openedByName = shift?.openedByUser?.name?.trim() || null;
  const openRegistersCount = summary
    ? summary.cashRegisters.filter((register) => register.status === "OPEN")
        .length
    : 0;

  // "Caixa aberto/fechado" só quando a API respondeu de verdade.
  const cashStatusLabel = cashQuery.isSuccess
    ? cashQuery.data && cashQuery.data.cashRegister.status === "OPEN"
      ? t("shell.live.cashOpen", { defaultValue: "Caixa aberto" })
      : t("shell.live.cashClosed", { defaultValue: "Caixa fechado" })
    : null;

  const isDown = connection === "offline" || connection === "error";
  const chipTitle = `${stateLabel} · ${shiftLine}`;

  async function handleSyncNow() {
    if (syncBusy) return;
    setSyncBusy(true);
    try {
      await onSyncNow();
    } finally {
      setSyncBusy(false);
    }
  }

  function closePopover(restoreFocus: boolean) {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  }

  // `data-visual-volatile` porque este pedaco E volatil: o rotulo de conexao
  // muda sozinho ("Sincronizando" -> "Offline") e leva a largura do selo junto,
  // empurrando o resto da barra. A auditoria de regressao visual precisa saber
  // disso, senao ela cobra uma geometria que ninguem controla — e reprova rotas
  // que ninguem alterou, diferente a cada execucao.
  return (
    <div className="lsc-root" ref={rootRef} data-visual-volatile="true">
      <button
        type="button"
        ref={triggerRef}
        className="lsc-chip"
        data-state={connection}
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={chipTitle}
        title={chipTitle}
      >
        <span className="lsc-dot-wrap" aria-hidden="true">
          <span
            key={wave.tick}
            className={wave.active ? "lsc-dot is-wave" : "lsc-dot"}
            onAnimationEnd={() =>
              setWave((prev) => ({ ...prev, active: false }))
            }
          />
        </span>
        <span className="lsc-copy">
          <span className="lsc-state">{stateLabel}</span>
          <small className="lsc-shift">{shiftLine}</small>
        </span>
      </button>

      {open && (
        <div
          id={popoverId}
          ref={dialogRef}
          className="lsc-popover"
          role="dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
          onKeyDown={trapTabKey}
        >
          <header className="lsc-pop-head">
            <strong id={titleId}>
              {t("shell.live.popoverTitle", {
                defaultValue: "Sincronização e turno",
              })}
            </strong>
            <button
              type="button"
              className="lsc-pop-close"
              aria-label={t("shell.live.closeAria", { defaultValue: "Fechar" })}
              onClick={() => closePopover(true)}
            >
              <X size={16} />
            </button>
          </header>

          <section
            className="lsc-section"
            aria-label={t("shell.live.sectionShift", { defaultValue: "Turno" })}
          >
            <h3 className="lsc-kicker">
              {t("shell.live.sectionShift", { defaultValue: "Turno" })}
            </h3>
            {hasOpenShift && shift ? (
              <div className="lsc-rows">
                <div className="lsc-row">
                  <span>
                    {t("shell.live.openedAt", { defaultValue: "Aberto às" })}
                  </span>
                  <strong>{formatTime(shift.openedAt)}</strong>
                </div>
                {openedByName && (
                  <div className="lsc-row">
                    <span>
                      {t("shell.live.openedBy", { defaultValue: "Aberto por" })}
                    </span>
                    <strong>{openedByName}</strong>
                  </div>
                )}
                <div className="lsc-row">
                  <span>
                    {t("shell.live.duration", { defaultValue: "Duração" })}
                  </span>
                  <strong>{formatElapsed(minutesSince(shift.openedAt))}</strong>
                </div>
                <div className="lsc-row">
                  <span>
                    {t("shell.live.openRegisters", {
                      defaultValue: "Caixas abertas",
                    })}
                  </span>
                  <strong>{openRegistersCount}</strong>
                </div>
                {cashStatusLabel && (
                  <div className="lsc-row">
                    <span>
                      {t("shell.live.cashRegister", { defaultValue: "Caixa" })}
                    </span>
                    <strong>{cashStatusLabel}</strong>
                  </div>
                )}
              </div>
            ) : (
              <div className="lsc-empty">
                <strong>
                  {t("shell.live.emptyShift", {
                    defaultValue: "Nenhum turno aberto",
                  })}
                </strong>
                <small>
                  {t("shell.live.emptyShiftHint", {
                    defaultValue:
                      "Abra o turno na seção Caixa para acompanhar a operação em tempo real.",
                  })}
                </small>
              </div>
            )}
          </section>

          <section
            className="lsc-section"
            aria-label={t("shell.live.sectionConnection", {
              defaultValue: "Sincronização",
            })}
          >
            <h3 className="lsc-kicker">
              {t("shell.live.sectionConnection", {
                defaultValue: "Sincronização",
              })}
            </h3>
            <div className="lsc-rows">
              <div className="lsc-row">
                <span>
                  {t("shell.live.connectionState", { defaultValue: "Estado" })}
                </span>
                <strong className="lsc-conn-state" data-state={connection}>
                  {stateLabel}
                </strong>
              </div>
              <div className="lsc-row">
                <span>
                  {t("shell.live.lastUpdate", {
                    defaultValue: "Última atualização",
                  })}
                </span>
                <strong>
                  {lastEventAt
                    ? safeFormat(clockFormatter, lastEventAt)
                    : t("shell.live.noEvents", {
                        defaultValue: "Nenhum evento recebido",
                      })}
                </strong>
              </div>
              {transport && (
                <div className="lsc-row">
                  <span>
                    {t("shell.live.transport", { defaultValue: "Transporte" })}
                  </span>
                  <strong>{transport}</strong>
                </div>
              )}
              {isDown && disconnectReason && (
                <p className="lsc-reason">
                  {t("shell.live.reason", { defaultValue: "Motivo" })}:{" "}
                  {disconnectReason}
                </p>
              )}
            </div>
          </section>

          <section
            className="lsc-section"
            aria-label={t("shell.live.sectionActions", {
              defaultValue: "Ações",
            })}
          >
            <h3 className="lsc-kicker">
              {t("shell.live.sectionActions", { defaultValue: "Ações" })}
            </h3>
            <div className="lsc-actions">
              <button
                type="button"
                className="lsc-action"
                onClick={() => void handleSyncNow()}
                disabled={syncBusy}
              >
                <RefreshCw
                  size={16}
                  className={syncBusy ? "is-spinning" : undefined}
                  aria-hidden="true"
                />
                {syncBusy
                  ? t("shell.live.syncBusy", { defaultValue: "Sincronizando…" })
                  : t("shell.live.syncNow", {
                      defaultValue: "Sincronizar agora",
                    })}
              </button>
              <button
                type="button"
                className="lsc-action"
                onClick={() => {
                  closePopover(false);
                  onViewActivity();
                }}
              >
                <Activity size={16} aria-hidden="true" />
                {t("shell.live.viewActivity", {
                  defaultValue: "Ver atividade",
                })}
              </button>
              {isDown && (
                <button
                  type="button"
                  className="lsc-action"
                  onClick={onReconnect}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  {t("shell.live.retry", { defaultValue: "Tentar novamente" })}
                </button>
              )}
            </div>
          </section>

          {canCloseShift && shiftKnown && (
            <footer className="lsc-foot">
              <button
                type="button"
                className="lsc-shift-action"
                data-variant={hasOpenShift ? "close" : "open"}
                onClick={() => {
                  closePopover(false);
                  onGoToCash();
                }}
              >
                {hasOpenShift ? (
                  <DoorClosed size={16} aria-hidden="true" />
                ) : (
                  <DoorOpen size={16} aria-hidden="true" />
                )}
                {hasOpenShift
                  ? t("shell.live.closeShift", {
                      defaultValue: "Encerrar turno",
                    })
                  : t("shell.live.openShift", {
                      defaultValue: "Abrir turno",
                    })}
              </button>
            </footer>
          )}
        </div>
      )}
    </div>
  );
}
