export declare const HELP_LOCALES: readonly ["pt-BR", "en-US"];
export type HelpLocale = (typeof HELP_LOCALES)[number];
export type LocalizedText = Readonly<Record<HelpLocale, string>>;
export type HelpContentStatus = "STRUCTURAL_ONLY" | "REVIEWED";
export type HelpPermissionMode = "all" | "any";
export type HelpAudience = "authenticated" | "platform" | "waiter" | "kds" | "anonymous";
export type HelpStateKind = "default" | "loading" | "empty" | "error" | "permission" | "offline" | "disabled";
export type HelpState = Readonly<{
    stateId: string;
    kind: HelpStateKind;
    label: LocalizedText;
    description: LocalizedText;
}>;
export type HelpAction = Readonly<{
    actionId: string;
    surfaceId: string;
    label: LocalizedText;
    summary: LocalizedText;
    requiredPermissions: readonly string[];
    permissionMode: HelpPermissionMode;
    requiredFlags: readonly string[];
    stateIds: readonly string[];
    contentStatus: HelpContentStatus;
}>;
export type HelpSurface = Readonly<{
    surfaceId: string;
    label: LocalizedText;
    summary: LocalizedText;
    stateIds: readonly string[];
    actions: readonly HelpAction[];
}>;
export type HelpPage = Readonly<{
    pageId: string;
    routePatterns: readonly string[];
    title: LocalizedText;
    summary: LocalizedText;
    audiences: readonly HelpAudience[];
    requiredPermissions: readonly string[];
    permissionMode: HelpPermissionMode;
    requiredFlags: readonly string[];
    surfaces: readonly HelpSurface[];
    states: readonly HelpState[];
    synonyms: Readonly<Record<HelpLocale, readonly string[]>>;
    relatedPageIds: readonly string[];
    contentStatus: HelpContentStatus;
    owner: string;
    reviewedAt: string | null;
    releaseSha: string;
}>;
export type HelpInventory = Readonly<{
    routePatterns: readonly string[];
    surfaceIds: readonly string[];
    actionIds: readonly string[];
}>;
export type HelpBlocker = Readonly<{
    blockerId: string;
    scope: "content" | "product" | "release";
    detail: LocalizedText;
}>;
export type HelpCatalog = Readonly<{
    schemaVersion: "1.0.0";
    releaseSha: string;
    locales: readonly HelpLocale[];
    permissions: readonly string[];
    flags: readonly string[];
    states: readonly HelpState[];
    pages: readonly HelpPage[];
    expectedInventory: HelpInventory;
    blockers: readonly HelpBlocker[];
}>;
export type HelpAccessContext = Readonly<{
    audience?: HelpAudience;
    permissions?: readonly string[];
    flags?: readonly string[];
}>;
export type HelpSearchHit = Readonly<{
    page: HelpPage;
    surface: HelpSurface | null;
    action: HelpAction | null;
    score: number;
    matchedBy: readonly string[];
}>;
export type HelpCoverageArtifact = Readonly<{
    schemaVersion: "1.0.0";
    releaseSha: string;
    catalogHash: string;
    status: "STRUCTURALLY_COMPLETE_CONTENT_BLOCKED" | "READY" | "INVALID";
    counts: Readonly<{
        pages: number;
        routesExpected: number;
        routesDocumented: number;
        surfacesExpected: number;
        surfacesDocumented: number;
        actionsExpected: number;
        actionsDocumented: number;
        reviewedPages: number;
    }>;
    coverage: Readonly<{
        routes: number;
        surfaces: number;
        actions: number;
        reviewedContent: number;
    }>;
    missing: HelpInventory;
    invalid: readonly string[];
    blockers: readonly string[];
}>;
