/**
 * A FOLGA DA BUSCA DO CARDAPIO — uma rajada de teclas vira UMA filtragem.
 *
 * O achado (PERF-008, auditoria de 02/09/2026): a busca do cardapio filtrava a
 * cada tecla. Cada tecla rodava `filterMenu` sobre o cardapio inteiro — que
 * normaliza (`normalize('NFD')`) nome e descricao de cada item — e
 * re-renderizava a lista de resultados. Digitar "pizza" fazia isso cinco
 * vezes; num cardapio de 120 itens num Android mediano, as ultimas teclas
 * chegam depois do dedo.
 *
 * A folga e do FILTRO, nunca do CAMPO: o `<input>` continua controlado pelo
 * valor imediato e responde na hora. O que espera assentar e so a decisao de
 * quais itens mostrar. Confundir os dois e o defeito classico de debounce em
 * campo de texto — a letra aparecendo 150 ms depois de digitada.
 *
 * Modulo puro (sem React) de proposito: e assim que a regra ganha teste no
 * `node --test`, que e onde esta loja prova comportamento. O gancho que a usa
 * mora no `MenuScreen`.
 */

/**
 * 150 ms: curto o bastante para nao parecer travado e longo o bastante para
 * cobrir a distancia entre duas teclas de quem digita rapido (~120 ms). Acima
 * de ~250 ms a lista comeca a parecer presa; abaixo de ~100 ms a folga deixa de
 * economizar filtragem.
 */
export const SEARCH_DEBOUNCE_MS = 150;

export type TrailingDebounce<T> = {
  /** Anuncia um valor novo. So o ULTIMO da rajada e entregue. */
  push: (value: T) => void;
  /** Descarta o pendente — a tela desmontou, nada mais chega. */
  cancel: () => void;
};

/**
 * Entrega o ultimo valor de uma rajada, depois de `delayMs` sem novidade.
 *
 * `immediate` e a valvula de escape para os valores que NAO podem esperar. O
 * caso real e o campo esvaziado: quem apaga tudo quer o cardapio inteiro de
 * volta JA, e 150 ms de espera depois de limpar a busca parecem o filtro preso.
 * Um valor imediato tambem CANCELA o pendente — senao o termo antigo chegaria
 * depois de a busca ja ter sido limpa, e a tela voltaria a filtrar sozinha.
 */
export function createTrailingDebounce<T>(
  deliver: (value: T) => void,
  delayMs: number,
  options?: { immediate?: (value: T) => boolean },
): TrailingDebounce<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return {
    push(value) {
      cancel();
      if (options?.immediate?.(value)) {
        deliver(value);
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        deliver(value);
      }, delayMs);
    },
    cancel,
  };
}
