import { JSDOM } from "jsdom";

/**
 * UMA CASCATA DE CSS PEQUENA, PARA PROPRIEDADES HERDADAS (29/09/2026, V2-P11).
 *
 * O jsdom nao faz cascata por especificidade nem heranca de `cursor` e
 * `pointer-events`. As provas de V2-P11 precisam das duas para CONTAR quantos
 * elementos o navegador recalcula por HERANCA quando uma classe muda (o
 * `leaflet-dragging` do Leaflet no `body`): um elemento e recalculado quando
 * o valor herdado do pai muda. Aqui:
 *  - as folhas sao lidas pelo CSSOM do jsdom (regras de topo; `@media` e o
 *    resto ficam de fora — nenhuma delas mexe em cursor no desktop);
 *  - seletores com pseudo-elemento sao ignorados (estilizam o `::before`, nao
 *    o elemento); os demais casam por `element.matches`;
 *  - vence `!important`, depois a especificidade (`:is`/`:not` contam o
 *    argumento mais especifico, `:where` conta zero), depois a ordem;
 *  - sem regra (ou `inherit`), o valor e o do pai; na raiz, `initial`.
 *
 * E um modelo — nao o motor de estilo do Chromium —, mas conta a mesma coisa
 * que a invalidacao dele: quem herda um valor que mudou. So para teste.
 */
export function parseRules(cssTexts, properties) {
  const rules = [];
  let order = 0;
  for (const cssText of cssTexts) {
    const dom = new JSDOM("<!doctype html>");
    const style = dom.window.document.createElement("style");
    style.textContent = cssText;
    dom.window.document.head.append(style);
    const sheet = style.sheet;
    for (const rule of sheet?.cssRules ?? []) {
      order += 1;
      if (!rule.selectorText || !rule.style) continue;
      const declarations = {};
      for (const property of properties) {
        const value = rule.style.getPropertyValue(property);
        if (value)
          declarations[property] = {
            value: value.trim(),
            important: rule.style.getPropertyPriority(property) === "important",
          };
      }
      if (Object.keys(declarations).length === 0) continue;
      const selectors = splitTopLevel(rule.selectorText).filter(
        (selector) => !selector.includes("::"),
      );
      if (selectors.length > 0) rules.push({ selectors, declarations, order });
    }
    dom.window.close();
  }
  return rules;
}

function splitTopLevel(text) {
  const out = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(" || char === "[") depth += 1;
    if (char === ")" || char === "]") depth -= 1;
    if (char === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else current += char;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** Especificidade [ids, classes/atributos/pseudo-classes, tipos]. */
export function specificity(selector) {
  let ids = 0;
  let classes = 0;
  let types = 0;
  let rest = selector;
  // Pseudo-classes funcionais: :where = 0; :is/:not/:has = o argumento mais
  // especifico.
  const functional = /:(where|is|not|has|matches)\(/;
  let match;
  while ((match = functional.exec(rest))) {
    const start = match.index;
    let depth = 0;
    let end = start + match[0].length - 1;
    for (; end < rest.length; end += 1) {
      if (rest[end] === "(") depth += 1;
      if (rest[end] === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const inner = rest.slice(start + match[0].length, end);
    if (match[1] !== "where") {
      const best = splitTopLevel(inner)
        .map(specificity)
        .sort((a, b) => compare(b, a))[0] ?? [0, 0, 0];
      ids += best[0];
      classes += best[1];
      types += best[2];
    }
    rest = `${rest.slice(0, start)} ${rest.slice(end + 1)}`;
  }
  rest = rest.replace(/\[[^\]]*\]/g, () => {
    classes += 1;
    return " ";
  });
  for (const token of rest.match(
    /#[\w-]+|\.[\w-]+|:[\w-]+|(^|[\s>+~])[a-zA-Z][\w-]*/g,
  ) ?? []) {
    if (token.startsWith("#")) ids += 1;
    else if (token.startsWith(".") || token.startsWith(":")) classes += 1;
    else types += 1;
  }
  return [ids, classes, types];
}

function compare(a, b) {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/**
 * Valores computados de `property` (herdada) para `elements`, na ordem do
 * documento (pai antes do filho). `initial` na raiz.
 */
export function computeInherited(rules, elements, property, initial) {
  const computed = new Map();
  const matchCache = new Map();
  for (const element of elements) {
    let winner = null;
    for (const rule of rules) {
      const declaration = rule.declarations[property];
      if (!declaration) continue;
      let best = null;
      for (const selector of rule.selectors) {
        let key = matchCache.get(selector);
        if (!key) {
          // As classes do composto mais a direita: sem elas no elemento, o
          // seletor nao casa (poupa o `matches` na maioria das regras).
          const subject = selector.split(/[\s>+~]+/).pop() ?? "";
          key = {
            spec: specificity(selector),
            classes: (
              subject.replace(/:[\w-]+\([^)]*\)/g, "").match(/\.[\w-]+/g) ?? []
            ).map((name) => name.slice(1)),
          };
          matchCache.set(selector, key);
        }
        if (key.classes.some((name) => !element.classList?.contains(name)))
          continue;
        let matches = false;
        try {
          matches = element.matches(selector);
        } catch {
          matches = false;
        }
        if (matches && (!best || compare(key.spec, best) > 0)) best = key.spec;
      }
      if (!best) continue;
      const candidate = { ...declaration, spec: best, order: rule.order };
      if (
        !winner ||
        (candidate.important && !winner.important) ||
        (candidate.important === winner.important &&
          (compare(candidate.spec, winner.spec) > 0 ||
            (compare(candidate.spec, winner.spec) === 0 &&
              candidate.order > winner.order)))
      )
        winner = candidate;
    }
    const parentValue = element.parentElement
      ? (computed.get(element.parentElement) ?? initial)
      : initial;
    // Atributo de apresentacao do SVG (o Leaflet escreve
    // `pointer-events="none"` na raiz da camada de linhas): vale como regra de
    // especificidade zero, abaixo de qualquer seletor.
    const presentation =
      element.namespaceURI === "http://www.w3.org/2000/svg"
        ? element.getAttribute(property)
        : null;
    const value = winner?.value ?? presentation ?? "inherit";
    computed.set(element, value === "inherit" ? parentValue : value);
  }
  return computed;
}
