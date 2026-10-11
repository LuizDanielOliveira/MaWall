import assert from "node:assert/strict";
import test from "node:test";

import {
  SENHAS_DE_SEMENTE,
  emailsDaLista,
  problemasDaConta,
} from "../../services/api/scripts/check-super-admin-production-state.mjs";

test("lista de SUPER_ADMIN_EMAILS: normaliza, tira prazo e repeticao", () => {
  assert.deepEqual(
    emailsDaLista(" Admin@Demo.com, dono@x.com|2099-01-01,admin@demo.com "),
    ["admin@demo.com", "dono@x.com"],
  );
  assert.deepEqual(emailsDaLista(undefined), []);
});

test("conta segura so com ACTIVE, senha propria e MFA", () => {
  assert.deepEqual(
    problemasDaConta({
      existe: true,
      status: "ACTIVE",
      senhaDeSemente: false,
      temMfa: true,
    }),
    [],
  );
  assert.deepEqual(
    problemasDaConta({
      existe: true,
      status: "ACTIVE",
      senhaDeSemente: true,
      temMfa: false,
    }),
    ["SENHA_DE_SEMENTE", "SEM_MFA"],
  );
  assert.deepEqual(problemasDaConta({ existe: false }), ["CONTA_INEXISTENTE"]);
  assert.deepEqual(
    problemasDaConta({
      existe: true,
      status: "INACTIVE",
      senhaDeSemente: false,
      temMfa: true,
    }),
    ["STATUS_INACTIVE"],
  );
});

test("a lista de senhas de semente cobre a do admin de demonstracao", () => {
  assert.ok(SENHAS_DE_SEMENTE.includes("admin123"));
});
