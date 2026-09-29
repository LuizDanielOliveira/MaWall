import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  flush,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * O PAINEL DA PREVIA SOB `StrictMode` (Entregas V3 5.6). O app monta tudo em
 * `StrictMode` (main.tsx), e em desenvolvimento o React desmonta e remonta
 * cada efeito: a previa pedida na primeira montagem e abortada na
 * desmontagem simulada. O painel precisa pedir de novo na remontagem — senao
 * a tela fica em "Montando a previa..." para sempre em dev.
 */
const require = createRequire(import.meta.url);
const i18next = require("i18next");
const apiError = loadComponent("lib/api-error.ts");
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: (key) => key } },
});
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const catalog = loadComponent("i18n/locales/parts/pt-BR.deliveryRun.ts").default;
const i18n = i18next.createInstance();
await i18n.init({
  lng: "pt-BR",
  resources: { "pt-BR": { translation: catalog } },
  interpolation: { escapeValue: false },
});

const calls = [];
const { RunReplanPanel } = loadComponent(
  "components/delivery/RunReplanPanel.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: i18n.t.bind(i18n) }) },
    "../../lib/api": {
      apiFetch: (path, options) => {
        calls.push({ path, options });
        return new Promise((resolve, reject) => {
          options.signal?.addEventListener("abort", () =>
            reject(new DOMException("abortado", "AbortError")),
          );
          setTimeout(
            () =>
              resolve({
                previewId: "prev-1",
                runId: "run-1",
                baseRevision: 1,
                validUntil: "2026-09-28T20:15:00.000Z",
                reason: "OPERATOR",
                startPoint: { kind: "STORE", at: "2026-09-28T20:00:00.000Z" },
                planStartState: "ON_PLAN",
                keep: [{ deliveryId: "c", code: "1007", sequence: 1 }],
                remove: [],
                legs: [],
                estimates: [],
                returnEtaAt: null,
                money: { priceChanged: false, remunerationChanged: false },
                routerAvailable: true,
                limitations: [],
                basisHash: "a".repeat(64),
              }),
            5,
          );
        });
      },
    },
    "../../lib/api-error": apiError,
    "../../lib/operator-error": {
      operatorErrorMessage: (_error, _t, fallback) => fallback,
    },
    "../../ui/formatters": formatting,
    "../../ui/press-ember": { emberPointerDown: () => {} },
  },
);

test("sob StrictMode a previa abortada pela remontagem de dev e pedida de novo e chega", async (t) => {
  const view = await mount(
    RunReplanPanel,
    {
      token: "sessao",
      dock: {
        id: "run-1",
        stops: [],
        plan: { revision: 1 },
        progress: null,
      },
      onApplied: () => {},
      onRunChanged: () => {},
      onCancel: () => {},
    },
    (child) => React.createElement(React.StrictMode, null, child),
  );
  t.after(() => view.unmount());
  await waitFor(
    () => view.element.querySelector(".rd-replan-keep"),
    "a previa chegou",
  );
  await flush();
  assert.equal(
    view.element.querySelector(".rd-replan-keep li b").textContent,
    "1007",
  );
  const previews = calls.filter((call) => call.path === "/delivery/runs/run-1/replan/preview");
  assert.equal(previews.length, 2, "a primeira abortada pela remontagem, a segunda vale");
  assert.equal(previews[0].options.signal.aborted, true);
  assert.equal(previews[1].options.signal.aborted, false);
});
