import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  PARTNER_SCOPES,
  buildPartnerApplicationPayload,
  buildPartnerCredentialPayload,
  buildWebhookEndpointPayload,
  canReplayWebhookDelivery,
  isWebhookDestinationShapeAllowed,
  safeWebhookUrlLabel,
  toWebhookDeliveryView,
} from "./webhook-ui.js";

test("creates webhooks only from the public catalog and an existing application", () => {
  assert.deepEqual(
    buildWebhookEndpointPayload({
      applicationId: "application-a",
      url: " https://partner.example/hooks/restaurant?token=hidden ",
      description: " Produção ",
      eventTypes: ["order.sent", "order.sent", "internal.secret.rotated"],
    }),
    {
      applicationId: "application-a",
      url: "https://partner.example/hooks/restaurant?token=hidden",
      description: "Produção",
      eventTypes: ["order.sent"],
    },
  );
});

test("normalizes explicit partner application and credential boundaries", () => {
  assert.deepEqual(PARTNER_SCOPES, [
    "branches:read",
    "products:read",
    "orders:read",
    "payments:read",
  ]);
  assert.deepEqual(
    buildPartnerApplicationPayload({
      name: "  Fiscal Partner  ",
      description: "  Emissão e consulta  ",
      branchId: "branch-a",
      credentialName: "  Produção  ",
      scopes: ["orders:read", "orders:read", "admin:write"],
      environment: "live",
      expiresAt: "2026-08-01T10:30:00.000Z",
    }),
    {
      name: "Fiscal Partner",
      description: "Emissão e consulta",
      branchId: "branch-a",
      credentialName: "Produção",
      scopes: ["orders:read"],
      environment: "live",
      expiresAt: "2026-08-01T10:30:00.000Z",
    },
  );
  assert.deepEqual(
    buildPartnerCredentialPayload({
      name: "  BI read-only ",
      scopes: ["branches:read", "products:read"],
      environment: "test",
      expiresAt: "",
    }),
    {
      name: "BI read-only",
      scopes: ["branches:read", "products:read"],
      environment: "test",
    },
  );
});

test("masks URL query values and never projects a webhook payload", () => {
  assert.equal(
    safeWebhookUrlLabel(
      "https://partner.example/hooks/restaurant?token=hidden",
    ),
    "https://partner.example/hooks/restaurant?…",
  );
  const view = toWebhookDeliveryView({
    id: "delivery-a",
    branchId: null,
    eventId: "event-a",
    eventType: "order.sent",
    eventVersion: 1,
    status: "FAILED",
    attempts: 3,
    availableAt: "2026-07-14T12:00:00.000Z",
    responseStatus: 500,
    lastErrorCode: "UPSTREAM_500",
    deliveredAt: null,
    createdAt: "2026-07-14T12:00:00.000Z",
    updatedAt: "2026-07-14T12:01:00.000Z",
    payload: { card: "never-render" },
  });
  assert.equal(JSON.stringify(view).includes("payload"), false);
  assert.equal(JSON.stringify(view).includes("never-render"), false);
});

test("mirrors the server URL shape policy before asking for step-up", () => {
  const destinationWithUserInfo = new URL("https://partner.example/hooks");
  destinationWithUserInfo.username = "fixture-client";
  destinationWithUserInfo.password = "fixture-value";

  assert.equal(
    isWebhookDestinationShapeAllowed("https://partner.example/hooks"),
    true,
  );
  assert.equal(
    isWebhookDestinationShapeAllowed("https://partner.example:443/hooks"),
    true,
  );
  assert.equal(
    isWebhookDestinationShapeAllowed("http://partner.example/hooks"),
    false,
  );
  assert.equal(
    isWebhookDestinationShapeAllowed(destinationWithUserInfo.href),
    false,
  );
  assert.equal(
    isWebhookDestinationShapeAllowed(
      "https://partner.example/hooks?token=hidden",
    ),
    false,
  );
  assert.equal(
    isWebhookDestinationShapeAllowed("https://partner.example/hooks#fragment"),
    false,
  );
  assert.equal(
    isWebhookDestinationShapeAllowed("https://partner.example:8443/hooks"),
    false,
  );
});

test("offers replay for every server-supported state except in-flight processing", () => {
  assert.equal(canReplayWebhookDelivery("FAILED"), true);
  assert.equal(canReplayWebhookDelivery("DEAD_LETTER"), true);
  assert.equal(canReplayWebhookDelivery("PENDING"), true);
  assert.equal(canReplayWebhookDelivery("PROCESSING"), false);
  assert.equal(canReplayWebhookDelivery("DELIVERED"), true);
});

test("keeps one-time secrets out of caches, storage and logs in the portal", () => {
  const source = readFileSync(
    new URL(
      "../components/integrations/WebhookDeliveryPortal.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(
    source,
    /navigator\.clipboard\.writeText\(oneTimeSecret\.secret\)/,
  );
  assert.match(source, /setOneTimeSecret\(null\)/);
  assert.doesNotMatch(source, /useMutation/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|console\./);
  assert.doesNotMatch(source, /\.payload\b|\bpayload\s*:/i);
});

test("keeps partner API keys in the one-time parent dialog, outside query mutation caches", () => {
  const source = readFileSync(
    new URL(
      "../components/integrations/PartnerApplicationManager.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(source, /api\.createPartnerApplication/);
  assert.match(source, /api\.createPartnerCredential/);
  assert.match(source, /api\.revokePartnerCredential/);
  assert.match(source, /onCredentialSecret/);
  assert.doesNotMatch(source, /useMutation/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|console\./);
});
