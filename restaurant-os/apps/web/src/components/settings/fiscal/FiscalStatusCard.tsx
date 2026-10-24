import { ArrowRight, Check, CircleDashed, ReceiptText } from "lucide-react";
import { useId, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { FiscalBlocker, FiscalReadiness } from "../../../lib/fiscal-api";
import { formatDate } from "../../../ui/formatters";
import { RollingNumber } from "../../../ui/components/RollingNumber";
import {
  blockerCount,
  blockerGroups,
  blockerTarget,
  cascadeIndex,
  coverageRatio,
  type FiscalTarget,
} from "./fiscal-view";

/** Quantos produtos sem codigo a lista abre de uma vez. */
const LISTED_MISSING = 12;
/** Quantos nomes a frase de uma falta diz antes do "e mais N". */
const DETAIL_NAMES = 2;

type Props = {
  readiness: FiscalReadiness;
  onResolve: (target: FiscalTarget) => void;
  onOpenCategory: (categoryId: string) => void;
};

/**
 * O ESTADO DA NOTA DA FILIAL, em linguagem simples: nao ligada, pronta para
 * ligar ou ligada, e o que falta como LISTA ACIONAVEL — cada item que se
 * resolve nesta tela leva ao lugar onde se resolve. O que e da equipe do
 * MaWall (conexao do emissor, teto global D9) fica separado e nunca aparece
 * como tarefa do restaurante.
 *
 * Movimento: a lampada acende quando a filial fica pronta para ligar (uma
 * vez, na mola, sem pulsar para sempre); a barra de cobertura cresce na
 * mola; os contadores rolam so os digitos que mudaram; a lista chega em
 * fila. Com movimento reduzido tudo fica no estado final.
 */
export function FiscalStatusCard({
  readiness,
  onResolve,
  onOpenCategory,
}: Props) {
  const { t } = useTranslation();
  const titleId = useId();
  const missingId = useId();
  const taxIssuesId = useId();
  const [showMissing, setShowMissing] = useState(false);
  const [showTaxIssues, setShowTaxIssues] = useState(false);
  const { state, products, categories } = readiness;
  const groups = blockerGroups(readiness.blockers);
  const ratio = coverageRatio(products.active, products.covered);
  const percent = Math.round(ratio * 100);

  const cadastroDone = readiness.cadastroComplete || state !== "NOT_ENABLED";
  const steps = [
    { key: "cadastro", done: cadastroDone },
    { key: "ready", done: state !== "NOT_ENABLED" },
    { key: "enabled", done: state === "ENABLED" },
  ] as const;
  const current = steps.findIndex((step) => !step.done);

  // A frase cabe em duas linhas a 360-390px porque diz POUCOS nomes ("CNPJ,
  // Inscricao estadual e mais 7"), nao porque o CSS corta; o Resolver leva
  // ao formulario, onde cada campo que falta esta marcado.
  const names = (labels: string[]) =>
    labels.length <= DETAIL_NAMES
      ? labels.join(", ")
      : t("fiscal.blockers.more", {
          names: labels.slice(0, DETAIL_NAMES).join(", "),
          count: labels.length - DETAIL_NAMES,
        });

  const detail = (blocker: FiscalBlocker) => {
    const count = blockerCount(blocker);
    switch (blocker.code) {
      case "PROFILE_INCOMPLETE":
        return t("fiscal.blockers.PROFILE_INCOMPLETE.detail", {
          count,
          fields: names(
            blocker.fields.map((field) => t(`fiscal.profile.labels.${field}`)),
          ),
        });
      case "NON_PRODUCT_LINE_CODES_MISSING":
        return t("fiscal.blockers.NON_PRODUCT_LINE_CODES_MISSING.detail", {
          count,
          lines: names(
            blocker.lines.map((gap) => t(`fiscal.profile.lines.${gap.line}`)),
          ),
        });
      case "PRODUCTS_WITHOUT_CODES":
      case "CODES_TO_CONFIRM":
      case "TAX_CONFIGURATION_INVALID":
        return t(`fiscal.blockers.${blocker.code}.detail`, { count });
      default:
        return t(`fiscal.blockers.${blocker.code}.detail`);
    }
  };

  const item = (blocker: FiscalBlocker, index: number) => {
    const target = blocker.owner === "BRANCH" ? blockerTarget(blocker) : null;
    const body = (
      <>
        <span className="fsc-todo__mark" aria-hidden="true">
          <CircleDashed size={16} />
        </span>
        <span className="fsc-todo__copy">
          <strong>{t(`fiscal.blockers.${blocker.code}.title`)}</strong>
          <small>{detail(blocker)}</small>
        </span>
        {target ? (
          <span className="fsc-todo__go" aria-hidden="true">
            <ArrowRight size={16} />
          </span>
        ) : null}
      </>
    );
    return (
      <li
        key={blocker.code}
        style={{ "--fsc-i": cascadeIndex(index) } as CSSProperties}
      >
        {target ? (
          <button
            type="button"
            className="fsc-todo__item"
            onClick={() => onResolve(target)}
          >
            {body}
          </button>
        ) : (
          <div className="fsc-todo__item is-static">{body}</div>
        )}
      </li>
    );
  };

  const listed = products.missing.slice(0, LISTED_MISSING);
  const unlisted = products.missingCount - listed.length;
  const taxBlocker = readiness.blockers.find(
    (
      blocker,
    ): blocker is Extract<
      FiscalBlocker,
      { code: "TAX_CONFIGURATION_INVALID" }
    > => blocker.code === "TAX_CONFIGURATION_INVALID",
  );
  const taxProducts = taxBlocker?.products.slice(0, LISTED_MISSING) ?? [];
  const taxUnlisted = taxBlocker
    ? Math.max(
        0,
        taxBlocker.count - taxProducts.length - taxBlocker.lines.length,
      )
    : 0;

  return (
    <section
      className={`fsc-card fsc-status is-${state.toLowerCase()}`}
      aria-labelledby={titleId}
      data-fiscal-state={state}
    >
      <header className="fsc-status__chips">
        <span className="fsc-kicker">
          <ReceiptText size={14} aria-hidden="true" />
          {t("fiscal.panel.kicker")}
        </span>
        {state === "NOT_ENABLED" ? (
          <span className="fsc-chip">{t("fiscal.panel.optional")}</span>
        ) : null}
        <span className="fsc-chip is-env">
          {t(`fiscal.state.environment.${readiness.profile.sefazEnvironment}`)}
        </span>
      </header>

      <div className="fsc-status__lead">
        <span className="fsc-lamp" aria-hidden="true">
          <span className="fsc-lamp__core">
            {state === "ENABLED" ? <Check size={18} /> : null}
          </span>
        </span>
        <div className="fsc-status__copy" role="status">
          <h3 id={titleId}>{t(`fiscal.state.${state}.title`)}</h3>
          <p>{t(`fiscal.state.${state}.body`)}</p>
        </div>
      </div>

      {readiness.profile.sefazEnvironment === "HOMOLOGACAO" ? (
        <p className="fsc-notice is-info">
          {t("fiscal.state.homologationWarning")}
        </p>
      ) : null}

      {readiness.taxRules?.status === "UPDATE_DUE" ? (
        <p className="fsc-notice is-info" data-fiscal-rules-update>
          {t("fiscal.state.taxRulesUpdateDue", {
            supportedThrough: formatDate(
              readiness.taxRules.supportedThrough,
              "UTC",
            ),
            changesFrom: formatDate(readiness.taxRules.changesFrom, "UTC"),
          })}
        </p>
      ) : null}

      <ol className="fsc-track" aria-label={t("fiscal.state.steps.label")}>
        {steps.map((step, index) => (
          <li
            key={step.key}
            className={[
              "fsc-track__step",
              step.done ? "is-done" : "",
              index === current ? "is-current" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            aria-current={index === current ? "step" : undefined}
          >
            <span className="fsc-track__dot" aria-hidden="true">
              {step.done ? <Check size={12} /> : null}
            </span>
            <span className="fsc-track__label">
              {t(`fiscal.state.steps.${step.key}`)}
              <span className="sr-only">
                {" · "}
                {step.done
                  ? t("fiscal.state.steps.done")
                  : index === current
                    ? t("fiscal.state.steps.current")
                    : ""}
              </span>
            </span>
          </li>
        ))}
      </ol>

      <dl className="fsc-meters">
        <div className="fsc-meter is-lead">
          <dt>{t("fiscal.counters.products")}</dt>
          <dd>
            <RollingNumber
              className="fsc-meter__value"
              value={t("fiscal.counters.of", {
                covered: products.covered,
                total: products.active,
              })}
            />
            <span className="fsc-bar" aria-hidden="true">
              <span
                className="fsc-bar__fill"
                style={{ "--fsc-fill": ratio } as CSSProperties}
              />
            </span>
            <small className="fsc-meter__note">
              {t("fiscal.counters.coverage", { percent })}
            </small>
          </dd>
        </div>
        <div className="fsc-meter">
          <dt>{t("fiscal.counters.categories")}</dt>
          <dd>
            <RollingNumber
              className="fsc-meter__value"
              value={t("fiscal.counters.of", {
                covered: categories.withCodes,
                total: categories.total,
              })}
            />
          </dd>
        </div>
        <div
          className={`fsc-meter ${categories.toConfirm > 0 ? "is-warn" : ""}`}
        >
          <dt>{t("fiscal.counters.toConfirm")}</dt>
          <dd>
            <RollingNumber
              className="fsc-meter__value"
              value={String(categories.toConfirm)}
            />
          </dd>
        </div>
      </dl>

      <div className="fsc-todo">
        <h4>{t("fiscal.blockers.branchTitle")}</h4>
        {groups.branch.length === 0 ? (
          <p className="fsc-todo__none">
            <Check size={16} aria-hidden="true" />
            {t("fiscal.blockers.none")}
          </p>
        ) : (
          <ul className="fsc-todo__list">{groups.branch.map(item)}</ul>
        )}

        {taxBlocker ? (
          <div className="fsc-missing">
            <button
              type="button"
              className="fsc-link"
              aria-expanded={showTaxIssues}
              aria-controls={taxIssuesId}
              onClick={() => setShowTaxIssues((open) => !open)}
            >
              {t("fiscal.tax.affectedRecords", { count: taxBlocker.count })}
              {" · "}
              {showTaxIssues
                ? t("fiscal.missing.hide")
                : t("fiscal.missing.show")}
            </button>
            {showTaxIssues ? (
              <div id={taxIssuesId}>
                {taxProducts.length > 0 ? (
                  <p className="fsc-muted">{t("fiscal.tax.openProductHint")}</p>
                ) : null}
                <ul className="fsc-missing__list">
                  {taxProducts.map((product) => (
                    <li key={product.productId}>
                      <span className="fsc-missing__copy">
                        <strong>{product.name}</strong>
                        <small>
                          {t("fiscal.tax.reviewFields", {
                            fields: names([
                              ...new Set(
                                product.issues.map((issue) =>
                                  t(`fiscal.fields.${issue.field}`),
                                ),
                              ),
                            ]),
                          })}
                        </small>
                      </span>
                    </li>
                  ))}
                  {taxBlocker.lines.map((line) => (
                    <li key={line.line}>
                      <span className="fsc-missing__copy">
                        <strong>
                          {t(`fiscal.profile.lines.${line.line}`)}
                        </strong>
                        <small>
                          {t("fiscal.tax.reviewFields", {
                            fields: names([
                              ...new Set(
                                line.issues.map((issue) =>
                                  t(`fiscal.fields.${issue.field}`),
                                ),
                              ),
                            ]),
                          })}
                        </small>
                      </span>
                      <button
                        type="button"
                        className="fsc-btn is-quiet"
                        onClick={() => onResolve("lines")}
                      >
                        {t("fiscal.tax.editLine")}
                      </button>
                    </li>
                  ))}
                  {taxUnlisted > 0 ? (
                    <li className="fsc-missing__more">
                      {t("fiscal.tax.moreRecords", { count: taxUnlisted })}
                    </li>
                  ) : null}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        {products.missingCount > 0 ? (
          <div className="fsc-missing">
            <button
              type="button"
              className="fsc-link"
              aria-expanded={showMissing}
              aria-controls={missingId}
              onClick={() => setShowMissing((open) => !open)}
            >
              {t("fiscal.missing.title", { count: products.missingCount })}
              {" · "}
              {showMissing
                ? t("fiscal.missing.hide")
                : t("fiscal.missing.show")}
            </button>
            {showMissing ? (
              <ul id={missingId} className="fsc-missing__list">
                {listed.map((product, index) => (
                  <li
                    key={product.productId}
                    style={{ "--fsc-i": cascadeIndex(index) } as CSSProperties}
                  >
                    <span className="fsc-missing__copy">
                      <strong>{product.name}</strong>
                      <small>
                        {product.reason === "NO_CATEGORY"
                          ? t("fiscal.missing.noCategory")
                          : t("fiscal.missing.fields", {
                              fields: product.missingFields
                                .map((field) => t(`fiscal.fields.${field}`))
                                .join(", "),
                            })}
                      </small>
                    </span>
                    {product.categoryId && product.categoryName ? (
                      <button
                        type="button"
                        className="fsc-btn is-quiet"
                        onClick={() =>
                          onOpenCategory(product.categoryId as string)
                        }
                      >
                        {t("fiscal.missing.openCategory", {
                          category: product.categoryName,
                        })}
                      </button>
                    ) : null}
                  </li>
                ))}
                {unlisted > 0 ? (
                  <li className="fsc-missing__more">
                    {t("fiscal.missing.more", { count: unlisted })}
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      {groups.regulator.length > 0 ? (
        <div className="fsc-todo" data-fiscal-regulatory-pending>
          <h4>{t("fiscal.blockers.regulatorTitle")}</h4>
          <p className="fsc-muted">{t("fiscal.blockers.regulatorHint")}</p>
          <ul className="fsc-todo__list">{groups.regulator.map(item)}</ul>
        </div>
      ) : null}

      {groups.mawall.length > 0 ? (
        <div className="fsc-todo is-mawall">
          <h4>{t("fiscal.blockers.mawallTitle")}</h4>
          <p className="fsc-muted">{t("fiscal.blockers.mawallHint")}</p>
          <ul className="fsc-todo__list">{groups.mawall.map(item)}</ul>
        </div>
      ) : null}
    </section>
  );
}
