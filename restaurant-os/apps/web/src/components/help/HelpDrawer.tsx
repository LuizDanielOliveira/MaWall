import { Search } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  canAccessHelpAction,
  canAccessHelpPage,
  getHelpAction,
  getHelpPage,
  helpText,
  matchHelpPage,
  searchHelp,
  type HelpAccessContext,
  type HelpAudience,
  type HelpLocale,
  type HelpPage,
  type HelpSearchHit,
} from "../../../../../packages/help-catalog/dist/index.js";
import { DialogState, Drawer } from "../ui";
import { HelpArticle } from "./HelpArticle";
import "./help.css";

function localeOf(language: string): HelpLocale {
  return language.startsWith("en") ? "en-US" : "pt-BR";
}

export function HelpDrawer({
  open,
  onClose,
  pathname,
  pageId,
  surfaceId,
  actionId,
  audience = "authenticated",
  permissions = [],
  flags = [],
}: Readonly<{
  open: boolean;
  onClose: () => void;
  pathname: string;
  pageId?: string | null;
  surfaceId?: string | null;
  actionId?: string | null;
  audience?: HelpAudience;
  permissions?: readonly string[];
  flags?: readonly string[];
}>) {
  const { t, i18n } = useTranslation();
  const locale = localeOf(i18n.language);
  const [query, setQuery] = useState("");
  const [selectedHit, setSelectedHit] = useState<HelpSearchHit | null>(null);
  const deferredQuery = useDeferredValue(query.trim());
  const access: HelpAccessContext = useMemo(
    () => ({ audience, permissions, flags }),
    [audience, flags, permissions],
  );
  const contextualPage = useMemo(() => {
    const candidate = (pageId ? getHelpPage(pageId) : null) ?? matchHelpPage(pathname);
    return candidate && canAccessHelpPage(candidate, access) ? candidate : null;
  }, [access, pageId, pathname]);
  const contextualAction = useMemo(() => {
    const candidate = actionId ? getHelpAction(actionId) : null;
    return candidate &&
      contextualPage &&
      candidate.page.pageId === contextualPage.pageId &&
      canAccessHelpAction(candidate.action, access)
      ? candidate
      : null;
  }, [access, actionId, contextualPage]);
  const contextualSurface =
    contextualAction?.surface ??
    contextualPage?.surfaces.find((item) => item.surfaceId === surfaceId) ??
    null;
  const results = useMemo(
    () =>
      deferredQuery
        ? searchHelp(deferredQuery, {
            locale,
            context: access,
            limit: 30,
          })
        : [],
    [access, deferredQuery, locale],
  );
  const articlePage: HelpPage | null = selectedHit?.page ?? contextualPage;
  const articleSurface = selectedHit?.surface ?? contextualSurface;
  const articleAction = selectedHit?.action ?? contextualAction?.action ?? null;

  function selectHit(hit: HelpSearchHit) {
    setSelectedHit(hit);
    setQuery("");
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={t("help.drawerTitle")}
      description={t("help.drawerDescription")}
      closeLabel={t("help.close")}
      footer={
        audience === "authenticated" && pathname !== "/app/help" ? (
          <a className="help-full-link" href="/app/help">
            {t("help.openFull")}
          </a>
        ) : null
      }
    >
      <label className="help-search">
        <span className="sr-only">{t("help.searchLabel")}</span>
        <Search size={17} aria-hidden="true" />
        <input
          data-autofocus
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelectedHit(null);
          }}
          placeholder={t("help.searchPlaceholder")}
          autoComplete="off"
        />
      </label>

      {deferredQuery ? (
        <section className="help-search-results" aria-label={t("help.results")}>
          <p className="help-result-count" aria-live="polite">
            {t("help.resultCount", { count: results.length })}
          </p>
          {results.length === 0 ? (
            <DialogState
              kind="empty"
              title={t("help.noResults")}
              detail={t("help.noResultsDetail")}
            />
          ) : (
            <ul>
              {results.map((hit) => (
                <li key={`${hit.page.pageId}:${hit.surface?.surfaceId ?? "page"}:${hit.action?.actionId ?? "none"}`}>
                  <button type="button" onClick={() => selectHit(hit)}>
                    <strong>
                      {hit.action
                        ? helpText(hit.action.label, locale)
                        : hit.surface
                          ? helpText(hit.surface.label, locale)
                          : helpText(hit.page.title, locale)}
                    </strong>
                    <span>{hit.action?.actionId ?? hit.surface?.surfaceId ?? hit.page.pageId}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : articlePage ? (
        <HelpArticle
          page={articlePage}
          surface={articleSurface}
          action={articleAction}
          locale={locale}
        />
      ) : (
        <DialogState
          kind="empty"
          title={t("help.noContext")}
          detail={t("help.noContextDetail")}
        />
      )}
    </Drawer>
  );
}
