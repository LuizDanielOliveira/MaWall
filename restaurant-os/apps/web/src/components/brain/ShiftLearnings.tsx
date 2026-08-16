import { useTranslation } from "react-i18next";
import { ArrowDownRight, ArrowUpRight, Info, Repeat2 } from "lucide-react";
import type {
  AssistantLearning,
  EconomicsImpact,
  HypothesisSet,
  LearningArm,
  ObservedAssociationArm,
} from "../../lib/api";
import { formatCurrency, formatDate } from "../../ui/formatters";

/**
 * "MEMORIA" VIROU "APRENDIZADOS".
 *
 * "Memoria" e abstrato e um pouco assustador: nao diz o que foi guardado nem o
 * que aquilo muda. Esta gaveta responde as duas coisas em portugues de
 * restaurante — o padrao observado, em quantos turnos ele apareceu, desde
 * quando, e o que a Sinapse passou a fazer por causa dele.
 *
 * O que NAO existe aqui: botao de "confirmar", "corrigir" ou "excluir"
 * aprendizado. Nenhum desses tem endpoint no servidor hoje, e um botao que so
 * pisca e pior do que nenhum botao. O que existe de verdade — a amostra, a
 * janela, a forca do sinal e a ressalva de que recorrencia nao prova causa —
 * esta todo aqui.
 */
export function ShiftLearnings({
  hypotheses,
  learning,
  learningArms,
  observedAssociationArms,
  economics,
}: {
  hypotheses: HypothesisSet | null;
  learning: AssistantLearning | null;
  learningArms: LearningArm[];
  observedAssociationArms: ObservedAssociationArm[];
  economics: EconomicsImpact | null;
}) {
  const { t } = useTranslation();
  const patterns = hypotheses?.items ?? [];
  const arms = [...learningArms]
    .filter((arm) => arm.sample >= 3)
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 6);
  const associations = observedAssociationArms
    .filter((arm) => arm.confident)
    .slice(0, 4);

  return (
    <div className="cmd-learnings">
      {/* ---------- padroes observados ---------- */}
      <section aria-labelledby="cmd-learn-patterns">
        <h3 id="cmd-learn-patterns">{t("shift.learn.patterns")}</h3>
        {patterns.length > 0 ? (
          <ul className="cmd-learn-list">
            {patterns.slice(0, 8).map((pattern) => (
              <li key={pattern.key}>
                <div className="cmd-learn-head">
                  <span
                    className={`cmd-learn-dir is-${pattern.direction}`}
                    aria-hidden="true"
                  >
                    {pattern.direction === "up" ? (
                      <ArrowUpRight size={14} />
                    ) : (
                      <ArrowDownRight size={14} />
                    )}
                  </span>
                  <strong>{pattern.statement}</strong>
                </div>
                <p className="cmd-learn-basis">
                  {t("shift.learn.basis", {
                    sample: pattern.sample,
                    seen: pattern.seenCount,
                    first: formatDate(pattern.firstSeen),
                    last: formatDate(pattern.lastSeen),
                  })}
                </p>
                <span className={`cmd-learn-status is-${pattern.status}`}>
                  {pattern.status === "recurring"
                    ? t("shift.learn.recurring")
                    : t("shift.learn.detected")}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="cmd-empty-line">{t("shift.learn.noPatterns")}</p>
        )}
        <p className="cmd-caveat">
          <Info size={14} aria-hidden="true" />
          {t("shift.learn.caveat")}
        </p>
      </section>

      {/* ---------- o que funciona quando ela sugere ---------- */}
      {(arms.length > 0 || associations.length > 0) && (
        <section aria-labelledby="cmd-learn-works">
          <h3 id="cmd-learn-works">{t("shift.learn.works")}</h3>
          {arms.length > 0 && (
            <table className="cmd-table">
              <thead>
                <tr>
                  <th scope="col">{t("shift.learn.kind")}</th>
                  <th scope="col">{t("shift.learn.context")}</th>
                  <th scope="col">{t("shift.learn.rate")}</th>
                  <th scope="col">{t("shift.learn.sample")}</th>
                </tr>
              </thead>
              <tbody>
                {arms.map((arm) => (
                  <tr key={arm.key}>
                    <td>{arm.kind}</td>
                    <td>{arm.bucket}</td>
                    <td>{Math.round(arm.rate * 100)}%</td>
                    <td>{arm.sample}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {associations.map((arm) => (
            <p key={arm.key} className="cmd-learn-assoc">
              <Repeat2 size={14} aria-hidden="true" />
              {t("shift.learn.association", {
                kind: arm.kind,
                bucket: arm.bucket,
                uplift: Math.round(arm.upliftPp),
                sample: arm.sample,
              })}
            </p>
          ))}
        </section>
      )}

      {/* ---------- o que o feedback mudou ---------- */}
      {learning && (
        <section aria-labelledby="cmd-learn-feedback">
          <h3 id="cmd-learn-feedback">{t("shift.learn.feedback")}</h3>
          <p className="cmd-learn-basis">
            {t("shift.learn.feedbackBasis", {
              feedbacks: learning.feedbacks,
              days: learning.windowDays,
              decisions: learning.decisions,
            })}
          </p>
          {learning.lastAdjustments.length > 0 ? (
            <ul className="cmd-learn-adjust">
              {learning.lastAdjustments.slice(0, 5).map((adjustment) => (
                <li key={adjustment}>{adjustment}</li>
              ))}
            </ul>
          ) : (
            <p className="cmd-empty-line">{t("shift.learn.noAdjust")}</p>
          )}
        </section>
      )}

      {/* ---------- impacto medido ---------- */}
      {economics && economics.resolved > 0 && (
        <section aria-labelledby="cmd-learn-impact">
          <h3 id="cmd-learn-impact">{t("shift.learn.impact")}</h3>
          <p className="cmd-learn-basis">
            {t("shift.learn.impactBasis", {
              days: economics.windowDays,
              resolved: economics.resolved,
              observed: economics.observed,
            })}
          </p>
          <div className="cmd-learn-figures">
            <article>
              <strong>{Math.round(economics.realizedMinutes)}</strong>
              <span>{t("shift.learn.minutesSaved")}</span>
            </article>
            {economics.realizedCents > 0 && (
              <article>
                <strong>{formatCurrency(economics.realizedCents)}</strong>
                <span>{t("shift.learn.moneyRecovered")}</span>
              </article>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
