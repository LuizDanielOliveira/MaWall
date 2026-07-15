import type {
  PartnerScope,
  WebhookDelivery,
  WebhookDeliveryStatus,
} from "./api";

export const PUBLIC_WEBHOOK_EVENTS: readonly string[];
export const PARTNER_SCOPES: readonly PartnerScope[];

export function buildWebhookEndpointPayload(draft: {
  applicationId: string;
  url: string;
  description: string;
  eventTypes: string[];
}): {
  applicationId: string;
  url: string;
  description?: string;
  eventTypes: string[];
};

export function buildPartnerApplicationPayload(draft: {
  name: string;
  description: string;
  branchId: string;
  credentialName: string;
  scopes: PartnerScope[];
  environment: "live" | "test";
  expiresAt: string;
}): {
  name: string;
  description?: string;
  branchId?: string;
  credentialName?: string;
  scopes: PartnerScope[];
  environment: "live" | "test";
  expiresAt?: string;
};

export function buildPartnerCredentialPayload(draft: {
  name: string;
  scopes: PartnerScope[];
  environment: "live" | "test";
  expiresAt: string;
}): {
  name: string;
  scopes: PartnerScope[];
  environment: "live" | "test";
  expiresAt?: string;
};

export function safeWebhookUrlLabel(value: string): string;
export function isWebhookDestinationShapeAllowed(value: string): boolean;
export function canReplayWebhookDelivery(status: WebhookDeliveryStatus): boolean;
export function toWebhookDeliveryView(delivery: WebhookDelivery): Omit<WebhookDelivery, "branchId">;
