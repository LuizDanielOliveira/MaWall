import { buildClientErrorDiagnostic, SUPPORT_ERROR_CODES, type ClientErrorDiagnostic } from "./client-error-telemetry.ts";

export type SupportTriage = "payment-review" | "access" | "integration" | "ui";
export function supportPlatform(userAgent: string): string {
  if (/Android/i.test(userAgent)) return "android-web";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios-web";
  if (/Windows/i.test(userAgent)) return /Electron\//i.test(userAgent) ? "windows-desktop" : "windows-web";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return /Electron\//i.test(userAgent) ? "macos-desktop" : "macos-web";
  if (/Linux/i.test(userAgent)) return "linux-web";
  return "web-other";
}

/** Closed fields only, revalidated even when a caller supplies a diagnostic-shaped object. */
export function buildSupportReceipt(input: {
  diagnostic: ClientErrorDiagnostic;
  exportedAt: number;
  online: boolean | null;
  userAgent?: string;
}) {
  const source = input.diagnostic;
  const time = Date.parse(source.occurredAt);
  const validTime = Number.isFinite(time) && time <= input.exportedAt;
  const normalized = buildClientErrorDiagnostic({ surface: source.surface, error: null,
    pathname: source.routeClass, releaseSha: source.releaseSha, now: validTime ? time : 0 });
  const errorCode = source.errorCode && SUPPORT_ERROR_CODES.has(source.errorCode) ? source.errorCode : null;
  const payment = /\/(cash|billing|payments|checkout)(?:\/|$)/.test(normalized.routeClass) ||
    ["PAYMENT_ATTENTION_UNAVAILABLE", "REFUND_INTENT_SERVICE_UNAVAILABLE", "MERCADOPAGO_POINT_UNKNOWN_STATE"].includes(errorCode ?? "");
  const triage: SupportTriage = payment ? "payment-review" :
    errorCode?.startsWith("MFA_") || ["http_401", "http_403"].includes(errorCode ?? "") ||
      /^\/(auth|login|signup)(?:\/|$)/.test(normalized.routeClass) ? "access" :
      errorCode?.startsWith("INTEGRATION_") || normalized.routeClass === "/app/integrations" ? "integration" : "ui";
  return Object.freeze({
    schema: "mawall-support-v1", release: normalized.releaseSha, routeClass: normalized.routeClass,
    surface: normalized.surface,
    fingerprint: /^[0-9a-f]{8}$/.test(source.fingerprint) ? source.fingerprint : "unavailable",
    errorCode, requestReference: /^request:…[0-9a-z]{8}$/.test(source.requestReference ?? "") ? source.requestReference : null,
    occurredAt: validTime ? normalized.occurredAt : null,
    exportedAt: new Date(input.exportedAt).toISOString(),
    freshness: !validTime ? "unknown" : input.exportedAt - time > 15 * 60_000 ? "older-than-15-minutes" : "recent",
    networkAtExport: input.online === true ? "online" : input.online === false ? "offline" : "unknown",
    platformReported: supportPlatform(input.userAgent ?? ""), triage,
    safeAction: triage === "payment-review" ? "inspect-existing-attempt-before-any-new-charge" :
      triage === "access" ? "verify-session-and-authorized-access" : triage === "integration" ? "inspect-existing-integration-operation" : "retry-screen-after-reviewing-drafts",
    resolutionCheck: triage === "payment-review" ? "existing-attempt-has-server-confirmed-outcome-no-duplicate" : "same-screen-loads-and-server-state-is-confirmed",
  });
}

export type SupportReceipt = ReturnType<typeof buildSupportReceipt>;
export function supportReceiptText(receipt: SupportReceipt): string { return JSON.stringify(receipt, null, 2); }

export async function copySupportReceipt(text: string, write: (value: string) => Promise<void>): Promise<boolean> {
  // This is called only after the operator sees the preview and presses Copy.
  try { await write(text); return true; } catch { return false; }
}
