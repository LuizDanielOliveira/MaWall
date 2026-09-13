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
const identityServiceSource = (await readFile(
  new URL(
    "../../../../services/api/src/auth/identity-action.service.ts",
    import.meta.url,
  ),
  "utf8",
)).replace(/\r\n/g, "\n");
// Os passos moram em `onboarding-steps.ts` desde 03/09/2026 (para o portao de
// deriva do catalogo de ajuda le-los); o servico reexporta. O contrato le os dois.
const onboardingSource =
  (await readFile(
    new URL(
      "../../../../services/api/src/onboarding/onboarding.service.ts",
      import.meta.url,
    ),
    "utf8",
  )) +
  (await readFile(
    new URL(
      "../../../../services/api/src/onboarding/onboarding-steps.ts",
      import.meta.url,
    ),
    "utf8",
  ));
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
  // A CHAVE do lock e por usuario E por tipo de acao: um lock global
  // serializaria clientes distintos, e um lock so por usuario deixaria convite
  // e recuperacao correrem juntos sobre o mesmo indice parcial.
  //
  // Comparacao por texto literal, e nao por regex: o valor e um template
  // string e escapar `${}` numa regex so esconde o que esta sendo afirmado.
  // Em 02/09/2026 o `$queryRaw` saiu para o metodo `lockIssuance` (a
  // recuperacao publica precisava tomar o MESMO lock antes de ler o link
  // vigente da vitima), e os parametros deixaram de se chamar `input.*` — a
  // assercao antiga prendia o NOME da variavel, nao a chave.
  assert.ok(
    identityServiceSource.includes("identity-action-issue:${userId}:${type}"),
    "a chave do lock de emissao precisa continuar sendo por usuario e tipo",
  );
  // E o lock precisa ser tomado ANTES do par revoke+create, dentro da mesma
  // transacao — extraido para `lockIssuance`, o que se prende e a chamada.
  const emissao = /async issueWithin\([\s\S]*?\n  \}\n/.exec(
    identityServiceSource,
  )?.[0];
  assert.ok(emissao, "identity-action.service.ts precisa manter issueWithin");
  assert.match(
    emissao,
    /this\.lockIssuance\([\s\S]*?accountActionToken\.updateMany[\s\S]*?accountActionToken\.create/,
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
