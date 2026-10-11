import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  flush,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider, focusManager } =
  require("@tanstack/react-query");

test("mounted AI materializations refresh without revision events and pause in the background", async (t) => {
  const intervals = new Map();
  let nextTimer = 1;
  t.mock.method(globalThis, "setInterval", (callback, delay) => {
    const id = nextTimer++;
    intervals.set(id, { callback, delay });
    return id;
  });
  t.mock.method(globalThis, "clearInterval", (id) => intervals.delete(id));
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const reads = [];
  let revision = 1;
  const tracked = ["brainProfile", "brainEconomics", "brainAutonomy"];
  const api = new Proxy({}, {
    get(_target, method) {
      return async () => {
        if (tracked.includes(method)) reads.push(method);
        return { revision };
      };
    },
  });
  /*
   * Desde 11/10/2026 a Sinapse abre primeiro, e o inicio dela le as mesmas
   * materializacoes derivadas (perfil, economia, autonomia) que o Comando do
   * turno le. O que se mede aqui nao mudou: o que esta na tela e reconsultado
   * pelo relogio de 5 min, e para com a aba escondida.
   */
  const revisions = (inputs) =>
    [inputs.profile, inputs.economics, inputs.autonomy]
      .map((item) => item?.revision ?? "loading")
      .join(",");
  const { BrainCenter } = loadComponent("components/brain/BrainCenter.tsx", {
    "../../lib/api": { api },
    "../../lib/operator-error": { operatorErrorMessage: () => "error" },
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "../../auth/use-auth": { useAuth: () => ({ user: { name: "Teste" } }) },
    "./SinapseOrb": { SinapseOrb: () => null },
    "./sinapse-home-model": { useSinapseHome: revisions },
    "../../lib/retryable-lazy": {
      retryableLazyComponent: () => ({ home }) =>
        React.createElement("output", null, home),
    },
    "./ShiftCommand": {
      ShiftCommand: (props) => React.createElement("output", null, revisions(props)),
    },
  });
  focusManager.setFocused(true);
  const ui = await mount(BrainCenter, {
    token: "session",
    realtimeActive: true,
    canManageInitiative: false,
    canManageAutopilot: false,
    canViewBranch: true,
  }, (child) => React.createElement(QueryClientProvider, { client }, child));
  t.after(async () => {
    await ui.unmount();
    client.clear();
    focusManager.setFocused(undefined);
  });
  await waitFor(() => ui.element.textContent === "1,1,1");
  reads.length = 0;
  revision = 2;
  const heartbeat = async () => {
    await act(async () => {
      for (const { callback, delay } of [...intervals.values()]) {
        if (delay === 5 * 60_000) callback();
      }
    });
    await flush();
  };
  focusManager.setFocused(false);
  await heartbeat();
  assert.equal(reads.length, 0, "hidden tabs do not poll derived cards");
  assert.equal(ui.element.textContent, "1,1,1");
  focusManager.setFocused(true);
  await flush();
  assert.equal(reads.length, 0, "fresh cards do not refetch just on focus");
  await heartbeat();
  await waitFor(() => ui.element.textContent === "2,2,2");
  assert.deepEqual(reads.sort(), [...tracked].sort());
  await ui.unmount();
  assert.equal(intervals.size, 0, "unmount clears foreground polling");
});
