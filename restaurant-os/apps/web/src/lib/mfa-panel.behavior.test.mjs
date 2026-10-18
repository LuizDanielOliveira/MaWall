import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * O PAINEL DE MFA, MONTADO (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `mfa-panel-contract.test.mjs` prendia os oito achados da auditoria de
 * 03/09/2026 a linhas do `MfaSecurityPanel.tsx` (`onClick={() =>
 * setShowRegenerate(true)}`, `const resumable = !enrollment && ...`). Aqui o
 * painel real e montado com o react-query real, o `ApiError` real, o tradutor
 * de erro real e os componentes reais de campo, botao, confirmacao e Modal.
 * O portal usa o body de teste; fechamento e contexto de presenca sao reais.
 * O que se
 * afirma e o que a pessoa ve e o que vai ao servidor.
 *
 * Fica no contrato antigo so o que e folha de estilo: o tom de perigo e o QR
 * em preto sobre branco precisam de regra no `mfa.css`.
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const i18next = require("i18next");
const dialogContext = loadComponent("ui/dialog-presence-context.ts");
globalThis.getComputedStyle = (element) =>
  new Proxy(window.getComputedStyle(element), {
    get: (target, key) =>
      key === "scrollbarGutter" ? "stable" : Reflect.get(target, key),
  });

const keyT = (key, options) =>
  options && typeof options === "object"
    ? `${key} ${Object.values(options).join(" ")}`
    : key;

const http = loadComponent("lib/http-contract.ts");
const { ApiError } = loadComponent("lib/api-error.ts", {
  "./http-contract.ts": http,
});
const apiError = (status, code, message = "detalhe interno do servidor") =>
  new ApiError(message, status, code ? { code, message } : { message });

const OTPAUTH =
  "otpauth://totp/MaWall:ana%40casa.test?secret=JBSWY3DPEHPK3PXP&issuer=MaWall";

async function panel({
  status = {
    enabled: false,
    enabledAt: null,
    enrollmentExpiresAt: null,
    recoveryCodesRemaining: 0,
  },
  statusError = null,
  supportSession = false,
  translate = keyT,
  api: overrides = {},
} = {}) {
  const calls = [];
  const presented = [];
  const reauth = [];
  const network = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    network.push(String(url));
    throw new Error("o painel de MFA nao vai a rede por conta propria");
  };
  const fakeApi = {
    mfaStatus: async () => {
      calls.push("status");
      if (statusError) throw statusError;
      return structuredClone(status);
    },
    startMfaEnrollment: async (_token, password) => {
      calls.push(["start", password]);
      return { otpauthUri: OTPAUTH, expiresAt: "2026-10-11T12:10:00Z" };
    },
    confirmMfaEnrollment: async (_token, code) => {
      calls.push(["confirm", code]);
      return { recoveryCodes: ["c1", "c2"], reauthenticationRequired: false };
    },
    regenerateMfaRecoveryCodes: async () => {
      calls.push("regenerate");
      return { recoveryCodes: ["n1"] };
    },
    disableMfa: async () => {
      calls.push("disable");
      return { reauthenticationRequired: true };
    },
    ...overrides,
  };
  const i18nStub = { useTranslation: () => ({ t: translate }) };
  const Button = loadComponent("ui/components/Button.tsx").Button;
  const { Input } = loadComponent("ui/components/Input.tsx");
  const { ConfirmDialog } = loadComponent("ui/components/ConfirmDialog.tsx", {
    "react-i18next": i18nStub,
    "./Button": { Button },
    "../dialog-presence-context": dialogContext,
    "../../lib/section-portals": {
      useSectionPortalTarget: () => document.body,
    },
  });
  const { MfaSecurityPanel } = loadComponent(
    "components/settings/MfaSecurityPanel.tsx",
    {
      "react-i18next": i18nStub,
      "../../ui/dialog-presence-context": dialogContext,
      "../../auth/use-auth": {
        useAuth: () => ({
          user: { id: "u-1", supportSession },
          presentRecoveryCodes: (codes, reauthRequired) =>
            presented.push({ codes, reauthRequired }),
          requireReauthentication: (message) => reauth.push(message),
        }),
      },
      "../../lib/api": { api: fakeApi, ApiError },
      "../../lib/operator-error": loadComponent("lib/operator-error.ts", {
        "./api-error.ts": { ApiError },
      }),
      "../../ui/components": { Button, ConfirmDialog, Input },
      "../../ui/formatters": { formatDateTime: (iso) => `data:${iso}` },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(MfaSecurityPanel, { token: "fixture" }, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  const text = () => view.element.textContent;
  const button = (key) =>
    [...view.element.querySelectorAll("button")].find((node) =>
      node.textContent.includes(key),
    );
  return {
    ...view,
    calls,
    presented,
    reauth,
    network,
    text,
    button,
    dialog: () =>
      [...document.querySelectorAll('[role="dialog"]')].find(
        (dialog) => !dialog.closest('[inert], [hidden], [aria-hidden="true"]'),
      ),
    field: (id) => view.element.querySelector(`#${id}`),
    async submit(form) {
      await click(form.querySelector('button[type="submit"]'));
    },
    async cleanup() {
      await view.unmount();
      client.clear();
      globalThis.fetch = originalFetch;
    },
  };
}

const ENABLED = (codes) => ({
  enabled: true,
  enabledAt: "2026-09-01T10:00:00Z",
  enrollmentExpiresAt: null,
  recoveryCodesRemaining: codes,
});

test("resumo de MFA usa os codigos restantes para orientar sem expor segredo ou gerar codigos", async () => {
  for (const [codes, next] of [
    [0, "replace"],
    [2, "replace"],
    [7, "recover"],
  ]) {
    const view = await panel({ status: ENABLED(codes) });
    try {
      await waitFor(() => view.element.querySelector(".pws-next"));
      assert.ok(
        view.element
          .querySelector(".pws-next")
          .textContent.includes(`settings.personalWorkspace.mfa.${next}`),
      );
      assert.equal(view.element.querySelectorAll(".pws-access li").length, 2);
      assert.equal(
        view.element
          .querySelector(".pws-context")
          .textContent.includes("otpauth"),
        false,
      );
      assert.deepEqual(view.calls, ["status"]);
      assert.deepEqual(view.presented, []);
    } finally {
      await view.cleanup();
    }
  }
});

/** Erro de campo mora no campo: aria-invalid e a frase ligada por id. */
function fieldError(view, id) {
  const field = view.field(id);
  assert.ok(field, `campo #${id}`);
  if (field.getAttribute("aria-invalid") !== "true") return null;
  const described = field.getAttribute("aria-describedby");
  return described
    ? (view.element.querySelector(`#${described}`)?.textContent ?? null)
    : null;
}

test("gerar novos codigos pede confirmacao com a consequencia antes de chamar o servidor", async () => {
  const view = await panel({ status: ENABLED(7) });
  try {
    await waitFor(() => view.button("settings.mfa.regenerate"));
    await click(view.button("settings.mfa.regenerate"));
    assert.deepEqual(
      view.calls,
      ["status"],
      "o botao nao apaga os codigos sem confirmar",
    );
    const dialog = view.dialog();
    assert.ok(dialog, "a confirmacao abre");
    const consequences = [
      ...dialog.querySelectorAll(".ds-confirm-consequences li"),
    ].map((li) => li.textContent);
    assert.deepEqual(consequences, [
      "settings.mfa.regenerateConsequenceOld 7",
      "settings.mfa.regenerateConsequenceNew",
    ]);
    assert.equal(
      dialog.querySelector(".ds-confirm-footnote")?.textContent,
      "settings.mfa.regenerateFootnote",
    );
    await click(
      [...dialog.querySelectorAll("button")].find((node) =>
        node.textContent.includes("settings.mfa.regenerateConfirm"),
      ),
    );
    await waitFor(() => view.presented.length === 1);
    assert.equal(view.calls.filter((call) => call === "regenerate").length, 1);
    assert.deepEqual(view.presented, [
      { codes: ["n1"], reauthRequired: false },
    ]);
  } finally {
    await view.cleanup();
  }
});

test("desativar diz as quatro consequencias, com o tom de perigo", async () => {
  const view = await panel({ status: ENABLED(5) });
  try {
    await waitFor(() => view.button("settings.mfa.disable"));
    await click(view.button("settings.mfa.disable"));
    const dialog = view.dialog();
    assert.ok(dialog);
    assert.match(dialog.className, /is-danger/);
    assert.deepEqual(
      [...dialog.querySelectorAll(".ds-confirm-consequences li")].map(
        (li) => li.textContent,
      ),
      [
        "settings.mfa.disableConsequenceProtection",
        "settings.mfa.disableConsequenceCodes",
        "settings.mfa.disableConsequenceDevices",
        "settings.mfa.disableConsequenceReauth",
      ],
    );
    assert.equal(
      dialog.querySelector(".ds-confirm-footnote")?.textContent,
      "settings.mfa.disableFootnote",
    );
    assert.equal(view.calls.includes("disable"), false);
  } finally {
    await view.cleanup();
  }
});

test("trocar a confirmacao nao deixa a acao antiga executar durante a saida", async () => {
  const view = await panel({ status: ENABLED(5) });
  try {
    await waitFor(() => view.button("settings.mfa.regenerate"));
    await click(view.button("settings.mfa.regenerate"));
    const regenerate = view.dialog();
    const [cancel, staleConfirm] = regenerate.querySelectorAll("footer button");
    await click(cancel);
    assert.equal(regenerate.closest("[inert]") != null, true);
    assert.equal(view.dialog(), undefined, "no active confirmation remains");
    await click(view.button("settings.mfa.disable"));
    const disable = view.dialog();
    assert.notEqual(disable, regenerate);
    assert.equal(
      disable.querySelectorAll(".ds-confirm-consequences li").length,
      4,
    );
    await click(staleConfirm);
    assert.deepEqual(
      view.calls,
      ["status"],
      "closing confirmation cannot mutate MFA",
    );
    assert.equal(view.dialog(), disable);
    await click(disable.querySelectorAll("footer button")[1]);
    await waitFor(() => view.reauth.length === 1);
    assert.equal(view.calls.filter((call) => call === "disable").length, 1);
    assert.equal(view.calls.includes("regenerate"), false);
    assert.deepEqual(
      view.presented,
      [],
      "old recovery codes are never presented",
    );
  } finally {
    await view.cleanup();
  }
});

test("zero codigo tem frase e tom de perigo proprios; poucos codigos so avisam", async () => {
  const zero = await panel({ status: ENABLED(0) });
  try {
    await waitFor(() => zero.element.querySelector(".mfa-settings-warning"));
    const warning = zero.element.querySelector(".mfa-settings-warning");
    assert.match(warning.className, /is-danger/);
    assert.equal(warning.getAttribute("role"), "alert");
    assert.match(warning.textContent, /settings\.mfa\.noCodesWarning/);
  } finally {
    await zero.cleanup();
  }
  const few = await panel({ status: ENABLED(2) });
  try {
    await waitFor(() => few.element.querySelector(".mfa-settings-warning"));
    const warning = few.element.querySelector(".mfa-settings-warning");
    assert.doesNotMatch(warning.className, /is-danger/);
    assert.match(warning.textContent, /settings\.mfa\.lowCodesWarning/);
  } finally {
    await few.cleanup();
  }
});

test("o QR e desenhado da propria otpauthUri, em SVG, sem nada sair para a rede", async () => {
  const view = await panel();
  try {
    await waitFor(() => view.field("mfa-current-password"));
    await input(view.field("mfa-current-password"), "senha-atual");
    await view.submit(view.element.querySelector(".mfa-start-form"));
    await waitFor(
      () => view.element.querySelector("svg.mfa-qr-code"),
      "o QR nao foi desenhado",
    );
    const svg = view.element.querySelector("svg.mfa-qr-code");
    assert.equal(svg.getAttribute("aria-label"), "settings.mfa.qrAlt");
    assert.equal(svg.getAttribute("role"), "img");
    const d = svg.querySelector("path").getAttribute("d");
    assert.match(
      d,
      /^(M\d+ \d+h1v1h-1z)+$/,
      "modulos do QR desenhados como caminho",
    );
    assert.ok(d.length > 500);
    assert.equal(view.element.querySelectorAll("img").length, 0);
    assert.deepEqual(
      view.network,
      [],
      "nem a imagem nem a chave vao para a rede",
    );
    assert.equal(
      view.element.querySelector(".mfa-secret-box code").textContent,
      "JBSWY3DPEHPK3PXP",
    );
    assert.deepEqual(view.calls, [
      "status",
      ["start", "senha-atual"],
      "status",
    ]);
  } finally {
    await view.cleanup();
  }
});

test("inscricao expirada volta ao comeco com a frase traduzida, nunca a mensagem crua", async () => {
  const view = await panel({
    api: {
      confirmMfaEnrollment: async () => {
        throw apiError(409, "MFA_ENROLLMENT_EXPIRED");
      },
    },
  });
  try {
    await waitFor(() => view.field("mfa-current-password"));
    await input(view.field("mfa-current-password"), "senha-atual");
    await view.submit(view.element.querySelector(".mfa-start-form"));
    await waitFor(() => view.field("mfa-confirm-code"));
    const statusReads = view.calls.filter((call) => call === "status").length;
    await input(view.field("mfa-confirm-code"), "123456");
    await view.submit(view.element.querySelector(".mfa-confirm-form"));
    await waitFor(() => view.element.querySelector(".mfa-start-form"));
    assert.equal(
      view.field("mfa-confirm-code") == null,
      true,
      "o passo 2 fecha",
    );
    assert.equal(view.element.querySelector("svg.mfa-qr-code") == null, true);
    const alert = view.element.querySelector(".mfa-inline-error");
    assert.ok(alert, "a tela diz por que voltou");
    assert.doesNotMatch(alert.textContent, /detalhe interno do servidor/);
    assert.ok(
      view.calls.filter((call) => call === "status").length > statusReads,
      "o estado do servidor e relido",
    );
  } finally {
    await view.cleanup();
  }
});

test("passo 2 sobrevive ao F5: a inscricao viva no servidor reabre o formulario de codigo", async () => {
  const view = await panel({
    status: {
      enabled: false,
      enabledAt: null,
      enrollmentExpiresAt: "2026-10-11T12:10:00Z",
      recoveryCodesRemaining: 0,
    },
  });
  try {
    await waitFor(() => view.field("mfa-confirm-code"));
    assert.match(
      view.text(),
      /settings\.mfa\.resumeBody data:2026-10-11T12:10:00Z/,
    );
    // Gerar chave nova continua possivel, dentro do detalhe.
    const details = view.element.querySelector("details.mfa-uri-details");
    assert.ok(details.querySelector(".mfa-start-form"));
    await input(view.field("mfa-confirm-code"), "654321");
    await view.submit(view.element.querySelector(".mfa-confirm-form"));
    await waitFor(() => view.presented.length === 1);
    assert.deepEqual(view.calls, ["status", ["confirm", "654321"]]);
  } finally {
    await view.cleanup();
  }
});

test("sessao de suporte nao consulta, nao oferece tentar de novo e diz o motivo", async () => {
  const view = await panel({ supportSession: true });
  try {
    assert.match(view.text(), /settings\.mfa\.supportSessionNotice/);
    assert.deepEqual(view.calls, [], "a consulta nem sai");
    assert.equal(view.button("settings.mfa.retry") == null, true);
  } finally {
    await view.cleanup();
  }
});

test("403 do servidor e veredito: sem 'Tentar novamente'; falha transitoria oferece", async () => {
  const forbidden = await panel({
    statusError: apiError(403, "IMPERSONATION_ACCOUNT_SECURITY_FORBIDDEN"),
  });
  try {
    await waitFor(() => forbidden.element.querySelector(".mfa-inline-error"));
    assert.equal(forbidden.button("settings.mfa.retry") == null, true);
    assert.doesNotMatch(forbidden.text(), /detalhe interno do servidor/);
  } finally {
    await forbidden.cleanup();
  }
  const transient = await panel({ statusError: apiError(503, null) });
  try {
    await waitFor(() => transient.element.querySelector(".mfa-inline-error"));
    assert.ok(transient.button("settings.mfa.retry"));
  } finally {
    await transient.cleanup();
  }
});

test("senha invalida e codigo invalido ficam no proprio campo, nao num alerta solto", async () => {
  const view = await panel({
    api: {
      startMfaEnrollment: async () => {
        throw apiError(401, null);
      },
    },
  });
  try {
    await waitFor(() => view.field("mfa-current-password"));
    await input(view.field("mfa-current-password"), "senha-errada");
    await view.submit(view.element.querySelector(".mfa-start-form"));
    await waitFor(() => fieldError(view, "mfa-current-password"));
    assert.ok(fieldError(view, "mfa-current-password").length > 0);
    assert.equal(view.element.querySelector(".mfa-inline-error") == null, true);
  } finally {
    await view.cleanup();
  }

  const code = await panel({
    api: {
      confirmMfaEnrollment: async () => {
        throw apiError(400, "MFA_FACTOR_INVALID");
      },
    },
  });
  try {
    await waitFor(() => code.field("mfa-current-password"));
    await input(code.field("mfa-current-password"), "senha-atual");
    await code.submit(code.element.querySelector(".mfa-start-form"));
    await waitFor(() => code.field("mfa-confirm-code"));
    await input(code.field("mfa-confirm-code"), "111111");
    await code.submit(code.element.querySelector(".mfa-confirm-form"));
    await waitFor(() => fieldError(code, "mfa-confirm-code"));
    assert.doesNotMatch(
      fieldError(code, "mfa-confirm-code"),
      /detalhe interno do servidor/,
    );
    assert.equal(code.element.querySelector(".mfa-inline-error") == null, true);
    assert.ok(
      code.element.querySelector("svg.mfa-qr-code, .mfa-qr-code"),
      "continua no passo 2",
    );
  } finally {
    await code.cleanup();
  }
});

/*
 * O painel inteiro com o i18next real e o catalogo real (nucleo + parte de
 * ajustes): nenhum estado pode mostrar chave crua, e a frase dos aparelhos
 * fala em DESCONECTAR nos dois idiomas.
 */
registerTsxHooks();
for (const [locale, devices] of [
  ["pt-BR", /desconectad/i],
  ["en-US", /disconnect/i],
]) {
  test(`o painel fala ${locale} em todos os passos, sem chave crua`, async () => {
    const catalog = await loadCatalogWithParts(locale, ["settings"]);
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: locale,
      resources: { [locale]: { translation: catalog } },
      interpolation: { escapeValue: false },
    });
    const translate = i18n.t.bind(i18n);
    const raw = /settings\.mfa\.|ui\.confirm\.|\{\{/;

    const support = await panel({ supportSession: true, translate });
    try {
      assert.doesNotMatch(support.text(), raw);
    } finally {
      await support.cleanup();
    }

    const enabled = await panel({ status: ENABLED(0), translate });
    try {
      await waitFor(() =>
        enabled.element.querySelector(".mfa-settings-warning"),
      );
      assert.doesNotMatch(enabled.text(), raw);
      const [regenerate, disable] = enabled.element.querySelectorAll(
        ".mfa-settings-actions button",
      );
      await click(regenerate);
      assert.doesNotMatch(enabled.dialog().textContent, raw);
      await click(enabled.dialog().querySelector("footer button"));
      await click(disable);
      const dialog = enabled.dialog();
      assert.doesNotMatch(dialog.textContent, raw);
      assert.match(
        dialog.querySelectorAll(".ds-confirm-consequences li")[2].textContent,
        devices,
      );
    } finally {
      await enabled.cleanup();
    }

    const resume = await panel({
      status: {
        enabled: false,
        enabledAt: null,
        enrollmentExpiresAt: "2026-10-11T12:10:00Z",
        recoveryCodesRemaining: 0,
      },
      translate,
    });
    try {
      await waitFor(() => resume.field("mfa-confirm-code"));
      assert.doesNotMatch(resume.text(), raw);
    } finally {
      await resume.cleanup();
    }

    const fresh = await panel({ translate });
    try {
      await waitFor(() => fresh.field("mfa-current-password"));
      await input(fresh.field("mfa-current-password"), "senha-atual");
      await fresh.submit(fresh.element.querySelector(".mfa-start-form"));
      await waitFor(() => fresh.element.querySelector("svg.mfa-qr-code"));
      assert.doesNotMatch(fresh.text(), raw);
      assert.doesNotMatch(
        fresh.element
          .querySelector("svg.mfa-qr-code")
          .getAttribute("aria-label"),
        raw,
      );
    } finally {
      await fresh.cleanup();
    }
  });
}
