import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * `react-refresh/only-export-components` estava em 7/7 no orcamento do lint do
 * painel: sem folga, o proximo contexto com hook exportado estouraria o CI e a
 * tentacao seria subir o teto. Os sete casos herdados foram zerados (hook e
 * contexto em arquivo .ts proprio) e a regra virou ERRO, sem orcamento. Esta
 * prova prende as tres coisas: a regra, a ausencia de teto e os seis arquivos.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a regra e erro e nao tem orcamento", () => {
  assert.match(
    read("../../eslint.config.js"),
    /'react-refresh\/only-export-components':\s*\[\s*'error',/,
  );
  const budget = read("../../scripts/lint-budget.mjs");
  const budgets = budget.match(
    /warningBudgets = Object\.freeze\(\{([\s\S]*?)\}\);/,
  );
  assert.ok(budgets, "warningBudgets");
  assert.doesNotMatch(budgets[1], /only-export-components/);
  assert.match(budget, /'react-refresh\/only-export-components': 2,/);
});

test("os seis provedores exportam so componentes; contexto e hook moram em .ts", () => {
  const cases = [
    ["../auth/auth-context.tsx", "../auth/use-auth.ts", "useAuth"],
    [
      "../realtime/RealtimeProvider.tsx",
      "../realtime/use-realtime.ts",
      "useRealtime",
    ],
    [
      "../app/feature-flags-context.tsx",
      "../app/use-effective-feature-flags.ts",
      "useEffectiveFeatureFlags",
    ],
    [
      "../app/settings-context.tsx",
      "../app/use-branch-settings-context.ts",
      "useBranchSettingsContext",
    ],
    [
      "../components/remote-data/RemoteDataBoundary.tsx",
      "../components/remote-data/use-online-status.ts",
      "useOnlineStatus",
    ],
    [
      "../waiter/waiter-demo.tsx",
      "../waiter/waiter-demo-data.ts",
      "useWaiterDemo",
    ],
  ];
  for (const [provider, hookFile, hook] of cases) {
    const source = read(provider);
    assert.doesNotMatch(
      source,
      new RegExp(`export function ${hook}\\b`),
      provider,
    );
    assert.doesNotMatch(source, /createContext</, provider);
    assert.match(
      read(hookFile),
      new RegExp(`export function ${hook}\\b`),
      hookFile,
    );
  }
});
