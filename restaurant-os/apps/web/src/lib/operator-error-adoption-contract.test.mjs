import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

/**
 * Nenhum componente de operacao le `error.message` cru. O tradutor unico
 * (`lib/operator-error.ts`) e o unico caminho: codigo estruturado → frase de
 * operador do servidor → copy por status → fallback da tela. "Erro HTTP 500
 * em /bills/1" nunca mais chega a um alerta vermelho.
 */
const COMPONENTS = fileURLToPath(new URL("../components/", import.meta.url));
const RAW = /\b(error|err|erro|e)\.message\b/;
/** Linhas que leem `.message` de proposito, com justificativa no proprio codigo. */
const ALLOWED = [
  // sentinela de autoridade do assistente: compara, nao exibe
  /ASSISTANT_AUTHORITY_UNCONFIRMED/,
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (
      /\.(ts|tsx)$/.test(full) &&
      !/\.(test|spec)\./.test(full) &&
      !full.endsWith(".d.ts")
    ) {
      out.push(full);
    }
  }
  return out;
}

/**
 * SO O QUE O PROGRAMA FAZ, NAO O QUE ELE CONTA.
 *
 * O comentario que explica POR QUE nao se le `error.message` precisa citar
 * `error.message` — senao ele nao explica nada. Em 17/09/2026 um comentario
 * assim, na Central de Entregas, reprovou este contrato: a regra vale para o
 * CODIGO, e comentario e memoria. O removedor casa bloco `/* … *\/` e linha
 * `//`, e roda por linha para os numeros continuarem verdadeiros.
 */
const comentario = (linha) => {
  const limpa = linha.trimStart();
  return (
    limpa.startsWith("//") || limpa.startsWith("*") || limpa.startsWith("/*")
  );
};

test("nenhum componente exibe error.message cru", () => {
  const offenders = [];
  for (const file of walk(COMPONENTS)) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, index) => {
      if (!RAW.test(line)) return;
      if (comentario(line)) return;
      if (ALLOWED.some((allowed) => allowed.test(line))) return;
      offenders.push(
        `${file.slice(COMPONENTS.length)}:${index + 1}: ${line.trim()}`,
      );
    });
  }
  assert.deepEqual(
    offenders,
    [],
    `error.message cru:\n${offenders.join("\n")}`,
  );
});

test("o cliente nao repete o POST de step-up nem de confirmacao de inscricao depois de um 401", () => {
  const api = readFileSync(new URL("./api.ts", import.meta.url), "utf8");
  const fn = api.slice(
    api.indexOf("function isAuthFlowPath("),
    api.indexOf("\n}\n", api.indexOf("function isAuthFlowPath(")),
  );
  assert.match(fn, /"\/auth\/mfa\/step-up"/);
  assert.match(fn, /"\/auth\/mfa\/enrollment\/confirm"/);
});

test("os codigos novos do servidor tem copy no tradutor do auth e nos dois locales", () => {
  const auth = readFileSync(
    new URL("./auth-error-message.js", import.meta.url),
    "utf8",
  );
  const ptBR = readFileSync(
    new URL("../i18n/locales/pt-BR.ts", import.meta.url),
    "utf8",
  );
  const enUS = readFileSync(
    new URL("../i18n/locales/en-US.ts", import.meta.url),
    "utf8",
  );
  for (const [code, key] of [
    ["ACCOUNT_TEMPORARILY_LOCKED", "accountTemporarilyLocked"],
    ["MFA_FACTOR_INVALID", "mfaFactorInvalid"],
    ["MFA_ENROLLMENT_EXPIRED", "mfaEnrollmentExpired"],
    ["MFA_RECOVERY_CODE_INVALID", "mfaRecoveryCodeInvalid"],
  ]) {
    assert.match(auth, new RegExp(`${code}: "${key}"`));
    assert.match(ptBR, new RegExp(`^\\s+${key}:`, "m"), `pt-BR sem ${key}`);
    assert.match(enUS, new RegExp(`^\\s+${key}:`, "m"), `en-US sem ${key}`);
  }
  for (const code of [
    "BILL_ALREADY_CLOSED",
    "BILL_OVER_REMAINING",
    "ACCOUNT_TEMPORARILY_LOCKED",
  ]) {
    assert.match(
      ptBR,
      new RegExp(`^\\s+${code}:`, "m"),
      `operatorErrors.codes sem ${code} (pt-BR)`,
    );
    assert.match(
      enUS,
      new RegExp(`^\\s+${code}:`, "m"),
      `operatorErrors.codes sem ${code} (en-US)`,
    );
  }
});
