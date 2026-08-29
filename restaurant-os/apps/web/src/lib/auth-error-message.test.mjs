import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

import { ApiError, apiErrorFromHttpFailure } from "./api-error.ts";
import { safeAuthErrorMessage } from "./auth-error-message.js";
import { fetchJson, HttpRequestFailure } from "./http-contract.ts";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const PT_BR = Object.freeze({
  invalidCredentials: "E-mail ou senha inválidos.",
  invalidResponse:
    "A resposta do serviço de autenticação não pôde ser validada.",
  mfaEnrollmentRequired: "Ative o MFA antes de continuar.",
  mfaStepUpCancelled: "Confirmação MFA cancelada.",
  networkFailure:
    "Não foi possível conectar ao serviço de autenticação. Tente novamente.",
  passwordResetInvalidLink: "Este link é inválido, expirou ou já foi usado.",
  privilegedPasswordWeak:
    "A senha não atende aos requisitos de segurança desta conta.",
  rateLimited:
    "Muitas tentativas foram feitas. Aguarde um momento e tente novamente.",
  reference: "referência: {{referenceId}}",
  requestTimeout:
    "O serviço de autenticação demorou para responder. Tente novamente.",
  supportReadOnly: "A sessão de suporte permite somente leitura.",
});

const EN_US = Object.freeze({
  invalidCredentials: "Invalid email or password.",
  mfaStepUpCancelled: "MFA confirmation cancelled.",
  passwordResetInvalidLink:
    "This link is invalid, has expired, or was already used.",
  reference: "reference: {{referenceId}}",
});

function translator(copies) {
  return (key, values = {}) => {
    const template = copies[key];
    if (typeof template !== "string") throw new Error(`copy ausente: ${key}`);
    return Object.entries(values).reduce(
      (copy, [name, value]) => copy.replaceAll(`{{${name}}}`, value),
      template,
    );
  };
}

function options(surface, fallback, copies = PT_BR) {
  return { surface, fallback, translate: translator(copies) };
}

function apiError({
  status,
  code = `http_${status}`,
  payload = null,
  message = "mensagem remota que nunca pode aparecer",
  requestId = null,
}) {
  return new ApiError(
    message,
    status,
    payload,
    undefined,
    code,
    null,
    null,
    requestId,
  );
}

async function failureOf(promise) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof HttpRequestFailure);
    return error;
  }
  assert.fail("request deveria falhar");
}

test("mapeia códigos estáveis antes do status HTTP", () => {
  const cases = [
    ["MFA_ENROLLMENT_REQUIRED", "Ative o MFA antes de continuar."],
    ["MFA_STEP_UP_CANCELLED", "Confirmação MFA cancelada."],
    [
      "PRIVILEGED_PASSWORD_WEAK",
      "A senha não atende aos requisitos de segurança desta conta.",
    ],
    [
      "SUPPORT_SESSION_READ_ONLY",
      "A sessão de suporte permite somente leitura.",
    ],
  ];

  for (const [code, expected] of cases) {
    const result = safeAuthErrorMessage(
      apiError({ status: 403, payload: { code } }),
      options("step-up", "fallback local"),
    );
    assert.equal(result, expected);
  }
});

test("mapeia login 401 sem criar oráculo de conta", () => {
  const error = apiError({ status: 401 });
  assert.equal(
    safeAuthErrorMessage(error, options("login", "fallback local")),
    "E-mail ou senha inválidos.",
  );
  assert.equal(
    safeAuthErrorMessage(error, options("login", "local fallback", EN_US)),
    "Invalid email or password.",
  );
});

test("mapeia o 400 real do reset e os equivalentes 404/410", () => {
  for (const status of [400, 404, 410]) {
    assert.equal(
      safeAuthErrorMessage(
        apiError({ status }),
        options("password-reset", "fallback local"),
      ),
      "Este link é inválido, expirou ou já foi usado.",
    );
  }

  assert.equal(
    safeAuthErrorMessage(
      apiError({ status: 400 }),
      options("password-reset", "local fallback", EN_US),
    ),
    "This link is invalid, has expired, or was already used.",
  );
});

test("código/status desconhecido preserva o fallback específico do catch", () => {
  const error = apiError({ status: 500, code: "AUTH_UNKNOWN_REMOTE_CODE" });
  const fallbacks = [
    "Não foi possível iniciar a ativação.",
    "Não foi possível confirmar o código.",
    "Não foi possível gerar novos códigos.",
    "Não foi possível desativar o MFA.",
  ];

  for (const fallback of fallbacks) {
    assert.equal(
      safeAuthErrorMessage(error, options("mfa-settings", fallback)),
      fallback,
    );
  }
});

test("nunca exibe message remoto com segredo ou PII", () => {
  const remoteMessage =
    "senha=SuperSecreta token=sk-live-123 email=cliente@example.com";
  const result = safeAuthErrorMessage(
    apiError({ status: 500, message: remoteMessage }),
    options("login", "Não foi possível entrar."),
  );

  assert.equal(result, "Não foi possível entrar.");
  assert.equal(result.includes("SuperSecreta"), false);
  assert.equal(result.includes("sk-live"), false);
  assert.equal(result.includes("cliente@example.com"), false);
});

test("propaga x-request-id real de Response até o mapper", async () => {
  const requestId = "123e4567-e89b-42d3-a456-426614174000";
  const failure = await failureOf(
    fetchJson(
      "https://api.invalid/auth/login",
      { method: "POST" },
      {
        timeoutMs: 100,
        fetcher: async () =>
          new Response('{"message":"token=segredo"}', {
            status: 500,
            headers: {
              "content-type": "application/json",
              "x-request-id": requestId,
            },
          }),
      },
    ),
  );
  assert.equal(failure.requestId, requestId);

  const error = apiErrorFromHttpFailure("token=segredo", failure);
  assert.equal(error.requestId, requestId);
  assert.equal(
    safeAuthErrorMessage(error, options("login", "Não foi possível entrar.")),
    `Não foi possível entrar. (referência: ${requestId})`,
  );
});

test("rejeita x-request-id inseguro antes do ApiError", async () => {
  const failure = await failureOf(
    fetchJson(
      "https://api.invalid/auth/login",
      { method: "POST" },
      {
        timeoutMs: 100,
        fetcher: async () =>
          new Response('{"message":"erro"}', {
            status: 500,
            headers: {
              "content-type": "application/json",
              "x-request-id": "cliente@example.com",
            },
          }),
      },
    ),
  );

  assert.equal(failure.requestId, null);
  const result = safeAuthErrorMessage(
    apiErrorFromHttpFailure("erro", failure),
    options("login", "Não foi possível entrar."),
  );
  assert.equal(result.includes("cliente@example.com"), false);
  assert.equal(result.includes("referência:"), false);
});

test("preserva correlation ID permitido no payload e rejeita PII", () => {
  const correlationId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
  const safe = safeAuthErrorMessage(
    apiError({ status: 429, payload: { correlationId } }),
    options("login", "fallback local"),
  );
  const unsafe = safeAuthErrorMessage(
    apiError({
      status: 429,
      payload: { requestId: "cliente@example.com", correlationId: "sk-secret" },
    }),
    options("login", "fallback local"),
  );

  assert.match(safe, new RegExp(`referência: ${correlationId}`));
  assert.equal(unsafe.includes("cliente@example.com"), false);
  assert.equal(unsafe.includes("sk-secret"), false);
  assert.equal(unsafe.includes("referência:"), false);
});

test("ApiError local de cancelamento mantém a copy do locale ativo", () => {
  const localCancellation = new ApiError("MFA confirmation cancelled.", 403, {
    code: "MFA_STEP_UP_CANCELLED",
  });

  assert.equal(
    safeAuthErrorMessage(
      localCancellation,
      options("step-up", "Could not confirm the second factor.", EN_US),
    ),
    "MFA confirmation cancelled.",
  );
});

test("preserva fallback local explícito sem confiar em Error.message", () => {
  const error = new Error("stack ou mensagem interna não confiável");
  const fallback = "Mensagem local já validada pela interface.";

  assert.equal(
    safeAuthErrorMessage(error, options("login", fallback)),
    fallback,
  );
});

test("mapeia falhas de transporte pelo tradutor do locale", () => {
  assert.equal(
    safeAuthErrorMessage(
      apiError({
        status: 0,
        code: "request_timeout",
        message: "socket 10.0.0.1",
      }),
      options("login", "fallback local"),
    ),
    "O serviço de autenticação demorou para responder. Tente novamente.",
  );
});

test("os catálogos de ambos os locales cobrem todas as chaves tipadas", async () => {
  const declaration = await readFile(
    new URL("./auth-error-message.d.ts", import.meta.url),
    "utf8",
  );
  const union = declaration.slice(
    declaration.indexOf("export type AuthErrorCopyKey"),
    declaration.indexOf("export type AuthErrorCopyValues"),
  );
  const keys = [...union.matchAll(/\| "([^"]+)"/g)].map((match) => match[1]);
  assert.ok(keys.length > 30);

  for (const relative of [
    "../i18n/locales/pt-BR.ts",
    "../i18n/locales/en-US.ts",
  ]) {
    const source = await readFile(new URL(relative, import.meta.url), "utf8");
    const start = source.indexOf("    safeErrors: {");
    const end = source.indexOf("\n    login: {", start);
    assert.ok(
      start >= 0 && end > start,
      `${relative}: bloco safeErrors ausente`,
    );
    const catalog = source.slice(start, end);
    for (const key of keys) {
      assert.match(
        catalog,
        new RegExp(`\\n      ${key}:`),
        `${relative}: ${key}`,
      );
    }
  }
});

test("os cinco consumidores injetam locale e não leem error.message", async () => {
  const files = [
    "../auth/auth-context.tsx",
    "../auth/LoginPage.tsx",
    "../auth/MfaStepUpProvider.tsx",
    "../auth/SetPasswordPage.tsx",
    "../components/settings/MfaSecurityPanel.tsx",
  ];
  const forbidden =
    /\b(?:err|error|cause|statusError|submitError|startError|confirmError|regenerateError|disableError)\.message\b/;

  for (const relative of files) {
    const source = await readFile(new URL(relative, import.meta.url), "utf8");
    assert.match(source, /safeAuthErrorMessage/);
    assert.match(source, /translate: \(key, values\)/);
    assert.doesNotMatch(source, forbidden);
  }

  const mapper = await readFile(
    new URL("./auth-error-message.js", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(mapper, /PT_BR|Não foi possível|Este link|Sua sessão/);
});
