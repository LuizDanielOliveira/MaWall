import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

/**
 * Os dois trechos aparecem PERTO um do outro no mesmo arquivo?
 *
 * Existe para afirmar "estes dois atributos estao no mesmo elemento" sem
 * depender de espacamento. Procurar a string literal com um espaco no meio
 * funciona ate o formatador quebrar a linha — e ai o gate reprova a formatacao
 * fingindo que reprovou a acessibilidade.
 */
function proximos(fonte, primeiro, segundo, janela) {
  let indice = fonte.indexOf(primeiro);
  while (indice !== -1) {
    const trecho = fonte.slice(indice, indice + janela);
    if (trecho.includes(segundo)) return true;
    indice = fonte.indexOf(primeiro, indice + 1);
  }
  return false;
}
const reports = read("apps/web/src/components/reports/ReportsCenter.tsx");
const reportExplorerCss = read(
  "apps/web/src/components/reports/reports-explorer.css",
);
// Reports are navigable routes, not an ARIA tab widget. Keep the checks scoped
// to their actual navigation and mobile label so unrelated controls cannot
// accidentally satisfy the contract. Native links retain Tab/Enter behavior.
const reportNavigation =
  reports.match(
    /<nav\b[^>]*aria-label=\{translate\("reports\.tabsAria"\)\}[^>]*>[\s\S]*?<\/nav>/,
  )?.[0] ?? "";
const reportLinks = reportNavigation.match(/<a\b[\s\S]*?<\/a>/g) ?? [];
const reportMobileNavigator =
  reports.match(
    /<label\b[^>]*className="rep-mobile-navigator"[^>]*>[\s\S]*?<\/label>/,
  )?.[0] ?? "";
const impact = read("apps/web/src/components/impact/ImpactCockpit.tsx");
const css = read("apps/web/src/reports.css");
const html = read("apps/web/index.html");
// A rota e tres modulos desde 26/09/2026: a entrada (catalogo, passo a passo,
// diagnostico), a central operacional e o painel de autoridade, cada um no
// seu chunk (os dois ultimos chegam por import()). O contrato e da ROTA,
// entao le os tres.
const integrations = [
  "apps/web/src/components/integrations/IntegrationCenter.tsx",
  "apps/web/src/components/integrations/IntegrationManagementCenter.tsx",
  "apps/web/src/components/integrations/IntegrationAuthorityPanel.tsx",
]
  .map(read)
  .join("\n");
const partnerApplications = read(
  "apps/web/src/components/integrations/PartnerApplicationManager.tsx",
);
const remoteDataBoundary = read(
  "apps/web/src/components/remote-data/RemoteDataBoundary.tsx",
);
const webhookPortal = read(
  "apps/web/src/components/integrations/WebhookDeliveryPortal.tsx",
);
const integrationCss = read(
  "apps/web/src/components/integrations/integrations.css",
);
const onboarding = read(
  "apps/web/src/components/onboarding/OnboardingChecklist.tsx",
);
const onboardingCss = read("apps/web/src/components/onboarding/onboarding.css");
const commercial = read(
  "apps/web/src/components/commercial/SubscriptionPanel.tsx",
);
const commercialCss = read("apps/web/src/components/commercial/commercial.css");
const commercialStatusCss =
  commercialCss.match(/^\.commerce-plan-status\s*\{[^}]*\}/m)?.[0] ?? "";
const designTokens = read("apps/web/src/design-system/v2/tokens.css");
const settings = read("apps/web/src/components/settings/SettingsCenter.tsx");
const settingsCss = read("apps/web/src/settings.css");
const loginCss = read("apps/web/src/login.css");
const platform = read("apps/web/src/pages/PlatformAccountsPage.tsx");
const platformCss = read("apps/web/src/pages/platform-accounts.css");
const platformTenantCss = read(
  "apps/web/src/components/platform/platform-tenant-panels.css",
);
const browserQuality = read("scripts/check-web-browser-quality.mjs");
const bundleBudget = read("scripts/check-web-bundle-budget.mjs");
const sharedTabs = read("apps/web/src/ui/components/Tabs.tsx");
const sharedTabNavigation = read("apps/web/src/ui/use-tab-list.ts");
const settingsDrawer = read(
  "apps/web/src/components/settings/kit/KitDrawer.tsx",
);
const settingsShell = read("apps/web/src/components/settings/kit/KitShell.tsx");
const settingsHelp = read("apps/web/src/components/settings/kit/KitHelp.tsx");
const settingsHelpCss = read(
  "apps/web/src/components/settings/kit/kit-help.css",
);
const settingsNav = read("apps/web/src/components/settings/kit/KitNav.tsx");
const settingsMotion = read(
  "apps/web/src/components/settings/kit/settings-motion.css",
);
const surfacePresence = read("apps/web/src/ui/use-surface-presence.ts");
const settingsBranchFields = read(
  "apps/web/src/components/settings/branch-tabs/BranchTaskPanel.tsx",
);
const settingsBranchCss = read(
  "apps/web/src/components/settings/branch-tabs/branch-tabs.css",
);
const settingsSpecialHelp = read(
  "apps/web/src/components/settings/sections/SpecialHelp.tsx",
);

const contracts = [
  [
    /<section\b[^>]*role=\{inline \? "region" : "dialog"\}[^>]*aria-modal=\{!inline && routePanel \? true : undefined\}[^>]*aria-labelledby=\{titleId\}/.test(
      settingsDrawer,
    ) && settingsDrawer.includes("{...presence.props}"),
    "settings editors are named regions; focused drawers are modal only while logically open and retain inert exit",
  ],
  [
    settingsDrawer.includes("if (inline) return;") &&
      settingsDrawer.includes("!inline && presence.present"),
    "settings page editors do not trap keyboard focus or add a drawer scrim",
  ],
  [
    settingsMotion.includes("prefers-reduced-motion: reduce") &&
      /animation:\s*none !important/.test(settingsMotion) &&
      /transition:\s*none !important/.test(settingsMotion),
    "settings motion respects reduced-motion preferences",
  ],
  [
    settingsShell.includes('role={dialog ? "dialog" : undefined}') &&
      settingsShell.includes(
        "aria-modal={dialog && open ? true : undefined}",
      ) &&
      settingsShell.includes(
        "closeButton.current?.focus({ preventScroll: true })",
      ) &&
      settingsShell.includes("trapTab(event, preview.current)") &&
      settingsShell.includes("useDialogLifecycle(preview, onClose, Boolean(modal && open))") &&
      settingsShell.includes('className="skit-preview-backdrop"'),
    "settings mobile preview is a named dialog with initial focus and a keyboard loop",
  ],
  [
    settingsDrawer.includes("trapTab(event, dialog.current)") &&
      settingsDrawer.includes(
        "title.current?.focus({ preventScroll: true })",
      ) &&
      settingsDrawer.includes('event.key === "Escape"') &&
      settingsShell.includes("target.focus({ preventScroll: true })"),
    "settings task drawer traps keyboard focus and restores it on exit",
  ],
  [
    /<button\b[^>]*className="skit-help__toggle"[^>]*aria-expanded=\{open\}[^>]*aria-controls=\{`\$\{id\}-body`\}[^>]*aria-labelledby=\{`\$\{id\}-label \$\{id\}-title`\}/.test(
      settingsHelp,
    ) &&
      /className="skit-help__body"\s+hidden=\{!presence\.present\}/.test(
        settingsHelp,
      ) &&
      settingsHelp.includes("{...presence.props}") &&
      surfacePresence.includes('"aria-hidden": !open || undefined') &&
      surfacePresence.includes("inert: !open || undefined"),
    "settings contextual help is a named disclosure with a controlled body",
  ],
  [
    settingsHelp.includes('event.key !== "Escape"') &&
      settingsHelp.includes("event.stopPropagation()") &&
      settingsHelp.includes("trigger.current?.focus()"),
    "settings help Escape closes only help and returns focus to its trigger",
  ],
  [
    /\.skit-help__toggle\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/.test(
      settingsHelpCss,
    ) && settingsHelpCss.includes(".skit-help__toggle:focus-visible"),
    "settings help keeps a visible keyboard focus and 44px touch target",
  ],
  [
    settingsNav.includes('aria-label={t("settings.kit.nav.label")}') &&
      settingsNav.includes('aria-current={current ? "page" : undefined}') &&
      ["ArrowDown", "ArrowUp", "Home", "End", "Escape"].every((key) =>
        settingsNav.includes(`"${key}"`),
      ),
    "settings task navigation announces its current destination and supports keyboard access",
  ],
  [
    settingsBranchFields.includes('"aria-labelledby": `${id}-label`') &&
      settingsBranchFields.includes('"aria-describedby": describedBy') &&
      settingsBranchFields.includes(
        '"aria-invalid": Boolean(error || rulesId)',
      ) &&
      settingsBranchFields.includes('role="alert" id={`${id}-error`}'),
    "branch settings fields expose names, descriptions and invalid-state errors",
  ],
  [
    /<button\b[^>]*role="switch"[^>]*aria-checked=\{value === true\}/.test(
      settingsBranchFields,
    ) && settingsBranchCss.includes(".gbr-switch:focus-visible"),
    "branch settings toggles expose their state and visible keyboard focus",
  ],
  [
    settingsSpecialHelp.includes("<KitHelp") &&
      proximos(
        settingsSpecialHelp,
        'role="group"',
        'aria-label={t("settings.sections.common.topics")}',
        160,
      ),
    "special settings tasks use shared accessible help and named topic groups",
  ],
  [html.includes('<html lang="pt-BR">'), "document language"],
  [reportNavigation.length > 0, "named report route navigation"],
  [
    reportLinks.length > 0 &&
      reportLinks.every(
        (link) =>
          link.includes("href={reportHref(id)}") &&
          /<span>\s*\{translate\(definition\.labelKey\)\}\s*<\/span>/.test(
            link,
          ),
      ),
    "named report links with navigable URLs",
  ],
  [
    reportLinks.length > 0 &&
      reportLinks.every((link) =>
        link.includes('aria-current={tab === id ? "page" : undefined}'),
      ),
    "current report route announced",
  ],
  [
    reportLinks.length > 0 &&
      !/\btabIndex\s*=|\brole\s*=|\bonKeyDown\s*=/.test(reportNavigation),
    "report links preserve native keyboard navigation",
  ],
  [
    reportLinks.length > 0 &&
      reportLinks.every((link) =>
        /if\s*\(event\.metaKey\s*\|\|\s*event\.ctrlKey\s*\|\|\s*event\.shiftKey\s*\|\|\s*event\.altKey\)\s*return;\s*event\.preventDefault\(\);\s*selectTab\(id\)/.test(
          link,
        ),
      ),
    "report links preserve modified browser navigation",
  ],
  [
    /<section\b[^>]*className="rep-content"[^>]*aria-labelledby="report-view-title"/.test(
      reports,
    ) &&
      /<h2\b[^>]*id="report-view-title"[^>]*>\s*\{active\s*&&\s*translate\(active\.labelKey\)\}\s*<\/h2>/.test(
        reports,
      ),
    "report content region named by current heading",
  ],
  [
    reportMobileNavigator.includes(
      '{translate("reports.explorer.chooseReport")}',
    ) &&
      /<select\b[^>]*value=\{tab\}/.test(reportMobileNavigator) &&
      reportMobileNavigator.includes("selectTab(event.target.value as Tab)") &&
      reportMobileNavigator.includes("</select>"),
    "mobile report selector has native label and current value",
  ],
  [
    reportMobileNavigator.includes("{navigation.map((group)") &&
      /<optgroup\b[^>]*label=\{translate\(group\.labelKey\)\}/.test(
        reportMobileNavigator,
      ) &&
      /<option\b[^>]*value=\{id\}[^>]*>\s*\{translate\(tabDefinition\(id\)!\.labelKey\)\}\s*<\/option>/.test(
        reportMobileNavigator,
      ),
    "mobile report selector exposes named grouped destinations",
  ],
  [
    /\.rep-explorer\s+:is\(button,\s*summary,\s*a,\s*input,\s*select\):focus-visible\s*\{[^}]*outline:\s*2px solid var\(--ros-brand-action\)/.test(
      reportExplorerCss,
    ),
    "visible keyboard focus for report links and mobile selector",
  ],
  [
    reports.includes("<RemoteDataBoundary") &&
      reports.includes("state={reportState}") &&
      proximos(
        remoteDataBoundary,
        'state === "initial-loading"',
        'role="status"',
        420,
      ) &&
      proximos(remoteDataBoundary, 'role="status"', 'aria-live="polite"', 120),
    "loading live status",
  ],
  [reports.includes('role="alert"'), "error live alert"],
  [reports.includes('aria-live="polite"'), "polite report updates"],
  [impact.includes("<details"), "keyboard-native metric drilldown"],
  [impact.includes("<summary>"), "named metric drilldown control"],
  [impact.includes('aria-labelledby="impact-title"'), "named impact region"],
  [
    impact.includes('<h2 id="impact-title"'),
    "impact content heading below shell h1",
  ],
  [!reports.includes("<h1"), "single shell h1 on report routes"],
  [
    css.includes(".impact-drilldown summary:focus-visible"),
    "visible drilldown focus",
  ],
  [css.includes("@media (max-width: 680px)"), "small-screen impact layout"],
  [
    integrations.includes(
      'aria-label={t("integrations.center.connectionsNavAria")}',
    ),
    "named integration connection navigation",
  ],
  [
    integrations.includes('aria-labelledby="integration-wizard-title"'),
    "named integration wizard",
  ],
  [integrations.includes('role="alert"'), "integration errors announced"],
  [
    integrations.includes('<h2 id="integrations-title"') &&
      !integrations.includes("<h1"),
    "single shell h1 on integrations route",
  ],
  [
    commercialCss.includes(".integration-head h2"),
    "integration h2 preserves page-title styling",
  ],
  [
    commercialStatusCss.includes("color: var(--ros-success-strong)") &&
      commercialStatusCss.includes("background: var(--ros-success-soft)") &&
      designTokens.includes("--ros-success-strong: var(--ros-color-success-700)") &&
      designTokens.includes("--ros-success-strong: #7ce0b1"),
    "commercial success badge AA foreground",
  ],
  [
    integrationCss.includes(".provider-grid > button:focus-visible") ||
      integrationCss.includes(".provider-grid > button:hover,"),
    "integration provider keyboard focus styling",
  ],
  [
    integrationCss.includes("@media (max-width: 420px)"),
    "390px integration layout",
  ],
  [
    partnerApplications.includes('aria-labelledby="partner-manager-title"'),
    "named partner applications region",
  ],
  [
    proximos(
      partnerApplications,
      "aria-expanded={credentialOpen}",
      '"partner-credential-form"',
      240,
    ) &&
      partnerApplications.includes("{credentialOpen && (") &&
      partnerApplications.includes('id="partner-credential-form"'),
    "mounted partner credential controls",
  ],
  [
    partnerApplications.includes(
      'aria-controls={createOpen ? "partner-application-form" : undefined}',
    ),
    "mounted partner application controls",
  ],
  [
    partnerApplications.includes('role="alert"'),
    "partner application errors announced",
  ],
  [
    webhookPortal.includes('aria-labelledby="webhook-title"'),
    "named webhook portal region",
  ],
  [
    webhookPortal.includes(
      'aria-label={t("integrations.webhooks.endpointsNavAria")}',
    ),
    "named webhook endpoint navigation",
  ],
  [
    // Os dois atributos no MESMO elemento, tolerando quebra de linha.
    //
    // A versao anterior procurava a string literal `role="dialog"
    // aria-modal="true"` — os dois grudados, com um unico espaco. O prettier
    // quebrou o JSX em linhas e o gate ficou VERMELHO com a acessibilidade
    // intacta. Gate que reprova formatacao ensina a ignorar vermelho, e ai ele
    // deixa de proteger o que veio proteger.
    //
    // A janela de 160 caracteres preserva a intencao original (mesmo elemento,
    // nao dois dialogos diferentes no arquivo) sem depender de espacamento.
    proximos(webhookPortal, 'role="dialog"', 'aria-modal="true"', 160),
    "modal one-time webhook secret",
  ],
  [
    webhookPortal.includes('aria-describedby="webhook-secret-description"'),
    "described webhook secret dialog",
  ],
  [
    webhookPortal.includes("document.activeElement === first") &&
      webhookPortal.includes("document.activeElement === last"),
    "webhook secret focus trap",
  ],
  [
    webhookPortal.includes("disabled={!acknowledged}"),
    "webhook secret acknowledgement before dismissal",
  ],
  [
    onboarding.includes('aria-label={t("onboarding.progressAria")}'),
    "named onboarding progress",
  ],
  [onboarding.includes('role="alert"'), "onboarding errors announced"],
  [
    onboarding.includes('<h2 id="onboarding-title"') &&
      onboarding.includes('<h2 id="onboarding-empty-title"') &&
      !onboarding.includes("<h1"),
    "single shell h1 across onboarding states",
  ],
  [
    commercialCss.includes(".onboarding-head h2") &&
      commercialCss.includes(".onboarding-intro h2"),
    "onboarding h2 preserves page-title styling",
  ],
  [
    onboardingCss.includes("@media (max-width: 420px)"),
    "390px onboarding layout",
  ],
  [
    commercial.includes('role="progressbar"'),
    "commercial usage progress semantics",
  ],
  [
    commercial.includes('<h2 id="subscription-title"'),
    "subscription content heading below shell h1",
  ],
  [
    settings.includes('<h2>{t("settings.title")}</h2>') &&
      !settings.includes("<h1"),
    "single shell h1 on settings routes",
  ],
  [
    settingsCss.includes(".set-head h2"),
    "settings h2 preserves page-title styling",
  ],
  [css.includes(".rep-head h2"), "reports h2 preserves page-title styling"],
  [
    css.includes("color: var(--ros-color-success-700, #1f6246)"),
    "impact quality badge AA foreground",
  ],
  [
    loginCss.includes(".login-visual-copy h2") &&
      loginCss.includes("color: #f8f5ef;"),
    "explicit accessible login hero heading color",
  ],
  [platform.includes('role="dialog"'), "tenant detail dialog semantics"],
  [platform.includes('aria-modal="true"'), "modal tenant detail state"],
  [
    platform.includes('aria-current={tenantTab === tab ? "page" : undefined}'),
    "tenant tab current-page state",
  ],
  [
    platformCss.includes(".pc-drawer-tabs a:focus-visible"),
    "visible tenant tab focus",
  ],
  [
    platformTenantCss.includes(".pt-chip") &&
      platformTenantCss.includes(
        "color: var(--ros-color-success-700, #1f6246)",
      ),
    "platform active chip AA foreground",
  ],
  [
    browserQuality.includes('path: "/app/onboarding"'),
    "dynamic onboarding browser audit",
  ],
  [
    browserQuality.includes('path: "/app/settings/subscription"'),
    "dynamic subscription browser audit",
  ],
  [
    browserQuality.includes('path: "/platform/tenants/quality-tenant/plan"'),
    "dynamic platform commercial browser audit",
  ],
  [
    browserQuality.includes("login-mfa-viewport") &&
      browserQuality.includes("MFA creates global page scroll"),
    "dynamic MFA viewport audit",
  ],
  [
    browserQuality.includes("floor-command-surface-viewport") &&
      browserQuality.includes("floor-mobile-command-surface-viewport") &&
      browserQuality.includes("floor-selection-safe-insets") &&
      browserQuality.includes(
        "selected floor table is not fully visible outside the contextual drawer",
      ) &&
      browserQuality.includes("floor movement dock covers a table"),
    "dynamic floor camera, dock and mobile viewport audit",
  ],
  [
    browserQuality.includes("primary-navigation-rail") &&
      browserQuality.includes("contextual-navigation-flyout") &&
      browserQuality.includes("modules-center-dialog"),
    "dynamic three-level navigation audit",
  ],
  [
    browserQuality.includes("alerts-bell-composition"),
    "dynamic alert badge composition audit",
  ],
  [
    browserQuality.includes("table-operation-occupied-modal"),
    "dynamic occupied table modal audit",
  ],
  [
    sharedTabs.includes("tabIndex={tab.id === active ? 0 : -1}"),
    "shared tabs use roving focus",
  ],
  // Keyboard handling belongs to the shared controller. Verify the actual
  // component wiring as well, so an unused helper cannot satisfy this gate.
  // Runtime RTL/axis/boundary behavior is exercised by the component suite.
  [
    sharedTabs.includes('from "../use-tab-list"') &&
      sharedTabs.includes("useTabList({") &&
      sharedTabs.includes("{...navigation.listProps}") &&
      sharedTabs.includes("{...navigation.tabProps(tab.id)}"),
    "shared tabs wire the shared keyboard and ARIA controller",
  ],
  [
    ["ArrowLeft", "ArrowRight", "Home", "End"].every((key) =>
      sharedTabNavigation.includes(`"${key}"`),
    ) &&
      sharedTabNavigation.includes("onKeyDown(event, value)") &&
      sharedTabNavigation.includes("event.preventDefault()") &&
      sharedTabNavigation.includes("onChange(items[target])") &&
      sharedTabNavigation.includes(
        "buttons.current.get(items[target])?.focus()",
      ),
    "shared tabs support arrow and boundary keys",
  ],
  [
    sharedTabNavigation.includes('"ArrowUp"') &&
      sharedTabNavigation.includes('"ArrowDown"') &&
      sharedTabNavigation.includes('"aria-orientation": direction') &&
      sharedTabNavigation.includes('flexDirection.startsWith("column")'),
    "shared tabs expose and follow the responsive orientation",
  ],
  [
    sharedTabNavigation.includes('direction === "horizontal"') &&
      sharedTabNavigation.includes(
        'getComputedStyle(event.currentTarget).direction === "rtl"',
      ) &&
      sharedTabNavigation.includes("event.key === next ? !rtl : rtl"),
    "shared tabs reverse horizontal keys in RTL",
  ],
  [
    sharedTabs.includes("aria-controls={tab.controls}"),
    "shared tabs can name their controlled panels",
  ],
  [
    browserQuality.includes("page must expose exactly one h1 (found"),
    "diagnostic single-h1 browser contract",
  ],
  [
    bundleBudget.includes("withFileTypes: true") &&
      bundleBudget.includes("entry.isDirectory()") &&
      bundleBudget.includes("entry.isFile()"),
    "recursive file-only bundle asset scan",
  ],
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
