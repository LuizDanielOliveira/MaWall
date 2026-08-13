import { HELP_CATALOG } from "./catalog.js";
function normalize(value) {
    return value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLocaleLowerCase("en-US")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}
function permits(required, mode, available) {
    if (required.length === 0)
        return true;
    if (!available)
        return false;
    const set = new Set(available);
    return mode === "all"
        ? required.every((item) => set.has(item))
        : required.some((item) => set.has(item));
}
export function canAccessHelpPage(page, context = {}) {
    if (page.contentStatus !== "REVIEWED" ||
        page.procedures.some((procedure) => procedure.contentStatus !== "REVIEWED") ||
        page.surfaces.some((surface) => surface.actions.some((action) => action.contentStatus !== "REVIEWED"))) {
        return false;
    }
    if (context.audience && !page.audiences.includes(context.audience))
        return false;
    if (!permits(page.requiredPermissions, page.permissionMode, context.permissions)) {
        return false;
    }
    const flags = new Set(context.flags ?? []);
    return page.requiredFlags.every((flag) => flags.has(flag));
}
export function canAccessHelpAction(action, context) {
    if (action.contentStatus !== "REVIEWED")
        return false;
    if (!permits(action.requiredPermissions, action.permissionMode, context.permissions)) {
        return false;
    }
    const flags = new Set(context.flags ?? []);
    return action.requiredFlags.every((flag) => flags.has(flag));
}
function scoreFields(query, fields) {
    if (!query)
        return { score: 0, matchedBy: [] };
    const tokens = query.split(" ").filter(Boolean);
    let score = 0;
    const matchedBy = [];
    fields.forEach((raw, index) => {
        const field = normalize(raw);
        if (!field)
            return;
        let fieldScore = 0;
        if (field === query)
            fieldScore += 120;
        else if (field.startsWith(query))
            fieldScore += 60;
        else if (field.includes(query))
            fieldScore += 30;
        const tokenMatches = tokens.filter((token) => field.includes(token)).length;
        if (tokenMatches === tokens.length && tokens.length > 0)
            fieldScore += 20;
        fieldScore += tokenMatches * 5;
        if (index === 0)
            fieldScore *= 2;
        if (fieldScore > 0) {
            score += fieldScore;
            matchedBy.push(raw);
        }
    });
    return { score, matchedBy };
}
function pageFields(page, locale) {
    return [
        page.pageId,
        page.title[locale],
        page.summary[locale],
        ...page.routePatterns,
        ...page.synonyms[locale],
    ];
}
function surfaceFields(surface, locale) {
    return [surface.surfaceId, surface.label[locale], surface.summary[locale]];
}
function actionFields(action, locale) {
    return [action.actionId, action.label[locale], action.summary[locale]];
}
export function searchHelp(query, options = {}) {
    const locale = options.locale ?? "pt-BR";
    const context = options.context ?? {};
    const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
    const catalog = options.catalog ?? HELP_CATALOG;
    const normalizedQuery = normalize(query);
    const hits = [];
    for (const page of catalog.pages) {
        if (!canAccessHelpPage(page, context))
            continue;
        const pageScore = scoreFields(normalizedQuery, pageFields(page, locale));
        if (!normalizedQuery || pageScore.score > 0) {
            hits.push({ page, surface: null, action: null, ...pageScore });
        }
        if (!normalizedQuery)
            continue;
        for (const surface of page.surfaces) {
            const surfaceScore = scoreFields(normalizedQuery, [
                ...surfaceFields(surface, locale),
                ...pageFields(page, locale),
            ]);
            if (surfaceScore.score > 0) {
                hits.push({ page, surface, action: null, ...surfaceScore });
            }
            for (const action of surface.actions) {
                if (!canAccessHelpAction(action, context))
                    continue;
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
        .sort((a, b) => b.score - a.score ||
        a.page.pageId.localeCompare(b.page.pageId) ||
        (a.surface?.surfaceId ?? "").localeCompare(b.surface?.surfaceId ?? "") ||
        (a.action?.actionId ?? "").localeCompare(b.action?.actionId ?? ""))
        .slice(0, limit);
}
function cleanPath(pathname) {
    const path = pathname.split(/[?#]/, 1)[0] || "/";
    return path.replace(/\/+$/, "") || "/";
}
function patternMatches(pattern, pathname) {
    const patternSegments = cleanPath(pattern).split("/").filter(Boolean);
    const pathSegments = cleanPath(pathname).split("/").filter(Boolean);
    if (patternSegments.length !== pathSegments.length)
        return false;
    return patternSegments.every((segment, index) => segment.startsWith(":") || segment === pathSegments[index]);
}
function patternSpecificity(pattern) {
    return cleanPath(pattern)
        .split("/")
        .filter(Boolean)
        .reduce((score, segment) => score + (segment.startsWith(":") ? 1 : 10), 0);
}
export function getHelpPage(pageId, catalog = HELP_CATALOG) {
    return catalog.pages.find((page) => page.pageId === pageId) ?? null;
}
export function getHelpAction(actionId, catalog = HELP_CATALOG) {
    for (const page of catalog.pages) {
        for (const surface of page.surfaces) {
            const action = surface.actions.find((candidate) => candidate.actionId === actionId);
            if (action)
                return { page, surface, action };
        }
    }
    return null;
}
export function matchHelpPage(pathname, catalog = HELP_CATALOG) {
    const candidates = catalog.pages.flatMap((page) => page.routePatterns
        .filter((pattern) => patternMatches(pattern, pathname))
        .map((pattern) => ({ page, specificity: patternSpecificity(pattern) })));
    return (candidates.sort((a, b) => b.specificity - a.specificity ||
        a.page.pageId.localeCompare(b.page.pageId))[0]?.page ?? null);
}
export function helpText(value, locale) {
    return value[locale] ?? value["pt-BR"] ?? "";
}
