import type { KitchenStation, Product, ProductInput, ProductType } from "../../../lib/api";
import { isProductVideoUrl } from "../../../lib/product-video";
import { MAX_PRODUCT_GALLERY_IMAGES, productGalleryInput, validateProductGallery } from "../../../lib/product-gallery";

/*
 * A PAGINA DO PRODUTO, sem React: o rascunho que a pagina edita e o corpo que
 * vai ao servidor. O corpo e o MESMO que o formulario do Cardapio de antes
 * monta (`components/menu/ProductForm.tsx`, `submit`), regra por regra, e um
 * teste de paridade monta os dois e compara:
 * - etiquetas e meio a meio so vao se o produto aberto os trouxe (produto de
 *   lista antiga nao traz; mandar o padrao apagaria o que a tela nunca viu);
 * - a galeria vai se tiver foto ou se o produto ja expunha a galeria;
 * - o video vai se estiver preenchido ou se o produto ja expunha o campo;
 * - "vendendo" so com "no cardapio".
 * Produto novo nasce na estacao padrao que o servidor informa.
 * Comentario sem acento (catraca de i18n).
 */

export type ProductValues = Omit<Product, "id">;

export type ProductDraft = {
  name: string;
  description: string;
  categoryId: string;
  stationId: string;
  type: ProductType;
  sku: string;
  tags: string[];
  builderKind: "NONE" | "HALF_AND_HALF";
  priceCents: number;
  costCents: number;
  prepTime: string;
  imageUrl: string;
  gallery: string[];
  videoUrl: string;
  isActive: boolean;
  isAvailable: boolean;
};

export const MAX_TAGS = 3;
export const MAX_TAG_LENGTH = 18;
export const MAX_PHOTOS = MAX_PRODUCT_GALLERY_IMAGES + 1;

export function defaultStationIdOf(stations: readonly KitchenStation[]): string {
  return stations.find((station) => station.isDefault)?.id ?? "";
}

/**
 * O tempo de preparo que um produto novo ja traz: o mais comum da categoria
 * dele e, sem ela (ou com a categoria vazia), o mais comum da loja. No empate
 * vale o MAIOR: prometer tempo de menos ao cliente custa mais que tempo de
 * sobra. Sem nenhum produto com tempo, fica em branco e a pagina pede.
 */
export function typicalPrepTime(
  products: readonly Pick<ProductValues, "categoryId" | "preparationTimeMinutes">[],
  categoryId: string,
): string {
  const mode = (list: typeof products): number | null => {
    const seen = new Map<number, number>();
    for (const item of list) {
      const minutes = item.preparationTimeMinutes;
      if (typeof minutes === "number" && Number.isInteger(minutes) && minutes > 0) seen.set(minutes, (seen.get(minutes) ?? 0) + 1);
    }
    let best: number | null = null;
    for (const [minutes, count] of seen) {
      const top = best === null ? 0 : (seen.get(best) ?? 0);
      if (count > top || (count === top && best !== null && minutes > best)) best = minutes;
    }
    return best;
  };
  const inCategory = categoryId ? mode(products.filter((item) => item.categoryId === categoryId)) : null;
  const pick = inCategory ?? mode(products);
  return pick === null ? "" : String(pick);
}

/** O rascunho que a pagina abre: dos valores do produto, ou em branco. */
export function draftOf(
  values: ProductValues | null,
  options: { initialCategoryId?: string; defaultStationId?: string; defaultPrepTime?: string } = {},
): ProductDraft {
  return {
    name: values?.name ?? "",
    description: values?.description ?? "",
    categoryId: values?.categoryId ?? options.initialCategoryId ?? "",
    stationId: values?.kitchenStationId ?? (values ? "" : (options.defaultStationId ?? "")),
    type: values?.type ?? "SIMPLE",
    sku: values?.sku ?? "",
    tags: [...(values?.tags ?? [])],
    builderKind: values?.builderKind ?? "NONE",
    priceCents: values?.priceCents ?? 0,
    costCents: values?.costCents ?? 0,
    prepTime:
      values?.preparationTimeMinutes == null
        ? values
          ? ""
          : (options.defaultPrepTime ?? "")
        : String(values.preparationTimeMinutes),
    imageUrl: values?.imageUrl ?? "",
    gallery: [...(values?.galleryImageUrls ?? [])],
    videoUrl: values?.videoUrl ?? "",
    isActive: values?.isActive ?? true,
    isAvailable: values?.isAvailable ?? true,
  };
}

/** Duplicar: os valores da origem SEM a identidade, sem o SKU (unico por filial). */
export function duplicateValues(product: ProductValues, copyName: string): ProductValues {
  return {
    ...product,
    ...(product.galleryImageUrls !== undefined ? { galleryImageUrls: [...product.galleryImageUrls] } : {}),
    name: copyName,
    sku: null,
  };
}

/** Uma impressao do rascunho, para saber se mudou. */
export function draftKey(draft: ProductDraft): string {
  return JSON.stringify(draft);
}

export type DraftProblem =
  | { field: "name"; key: "cardapio.editor.errors.name" }
  | { field: "prepTime"; key: "cardapio.editor.errors.prepTime" }
  | { field: "categoryId"; key: "cardapio.editor.errors.category" }
  | { field: "videoUrl"; key: "cardapio.editor.errors.video" }
  | { field: "gallery"; key: string }
  | { field: "priceCents"; key: "cardapio.editor.errors.price" }
  | { field: "costCents"; key: "cardapio.editor.errors.cost" };

/** Campo de dinheiro com texto que nao se le (o campo guarda o texto; o rascunho, o valor velho). */
export type MoneyInvalid = { priceCents?: boolean; costCents?: boolean };

/**
 * O primeiro problema do rascunho, na ordem do formulario de antes; `null` =
 * pode salvar. Dinheiro com texto invalido trava como na tela de antes
 * (`ProductForm`, `parseMenuMoney`): salvar com ele gravaria o valor velho.
 */
export function draftProblem(
  draft: ProductDraft,
  options: { requireCategory?: boolean; moneyInvalid?: MoneyInvalid } = {},
): DraftProblem | null {
  if (draft.name.trim().length < 2) return { field: "name", key: "cardapio.editor.errors.name" };
  if (options.moneyInvalid?.priceCents) return { field: "priceCents", key: "cardapio.editor.errors.price" };
  if (options.moneyInvalid?.costCents) return { field: "costCents", key: "cardapio.editor.errors.cost" };
  const prep = draft.prepTime.trim() ? Number(draft.prepTime) : null;
  if (prep === null || !Number.isInteger(prep) || prep < 1)
    return { field: "prepTime", key: "cardapio.editor.errors.prepTime" };
  if (options.requireCategory && !draft.categoryId) return { field: "categoryId", key: "cardapio.editor.errors.category" };
  if (!isProductVideoUrl(draft.videoUrl)) return { field: "videoUrl", key: "cardapio.editor.errors.video" };
  const gallery = validateProductGallery(draft.gallery, draft.imageUrl);
  if (!gallery.ok) return { field: "gallery", key: `cardapio.editor.errors.gallery.${gallery.error}` };
  return null;
}

/**
 * O corpo do POST/PATCH. `source` = os valores com que a pagina abriu (o
 * produto, a copia, ou `null` para produto novo): decide o que pode ir.
 * Chame so com `draftProblem(draft) === null`.
 */
export function buildProductInput(draft: ProductDraft, source: ProductValues | null): ProductInput {
  const gallery = validateProductGallery(draft.gallery, draft.imageUrl);
  const images = gallery.ok ? gallery.images : [];
  return {
    name: draft.name.trim(),
    ...(!source || source.tags !== undefined ? { tags: [...draft.tags] } : {}),
    ...(!source || source.builderKind !== undefined ? { builderKind: draft.builderKind } : {}),
    description: draft.description.trim() || null,
    categoryId: draft.categoryId || null,
    kitchenStationId: draft.stationId || null,
    type: draft.type,
    sku: draft.sku.trim() || null,
    priceCents: draft.priceCents,
    costCents: draft.costCents,
    preparationTimeMinutes: draft.prepTime.trim() ? Number(draft.prepTime) : null,
    imageUrl: draft.imageUrl.trim() || null,
    ...productGalleryInput(images, source?.galleryImageUrls !== undefined),
    ...(draft.videoUrl.trim() || source?.videoUrl !== undefined ? { videoUrl: draft.videoUrl.trim() || null } : {}),
    isActive: draft.isActive,
    isAvailable: draft.isActive && draft.isAvailable,
  };
}

/** Acrescenta uma etiqueta (ate 3, ate 18 letras, sem repetir). */
export function addTag(tags: readonly string[], text: string): string[] {
  const tag = text.trim().slice(0, MAX_TAG_LENGTH);
  if (!tag || tags.length >= MAX_TAGS || tags.includes(tag)) return [...tags];
  return [...tags, tag];
}

/** As fotos numa fila so (capa primeiro), e de volta. */
export function photosOf(draft: Pick<ProductDraft, "imageUrl" | "gallery">): string[] {
  return draft.imageUrl.trim() ? [draft.imageUrl, ...draft.gallery] : [...draft.gallery];
}

/** "Usar como capa": a foto escolhida vira a capa e a capa antiga vai para o inicio da galeria. */
export function makeCover(draft: Pick<ProductDraft, "imageUrl" | "gallery">, url: string): { imageUrl: string; gallery: string[] } {
  const rest = draft.gallery.filter((item) => item !== url);
  return { imageUrl: url, gallery: draft.imageUrl.trim() ? [draft.imageUrl, ...rest] : rest };
}

/** Tirar uma foto; tirando a capa, a primeira da galeria sobe. */
export function removePhoto(draft: Pick<ProductDraft, "imageUrl" | "gallery">, url: string): { imageUrl: string; gallery: string[] } {
  if (draft.imageUrl === url) {
    const [next = "", ...rest] = draft.gallery;
    return { imageUrl: next, gallery: rest };
  }
  return { imageUrl: draft.imageUrl, gallery: draft.gallery.filter((item) => item !== url) };
}
