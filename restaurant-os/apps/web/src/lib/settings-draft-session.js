import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

/**
 * In-memory identity only: never store draft settings in browser storage.
 *
 * `sessionEpoch` (o `sessionVersion` da autenticacao: muda so quando a
 * sessao e TROCADA, nunca num `/me` comum) entra na identidade de quem guarda
 * o rascunho fora da arvore: sair e entrar de novo, mesmo como a mesma
 * pessoa, e outra sessao e nao herda o rascunho da anterior.
 */
export function settingsDraftScope(user, sessionEpoch) {
  if (!user) return null;
  const identity = [
    user.id,
    user.tenantId,
    user.branchId,
    user.status ?? null,
    user.supportSession?.id ?? null,
    [...user.roles].sort(),
    [...user.permissions].sort(),
  ];
  if (sessionEpoch !== undefined) identity.push(sessionEpoch);
  return JSON.stringify(identity);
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
        !Object.hasOwn(submitted, key) || !Object.is(value, submitted[key]),
    ),
  );
  if (!Object.keys(draft).length) return null;
  const baseline = { ...updated };
  // A resposta inclui a filial toda, mas so as chaves submetidas foram
  // reconhecidas pelo operador. Preservar a referencia das outras tarefas
  // e o que conserva o aviso de conflito quando outro gerente as alterou.
  for (const key of Object.keys(draft)) {
    if (!Object.hasOwn(submitted, key)) baseline[key] = current.baseline[key];
  }
  return { baseline, draft };
}

/*
 * O ARMAZEM DO RASCUNHO MORA FORA DA ARVORE DO REACT.
 *
 * Ate 11/10/2026 o rascunho das Configuracoes era um `useState` do
 * `OperationalDashboard`. So que trocar fuso, moeda ou idioma remonta o app
 * inteiro (`app/settings-context.tsx`: `<div key={regionKey}>` — e assim que
 * toda tela passa a formatar dinheiro e data do jeito novo), e o
 * `OperationalDashboard` esta DENTRO dessa arvore: uma gravacao na aba Geral
 * — ou a de OUTRA pessoa, que chega pelo evento `settings.updated` — apagava
 * em silencio a alteracao nao salva de quem estava em Financeiro.
 *
 * Aqui ele vive o que a sessao vive: em memoria (nunca em `localStorage`),
 * preso a identidade de quem editou (`settingsDraftScope` com a epoca da
 * sessao) e lido por `useSyncExternalStore`. Outra identidade nunca le o
 * rascunho da anterior: `adopt` o apaga na troca.
 */
let stored = { scope: null, session: null };
const listeners = new Set();

function publish(next) {
  if (next.scope === stored.scope && next.session === stored.session) return;
  stored = next;
  for (const listener of [...listeners]) listener();
}

export const settingsDraftStore = Object.freeze({
  read: () => stored,
  subscribe(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** A identidade da tela mudou: o rascunho de outra nunca e reaproveitado. */
  adopt(scope) {
    if (stored.scope !== scope) publish({ scope, session: null });
  },
  update(scope, update) {
    // Uma montagem antiga pode terminar um PATCH depois que outra pessoa
    // entrou. Atualizar nunca adota uma identidade: somente adopt faz isso.
    // Uma remontagem regional da MESMA identidade continua podendo reconhecer
    // sua resposta, pois o scope adotado e o mesmo.
    if (scope === null || stored.scope !== scope) return;
    publish(updateScopedSettingsDraft(stored, scope, update));
  },
  clear() {
    publish({ scope: null, session: null });
  },
});

/**
 * O rascunho da identidade `scope` e como muda-lo. Sobrevive a remontagem da
 * arvore (a tela volta e le o mesmo armazem); morre com a troca de identidade.
 */
export function useSettingsDraftSession(scope) {
  const state = useSyncExternalStore(
    settingsDraftStore.subscribe,
    settingsDraftStore.read,
    settingsDraftStore.read,
  );
  const active = useRef(scope);
  active.current = scope;
  useEffect(() => {
    settingsDraftStore.adopt(scope);
  }, [scope]);
  const update = useCallback(
    (next) => {
      // Uma resposta que chega depois da troca de identidade nao escreve no
      // rascunho de quem entrou.
      if (active.current !== scope) return;
      settingsDraftStore.update(scope, next);
    },
    [scope],
  );
  return [readScopedSettingsDraft(state, scope), update];
}
