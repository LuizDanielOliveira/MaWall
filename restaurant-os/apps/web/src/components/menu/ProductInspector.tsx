import { Suspense, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronDown,
  Copy,
  ImageOff,
  Pause,
  Pencil,
  Play,
  Power,
  X,
} from "lucide-react";
import type { KitchenStation, Product } from "../../lib/api";
import type { IssueKind, ProductState } from "../../lib/menu-product-state";
import { formatCurrency, formatDateTime } from "../../ui/formatters";
import { useMenuPanelDialog } from "./use-menu-panel-dialog";
import { AuthContext } from "../../auth/use-auth";
import { useTabList } from "../../ui/use-tab-list";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
const ProductLinkedPanels = retryableLazyComponent(() => import("./ProductLinkedPanels").then(module => ({ default: module.ProductLinkedPanels })));

/** Quantas pendências cabem antes de a lista virar um relatório. */
const MAX_ISSUES = 3;

const KIND_ORDER: Record<IssueKind, number> = {
  BLOCK: 0,
  ATTENTION: 1,
  POLISH: 2,
};

/** A frase do "pode vender" sem ressalva: diz o mesmo que o selo ao lado. */
const PLAIN_SELLING = "menu.state.explain.selling";

/**
 * Inspetor do produto.
 *
 * O que ele NÃO é: um formulário. A versão anterior empilhava tudo numa coluna
 * estreita com metros de rolagem, e no fim ninguém editava ali nem lia dali.
 * Aqui ele responde uma pergunta — "posso vender isso, e se não, por quê" — e
 * manda para o editor quando a resposta exige mudar cadastro. As escolhas do
 * cliente (grupos de opcoes) tem uma acao propria de vinculo, que ocupa o lugar
 * do resumo de personalizacao quando ha sessao para gravar.
 *
 * O teto de três pendências é deliberado. Um item recém-cadastrado tem seis, e
 * listar as seis transforma diagnóstico em lição de casa: as três primeiras já
 * ordenam o trabalho, e o resto aparece como contagem.
 */
export function ProductInspector({
  token,
  product,
  state,
  station,
  canManage,
  canViewInventory,
  canManageInventory,
  busy,
  onEdit,
  onToggleAvailability,
  onToggleActive,
  onDuplicate,
  onClose,
}: {
  token: string | null;
  product: Product | null;
  state: ProductState | null;
  station: KitchenStation | null;
  canManage: boolean;
  canViewInventory: boolean;
  canManageInventory: boolean;
  busy: boolean;
  onEdit: () => void;
  onToggleAvailability: () => void;
  onToggleActive: () => void;
  onDuplicate: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [checksOpen, setChecksOpen] = useState(false);
  const auth = useContext(AuthContext);
  const sections = ["data", "media", ...(canViewInventory ? ["composition"] : []), "modifiers", ...(auth?.user?.permissions.includes("settings.view") ? ["fiscal"] : [])];
  const [section, setSection] = useState("data");
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  const sectionTabs = useTabList({ items: sections, active: section, onChange: (next: string) => { setSection(next); setVisited(current => new Set([...current, next])); } });
  const dialog = useMenuPanelDialog(onClose, Boolean(product && state));

  if (!product || !state) {
    return (
      <aside
        className="mw-inspector is-empty"
        aria-label={t("menu.workspace.inspector.aria")}
      >
        <p>{t("menu.workspace.inspector.empty")}</p>
      </aside>
    );
  }

  const issues = [...state.issues].sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
  );
  const shown = issues.slice(0, MAX_ISSUES);
  const hidden = issues.length - shown.length;

  return (
    <aside
      className="mw-inspector mw-product-inspector"
      {...dialog}
      aria-label={t("menu.workspace.inspector.aria")}
    >
      <header className="mw-inspector__head">
        <span className="mw-inspector__thumb" aria-hidden="true">
          {product.imageUrl ? (
            <img src={product.imageUrl} alt="" />
          ) : (
            <ImageOff size={18} />
          )}
        </span>
        <div>
          <strong>{product.name}</strong>
          <small>{product.sku ?? t("menu.workspace.list.noSku")}</small>
        </div>
        <button
          type="button"
          className="mw-icon-btn"
          onClick={onClose}
          aria-label={t("menu.workspace.inspector.close")}
        >
          <X size={16} />
        </button>
      </header>

      <div className="mw-editor-tabs" {...sectionTabs.listProps} aria-label={t("menu.editor.sections")}>
        {sections.map(key => <button key={key} type="button" {...sectionTabs.tabProps(key)}>{t(`menu.editor.tabs.${key}`)}</button>)}
      </div>
      <div className="mw-editor-body" {...sectionTabs.panelProps}>
      <div className="mw-inspector__overview" hidden={section !== "data"}>
      {/* O estado final e a frase que o explica ficam juntos e no topo: é a
          resposta que traz a pessoa até aqui. */}
      <div className={`mw-inspector__state is-${state.state.toLowerCase()}`}>
        <span className="mw-state">
          <i aria-hidden="true" />
          {t(`menu.state.badge.${state.state.toLowerCase()}`)}
        </span>
        {/* No "pode vender" sem ressalva a frase so repetiria o selo. */}
        {state.explanation.key === PLAIN_SELLING ? null : (
          <p>{t(state.explanation.key, state.explanation.params)}</p>
        )}
      </div>

      <dl className="mw-inspector__facts">
        <div>
          <dt>{t("menu.workspace.inspector.price")}</dt>
          <dd>{formatCurrency(product.priceCents)}</dd>
        </div>
        <div>
          <dt>{t("menu.workspace.inspector.margin")}</dt>
          <dd className={state.marginPercent === null ? "is-unknown" : ""}>
            {state.marginPercent === null
              ? t("menu.workspace.list.marginUnknown")
              : `${state.marginPercent.toFixed(0)}%`}
          </dd>
        </div>
        <div>
          <dt>{t("menu.workspace.inspector.category")}</dt>
          <dd>
            {product.category?.name ?? t("menu.workspace.list.noCategory")}
          </dd>
        </div>
        <div>
          <dt>{t("menu.workspace.inspector.station")}</dt>
          <dd>
            {station?.name ??
              (product.fallbackStation
                ? t("menu.workspace.list.defaultStation", {
                    name: product.fallbackStation.name,
                  })
                : t("menu.workspace.list.noStation"))}
          </dd>
        </div>
        <div>
          <dt>{t("menu.workspace.inspector.prepTime")}</dt>
          <dd>
            {product.preparationTimeMinutes
              ? t("menu.workspace.inspector.minutes", {
                  count: product.preparationTimeMinutes,
                })
              : "—"}
          </dd>
        </div>
        <div>
          <dt>{t("menu.workspace.inspector.updated")}</dt>
          <dd>{formatDateTime(product.updatedAt)}</dd>
        </div>
      </dl>

      {/* Tudo certo é UMA linha, não seis caixas verdes repetindo sucesso. */}
      {issues.length === 0 ? (
        <p className="mw-inspector__ready">
          <Check size={15} />
          {t("menu.workspace.inspector.readyLine", {
            count: state.checksPassed,
          })}
        </p>
      ) : (
        <section className="mw-inspector__block">
          <h4>{t("menu.workspace.inspector.issuesTitle")}</h4>
          <ul className="mw-issues">
            {shown.map((issue) => (
              <li key={issue.id} className={`is-${issue.kind.toLowerCase()}`}>
                <i aria-hidden="true" />
                <span>
                  {t(issue.key, issue.params)}
                  <em>{t(`menu.state.kind.${issue.kind.toLowerCase()}`)}</em>
                </span>
              </li>
            ))}
          </ul>
          {hidden > 0 && (
            <p className="mw-muted">
              {t("menu.workspace.inspector.moreIssues", { count: hidden })}
            </p>
          )}

          {state.checksPassed > 0 && (
            <div className="mw-collapse">
              <button
                type="button"
                onClick={() => setChecksOpen((open) => !open)}
                aria-expanded={checksOpen}
              >
                <ChevronDown
                  size={14}
                  className={checksOpen ? "is-open" : ""}
                />
                {t("menu.workspace.inspector.checksDone", {
                  count: state.checksPassed,
                })}
              </button>
            </div>
          )}
        </section>
      )}

      </div>
      <div hidden={section !== "media"} className="mw-inspector__media">
        {product.imageUrl ? <img src={product.imageUrl} alt={product.name} /> : <p className="mw-muted">{t("menu.editor.noMedia")}</p>}
        <div className="mw-inspector__gallery">{product.galleryImageUrls?.map(url => <img key={url} src={url} alt={product.name} loading="lazy" />)}</div>
        {product.videoUrl && <video src={product.videoUrl} controls playsInline preload="none" poster={product.imageUrl ?? undefined} />}
      </div>
      {sections.filter(key => !["data", "media"].includes(key)).map(key => <div key={key} hidden={section !== key} className="mw-linked-panel">
        {visited.has(key) && <Suspense fallback={<p role="status">{t("menu.editor.loading")}</p>}><ProductLinkedPanels section={key} product={product} token={token} canManage={canManage} canViewInventory={canViewInventory} canManageInventory={canManageInventory} /></Suspense>}
      </div>)}
      </div>

      {canManage && (
        <footer className="mw-inspector__actions">
          <button type="button" className="mw-btn is-primary" onClick={onEdit}>
            <Pencil size={14} />
            {t("menu.workspace.inspector.actions.edit")}
          </button>
          <button
            type="button"
            className="mw-btn"
            disabled={busy}
            onClick={onToggleAvailability}
          >
            {product.isAvailable ? <Pause size={14} /> : <Play size={14} />}
            {product.isAvailable
              ? t("menu.workspace.inspector.actions.pause")
              : t("menu.workspace.inspector.actions.resume")}
          </button>
          <button type="button" className="mw-btn" onClick={onDuplicate}>
            <Copy size={14} />
            {t("menu.workspace.inspector.actions.duplicate")}
          </button>
          <button
            type="button"
            className="mw-btn is-danger"
            disabled={busy}
            onClick={onToggleActive}
          >
            <Power size={14} />
            {product.isActive
              ? t("menu.workspace.inspector.actions.deactivate")
              : t("menu.workspace.inspector.actions.activate")}
          </button>
        </footer>
      )}
    </aside>
  );
}
