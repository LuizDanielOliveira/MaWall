/** In-memory identity only: never store draft settings in browser storage. */
export function settingsDraftScope(user) {
  if (!user) return null;
  return JSON.stringify([
    user.id,
    user.tenantId,
    user.branchId,
    user.status ?? null,
    user.supportSession?.id ?? null,
    [...user.roles].sort(),
    [...user.permissions].sort(),
  ]);
}

export function readScopedSettingsDraft(state, scope) {
  return scope !== null && state.scope === scope ? state.session : null;
}

export function updateScopedSettingsDraft(state, scope, update) {
  const current = readScopedSettingsDraft(state, scope);
  return {
    scope,
    session:
      scope === null
        ? null
        : typeof update === "function"
          ? update(current)
          : update,
  };
}

/** A completed PATCH acknowledges only unchanged values actually submitted. */
export function acknowledgeSettingsDraftSave(current, submitted, updated) {
  if (current === null) return null;
  const draft = Object.fromEntries(
    Object.entries(current.draft).filter(
      ([key, value]) =>
        (!Object.hasOwn(submitted, key) || !Object.is(value, submitted[key])) &&
        !Object.is(value, updated[key]),
    ),
  );
  return Object.keys(draft).length > 0 ? { baseline: updated, draft } : null;
}
