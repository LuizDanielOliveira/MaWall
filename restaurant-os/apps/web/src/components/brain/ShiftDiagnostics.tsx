import { useTranslation } from "react-i18next";
import { CircleAlert, CircleCheck, ExternalLink } from "lucide-react";
import type {
  AssistantBriefing,
  DailySummary,
  SelfAssessment,
} from "../../lib/api";
import { formatCurrency, formatDateTime } from "../../ui/formatters";

/**
 * DIAGNOSTICO DA IA — o lugar para onde foi o erro cru.
 *
 * A tela antiga colocava "HTTP 429 · insufficient_quota · o provedor OpenAI
 * esta sem credito" no meio da operacao, ocupando uma faixa enorme acima da
 * primeira recomendacao. Para quem esta com o salao cheio, isso e ruido: a
 * pergunta e "o que ainda funciona?", nao "qual foi o codigo HTTP".
 *
 * Entao a operacao ficou com uma frase ("Sinapse em modo limitado" + o que
 * continua disponivel) e TODO o resto — provedor, codigo, desde quando, custo,
 * chamadas, cache, calibragem — mudou para ca, atras de um clique, para quem
 * administra. O link de conserto continua vindo do servidor, porque so ele sabe
 * qual das quatro causas possiveis e a de hoje.
 */
export function ShiftDiagnostics({
  briefing,
  daily,
  metacognition,
  realtimeActive,
  lastRead,
}: {
  briefing: AssistantBriefing | null;
  daily: DailySummary | null;
  metacognition: SelfAssessment | null;
  realtimeActive: boolean;
  lastRead: string | null;
}) {
  const { t } = useTranslation();
  const engine = briefing?.engine ?? null;
  const healthy = briefing?.source === "llm";

  return (
    <div className="cmd-diagnostics">
      {/* ---------- motor ---------- */}
      <section aria-labelledby="cmd-diag-engine">
        <h3 id="cmd-diag-engine">{t("shift.diag.engine")}</h3>
        <p className={`cmd-diag-state is-${healthy ? "ok" : "down"}`}>
          {healthy ? (
            <CircleCheck size={16} aria-hidden="true" />
          ) : (
            <CircleAlert size={16} aria-hidden="true" />
          )}
          {healthy
            ? t("shift.diag.engineOk")
            : (engine?.reason ?? t("shift.diag.engineDown"))}
        </p>
        <dl className="cmd-diag-list">
          <div>
            <dt>{t("shift.diag.configured")}</dt>
            <dd>
              {engine?.configured === true
                ? t("shift.diag.yes")
                : engine?.configured === false
                  ? t("shift.diag.no")
                  : t("shift.diag.unknown")}
            </dd>
          </div>
          {engine?.reasonCode && (
            <div>
              <dt>{t("shift.diag.reasonCode")}</dt>
              <dd>
                <code>{engine.reasonCode}</code>
              </dd>
            </div>
          )}
          {engine?.since && (
            <div>
              <dt>{t("shift.diag.since")}</dt>
              <dd>{formatDateTime(engine.since)}</dd>
            </div>
          )}
          <div>
            <dt>{t("shift.diag.lastRead")}</dt>
            <dd>{lastRead ? formatDateTime(lastRead) : "—"}</dd>
          </div>
          <div>
            <dt>{t("shift.diag.realtime")}</dt>
            <dd>
              {realtimeActive
                ? t("shift.diag.socketOn")
                : t("shift.diag.socketOff")}
            </dd>
          </div>
        </dl>
        {engine?.fix && (
          <a
            className="cmd-diag-fix"
            href={engine.fix.href}
            {...(engine.fix.href.startsWith("http")
              ? { target: "_blank", rel: "noreferrer noopener" }
              : {})}
          >
            {engine.fix.label}
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}
      </section>

      {/* ---------- custo ---------- */}
      {daily && (
        <section aria-labelledby="cmd-diag-cost">
          <h3 id="cmd-diag-cost">{t("shift.diag.cost")}</h3>
          <p className="cmd-diag-note">
            {t("shift.diag.costNote", {
              date: daily.date,
            })}
          </p>
          <div className="cmd-diag-figures">
            <article>
              <strong>{formatCurrency(daily.ai.costCents)}</strong>
              <span>{t("shift.diag.costDay")}</span>
            </article>
            <article>
              <strong>{daily.ai.calls}</strong>
              <span>{t("shift.diag.calls")}</span>
            </article>
            <article>
              <strong>
                {daily.ai.cacheHitRate == null
                  ? "—"
                  : `${Math.round(daily.ai.cacheHitRate * 100)}%`}
              </strong>
              <span>{t("shift.diag.cache")}</span>
            </article>
          </div>
        </section>
      )}

      {/* ---------- calibragem ---------- */}
      {metacognition && (
        <section aria-labelledby="cmd-diag-trust">
          <h3 id="cmd-diag-trust">{t("shift.diag.trust")}</h3>
          <p className="cmd-diag-note">{metacognition.headline}</p>
          <ul className="cmd-diag-domains">
            {metacognition.domains.map((domain) => (
              <li key={domain.domain} data-trust={domain.trust}>
                <div>
                  <strong>{domain.label}</strong>
                  <small>{domain.note}</small>
                </div>
                <span>
                  {domain.accuracy == null
                    ? t("shift.diag.noSample")
                    : `${Math.round(domain.accuracy * 100)}% · ${domain.metricLabel}`}
                </span>
              </li>
            ))}
          </ul>
          {metacognition.gaps.length > 0 && (
            <>
              <h4>{t("shift.diag.gaps")}</h4>
              <ul className="cmd-diag-gaps">
                {metacognition.gaps.slice(0, 5).map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </div>
  );
}
