import { useSyncExternalStore } from "react";

/*
 * A COR DE TESTE DA PREVIA (SPEC §7, "Experimentar outra cor na previa").
 *
 * O painel Cor e tema › Cor da loja deixa o dono ver a loja com outra cor SEM
 * gravar nada: a cor da loja e a da filial (Personalizacao), outra rota e
 * outra permissao. A escolha mora aqui, fora do motor de gravacao, porque nao
 * e configuracao — e um "e se?" que some ao trocar de filial ou de sessao.
 *
 * Contrato com a previa (Agente C): `usePreviewAccent(identity)` devolve a
 * cor de teste (`#rrggbb`) ou `null`; com cor, a previa pinta a loja com ela
 * e mostra o selo "Cor de teste". A identidade e a `saveIdentity` do motor: a
 * cor escolhida numa filial nunca aparece na previa de outra.
 */

type State = { identity: string | null; color: string | null };

let state: State = { identity: null, color: null };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function setPreviewAccent(identity: string, color: string | null) {
  if (state.identity === identity && state.color === color) return;
  state = { identity, color };
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A cor de teste desta identidade, ou `null` (a loja segue a cor da filial). */
export function usePreviewAccent(identity: string): string | null {
  const current = useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
  return current.identity === identity ? current.color : null;
}
