import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const reports = read("apps/web/src/components/reports/ReportsCenter.tsx");
const impact = read("apps/web/src/components/impact/ImpactCockpit.tsx");
const css = read("apps/web/src/reports.css");
const html = read("apps/web/index.html");
const integrations = read("apps/web/src/components/integrations/IntegrationCenter.tsx");
const partnerApplications = read("apps/web/src/components/integrations/PartnerApplicationManager.tsx");
const webhookPortal = read("apps/web/src/components/integrations/WebhookDeliveryPortal.tsx");
const integrationCss = read("apps/web/src/components/integrations/integrations.css");
const onboarding = read("apps/web/src/components/onboarding/OnboardingChecklist.tsx");
const onboardingCss = read("apps/web/src/components/onboarding/onboarding.css");
const commercial = read("apps/web/src/components/commercial/SubscriptionPanel.tsx");
const platform = read("apps/web/src/pages/PlatformAccountsPage.tsx");
const platformCss = read("apps/web/src/pages/platform-accounts.css");
const browserQuality = read("scripts/check-web-browser-quality.mjs");

const contracts = [
  [html.includes('<html lang="pt-BR">'), "document language"],
  [reports.includes('role="tablist"'), "report tablist semantics"],
  [reports.includes('role="tab"'), "report tab semantics"],
  [reports.includes("aria-selected={tab === t.id}"), "selected tab state"],
  [reports.includes("tabIndex={tab === t.id ? 0 : -1}"), "roving tab focus"],
  [reports.includes('event.key === "ArrowRight"'), "arrow-key tab navigation"],
  [reports.includes("aria-labelledby={`report-tab-${tab}`}"), "named tab panel"],
  [reports.includes('role="status"'), "loading live status"],
  [reports.includes('role="alert"'), "error live alert"],
  [reports.includes('aria-live="polite"'), "polite report updates"],
  [impact.includes("<details"), "keyboard-native metric drilldown"],
  [impact.includes("<summary>"), "named metric drilldown control"],
  [impact.includes('aria-labelledby="impact-title"'), "named impact region"],
  [css.includes(".impact-drilldown summary:focus-visible"), "visible drilldown focus"],
  [css.includes("@media (max-width: 680px)"), "small-screen impact layout"],
  [integrations.includes('aria-label="Conexões configuradas"'), "named integration connection navigation"],
  [integrations.includes('aria-labelledby="integration-wizard-title"'), "named integration wizard"],
  [integrations.includes('role="alert"'), "integration errors announced"],
  [integrationCss.includes(".provider-grid > button:focus-visible") || integrationCss.includes(".provider-grid > button:hover,"), "integration provider keyboard focus styling"],
  [integrationCss.includes("@media (max-width: 420px)"), "390px integration layout"],
  [partnerApplications.includes('aria-labelledby="partner-manager-title"'), "named partner applications region"],
  [partnerApplications.includes('aria-controls={credentialOpen ? "partner-credential-form" : undefined}'), "mounted partner credential controls"],
  [partnerApplications.includes('aria-controls={createOpen ? "partner-application-form" : undefined}'), "mounted partner application controls"],
  [partnerApplications.includes('role="alert"'), "partner application errors announced"],
  [webhookPortal.includes('aria-labelledby="webhook-title"'), "named webhook portal region"],
  [webhookPortal.includes('aria-label="Endpoints de webhook"'), "named webhook endpoint navigation"],
  [webhookPortal.includes('role="dialog" aria-modal="true"'), "modal one-time webhook secret"],
  [webhookPortal.includes('aria-describedby="webhook-secret-description"'), "described webhook secret dialog"],
  [webhookPortal.includes('document.activeElement === first') && webhookPortal.includes('document.activeElement === last'), "webhook secret focus trap"],
  [webhookPortal.includes('disabled={!acknowledged}'), "webhook secret acknowledgement before dismissal"],
  [onboarding.includes('aria-label="Progresso da implantação"'), "named onboarding progress"],
  [onboarding.includes('role="alert"'), "onboarding errors announced"],
  [onboardingCss.includes("@media (max-width: 420px)"), "390px onboarding layout"],
  [commercial.includes('role="progressbar"'), "commercial usage progress semantics"],
  [platform.includes('role="dialog"'), "tenant detail dialog semantics"],
  [platform.includes('aria-modal="true"'), "modal tenant detail state"],
  [platform.includes('aria-current={tenantTab === tab ? "page" : undefined}'), "tenant tab current-page state"],
  [platformCss.includes(".pc-drawer-tabs a:focus-visible"), "visible tenant tab focus"],
  [browserQuality.includes('path: "/app/onboarding"'), "dynamic onboarding browser audit"],
  [browserQuality.includes('path: "/app/settings/subscription"'), "dynamic subscription browser audit"],
  [browserQuality.includes('path: "/platform/tenants/quality-tenant/plan"'), "dynamic platform commercial browser audit"],
];

const missing = contracts.filter(([ok]) => !ok).map(([, label]) => label);
if (missing.length > 0) {
  console.error(`FAIL accessibility contract missing: ${missing.join(", ")}`);
  process.exit(1);
}
console.log(`PASS ${contracts.length} deterministic accessibility contracts.`);

function read(relative) {
  return readFileSync(join(root, relative), "utf8");
}
