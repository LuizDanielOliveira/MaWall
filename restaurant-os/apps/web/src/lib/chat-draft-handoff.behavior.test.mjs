import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, click, loadComponent, mount } from "./test-support/component-harness.mjs";

const authorization = loadComponent("lib/authorization-session.ts");
const { createChatDraftHandoff } = loadComponent("lib/chat-draft-handoff.ts", {
  "./authorization-session": authorization,
});
const actor = { id: "actor-a", tenantId: "tenant-a", branchId: "branch-a", permissions: [], roles: [] };
const scope = user => `session-1:${authorization.authorizationFingerprint(user)}`;

test("one-shot handoff refuses a different actor, branch, tenant, support or permission scope", () => {
  for (const change of [{ id: "actor-b" }, { branchId: "branch-b" }, { tenantId: "tenant-b" }, { permissions: ["new"] }, { supportSession: { id: "support", actorUserId: "support-a", subjectUserId: actor.id } }]) {
    let current = scope(actor);
    const handoff = createChatDraftHandoff("private draft", current, () => current);
    current = scope({ ...actor, ...change });
    assert.equal(handoff.take(), null);
    current = scope(actor);
    assert.equal(handoff.take(), null, "a rejected handoff cannot revive");
  }
});

test("authentication pending and completed ABA transitions permanently invalidate old handoffs", () => {
  const make = () => createChatDraftHandoff("private draft", scope(actor), () => scope(actor));
  const old = make();
  const late = make();
  const generation = authorization.advanceAuthenticationTransition();
  const createdDuringTransition = make();
  assert.equal(old.take(), null);
  authorization.advanceAuthenticationTransition(actor, generation);
  assert.equal(late.take(), null, "even the same actor after authentication is another lifetime");
  assert.equal(createdDuringTransition.take(), null);
  const valid = make();
  assert.equal(valid.take(), "private draft");
  assert.equal(valid.take(), null);
});

test("BrainCenter consumes a marketing draft only after the retained Turno view becomes visible chat", async () => {
  const require = createRequire(import.meta.url);
  const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const events = [];
  const api = new Proxy({}, { get: () => async () => ({}) });
  const { BrainCenter } = loadComponent("components/brain/BrainCenter.tsx", {
    "../../lib/api": { api },
    "react-i18next": { useTranslation: () => ({ t: key => key }) },
    "../../auth/use-auth": { useAuth: () => ({ user: actor, authorizationIdentity: 0 }) },
    "./sinapse-home-model": { useSinapseHome: () => null },
    "./ShiftCommand": { ShiftCommand: ({ viewSwitch }) => viewSwitch },
    "../../lib/retryable-lazy": {
      retryableLazyComponent: () => function Chat({ headerStart, draftHandoff }) {
        const ref = React.useRef(null);
        React.useEffect(() => {
          if (draftHandoff) events.push({ hidden: Boolean(ref.current.closest("[hidden]")), text: draftHandoff.take() });
        }, [draftHandoff]);
        return React.createElement("div", { ref }, headerStart);
      },
    },
  });
  const props = { token: "tok", realtimeActive: false, canManageInitiative: false, canManageAutopilot: false, canViewBranch: false };
  const view = await mount(BrainCenter, props, child => React.createElement(QueryClientProvider, { client }, child));
  try {
    const turn = [...view.element.querySelectorAll("button")].find(button => button.textContent.includes("brain.sinapse.view.turno"));
    assert.ok(turn);
    await click(turn);
    const handoff = createChatDraftHandoff("Kit pronto para revisar", scope(actor), () => scope(actor));
    await view.render({ ...props, draftHandoff: handoff });
    assert.deepEqual(events, [], "retained hidden chat must not consume or focus");
    await view.render({ ...props, draftHandoff: handoff, openChatSignal: 1 });
    assert.deepEqual(events, [{ hidden: false, text: "Kit pronto para revisar" }]);
  } finally { await view.unmount(); client.clear(); }
});
