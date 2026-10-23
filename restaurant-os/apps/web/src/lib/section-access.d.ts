import type { DashboardSection } from "./dashboard-route";
import type {
  EffectiveFeatureFlags,
  ReleaseCapabilities,
} from "./effective-feature-flags";

export type SectionMobileBehavior = "allow" | "block" | "direct";
export type SectionAccessReason =
  "permission" | "capability" | "unknown-section";

export type SectionAccessContext = Readonly<{
  permissions?: readonly string[];
  featureFlags?: Partial<EffectiveFeatureFlags>;
  releaseCapabilities?: Partial<ReleaseCapabilities>;
}>;

export type SectionRequirement = Readonly<{
  allOf: readonly string[];
  anyOf: readonly string[];
}>;

export type SectionResourceRequirement = SectionRequirement &
  Readonly<{ id: string; capability: SectionCapability | null }>;

export type SectionCapability =
  | Readonly<{ anyOf: readonly SectionCapability[] }>
  | Readonly<{
      source: "release" | "feature-flag";
      key: string;
      allowed: readonly unknown[];
    }>;

export type SectionAccessDefinition = SectionRequirement &
  Readonly<{
    id: DashboardSection;
    route: `/app/${DashboardSection}`;
    capability: SectionCapability | null;
    mobile: SectionMobileBehavior;
    loader: () => Promise<Record<string, unknown>>;
    queries: readonly SectionResourceRequirement[];
    actions: readonly SectionResourceRequirement[];
    telemetry: `dashboard.section.${DashboardSection}`;
  }>;

export const SECTION_ACCESS: Readonly<
  Record<DashboardSection, SectionAccessDefinition>
>;

export function sectionAccessDecision(
  sectionId: string,
  context?: SectionAccessContext,
): Readonly<{
  allowed: boolean;
  reason: SectionAccessReason | null;
}>;

export function isSectionPermissionAllowed(
  sectionId: string,
  permissions?: readonly string[],
): boolean;

export function authorizedDashboardSections(
  context?: SectionAccessContext,
  candidates?: readonly DashboardSection[],
): DashboardSection[];

export function authorizedMobileSections(
  context?: SectionAccessContext,
): DashboardSection[];

export function sectionAllowsQuery(
  sectionId: DashboardSection,
  queryId: string,
  context?: SectionAccessContext,
): boolean;

export function sectionsAllowQuery(
  sectionIds: readonly DashboardSection[],
  queryId: string,
  context?: SectionAccessContext,
): boolean;

export function sectionAllowsAction(
  sectionId: DashboardSection,
  actionId: string,
  context?: SectionAccessContext,
): boolean;

export type ProductionQueueId = "kitchen" | "bar";

export type ProductionQueueAuthority = Readonly<{
  canView: boolean;
  canStart: boolean;
  canReady: boolean;
  canDeliver: boolean;
  canSignalReady: boolean;
}>;

export function productionQueueAuthority(
  queueId: string,
  context?: SectionAccessContext,
): ProductionQueueAuthority;

export type PlatformConsoleReason = "no-session" | "not-super-admin";

export function platformConsoleDecision(
  user: { isSuperAdmin?: boolean } | null | undefined,
): Readonly<{ allowed: boolean; reason: PlatformConsoleReason | null }>;

export function isPlatformConsoleAllowed(
  user: { isSuperAdmin?: boolean } | null | undefined,
): boolean;

export function sectionRequiresCapability(sectionId: string): boolean;

export function sectionPermissionSnapshot(
  sectionId: DashboardSection,
  context?: SectionAccessContext,
): string[];

export function sectionCapabilityAllows(
  sectionId: string,
  context?: Pick<SectionAccessContext, "featureFlags" | "releaseCapabilities">,
): boolean;

export function loadSectionModule<TModule = Record<string, unknown>>(
  sectionId: DashboardSection,
  context?: SectionAccessContext,
  loaderOverride?: () => Promise<TModule>,
): Promise<TModule>;
