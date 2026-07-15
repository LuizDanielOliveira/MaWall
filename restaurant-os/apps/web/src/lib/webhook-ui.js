export const PUBLIC_WEBHOOK_EVENTS = Object.freeze([
  "order.created",
  "order.sent",
  "order.cancelled",
  "bill.payment_registered",
  "bill.closed",
  "table_session.opened",
  "table_session.closed",
]);

export const PARTNER_SCOPES = Object.freeze([
  "branches:read",
  "products:read",
  "orders:read",
  "payments:read",
]);

const PUBLIC_EVENT_SET = new Set(PUBLIC_WEBHOOK_EVENTS);
const PARTNER_SCOPE_SET = new Set(PARTNER_SCOPES);

export function buildWebhookEndpointPayload(draft) {
  const eventTypes = [...new Set(draft.eventTypes)]
    .filter((eventType) => PUBLIC_EVENT_SET.has(eventType));
  const description = draft.description.trim();
  return {
    applicationId: draft.applicationId,
    url: draft.url.trim(),
    ...(description ? { description } : {}),
    eventTypes,
  };
}

export function buildPartnerApplicationPayload(draft) {
  const description = draft.description.trim();
  const credentialName = draft.credentialName.trim();
  return {
    name: draft.name.trim(),
    ...(description ? { description } : {}),
    ...(draft.branchId ? { branchId: draft.branchId } : {}),
    ...(credentialName ? { credentialName } : {}),
    scopes: normalizedScopes(draft.scopes),
    environment: draft.environment,
    ...(draft.expiresAt
      ? { expiresAt: new Date(draft.expiresAt).toISOString() }
      : {}),
  };
}

export function buildPartnerCredentialPayload(draft) {
  return {
    name: draft.name.trim(),
    scopes: normalizedScopes(draft.scopes),
    environment: draft.environment,
    ...(draft.expiresAt
      ? { expiresAt: new Date(draft.expiresAt).toISOString() }
      : {}),
  };
}

export function safeWebhookUrlLabel(value) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}${url.search ? "?…" : ""}`;
  } catch {
    return "URL inválida";
  }
}

export function isWebhookDestinationShapeAllowed(value) {
  try {
    const url = new URL(value.trim());
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (!url.port || url.port === "443")
    );
  } catch {
    return false;
  }
}

export function canReplayWebhookDelivery(status) {
  return status !== "PROCESSING";
}

/** Runtime allowlist: an unexpected backend field such as payload never reaches the view. */
export function toWebhookDeliveryView(delivery) {
  return {
    id: String(delivery.id),
    eventId: String(delivery.eventId),
    eventType: String(delivery.eventType),
    eventVersion: Number(delivery.eventVersion),
    status: String(delivery.status),
    attempts: Number(delivery.attempts),
    availableAt: String(delivery.availableAt),
    responseStatus:
      delivery.responseStatus === null ? null : Number(delivery.responseStatus),
    lastErrorCode:
      delivery.lastErrorCode === null ? null : String(delivery.lastErrorCode),
    deliveredAt:
      delivery.deliveredAt === null ? null : String(delivery.deliveredAt),
    createdAt: String(delivery.createdAt),
    updatedAt: String(delivery.updatedAt),
  };
}

function normalizedScopes(scopes) {
  return [...new Set(scopes)].filter((scope) => PARTNER_SCOPE_SET.has(scope));
}
