import { DialogPresence, DialogSurface } from "../../ui/dialog-presence";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { trapTabKey } from "../../lib/focus-trap";
import {
  branchDateKey,
  currentBranchDateKey,
  formatMonthDay,
  formatTime,
} from "../../ui/formatters";
import "./live-shift-chip.css";


export type LiveConnectionState =
  "connected" | "syncing" | "degraded" | "offline" | "error";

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
  const { t } = useTranslation();

  const [open, setOpen] = useState(false);
  const [LiveShiftDetails, setDetails] = useState<typeof import("./LiveShiftDetails")["default"] | null>(null);
  const [detailsFailed, setDetailsFailed] = useState(false);
  const [detailsAttempt, setDetailsAttempt] = useState(0);
  useEffect(() => {
    if (!open || LiveShiftDetails) return;
    let active = true;
    setDetailsFailed(false);
    void import("./LiveShiftDetails").then(module => {
      if (active) setDetails(() => module.default);
    }).catch(() => { if (active) setDetailsFailed(true); });
    return () => { active = false; };
  }, [open, LiveShiftDetails, detailsAttempt]);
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

  // `enabled: false` nao apaga o cache do React Query. Mascare a resposta no
  // mesmo render em que shift.view for revogada para nao manter turno, usuario
  // ou caixa visiveis ate a proxima troca de rota.
  const summary = canViewShift ? (shiftQuery.data ?? null) : null;
  const shift = summary?.shift ?? null;
  const hasOpenShift = Boolean(shift && shift.status === "OPEN");
  const shiftKnown = canViewShift && shiftQuery.isSuccess;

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

  useEffect(() => {
    if (!canViewShift && open) setOpen(false);
  }, [canViewShift, open]);

  const stateLabel = {
    connected: t("shell.live.stateConnected", {
      defaultValue: "Sincronizado",
    }),
    syncing: t("shell.live.stateSyncing", { defaultValue: "Sincronizando" }),
    degraded: t("shell.live.stateDegraded", {
      defaultValue: "Conexão instável",
    }),
    offline: t("shell.live.stateOffline", { defaultValue: "Offline" }),
    error: t("shell.live.stateError", {
      defaultValue: "Erro na conexão",
    }),
  }[connection];

  // Curta para caber no selo sem reticencias (retorno do dono, 12/10/2026,
  // a linha saia cortada no meio da data): a hora, se o turno abriu hoje;
  // senao o dia em que ele abriu.
  const shiftLine =
    hasOpenShift && shift
      ? t("shell.live.shiftSince", {
          defaultValue: "Turno desde {{when}}",
          when:
            branchDateKey(shift.openedAt) === currentBranchDateKey()
              ? formatTime(shift.openedAt)
              : formatMonthDay(shift.openedAt),
        })
      : shiftKnown
        ? t("shell.live.shiftClosed", { defaultValue: "Turno fechado" })
        : "—";

  const openedByName = shift?.openedByUser?.name?.trim() || null;
  const openRegistersCount = summary
    ? summary.cashRegisters.filter((register) => register.status === "OPEN")
        .length
    : 0;

  // "Caixa aberto/fechado" só quando a API respondeu de verdade.
  const cashStatusLabel =
    canViewShift && cashQuery.isSuccess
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

      <DialogPresence>{open && (
        <DialogSurface as="div"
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

          {LiveShiftDetails ? (
            <LiveShiftDetails {...{ hasOpenShift, openedByName, openRegistersCount, cashStatusLabel, connection, stateLabel, lastEventAt, transport, isDown, disconnectReason, syncBusy, handleSyncNow, closePopover, onViewActivity, onReconnect, canCloseShift, shiftKnown, onGoToCash }} shiftOpenedAt={shift?.openedAt ?? null} />
          ) : detailsFailed ? <div role="alert"><p>{t("common.loadFailed", { defaultValue: "Não foi possível carregar os detalhes." })}</p><button type="button" onClick={() => setDetailsAttempt(value => value + 1)}>{t("common.retry", { defaultValue: "Tentar novamente" })}</button></div> : <p role="status">{t("common.loading")}</p>}
        </DialogSurface>
      )}</DialogPresence>
    </div>
  );
}
