import { useSectionPortalTarget } from "../lib/section-portals";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { getTableLabel } from "../components/production/production.utils";
import { useDialogLifecycle } from "../ui/dialog-lifecycle";
import { formatTime } from "../ui/formatters";
import { kdsQueueApi, kdsQueueKey } from "./kds-api";
import {
  formatElapsed,
  ticketCode,
  ticketOrigin,
  type KdsKind,
} from "./kds-model";

/**
 * "Concluidos recentemente": os ultimos 10 pedidos ENTREGUES desta fila.
 *
 * Ate 07/09/2026 isto era uma secao recolhivel no pe do quadro E uma lista
 * repetida dentro do estado vazio: o mesmo dado duas vezes, ocupando a tela
 * que deveria ser da fila. Agora o historico mora numa gaveta, aberta pelo
 * botao "Historico" (barra de controle, modo cozinha e estado vazio), e nunca
 * se mistura a fila ativa.
 *
 * FORMA: LISTA, NAO PLANILHA (07/09/2026, segunda passada). A primeira versao
 * da gaveta era a tabela de seis colunas herdada da secao antiga. Numa gaveta
 * de 46rem com sete linhas isso vira uma grade rala: colunas largas separadas
 * por vazio, uma delas ("Responsavel") so com travessoes porque o dado quase
 * nunca existe, e nenhuma leitura de conjunto — nao dava para saber, olhando,
 * quantos sairam fora do prazo. Foi assim que ela foi reportada: "quando o
 * historico abre, fica assim ruim".
 *
 * Agora sao tres numeros no topo (entregues, fora do prazo, tempo medio) e uma
 * LINHA por pedido: codigo e mesa em destaque, a procedencia numa subida so, e
 * o tempo total a direita. Coluna sem dado nao ocupa lugar nenhum — o
 * responsavel entra na subida quando existe e some quando nao existe.
 */
export function KdsHistory({
  token,
  kind,
}: {
  token: string | null;
  kind: KdsKind;
}) {
  const { t } = useTranslation();

  const historyQuery = useQuery({
    queryKey: [kdsQueueKey(kind), "tickets", "kds-history"],
    queryFn: () =>
      kdsQueueApi(kind).tickets(token as string, { includeFinished: true }),
    enabled: Boolean(token),
    staleTime: 15_000,
  });

  const delivered = (historyQuery.data ?? [])
    .filter((ticket) => ticket.status === "DELIVERED" && ticket.deliveredAt)
    .sort(
      (a, b) =>
        new Date(b.deliveredAt as string).getTime() -
        new Date(a.deliveredAt as string).getTime(),
    )
    .slice(0, 10);

  // Uma passada so: a lista e os tres numeros do topo saem do mesmo calculo.
  const linhas = delivered.map((ticket) => {
    const created = new Date(ticket.createdAt).getTime();
    const deliveredAt = new Date(ticket.deliveredAt as string).getTime();
    const readyAt = ticket.readyAt
      ? new Date(ticket.readyAt).getTime()
      : deliveredAt;
    const targetMs =
      ((ticket.items ?? [])
        .map((item) => item.orderItem?.product?.preparationTimeMinutes)
        .filter((n): n is number => typeof n === "number" && n > 0)
        .reduce((max, n) => Math.max(max, n), 0) || 0) * 60_000;
    return {
      id: ticket.id,
      code: ticketCode(ticket),
      table: getTableLabel(ticket),
      origin: t(`kds.card.origin.${ticketOrigin(ticket)}`),
      owner: ticket.order?.session?.waiterName ?? null,
      at: formatTime(ticket.deliveredAt as string),
      totalMs: deliveredAt - created,
      wasLate: targetMs > 0 && readyAt - created > targetMs,
    };
  });

  const foraDoPrazo = linhas.filter((linha) => linha.wasLate).length;
  const tempoMedioMs = linhas.length
    ? Math.round(
        linhas.reduce((soma, linha) => soma + linha.totalMs, 0) / linhas.length,
      )
    : 0;

  return (
    <div className="kds-history-body">
      {historyQuery.isLoading && (
        <p className="kds-history-empty">{t("kds.hist.loading")}</p>
      )}
      {!historyQuery.isLoading && linhas.length === 0 && (
        <p className="kds-history-empty">{t("kds.hist.empty")}</p>
      )}
      {linhas.length > 0 && (
        <>
          <dl className="kds-hist-summary">
            <div>
              <dt>{t("kds.hist.statDelivered")}</dt>
              <dd>{linhas.length}</dd>
            </div>
            <div className={foraDoPrazo > 0 ? "is-late" : undefined}>
              <dt>{t("kds.hist.statLate")}</dt>
              <dd>{foraDoPrazo}</dd>
            </div>
            <div>
              <dt>{t("kds.hist.statAverage")}</dt>
              <dd>{formatElapsed(tempoMedioMs)}</dd>
            </div>
          </dl>
          <ul className="kds-hist-list">
            {linhas.map((linha) => (
              <li
                key={linha.id}
                className={
                  linha.wasLate ? "kds-hist-row is-late" : "kds-hist-row"
                }
              >
                <div className="kds-hist-row-id">
                  <strong>{linha.code}</strong>
                  <span>{linha.table}</span>
                </div>
                <p className="kds-hist-row-meta">
                  {[linha.origin, linha.owner, linha.at]
                    .filter(Boolean)
                    .join(" \u00b7 ")}
                </p>
                <div className="kds-hist-row-time">
                  <strong>{formatElapsed(linha.totalMs)}</strong>
                  <span>
                    {linha.wasLate
                      ? t("kds.hist.wasLate")
                      : t("kds.hist.totalTimeShort")}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// Saida animada na mola de gaveta do sistema (kds.css). Movimento reduzido ou
// aba oculta: desmonta na hora.
const CLOSE_MS = 220;

function useDeferredClose(open: boolean) {
  const [closing, setClosing] = useState(false);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      setClosing(false);
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const reduce =
      document.hidden ||
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
        false);
    if (reduce) return;
    setClosing(true);
    const timer = window.setTimeout(() => setClosing(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);
  return closing;
}

/**
 * A gaveta do historico. Mesmo ciclo acessivel dos dialogos do sistema
 * (Escape, foco devolvido ao gatilho), com geometria e folha proprias do KDS
 * para nao depender da folha lazy da Ajuda.
 */
export function KdsHistoryDrawer({
  token,
  kind,
  open,
  onClose,
}: {
  token: string | null;
  kind: KdsKind;
  open: boolean;
  onClose: () => void;
}) {
  const portalTarget = useSectionPortalTarget();
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const canRender = open && typeof document !== "undefined";
  const closing = useDeferredClose(open);
  useDialogLifecycle(dialogRef, onClose, canRender);

  if (!canRender && !closing) return null;

  if (!portalTarget) return null;
  return createPortal(
    <div
      className={`kds-drawer-backdrop${closing ? " is-closing" : ""}`}
      // Portal em document.body: os tokens do tema escuro so valem dentro de
      // [data-ui-version="2"], entao a raiz da gaveta reentra nesse escopo
      // (mesmo padrao dos dialogos do caixa e da entrega).
      data-ui-version="2"
      aria-hidden={closing || undefined}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={dialogRef}
        className="kds-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header className="kds-drawer-head">
          <div>
            <h2 id={titleId}>{t("kds.hist.title")}</h2>
            <p id={descriptionId}>{t("kds.hist.description")}</p>
          </div>
          <button
            type="button"
            className="kds-drawer-close"
            aria-label={t("kds.hist.close")}
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="kds-drawer-body">
          {canRender && <KdsHistory token={token} kind={kind} />}
        </div>
      </aside>
    </div>,
    portalTarget,
  );
}
