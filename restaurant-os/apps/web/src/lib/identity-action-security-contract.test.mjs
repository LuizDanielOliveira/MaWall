import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/*
 * O que sobrou do contrato de seguranca dos links de uso unico (auditoria de
 * testes, item 12, fase 2, continuacao): so o que e CONFIGURACAO ESTATICA, sem
 * forma de executar aqui — a meta de referrer do `index.html` e o SQL das duas
 * migracoes (indice parcial unico e a ordem das etapas canonicas).
 *
 * O resto virou execucao:
 *   - fragmento consumido e apagado, politica real antes do envio:
 *     `identity-action-security.behavior` (SetPasswordPage montada);
 *   - link fora dos caches do React Query: `platform-one-time-links.behavior`
 *     (cada mutationFn/queryFn do console executada);
 *   - lock por usuario e tipo, antes do revoke+create, e a recusa com codigo e
 *     requisitos: `identity-action.service.spec`;
 *   - go-live bloqueado sem emissor fiscal homologado:
 *     `onboarding.service.spec`.
 */
const htmlSource = await readFile(
  new URL("../../index.html", import.meta.url),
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
 * O banco e a ultima linha: duas emissoes que escapassem ao lock nao podem
 * deixar dois segredos vivos do mesmo usuario e tipo (o lock e a ordem
 * lock -> revoke -> create estao em `identity-action.service.spec`). E a
 * migracao do onboarding promove o fiscal a obrigatorio ANTES de recalcular o
 * go-live, para nenhum run antigo nascer pronto sem ele.
 */
test("the migrations keep one live link per user and action and fiscal before go-live", () => {
  assert.match(
    identityMigrationSource,
    /CREATE UNIQUE INDEX "AccountActionToken_one_live_per_user_type_key"[\s\S]*?WHERE "consumedAt" IS NULL AND "revokedAt" IS NULL/,
  );
  assert.match(
    onboardingMigrationSource,
    /step\."key" = 'fiscal_setup'[\s\S]*?step\."key" = 'go_live_review'/,
  );
});
