import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * O LINK DE USO UNICO SAI DA BARRA, E A TELA DIZ A POLITICA DE VERDADE —
 * montado (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `identity-action-security-contract.test.mjs` procurava `location.hash`,
 * `useLayoutEffect` e `history.replaceState` no texto da `SetPasswordPage`.
 * Aqui a pagina real e montada numa URL com o segredo no fragmento: o que se
 * afirma e que a barra fica limpa logo depois da montagem, que o segredo
 * continua em memoria e vai no envio, e que a lista de requisitos aparece
 * ANTES do envio (convite de dono) ou assim que o servidor recusa por
 * politica de conta privilegiada (recuperacao de gerente). A politica em si
 * e a de `privileged-password-policy.js`, a mesma que o servidor aplica; a
 * recusa com codigo e requisitos e afirmada em `identity-action.service.spec`.
 */
Object.defineProperty(globalThis, "FormData", {
  configurable: true,
  value: window.FormData,
});
const translate = (key, values) =>
  values ? `${key} ${Object.values(values).join(" ")}` : key;

async function page({ url, reply = async () => ({}) }) {
  window.history.replaceState(null, "", url);
  const sent = [];
  const { SetPasswordPage } = loadComponent("auth/SetPasswordPage.tsx", {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../lib/api": {
      api: {
        completeAccountAction: async (token, password) => {
          sent.push({ token, password });
          return reply(token, password);
        },
      },
    },
    "./AuthLayout": {
      AuthLayout: ({ children }) => React.createElement("main", null, children),
    },
  });
  const view = await mount(SetPasswordPage, {});
  const q = (selector) => view.element.querySelector(selector);
  return {
    ...view,
    sent,
    q,
    policy: () => q(".identity-policy"),
    checks: () =>
      [...view.element.querySelectorAll(".identity-policy__list li")].map(
        (li) => [
          /requirements\.(\w+)/.exec(li.textContent)?.[1],
          li.getAttribute("data-status"),
        ],
      ),
    async fill(password) {
      await input(q("#new-password"), password);
      await input(q("#confirm-password"), password);
      const form = q("form");
      await act(async () => {
        form.dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        );
      });
    },
    async cleanup() {
      await view.unmount();
      window.history.replaceState(null, "", "/");
    },
  };
}

test("o segredo do fragmento sai da barra na montagem e segue em memoria ate o envio", async () => {
  const view = await page({
    url: "/auth/set-password#token=segredo-de-uso-unico&mode=invite",
  });
  try {
    assert.equal(window.location.hash, "", "o fragmento nao fica na barra");
    assert.equal(window.location.search, "");
    assert.equal(window.location.pathname, "/auth/set-password");
    assert.equal(window.location.href.includes("segredo"), false);
    await view.fill("cavalo correto bateria grampo azul");
    await waitFor(() => view.sent.length === 1);
    assert.equal(view.sent[0].token, "segredo-de-uso-unico");
  } finally {
    await view.cleanup();
  }
});

test("link antigo com o segredo na query tambem e consumido e apagado", async () => {
  const view = await page({ url: "/auth/set-password?token=segredo-legado" });
  try {
    assert.equal(window.location.search, "");
    assert.equal(window.location.href.includes("segredo"), false);
    await view.fill("uma senha comum de oito");
    await waitFor(() => view.sent.length === 1);
    assert.equal(view.sent[0].token, "segredo-legado");
  } finally {
    await view.cleanup();
  }
});

test("convite de dono mostra a politica privilegiada ANTES do envio", async () => {
  const view = await page({ url: "/auth/set-password#token=t&mode=invite" });
  try {
    const policy = view.policy();
    assert.ok(policy, "a politica esta na tela antes de digitar");
    assert.match(
      policy.querySelector(".identity-policy__intro").textContent,
      /auth\.accountAction\.requirements\.privilegedIntro/,
    );
    assert.deepEqual(view.checks(), [
      ["length", "UNMET"],
      ["phrase", "UNMET"],
      ["noPattern", "UNMET"],
      ["noIdentity", "UNVERIFIABLE"],
    ]);
    assert.ok(
      policy.querySelector(".identity-policy__note"),
      "o que so o servidor confere vem marcado",
    );
    await input(view.q("#new-password"), "cavalo correto bateria grampo azul");
    assert.deepEqual(
      view.checks(),
      [
        ["length", "MET"],
        ["phrase", "MET"],
        ["noPattern", "MET"],
        ["noIdentity", "UNVERIFIABLE"],
      ],
      "o que a tela nao sabe (nome, e-mail) nunca vira ok",
    );
  } finally {
    await view.cleanup();
  }
});

test("recusa por politica privilegiada no servidor abre a lista de requisitos de dono", async () => {
  const view = await page({
    url: "/auth/set-password#token=t",
    reply: async () => {
      throw Object.assign(new Error("weak"), {
        status: 400,
        payload: { code: "PRIVILEGED_PASSWORD_WEAK", requirements: ["LENGTH"] },
      });
    },
  });
  try {
    assert.match(
      view.policy().querySelector(".identity-policy__intro").textContent,
      /requirements\.standardIntro/,
      "recuperacao comum nasce com a politica comum",
    );
    assert.deepEqual(view.checks(), [["length", "UNMET"]]);
    assert.equal(view.q(".identity-policy__note") == null, true);
    await view.fill("senhacomum1");
    await waitFor(() => view.sent.length === 1);
    await waitFor(() =>
      /privilegedIntro/.test(
        view.policy().querySelector(".identity-policy__intro").textContent,
      ),
    );
    assert.deepEqual(
      view.checks().map(([id]) => id),
      ["length", "phrase", "noPattern", "noIdentity"],
    );
    assert.equal(view.q(".identity-policy__note") == null, false);
    assert.equal(
      view.q("#new-password") == null,
      false,
      "o formulario continua editavel",
    );
  } finally {
    await view.cleanup();
  }
});
