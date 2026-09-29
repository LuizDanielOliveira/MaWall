/**
 * QUANTOS NOS DO DOM UM EVENTO TOCA (Entregas V3, incremento 7).
 *
 * "Atualizacao localizada" so e prova quando se conta. Este espiao embrulha,
 * nos prototipos da janela do jsdom, toda escrita de DOM que o React e os
 * motores do mapa usam: atributo, classe (`classList`), estilo (propriedade,
 * `setProperty`, `cssText`), texto (`textContent`, `nodeValue`, `data`),
 * `innerHTML`/`className` e a estrutura (`appendChild`, `insertBefore`,
 * `removeChild`, `append`, `remove`, `replaceChildren`...). Cada escrita soma
 * um e anota o no ESCRITO — num no solto (o marcador que o motor ainda nao
 * pos na tela) tambem.
 *
 * Nao muda comportamento: cada embrulho chama o original com os mesmos
 * argumentos. Fica so nos testes; nada disto entra no bundle.
 */
export function spyDomWrites(window) {
  const touched = new Set();
  const log = [];
  let writes = 0;
  let active = true;
  const restore = [];
  // `classList` e `style` sao objetos proprios (um por elemento): a escrita
  // neles e atribuida ao elemento dono, anotado quando o getter os entrega.
  // Um estilo SEM dono e o `getComputedStyle` montando a resposta dele (o
  // jsdom preenche por `setProperty`): nao e escrita no documento.
  const owners = new WeakMap();
  // Uma escrita publica pode chamar outras por dentro (o `setProperty` do
  // cssstyle escreve `cssText`): so a de fora conta.
  let depth = 0;
  const record = (target, what, ownedOnly) => {
    if (!active || depth > 0) return false;
    const owner = owners.get(target);
    if (ownedOnly && !owner) return false;
    const node = owner ?? target;
    writes += 1;
    touched.add(node);
    log.push([node, what]);
    return true;
  };
  const wrapOwnerGetter = (proto, name) => {
    const descriptor = proto && Object.getOwnPropertyDescriptor(proto, name);
    if (!descriptor?.get) return;
    Object.defineProperty(proto, name, {
      ...descriptor,
      get() {
        const value = descriptor.get.call(this);
        if (value && typeof value === "object") owners.set(value, this);
        return value;
      },
    });
    restore.push(() => Object.defineProperty(proto, name, descriptor));
  };

  const wrapMethod = (proto, name, ownedOnly = false) => {
    const original = proto?.[name];
    if (typeof original !== "function") return;
    proto[name] = function (...args) {
      record(this, name, ownedOnly);
      depth += 1;
      try {
        return original.apply(this, args);
      } finally {
        depth -= 1;
      }
    };
    restore.push(() => {
      proto[name] = original;
    });
  };
  const wrapSetter = (proto, name, ownedOnly = false) => {
    const descriptor = proto && Object.getOwnPropertyDescriptor(proto, name);
    if (!descriptor?.set) return;
    Object.defineProperty(proto, name, {
      ...descriptor,
      set(value) {
        record(this, name, ownedOnly);
        depth += 1;
        try {
          descriptor.set.call(this, value);
        } finally {
          depth -= 1;
        }
      },
    });
    restore.push(() => Object.defineProperty(proto, name, descriptor));
  };

  const { Element, Node, CharacterData, DOMTokenList, CSSStyleDeclaration } =
    window;
  wrapOwnerGetter(Element.prototype, "classList");
  wrapOwnerGetter(window.HTMLElement.prototype, "style");
  wrapOwnerGetter(window.SVGElement?.prototype, "style");
  // `removeAttribute` de atributo ausente nao muda nada (nenhum registro de
  // mutacao): o React faz isso no `input` controlado a cada render.
  {
    const proto = Element.prototype;
    const original = proto.removeAttribute;
    proto.removeAttribute = function (name) {
      if (this.hasAttribute(name)) record(this, "removeAttribute");
      depth += 1;
      try {
        return original.call(this, name);
      } finally {
        depth -= 1;
      }
    };
    restore.push(() => {
      proto.removeAttribute = original;
    });
  }
  for (const name of [
    "setAttribute",
    "toggleAttribute",
    "setAttributeNS",
    "removeAttributeNS",
    "append",
    "prepend",
    "remove",
    "replaceWith",
    "replaceChildren",
    "insertAdjacentHTML",
    "insertAdjacentElement",
    "insertAdjacentText",
    "before",
    "after",
  ])
    wrapMethod(Element.prototype, name);
  for (const name of ["appendChild", "insertBefore", "removeChild", "replaceChild"])
    wrapMethod(Node.prototype, name);
  for (const name of ["innerHTML", "outerHTML", "className", "id"])
    wrapSetter(Element.prototype, name);
  wrapSetter(window.HTMLElement.prototype, "hidden");
  wrapSetter(window.HTMLElement.prototype, "tabIndex");
  wrapSetter(window.HTMLElement.prototype, "title");
  for (const name of ["textContent", "nodeValue"]) wrapSetter(Node.prototype, name);
  wrapSetter(CharacterData.prototype, "data");
  // `add`/`remove`/`replace` rodam os passos de atualizacao sempre (o
  // atributo `class` e reescrito mesmo igual, e o MutationObserver ve);
  // `toggle` so quando o estado do token muda — o `toggle(x, false)` de quem
  // ja nao tem `x` nao escreve nada (DOM Standard, DOMTokenList.toggle).
  for (const name of ["add", "remove", "replace"])
    wrapMethod(DOMTokenList.prototype, name, true);
  {
    const proto = DOMTokenList.prototype;
    const original = proto.toggle;
    proto.toggle = function (token, ...rest) {
      const before = this.contains(token);
      depth += 1;
      let result;
      try {
        result = original.call(this, token, ...rest);
      } finally {
        depth -= 1;
      }
      if (this.contains(token) !== before) record(this, "toggle", true);
      return result;
    };
    restore.push(() => {
      proto.toggle = original;
    });
  }
  // Estilo: `setProperty`, `removeProperty`, `cssText` e CADA propriedade com
  // setter no prototipo (o `style.transform = ...` do React e dos motores).
  const styleProto = CSSStyleDeclaration.prototype;
  wrapMethod(styleProto, "setProperty", true);
  wrapMethod(styleProto, "removeProperty", true);
  for (const name of Object.getOwnPropertyNames(styleProto)) {
    if (name === "setProperty" || name === "removeProperty") continue;
    wrapSetter(styleProto, name, true);
  }

  return {
    get writes() {
      return writes;
    },
    get touched() {
      return touched;
    },
    get log() {
      return log;
    },
    reset() {
      writes = 0;
      touched.clear();
      log.length = 0;
    },
    pause() {
      active = false;
    },
    resume() {
      active = true;
    },
    restore() {
      for (const undo of restore.reverse()) undo();
      restore.length = 0;
    },
  };
}

/** O elemento que "possui" um no escrito: o proprio, o dono do texto, ou null. */
export function ownerElementOf(node, window) {
  if (node instanceof window.Element) return node;
  if (node instanceof window.Node) return node.parentElement ?? null;
  return null;
}
