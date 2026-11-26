import { ArrowLeft, Copy } from "lucide-react";
import { useContext, useEffect, useId, useMemo, useRef, useState, type MutableRefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AuthContext } from "../../../auth/use-auth";
import { useMenuEditorGuard } from "../../../components/menu/menu-navigation";
import { api, type Category, type ModifierGroup, type Product, type ProductModifierGroup } from "../../../lib/api";
import { MAIN_STORE_ID } from "../../../lib/brand-lens";
import { authenticationTransitionPending } from "../../../lib/authorization-session";
import { i18nTranslate, operatorErrorMessage } from "../../../lib/operator-error";
import type { CardapioData } from "../hooks/use-cardapio-data";
import { useProductEditor, type EditorTarget } from "../hooks/use-product-editor";
import { useSectionSpy } from "../hooks/use-section-spy";
import { groupsBody, halvesCheck, linkedIds } from "../model/grupos";
import { storesOfCategory } from "../model/lojas";
import { planSave, runSave } from "../model/save-sequence";
import {
  buildProductInput,
  defaultStationIdOf,
  draftProblem,
  typicalPrepTime,
  type DraftProblem,
} from "../model/product-payload";
import { sortCategories } from "../model/agrupar";
import { joinList } from "../model/texto";
import { fromPriceOf } from "../model/venda";
import { PhonePreview } from "./PhonePreview";
import { SectionNav } from "./SectionNav";
import { Complementos } from "./sections/Complementos";
import { Essencial } from "./sections/Essencial";
import { Midia } from "./sections/Midia";
import { OndeQuando } from "./sections/OndeQuando";
import { Preparo } from "./sections/Preparo";
import "./cardapio-editor.css";

/*
 * A PAGINA DO PRODUTO (pedaco proprio, sob demanda): barra fixa com o nome,
 * o estado (nao salvo, sair sem salvar?) e o Salvar; navegacao por secao; as
 * secoes; e o celular do cliente ao vivo ao lado.
 * - Salvar manda o MESMO corpo do formulario de antes (`buildProductInput`,
 *   com teste de paridade). Criar ou atualizar decide so pela identidade.
 *   Produto e grupos ligados gravam na ordem de `save-sequence` (o meio a
 *   meio nunca fica ligado sem o grupo de metades). Ficha tecnica com
 *   rascunho trava o Salvar (ela tem o proprio "Salvar ficha").
 * - Sair com mudanca pergunta na propria barra; trocar de lugar, de loja ou
 *   de tela passa pela guarda de rascunho do cardapio.
 * Comentario sem acento (catraca de i18n).
 */

export type ProductPageProps = {
  target: EditorTarget;
  data: CardapioData;
  token: string | null;
  canManage: boolean;
  canViewInventory: boolean;
  canManageInventory: boolean;
  initialCategoryId: string;
  requireCategory: boolean;
  leaveRef: MutableRefObject<((go: () => void) => void) | null>;
  onClose: () => void;
  onSaved: (product: Product | null) => void;
  /** "Editar grupo": leva ao grupo aberto em Complementos (a guarda de rascunho vale). */
  onEditGroup?: (groupId: string) => void;
};

type SectionKey = "ess" | "foto" | "comp" | "prep" | "onde";
const SECTIONS: readonly SectionKey[] = ["ess", "foto", "comp", "prep", "onde"];
const FIELD_SECTION: Record<DraftProblem["field"], SectionKey> = {
  name: "ess",
  categoryId: "ess",
  prepTime: "prep",
  videoUrl: "foto",
  gallery: "foto",
  priceCents: "ess",
  costCents: "prep",
};

export default function ProductPage({
  target,
  data,
  token,
  canManage,
  canViewInventory,
  canManageInventory,
  initialCategoryId,
  requireCategory,
  leaveRef,
  onClose,
  onSaved,
  onEditGroup,
}: ProductPageProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const auth = useContext(AuthContext);
  const base = useId();
  const barRef = useRef<HTMLDivElement | null>(null);
  const editor = useProductEditor(target, {
    initialCategoryId,
    defaultStationId: defaultStationIdOf(data.stations),
    // Produto novo ja nasce com o tempo de preparo de costume (da categoria ou da loja).
    defaultPrepTime: typicalPrepTime(data.products, initialCategoryId),
  });
  const { draft, dirty, source, productId } = editor;
  const [tagDraft, setTagDraft] = useState("");
  const [mediaBusy, setMediaBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // O campo que barrou o salvar: a pagina leva ate ele, poe o foco e marca.
  const [badField, setBadField] = useState<DraftProblem["field"] | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const [ask, setAsk] = useState<(() => void) | null>(null);
  useEffect(() => {
    const node = badField ? pageRef.current?.querySelector<HTMLElement>(`[data-field="${badField}"]`) : null;
    node?.setAttribute("aria-invalid", "true");
    return () => node?.removeAttribute("aria-invalid");
  }, [badField]);
  // Mexeu no rascunho: a marca sai (o aviso do topo fica ate o proximo salvar).
  const draftSeen = useRef(draft);
  useEffect(() => {
    if (draftSeen.current === draft) return;
    draftSeen.current = draft;
    setBadField(null);
  }, [draft]);
  const changed = dirty || Boolean(tagDraft.trim());
  const otherChanges = useMenuEditorGuard(changed, saving || mediaBusy);
  const otherRef = useRef(otherChanges);
  otherRef.current = otherChanges;

  // A lista ordenada dos grupos ligados (a da lista de produtos nao traz a ordem).
  const linksQuery = useQuery({
    queryKey: ["product-modifier-groups", target.productId],
    queryFn: () => api.productModifierGroups(token as string, target.productId as string),
    enabled: Boolean(token && target.productId),
  });
  const { initGroups } = editor;
  useEffect(() => {
    if (linksQuery.data) initGroups(linkedIds(linksQuery.data));
  }, [linksQuery.data, initGroups]);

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
      if (latest.current.changed || otherRef.current()) setAsk(() => go);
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
  // "A partir de" sai dos grupos do RASCUNHO (copia e produto novo tambem), nao da lista salva.
  const fromPrice = useMemo(
    () =>
      fromPriceOf(
        {
          priceCents: draft.priceCents,
          modifierGroups: editor.groups.map((modifierGroupId, index) => ({ modifierGroupId, sortOrder: index + 1 }) as ProductModifierGroup),
        },
        data.groupsById,
      ),
    [draft.priceCents, editor.groups, data.groupsById],
  );
  const linked = useMemo(
    () => editor.groups.map((id) => data.groupsById.get(id)).filter((group): group is ModifierGroup => Boolean(group)),
    [editor.groups, data.groupsById],
  );
  const groups = useMemo(() => linked.filter((group) => group.isActive), [linked]);
  const available = useMemo(
    () =>
      [...data.groupsById.values()]
        .filter((group) => !editor.groups.includes(group.id))
        .sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name)),
    [data.groupsById, editor.groups],
  );
  const savedCount = linksQuery.data?.length ?? source?.modifierGroups?.length ?? 0;
  const halves = halvesCheck(linked, draft.builderKind, productId ? source?.builderKind : undefined, productId ? savedCount : 0);
  const savedProduct = productId && source ? ({ ...source, id: productId } as Product) : null;

  // Preco 0 salva (como no formulario de antes); o campo avisa que o cliente vera R$ 0,00.
  const ready = draft.name.trim().length > 1;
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
    if (otherChanges()) {
      setError(t("cardapio.editor.errors.recipeDraft"));
      spy.goTo(ids.prep);
      return;
    }
    const problem = draftProblem(draft, { requireCategory, moneyInvalid: editor.moneyInvalidRef.current });
    if (problem) {
      setError(t(problem.key));
      setBadField(problem.field);
      spy.goTo(ids[FIELD_SECTION[problem.field]]);
      // A mao ja cai no campo que falta (sem um segundo salto de rolagem).
      pageRef.current?.querySelector<HTMLElement>(`[data-field="${problem.field}"]`)?.focus({ preventScroll: true });
      return;
    }
    if (!halves.canSave) {
      setError(t("cardapio.editor.comp.halvesBroken"));
      spy.goTo(ids.comp);
      return;
    }
    const body = buildProductInput(draft, source);
    const list = editor.groups;
    const steps = planSave({
      productId,
      fieldsChanged: editor.fieldsDirty,
      groupsChanged: productId ? editor.groupsDirty : list.length > 0,
      halvesOn: draft.builderKind === "HALF_AND_HALF",
    });
    setSaving(true);
    try {
      // Produto novo com meio a meio nasce sem ele; o PATCH do meio a meio vem depois dos grupos.
      const halvesLater = steps.includes("halves");
      const result = await runSave(steps, productId, {
        create: () => api.createProduct(token, halvesLater ? { ...body, builderKind: "NONE" } : body),
        update: (id) => api.updateProduct(token, id, body),
        putGroups: (id) => api.updateProductModifierGroups(token, id, groupsBody(list)),
        halves: (id) => api.updateProduct(token, id, { builderKind: "HALF_AND_HALF" }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["products"] }),
        queryClient.invalidateQueries({ queryKey: ["product-modifier-groups"] }),
      ]);
      if (result.ok) {
        onSaved(result.product);
        return;
      }
      editor.markSaved({
        // Criado sem o meio a meio que o rascunho pede: os campos ainda contam como mudanca
        // (a proxima tentativa manda o PATCH com o meio a meio, depois dos grupos).
        fields:
          (result.done.includes("create") || result.done.includes("update")) && (!halvesLater || result.done.includes("halves")),
        groups: result.done.includes("groups"),
        product: result.product,
      });
      const reason = operatorErrorMessage(result.error, i18nTranslate({ t }), t("cardapio.editor.errors.saveFailed"));
      setError(result.done.length ? t(`cardapio.editor.errors.partial.${result.failed}`, { reason }) : reason);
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
    <div className="cdp-edpage" ref={pageRef}>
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
            storesText={
              data.lens.enabled && !data.lens.activeBrandId
                ? (item) => joinList(i18n.language, storesOfCategory(item, data.lens.brands).map(storeName))
                : null
            }
          />
          <Midia id={ids.foto} editor={editor} disabled={busy} onBusyChange={setMediaBusy} />
          <Complementos
            id={ids.comp}
            editor={editor}
            groups={linked}
            available={available}
            halves={halves}
            disabled={busy}
            onEditGroup={onEditGroup}
          />
          <Preparo
            id={ids.prep}
            editor={editor}
            stations={data.stations}
            saved={savedProduct}
            token={token}
            inventory={{ canView: canViewInventory, canManage: canManageInventory }}
            disabled={busy}
          />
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
