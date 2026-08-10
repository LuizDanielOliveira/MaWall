import { BookOpenCheck, ShieldAlert } from "lucide-react";
import type {
  HelpAction,
  HelpLocale,
  HelpPage,
  HelpSurface,
} from "../../../../../packages/help-catalog/dist/index.js";
import { helpText } from "../../../../../packages/help-catalog/dist/index.js";
import { useTranslation } from "react-i18next";

export function HelpArticle({
  page,
  surface,
  action,
  locale,
}: Readonly<{
  page: HelpPage;
  surface?: HelpSurface | null;
  action?: HelpAction | null;
  locale: HelpLocale;
}>) {
  const { t } = useTranslation();
  const selectedSurface = surface ?? page.surfaces[0] ?? null;
  const selectedAction = action ?? null;

  return (
    <article className="help-article">
      <header>
        <span className="help-kicker">
          <BookOpenCheck size={14} aria-hidden="true" />
          {page.pageId}
        </span>
        <h3>{helpText(page.title, locale)}</h3>
        <p>{helpText(page.summary, locale)}</p>
      </header>

      {page.contentStatus === "STRUCTURAL_ONLY" ? (
        <div className="help-review-notice" role="note">
          <ShieldAlert size={17} aria-hidden="true" />
          <div>
            <strong>{t("help.structuralTitle")}</strong>
            <p>{t("help.structuralDetail")}</p>
          </div>
        </div>
      ) : null}

      {selectedSurface ? (
        <section className="help-article__surface" aria-labelledby={`help-surface-${selectedSurface.surfaceId}`}>
          <span className="help-id">{selectedSurface.surfaceId}</span>
          <h4 id={`help-surface-${selectedSurface.surfaceId}`}>
            {helpText(selectedSurface.label, locale)}
          </h4>
          <p>{helpText(selectedSurface.summary, locale)}</p>

          {selectedAction ? (
            <div className="help-action-detail">
              <span className="help-id">{selectedAction.actionId}</span>
              <strong>{helpText(selectedAction.label, locale)}</strong>
              <p>{helpText(selectedAction.summary, locale)}</p>
            </div>
          ) : selectedSurface.actions.length > 0 ? (
            <div className="help-action-list">
              <h5>{t("help.actions")}</h5>
              <ul>
                {selectedSurface.actions.map((item) => (
                  <li key={item.actionId}>
                    <span>{helpText(item.label, locale)}</span>
                    <code>{item.actionId}</code>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </article>
  );
}
