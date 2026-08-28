/**
 * O AMBIENTE COMO FONTE EXTERNA — media queries e conexão, sem listener solto.
 *
 * `useSyncExternalStore` e não `useEffect`+`useState`: a leitura inicial já é
 * o valor real (nenhum quadro com o valor errado) e o React descarta a
 * assinatura sozinho. As `MediaQueryList` ficam num cache por consulta porque
 * `matchMedia` devolve um objeto NOVO a cada chamada — assinar num e ler noutro
 * funcionaria por sorte, não por contrato.
 */
import { useCallback, useSyncExternalStore } from "react";

const lists = new Map<string, MediaQueryList>();

function listOf(query: string): MediaQueryList {
  let list = lists.get(query);
  if (!list) {
    list = window.matchMedia(query);
    lists.set(query, list);
  }
  return list;
}

/**
 * O checkout usa isto para decidir ONDE o CTA mora (barra fixa no celular,
 * dentro do painel lateral no desktop — pedido do dono, mockup Tela 05). É uma
 * decisão de DOM e não só de estilo: o gate toca `.shop-bar button[type=submit]`
 * e precisa encontrar UM botão visível em qualquer viewport — duplicar o botão
 * e esconder um com CSS deixaria o primeiro índice do seletor invisível.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      const list = listOf(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => listOf(query).matches);
}

function subscribeOnline(notify: () => void): () => void {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

/** A faixa offline global (B-01) nasce e morre com isto. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}
