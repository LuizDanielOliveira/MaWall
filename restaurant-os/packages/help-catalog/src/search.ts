import { HELP_CATALOG } from "./catalog.js";
import type {
  HelpAccessContext,
  HelpAction,
  HelpCatalog,
  HelpLocale,
  HelpPage,
  HelpSearchHit,
  HelpSurface,
} from "./types.js";

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function permits(
  required: readonly string[],
  mode: "all" | "any",
  available: readonly string[] | undefined,
): boolean {
  if (required.length === 0) return true;
  if (!available) return false;
  const set = new Set(available);
  return mode === "all"
    ? required.every((item) => set.has(item))
    : required.some((item) => set.has(item));
}

export function canAccessHelpPage(
  page: HelpPage,
  context: HelpAccessContext = {},
): boolean {
  if (
    page.contentStatus !== "REVIEWED" ||
    page.procedures.some(
      (procedure) => procedure.contentStatus !== "REVIEWED",
    ) ||
    page.surfaces.some((surface) =>
      surface.actions.some((action) => action.contentStatus !== "REVIEWED"),
    )
  ) {
    return false;
  }
  if (context.audience && !page.audiences.includes(context.audience))
    return false;
  if (
    !permits(page.requiredPermissions, page.permissionMode, context.permissions)
  ) {
    return false;
  }
  const flags = new Set(context.flags ?? []);
  return page.requiredFlags.every((flag) => flags.has(flag));
}

export function canAccessHelpAction(
  action: HelpAction,
  context: HelpAccessContext,
): boolean {
  if (action.contentStatus !== "REVIEWED") return false;
  if (
    !permits(
      action.requiredPermissions,
      action.permissionMode,
      context.permissions,
    )
  ) {
    return false;
  }
  const flags = new Set(context.flags ?? []);
  return action.requiredFlags.every((flag) => flags.has(flag));
}

function scoreFields(
  query: string,
  fields: readonly string[],
): {
  score: number;
  matchedBy: string[];
} {
  if (!query) return { score: 0, matchedBy: [] };
  const tokens = query.split(" ").filter(Boolean);
  let score = 0;
  const matchedBy: string[] = [];
  fields.forEach((raw, index) => {
    const field = normalize(raw);
    if (!field) return;
    let fieldScore = 0;
    if (field === query) fieldScore += 120;
    else if (field.startsWith(query)) fieldScore += 60;
    else if (field.includes(query)) fieldScore += 30;
    const tokenMatches = tokens.filter((token) => field.includes(token)).length;
    if (tokenMatches === tokens.length && tokens.length > 0) fieldScore += 20;
    fieldScore += tokenMatches * 5;
    if (index === 0) fieldScore *= 2;
    if (fieldScore > 0) {
      score += fieldScore;
      matchedBy.push(raw);
    }
  });
  return { score, matchedBy };
}

function pageFields(page: HelpPage, locale: HelpLocale): string[] {
  return [
    page.pageId,
    page.title[locale],
    page.summary[locale],
    ...page.routePatterns,
    ...page.synonyms[locale],
  ];
}

function surfaceFields(surface: HelpSurface, locale: HelpLocale): string[] {
  return [surface.surfaceId, surface.label[locale], surface.summary[locale]];
}

function actionFields(action: HelpAction, locale: HelpLocale): string[] {
  return [action.actionId, action.label[locale], action.summary[locale]];
}

export function searchHelp(
  query: string,
  options: Readonly<{
    locale?: HelpLocale;
    context?: HelpAccessContext;
    limit?: number;
    catalog?: HelpCatalog;
  }> = {},
): readonly HelpSearchHit[] {
  const locale = options.locale ?? "pt-BR";
  const context = options.context ?? {};
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  const catalog = options.catalog ?? HELP_CATALOG;
  const normalizedQuery = normalize(query);
  const hits: HelpSearchHit[] = [];

  for (const page of catalog.pages) {
    if (!canAccessHelpPage(page, context)) continue;
    const pageScore = scoreFields(normalizedQuery, pageFields(page, locale));
    if (!normalizedQuery || pageScore.score > 0) {
      hits.push({ page, surface: null, action: null, ...pageScore });
    }
    if (!normalizedQuery) continue;
    for (const surface of page.surfaces) {
      const surfaceScore = scoreFields(normalizedQuery, [
        ...surfaceFields(surface, locale),
        ...pageFields(page, locale),
      ]);
      if (surfaceScore.score > 0) {
        hits.push({ page, surface, action: null, ...surfaceScore });
      }
      for (const action of surface.actions) {
        if (!canAccessHelpAction(action, context)) continue;
        const actionScore = scoreFields(normalizedQuery, [
          ...actionFields(action, locale),
          ...surfaceFields(surface, locale),
          ...pageFields(page, locale),
        ]);
        if (actionScore.score > 0) {
          hits.push({ page, surface, action, ...actionScore });
        }
      }
    }
  }

  return hits
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.page.pageId.localeCompare(b.page.pageId) ||
        (a.surface?.surfaceId ?? "").localeCompare(
          b.surface?.surfaceId ?? "",
        ) ||
        (a.action?.actionId ?? "").localeCompare(b.action?.actionId ?? ""),
    )
    .slice(0, limit);
}

function cleanPath(pathname: string): string {
  const path = pathname.split(/[?#]/, 1)[0] || "/";
  return path.replace(/\/+$/, "") || "/";
}

function patternMatches(pattern: string, pathname: string): boolean {
  const patternSegments = cleanPath(pattern).split("/").filter(Boolean);
  const pathSegments = cleanPath(pathname).split("/").filter(Boolean);
  if (patternSegments.length !== pathSegments.length) return false;
  return patternSegments.every(
    (segment, index) =>
      segment.startsWith(":") || segment === pathSegments[index],
  );
}

function patternSpecificity(pattern: string): number {
  return cleanPath(pattern)
    .split("/")
    .filter(Boolean)
    .reduce((score, segment) => score + (segment.startsWith(":") ? 1 : 10), 0);
}

export function getHelpPage(
  pageId: string,
  catalog: HelpCatalog = HELP_CATALOG,
): HelpPage | null {
  return catalog.pages.find((page) => page.pageId === pageId) ?? null;
}

export function getHelpAction(
  actionId: string,
  catalog: HelpCatalog = HELP_CATALOG,
): Readonly<{
  page: HelpPage;
  surface: HelpSurface;
  action: HelpAction;
}> | null {
  for (const page of catalog.pages) {
    for (const surface of page.surfaces) {
      const action = surface.actions.find(
        (candidate) => candidate.actionId === actionId,
      );
      if (action) return { page, surface, action };
    }
  }
  return null;
}

export function matchHelpPage(
  pathname: string,
  catalog: HelpCatalog = HELP_CATALOG,
): HelpPage | null {
  const candidates = catalog.pages.flatMap((page) =>
    page.routePatterns
      .filter((pattern) => patternMatches(pattern, pathname))
      .map((pattern) => ({ page, specificity: patternSpecificity(pattern) })),
  );
  return (
    candidates.sort(
      (a, b) =>
        b.specificity - a.specificity ||
        a.page.pageId.localeCompare(b.page.pageId),
    )[0]?.page ?? null
  );
}

export function helpText<T extends { readonly [key: string]: string }>(
  value: T,
  locale: HelpLocale,
): string {
  return value[locale] ?? value["pt-BR"] ?? "";
}
