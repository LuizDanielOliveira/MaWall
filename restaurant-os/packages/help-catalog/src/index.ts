export { HELP_CATALOG, HELP_STATES } from "./catalog.js";
export {
  BRAIN_SURFACES,
  DASHBOARD_SECTIONS,
  HELP_ACTION_INVENTORY,
  HELP_CATALOG_RELEASE_SHA,
  HELP_CENTER_FLAG,
  HELP_PERMISSION_INVENTORY,
  HELP_ROUTE_INVENTORY,
  HELP_SURFACE_INVENTORY,
  INTEGRATION_TABS,
  KDS_SURFACES,
  ONBOARDING_SURFACES,
  PLATFORM_TABS,
  REPORT_IDS,
  SETTINGS_SURFACES,
} from "./inventory.js";
export {
  canAccessHelpAction,
  canAccessHelpPage,
  getHelpAction,
  getHelpPage,
  helpText,
  matchHelpPage,
  searchHelp,
} from "./search.js";
export {
  buildHelpCoverageArtifact,
  canonicalJson,
  validateHelpCatalog,
} from "./coverage.js";
export type {
  HelpAccessContext,
  HelpAction,
  HelpAudience,
  HelpBlocker,
  HelpCatalog,
  HelpContentStatus,
  HelpCoverageArtifact,
  HelpInventory,
  HelpLocale,
  HelpPage,
  HelpPermissionMode,
  HelpSearchHit,
  HelpState,
  HelpStateKind,
  HelpSurface,
  LocalizedText,
} from "./types.js";
