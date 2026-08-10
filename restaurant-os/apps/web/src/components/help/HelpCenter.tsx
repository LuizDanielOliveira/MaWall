import { BookOpen, Search, ShieldAlert } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  HELP_CATALOG,
  helpText,
  searchHelp,
  type HelpLocale,
  type HelpPage,
  type HelpSearchHit,
} from "../../../../../packages/help-catalog/dist/index.js";
import { useEffectiveFeatureFlags } from "../../app/feature-flags-context";
import { DialogState } from "../ui";
import { HelpArticle } from "./HelpArticle";
import { enabledHelpFlags } from "./help-feature";
import "./help.css";

type Category = "all" | "dashboard" | "waiter" | "kds" | "platform" | "auth";

function localeOf(language: string): HelpLocale {
  return language.startsWith("en") ? "en-US" : "pt-BR";
}

function categoryOf(page: HelpPage): Exclude<Category, "all"> {
  const root = page.pageId.split(".", 1)[0];
  return root === "waiter" || root === "kds" || root === "platform" || root === "auth"
    ? root
    : "dashboard";
}

function resultKey(hit: HelpSearchHit): string {
  return `${hit.page.pageId}:${hit.surface?.surfaceId ?? "page"}:${hit.action?.actionId ?? "none"}`;
}

export function HelpCenter({
  permissions,
  headingLevel = "h2",
}: Readonly<{
  permissions: readonly string[];
  headingLevel?: "h1" | "h2";
}>) {
  const { t, i18n } = useTranslation();
  const { isEnabled } = useEffectiveFeatureFlags();
  const locale = localeOf(i18n.language);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("all");
  const [selected, setSelected] = useState<HelpSearchHit | null>(null);
  const deferredQuery = useDeferredValue(query.trim());
  const enabled = isEnabled("HELP_CENTER_ENABLED");
  const flags = useMemo(() => enabledHelpFlags(enabled), [enabled]);
  const allResults = useMemo(
    () =>
      searchHelp(deferredQuery, {
        locale,
        context: { permissions, flags },
        limit: 100,
      }),
    [deferredQuery, flags, locale, permissions],
  );
  const results = useMemo(
    () =>
      allResults.filter(
        (hit) => category === "all" || categoryOf(hit.page) === category,
      ),
    [allResults, category],
  );
  const categories: readonly Category[] = [
    "all",
    "dashboard",
    "waiter",
    "kds",
    "platform",
    "auth",
  ];
  const firstPageHit = results.find((hit) => !hit.surface && !hit.action) ?? results[0] ?? null;
  const article = selected ?? firstPageHit;
  const Heading = headingLevel;

  if (!enabled) return null;

  return (
    <section className="help-center" aria-labelledby="help-center-title">
      <header className="help-center__hero">
        <span className="help-kicker">
          <BookOpen size={14} aria-hidden="true" />
          {t("help.kicker")}
        </span>
        <Heading id="help-center-title">{t("help.title")}</Heading>
        <p>{t("help.subtitle")}</p>
        <label className="help-search help-search--hero">
          <span className="sr-only">{t("help.searchLabel")}</span>
          <Search size={19} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(null);
            }}
            placeholder={t("help.searchPlaceholder")}
            autoComplete="off"
          />
        </label>
      </header>

      <div className="help-review-notice help-review-notice--wide" role="note">
        <ShieldAlert size={18} aria-hidden="true" />
        <div>
          <strong>{t("help.coverageTitle")}</strong>
          <p>{t("help.coverageDetail")}</p>
        </div>
      </div>

      <nav className="help-categories" aria-label={t("help.categoriesAria")}>
        {categories.map((item) => (
          <button
            key={item}
            type="button"
            className={category === item ? "is-active" : ""}
            aria-pressed={category === item}
            onClick={() => {
              setCategory(item);
              setSelected(null);
            }}
          >
            {t(`help.categories.${item}`)}
          </button>
        ))}
      </nav>

      <div className="help-center__workspace">
        <section className="help-index" aria-labelledby="help-index-title">
          <div className="help-index__header">
            <h3 id="help-index-title">
              {deferredQuery ? t("help.results") : t("help.catalog")}
            </h3>
            <span aria-live="polite">{t("help.resultCount", { count: results.length })}</span>
          </div>
          {results.length === 0 ? (
            <DialogState
              kind="empty"
              title={t("help.noResults")}
              detail={t("help.noResultsDetail")}
            />
          ) : (
            <ul>
              {results.map((hit) => (
                <li key={resultKey(hit)}>
                  <button
                    type="button"
                    className={resultKey(selected ?? firstPageHit ?? hit) === resultKey(hit) ? "is-active" : ""}
                    onClick={() => setSelected(hit)}
                  >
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

        <div className="help-center__article">
          {article ? (
            <>
              <HelpArticle
                page={article.page}
                surface={article.surface}
                action={article.action}
                locale={locale}
              />
              {article.page.routePatterns.find((route) => !route.includes(":")) ? (
                <a
                  className="help-open-module"
                  href={article.page.routePatterns.find((route) => !route.includes(":"))}
                >
                  {t("help.openModule")}
                </a>
              ) : null}
            </>
          ) : (
            <DialogState kind="empty" title={t("help.noContext")} />
          )}
        </div>
      </div>

      <footer className="help-center__status">
        <strong>{t("help.releaseStatus")}</strong>
        <span>{HELP_CATALOG.blockers.map((item) => item.blockerId).join(" · ")}</span>
      </footer>
    </section>
  );
}
