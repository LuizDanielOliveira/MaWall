import type { IntegrationConnectionStatus, IntegrationMode } from "./api";

export type IntegrationWizardDraft = {
  provider: string;
  displayName: string;
  externalAccountRef: string;
  secret: string;
  sourceRef: string;
  clientId: string;
  documentIds: string;
};

export function buildIntegrationConnectionPayload(draft: IntegrationWizardDraft, scopedSecretRef?: string): {
  provider: string;
  displayName: string;
  mode: IntegrationMode;
  externalAccountRef?: string;
  secretRef?: string;
  config?: Record<string, unknown>;
};
export function isIntegrationDataStale(value: string | null | undefined, now?: number): boolean;
export function canRunIntegrationOperations(status: IntegrationConnectionStatus): boolean;
