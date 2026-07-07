import { CircleHelp, ShieldCheck, TriangleAlert } from "lucide-react";
import type { CalibrationDomain, SelfAssessment } from "../../lib/api";

/**
 * Metacognição (Fase 9 · Salto 4): a Sinapse sabe o que sabe e o que NÃO sabe.
 * Mostra a confiança por domínio e as lacunas — honestidade acima do chute.
 */

const TRUST_LABEL: Record<string, string> = {
  trusted: "confio",
  tentative: "calibrando",
  blind: "não confio ainda",
};
const TrustIcon = { trusted: ShieldCheck, tentative: CircleHelp, blind: TriangleAlert };

function Row({ d }: { d: CalibrationDomain }) {
  const Icon = TrustIcon[d.trust];
  return (
    <li className={`mc-row trust-${d.trust}`}>
      <span className="mc-icon">
        <Icon size={15} />
      </span>
      <div className="mc-body">
        <div className="mc-top">
          <strong>{d.label}</strong>
          <span className="mc-badge">{TRUST_LABEL[d.trust]}</span>
        </div>
        <span className="mc-note">{d.note}</span>
      </div>
    </li>
  );
}

export function Metacognition({ data }: { data: SelfAssessment }) {
  return (
    <div className="metacog">
      <div className="mc-head">
        <div className="mc-conf">
          <strong>
            {data.overallConfidence != null ? `${Math.round(data.overallConfidence * 100)}%` : "—"}
          </strong>
          <span>confiança medida</span>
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
            <CircleHelp size={13} /> O que a Sinapse ainda quer aprender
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
