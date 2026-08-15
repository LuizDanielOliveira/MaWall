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

/**
 * O risco que este contrato existe para cobrir e o link de uso unico: convite e
 * recuperacao carregam o segredo no FRAGMENTO da URL, e um `Referer` completo
 * vazaria o caminho para terceiros.
 *
 * Fragmento nunca e enviado no `Referer` por especificacao, e as politicas
 * aceitas abaixo cortam path e query em cross-origin. `no-referrer` continua
 * valendo; o admin passou a `strict-origin-when-cross-origin` porque o Mapbox
 * precisa da origem para validar token restrito por URL.
 */
test("the application never leaks a path in the referrer", () => {
  assert.match(
    htmlSource,
    /<meta\s+name="referrer"\s+content="(no-referrer|strict-origin|strict-origin-when-cross-origin|same-origin)"\s*\/>/,
  );
});

/**
 * A tela de ativacao nao pode prometer uma politica e o servidor aplicar outra.
 * Era o que acontecia: "Use pelo menos 8 caracteres" na tela, zxcvbn >= 3 no
 * servidor para dono/admin/gerente — e o convite do dono do tenant novo morria
 * em 400 sem dizer o que faltava. O detalhe fica em
 * privileged-password-policy.test.mjs; aqui fica a costura das duas pontas.
 */
test("the activation screen states the real password policy before the submit", () => {
  assert.match(setPasswordSource, /privileged-password-policy\.js/);
  assert.match(setPasswordSource, /evaluatePassword/);
  assert.match(setPasswordSource, /auth\.accountAction\.requirements\./);
  assert.match(identityServiceSource, /privilegedPasswordVerdict/);
  assert.match(identityServiceSource, /code: verdict\.code/);
  assert.match(identityServiceSource, /requirements: verdict\.requirements/);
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
