const RISK_BY_CODE = Object.freeze({
  0: "Informational",
  1: "Low",
  2: "Medium",
  3: "High",
  4: "Critical",
});

const RISK_DESCRIPTION =
  /^(Informational|Low|Medium|High|Critical)(?: \((False Positive|Low|Medium|High|Confirmed)\))?$/u;

export class GoPromotionZapRiskError extends Error {
  constructor(code) {
    super(code);
    this.name = "GoPromotionZapRiskError";
    this.code = code;
  }
}

export function summarizeZapAlertRisks(alerts) {
  if (!Array.isArray(alerts)) fail("ZAP_ALERTS_ARRAY_REQUIRED");
  const counts = {
    critical: 0,
    high: 0,
    informational: 0,
    low: 0,
    medium: 0,
  };
  for (const alert of alerts) {
    const severity = zapAlertSeverity(alert);
    counts[severity.toLowerCase()] += 1;
  }
  return Object.freeze({ ...counts, total: alerts.length });
}

export function zapAlertSeverity(alert) {
  if (
    alert === null ||
    typeof alert !== "object" ||
    Array.isArray(alert) ||
    typeof alert.riskcode !== "string" ||
    typeof alert.riskdesc !== "string"
  ) {
    fail("ZAP_ALERT_RISK_INVALID");
  }
  const expected = RISK_BY_CODE[alert.riskcode];
  const description = RISK_DESCRIPTION.exec(alert.riskdesc);
  if (expected === undefined || description?.[1] !== expected) {
    fail("ZAP_ALERT_RISK_INVALID");
  }
  return expected;
}

function fail(code) {
  throw new GoPromotionZapRiskError(code);
}
