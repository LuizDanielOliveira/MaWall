import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const src = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * O CUSTO DO ESTILO POR ELEMENTO (rodada 3 do Mac Intel, 04/10/2026).
 *
 * POR QUE EXISTE. No Mac Intel emulado (CPU 4x, Retina), trocar de tela
 * gastava 120-300 ms so recalculando estilo, ~60-100 us por elemento. O
 * Blink guarda cada regra num "balde" pelo composto da DIREITA do seletor
 * (id, classe, atributo, tag) e so tenta a regra nos elementos daquele
 * balde. Quando o composto da direita nao tem nada disso — `X :where(.a, .b)`,
 * `X ::selection`, `::view-transition-group(.x)`, uma lista com `:has()` que o
 * build embrulha em `:is(...)` —, a regra cai no balde UNIVERSAL e e tentada
 * em TODO elemento da tela a cada recalculo. Medido com "selector stats" e
 * com o recalculo inteiro (auditoria/desktop-mac-20261004-desempenho/
 * rodada3/B.md, ferramentas b-style.mjs e b-bucket.mjs):
 *   - tirar so as regras do balde universal corta ~50% do estilo da troca;
 *   - `::selection` casado com todo elemento DOBRAVA os estilos resolvidos
 *     (cada elemento ganhava um estilo de destaque proprio): 3.524 -> 1.827
 *     em Pedidos so com a regra na raiz, que o destaque herda desde o
 *     Chrome 134;
 *   - o reset `X *::before, X *::after` NAO pesava (medido: zero), por isso
 *     nao esta aqui.
 *
 * Este contrato segura o que foi reescrito (mesmo alvo, mesma
 * especificidade, estilo computado identico nas 6 telas principais):
 *  1. `::selection` so na raiz, na raiz V2 ou nos filhos diretos de uma raiz;
 *  2. `::view-transition-*` sempre a partir do `html`;
 *  3. `escopo :where(.a, .b)` nao volta (escreva `:where(escopo) .a`);
 *  4. as listas com `:has()` que o build embrulhava em `:is()` ficam
 *     separadas;
 *  5. o reset `X * { box-sizing }` nao volta (o `*` global de styles.css ja
 *     da o valor);
 *  6. e um TETO para o total de seletores do balde universal: so desce.
 */

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (path.endsWith(".css")) out.push(path);
  }
  return out;
}

/** Regras de estilo com o contexto de at-rule de cada uma (parser minimo). */
function rulesOf(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  const stack = [];
  let buffer = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "{") {
      const head = buffer.trim();
      buffer = "";
      if (head.startsWith("@")) {
        stack.push({ head });
      } else {
        let depth = 1;
        let j = i + 1;
        for (; j < text.length && depth > 0; j++) {
          if (text[j] === "{") depth++;
          else if (text[j] === "}") depth--;
        }
        const context = stack.map((s) => s.head).join(" ");
        if (!/@keyframes/.test(context)) rules.push({ selector: head, body: text.slice(i + 1, j - 1), context });
        i = j - 1;
      }
    } else if (char === "}") {
      stack.pop();
      buffer = "";
    } else if (char === ";" && buffer.trim().startsWith("@")) {
      buffer = "";
    } else {
      buffer += char;
    }
  }
  return rules;
}

/** Virgula/espaco de topo (fora de parenteses e colchetes). */
function splitTop(text, separators) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(" || char === "[") depth++;
    if (char === ")" || char === "]") depth--;
    if (depth === 0 && separators.includes(char)) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** O composto da direita de um seletor complexo. */
function subjectOf(selector) {
  const parts = splitTop(selector.replace(/\s*([>+~])\s*/g, " $1 "), [" "]).filter((p) => !/^[>+~]$/.test(p));
  return parts[parts.length - 1] ?? "";
}

/** Balde do Blink para um composto (o que fica fora de parenteses decide). */
function bucketOf(compound) {
  let flat = "";
  let depth = 0;
  for (const char of compound) {
    if (char === "(") depth++;
    if (depth === 0) flat += char;
    if (char === ")") depth--;
  }
  if (/#[\w-]/.test(flat)) return "id";
  if (/\.[\w-]/.test(flat)) return "class";
  if (/\[/.test(flat)) return "attr";
  if (/^[a-zA-Z][\w-]*/.test(flat)) return "tag";
  if (/::(placeholder|-webkit-[a-z-]*)/.test(flat) && !/::-webkit-scrollbar/.test(flat)) return "ua";
  if (/:(focus|focus-visible|link|any-link|-webkit-any-link|root|host)\b/.test(flat)) return "special";
  return "universal";
}

// Movimento reduzido, impressao e alto contraste: so valem para quem os pede.
const EXEMPT_CONTEXT = /prefers-reduced-motion|@media print|forced-colors/;

const sheets = walk(src).map((path) => ({
  path: relative(src, path).replaceAll("\\", "/"),
  rules: rulesOf(readFileSync(path, "utf8").replace(/\r\n/g, "\n")),
}));

function* selectors({ exempt = true } = {}) {
  for (const sheet of sheets) {
    for (const rule of sheet.rules) {
      if (exempt && EXEMPT_CONTEXT.test(rule.context)) continue;
      const list = splitTop(rule.selector, [","]);
      for (const selector of list) yield { sheet, rule, selector: selector.replace(/\s+/g, " "), list };
    }
  }
}

test("::selection so na raiz: o destaque herda, nao se resolve em todo elemento", () => {
  const offenders = [];
  for (const { sheet, selector } of selectors({ exempt: false })) {
    if (!/::selection/.test(selector)) continue;
    const subject = subjectOf(selector);
    const ok =
      /^(:root|html|\[data-ui-version="2"\])::selection$/.test(selector) ||
      // filhos diretos de uma raiz: `X > *::selection`
      /\S\s*>\s*\*?::selection$/.test(selector) ||
      bucketOf(subject) !== "universal";
    if (!ok) offenders.push(`${sheet.path}: ${selector}`);
  }
  assert.deepEqual(
    offenders,
    [],
    "`::selection` casado com todo elemento faz o Blink resolver um estilo de destaque por elemento; ponha a regra na raiz (o destaque herda desde o Chrome 134)",
  );
});

test("::view-transition-* nasce do html", () => {
  const offenders = [];
  for (const { sheet, selector } of selectors({ exempt: false })) {
    if (/::view-transition-/.test(selector) && !/^(html|:root)[^\s]*::view-transition-/.test(selector)) {
      offenders.push(`${sheet.path}: ${selector}`);
    }
  }
  assert.deepEqual(offenders, [], "sem o `html` na frente, a regra do pseudo-elemento da transicao e tentada em TODO elemento");
});

test("escopo :where(.a, .b) nao volta: :where(escopo) .a vai para o balde da classe", () => {
  const offenders = [];
  for (const { sheet, selector } of selectors()) {
    const subject = subjectOf(selector);
    const match = subject.match(/^:(where|is)\((.*)\)(::?[\w-]+(\(.*\))?)*$/);
    if (!match || subject === selector || bucketOf(subject) !== "universal") continue;
    const args = splitTop(match[2], [","]);
    // so a forma reescrevivel sem perda: todo argumento e um composto simples com classe
    const simple = args.every((arg) => !/[\s>+~]/.test(arg.replace(/\([^)]*\)/g, "")) && /^\.[\w-]/.test(arg));
    if (simple) offenders.push(`${sheet.path}: ${selector}`);
  }
  assert.deepEqual(offenders, [], "escreva `:where(.escopo) .a, :where(.escopo) .b` (mesma especificidade, balde da classe)");
});

/*
 * O build (lightningcss, alvo com navegador sem `:has`) embrulha numa
 * `:is(...)` a lista de seletores em que um deles tem `:has()` — para o
 * navegador antigo nao jogar a regra inteira fora. `:is()` de varios
 * argumentos cai no balde universal. As duas listas que viravam isso no
 * dist (KDS compacto e o cartao do caixa) ficaram uma regra por `:has()`.
 */
test("as listas com :has() que o build embrulhava ficam separadas", () => {
  const kds = readFileSync(join(src, "kds/kds.css"), "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(kds, /\.kds-fuse,\s*\.kds-focus-zone\.is-now\.is-compact \.kds-ticket-foot:not\(:has/, "o `:has` do KDS compacto voltou para a lista");
  const pay = readFileSync(join(src, "components/table-action/payment-panel.css"), "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(pay, /:has\(\.paypanel-cash\),\s*\.paypanel-register-card:has/, "os dois `:has` do cartao do caixa voltaram para a mesma lista");
});

// A pagina do estudio do salao (salon-studio.html) nao carrega styles.css:
// la o reset do proprio estudio e o unico.
const OWN_RESET = new Set(["components/floor-map/salon-studio.css"]);

test("o box-sizing dos elementos vem de um reset so (o * global de styles.css)", () => {
  const styles = readFileSync(join(src, "styles.css"), "utf8").replace(/\r\n/g, "\n");
  assert.match(styles, /\n\* \{\n {2}box-sizing: border-box;\n\}/, "o `* { box-sizing: border-box }` global e o reset de todos");
  const offenders = [];
  for (const { sheet, rule, selector } of selectors()) {
    if (OWN_RESET.has(sheet.path)) continue;
    if (/^\S.*\s\*$/.test(selector) && /^\s*box-sizing\s*:\s*border-box\s*;?\s*$/.test(rule.body)) offenders.push(`${sheet.path}: ${selector}`);
  }
  assert.deepEqual(offenders, [], "`X * { box-sizing: border-box }` repete o reset global e custa uma regra a mais em todo elemento");
});

/*
 * O TETO. Contado no fonte em 04/10/2026, depois da rodada 3 (eram 305 antes
 * dela; 172 depois). Ele so desce:
 * uma regra nova no balde universal tem de tirar outra, ou ser escrita com
 * classe/tag/atributo no composto da direita.
 */
const UNIVERSAL_CEILING = 172;

test("o total de seletores no balde universal nao sobe", () => {
  let total = 0;
  for (const { selector } of selectors()) if (bucketOf(subjectOf(selector)) === "universal") total++;
  assert.ok(total > 100, `contagem suspeita (${total}): o parser quebrou?`);
  assert.ok(
    total <= UNIVERSAL_CEILING,
    `${total} seletores no balde universal (teto ${UNIVERSAL_CEILING}): cada um e tentado em TODO elemento a cada recalculo de estilo`,
  );
});
