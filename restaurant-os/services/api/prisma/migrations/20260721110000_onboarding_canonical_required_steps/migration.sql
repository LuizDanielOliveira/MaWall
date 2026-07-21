-- Reconcile open onboarding runs created before payments/fiscal became
-- canonical required gates. Closed historical runs stay immutable.
UPDATE "OnboardingStep" AS step
SET
  "required" = TRUE,
  "status" = 'PENDING',
  "evidence" = NULL,
  "blockedReason" = NULL,
  "completedAt" = NULL,
  "completedBy" = NULL,
  "updatedAt" = CURRENT_TIMESTAMP
FROM "OnboardingRun" AS run
WHERE step."runId" = run."id"
  AND run."status" NOT IN ('COMPLETED', 'CANCELLED')
  AND step."key" = 'fiscal_setup';

UPDATE "OnboardingStep" AS step
SET "required" = TRUE, "updatedAt" = CURRENT_TIMESTAMP
FROM "OnboardingRun" AS run
WHERE step."runId" = run."id"
  AND run."status" NOT IN ('COMPLETED', 'CANCELLED')
  AND step."key" = 'payments_setup';

INSERT INTO "OnboardingStep" (
  "id", "tenantId", "runId", "key", "label", "status", "required",
  "sortOrder", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), run."tenantId", run."id", canonical."key",
  canonical."label", 'PENDING'::"OnboardingStepStatus", TRUE,
  canonical."sortOrder", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "OnboardingRun" AS run
CROSS JOIN (
  VALUES
    ('payments_setup', 'Configuracao de pagamentos', 4),
    ('fiscal_setup', 'Configuracao fiscal', 5)
) AS canonical("key", "label", "sortOrder")
WHERE run."status" NOT IN ('COMPLETED', 'CANCELLED')
  AND NOT EXISTS (
    SELECT 1
    FROM "OnboardingStep" AS existing
    WHERE existing."runId" = run."id"
      AND existing."key" = canonical."key"
  );

-- A revisao antiga nao serve como prova depois que o gate fiscal mudou.
UPDATE "OnboardingStep" AS step
SET
  "status" = 'PENDING',
  "evidence" = NULL,
  "blockedReason" = NULL,
  "completedAt" = NULL,
  "completedBy" = NULL,
  "updatedAt" = CURRENT_TIMESTAMP
FROM "OnboardingRun" AS run
WHERE step."runId" = run."id"
  AND run."status" NOT IN ('COMPLETED', 'CANCELLED')
  AND step."key" = 'go_live_review';

UPDATE "OnboardingStep" AS step
SET "sortOrder" = canonical."sortOrder", "updatedAt" = CURRENT_TIMESTAMP
FROM "OnboardingRun" AS run
JOIN (
  VALUES
    ('business_profile', 0),
    ('branch_operations', 1),
    ('catalog', 2),
    ('team_access', 3),
    ('payments_setup', 4),
    ('fiscal_setup', 5),
    ('pos_integration', 6),
    ('impact_baseline', 7),
    ('go_live_review', 8)
) AS canonical("key", "sortOrder") ON TRUE
WHERE step."runId" = run."id"
  AND step."key" = canonical."key"
  AND run."status" NOT IN ('COMPLETED', 'CANCELLED');

UPDATE "OnboardingRun"
SET "status" = 'IN_PROGRESS', "updatedAt" = CURRENT_TIMESTAMP
WHERE "status" = 'READY'
   OR (
     "status" = 'BLOCKED'
     AND NOT EXISTS (
       SELECT 1
       FROM "OnboardingStep" AS step
       WHERE step."runId" = "OnboardingRun"."id"
         AND step."required" = TRUE
         AND step."status" = 'BLOCKED'
     )
   );
