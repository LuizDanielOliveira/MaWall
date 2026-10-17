import assert from "node:assert/strict";
import test from "node:test";
import {
  settingsDraftScope,
  readScopedSettingsDraft,
  updateScopedSettingsDraft,
  acknowledgeSettingsDraftSave,
  settingsDraftStore,
  useSettingsDraftSession,
} from "./settings-draft-session.js";
import { React, act, mount } from "./test-support/component-harness.mjs";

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
      {
        baseline: { ...session.baseline, locale: "pt-BR" },
        draft: { currency: "USD", locale: "en-US" },
      },
      { currency: "USD" },
      updated,
    ),
    { baseline: updated, draft: { locale: "en-US" } },
  );
});

/*
 * O RASCUNHO FORA DA ARVORE (verificacao de 11/10/2026, B1).
 *
 * `app/settings-context.tsx` remonta o app inteiro quando fuso, moeda ou
 * idioma mudam: `<div key={regionKey}>{children}</div>`. O rascunho das
 * Configuracoes era um `useState` do `OperationalDashboard`, DENTRO dessa
 * arvore — gravar o fuso na aba Geral apagava em silencio a alteracao nao
 * salva de Financeiro. O teste abaixo monta as duas formas lado a lado sob a
 * MESMA chave: a de antes (useState) perde o rascunho na remontagem — a
 * regressao reproduzida — e a de agora (armazem do modulo) o conserva.
 */
function regionTree(scopeOf) {
  const seen = { store: undefined, legacy: undefined, mounts: 0 };
  const api = {};
  function Dashboard({ user, epoch }) {
    const [stored, update] = useSettingsDraftSession(scopeOf(user, epoch));
    // Como era ate 11/10/2026: o rascunho num useState da propria casca.
    const [legacy, setLegacy] = React.useState(null);
    React.useEffect(() => {
      seen.mounts += 1;
    }, []);
    seen.store = stored;
    seen.legacy = legacy;
    api.update = update;
    api.setLegacy = setLegacy;
    return null;
  }
  function App({ regionKey, user, epoch }) {
    return React.createElement(
      "div",
      { key: regionKey, style: { display: "contents" } },
      React.createElement(Dashboard, { user, epoch }),
    );
  }
  return { App, seen, api };
}

test("a region change remounts the app: the old useState draft is lost, the store keeps it", async () => {
  settingsDraftStore.clear();
  const { App, seen, api } = regionTree(settingsDraftScope);
  const draft = {
    baseline: { allowDiscounts: true, timezone: "America/Sao_Paulo" },
    draft: { allowDiscounts: false },
  };
  const view = await mount(App, {
    regionKey: "pt-BR|BRL|America/Sao_Paulo",
    user,
    epoch: 1,
  });
  await act(async () => {
    api.update(draft);
    api.setLegacy(draft);
  });
  assert.equal(seen.store, draft);
  assert.equal(seen.legacy, draft);
  assert.equal(seen.mounts, 1);

  // A gravacao do fuso na aba Geral chega pela regionalizacao: a chave muda.
  await view.render({
    regionKey: "pt-BR|BRL|America/Manaus",
    user,
    epoch: 1,
  });
  assert.equal(seen.mounts, 2, "a arvore remontou de verdade");
  assert.equal(
    seen.legacy,
    null,
    "o defeito reproduzido: o useState de antes perde o rascunho na remontagem",
  );
  assert.equal(seen.store, draft, "o armazem conserva o rascunho");

  // E o reconhecimento da gravacao continua valendo depois da remontagem.
  await act(async () => {
    api.update((current) =>
      acknowledgeSettingsDraftSave(
        current,
        { timezone: "America/Manaus" },
        { allowDiscounts: true, timezone: "America/Manaus" },
      ),
    );
  });
  assert.deepEqual(seen.store, {
    baseline: { allowDiscounts: true, timezone: "America/Manaus" },
    draft: { allowDiscounts: false },
  });
  await view.unmount();
  settingsDraftStore.clear();
});

test("the stored draft dies with the identity: another user, another session, logout", async () => {
  settingsDraftStore.clear();
  const { App, seen, api } = regionTree(settingsDraftScope);
  const view = await mount(App, { regionKey: "a", user, epoch: 1 });
  await act(async () => {
    api.update(session);
  });
  assert.equal(seen.store, session);

  // Outra pessoa na mesma pagina nunca le o rascunho da anterior.
  await view.render({
    regionKey: "a",
    user: { ...user, id: "another" },
    epoch: 1,
  });
  assert.equal(seen.store, null);
  assert.equal(
    settingsDraftStore.read().session,
    null,
    "apagado, nao so escondido",
  );

  // A mesma pessoa em OUTRA sessao (saiu e entrou): a epoca muda, nada herda.
  await view.render({ regionKey: "a", user, epoch: 1 });
  await act(async () => {
    api.update(session);
  });
  assert.equal(seen.store, session);
  await view.render({ regionKey: "a", user, epoch: 2 });
  assert.equal(seen.store, null);
  assert.notEqual(settingsDraftScope(user, 1), settingsDraftScope(user, 2));
  assert.equal(settingsDraftScope(user), settingsDraftScope(user));

  // Uma resposta atrasada da identidade anterior nao escreve no armazem: o
  // rascunho de quem ESTA na tela continua inteiro.
  const late = api.update;
  await view.render({
    regionKey: "a",
    user: { ...user, id: "third" },
    epoch: 2,
  });
  const mine = { baseline: { currency: "BRL" }, draft: { currency: "EUR" } };
  await act(async () => {
    api.update(mine);
  });
  assert.equal(seen.store, mine);
  await act(async () => {
    late(session);
  });
  assert.equal(
    seen.store,
    mine,
    "a resposta atrasada nao apaga nem troca o rascunho atual",
  );
  assert.equal(settingsDraftStore.read().session, mine);

  // Sem usuario nao ha rascunho.
  await view.render({ regionKey: "a", user: null, epoch: 2 });
  assert.equal(seen.store, null);
  assert.deepEqual(settingsDraftStore.read(), { scope: null, session: null });
  await view.unmount();
});

test("saving one task preserves another task's conflicting baseline and converged draft", () => {
  const current = {
    baseline: {
      serviceFeePercent: 10,
      defaultDiscountLimit: 5,
      allowDiscounts: true,
    },
    draft: {
      serviceFeePercent: 12,
      defaultDiscountLimit: 7,
      allowDiscounts: false,
    },
  };
  const updated = {
    serviceFeePercent: 12,
    defaultDiscountLimit: 9,
    allowDiscounts: false,
  };
  assert.deepEqual(
    acknowledgeSettingsDraftSave(current, { serviceFeePercent: 12 }, updated),
    {
      baseline: {
        serviceFeePercent: 12,
        defaultDiscountLimit: 5,
        allowDiscounts: true,
      },
      draft: { defaultDiscountLimit: 7, allowDiscounts: false },
    },
  );
  const editingWhileSaving = {
    ...current,
    draft: { ...current.draft, serviceFeePercent: 14 },
  };
  const result = acknowledgeSettingsDraftSave(
    editingWhileSaving,
    { serviceFeePercent: 12 },
    updated,
  );
  assert.equal(result.baseline.serviceFeePercent, 12);
  assert.equal(result.draft.serviceFeePercent, 14);
  assert.equal(result.baseline.defaultDiscountLimit, 5);
});

test("a late PATCH from a region-unmounted old identity cannot readopt or erase the new draft", async () => {
  settingsDraftStore.clear();
  const { App, seen, api } = regionTree(settingsDraftScope);
  const view = await mount(App, { regionKey: "old-region", user, epoch: 1 });
  try {
    await act(async () => api.update(session));
    const late = api.update;
    const nextUser = { ...user, id: "other" };
    await view.render({ regionKey: "new-region", user: nextUser, epoch: 2 });
    const mine = { baseline: { currency: "BRL" }, draft: { currency: "EUR" } };
    await act(async () => api.update(mine));
    const before = settingsDraftStore.read();
    await act(async () =>
      late((current) =>
        acknowledgeSettingsDraftSave(
          current,
          { currency: "USD" },
          { currency: "USD" },
        ),
      ),
    );
    assert.equal(settingsDraftStore.read(), before);
    assert.equal(seen.store, mine);
    assert.equal(seen.mounts, 2);
  } finally {
    await view.unmount();
    settingsDraftStore.clear();
  }
});
