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
