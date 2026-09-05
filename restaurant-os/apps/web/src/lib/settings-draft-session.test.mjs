import assert from "node:assert/strict";
import test from "node:test";
import {
  settingsDraftScope,
  readScopedSettingsDraft,
  updateScopedSettingsDraft,
  acknowledgeSettingsDraftSave,
} from "./settings-draft-session.js";

const user = {
  id: "operator",
  tenantId: "tenant-a",
  branchId: "branch-a",
  roles: ["manager"],
  permissions: ["settings.view", "settings.manage"],
};
const session = { baseline: { currency: "BRL" }, draft: { currency: "USD" } };

test("section changes and browser history do not change the draft identity", () => {
  const scope = settingsDraftScope(user);
  const state = updateScopedSettingsDraft(
    { scope, session: null },
    scope,
    session,
  );
  for (const section of ["settings", "floor", "overview", "settings"]) {
    assert.ok(section);
    assert.equal(
      readScopedSettingsDraft(state, settingsDraftScope(user)),
      session,
    );
  }
  assert.equal(
    session.baseline.currency,
    "BRL",
    "retention does not save or mutate the baseline",
  );
});

test("user, tenant, branch, support identity and permission changes never reuse another draft", () => {
  const scope = settingsDraftScope(user);
  for (const patch of [
    { id: "other" },
    { tenantId: "tenant-b" },
    { branchId: "branch-b" },
    { supportSession: { id: "support" } },
    { permissions: ["settings.view"] },
  ]) {
    const next = settingsDraftScope({ ...user, ...patch });
    assert.equal(readScopedSettingsDraft({ scope, session }, next), null);
    const cleared = updateScopedSettingsDraft({ scope, session }, next, null);
    assert.equal(readScopedSettingsDraft(cleared, scope), null);
  }
});

test("logout clears the draft and save/discard clears it explicitly", () => {
  const scope = settingsDraftScope(user);
  const state = { scope, session };
  assert.deepEqual(
    updateScopedSettingsDraft(state, settingsDraftScope(null), session),
    { scope: null, session: null },
  );
  assert.equal(updateScopedSettingsDraft(state, scope, null).session, null);
  assert.equal(
    updateScopedSettingsDraft(state, scope, (current) => current).session,
    session,
  );
});

test("save completion preserves edits made while the request was pending", () => {
  const submitted = { currency: "USD" };
  const updated = { currency: "USD", locale: "pt-BR" };
  const current = {
    baseline: { currency: "BRL", locale: "pt-BR" },
    draft: { currency: "EUR", locale: "en-US" },
  };
  assert.deepEqual(acknowledgeSettingsDraftSave(current, submitted, updated), {
    baseline: updated,
    draft: { currency: "EUR", locale: "en-US" },
  });
  assert.equal(current.draft.currency, "EUR");
});

test("a pending save must preserve a later revert to the original value", () => {
  const current = {
    baseline: { currency: "BRL" },
    draft: { currency: "BRL" },
  };
  assert.deepEqual(
    acknowledgeSettingsDraftSave(
      current,
      { currency: "USD" },
      { currency: "USD" },
    ),
    { baseline: { currency: "USD" }, draft: { currency: "BRL" } },
  );
});

test("acknowledgement clears only submitted values and never resurrects a discarded draft", () => {
  const updated = { currency: "USD", locale: "pt-BR" };
  assert.equal(
    acknowledgeSettingsDraftSave(null, { currency: "USD" }, updated),
    null,
  );
  assert.equal(
    acknowledgeSettingsDraftSave(session, { currency: "USD" }, updated),
    null,
  );
  assert.deepEqual(
    acknowledgeSettingsDraftSave(
      { ...session, draft: { currency: "USD", locale: "en-US" } },
      { currency: "USD" },
      updated,
    ),
    { baseline: updated, draft: { locale: "en-US" } },
  );
});
