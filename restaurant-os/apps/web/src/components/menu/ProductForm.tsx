import "./substrate.css";
import { ImageOff, Save, TriangleAlert, X } from "lucide-react";
import { Suspense, useContext, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import type {
  Category,
  KitchenStation,
  Product,
  ProductInput,
  ProductType,
} from "../../lib/api";
import { useImageProbe } from "../../lib/image-probe";
import { adviseImage, formatImageBytes } from "../../lib/image-weight";
import { isProductVideoUrl } from "../../lib/product-video";
import {
  MAX_PRODUCT_GALLERY_IMAGES,
  productGalleryInput,
  validateProductGallery,
} from "../../lib/product-gallery";
import { moneyInputErrorKey } from "../../ui/formatters";
import type { ProductFormValues } from "./menu.types";
import { useMenuDraftFields, type ProductDraftFields } from "./menu-draft-fields";
import { menuFormShellRef } from "./menu-form-shell";
import { useMenuPanelDialog } from "./use-menu-panel-dialog";
import { ProductGalleryField } from "./ProductGalleryField";
import { ProductPhotoBrief } from "./ProductPhotoBrief";
import { ProductMediaUpload } from "./ProductMediaUpload";
import { formatMenuMoney, moneyInputValue, parseMenuMoney } from "./menu.utils";
import { AuthContext } from "../../auth/use-auth";
import { useTabList } from "../../ui/use-tab-list";
import { MenuNavigationGuard } from "./MenuNavigationGuard";
import { useMenuEditorGuard, useMenuNavigation } from "./menu-navigation";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
const ProductLinkedPanels = retryableLazyComponent(() => import("./ProductLinkedPanels").then(module => ({ default: module.ProductLinkedPanels })));
import { authenticationTransitionPending } from "../../lib/authorization-session";

/**
 * O formulario nao conhece IDENTIDADE.
 *
 * `values` diz o que exibir e `editing` diz o que o botao vai fazer — duas
 * perguntas diferentes, e confundi-las era o bug de duplicar: a copia chegava
 * com valores preenchidos e SEM produto no servidor, e um formulario que
 * deduzia "existe produto porque tem valores" ou abria em branco ou salvava por
 * cima de um id vazio.
 */
export function ProductForm(props: ComponentProps<typeof ProductFormEditor>) {
  return <MenuNavigationGuard><ProductFormEditor {...props} /></MenuNavigationGuard>;
}

function ProductFormEditor({
  values,
  initialCategoryId = "",
  requireCategory = false,
  persistedProduct = null,
  token = null,
  canViewInventory = false,
  canManageInventory = false,
  editing,
  categories,
  stations,
  saving,
  onSave,
  onCancel,
  responsiveDialog = false,
  draft,
  onDraftChange,
  saveBlockedReason,
}: {
  values: ProductFormValues | null;
  initialCategoryId?: string;
  /** Dentro de uma marca: sem categoria, o item nao apareceria na loja dela. */
  requireCategory?: boolean;
  persistedProduct?: Product | null;
  token?: string | null;
  canViewInventory?: boolean;
  canManageInventory?: boolean;
  editing: boolean;
  categories: Category[];
  stations: KitchenStation[];
  saving: boolean;
  onSave: (input: ProductInput) => Promise<boolean>;
  onCancel: () => void;
  responsiveDialog?: boolean;
  draft?: ProductDraftFields;
  onDraftChange?: (fields: ProductDraftFields) => void;
  saveBlockedReason?: string;
}) {
  const product = values;
  const { t } = useTranslation();
  const navigate = useMenuNavigation();
  const close = () => navigate(onCancel);
  const dialog = useMenuPanelDialog(close, responsiveDialog, true, menuFormShellRef);
  const auth = useContext(AuthContext);
  const sections = ["data", "media", ...(canViewInventory ? ["composition"] : []), "modifiers", ...(auth?.user?.permissions.includes("settings.view") ? ["fiscal"] : [])];
  const [section, setSection] = useState("data");
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  const sectionTabs = useTabList({ items: sections, active: section, onChange: (next: string) => { setSection(next); setVisited(current => new Set([...current, next])); } });
  // Produto novo ja nasce na estacao padrao que o servidor informa, e nao em "Sem
  // estacao": o dono ve para onde o item vai antes de salvar.
  const defaultStation = stations.find((station) => station.isDefault);
  const defaultStationId = defaultStation?.id ?? "";
  const defaultStationName = defaultStation?.name ?? "";
  const { fields, setter, dirty } = useMenuDraftFields<ProductDraftFields>(product, () => ({
    name: product?.name ?? "",
    description: product?.description ?? "",
    categoryId: product?.categoryId ?? initialCategoryId,
    stationId: product?.kitchenStationId ?? (product ? "" : defaultStationId),
    type: product?.type ?? "SIMPLE",
    sku: product?.sku ?? "",
    tags: [...(product?.tags ?? [])],
    tagDraft: "",
    builderKind: product?.builderKind ?? "NONE",
    price: moneyInputValue(product?.priceCents ?? 0),
    compareAt: product?.compareAtCents ? moneyInputValue(product.compareAtCents) : "",
    cost: moneyInputValue(product?.costCents ?? 0),
    prepTime: product?.preparationTimeMinutes == null ? "" : String(product.preparationTimeMinutes),
    imageUrl: product?.imageUrl ?? "",
    galleryImageUrls: [...(product?.galleryImageUrls ?? [])],
    galleryDraft: "",
    videoUrl: product?.videoUrl ?? "",
    isActive: product?.isActive ?? true,
    isAvailable: product?.isAvailable ?? true,
  }), draft, onDraftChange);
  const { name, description, categoryId, stationId, type, sku, tags, tagDraft, builderKind, price, compareAt = "", cost, prepTime, imageUrl, galleryImageUrls, galleryDraft, videoUrl, isActive, isAvailable } = fields;
  const setName = setter("name");
  const setDescription = setter("description");
  const setCategoryId = setter("categoryId");
  const setStationId = setter("stationId");
  const setType = setter("type");
  // A lista de estacoes pode chegar depois de o formulario abrir. Vale so para
  // quem ainda nao decidiu nada: rascunho restaurado e escolha manual ficam.
  const stationDecided = useRef(Boolean(product) || Boolean(draft));
  useEffect(() => {
    if (stationDecided.current || !defaultStationId) return;
    stationDecided.current = true;
    if (!stationId && type !== "SERVICE") setStationId(defaultStationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultStationId]);
  const setSku = setter("sku");
  const setTags = setter("tags");
  const setTagDraft = setter("tagDraft");
  const setBuilderKind = setter("builderKind");
  const setPrice = setter("price");
  const setCost = setter("cost");
  const setCompareAt = setter("compareAt");
  const setPrepTime = setter("prepTime");
  const setImageUrl = setter("imageUrl");
  const setGalleryImageUrls = setter("galleryImageUrls");
  const setGalleryDraft = setter("galleryDraft");
  const setVideoUrl = setter("videoUrl");
  const setIsActive = setter("isActive");
  const setIsAvailable = setter("isAvailable");
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const otherChanges = useMenuEditorGuard(dirty, saving || mediaBusy);
  useEffect(() => {
    setGalleryError(null);
    setMediaBusy(false);
    setError(null);
  }, [product]);

  const marginPreview = useMemo(() => {
    const parsedPrice = parseMenuMoney(price);
    const parsedCost = parseMenuMoney(cost);
    if (!parsedPrice.ok || !parsedCost.ok) return null;
    const priceCents = parsedPrice.cents;
    const costCents = parsedCost.cents;
    const value = priceCents - costCents;
    const percentage =
      priceCents > 0 ? Math.round((value / priceCents) * 100) : null;
    return { value, percentage };
  }, [cost, price]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || authenticationTransitionPending() || saveBlockedReason) return;
    setError(null);
    if (otherChanges()) { setError(t("menu.editor.saveOtherSections")); return; }
    if (tagDraft.trim()) {
      setSection("data");
      setError(t("menu.storefrontFields.pendingTag"));
      return;
    }

    if (mediaBusy) {
      setError(t("menu.productForm.upload.wait"));
      return;
    }

    const parsedPrice = parseMenuMoney(price);
    const parsedCost = parseMenuMoney(cost);
    const preparationTimeMinutes = prepTime.trim() ? Number(prepTime) : null;

    if (name.trim().length < 2) {
      setSection("data");
      setError(t("menu.productForm.errors.nameRequired"));
      return;
    }

    if (!parsedPrice.ok) {
      setSection("data");
      setError(t(moneyInputErrorKey(parsedPrice.code)));
      return;
    }

    if (!parsedCost.ok) {
      setSection("data");
      setError(t(moneyInputErrorKey(parsedCost.code)));
      return;
    }
    const priceCents = parsedPrice.cents;
    const costCents = parsedCost.cents;

    // Preco de antes: vazio (ou zero) limpa; preenchido, precisa ser maior que
    // o preco de venda, a mesma regra que o servidor aplica ao gravar.
    const parsedCompareAt = compareAt.trim() ? parseMenuMoney(compareAt) : null;
    if (parsedCompareAt && !parsedCompareAt.ok) {
      setSection("data");
      setError(t(moneyInputErrorKey(parsedCompareAt.code)));
      return;
    }
    const compareAtCents = parsedCompareAt?.ok && parsedCompareAt.cents > 0 ? parsedCompareAt.cents : null;
    if (compareAtCents !== null && compareAtCents <= priceCents) {
      setSection("data");
      setError(t("menu.productForm.errors.compareAtNotAbove"));
      return;
    }

    if (
      preparationTimeMinutes === null ||
      !Number.isInteger(preparationTimeMinutes) ||
      preparationTimeMinutes < 1
    ) {
      setSection("data");
      setError(t("menu.productForm.errors.prepTimeRequired"));
      return;
    }

    if (requireCategory && !categoryId) {
      setSection("data");
      setError(t("shell.brand.productNeedsCategory"));
      return;
    }

    if (!isProductVideoUrl(videoUrl)) {
      setSection("media");
      setError(t("menu.productForm.errors.videoUrlInvalid"));
      return;
    }

    if (galleryDraft.trim()) {
      setSection("media");
      setError(t("menu.productForm.gallery.errors.pending"));
      return;
    }
    const gallery = validateProductGallery(galleryImageUrls, imageUrl);
    if (!gallery.ok) {
      setSection("media");
      setError(t(`menu.productForm.gallery.errors.${gallery.error}`));
      return;
    }

    const saved = await onSave({
      name: name.trim(),
      // Produto de uma lista antiga nao traz estes dois: mandar o padrao apagaria
      // as etiquetas e desfaria o meio a meio que o formulario nunca viu.
      ...(!product || product.tags !== undefined ? { tags } : {}),
      ...(!product || product.builderKind !== undefined ? { builderKind } : {}),
      description: description.trim() || null,
      categoryId: categoryId || null,
      kitchenStationId: stationId || null,
      type,
      sku: sku.trim() || null,
      priceCents,
      // API anterior recusa campo desconhecido: so manda o que ela expos, ou um
      // valor que o dono acabou de digitar.
      ...(compareAtCents !== null || product?.compareAtCents !== undefined
        ? { compareAtCents }
        : {}),
      costCents,
      preparationTimeMinutes,
      imageUrl: imageUrl.trim() || null,
      ...productGalleryInput(
        gallery.images,
        product?.galleryImageUrls !== undefined,
      ),
      // Legacy APIs reject unknown fields. Only clear a video the API exposed;
      // an empty field from a legacy product must not erase unseen media.
      ...(videoUrl.trim() || product?.videoUrl !== undefined
        ? { videoUrl: videoUrl.trim() || null }
        : {}),
      isActive,
      isAvailable: isActive && isAvailable,
    });

    if (!saved) {
      setError(t("menu.productForm.errors.saveFailed"));
    }
  }

  const needsStation = type !== "SERVICE" && !stationId;

  return (
    <aside className="menu-form-panel mw-product-editor" {...dialog} aria-label={t("menu.productForm.fallbackTitle")}>
      <header>
        <div>
          <span>
            {editing
              ? t("menu.productForm.editTitle")
              : t("menu.productForm.newTitle")}
          </span>
          <h3>{product?.name ?? t("menu.productForm.fallbackTitle")}</h3>
        </div>
        <button
          type="button"
          onClick={close}
          disabled={saving || mediaBusy}
          aria-label={t("menu.common.closeForm")}
        >
          <X size={17} />
        </button>
      </header>

      <div className="mw-editor-tabs" {...sectionTabs.listProps} aria-label={t("menu.editor.sections")}>
        {sections.map(key => <button key={key} type="button" {...sectionTabs.tabProps(key)}>{t(`menu.editor.tabs.${key}`)}</button>)}
      </div>
      <div className="mw-editor-body" {...sectionTabs.panelProps}>
      <form onSubmit={submit} noValidate className="menu-product-form" hidden={section !== "data" && section !== "media"}>
        <fieldset className="mw-editor-fields" disabled={saving} hidden={section !== "data"}>
        <label className="is-wide">
          {t("menu.productForm.name")}
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("menu.productForm.namePlaceholder")}
            autoFocus
          />
        </label>

        <label className="is-wide">
          {t("menu.productForm.description")}
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t("menu.productForm.descriptionPlaceholder")}
            rows={3}
          />
        </label>

        <label>
          {t("menu.productForm.category")}
          <select
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
          >
            {requireCategory && categoryId ? null : (
              <option value="">{t("menu.productForm.noCategory")}</option>
            )}
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
                {category.isActive ? "" : t("menu.productForm.inactiveSuffix")}
              </option>
            ))}
          </select>
        </label>

        <label>
          {t("menu.productForm.station")}
          <select
            value={stationId}
            onChange={(event) => {
              stationDecided.current = true;
              setStationId(event.target.value);
            }}
          >
            <option value="">{t("menu.productForm.noStation")}</option>
            {stations.map((station) => (
              <option key={station.id} value={station.id}>
                {station.name}
                {station.isActive ? "" : t("menu.productForm.inactiveSuffix")}
              </option>
            ))}
          </select>
        </label>

        <label>
          {t("menu.productForm.type")}
          <select
            value={type}
            onChange={(event) => {
              const next = event.target.value as ProductType;
              setType(next);
              // Servico nao passa pela cozinha: a padrao que o formulario pos
              // sozinho sai com ele, e volta se o produto novo deixar de ser
              // servico. Estacao escolhida a mao continua onde o dono pos.
              if (product) return;
              if (next === "SERVICE" && stationId === defaultStationId) {
                setStationId("");
              } else if (next !== "SERVICE" && !stationId) {
                setStationId(defaultStationId);
              }
            }}
          >
            <option value="SIMPLE">{t("menu.productType.simple")}</option>
            <option value="COMBO">{t("menu.productType.combo")}</option>
            <option value="SERVICE">{t("menu.productType.service")}</option>
          </select>
        </label>

        <label>
          {t("menu.productForm.sku")}
          <input
            value={sku}
            onChange={(event) => setSku(event.target.value)}
            placeholder={t("menu.productForm.skuPlaceholder")}
          />
        </label>

        <label>
          {t("menu.productForm.price")}
          <input
            value={price}
            onChange={(event) => setPrice(event.target.value.slice(0, 128))}
            inputMode="decimal"
            placeholder={moneyInputValue(0)}
            aria-invalid={!parseMenuMoney(price).ok}
          />
        </label>

        <label>
          {t("menu.productForm.compareAt")}
          <input
            value={compareAt}
            onChange={(event) => setCompareAt(event.target.value.slice(0, 128))}
            inputMode="decimal"
            placeholder={moneyInputValue(0)}
            aria-invalid={Boolean(compareAt.trim()) && !parseMenuMoney(compareAt).ok}
          />
          <small>{t("menu.productForm.compareAtHint")}</small>
        </label>

        <label>
          {t("menu.productForm.cost")}
          <input
            value={cost}
            onChange={(event) => setCost(event.target.value.slice(0, 128))}
            inputMode="decimal"
            placeholder={moneyInputValue(0)}
            aria-invalid={!parseMenuMoney(cost).ok}
          />
        </label>

        <label>
          {t("menu.productForm.prepTime")}
          <input
            value={prepTime}
            onChange={(event) => setPrepTime(event.target.value)}
            inputMode="numeric"
            type="number"
            min="1"
            step="1"
            required
            placeholder={t("menu.productForm.prepTimePlaceholder")}
          />
        </label>

        {marginPreview && (
          <div className="menu-margin-preview is-wide">
            <span>{t("menu.productForm.marginPreview")}</span>
            <strong>
              {formatMenuMoney(marginPreview.value)}
              {marginPreview.percentage === null
                ? ""
                : ` · ${marginPreview.percentage}%`}
            </strong>
          </div>
        )}

        {needsStation && (
          <div className="menu-form-warning is-wide">
            <TriangleAlert size={16} />
            <span>
              {defaultStationName
                ? t("menu.productForm.stationWarning", {
                    name: defaultStationName,
                  })
                : t("menu.productForm.stationWarningNoDefault")}
            </span>
          </div>
        )}

        <div className="menu-form-switches is-wide">
          <label>
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => {
                setIsActive(event.target.checked);
                if (!event.target.checked) setIsAvailable(false);
              }}
            />
            <span>
              <strong>{t("menu.productForm.activeLabel")}</strong>
              <small>{t("menu.productForm.activeHint")}</small>
            </span>
          </label>
          <label>
            <input
              type="checkbox"
              checked={isAvailable}
              disabled={!isActive}
              onChange={(event) => setIsAvailable(event.target.checked)}
            />
            <span>
              <strong>{t("menu.productForm.availableLabel")}</strong>
              <small>{t("menu.productForm.availableHint")}</small>
            </span>
          </label>
        </div>

        <div className="is-wide menu-product-tags">
          <label>
            {t("menu.storefrontFields.tags")}
            <input
              value={tagDraft}
              maxLength={18}
              disabled={saving || tags.length >= 3}
              onChange={(event) => setTagDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  const value = tagDraft.trim();
                  if (value && tags.length < 3 && !tags.includes(value)) {
                    setTags([...tags, value]);
                    setTagDraft("");
                  }
                }
              }}
            />
          </label>
          <button
            type="button"
            className="menu-product-tags__add"
            disabled={
              saving ||
              tags.length >= 3 ||
              !tagDraft.trim() ||
              tags.includes(tagDraft.trim())
            }
            onClick={() => {
              setTags([...tags, tagDraft.trim()]);
              setTagDraft("");
            }}
          >
            {t("menu.storefrontFields.addTag")}
          </button>
          <ul className="menu-product-tags__list" role="list">
            {tags.map((tag) => (
              <li key={tag}>
                <span>{tag}</span>
                <button
                  type="button"
                  className="menu-product-tags__remove"
                  disabled={saving}
                  aria-label={t("menu.storefrontFields.removeTag", { tag })}
                  title={t("menu.storefrontFields.removeTag", { tag })}
                  onClick={() => setTags(tags.filter((value) => value !== tag))}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
        <label className="is-wide">
          {t("menu.storefrontFields.builderKind")}
          <select
            value={builderKind}
            disabled={saving}
            onChange={(event) =>
              setBuilderKind(event.target.value as "NONE" | "HALF_AND_HALF")
            }
          >
            <option value="NONE">
              {t("menu.storefrontFields.builderNone")}
            </option>
            <option value="HALF_AND_HALF">
              {t("menu.storefrontFields.builderHalf")}
            </option>
          </select>
          <small>{t("menu.storefrontFields.builderHint")}</small>
        </label>
        </fieldset>
        <fieldset className="mw-editor-fields" disabled={saving} hidden={section !== "media"}>
        <div className="product-media-section is-wide">
          <ProductMediaUpload
            kind="PRODUCT_PHOTO"
            scope={product}
            disabled={saving || mediaBusy}
            onBusyChange={setMediaBusy}
            onUploaded={setImageUrl}
          />
          <label>
            {t("menu.productForm.imageUrl")}
            <input
              value={imageUrl}
              disabled={saving || mediaBusy}
              onChange={(event) => setImageUrl(event.target.value)}
              placeholder="https://..."
              type="url"
              inputMode="url"
              spellCheck={false}
              autoCapitalize="off"
              aria-describedby="menu-product-image-note"
            />
          </label>
        </div>

        <ImageWeightNote id="menu-product-image-note" url={imageUrl} />
        <ProductPhotoBrief name={name} imageUrl={imageUrl} scope={product} disabled={saving || mediaBusy} />

        <ProductGalleryField
          images={galleryImageUrls}
          cover={imageUrl}
          draft={galleryDraft}
          disabled={saving || mediaBusy}
          upload={
            <ProductMediaUpload
              kind="PRODUCT_PHOTO"
              multiple
              scope={product}
              remaining={MAX_PRODUCT_GALLERY_IMAGES - galleryImageUrls.length}
              disabled={saving || mediaBusy}
              onBusyChange={setMediaBusy}
              onUploaded={(url) =>
                setGalleryImageUrls((current) => [...current, url])
              }
            />
          }
          error={galleryError}
          onErrorChange={setGalleryError}
          onDraftChange={setGalleryDraft}
          onChange={setGalleryImageUrls}
          onCoverChange={(cover, images) => {
            setImageUrl(cover);
            setGalleryImageUrls(images);
          }}
        />

        <div className="product-media-section is-wide">
          <ProductMediaUpload
            kind="PRODUCT_VIDEO"
            scope={product}
            disabled={saving || mediaBusy}
            onBusyChange={setMediaBusy}
            onUploaded={setVideoUrl}
          />
          <label>
            {t("menu.productForm.videoUrl")}
            <input
              value={videoUrl}
              disabled={saving || mediaBusy}
              onChange={(event) => setVideoUrl(event.target.value)}
              placeholder="https://cdn.exemplo.com/prato.mp4"
              type="url"
              inputMode="url"
              maxLength={2048}
              spellCheck={false}
              autoCapitalize="off"
              aria-invalid={!isProductVideoUrl(videoUrl)}
              aria-describedby="menu-product-video-note"
            />
          </label>
          <p
            id="menu-product-video-note"
            className="product-media-upload__hint"
          >
            {t("menu.productForm.videoHint")}
          </p>
          {videoUrl.trim() && isProductVideoUrl(videoUrl) && (
            <video
              key={videoUrl}
              src={videoUrl}
              poster={imageUrl || undefined}
              controls
              playsInline
              preload="none"
              aria-label={t("menu.productForm.upload.preview")}
            />
          )}
        </div>

        </fieldset>
        {error && <div role="alert" className="menu-form-error is-wide">{error}</div>}
        {saveBlockedReason && <p role="status" className="menu-form-warning is-wide">{saveBlockedReason}</p>}

        <footer className="is-wide">
          <button type="button" onClick={close}>
            {t("menu.common.cancel")}
          </button>
          <button
            type="submit"
            className="is-primary"
            disabled={saving || mediaBusy || Boolean(saveBlockedReason)}
          >
            <Save size={16} />
            {mediaBusy
              ? t("menu.productForm.upload.wait")
              : saving
                ? t("menu.common.saving")
                : t("menu.productForm.save")}
          </button>
        </footer>
      </form>
      {sections.filter(key => !["data", "media"].includes(key)).map(key => <div key={key} hidden={section !== key} className="mw-linked-panel">
        {visited.has(key) && <Suspense fallback={<p role="status">{t("menu.editor.loading")}</p>}><ProductLinkedPanels section={key} product={persistedProduct} token={token} canManage canViewInventory={canViewInventory} canManageInventory={canManageInventory} /></Suspense>}
      </div>)}
      </div>
    </aside>
  );
}

/**
 * O QUE A FOTO VAI CUSTAR AO CLIENTE — dito ANTES de ela ir ao ar.
 *
 * Uploads do aparelho sao reduzidos antes do envio. Links externos continuam
 * aceitos e podem apontar para originais grandes; a medicao tambem cobre esses
 * arquivos, cuja compressao nao esta sob controle do cadastro.
 *
 * NAO BLOQUEIA, E ISSO E DELIBERADO. O aviso e informacao, nao catraca: pode
 * ser a unica foto que o dono tem hoje, e recusar o salvamento trocaria uma
 * loja lenta por uma loja sem foto. Ele fica sabendo e decide.
 *
 * O QUE E MEDIDO E O QUE E CALADO. A dimensao vem sempre. O peso so quando o
 * servidor da foto autoriza le-lo — quando nao vem, esta linha simplesmente
 * nao aparece, porque um numero inventado aqui valeria menos que o silencio.
 */
function ImageWeightNote({ id, url }: { id: string; url: string }) {
  const { t, i18n } = useTranslation();
  const probe = useImageProbe(url);

  if (probe.status === "idle") return null;

  if (probe.status === "loading") {
    return (
      <p className="menu-image-note is-wide" id={id} role="status">
        {t("imageAdvice.measuring")}
      </p>
    );
  }

  // Endereco que nao carrega e a falha mais cara e a mais silenciosa: o produto
  // salva, entra no cardapio e aparece sem foto para todo mundo menos para quem
  // cadastrou — que ja tinha a imagem no proprio cache.
  if (probe.status === "broken") {
    return (
      <div className="menu-form-warning is-wide" id={id} role="status">
        <ImageOff size={16} />
        <span>{t("imageAdvice.broken")}</span>
      </div>
    );
  }

  const { measurement } = probe;
  const advice = adviseImage("product", measurement);

  return (
    <div
      className={`menu-image-note is-wide is-${advice.level}`}
      id={id}
      role="status"
    >
      {/* A miniatura resolve metade do problema sozinha: um endereco pode
          carregar perfeitamente e ainda ser a foto do prato errado. */}
      <img
        className="menu-image-note__thumb"
        src={url}
        alt=""
        decoding="async"
      />
      <div className="menu-image-note__text">
        <strong>
          {t("imageAdvice.size", {
            width: measurement.width,
            height: measurement.height,
          })}
          {measurement.bytes === null ? null : (
            <>
              {" · "}
              {t("imageAdvice.weight", {
                size: formatImageBytes(measurement.bytes, i18n.language),
                seconds: advice.slow4gSeconds,
              })}
            </>
          )}
        </strong>
        <span>
          {t(`imageAdvice.${advice.level}`, {
            shown: advice.shownWidth,
            ideal: advice.idealWidth,
          })}
        </span>
      </div>
    </div>
  );
}
