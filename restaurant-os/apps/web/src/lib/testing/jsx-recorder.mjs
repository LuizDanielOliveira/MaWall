import { createElement as reactCreateElement, Fragment } from "react";

/**
 * GRAVADOR DE ELEMENTOS — como provar A LIGACAO de um botao sem um DOM.
 *
 * `react-dom/server` devolve HTML: ele mostra que o botao EXISTE, e nao mostra
 * o que ele CHAMA. Foi por isso que os contratos desta area viraram regex sobre
 * o texto-fonte (`onClick=\{onClose\}`) — provas que quebram quando alguem
 * renomeia uma variavel e passam quando o defeito volta com outro nome.
 *
 * Aqui o caminho e outro: `registerTsxHooks({ recordJsx: true })` transpila o
 * TSX com a fabrica CLASSICA apontada para este modulo, entao TODO elemento
 * criado durante a renderizacao passa por aqui e fica guardado com os seus
 * props REAIS. O teste renderiza, acha o elemento pela classe ou pelo atributo
 * que a tela publica, e CHAMA `props.onClick` de verdade — a assercao passa a
 * ser sobre o comportamento, nao sobre a grafia.
 *
 * Nao substitui o markup: a existencia, o texto e a acessibilidade continuam
 * saindo de `staticMarkup`. Isto responde a outra pergunta — "e quando o
 * operador clicar?".
 */
const recorded = [];

export function createElement(type, props, ...children) {
  const element = reactCreateElement(type, props, ...children);
  recorded.push(element);
  return element;
}

export { Fragment };

/** Zera a gravacao. Todo teste comeca com a lista limpa. */
export function resetRecordedElements() {
  recorded.length = 0;
}

/** Todos os elementos criados desde o ultimo `reset`, na ordem de criacao. */
export function recordedElements() {
  return [...recorded];
}

/**
 * O elemento gravado que satisfaz o predicado, ou `undefined`.
 *
 * O predicado recebe os PROPS: procure pelo que a tela publica (classe,
 * `data-*`, `type`), nunca pelo nome de uma variavel do componente.
 */
export function findRecorded(predicate) {
  return recorded.find((element) => {
    try {
      return Boolean(predicate(element.props ?? {}, element));
    } catch {
      return false;
    }
  });
}

/** Todos os elementos que satisfazem o predicado. */
export function filterRecorded(predicate) {
  return recorded.filter((element) => {
    try {
      return Boolean(predicate(element.props ?? {}, element));
    } catch {
      return false;
    }
  });
}
