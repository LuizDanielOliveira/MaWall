import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../lib/api";
import { useSectionPortalTarget } from "../../../../lib/section-portals";
import { useDialogLifecycle } from "../../../../ui/dialog-lifecycle";
import type { BulkOutcome, Line } from "../../hooks/use-bulk-actions";
import { formatMoney, moneyParts } from "../../model/dinheiro";
import {
  averageChange,
  DEFAULT_RULE,
  newPrice,
  zeroedRows,
  type ReajusteMode,
  type ReajusteRule,
  type ReajusteSign,
} from "../../model/reajuste";
import { joinList } from "../../model/texto";
import { Seg } from "../../ui/Seg";
import "./reajuste.css";

/*
 * O REAJUSTE EM LOTE (pedaco proprio, sob demanda): subir ou baixar em % ou
 * em dinheiro, terminar em ,90, e o antes e o depois de cada produto antes de
 * aplicar. Nada muda ate "Aplicar". Aplicar manda um PATCH por produto; se
 * algum falhar, o dialogo fica aberto so com os que faltam e o porque.
 * Comentario sem acento (catraca de i18n).
 */

/** O que se reajusta: um produto, ou (Pizza, onda 8) o sabor de um tamanho. */
export type ReajusteItem = Pick<Product, "id" | "name" | "priceCents">;

export type ReajusteDialogProps = {
  products: readonly ReajusteItem[];
  skipped: number;
  busy: boolean;
  /** O titulo, quando nao sao produtos ("Reajustar Grande"). */
  title?: string;
  /** Em "todas as lojas": a loja de cada item, ao lado do nome (nomes se repetem entre lojas). */
  storeOf?: (item: ReajusteItem) => string | null;
  onApply: (rows: readonly { product: ReajusteItem; next: number }[], rule: ReajusteRule) => Promise<BulkOutcome | null>;
  onClose: () => void;
};

export default function ReajusteDialog({ products, skipped, busy, title, storeOf, onApply, onClose }: ReajusteDialogProps) {
  const { t, i18n } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const leadId = useId();
  const [rule, setRule] = useState<ReajusteRule>(DEFAULT_RULE);
  const [pending, setPending] = useState<ReadonlySet<string> | null>(null);
  const [lines, setLines] = useState<readonly Line[]>([]);
  const portal = useSectionPortalTarget();
  useDialogLifecycle(ref, () => {
    if (!busy) onClose();
  });
  const overlayRef = useRef<HTMLDivElement | null>(null);
  // Entrada com mola: a classe liga no quadro seguinte (sem ela, tudo visivel).
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => overlayRef.current?.classList.add("is-in"));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const rows = useMemo(
    () =>
      products
        .filter((product) => !pending || pending.has(product.id))
        .map((product) => ({ product, old: product.priceCents, next: newPrice(product.priceCents, rule) })),
    [products, pending, rule],
  );
  // Preco <= 0 nunca grava: com algum, o Aplicar trava e a frase diz quem.
  const zeroed = zeroedRows(rows);
  const average = averageChange(rows);
  const percent = new Intl.NumberFormat(i18n.language, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    signDisplay: "always",
  }).format(average);
  const set = (patch: Partial<ReajusteRule>) => setRule((current) => ({ ...current, ...patch }));

  async function apply() {
    if (zeroed.length) return;
    const outcome = await onApply(rows, rule);
    if (!outcome) return;
    if (!outcome.keepIds.length) {
      onClose();
      return;
    }
    setPending(new Set(outcome.keepIds));
    setLines(outcome.lines);
  }

  const diff = (old: number, next: number) => {
    if (old === next) return t("cardapio.reajuste.same");
    return `${next > old ? "+" : "−"}${formatMoney(Math.abs(next - old))}`;
  };

  return createPortal(
    <div
      ref={overlayRef}
      className="cdp-ov"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div ref={ref} className="cdp-dlg" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={leadId} tabIndex={-1}>
        <header>
          <h3 id={titleId}>{title ?? t("cardapio.reajuste.title", { count: rows.length })}</h3>
          <p id={leadId}>
            {t("cardapio.reajuste.lead")}
            {skipped > 0 && ` ${t("cardapio.reajuste.skipped", { count: skipped })}`}
          </p>
          <div className="cdp-dlg-ctl">
            <Seg<ReajusteSign>
              label={t("cardapio.reajuste.signLabel")}
              value={rule.sign}
              onChange={(sign) => set({ sign })}
              options={[
                { value: "+", label: t("cardapio.reajuste.up") },
                { value: "-", label: t("cardapio.reajuste.down") },
              ]}
            />
            <input
              className="cdp-dlg-val"
              type="text"
              inputMode="decimal"
              value={rule.value}
              aria-label={t("cardapio.reajuste.valueLabel")}
              onChange={(event) => set({ value: event.target.value })}
            />
            <Seg<ReajusteMode>
              label={t("cardapio.reajuste.modeLabel")}
              value={rule.mode}
              onChange={(mode) => set({ mode })}
              options={[
                { value: "pct", label: t("cardapio.reajuste.pct") },
                { value: "abs", label: moneyParts(0).symbol },
              ]}
            />
            <label className="cdp-ckl">
              <input type="checkbox" checked={rule.round} onChange={(event) => set({ round: event.target.checked })} />
              {t("cardapio.reajuste.round")}
            </label>
          </div>
        </header>
        <div className="cdp-dlg-tb">
          {rows.length ? (
            <table>
              <thead className="sr-only">
                <tr>
                  <th scope="col">{t("cardapio.reajuste.colName")}</th>
                  <th scope="col">{t("cardapio.reajuste.colOld")}</th>
                  <th scope="col">{t("cardapio.reajuste.colNew")}</th>
                  <th scope="col">{t("cardapio.reajuste.colDiff")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const store = storeOf?.(row.product) ?? null;
                  return (
                    <tr key={row.product.id}>
                      <td>
                        <span className="cdp-dlg-nm">{row.product.name}</span>
                        {store && <small className="cdp-dlg-store">{store}</small>}
                      </td>
                      <td>
                        <s>{formatMoney(row.old)}</s>
                      </td>
                      <td>
                        <b>{formatMoney(row.next)}</b>
                      </td>
                      <td className={row.next > row.old ? "is-up" : row.next < row.old ? "is-dn" : undefined}>
                        {diff(row.old, row.next)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="cdp-dlg-none">{t("cardapio.reajuste.none")}</p>
          )}
        </div>
        <footer>
          <div className="cdp-dlg-sum">
            <p>{t("cardapio.reajuste.summary", { count: rows.length, percent })}</p>
            {zeroed.length > 0 && (
              <small className="cdp-line is-bad" role="alert">
                {t("cardapio.reajuste.zeroed", {
                  count: zeroed.length,
                  names: joinList(i18n.language, zeroed.map((row) => row.product.name)),
                })}
              </small>
            )}
            {lines.map((line) => (
              <small key={line.key} className={`cdp-line is-${line.tone}`} role={line.tone === "bad" ? "alert" : "status"}>
                {t(line.key, line.params)}
              </small>
            ))}
          </div>
          <button type="button" className="cdp-btn" disabled={busy} onClick={onClose}>
            {t("cardapio.reajuste.cancel")}
          </button>
          <button
            type="button"
            className="cdp-btn is-pri"
            disabled={busy || !rows.length || zeroed.length > 0}
            aria-busy={busy || undefined}
            onClick={() => void apply()}
          >
            {t(pending ? "cardapio.reajuste.retry" : "cardapio.reajuste.apply", { count: rows.length })}
          </button>
        </footer>
      </div>
    </div>,
    portal ?? document.body,
  );
}
