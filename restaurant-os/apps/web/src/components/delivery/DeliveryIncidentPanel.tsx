import "./substrate.css";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
// Icone nenhum que a rota tambem use (Bike, Route...): o compartilhado vira
// chunk proprio e mais uma resposta na abertura de /app/delivery.
import { ArrowLeft, Send, TriangleAlert } from "lucide-react";
import type { DeliveryDto, DeliveryIncidentBrief } from "../../lib/api";
import { operatorErrorMessage, serverErrorCode } from "../../lib/operator-error";
import { emberPointerDown } from "../../ui/press-ember";
import { formatTime } from "../../ui/formatters";
import {
  INCIDENT_EVIDENCE_TYPES,
  INCIDENT_ROUTE_TARGETS,
  destinationCorrectable,
  incidentActions,
  incidentsRevision,
  isMoneyPendingIncident,
  sortIncidents,
  type IncidentEvidenceType,
  type IncidentResolveAction,
  type IncidentRouteTarget,
} from "./delivery-incident-view";
import {
  incidentGestureKey,
  listIncidents,
  markIncidentSeen,
  readIncident,
  resolveIncident,
  sendIncidentInstruction,
  type IncidentListScope,
  type ResolveIncidentBody,
  type StaffIncident,
  type StaffIncidentDetail,
} from "./incident-api";
import "./delivery-incident.css";

/*
 * A CORRECAO DO DESTINO (Entregas V3 4.6) e outro chunk, pedido so quando a
 * loja toca "Corrigir o endereco": o formulario, a busca e o minimapa nao
 * viajam com o painel. O texto ja veio com o painel (parte
 * `deliveryIncident`).
 */
const DeliveryDestinationForm = lazy(() => import("./DeliveryDestinationForm"));

/**
 * O PAINEL DA OCORRENCIA (Entregas V3 4.8, V3-INC01/INC04 e o contexto do
 * V3-PAY04 na Central). Chega por `import()` com o inspetor, com a parte
 * `deliveryIncident` do catalogo; nada disto viaja na abertura da rota.
 *
 * DUAS VISTAS, UM PAINEL: a LISTA (ativas ou das ultimas 12 horas) e o
 * DETALHE de uma ocorrencia (o que o entregador relatou, a nota, o que a
 * loja ja fez, a instrucao e em que pe ela esta, a linha do tempo, e as
 * acoes). Voltar da ocorrencia para a lista e trocar o que o inspetor mostra,
 * nunca abrir outro painel.
 *
 * "VISTO" E UMA PESSOA OLHANDO (D5). O `POST .../seen` so sai do DETALHE,
 * com a aba VISIVEL e para quem tem `delivery.view`: abrir a lista nao da
 * ciencia de nada, e o aviso que chega pelo socket (`delivery.incident.
 * updated`) muito menos — ele so rele o instantaneo. Com a aba escondida o
 * painel espera a aba voltar (`visibilitychange`); uma ocorrencia ja vista
 * nao manda nada.
 *
 * O QUE A LOJA FAZ AQUI e so operacional (D8, `delivery.dispatch`): instruir
 * o entregador, pedir nova tentativa, mandar voltar com a mercadoria,
 * encerrar, encaminhar ao dono e fechar com o comprovante do que o dono fez;
 * e, desde o 4.6, corrigir o destino da parada (o formulario e outro chunk).
 * Estorno e estoque NUNCA saem daqui. Cada comando leva a versao que a tela
 * mostrava e a chave do gesto; a recusa aparece com a frase do servidor.
 */
export type IncidentPanelView = { incidentId?: string; runId?: string };

export function DeliveryIncidentPanel({
  token,
  view,
  briefs,
  canView,
  canDispatch,
  canSearchAddress,
  deliveries,
  runInDock,
  onNavigate,
  onOpenRun,
  onChanged,
}: {
  token: string;
  view: IncidentPanelView;
  /** As ativas do instantaneo: a versao de cada uma rele o painel aberto. */
  briefs: readonly DeliveryIncidentBrief[] | undefined;
  /** `delivery.view`: sem ela nao ha "visto" (D5). */
  canView: boolean;
  /** `delivery.dispatch` (D8): instruir e resolver. */
  canDispatch: boolean;
  /** `delivery.create`: a busca de endereco da correcao do destino (4.6). */
  canSearchAddress: boolean;
  /**
   * As entregas do instantaneo: a correcao do destino (4.6) le dela o
   * endereco de hoje e a VERSAO que vai em `If-Match`.
   */
  deliveries: readonly DeliveryDto[] | undefined;
  /** A corrida esta na doca (da para abri-la no inspetor)? */
  runInDock: (runId: string) => boolean;
  onNavigate: (next: IncidentPanelView) => void;
  onOpenRun: (runId: string) => void;
  /** Um comando mudou a ocorrencia: a Central rele o instantaneo. */
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="rd-incident" aria-label={t("deliveryIncident.panel.aria")}>
      {view.incidentId ? (
        <IncidentDetail
          key={view.incidentId}
          token={token}
          incidentId={view.incidentId}
          briefVersion={
            briefs?.find((brief) => brief.id === view.incidentId)?.version ?? null
          }
          canView={canView}
          canDispatch={canDispatch}
          canSearchAddress={canSearchAddress}
          deliveries={deliveries}
          runInDock={runInDock}
          onBack={() => onNavigate({ runId: view.runId })}
          onOpenRun={onOpenRun}
          onChanged={onChanged}
        />
      ) : (
        <IncidentList
          token={token}
          runId={view.runId}
          revision={incidentsRevision(briefs)}
          onPick={(incidentId) => onNavigate({ incidentId, runId: view.runId })}
        />
      )}
    </section>
  );
}

function IncidentList({
  token,
  runId,
  revision,
  onPick,
}: {
  token: string;
  runId: string | undefined;
  revision: string;
  onPick: (incidentId: string) => void;
}) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<IncidentListScope>("active");
  const query = useQuery({
    queryKey: ["delivery", "incidents", scope, runId ?? "", revision],
    queryFn: ({ signal }) => listIncidents(token, { scope, runId }, signal),
    placeholderData: keepPreviousData,
  });
  const items = query.data ? sortIncidents(query.data.items) : null;
  return (
    <>
      <div
        className="rd-incident-tabs"
        role="group"
        aria-label={t("deliveryIncident.panel.tabsAria")}
      >
        {(["active", "recent"] as const).map((option) => (
          <button
            key={option}
            type="button"
            className="rd-btn"
            aria-pressed={scope === option}
            onPointerDown={emberPointerDown}
            onClick={() => setScope(option)}
          >
            {t(
              option === "active"
                ? "deliveryIncident.panel.tabActive"
                : "deliveryIncident.panel.tabRecent",
            )}
          </button>
        ))}
      </div>
      {query.isError && !items ? (
        <p className="rd-incident-status" data-tone="danger" role="status">
          <span>{t("deliveryIncident.panel.error")}</span>
          <button
            type="button"
            className="rd-btn"
            onPointerDown={emberPointerDown}
            onClick={() => void query.refetch()}
          >
            {t("deliveryIncident.panel.retry")}
          </button>
        </p>
      ) : !items ? (
        <p className="rd-inspector-loading" role="status">
          {t("deliveryIncident.panel.loading")}
        </p>
      ) : items.length === 0 ? (
        <p className="rd-incident-empty">
          {t(
            scope === "active"
              ? "deliveryIncident.panel.empty"
              : "deliveryIncident.panel.emptyRecent",
          )}
        </p>
      ) : (
        <ul className="rd-incident-list">
          {items.map((incident) => (
            <li key={incident.id}>
              <button
                type="button"
                className="rd-incident-row"
                data-severity={incident.severity}
                data-unseen={incident.seenAt === null ? "" : undefined}
                onPointerDown={emberPointerDown}
                onClick={() => onPick(incident.id)}
              >
                <strong>{t(`deliveryIncident.kind.${incident.kind}`)}</strong>
                <span>{whereText(t, incident)}</span>
                <small>
                  {t("deliveryIncident.panel.reportedAt", {
                    time: formatTime(incident.createdAt),
                  })}
                  {" · "}
                  {t(`deliveryIncident.status.${incident.status}`)}
                  {incident.seenAt === null && (
                    <em className="rd-incident-unseen">
                      {t("deliveryIncident.panel.unseenTag")}
                    </em>
                  )}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** "Parada 1003 · Carla" ou "A corrida inteira · Carla". */
function whereText(
  t: (key: string, options?: Record<string, unknown>) => string,
  incident: Pick<StaffIncident, "deliveryCode" | "deliveryId" | "courierName">,
): string {
  const where =
    incident.deliveryId === null
      ? t("deliveryIncident.panel.runLevel")
      : t("deliveryIncident.panel.stop", {
          code: incident.deliveryCode ?? "—",
        });
  return `${where} · ${incident.courierName ?? t("deliveryIncident.panel.noCourier")}`;
}

type CommandState =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "done"; message: string }
  | { status: "failed"; message: string };

function IncidentDetail({
  token,
  incidentId,
  briefVersion,
  canView,
  canDispatch,
  canSearchAddress,
  deliveries,
  runInDock,
  onBack,
  onOpenRun,
  onChanged,
}: {
  token: string;
  incidentId: string;
  briefVersion: number | null;
  canView: boolean;
  canDispatch: boolean;
  canSearchAddress: boolean;
  deliveries: readonly DeliveryDto[] | undefined;
  runInDock: (runId: string) => boolean;
  onBack: () => void;
  onOpenRun: (runId: string) => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  // A versao do instantaneo entra na chave: o aviso da ocorrencia rele o
  // instantaneo, e a versao nova rele o detalhe aberto. `local` sobe depois
  // de um comando nosso (a resposta traz a versao nova antes do instantaneo).
  const [local, setLocal] = useState(0);
  const query = useQuery({
    queryKey: ["delivery", "incident", incidentId, briefVersion ?? "-", local],
    queryFn: ({ signal }) => readIncident(token, incidentId, signal),
    placeholderData: keepPreviousData,
  });
  const detail: StaffIncidentDetail | undefined = query.data;
  const incident = detail?.incident ?? null;

  /*
   * D5 — VISTO. So com a aba VISIVEL e para quem tem `delivery.view`; uma vez
   * por ocorrencia neste painel. Aba escondida: espera `visibilitychange`.
   */
  const seenSent = useRef(false);
  const unseen = incident !== null && incident.seenAt === null;
  useEffect(() => {
    if (!canView || !unseen || seenSent.current) return;
    const fire = () => {
      if (seenSent.current || document.visibilityState !== "visible") return;
      seenSent.current = true;
      markIncidentSeen(token, incidentId, incidentGestureKey("seen", incidentId))
        .then(() => {
          setLocal((value) => value + 1);
          onChanged();
        })
        .catch(() => {
          // Falhou: a proxima abertura (ou a volta da aba) tenta de novo.
          seenSent.current = false;
        });
    };
    fire();
    document.addEventListener("visibilitychange", fire);
    return () => document.removeEventListener("visibilitychange", fire);
  }, [canView, unseen, token, incidentId, onChanged]);

  // A CHAVE DE CADA GESTO: guardada ate a resposta; a mesma no retry.
  const keys = useRef(new Map<string, string>());
  const keyFor = (gesture: string, command: "instruction" | "resolve") => {
    const existing = keys.current.get(gesture);
    if (existing) return existing;
    const minted = incidentGestureKey(command, incidentId);
    keys.current.set(gesture, minted);
    return minted;
  };
  const [command, setCommand] = useState<CommandState>({ status: "idle" });
  const [instruction, setInstruction] = useState("");
  const [note, setNote] = useState("");
  const [routeTo, setRouteTo] = useState<IncidentRouteTarget>("BILLS");
  const [evidenceType, setEvidenceType] =
    useState<IncidentEvidenceType>("refundIntent");
  const [evidenceId, setEvidenceId] = useState("");
  // A correcao do destino (4.6): fechada ate a loja pedir.
  const [destinationOpen, setDestinationOpen] = useState(false);

  const run = async (
    gesture: string,
    send: (key: string) => Promise<unknown>,
    doneMessage: string,
  ) => {
    if (command.status === "sending") return;
    setCommand({ status: "sending" });
    try {
      await send(
        keyFor(gesture, gesture === "instruction" ? "instruction" : "resolve"),
      );
      keys.current.delete(gesture);
      setCommand({ status: "done", message: doneMessage });
      setLocal((value) => value + 1);
      onChanged();
      return true;
    } catch (error) {
      const code = serverErrorCode(error);
      // Recusa nomeada fecha o gesto; rede/timeout mantem a chave.
      if (code) keys.current.delete(gesture);
      if (code === "DELIVERY_INCIDENT_VERSION_CONFLICT") {
        setLocal((value) => value + 1);
        onChanged();
      }
      setCommand({
        status: "failed",
        message:
          code === "DELIVERY_INCIDENT_VERSION_CONFLICT"
            ? t("deliveryIncident.panel.conflict")
            : operatorErrorMessage(error, t, t("deliveryIncident.panel.failed")),
      });
      return false;
    }
  };

  if (!incident) {
    return (
      <>
        <BackButton onBack={onBack} />
        {query.isError ? (
          <p className="rd-incident-status" data-tone="danger" role="status">
            <span>{t("deliveryIncident.panel.error")}</span>
            <button
              type="button"
              className="rd-btn"
              onPointerDown={emberPointerDown}
              onClick={() => void query.refetch()}
            >
              {t("deliveryIncident.panel.retry")}
            </button>
          </p>
        ) : (
          <p className="rd-inspector-loading" role="status">
            {t("deliveryIncident.panel.loadingOne")}
          </p>
        )}
      </>
    );
  }

  const actions = canDispatch ? incidentActions(incident) : [];
  const busy = command.status === "sending";
  const instructionText = instruction.trim();
  const instructionReady =
    instructionText.length >= 3 && instructionText.length <= 280;
  const resolveBody = (action: IncidentResolveAction): ResolveIncidentBody => ({
    action,
    expectedVersion: incident.version,
    ...(action === "ROUTE" ? { routeTo } : {}),
    ...(action === "CLOSE_WITH_EVIDENCE"
      ? { evidence: { type: evidenceType, id: evidenceId.trim() } }
      : {}),
    ...(note.trim() ? { note: note.trim() } : {}),
  });
  const resolve = (action: IncidentResolveAction) =>
    void run(
      `resolve:${action}:${incident.version}`,
      (key) => resolveIncident(token, incident.id, resolveBody(action), key),
      t("deliveryIncident.panel.resolve.done"),
    );
  /*
   * A CORRECAO DO DESTINO (4.6): so para quem despacha, num tipo que aceita
   * `ADDRESS_CORRECTED`, e com a parada ainda aberta no instantaneo — a
   * entregue (ou dada por entregue pelo motoboy) e a cancelada ja nao tem
   * destino a corrigir, e o servidor recusaria (409).
   */
  const stop =
    incident.deliveryId === null
      ? undefined
      : deliveries?.find((delivery) => delivery.id === incident.deliveryId);
  const destinationOffered =
    canDispatch &&
    destinationCorrectable(incident) &&
    stop !== undefined &&
    stop.status !== "DELIVERED" &&
    stop.status !== "CANCELLED" &&
    !stop.courierReportedDeliveredAt;

  return (
    <article
      className="rd-incident-detail"
      data-severity={incident.severity}
      data-status={incident.status}
    >
      <BackButton onBack={onBack} />
      <header className="rd-incident-head">
        <TriangleAlert size={16} aria-hidden="true" />
        <div>
          <strong>{t(`deliveryIncident.kind.${incident.kind}`)}</strong>
          <small>
            {whereText(t, incident)}
            {incident.reasonCode
              ? ` · ${t(`deliveryIncident.reason.${incident.reasonCode}`, {
                  defaultValue: incident.reasonCode,
                })}`
              : null}
          </small>
        </div>
        <em className="rd-incident-state">
          {t(`deliveryIncident.status.${incident.status}`)}
        </em>
      </header>

      <dl className="rd-incident-facts">
        <div>
          <dt>{t("deliveryIncident.panel.reportedAt", { time: formatTime(incident.createdAt) })}</dt>
          <dd>
            {incident.notifiedAt
              ? t("deliveryIncident.panel.facts.notified", {
                  time: formatTime(incident.notifiedAt),
                })
              : t("deliveryIncident.panel.facts.notNotified")}
          </dd>
          <dd data-fact="seen">
            {incident.seenAt
              ? t("deliveryIncident.panel.facts.seen", {
                  time: formatTime(incident.seenAt),
                })
              : t("deliveryIncident.panel.facts.unseen")}
          </dd>
          {incident.routedTo && (
            <dd>
              {t("deliveryIncident.panel.facts.routed", {
                target: t(`deliveryIncident.route.${incident.routedTo}`, {
                  defaultValue: incident.routedTo,
                }),
              })}
            </dd>
          )}
          {incident.resolution && incident.resolvedAt && (
            <dd>
              {t("deliveryIncident.panel.facts.resolved", {
                time: formatTime(incident.resolvedAt),
                resolution: t(`deliveryIncident.resolution.${incident.resolution}`, {
                  defaultValue: incident.resolution,
                }),
              })}
            </dd>
          )}
          {incident.goodsCustody && (
            <dd data-fact="custody">
              {t(`deliveryIncident.custody.${incident.goodsCustody}`, {
                defaultValue: incident.goodsCustody,
              })}
            </dd>
          )}
        </div>
        <div>
          <dt>{t("deliveryIncident.panel.note")}</dt>
          <dd className="rd-incident-note">
            {incident.note ?? t("deliveryIncident.panel.noNote")}
          </dd>
          {incident.requestedAction && (
            <dd>
              {t(`deliveryIncident.requested.${incident.requestedAction}`, {
                defaultValue: incident.requestedAction,
              })}
            </dd>
          )}
        </div>
      </dl>

      {incident.runId && runInDock(incident.runId) && (
        <button
          type="button"
          className="rd-btn rd-incident-run"
          onPointerDown={emberPointerDown}
          onClick={() => onOpenRun(incident.runId as string)}
        >
          {t("deliveryIncident.panel.openRun")}
        </button>
      )}

      {incident.instruction && (
        <section className="rd-incident-instruction" data-stage={incident.instruction.stage}>
          <h4>{t("deliveryIncident.panel.instruction.current")}</h4>
          <p>{incident.instruction.text}</p>
          <ol className="rd-incident-stages">
            <li data-done="">
              {t("deliveryIncident.panel.instruction.stage.SENT", {
                time: formatTime(incident.instruction.sentAt),
              })}
            </li>
            <li data-done={incident.instruction.fetchedAt ? "" : undefined}>
              {incident.instruction.fetchedAt
                ? t("deliveryIncident.panel.instruction.stage.FETCHED", {
                    time: formatTime(incident.instruction.fetchedAt),
                  })
                : t("deliveryIncident.panel.instruction.notFetched")}
            </li>
            <li data-done={incident.instruction.ackedAt ? "" : undefined}>
              {incident.instruction.ackedAt
                ? t("deliveryIncident.panel.instruction.stage.ACKED", {
                    time: formatTime(incident.instruction.ackedAt),
                  })
                : t("deliveryIncident.panel.instruction.notAcked")}
            </li>
          </ol>
        </section>
      )}

      {destinationOffered && stop && (
        <section className="rd-incident-destination">
          <button
            type="button"
            className="rd-btn"
            aria-expanded={destinationOpen}
            onPointerDown={emberPointerDown}
            onClick={() => setDestinationOpen((open) => !open)}
          >
            {t("deliveryIncident.destination.open")}
          </button>
          {destinationOpen && (
            <Suspense
              fallback={
                <p className="rd-inspector-loading" role="status">
                  {t("deliveryIncident.destination.loading")}
                </p>
              }
            >
              <DeliveryDestinationForm
                token={token}
                delivery={stop}
                incidentId={incident.id}
                canSearch={canSearchAddress}
                onDone={() => {
                  setDestinationOpen(false);
                  setCommand({
                    status: "done",
                    message: t("deliveryIncident.destination.done"),
                  });
                  setLocal((value) => value + 1);
                  onChanged();
                }}
                onCancel={() => setDestinationOpen(false)}
                onStale={onChanged}
              />
            </Suspense>
          )}
        </section>
      )}

      {actions.length > 0 && (
        <section className="rd-incident-actions">
          <label className="rd-incident-field">
            <span>{t("deliveryIncident.panel.instruction.label")}</span>
            <textarea
              value={instruction}
              maxLength={280}
              rows={2}
              disabled={busy}
              placeholder={t("deliveryIncident.panel.instruction.placeholder")}
              onChange={(event) => setInstruction(event.target.value)}
            />
            <small>{t("deliveryIncident.panel.instruction.hint")}</small>
          </label>
          <button
            type="button"
            className="rd-btn rd-btn-primary"
            disabled={busy || !instructionReady}
            onPointerDown={emberPointerDown}
            onClick={() =>
              void run(
                "instruction",
                (key) =>
                  sendIncidentInstruction(
                    token,
                    incident.id,
                    { text: instructionText, expectedVersion: incident.version },
                    key,
                  ),
                t("deliveryIncident.panel.instruction.sent"),
              ).then((ok) => {
                if (ok) setInstruction("");
              })
            }
          >
            <Send size={14} aria-hidden="true" />
            {t("deliveryIncident.panel.instruction.send")}
          </button>

          <h4>{t("deliveryIncident.panel.resolve.title")}</h4>
          {isMoneyPendingIncident(incident.kind) && (
            <p className="rd-incident-hint">
              {t("deliveryIncident.panel.resolve.moneyHint")}
            </p>
          )}
          <label className="rd-incident-field">
            <span>{t("deliveryIncident.panel.resolve.note")}</span>
            <input
              value={note}
              maxLength={280}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="rd-incident-buttons">
            {actions
              .filter(
                (action) => action !== "ROUTE" && action !== "CLOSE_WITH_EVIDENCE",
              )
              .map((action) => (
                <button
                  key={action}
                  type="button"
                  className="rd-btn"
                  data-action={action}
                  disabled={busy}
                  onPointerDown={emberPointerDown}
                  onClick={() => resolve(action)}
                >
                  {t(`deliveryIncident.panel.resolve.${action}`)}
                </button>
              ))}
          </div>
          {actions.includes("ROUTE") && (
            <div className="rd-incident-inline">
              <label className="rd-incident-field">
                <span>{t("deliveryIncident.panel.resolve.routeTo")}</span>
                <select
                  value={routeTo}
                  disabled={busy}
                  onChange={(event) =>
                    setRouteTo(event.target.value as IncidentRouteTarget)
                  }
                >
                  {INCIDENT_ROUTE_TARGETS.map((target) => (
                    <option key={target} value={target}>
                      {t(`deliveryIncident.route.${target}`)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="rd-btn"
                data-action="ROUTE"
                disabled={busy}
                onPointerDown={emberPointerDown}
                onClick={() => resolve("ROUTE")}
              >
                {t("deliveryIncident.panel.resolve.ROUTE")}
              </button>
              <small className="rd-incident-hint">
                {t("deliveryIncident.panel.resolve.routeHint")}
              </small>
            </div>
          )}
          {actions.includes("CLOSE_WITH_EVIDENCE") && (
            <div className="rd-incident-inline">
              <label className="rd-incident-field">
                <span>{t("deliveryIncident.panel.resolve.evidenceType")}</span>
                <select
                  value={evidenceType}
                  disabled={busy}
                  onChange={(event) =>
                    setEvidenceType(event.target.value as IncidentEvidenceType)
                  }
                >
                  {INCIDENT_EVIDENCE_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {t(`deliveryIncident.panel.resolve.evidence.${type}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="rd-incident-field">
                <span>{t("deliveryIncident.panel.resolve.evidenceId")}</span>
                <input
                  value={evidenceId}
                  maxLength={64}
                  disabled={busy}
                  onChange={(event) => setEvidenceId(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="rd-btn"
                data-action="CLOSE_WITH_EVIDENCE"
                disabled={busy || evidenceId.trim().length === 0}
                onPointerDown={emberPointerDown}
                onClick={() => resolve("CLOSE_WITH_EVIDENCE")}
              >
                {t("deliveryIncident.panel.resolve.CLOSE_WITH_EVIDENCE")}
              </button>
            </div>
          )}
        </section>
      )}
      {!canDispatch && incidentActions(incident).length > 0 && (
        <p className="rd-incident-hint">{t("deliveryIncident.panel.noPermission")}</p>
      )}

      {command.status !== "idle" && (
        <p
          className="rd-incident-status"
          data-tone={command.status === "failed" ? "danger" : "info"}
          role="status"
        >
          <span>
            {command.status === "sending"
              ? t("deliveryIncident.panel.resolve.sending")
              : command.message}
          </span>
        </p>
      )}

      {detail && detail.thread.length > 0 && (
        <section className="rd-incident-thread">
          <h4>{t("deliveryIncident.panel.thread.title")}</h4>
          <ol>
            {detail.thread.map((entry) => (
              <li key={entry.seq} data-type={entry.type}>
                <time dateTime={entry.createdAt}>{formatTime(entry.createdAt)}</time>
                <span>
                  {t(`deliveryIncident.panel.thread.type.${entry.type}`, {
                    defaultValue: entry.type,
                  })}
                </span>
                {entry.body && <q>{entry.body}</q>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </article>
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="rd-btn rd-inspector-back"
      onPointerDown={emberPointerDown}
      onClick={onBack}
    >
      <ArrowLeft size={14} aria-hidden="true" />
      {t("deliveryIncident.panel.back")}
    </button>
  );
}
