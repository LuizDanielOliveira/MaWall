import { ExternalLink, FileText, Info } from "lucide-react";
import { Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { dashboardSectionPath } from "../../../../lib/dashboard-route";
import type { ProductEditor } from "../../hooks/use-product-editor";
import { Switch } from "../../ui/Switch";
import { ProductFiscalLazy } from "../fiscal-entry";

/*
 * ONDE E QUANDO VENDE: no cardapio ou nao, vendendo ou pausado, as lojas (vem
 * da categoria, so leitura) e os dois atalhos que continuam onde estao: os
 * dados fiscais (o painel fiscal de sempre, aberto aqui mesmo, so para quem
 * ve configuracoes) e o preco por canal (Integracoes).
 * Comentario sem acento (catraca de i18n).
 */
export function OndeQuando({
  id,
  editor,
  disabled,
  categoryName,
  stores,
  allStores,
  token,
  fiscal,
}: {
  id: string;
  editor: ProductEditor;
  disabled: boolean;
  categoryName: string | null;
  stores: readonly string[];
  allStores: readonly string[];
  token: string | null;
  fiscal: { canView: boolean; canManage: boolean };
}) {
  const { t } = useTranslation();
  const [fiscalOpen, setFiscalOpen] = useState(false);
  const { draft, set, patch, productId } = editor;

  return (
    <section className="cdp-card cdp-sec" id={id} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>{t("cardapio.editor.sec.onde")}</h3>
      <div className="cdp-lines">
        <div className="cdp-line-row">
          <div className="cdp-grow">
            <b>{t("cardapio.editor.onde.active")}</b>
            <small>{t("cardapio.editor.onde.activeHint")}</small>
          </div>
          <Switch
            checked={draft.isActive}
            text={t(draft.isActive ? "cardapio.editor.onde.yes" : "cardapio.editor.onde.no")}
            label={t("cardapio.editor.onde.active")}
            disabled={disabled}
            onChange={(next) => patch({ isActive: next, isAvailable: next })}
          />
        </div>
        <div className="cdp-line-row">
          <div className="cdp-grow">
            <b>{t("cardapio.editor.onde.selling")}</b>
            <small>{t("cardapio.editor.onde.sellingHint")}</small>
          </div>
          {draft.isActive ? (
            <Switch
              checked={draft.isAvailable}
              text={t(draft.isAvailable ? "cardapio.state.selling" : "cardapio.state.paused")}
              label={t("cardapio.editor.onde.selling")}
              disabled={disabled}
              onChange={(next) => set("isAvailable", next)}
            />
          ) : (
            <span className="cdp-tag is-warn">{t("cardapio.state.offMenu")}</span>
          )}
        </div>
        <div className="cdp-line-row">
          <div className="cdp-grow">
            <b>{t("cardapio.editor.onde.stores")}</b>
            <small>
              {categoryName
                ? t("cardapio.editor.onde.storesHint", { name: categoryName })
                : t("cardapio.editor.onde.storesNone")}
            </small>
          </div>
          <div className="cdp-tags">
            {allStores.map((store) => (
              <span key={store} className={`cdp-tag${stores.includes(store) ? " is-ok" : " is-dim"}`}>
                {store}
              </span>
            ))}
          </div>
        </div>
      </div>
      {fiscal.canView && (
        <div className="cdp-line-row is-top">
          <div className="cdp-grow">
            <b>{t("cardapio.editor.onde.fiscal")}</b>
            <small>{productId ? t("cardapio.editor.onde.fiscalHint") : t("cardapio.editor.onde.fiscalSaveFirst")}</small>
          </div>
          <button
            type="button"
            className="cdp-btn"
            aria-expanded={fiscalOpen}
            disabled={!productId || !token}
            onClick={() => setFiscalOpen((open) => !open)}
          >
            <FileText aria-hidden="true" />
            {t(fiscalOpen ? "cardapio.editor.onde.fiscalClose" : "cardapio.editor.onde.fiscalOpen")}
          </button>
        </div>
      )}
      {fiscalOpen && productId && token && (
        <div className="cdp-embed">
          <Suspense fallback={<p role="status">{t("cardapio.editor.loading")}</p>}>
            <ProductFiscalLazy key={productId} expanded token={token} productId={productId} canManage={fiscal.canManage} />
          </Suspense>
        </div>
      )}
      <div className="cdp-note">
        <Info aria-hidden="true" />
        <span>
          {t("cardapio.editor.onde.channelHint")}{" "}
          <a className="cdp-link" href={dashboardSectionPath("integrations")}>
            {t("cardapio.editor.onde.channelOpen")}
            <ExternalLink aria-hidden="true" />
          </a>
        </span>
      </div>
    </section>
  );
}
