import { Percent, X } from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { Category, KitchenStation, Product } from "../../../../lib/api";
import { useSectionPortalTarget } from "../../../../lib/section-portals";
import type { BulkActions, BulkOutcome, Line } from "../../hooks/use-bulk-actions";
import { sortCategories } from "../../model/agrupar";
import { Popover } from "../../ui/Popover";

/*
 * A BARRA DOS MARCADOS: aparece embaixo quando ha produto marcado, com as
 * acoes em lote. "Tirar do cardapio" pede confirmacao na PROPRIA barra (nada
 * de janela por cima). O retorno de cada acao (quem ficou de fora, quem
 * falhou e o porque) mora aqui tambem. Vai num portal da secao: dentro da
 * pagina, um ancestral com `transform` prende o `position: fixed`.
 * Comentario sem acento (catraca de i18n).
 */

type Menu = "category" | "station" | null;

export function BulkBar({
  selected,
  categories,
  stations,
  bulk,
  lines,
  onOutcome,
  onClear,
  onReajuste,
  storesText = null,
}: {
  selected: readonly Product[];
  categories: readonly Category[];
  /** Em "todas as lojas": as lojas da categoria (nomes iguais em lojas diferentes). */
  storesText?: ((category: Category) => string) | null;
  stations: readonly KitchenStation[];
  bulk: BulkActions;
  lines: readonly Line[];
  onOutcome: (outcome: BulkOutcome | null) => void;
  onClear: () => void;
  onReajuste: () => void;
}) {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const [menu, setMenu] = useState<Menu>(null);
  const categoryButton = useRef<HTMLButtonElement | null>(null);
  const stationButton = useRef<HTMLButtonElement | null>(null);
  const busy = bulk.busy !== null;
  const activeCount = selected.filter((product) => product.isActive).length;
  // So aparece o que tem o que fazer: "Pausar" com alguem vendendo, "Voltar a vender" com alguem parado.
  const canPause = selected.some((product) => product.isActive && product.isAvailable);
  const canResume = selected.some((product) => !product.isActive || !product.isAvailable);
  const portal = useSectionPortalTarget();

  const run = async (work: () => Promise<BulkOutcome | null>) => {
    setMenu(null);
    setConfirm(false);
    onOutcome(await work());
  };

  if (!portal) return null;
  return createPortal(
    <div className="cdp-bulk" data-ui-version="2" data-ui-scope="portal" role="region" aria-label={t("cardapio.bulk.label")} aria-busy={busy || undefined}>
      <div className="cdp-bulk-row">
        <strong>{t("cardapio.bulk.count", { count: selected.length })}</strong>
        {confirm ? (
          <>
            <span className="cdp-bulk-ask">{t("cardapio.bulk.askOff", { count: activeCount })}</span>
            <button type="button" className="cdp-btn" disabled={busy} onClick={() => setConfirm(false)}>
              {t("cardapio.bulk.keep")}
            </button>
            <button
              type="button"
              className="cdp-btn is-danger"
              disabled={busy || !activeCount}
              onClick={() => void run(() => bulk.runServer("deactivate", selected))}
            >
              {t("cardapio.bulk.confirmOff", { count: activeCount })}
            </button>
          </>
        ) : (
          <>
            {canPause && (
              <button type="button" className="cdp-btn" disabled={busy} onClick={() => void run(() => bulk.runServer("pause", selected))}>
                {t("cardapio.bulk.pause")}
              </button>
            )}
            {canResume && (
              <button type="button" className="cdp-btn" disabled={busy} onClick={() => void run(() => bulk.runServer("resume", selected))}>
                {t("cardapio.bulk.resume")}
              </button>
            )}
            <button type="button" className="cdp-btn" disabled={busy} onClick={onReajuste}>
              <Percent aria-hidden="true" />
              {t("cardapio.bulk.reajuste")}
            </button>
            <button
              ref={categoryButton}
              type="button"
              className="cdp-btn"
              aria-haspopup="menu"
              aria-expanded={menu === "category"}
              disabled={busy}
              onClick={() => setMenu((current) => (current === "category" ? null : "category"))}
            >
              {t("cardapio.bulk.category")}
            </button>
            <button
              ref={stationButton}
              type="button"
              className="cdp-btn"
              aria-haspopup="menu"
              aria-expanded={menu === "station"}
              disabled={busy}
              onClick={() => setMenu((current) => (current === "station" ? null : "station"))}
            >
              {t("cardapio.bulk.station")}
            </button>
            {activeCount > 0 && (
              <button type="button" className="cdp-btn cdp-bulk-off" disabled={busy} onClick={() => setConfirm(true)}>
                {t("cardapio.bulk.off")}
              </button>
            )}
          </>
        )}
        <button type="button" className="cdp-btn is-icon" aria-label={t("cardapio.bulk.clear")} disabled={busy} onClick={onClear}>
          <X aria-hidden="true" />
        </button>
      </div>
      {busy && (
        <p className="cdp-line is-ok" role="status">
          {t("cardapio.bulk.saving")}
        </p>
      )}
      {!busy &&
        lines.map((line) => (
          <p key={line.key} className={`cdp-line is-${line.tone}`} role={line.tone === "bad" ? "alert" : "status"}>
            {t(line.key, line.params)}
          </p>
        ))}
      {menu === "category" && (
        <Popover anchor={categoryButton.current} title={t("cardapio.bulk.whichCategory")} onClose={() => setMenu(null)}>
          {sortCategories(categories).map((category) => (
            <button
              key={category.id}
              type="button"
              role="menuitem"
              onClick={() => void run(() => bulk.runMany("category", selected, () => category.id, category.name))}
            >
              <span>{category.name}</span>
              {(storesText || !category.isActive) && (
                <small>
                  {[storesText?.(category), category.isActive ? null : t("cardapio.editor.ess.categoryOffSuffix")]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              )}
            </button>
          ))}
        </Popover>
      )}
      {menu === "station" && (
        <Popover anchor={stationButton.current} title={t("cardapio.bulk.whichStation")} onClose={() => setMenu(null)}>
          {stations
            .filter((station) => station.isActive)
            .map((station) => (
              <button
                key={station.id}
                type="button"
                role="menuitem"
                onClick={() => void run(() => bulk.runMany("station", selected, () => station.id, station.name))}
              >
                <span>{station.name}</span>
              </button>
            ))}
        </Popover>
      )}
    </div>,
    portal,
  );
}
