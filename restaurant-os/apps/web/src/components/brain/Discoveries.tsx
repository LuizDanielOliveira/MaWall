import {
  CheckCircle2,
  CircleDashed,
  FlaskConical,
  Moon,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { HypothesisSet, ObservedPattern } from "../../lib/api";
import { formatMonthDay } from "../../ui/formatters";

/**
 * Consolidacao: padroes observacionais que reaparecem no historico. Recorrencia
 * aumenta a forca do sinal, mas nao confirma causalidade.
 */

const OUTCOME_KEY: Record<string, string> = {
  ticket: "brain.discoveries.outcome.ticket",
  stay: "brain.discoveries.outcome.stay",
  occupancy: "brain.discoveries.outcome.occupancy",
};

function fmtDate(iso: string): string {
  return formatMonthDay(iso);
}

function Row({ h }: { h: ObservedPattern }) {
  const { t } = useTranslation();
  const recurring = h.status === "recurring";
  const Dir = h.direction === "up" ? TrendingUp : TrendingDown;
  return (
    <li className={`disc-row ${recurring ? "is-supported" : "is-proposed"}`}>
      <span className="disc-dir">
        <Dir size={16} />
      </span>
      <div className="disc-body">
        <p className="disc-statement">{h.statement}</p>
        <div className="disc-meta">
          <span className={`disc-badge ${recurring ? "ok" : "wip"}`}>
            {recurring ? (
              <CheckCircle2 size={12} />
            ) : (
              <CircleDashed size={12} />
            )}
            {recurring
              ? t("brain.discoveries.recurring")
              : t("brain.discoveries.justDetected")}
          </span>
          <span className="disc-tag">
            {OUTCOME_KEY[h.outcome] ? t(OUTCOME_KEY[h.outcome]) : h.outcome}
          </span>
          <span className="disc-tag">
            {t("brain.discoveries.samples", { count: h.sample })}
          </span>
          <span className="disc-tag">
            {t("brain.discoveries.seenSince", {
              count: h.seenCount,
              date: fmtDate(h.firstSeen),
            })}
          </span>
          <span className="disc-conf">
            {t("brain.discoveries.signalStrength", {
              score: Math.round(h.signalStrength * 100),
            })}
          </span>
        </div>
      </div>
    </li>
  );
}

export function Discoveries({ data }: { data: HypothesisSet }) {
  const { t } = useTranslation();
  const items = [...data.items].sort((a, b) => {
    if (a.status !== b.status) return a.status === "recurring" ? -1 : 1;
    return b.signalStrength - a.signalStrength;
  });
  const recurring = items.filter((h) => h.status === "recurring").length;

  if (items.length === 0) {
    return (
      <div className="discoveries">
        <div className="disc-head">
          <span className="disc-head-icon">
            <Moon size={18} />
          </span>
          <div>
            <strong>{t("brain.discoveries.emptyTitle")}</strong>
            <p>{t("brain.discoveries.emptyBody")}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="discoveries">
      <div className="disc-head">
        <span className="disc-head-icon">
          <Moon size={18} />
        </span>
        <div>
          <strong>
            {t("brain.discoveries.headCount", {
              total: items.length,
              recurring,
            })}
          </strong>
          <p>{t("brain.discoveries.headBody")}</p>
        </div>
      </div>

      <ul className="disc-list">
        {items.map((h) => (
          <Row key={h.key} h={h} />
        ))}
      </ul>

      <p className="disc-foot">
        <FlaskConical size={12} /> {t("brain.discoveries.foot")}
      </p>
    </div>
  );
}
