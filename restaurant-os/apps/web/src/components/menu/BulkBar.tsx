import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Play, Power, X } from "lucide-react";
import type { Product } from "../../lib/api";
import type { ProductState } from "../../lib/menu-product-state";

export type BulkAction = "pause" | "resume" | "deactivate";

export type BulkOutcome = {
  productId: string;
  name: string;
  reason?: string;
};

/**
 * Barra de seleção.
 *
 * Ela SUBSTITUI a toolbar em vez de somar a ela: manter busca, ordenação e
 * filtro visíveis durante uma ação em massa convida a mudar o conjunto no meio
 * do caminho, e a ação sai por cima de outros produtos.
 *
 * Duas coisas que a versão anterior não tinha e que são o motivo desta tela
 * existir: o IMPACTO antes de confirmar, e o RESULTADO POR ITEM depois. Um
 * "Operação concluída" genérico sobre 40 produtos esconde os 3 que falharam —
 * e ninguém vai conferir os 40 um a um para achá-los.
 */
export function BulkBar({
  selected,
  states,
  running,
  failures,
  onRun,
  onClear,
  onDismissFailures,
}: {
  selected: Product[];
  states: Map<string, ProductState>;
  running: boolean;
  failures: BulkOutcome[] | null;
  onRun: (action: BulkAction) => void;
  onClear: () => void;
  onDismissFailures: () => void;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<BulkAction | null>(null);

  const stations = new Set(
    selected.map((product) => product.kitchenStationId).filter(Boolean),
  );
  const blocked = selected.filter(
    (product) => states.get(product.id)?.state === "BLOCKED",
  ).length;

  return (
    <div className="mw-bulk" role="region" aria-live="polite">
      <div className="mw-bulk__line">
        <strong>
          {t("menu.workspace.bulk.selected", { count: selected.length })}
        </strong>

        {pending === null ? (
          <>
            <button
              type="button"
              className="mw-btn"
              onClick={() => setPending("pause")}
            >
              <Pause size={14} />
              {t("menu.workspace.bulk.pause")}
            </button>
            <button
              type="button"
              className="mw-btn"
              onClick={() => setPending("resume")}
            >
              <Play size={14} />
              {t("menu.workspace.bulk.resume")}
            </button>
            <button
              type="button"
              className="mw-btn is-danger"
              onClick={() => setPending("deactivate")}
            >
              <Power size={14} />
              {t("menu.workspace.bulk.deactivate")}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="mw-btn is-primary"
              disabled={running}
              onClick={() => {
                onRun(pending);
                setPending(null);
              }}
            >
              {running
                ? t("menu.workspace.bulk.running")
                : t("menu.workspace.bulk.confirm")}
            </button>
            <button
              type="button"
              className="mw-btn"
              onClick={() => setPending(null)}
            >
              {t("menu.workspace.bulk.cancel")}
            </button>
          </>
        )}

        <button
          type="button"
          className="mw-icon-btn"
          onClick={onClear}
          aria-label={t("menu.workspace.bulk.clear")}
        >
          <X size={15} />
        </button>
      </div>

      {/* Impacto ANTES de confirmar. Quantos itens, quantas estações mudam de
          carga, e quantos já estavam bloqueados — este último importa porque
          "disponibilizar 12" sobre 5 bloqueados entrega 7, e quem clicou
          precisa saber disso antes, não depois. */}
      {pending !== null && (
        <p className="mw-bulk__impact">
          <span>{t("menu.workspace.bulk.impactTitle")}:</span>{" "}
          {t("menu.workspace.bulk.impactProducts", { count: selected.length })}
          {stations.size > 0 && (
            <>
              {" · "}
              {t("menu.workspace.bulk.impactStations", { count: stations.size })}
            </>
          )}
          {blocked > 0 && (
            <>
              {" · "}
              <em>{t("menu.workspace.bulk.impactBlocked", { count: blocked })}</em>
            </>
          )}
        </p>
      )}

      {failures && failures.length > 0 && (
        <div className="mw-bulk__failures">
          <ul>
            {failures.map((failure) => (
              <li key={failure.productId}>
                {t("menu.workspace.bulk.failedItem", {
                  name: failure.name,
                  reason: failure.reason ?? "—",
                })}
              </li>
            ))}
          </ul>
          <button type="button" className="mw-icon-btn" onClick={onDismissFailures}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
