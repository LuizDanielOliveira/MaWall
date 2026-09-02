import assert from "node:assert/strict";
import test from "node:test";

import {
  GoPromotionZapRiskError,
  summarizeZapAlertRisks,
  zapAlertSeverity,
} from "../lib/go-promotion-zap-risk.mjs";

test("ZAP severity is independent from the confidence in parentheses", () => {
  const risks = summarizeZapAlertRisks([
    { riskcode: "0", riskdesc: "Informational (High)" },
    { riskcode: "1", riskdesc: "Low (Confirmed)" },
    { riskcode: "2", riskdesc: "Medium (High)" },
    { riskcode: "3", riskdesc: "High (Medium)" },
    { riskcode: "4", riskdesc: "Critical (High)" },
  ]);
  assert.deepEqual(risks, {
    critical: 1,
    high: 1,
    informational: 1,
    low: 1,
    medium: 1,
    total: 5,
  });
  assert.equal(
    zapAlertSeverity({ riskcode: "2", riskdesc: "Medium" }),
    "Medium",
  );
});

test("ZAP risk parsing fails closed on unknown, mismatched or ambiguous values", () => {
  for (const alert of [
    { riskcode: "2", riskdesc: "Medium (Very High)" },
    { riskcode: "2", riskdesc: "High (High)" },
    { riskcode: "9", riskdesc: "Critical (High)" },
    { riskcode: 2, riskdesc: "Medium (High)" },
    { riskcode: "2" },
    null,
  ]) {
    assert.throws(
      () => zapAlertSeverity(alert),
      (error) =>
        error instanceof GoPromotionZapRiskError &&
        error.code === "ZAP_ALERT_RISK_INVALID",
    );
  }
});
