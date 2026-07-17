import { CircleHelp, ShieldCheck, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { CalibrationDomain, SelfAssessment } from "../../lib/api";

/**
 * Metacognicao (Fase 9 · Salto 4): a Sinapse sabe o que sabe e o que NAO sabe.
 * Mostra a confianca por dominio e as lacunas — honestidade acima do chute.
 */

const TRUST_KEY: Record<string, string> = {
  trusted: "brain.metacognition.trust.trusted",
  tentative: "brain.metacognition.trust.tentative",
  blind: "brain.metacognition.trust.blind",
};
const TrustIcon = { trusted: ShieldCheck, tentative: CircleHelp, blind: TriangleAlert };

function Row({ d }: { d: CalibrationDomain }) {
  const { t } = useTranslation();
  const Icon = TrustIcon[d.trust];
  return (
    <li className={`mc-row trust-${d.trust}`}>
      <span className="mc-icon">
        <Icon size={15} />
      </span>
      <div className="mc-body">
        <div className="mc-top">
          <strong>{d.label}</strong>
          <span className="mc-badge">{TRUST_KEY[d.trust] ? t(TRUST_KEY[d.trust]) : d.trust}</span>
        </div>
        <span className="mc-note">{d.note}</span>
      </div>
    </li>
  );
}

export function Metacognition({ data }: { data: SelfAssessment }) {
  const { t } = useTranslation();
  return (
    <div className="metacog">
      <div className="mc-head">
        <div className="mc-conf">
          <strong>
            {data.overallConfidence != null ? `${Math.round(data.overallConfidence * 100)}%` : "—"}
          </strong>
          <span>{t("brain.metacognition.measuredConfidence")}</span>
        </div>
        <p className="mc-headline">{data.headline}</p>
      </div>

      <ul className="mc-list">
        {data.domains.map((d) => (
          <Row key={d.domain} d={d} />
        ))}
      </ul>

      {data.curiosities.length > 0 && (
        <div className="mc-gaps">
          <span className="mc-gaps-tag">
            <CircleHelp size={13} /> {t("brain.metacognition.wantsToLearn")}
          </span>
          <ul>
            {data.curiosities.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
