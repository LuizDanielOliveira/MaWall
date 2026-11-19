import { ArrowLeft, Copy } from "lucide-react";
import { useContext, useEffect, useId, useMemo, useRef, useState, type MutableRefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AuthContext } from "../../../auth/use-auth";
import { useMenuEditorGuard } from "../../../components/menu/menu-navigation";
import { api, type Category, type ModifierGroup, type Product } from "../../../lib/api";
import { MAIN_STORE_ID } from "../../../lib/brand-lens";
import { authenticationTransitionPending } from "../../../lib/authorization-session";
import { i18nTranslate, operatorErrorMessage } from "../../../lib/operator-error";
import type { CardapioData } from "../hooks/use-cardapio-data";
import { useProductEditor, type EditorTarget } from "../hooks/use-product-editor";
import { useSectionSpy } from "../hooks/use-section-spy";
import { storesOfCategory } from "../model/lojas";
import {
  buildProductInput,
  defaultStationIdOf,
  draftProblem,
  type DraftProblem,
} from "../model/product-payload";
import { sortCategories } from "../model/agrupar";
import { joinList } from "../model/texto";
import { PhonePreview } from "./PhonePreview";
import { SectionNav } from "./SectionNav";
import { Essencial } from "./sections/Essencial";
import { Midia } from "./sections/Midia";
import { OndeQuando } from "./sections/OndeQuando";
import "./cardapio-editor.css";

/*
 * A PAGINA DO PRODUTO (pedaco proprio, sob demanda): barra fixa com o nome,
 * o estado (nao salvo, sair sem salvar?) e o Salvar; navegacao por secao; as
 * secoes; e o celular do cliente ao vivo ao lado.
 * - Salvar manda o MESMO corpo do formulario de antes (`buildProductInput`,
 *   com teste de paridade). Criar ou atualizar decide so pela identidade.
 * - Sair com mudanca pergunta na propria barra; trocar de lugar, de loja ou
 *   de tela passa pela guarda de rascunho do cardapio.
 * Comentario sem acento (catraca de i18n).
 */

export type ProductPageProps = {
  target: EditorTarget;
  data: CardapioData;
  token: string | null;
  canManage: boolean;
  initialCategoryId: string;
  requireCategory: boolean;
  leaveRef: MutableRefObject<((go: () => void) => void) | null>;
  onClose: () => void;
  onSaved: (product: Product) => void;
};

type SectionKey = "ess" | "foto" | "onde";
const SECTIONS: readonly SectionKey[] = ["ess", "foto", "onde"];
const FIELD_SECTION: Record<DraftProblem["field"], SectionKey> = {
  name: "ess",
  categoryId: "ess",
  prepTime: "ess",
  videoUrl: "foto",
  gallery: "foto",
};

export default function ProductPage({
  target,
  data,
  token,
  canManage,
  initialCategoryId,
  requireCategory,
  leaveRef,
  onClose,
  onSaved,
}: ProductPageProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const auth = useContext(AuthContext);
  const base = useId();
  const barRef = useRef<HTMLDivElement | null>(null);
  const editor = useProductEditor(target, {
    initialCategoryId,
    defaultStationId: defaultStationIdOf(data.stations),
  });
  const { draft, dirty, source, productId } = editor;
  const [tagDraft, setTagDraft] = useState("");
  const [mediaBusy, setMediaBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<(() => void) | null>(null);
  const changed = dirty || Boolean(tagDraft.trim());
  useMenuEditorGuard(changed, saving || mediaBusy);

  const ids = useMemo(() => Object.fromEntries(SECTIONS.map((key) => [key, `${base}-${key}`])) as Record<SectionKey, string>, [base]);
  const spy = useSectionSpy(
    SECTIONS.map((key) => ids[key]),
    barRef,
  );

  // Quem sai da pagina (voltar, outro lugar do cardapio) pergunta aqui.
  const latest = useRef({ changed, busy: saving || mediaBusy });
  latest.current = { changed, busy: saving || mediaBusy };
  useEffect(() => {
    leaveRef.current = (go) => {
      if (latest.current.busy) return;
      if (latest.current.changed) setAsk(() => go);
      else go();
    };
    return () => {
      leaveRef.current = null;
    };
  }, [leaveRef]);

  // As categorias desta loja, e a do produto mesmo se estiver fora dela.
  const categories = useMemo(() => {
    const list: Category[] = sortCategories(data.categories);
    const own = source?.category;
    if (own && !list.some((category) => category.id === own.id)) list.push(own);
    return list;
  }, [data.categories, source]);
  const category = categories.find((item) => item.id === draft.categoryId) ?? null;
  const storeName = (id: string) =>
    id === MAIN_STORE_ID ? t("cardapio.store.main") : (data.lens.brands.find((brand) => brand.id === id)?.name ?? "");
  const stores = category ? storesOfCategory(category, data.lens.brands).map(storeName) : [t("cardapio.store.main")];
  const allStores = [t("cardapio.store.main"), ...(data.lens.enabled ? data.lens.brands.map((brand) => brand.name) : [])];
  const view = productId ? data.views.get(productId) : undefined;
  const fromPrice = draft.priceCents === 0 ? (view?.fromPrice ?? null) : null;
  const groups = useMemo(() => {
    const list: ModifierGroup[] = [];
    for (const link of source?.modifierGroups ?? []) {
      const group = data.groupsById.get(link.modifierGroup?.id ?? link.modifierGroupId);
      if (group?.isActive) list.push(group);
    }
    return list;
  }, [source, data.groupsById]);

  const ready = draft.name.trim().length > 1 && (draft.priceCents > 0 || fromPrice !== null);
  const busy = saving || mediaBusy;
  const permissions = auth?.user?.permissions ?? [];

  async function save() {
    if (busy || !token || !canManage || authenticationTransitionPending()) return;
    setError(null);
    if (tagDraft.trim()) {
      setError(t("cardapio.editor.errors.pendingTag"));
      spy.goTo(ids.ess);
      return;
    }
    const problem = draftProblem(draft, { requireCategory });
    if (problem) {
      setError(t(problem.key));
      spy.goTo(ids[FIELD_SECTION[problem.field]]);
      return;
    }
    const body = buildProductInput(draft, source);
    setSaving(true);
    try {
      const saved = productId
        ? await api.updateProduct(token, productId, body)
        : await api.createProduct(token, body);
      await queryClient.invalidateQueries({ queryKey: ["products"] });
      onSaved(saved);
    } catch (reason) {
      setError(operatorErrorMessage(reason, i18nTranslate({ t }), t("cardapio.editor.errors.saveFailed")));
    } finally {
      setSaving(false);
    }
  }

  const leave = () => {
    if (leaveRef.current) leaveRef.current(onClose);
    else onClose();
  };
  const subtitle = [category?.name ?? t("cardapio.editor.ess.noCategory"), joinList(i18n.language, stores)].join(" · ");

  return (
    <div className="cdp-edpage">
      <div className="cdp-edbar" ref={barRef}>
        <div className="cdp-edbar-a">
          <button type="button" className="cdp-btn" disabled={busy} onClick={leave}>
            <ArrowLeft aria-hidden="true" />
            {t("cardapio.editor.back")}
          </button>
          <h2>
            {draft.name.trim() || t("cardapio.editor.newTitle")}
            <small>{subtitle}</small>
          </h2>
          <div className="cdp-edstate">
            {ask ? (
              <>
                <b className="cdp-state-warn">{t("cardapio.editor.askLeave")}</b>
                <button type="button" className="cdp-btn" onClick={() => setAsk(null)}>
                  {t("cardapio.editor.keep")}
                </button>
                <button
                  type="button"
                  className="cdp-btn is-pri"
                  onClick={() => {
                    const go = ask;
                    setAsk(null);
                    go();
                  }}
                >
                  {t("cardapio.editor.drop")}
                </button>
              </>
            ) : (
              <>
                {dirty && <b className="cdp-state-warn">{t("cardapio.editor.unsaved")}</b>}
                {productId && !dirty && (
                  <button
                    type="button"
                    className="cdp-btn"
                    disabled={busy}
                    onClick={() => editor.duplicate(t("cardapio.editor.copyName", { name: draft.name.trim() }))}
                  >
                    <Copy aria-hidden="true" />
                    {t("cardapio.editor.duplicate")}
                  </button>
                )}
                {dirty && (
                  <button type="button" className="cdp-btn" disabled={busy} onClick={editor.reset}>
                    {t("cardapio.editor.reset")}
                  </button>
                )}
                <button
                  type="button"
                  className="cdp-btn is-pri"
                  disabled={!dirty || !ready || busy}
                  aria-busy={saving || undefined}
                  onClick={() => void save()}
                >
                  {t(saving ? "cardapio.editor.saving" : ready ? "cardapio.editor.save" : "cardapio.editor.missing")}
                </button>
              </>
            )}
          </div>
        </div>
        {error && (
          <p className="cdp-err cdp-ederr" role="alert">
            {error}
          </p>
        )}
        <SectionNav
          label={t("cardapio.editor.sectionsLabel")}
          items={SECTIONS.map((key) => ({ id: ids[key], label: t(`cardapio.editor.sec.${key}`) }))}
          current={spy.current}
          onGo={spy.goTo}
        />
      </div>
      <div className="cdp-ed">
        <div className="cdp-ed-main">
          <Essencial
            id={ids.ess}
            editor={editor}
            categories={categories}
            fromPrice={fromPrice}
            tagDraft={tagDraft}
            onTagDraft={setTagDraft}
            disabled={busy}
          />
          <Midia id={ids.foto} editor={editor} disabled={busy} onBusyChange={setMediaBusy} />
          <OndeQuando
            id={ids.onde}
            editor={editor}
            disabled={busy}
            categoryName={category?.name ?? null}
            stores={stores}
            allStores={allStores}
            token={token}
            fiscal={{ canView: permissions.includes("settings.view"), canManage: permissions.includes("settings.manage") }}
          />
        </div>
        <aside className="cdp-ed-side">
          <p>{t("cardapio.editor.phone.label")}</p>
          <PhonePreview draft={draft} storeName={stores[0] ?? t("cardapio.store.main")} fromPrice={fromPrice} groups={groups} />
        </aside>
      </div>
    </div>
  );
}
