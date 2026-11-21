import type { ModifierGroup, Product, ProductsReport, StorefrontBrand } from "./api";

export const OWNER_MENU_MAIN: "none";
export type OwnerMenuFilter = "all" | "onSale" | "paused";
export const OWNER_MENU_FILTERS: readonly OwnerMenuFilter[];

export function foldText(text: string | null | undefined): string;
export function textMatches(name: string | null | undefined, query: string): boolean;

type StoreLinks = { brands?: Array<{ brandId: string }>; mainStoreHidden?: boolean } | null | undefined;
export function categoryInLens(category: StoreLinks, lensBrandId: string | null): boolean;
export function productInLens(product: { category?: StoreLinks }, lensBrandId: string | null): boolean;

export type OwnerFlavor = { group: ModifierGroup; half: boolean };
export function groupsById(groups: readonly ModifierGroup[] | null | undefined): Map<string, ModifierGroup>;
export function flavorGroupOf(product: Product, byId: Map<string, ModifierGroup>): OwnerFlavor | null;
export function mayHaveFlavors(product: Product): boolean;
export function flavorCounts(group: ModifierGroup | null | undefined): { total: number; paused: number };
export function flavorPriceFromCents(
  product: Product,
  flavor: Pick<OwnerFlavor, "group">,
): { kind: "from"; cents: number } | { kind: "allPaused" };

export type OwnerMenuPrice =
  | { kind: "simple"; cents: number }
  | { kind: "from"; cents: number }
  | { kind: "allPaused" }
  | { kind: "pending" };
export function menuPrice(product: Product, byId: Map<string, ModifierGroup> | null): OwnerMenuPrice;
export function extraGroups(
  product: Product,
  byId: Map<string, ModifierGroup> | null,
  flavorGroupId: string | null,
): Array<{ id: string; name: string; options: number | null }>;
export function groupProductCount(group: ModifierGroup | null | undefined): number;

export function inMenuFilter(available: boolean, filter: OwnerMenuFilter): boolean;

export type OwnerMenuItem = {
  key: string;
  product: Product;
  available: boolean;
  outOfFilter: boolean;
  price: OwnerMenuPrice;
};
export type OwnerMenuCategory = {
  key: string;
  id: string | null;
  name: string | null;
  sortOrder: number;
  items: OwnerMenuItem[];
};
export type OwnerMenuBand = {
  key: string;
  kind: "brand" | "main" | "all" | "orphan";
  brandId: string | null;
  name: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  total: number;
  paused: number;
  categories: OwnerMenuCategory[];
};
export type OwnerFlavorHit = {
  key: string;
  product: Product;
  available: boolean;
  flavorName: string;
  more: number;
};
export function buildMenu(input: {
  products: readonly Product[] | null | undefined;
  groups: readonly ModifierGroup[] | null | undefined;
  brands: readonly StorefrontBrand[] | null | undefined;
  lensBrandId: string | null;
  query?: string;
  filter?: OwnerMenuFilter;
  availableOf?: (product: Product) => boolean;
  keep?: ReadonlySet<string>;
}): {
  counts: Record<OwnerMenuFilter, number>;
  bands: OwnerMenuBand[];
  flavorHits: OwnerFlavorHit[];
};

export function productStore(
  product: Product,
  brands: readonly StorefrontBrand[] | null | undefined,
  lensBrandId: string | null,
): { kind: "brand"; brand: StorefrontBrand } | { kind: "main" } | { kind: "none" };
export function shiftDay(day: string, delta: number): string;
export function productSalesOf(
  report: ProductsReport | null | undefined,
  productId: string,
): { quantity: number; revenueCents: number };
