-- Resource-count entitlements complement request/delivery metering. The
-- advisory-lock enforcement lives in the API transactions; these catalog rows
-- make the limits explicit and overridable by the Commercial Control Plane.
INSERT INTO "PlanEntitlement" (
  "id", "planVersionId", "capability", "enabled", "limit"
)
VALUES
  ('legacy_ent_partner_applications_max', 'plan_version_legacy_full_v1', 'partner_api.applications.max', true, NULL),
  ('legacy_ent_partner_credentials_max', 'plan_version_legacy_full_v1', 'partner_api.credentials.max', true, NULL),
  ('legacy_ent_webhook_endpoints_max', 'plan_version_legacy_full_v1', 'webhooks.endpoints.max', true, NULL),
  ('trial_ent_partner_applications_max', 'plan_version_foundation_trial_v1', 'partner_api.applications.max', true, 3),
  ('trial_ent_partner_credentials_max', 'plan_version_foundation_trial_v1', 'partner_api.credentials.max', true, 5),
  ('trial_ent_webhook_endpoints_max', 'plan_version_foundation_trial_v1', 'webhooks.endpoints.max', true, 3)
ON CONFLICT ("planVersionId", "capability") DO NOTHING;
