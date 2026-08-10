import { BookOpenCheck, ListChecks, ShieldAlert } from "lucide-react";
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

      {/*
        O PASSO A PASSO VEM ANTES DA REFERENCIA.
        Quem abre a ajuda no meio do servico quer saber COMO se faz, nao quais
        superficies a tela tem. A referencia estrutural continua logo abaixo,
        para quem esta auditando cobertura ou permissao — publico diferente,
        urgencia diferente.
      */}
      {page.procedures.length > 0 ? (
        <section className="help-procedures" aria-label={t("help.procedures")}>
          {page.procedures.map((procedure) => (
            <details
              key={procedure.procedureId}
              className="help-procedure"
              /* O primeiro ja vem aberto: se todos comecam fechados, a tela
                 volta a parecer vazia, que e a queixa original. */
              open={procedure.procedureId === page.procedures[0]?.procedureId}
            >
              <summary>
                <ListChecks size={15} aria-hidden="true" />
                <span>{helpText(procedure.title, locale)}</span>
                <small>
                  {t("help.stepCount", { count: procedure.steps.length })}
                </small>
              </summary>

              <p className="help-procedure__when">
                {helpText(procedure.whenToUse, locale)}
              </p>

              {procedure.preconditions.length > 0 ? (
                <div className="help-procedure__pre">
                  <h5>{t("help.preconditions")}</h5>
                  <ul>
                    {procedure.preconditions.map((item, index) => (
                      <li key={index}>{helpText(item, locale)}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <ol className="help-procedure__steps">
                {procedure.steps.map((item, index) => (
                  <li key={index}>
                    <strong>{helpText(item.action, locale)}</strong>
                    {/* A confirmacao e o que separa instrucao de receita: sem
                        ela, quem segue nao sabe se pode avancar. */}
                    <span>{helpText(item.expect, locale)}</span>
                  </li>
                ))}
              </ol>

              <p className="help-procedure__outcome">
                <strong>{t("help.outcome")}</strong>{" "}
                {helpText(procedure.outcome, locale)}
              </p>

              {procedure.troubleshooting.length > 0 ? (
                <div className="help-procedure__trouble">
                  <h5>{t("help.troubleshooting")}</h5>
                  <dl>
                    {procedure.troubleshooting.map((item, index) => (
                      <div key={index}>
                        <dt>{helpText(item.symptom, locale)}</dt>
                        <dd>{helpText(item.resolution, locale)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ) : null}
            </details>
          ))}
        </section>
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
