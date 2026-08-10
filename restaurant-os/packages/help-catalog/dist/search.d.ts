import type { HelpAccessContext, HelpAction, HelpCatalog, HelpLocale, HelpPage, HelpSearchHit, HelpSurface } from "./types.js";
export declare function canAccessHelpPage(page: HelpPage, context?: HelpAccessContext): boolean;
export declare function canAccessHelpAction(action: HelpAction, context: HelpAccessContext): boolean;
export declare function searchHelp(query: string, options?: Readonly<{
    locale?: HelpLocale;
    context?: HelpAccessContext;
    limit?: number;
    catalog?: HelpCatalog;
}>): readonly HelpSearchHit[];
export declare function getHelpPage(pageId: string, catalog?: HelpCatalog): HelpPage | null;
export declare function getHelpAction(actionId: string, catalog?: HelpCatalog): Readonly<{
    page: HelpPage;
    surface: HelpSurface;
    action: HelpAction;
}> | null;
export declare function matchHelpPage(pathname: string, catalog?: HelpCatalog): HelpPage | null;
export declare function helpText<T extends {
    readonly [key: string]: string;
}>(value: T, locale: HelpLocale): string;
