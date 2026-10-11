import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * DESPAREAR DEVOLVE O APARELHO AO MODO AUTONOMO — e a tela diz se devolveu
 * (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `point-terminal-unpair-contract.test.mjs` lia o servico, o adaptador, o
 * porto, o `api.ts` e o painel como texto. O lado do SERVIDOR ja era
 * executado: `payment-terminals.unpair.spec.ts` (o modo volta ANTES de a
 * linha sair; provedor recusando nao tranca a saida) e
 * `maquininha.adapter-proof.spec.ts` (o PATCH manda STANDALONE). Aqui o
 * `PointTerminalPanel` real e montado com o react-query real: o desfecho de
 * cada desemparelhamento e o que o lojista le — com ALERTA quando o aparelho
 * nao voltou — e a frase cita a maquininha pelo apelido, nos dois idiomas.
 */
registerTsxHooks();
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const i18next = require("i18next");

const keyT = (key, values) =>
  values ? `${key} ${Object.values(values).join(" ")}` : key;

const TERMINAL = {
  publicId: "term-1",
  label: "Balcao 1",
  deviceId: "PAX_A910__SN1",
  acceptsRemoteOrders: true,
  active: true,
  lastSeenAt: "2026-10-10T10:00:00Z",
};

async function panel({ outcome, translate = keyT }) {
  const calls = [];
  const api = {
    paymentTerminals: {
      list: async () => ({ accountLinked: true, terminals: [TERMINAL] }),
      unpair: async (_token, publicId) => {
        calls.push(publicId);
        return {
          accountLinked: true,
          terminals: [],
          unpaired: {
            deviceId: TERMINAL.deviceId,
            label: TERMINAL.label,
            modeRestored: outcome,
            reason: outcome === "failed" ? "PROVIDER_UNREACHABLE" : null,
          },
        };
      },
    },
  };
  const { PointTerminalPanel } = loadComponent(
    "components/settings/PointTerminalPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../lib/api": { api },
      "../../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => ({
          releaseCapabilitiesKnown: true,
          releaseCapabilities: { TERMINAL_PAYMENTS: true },
        }),
      },
      "../../ui/formatters": { formatDateTime: (iso) => iso },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    PointTerminalPanel,
    { token: "fixture", canManage: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    calls,
    async unpair() {
      // O botao que abre a confirmacao e o que a controla (aria-controls).
      const ask = () =>
        view.element.querySelector(".ptp__actions .ptp__btn[aria-controls]");
      await waitFor(() => ask(), "o painel nao mostrou a maquininha");
      await click(ask());
      const confirm = view.element.querySelector(
        ".ptp__confirm .ptp__btn--danger",
      );
      assert.ok(confirm, "o desemparelhar pede confirmacao");
      await click(confirm);
      await waitFor(() => view.element.querySelector("[data-ptp-unpaired]"));
    },
    outcome: () => view.element.querySelector("[data-ptp-unpaired]"),
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

test("aparelho devolvido ao modo autonomo: a tela diz, sem alarme", async () => {
  const view = await panel({ outcome: "restored" });
  try {
    await view.unpair();
    assert.deepEqual(view.calls, ["term-1"]);
    const outcome = view.outcome();
    assert.equal(outcome.getAttribute("data-ptp-unpaired"), "restored");
    assert.equal(outcome.getAttribute("role"), "status");
    assert.match(
      outcome.textContent,
      /settings\.pointTerminal\.unpair\.restored Balcao 1/,
    );
  } finally {
    await view.cleanup();
  }
});

test("o modo NAO voltou: a linha sai, e a tela levanta alarme dizendo qual aparelho", async () => {
  const view = await panel({ outcome: "failed" });
  try {
    await view.unpair();
    const outcome = view.outcome();
    assert.equal(outcome.getAttribute("data-ptp-unpaired"), "failed");
    assert.equal(outcome.getAttribute("role"), "alert");
    assert.match(
      outcome.textContent,
      /settings\.pointTerminal\.unpair\.notRestored Balcao 1/,
    );
    assert.equal(
      outcome.textContent.includes("unpair.restored "),
      false,
      "falha nao pode ser pintada como sucesso",
    );
  } finally {
    await view.cleanup();
  }
});

for (const locale of ["pt-BR", "en-US"]) {
  test(`o desfecho cita a maquininha pelo apelido (${locale})`, async () => {
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: locale,
      resources: {
        [locale]: {
          translation: await loadCatalogWithParts(locale, ["settings"]),
        },
      },
      interpolation: { escapeValue: false },
    });
    for (const outcome of ["restored", "failed"]) {
      const view = await panel({ outcome, translate: i18n.t.bind(i18n) });
      try {
        await view.unpair();
        const text = view.outcome().textContent;
        assert.match(text, /Balcao 1/, `${outcome}: o apelido na frase`);
        assert.doesNotMatch(text, /settings\.pointTerminal|\{\{/);
      } finally {
        await view.cleanup();
      }
    }
  });
}
