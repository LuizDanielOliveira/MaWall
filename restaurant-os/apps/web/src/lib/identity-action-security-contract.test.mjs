import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const setPasswordSource = await readFile(
  new URL("../auth/SetPasswordPage.tsx", import.meta.url),
  "utf8",
);
const htmlSource = await readFile(
  new URL("../../index.html", import.meta.url),
  "utf8",
);
const platformSource = await readFile(
  new URL("../pages/PlatformAccountsPage.tsx", import.meta.url),
  "utf8",
);
const identityServiceSource = await readFile(
  new URL(
    "../../../../services/api/src/auth/identity-action.service.ts",
    import.meta.url,
  ),
  "utf8",
);
const onboardingSource = await readFile(
  new URL(
    "../../../../services/api/src/onboarding/onboarding.service.ts",
    import.meta.url,
  ),
  "utf8",
);
const identityMigrationSource = await readFile(
  new URL(
    "../../../../services/api/prisma/migrations/20260721090000_identity_action_tokens/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
const onboardingMigrationSource = await readFile(
  new URL(
    "../../../../services/api/prisma/migrations/20260721110000_onboarding_canonical_required_steps/migration.sql",
    import.meta.url,
  ),
  "utf8",
);

test("one-time identity links are consumed from the fragment and scrubbed immediately", () => {
  assert.match(setPasswordSource, /window\.location\.hash/);
  assert.match(setPasswordSource, /useLayoutEffect/);
  assert.match(setPasswordSource, /window\.history\.replaceState/);
  assert.match(setPasswordSource, /window\.location\.pathname/);
});

test("the application refuses to send referrers", () => {
  assert.match(
    htmlSource,
    /<meta\s+name="referrer"\s+content="no-referrer"\s*\/>/,
  );
});

test("one-time invite and recovery links stay outside React Query caches", () => {
  assert.match(platformSource, /await api\.provisionTenant/);
  assert.match(platformSource, /await api\.platformPasswordResetLink/);
  assert.doesNotMatch(
    platformSource,
    /mutationFn:[\s\S]{0,120}api\.platformPasswordResetLink/,
  );
  assert.doesNotMatch(
    platformSource,
    /mutationFn:[\s\S]{0,120}api\.provisionTenant/,
  );
});

test("concurrent issuers serialize revoke plus create for each user and action", () => {
  assert.match(identityServiceSource, /pg_advisory_xact_lock/);
  assert.match(
    identityServiceSource,
    /identity-action-issue:\$\{input\.userId\}:\$\{input\.type\}/,
  );
  assert.match(
    identityServiceSource,
    /pg_advisory_xact_lock[\s\S]*?accountActionToken\.updateMany[\s\S]*?accountActionToken\.create/,
  );
  assert.match(
    identityMigrationSource,
    /CREATE UNIQUE INDEX "AccountActionToken_one_live_per_user_type_key"[\s\S]*?WHERE "consumedAt" IS NULL AND "revokedAt" IS NULL/,
  );
});

test("go-live stays blocked while fiscal issuance is not wired and certified", () => {
  assert.match(onboardingSource, /key: 'fiscal_setup',[\s\S]*?required: true/);
  assert.match(
    onboardingSource,
    /issuanceAdapterImplemented(?:: boolean)? = false/,
  );
  assert.match(onboardingSource, /productionCertified(?:: boolean)? = false/);
  assert.match(onboardingSource, /const evidence = Prisma\.JsonNull/);
  assert.match(
    onboardingSource,
    /REQUIRED_ONBOARDING_STEP_KEYS[\s\S]*?key: 'fiscal_setup'/,
  );
  assert.match(
    onboardingSource,
    /async complete[\s\S]*?key: 'fiscal_setup'[\s\S]*?if \(!fiscal\.passed\)/,
  );
  assert.match(
    onboardingMigrationSource,
    /step\."key" = 'fiscal_setup'[\s\S]*?step\."key" = 'go_live_review'/,
  );
});
