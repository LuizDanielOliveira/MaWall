import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

test.after(() => window.close());
const prefix = "modifiers.center.";
const translate = (key, values = {}) =>
  `${key} ${Object.values(values).join(" ")}`.trim();

async function open({
  isActive = true,
  canManage = true,
  response = { optionId: "option", isActive: true, enqueued: 1, skipped: 2 },
  transition = false,
} = {}) {
  const calls = [];
  const controller = new AbortController();
  const option = { id: "option", name: "Bacon", priceCents: 200, isActive };
  const groups = [
    {
      id: "group",
      name: "Extras",
      isActive: true,
      minSelected: 0,
      maxSelected: 2,
      modifiers: [option],
    },
  ];
  const { ModifierGroupsCenter } = loadComponent(
    "components/modifiers/ModifierGroupsCenter.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "@tanstack/react-query": {
        useQuery: () => ({ data: groups, isLoading: false }),
        useQueryClient: () => ({ invalidateQueries: async () => {} }),
      },
      "../../lib/api": {
        api: {
          syncModifierAvailability: async (...args) => {
            calls.push(args);
            if (response instanceof Error) throw response;
            return response;
          },
          updateModifier() {
            throw new Error("Sync must never toggle local state");
          },
        },
      },
      "../menu/menu.utils": {
        formatMenuMoney: (value) => String(value),
        getMenuErrorMessage: (error) => error.message,
      },
      "../menu/catalog-form-request": {
        useCatalogFormRequests: () => ({ current: controller }),
        catalogFormApi: {},
      },
      "../../lib/authorization-session": {
        authenticationTransitionPending: () => transition,
      },
      "./ModifierForm": { ModifierForm: () => null },
      "./ModifierGroupForm": { ModifierGroupForm: () => null },
      "../../ui/components": { Modal: () => null },
      "../../ui/dialog-presence": {
        DialogPresence: ({ children }) => children,
      },
    },
  );
  const view = await mount(ModifierGroupsCenter, {
    token: "session",
    canManage,
    realtimeActive: true,
  });
  return {
    view,
    calls,
    controller,
    option,
    sync: () =>
      [...view.element.querySelectorAll("button")].find(
        (node) => node.title === `${prefix}syncAvailability Bacon`,
      ),
  };
}

test("an already active option has an explicit sync action; duplicate clicks while pending cannot toggle or enqueue twice", async () => {
  const pending = deferred();
  const state = await open({ response: pending.promise });
  try {
    assert.match(state.sync().textContent, /syncAvailability Bacon/);
    await click(state.sync());
    assert.equal(state.sync().disabled, true);
    assert.equal(
      state.view.element.querySelector('[aria-pressed="false"]').disabled,
      true,
    );
    await click(state.sync());
    assert.deepEqual(state.calls, [
      [
        "session",
        "group",
        "option",
        {
          signal: state.controller.signal,
        },
      ],
    ]);
    assert.equal(state.option.isActive, true);
    await act(async () =>
      pending.resolve({
        optionId: "option",
        isActive: true,
        enqueued: 1,
        skipped: 2,
      }),
    );
    assert.equal(state.sync().disabled, false);
    assert.match(state.view.element.textContent, /availabilitySyncQueued 1 2/);
    assert.doesNotMatch(
      state.view.element.textContent,
      /optionResumed|optionPaused/,
    );
    assert.equal(
      state.view.element.querySelector(".modifier-option-cell.is-inactive"),
      null,
    );
  } finally {
    await state.view.unmount();
  }
});

test("a paused option reapplies its stored state without sending a replacement availability value", async () => {
  const state = await open({ isActive: false });
  try {
    await click(state.sync());
    assert.equal(state.calls.length, 1);
    assert.deepEqual(Object.keys(state.calls[0][3]), ["signal"]);
    assert.equal(state.option.isActive, false);
    assert.ok(
      state.view.element.querySelector(".modifier-option-cell.is-inactive"),
    );
  } finally {
    await state.view.unmount();
  }
});

test("zero eligible channels and errors never claim the partner applied the state", async () => {
  for (const [response, expected] of [
    [
      { optionId: "option", isActive: true, enqueued: 0, skipped: 2 },
      /availabilitySyncEmpty/,
    ],
    [
      new Error("CATALOG_COMMAND_OUTCOME_UNKNOWN"),
      /CATALOG_COMMAND_OUTCOME_UNKNOWN/,
    ],
  ]) {
    const state = await open({ response });
    try {
      await click(state.sync());
      assert.equal(state.calls.length, 1);
      assert.match(state.view.element.textContent, expected);
      assert.doesNotMatch(
        state.view.element.textContent,
        /availabilitySyncQueued|optionResumed|optionPaused/,
      );
      assert.equal(state.option.isActive, true);
      assert.equal(state.sync().disabled, false);
    } finally {
      await state.view.unmount();
    }
  }
});

test("the sync action is absent without product management and inactive during an account transition", async () => {
  const restricted = await open({ canManage: false });
  try {
    assert.equal(restricted.sync(), undefined);
    assert.equal(restricted.calls.length, 0);
  } finally {
    await restricted.view.unmount();
  }
  const switching = await open({ transition: true });
  try {
    await click(switching.sync());
    assert.equal(switching.calls.length, 0);
  } finally {
    await switching.view.unmount();
  }
});

test("a cancelled account scope cannot report a late successful sync", async () => {
  const pending = deferred();
  const state = await open({ response: pending.promise });
  try {
    await click(state.sync());
    state.controller.abort();
    await act(async () => pending.resolve({ enqueued: 1, skipped: 0 }));
    assert.doesNotMatch(
      state.view.element.textContent,
      /availabilitySyncQueued|optionResumed/,
    );
  } finally {
    await state.view.unmount();
  }
});

test("the real API helper sends an encoded POST with an empty body and its HTTP idempotency key", async (t) => {
  const http = loadComponent("lib/http-contract.ts");
  const errors = loadComponent("lib/api-error.ts", {
    "./http-contract.ts": http,
  });
  const { api } = loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: translate } },
    "./payment-intent-idempotency.js": {},
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, ...init });
    return new Response(
      JSON.stringify({
        optionId: "option",
        isActive: true,
        enqueued: 1,
        skipped: 0,
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  };
  t.after(() => {
    globalThis.fetch = previous;
  });
  const controller = new AbortController();
  const result = await api.syncModifierAvailability(
    "session",
    "group/one",
    "option/two",
    {
      signal: controller.signal,
    },
  );
  assert.equal(result.enqueued, 1);
  assert.equal(calls.length, 1);
  assert.equal(
    new URL(calls[0].url).pathname,
    "/modifier-groups/group%2Fone/modifiers/option%2Ftwo/sync-availability",
  );
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(JSON.parse(calls[0].body), {});
  assert.match(calls[0].headers["Idempotency-Key"], /^[0-9a-f-]{36}$/i);
});
