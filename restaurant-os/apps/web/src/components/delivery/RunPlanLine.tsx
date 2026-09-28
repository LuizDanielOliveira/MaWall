import { useTranslation } from "react-i18next";
import { Route as RouteIcon, TriangleAlert } from "lucide-react";
import { emberPointerDown } from "../../ui/press-ember";
import { formatTime } from "../../ui/formatters";
import type { DockRun } from "./delivery-dock-views";
import { replanOffered } from "./run-replan-model";
import "./run-replan.css";

/**
 * A LINHA DO PLANO DA CORRIDA (Entregas V3 5.6), no cartao e no inspetor.
 *
 *  - "Rota a revisar" quando a referencia do servidor acusou divergencia
 *    (`progress.needsReview`): parada tirada, ordem da rua, endereco. So o
 *    servidor decide; a tela nao compara nada.
 *  - "Revisar a corrida" para quem pode despachar (`delivery.dispatch`, D12),
 *    na corrida persistida que esta na rua. No cartao, so com divergencia; no
 *    inspetor, sempre que a corrida pode ser revisada (`offerAlways`).
 *  - "Rota publicada 20:10 · recebida no celular 20:10 · ciencia pendente"
 *    depois de um replanejamento (revisao 2 em diante). "Recebida" e
 *    "ciencia" sao carimbos do portal (5.7): sem eles, a frase diz que ainda
 *    nao chegou, e a ciencia so aparece quando o servidor a pede.
 *
 * O texto e da parte `deliveryRun`, que chega com o cartao e com o inspetor.
 */
export function RunPlanLine({
  dock,
  canReplan,
  offerAlways = false,
  onReplan,
}: {
  dock: Pick<DockRun, "id" | "legacy" | "phase" | "plan" | "progress">;
  canReplan: boolean;
  offerAlways?: boolean;
  onReplan: (runId: string) => void;
}) {
  const { t } = useTranslation();
  const { plan, progress } = dock;
  const review = progress?.needsReview === true;
  const offer =
    canReplan && (review || offerAlways) && replanOffered(dock);
  const published =
    plan && plan.revision > 1 && plan.appliedAt ? plan : null;
  if (!review && !offer && !published) return null;
  const reasons = (progress?.divergence ?? []).map((code) =>
    t(`deliveryRun.review.divergence.${code}`, { defaultValue: "" }),
  );
  const status = published
    ? [
        t("deliveryRun.plan.published", {
          time: formatTime(published.appliedAt as string),
        }),
        published.receivedAt
          ? t("deliveryRun.plan.received", {
              time: formatTime(published.receivedAt),
            })
          : t("deliveryRun.plan.notReceived"),
        published.acknowledgedAt
          ? t("deliveryRun.plan.acknowledged", {
              time: formatTime(published.acknowledgedAt),
            })
          : published.ackRequired
            ? t("deliveryRun.plan.ackPending")
            : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  return (
    <div className="rd-run-plan" data-review={review ? "" : undefined}>
      {review && (
        <em className="rd-run-plan-chip" title={reasons.filter(Boolean).join(" · ")}>
          <TriangleAlert size={12} aria-hidden="true" />
          {t("deliveryRun.review.chip")}
          {reasons[0] ? <span>{` · ${reasons[0]}`}</span> : null}
        </em>
      )}
      {status && (
        <small
          className="rd-run-plan-status"
          data-ack={
            published?.ackRequired && !published.acknowledgedAt
              ? "pending"
              : undefined
          }
          title={t("deliveryRun.plan.mapsNote")}
        >
          {status}
        </small>
      )}
      {offer && (
        <button
          type="button"
          className="rd-btn rd-run-replan"
          onPointerDown={emberPointerDown}
          onClick={() => onReplan(dock.id)}
        >
          <RouteIcon size={14} aria-hidden="true" />
          {t("deliveryRun.review.cta")}
        </button>
      )}
    </div>
  );
}
