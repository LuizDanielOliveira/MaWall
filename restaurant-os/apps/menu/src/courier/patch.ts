/**
 * A TELA SEM TROCAR A RAIZ (Entregas V3.5) — o redesenho localizado.
 *
 * Ate aqui toda mudanca de estado trocava a pagina inteira
 * (`root.replaceChildren`): a posicao de 30 s, a leitura de 60 s e a resposta
 * de um comando recriavam o campo do codigo debaixo do dedo, fechavam o
 * teclado do celular, perdiam o cursor e a composicao do IME. Para nao pagar
 * isso a pagina SUSPENDIA a leitura enquanto ele digitava — e a loja liberava
 * o codigo sem a tela saber por ate um minuto (V3-SYN05).
 *
 * Agora o HTML novo (o MESMO que `render.ts` sempre gerou, escapado la) e
 * comparado com a arvore viva e so o que mudou e escrito:
 *
 *   - IDENTIDADE: `data-key` explicita (parada por entrega + tentativa, a
 *     pilula do GPS, as regioes grandes); senao a do CONTROLE (acao + alvo +
 *     forma — o "Cheguei" nunca vira o "Entreguei" do lado so por ocupar a
 *     mesma posicao); senao a do `<details>` (`data-detail`); senao etiqueta +
 *     classe, na ordem. Nenhuma chave vira seletor: tudo e comparado por
 *     `getAttribute`.
 *   - REGIAO IGUAL NAO E TOCADA: o ultimo HTML desenhado de cada regiao com
 *     `data-key` fica num `WeakMap`; igual, a subarvore inteira e pulada.
 *   - REORDENAR COM `insertBefore`, e o no que tem o FOCO nunca se move: quem
 *     anda sao os vizinhos (mover o no focado o desfocaria no meio do toque).
 *   - CAMPO VIVO: o `value` do campo focado nunca e escrito — nem atributo nem
 *     propriedade. O rascunho ja espelha cada tecla (`quietly`, em `app.ts`),
 *     entao nada se perde; o que a tela muda de proposito (o codigo errado que
 *     limpa o campo) quem limpa e o proprio desfecho do comando.
 *   - `<details open>` e do motoboy: o atributo `open` nunca e escrito aqui.
 *
 * Toda escrita e condicional (so quando difere): uma regiao cuja HTML mudou
 * so num texto gera uma mutacao so, nesse texto (V3-UX04, V3-SYN09).
 */

/** O ultimo HTML DESENHADO de cada regiao com `data-key` — nao o do DOM. */
const drawn = new WeakMap<Node, string>();

function keyOf(node: Node): string {
  if (node.nodeType !== 1) return `#${node.nodeType}`;
  const el = node as Element;
  const action = el.getAttribute("data-action");
  return (
    el.getAttribute("data-key") ??
    (action === null
      ? (el.getAttribute("data-detail") ??
        `${el.tagName}.${el.getAttribute("class")}`)
      : `${action}|${el.getAttribute("data-id")}|${el.getAttribute("data-method")}`)
  );
}

/** Marca o HTML desenhado de um no novo e das regioes dentro dele. */
function fresh(node: Node): void {
  if (node.nodeType !== 1) return;
  const el = node as Element;
  for (const region of [el, ...el.querySelectorAll("[data-key]")])
    if (region.hasAttribute("data-key")) drawn.set(region, region.outerHTML);
}

function holdsFocus(node: Node): boolean {
  const active = node.ownerDocument?.activeElement;
  return !!active && node.contains(active);
}

/**
 * Leva `current` (vivo) a ficar igual a `next` (recem desenhado), mexendo so
 * no que difere. Os dois ja tem a mesma identidade.
 */
export function patch(current: Element, next: Element): void {
  const html = next.hasAttribute("data-key") ? next.outerHTML : null;
  if (html !== null && drawn.get(current) === html) return;
  const focused = current === current.ownerDocument.activeElement;
  for (const { name } of [...current.attributes])
    if (!next.hasAttribute(name) && name !== "open")
      current.removeAttribute(name);
  for (const { name, value } of [...next.attributes])
    if (current.getAttribute(name) !== value && !(focused && name === "value"))
      current.setAttribute(name, value);
  if (current.tagName === "INPUT") {
    const field = current as HTMLInputElement;
    const incoming = next as HTMLInputElement;
    const value = incoming.value;
    if (!focused && field.value !== value) field.value = value;
    // checked is a live property after the user has touched the control;
    // changing its HTML attribute alone no longer updates it.
    if ((field.type === "checkbox" || field.type === "radio") &&
        field.checked !== incoming.checked) field.checked = incoming.checked;
  } else if (current.tagName === "TEXTAREA") {
    const field = current as HTMLTextAreaElement;
    if (!focused) {
      patchChildren(current, next);
      const value = (next as HTMLTextAreaElement).value;
      if (field.value !== value) field.value = value;
    }
  } else if (current.tagName === "SELECT") {
    const field = current as HTMLSelectElement;
    const selected = focused
      ? new Set([...field.selectedOptions].map((option) => option.value))
      : null;
    patchChildren(current, next);
    const incoming = next as HTMLSelectElement;
    const preserve = selected && [...field.options].some((option) => selected.has(option.value));
    for (let index = 0; index < field.options.length; index++) {
      const option = field.options[index];
      const checked = preserve ? selected.has(option.value) : !!incoming.options[index]?.selected;
      if (option.selected !== checked) option.selected = checked;
    }
  } else {
    patchChildren(current, next);
  }
  if (html !== null) drawn.set(current, html);
}

function patchChildren(parent: Element, next: Element): void {
  const pool = new Map<string, ChildNode[]>();
  for (const child of parent.childNodes) {
    const key = keyOf(child);
    const same = pool.get(key);
    if (same) same.push(child);
    else pool.set(key, [child]);
  }
  let cursor = parent.firstChild;
  for (const incoming of [...next.childNodes]) {
    const old = pool.get(keyOf(incoming))?.shift();
    let node: ChildNode = incoming;
    if (
      old &&
      old.nodeType === incoming.nodeType &&
      old.nodeName === incoming.nodeName
    ) {
      node = old;
      if (old.nodeType === 1) patch(old as Element, incoming as Element);
      else if (old.nodeValue !== incoming.nodeValue)
        old.nodeValue = incoming.nodeValue;
    } else {
      fresh(incoming);
    }
    if (node !== cursor) {
      if (node === old && holdsFocus(node)) {
        // Quem anda sao os vizinhos: o no focado fica onde esta.
        const after = node.nextSibling;
        while (cursor && cursor !== node) {
          const moving = cursor;
          cursor = cursor.nextSibling;
          parent.insertBefore(moving, after);
        }
      } else {
        parent.insertBefore(node, cursor);
      }
    }
    cursor = node.nextSibling;
  }
  while (cursor) {
    const gone = cursor;
    cursor = cursor.nextSibling;
    gone.remove();
  }
}
