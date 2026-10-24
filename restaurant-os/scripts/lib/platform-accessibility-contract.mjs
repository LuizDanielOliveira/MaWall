export const PLATFORM_ACCESSIBILITY_FILES = Object.freeze({
  page: "apps/web/src/pages/PlatformAccountsPage.tsx",
  shared: "apps/web/src/pages/platform-page-shared.tsx",
  people: "apps/web/src/pages/PlatformPeoplePage.tsx",
  provision: "apps/web/src/pages/PlatformProvisioningPage.tsx",
  panels: "apps/web/src/components/platform/PlatformTenantPanels.tsx",
  ifood: "apps/web/src/components/platform/PlatformTenantIfoodOrdersPanel.tsx",
  css: "apps/web/src/pages/platform-accounts.css",
  tenantCss: "apps/web/src/components/platform/platform-tenant-panels.css",
  tokens: "apps/web/src/design-system/v2/tokens.css",
  modal: "apps/web/src/ui/components/Modal.tsx",
  confirm: "apps/web/src/ui/components/ConfirmDialog.tsx",
  dialogLifecycle: "apps/web/src/ui/dialog-lifecycle.ts",
  browser: "scripts/check-web-browser-quality.mjs",
});

// These source contracts complement the compiled browser audit. Read each
// extracted component and the actual shared primitive instead of requiring a
// modal wrapper around the new route-based tenant detail.
export function platformAccessibilityContracts(sources, { pages, fixtures }) {
  const s = Object.fromEntries(Object.entries(sources).map(([key, value]) => [key, value.replace(/\/\*[\s\S]*?\*\//g, "")]));
  const tight = (value) => value.replace(/\s+/g, "");
  const nav = s.page.match(/<nav\b[^>]*className="pa-client-nav"[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? "";
  const chip = s.tenantCss.match(/(?:^|\n)\.pt-chip\s*\{[^}]*\}/)?.[0] ?? "";
  const dialog = s.modal.match(/<div\b[^>]*role="dialog"[^>]*>/)?.[0] ?? "";
  const tenantRoot = "/platform/tenants/quality-tenant/";
  const tabs = ["summary", "plan", "billing", "onboarding", "integrations", "data-health", "ifood-orders", "impact", "people", "account"];
  return [
    [
      /<main\b[^>]*id="pa-main"[^>]*tabIndex=\{-1\}/.test(s.page) &&
        /<a\b[^>]*className="pa-skip"[^>]*href="#pa-main"/.test(s.page) &&
        /<h1\b[^>]*ref=\{heading\}[^>]*tabIndex=\{-1\}/.test(s.page) &&
        /<h2>\s*\{t\(tabKeys\[route.tab\]\)\}/.test(s.page) &&
        nav.includes('aria-label={t("platformPage.accounts.drawer.tabsAria")}') &&
        !/role="dialog"|aria-modal=/.test(s.page),
      "platform tenant detail uses page landmarks, a skip link and named local navigation",
    ],
    [
      tight(s.page).includes("heading.current?.focus({preventScroll:true})") &&
        tight(s.page).includes(".getElementById(context.focus)?.focus({preventScroll:true})") &&
        tight(s.page).includes("focus:document.activeElement?.id||null") &&
        tight(s.page).includes("},[location.pathname])"),
      "platform page transitions focus the heading and restore the client link on return",
    ],
    [
      [s.people, s.provision, s.panels, s.ifood].every((source) =>
        /<ConfirmDialog\b[\s\S]*?\btitle=/.test(source) && source.includes("<DialogPresence>") && source.includes("onClose=")) &&
        /<Modal\b/.test(s.people) && /<Modal\b[^>]*title=\{title\}/.test(s.confirm) &&
        dialog.includes('aria-modal="true"') && dialog.includes("aria-labelledby={titleId}") &&
        s.modal.includes("useDialogLifecycle(dialogRef, onClose)") &&
        s.dialogLifecycle.includes('event.key === "Escape"') &&
        s.dialogLifecycle.includes('event.key !== "Tab"') &&
        s.dialogLifecycle.includes("event.shiftKey && activeElement === first") &&
        s.dialogLifecycle.includes("last.focus({ preventScroll: true })") &&
        s.dialogLifecycle.includes("first.focus({ preventScroll: true })") &&
        s.dialogLifecycle.includes('document.addEventListener("keydown", onKey)') &&
        s.dialogLifecycle.includes('document.addEventListener("focusin", onFocusIn)') &&
        s.dialogLifecycle.includes("previouslyFocused.focus({ preventScroll: true })"),
      "extracted platform command dialogs retain named modal state, keyboard containment and focus return",
    ],
    [
      /<PlatformLink\b[^>]*href=\{platformTenantTabPath\(route.tenantId, tab\)\}[^>]*aria-current=\{route.tab === tab \? "page" : undefined\}/.test(nav) &&
        /<a\s+\{\.\.\.rest\}\s+href=\{href\}\s+onClick=\{follow\}/.test(s.shared) &&
        ["button", "ctrlKey", "metaKey", "shiftKey", "altKey"].every((key) => s.shared.includes(`event.${key}`)) &&
        !/role="tablist"|role="tab"|tabIndex=/.test(nav),
      "platform tenant destinations announce current page and preserve native modified link navigation",
    ],
    [
      /\.pa-shell\s+:focus-visible\s*\{[^}]*outline:\s*[23]px solid var\(--ros-focus-color\)[^}]*outline-offset:\s*[23]px/.test(s.css) &&
        /\.pa-skip:focus\s*\{[^}]*transform:\s*none/.test(s.css) &&
        !/tabIndex=\{-1\}/.test(s.shared.match(/<a\b[^>]*>/)?.[0] ?? ""),
      "platform links and skip navigation retain visible keyboard focus",
    ],
    [
      s.panels.includes('className="pt-chip"') &&
        chip.includes("color: var(--ros-success-strong)") &&
        chip.includes("background: var(--ros-success-soft)") &&
        s.tokens.includes("--ros-success-strong: var(--ros-color-success-700)") &&
        s.tokens.includes("--ros-success-strong: #7ce0b1"),
      "platform active chip uses the light and dark AA foreground tokens",
    ],
    [
      s.browser.includes('from "./lib/platform-browser-fixture.mjs"') &&
        s.browser.includes("...PLATFORM_BROWSER_PAGES") &&
        s.browser.includes("Object.assign(fixtures, platformBrowserFixtures())") &&
        tabs.every((tab) => pages.some((page) => page.path === tenantRoot + tab && page.readySelector?.includes(`tenant-${tab}`))) &&
        pages.some((page) => page.path === tenantRoot + "plan" && page.readySelector.includes(".pt-plan-card")) &&
        Boolean(fixtures["/api/platform/tenants/quality-tenant/commercial/subscription"]) &&
        ["platform-page-target-and-navigation", "platform-client-page-return", "platform-local-route-focus"].every((check) => s.browser.includes(`name: "${check}"`)) &&
        s.browser.includes("platform client navigation lost heading focus or return context") &&
        s.browser.includes("platform local navigation did not preserve route and heading focus"),
      "dynamic platform browser audit covers every tenant page and checks route focus and return context",
    ],
  ];
}
