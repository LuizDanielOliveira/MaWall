import type { MenuCategory } from "../api.ts";
import {
  filterMenu,
  popularSection,
  priceFloorOf,
  type MenuSection,
} from "./menu-view.ts";

export type DiscoveryFilters = {
  available: boolean;
  quick: boolean;
  saved: boolean;
};
export type MenuSort = "house" | "price" | "time";
export const EMPTY_FILTERS: DiscoveryFilters = {
  available: false,
  quick: false,
  saved: false,
};
export const MAX_FAVORITES = 100;

export function parseFavorites(raw: string | null): string[] {
  if (!raw || raw.length > 32768) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [
      ...new Set(
        parsed.filter(
          (id): id is string =>
            typeof id === "string" && id.length > 0 && id.length <= 160,
        ),
      ),
    ].slice(0, MAX_FAVORITES);
  } catch {
    return [];
  }
}

/** Prices include required modifiers; an unknown preparation time is never “quick”. */
export function discoverMenu(
  categories: MenuCategory[],
  term: string,
  filters: DiscoveryFilters,
  sort: MenuSort,
  favorites: ReadonlySet<string>,
): MenuSection[] {
  const filtered = filterMenu(categories, term)
    .map((section) => {
      const items = section.items.filter(
        (item) =>
          (!filters.available || item.available) &&
          (!filters.saved || favorites.has(item.id)) &&
          (!filters.quick ||
            (typeof item.prepMinutes === "number" &&
              item.prepMinutes > 0 &&
              item.prepMinutes <= 15)),
      );
      return { ...section, items, total: items.length };
    })
    .filter((section) => section.total > 0);
  if (sort !== "house") {
    const items = [
      ...new Map(
        filtered
          .flatMap((section) => section.items)
          .map((item) => [item.id, item]),
      ).values(),
    ];
    items.sort((a, b) =>
      sort === "price"
        ? priceFloorOf(a).cents - priceFloorOf(b).cents
        : (a.prepMinutes && a.prepMinutes > 0 ? a.prepMinutes : Infinity) -
          (b.prepMinutes && b.prepMinutes > 0 ? b.prepMinutes : Infinity),
    );
    return items.length
      ? [
          {
            id: `discovery-${sort}`,
            name:
              sort === "price"
                ? "Do menor ao maior preço"
                : "Por tempo de preparo",
            items,
            total: items.length,
            featured: false,
          },
        ]
      : [];
  }
  if (term || filters.available || filters.quick || filters.saved)
    return filtered;
  const popular = popularSection(categories);
  return popular ? [popular, ...filtered] : filtered;
}
