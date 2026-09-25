/**
 * Public, documentary observations from the application's Developer Portal.
 * This is a readiness manifest, NOT an authorization policy. No runtime,
 * command, scheduler or production capability may depend on these records.
 *
 * Match the declared public clientId exactly; never apply one application's
 * result to every restaurant or infer authorization from a local ACTIVE row.
 * A credential stored as JSON may contain a different clientId: readiness does
 * not decrypt it or claim that the declared identity has been authenticated.
 * Updating a record requires a new dated observation. Selected modules are
 * requested scope, not granted API permissions. Never store clientSecret here.
 */
export type IfoodReadinessEvidence = {
  clientId: string;
  applicationName: string;
  applicationSlug: string;
  observedOn: string;
  applicationStatus: 'IN_REVIEW' | 'APPROVED' | 'REJECTED';
  requestedModules: readonly string[];
  orderEventsHomologation: {
    status: 'APPROVED';
    observedOn: string;
    score: number;
    maximumScore: number;
    transport: 'POLLING';
  };
  /** Portal observation only; not a live /merchants response or a runtime grant. */
  authorizedMerchantIds: readonly string[];
};

export const IFOOD_READINESS_EVIDENCE: readonly IfoodReadinessEvidence[] = [
  {
    clientId: 'a448a87e-77de-42b8-8be3-4fd2baad0579',
    applicationName: 'MaWall PDV — Homologação',
    applicationSlug: 'mawall-pdv-homologao',
    // 2026-09-25, owner's screenshots: the "Homologação aprovada" e-mail and a
    // Portal status of "Parcialmente homologado" (Order and Events homologated,
    // Merchant not). Requested modules come from the 11:29 UTC Details tab; a
    // 13:27 UTC capture shows all seven checked, unconfirmed, so not here.
    // docs/releases/evidence/ifood-portal-observation-2026-09-25.json
    observedOn: '2026-09-25',
    applicationStatus: 'APPROVED',
    requestedModules: ['MERCHANT', 'ORDER', 'EVENTS'],
    orderEventsHomologation: {
      status: 'APPROVED',
      observedOn: '2026-09-22',
      score: 60,
      maximumScore: 60,
      transport: 'POLLING',
    },
    authorizedMerchantIds: [],
  },
];

export function findIfoodReadinessEvidence(
  clientId: unknown,
): IfoodReadinessEvidence | null {
  if (typeof clientId !== 'string' || !clientId.trim()) return null;
  return (
    IFOOD_READINESS_EVIDENCE.find(
      (entry) => entry.clientId === clientId.trim(),
    ) ?? null
  );
}
