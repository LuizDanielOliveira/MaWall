import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Route as RouteIcon, TriangleAlert } from "lucide-react";
import { operatorErrorMessage } from "../../lib/operator-error";
import { emberPointerDown } from "../../ui/press-ember";
import { formatTime } from "../../ui/formatters";
import type { DockRun } from "./delivery-dock-views";
import {
  applyReplan,
  requestReplanPreview,
  type ReplanApplied,
  type ReplanPreview,
} from "./run-replan-api";
import {
  replanApplyKey,
  replanFailureOf,
  replanReasonOf,
  type ReplanFailure,
} from "./run-replan-model";
import "./run-replan.css";

/**
 * O PAINEL DO REPLANEJAMENTO (Entregas V3 5.6, V3-RUN06/07/08). Chega por
 * `import()` com o inspetor da corrida; o texto e a parte `deliveryRun`.
 *
 * O QUE ELE FAZ: pede a PREVIA ao abrir (a revisao em vigor como base, o
 * motivo pelo que o servidor acusou), mostra de onde a rota parte, as
 * proximas paradas com a chegada, as que saem (e se a mercadoria volta), a
 * volta, as limitacoes (sem roteador, linha reta, sem GPS) e que preco e
 * repasse nao mudam. "Publicar a rota" aplica ESTA previa.
 *
 * O CONFLITO NUNCA APLICA SOZINHO. A corrida mudou (409 STALE), outro plano
 * foi publicado, a previa venceu: o painel diz o que mudou, pede OUTRA previa
 * e espera outro toque. So a mesma previa pode ser publicada, e a chave da
 * publicacao e dela (`replanApplyKey`): duplo clique, retentativa depois de
 * timeout e "Confirmar publicacao" depois de uma resposta perdida publicam
 * UMA revisao.
 */
type PanelState =
  | { status: "loading" }
  | { status: "ready"; preview: ReplanPreview }
  | { status: "applying"; preview: ReplanPreview }
  | { status: "uncertain"; preview: ReplanPreview }
  | { status: "failed"; message: string; retry: boolean };

type Notice =
  | { kind: "stale"; changes: string[] }
  | { kind: "conflict" | "expired" | "refused" | "notActive" | "legacy"; message?: string };

let previewSerial = 0;
function previewKey(runId: string): string {
  previewSerial += 1;
  const random =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${previewSerial}`;
  return `replan.preview.${runId}.${random}`;
}

export function RunReplanPanel({
  token,
  dock,
  onApplied,
  onRunChanged,
  onCancel,
}: {
  token: string;
  dock: Pick<DockRun, "id" | "stops" | "plan" | "progress" | "collect">;
  onApplied: (result: ReplanApplied) => void;
  /**
   * O servidor disse que a corrida mudou (outra base, outro plano, fora da
   * rua): a Central rele o instantaneo. Se a corrida saiu de `runs[]`, o
   * inspetor fecha com ela.
   */
  onRunChanged: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<PanelState>({ status: "loading" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const alive = useRef(true);
  const inFlight = useRef<AbortController | null>(null);
  const sent = useRef(false);
  const baseRevision =
    dock.plan?.revision ?? dock.progress?.planRevision ?? 1;
  const reason = replanReasonOf(dock.progress, {
    goodsReturning: (dock.collect?.goodsToReturn ?? []).length > 0,
  });
  const runId = dock.id;

  /*
   * A REVISAO EM VIGOR, lida quando a previa CHEGA (Entregas V3, incremento
   * 7 — V3-PER11). O roteirizador em carga demora; se outro plano foi
   * publicado enquanto ele calculava, a releitura ja trouxe a revisao nova e
   * a previa que chega e de uma base que nao vale mais.
   */
  const currentBase = useRef(baseRevision);
  useEffect(() => {
    currentBase.current = baseRevision;
  }, [baseRevision]);

  const opened = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      inFlight.current?.abort();
      // Remontagem (StrictMode em dev): a previa abortada e pedida de novo.
      opened.current = false;
    };
  }, []);

  const preview = useCallback(
    async (base: number, retryOnConflict: boolean) => {
      inFlight.current?.abort();
      const controller = new AbortController();
      inFlight.current = controller;
      setState({ status: "loading" });
      try {
        const next = await requestReplanPreview(
          token,
          runId,
          { baseRevision: base, reason },
          { idempotencyKey: previewKey(runId), signal: controller.signal },
        );
        // Uma previa pedida depois desta ja esta em voo: esta e velha.
        if (!alive.current || inFlight.current !== controller) return;
        // O PLANO OBSOLETO VOLTANDO TARDE e descartado na chegada, nunca
        // oferecido para publicar: a previa sai de novo da revisao em vigor
        // (uma vez; a proxima divergencia fica com o conflito do servidor).
        if (next.baseRevision !== currentBase.current && retryOnConflict) {
          setNotice({ kind: "conflict" });
          await preview(currentBase.current, false);
          return;
        }
        setState({ status: "ready", preview: next });
      } catch (error) {
        if (!alive.current || controller.signal.aborted) return;
        const failure = replanFailureOf(error);
        if (
          failure.kind === "conflict" &&
          failure.revision !== null &&
          failure.revision !== base &&
          retryOnConflict
        ) {
          // A base da tela estava velha: a previa sai da revisao em vigor.
          setNotice({ kind: "conflict" });
          onRunChanged();
          await preview(failure.revision, false);
          return;
        }
        if (failure.kind === "notActive" || failure.kind === "legacy") {
          setNotice({ kind: failure.kind });
          setState({ status: "failed", message: "", retry: false });
          onRunChanged();
          return;
        }
        setState({
          status: "failed",
          message: operatorErrorMessage(error, t, t("deliveryRun.panel.error")),
          retry: true,
        });
      }
    },
    [onRunChanged, reason, runId, t, token],
  );

  // A previa e pedida UMA vez, ao abrir (o painel remonta por corrida). A
  // base mudar depois nao repede sozinha: quem decide e o conflito do
  // servidor, que ja traz a revisao em vigor.
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void preview(baseRevision, true);
  }, [baseRevision, preview]);

  const onFailure = (current: ReplanPreview, failure: ReplanFailure, error: unknown) => {
    switch (failure.kind) {
      case "stale":
        setNotice({ kind: "stale", changes: failure.changes });
        onRunChanged();
        void preview(failure.revision ?? current.baseRevision, true);
        return;
      case "conflict":
        setNotice({ kind: "conflict" });
        onRunChanged();
        void preview(failure.revision ?? current.baseRevision, true);
        return;
      case "expired":
        setNotice({ kind: "expired" });
        void preview(current.baseRevision, true);
        return;
      case "notActive":
      case "legacy":
        setNotice({ kind: failure.kind });
        setState({ status: "failed", message: "", retry: false });
        onRunChanged();
        return;
      case "uncertain":
        setState({ status: "uncertain", preview: current });
        return;
      default:
        setNotice({
          kind: "refused",
          message: operatorErrorMessage(error, t, t("deliveryRun.panel.refused")),
        });
        setState({ status: "ready", preview: current });
    }
  };

  const publish = async (current: ReplanPreview) => {
    if (sent.current) return;
    sent.current = true;
    setState({ status: "applying", preview: current });
    try {
      const result = await applyReplan(token, current, {
        idempotencyKey: replanApplyKey(current.previewId),
      });
      if (!alive.current) return;
      setNotice(null);
      onApplied(result);
    } catch (error) {
      if (!alive.current) return;
      onFailure(current, replanFailureOf(error), error);
    } finally {
      sent.current = false;
    }
  };

  const codeOf = (deliveryId: string | undefined, fallback?: string | null) =>
    fallback ??
    dock.stops.find((stop) => stop.id === deliveryId)?.code ??
    "—";
  const shown =
    state.status === "ready" ||
    state.status === "applying" ||
    state.status === "uncertain"
      ? state.preview
      : null;

  return (
    <section
      className="rd-replan"
      aria-label={t("deliveryRun.panel.title")}
      aria-busy={state.status === "loading" || state.status === "applying"}
    >
      <header className="rd-replan-head">
        <RouteIcon size={14} aria-hidden="true" />
        <strong>{t("deliveryRun.panel.title")}</strong>
        <small>{t(`deliveryRun.panel.reason.${reason}`)}</small>
      </header>

      {notice && <ReplanNotice notice={notice} />}

      {state.status === "loading" && (
        <p className="rd-replan-loading" role="status">
          {t("deliveryRun.panel.loading")}
        </p>
      )}

      {state.status === "failed" && (
        <div className="rd-replan-failed">
          {state.message && <p role="alert">{state.message}</p>}
          <div className="rd-replan-actions">
            <button type="button" className="rd-btn" onClick={onCancel}>
              {t("deliveryRun.panel.cancel")}
            </button>
            {state.retry && (
              <button
                type="button"
                className="rd-btn is-primary"
                onPointerDown={emberPointerDown}
                onClick={() => void preview(baseRevision, true)}
              >
                {t("deliveryRun.panel.retry")}
              </button>
            )}
          </div>
        </div>
      )}

      {shown && (
        <>
          <p className="rd-replan-start">
            {shown.startPoint.kind === "STOP"
              ? t("deliveryRun.panel.startStop", {
                  code: codeOf(shown.startPoint.deliveryId),
                  time: formatTime(shown.startPoint.at),
                })
              : shown.startPoint.kind === "POINT"
                ? t("deliveryRun.panel.startPoint", {
                    time: formatTime(shown.startPoint.at),
                  })
                : t("deliveryRun.panel.startStore", {
                    time: formatTime(shown.startPoint.at),
                  })}
          </p>
          {shown.planStartState === "UNCERTAIN" && (
            <p className="rd-replan-uncertain">
              {t("deliveryRun.panel.uncertain")}
            </p>
          )}
          <h4>{t("deliveryRun.panel.sequenceTitle")}</h4>
          {shown.keep.length > 0 ? (
            <ol className="rd-replan-keep">
              {shown.keep.map((item) => {
                const estimate = shown.estimates.find(
                  (entry) => entry.deliveryId === item.deliveryId,
                );
                const lateMin =
                  estimate?.lateSec && estimate.lateSec > 0
                    ? Math.ceil(estimate.lateSec / 60)
                    : 0;
                return (
                  <li key={item.deliveryId} data-delivery-id={item.deliveryId}>
                    <b>{item.code}</b>{" "}
                    <span>
                      {estimate?.etaAt
                        ? t("deliveryRun.panel.eta", {
                            time: formatTime(estimate.etaAt),
                          })
                        : t("deliveryRun.panel.etaUnknown")}
                    </span>
                    {lateMin > 0 && (
                      <em>
                        {" · "}
                        {t("deliveryRun.panel.late", { count: lateMin })}
                      </em>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="rd-replan-keep-empty">
              {t("deliveryRun.panel.noStops")}
            </p>
          )}
          {shown.remove.length > 0 && (
            <>
              <h4>{t("deliveryRun.panel.removedTitle")}</h4>
              <ul className="rd-replan-remove">
                {shown.remove.map((item) => (
                  <li key={item.deliveryId} data-delivery-id={item.deliveryId}>
                    {t(
                      item.reason === "CANCELLED"
                        ? "deliveryRun.panel.removedCancelled"
                        : "deliveryRun.panel.removedUnassigned",
                      { code: codeOf(item.deliveryId, item.code) },
                    )}
                    {item.disposition === "RETURN_GOODS" && (
                      <b>{` ${t("deliveryRun.panel.returnGoods")}`}</b>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="rd-replan-return">
            {shown.returnEtaAt
              ? t("deliveryRun.panel.returnEta", {
                  time: formatTime(shown.returnEtaAt),
                })
              : t("deliveryRun.panel.returnUnknown")}
          </p>
          {shown.limitations.length > 0 && (
            <ul className="rd-replan-limits">
              {shown.limitations.map((code) => (
                <li key={code} data-limitation={code}>
                  {t(`deliveryRun.panel.limitation.${code}`, {
                    defaultValue: code,
                  })}
                </li>
              ))}
            </ul>
          )}
          <p className="rd-replan-money">{t("deliveryRun.panel.money")}</p>
          <p className="rd-replan-maps">{t("deliveryRun.plan.mapsNote")}</p>
          <small className="rd-replan-valid">
            {t("deliveryRun.panel.validUntil", {
              time: formatTime(shown.validUntil),
            })}
          </small>
          {state.status === "uncertain" && (
            <p className="rd-replan-uncertain-apply" role="alert">
              {t("deliveryRun.panel.uncertainApply")}
            </p>
          )}
          <div className="rd-replan-actions">
            <button
              type="button"
              className="rd-btn"
              disabled={state.status === "applying"}
              onClick={onCancel}
            >
              {t("deliveryRun.panel.cancel")}
            </button>
            <button
              type="button"
              className="rd-btn is-primary"
              disabled={state.status === "applying"}
              onPointerDown={emberPointerDown}
              onClick={() => void publish(shown)}
            >
              {state.status === "applying"
                ? t("deliveryRun.panel.applying")
                : state.status === "uncertain"
                  ? t("deliveryRun.panel.confirmAgain")
                  : t("deliveryRun.panel.apply")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function ReplanNotice({ notice }: { notice: Notice }) {
  const { t } = useTranslation();
  if (notice.kind === "stale") {
    return (
      <div className="rd-replan-notice" data-notice="stale" role="alert">
        <TriangleAlert size={14} aria-hidden="true" />
        <p>{t("deliveryRun.panel.stale")}</p>
        {notice.changes.length > 0 && (
          <ul>
            {notice.changes.map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
        )}
        <p>{t("deliveryRun.panel.staleAgain")}</p>
      </div>
    );
  }
  return (
    <div className="rd-replan-notice" data-notice={notice.kind} role="alert">
      <TriangleAlert size={14} aria-hidden="true" />
      <p>{notice.message ?? t(`deliveryRun.panel.${notice.kind}`)}</p>
    </div>
  );
}
