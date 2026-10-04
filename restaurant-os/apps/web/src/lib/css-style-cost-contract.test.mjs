import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const src = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * O CUSTO DO ESTILO POR ELEMENTO (rodada 3 do Mac Intel, 04/10/2026).
 *
 * POR QUE EXISTE. Medido no Mac Intel emulado (CPU 4x, Retina), a troca de
 * tela gastava 140-200 ms so recalculando estilo, ~100 us por elemento novo.
 * O maior multiplicador nao era seletor lento: era o reset
 * `X *::before, X *::after { box-sizing: border-box }`. Uma regra de
 * pseudo-elemento que casa com TODO elemento marca todos como "tem estilo de
 * ::before e ::after", e o Blink entao resolve o estilo dos dois
 * pseudo-elementos de cada elemento — mais duas cascatas inteiras por
 * elemento — so para descobrir que `content` e `none` e jogar fora. Medida e
 * receita em auditoria/desktop-mac-20261004-desempenho/rodada3/B.md.
 *
 * O QUE FICOU NO LUGAR. O box-sizing do pseudo-elemento mora AGORA na propria
 * regra que o cria (a que declara `content`). O estilo computado e identico
 * (provado com a diferenca de estilo computado das 6 telas principais), e so
 * os pseudo-elementos que existem pagam por ele.
 *
 * Este contrato segura as duas metades:
 *  1. nenhum seletor fora de `prefers-reduced-motion`/`print` termina em
 *     pseudo-elemento sobre composto universal (`X *::before`, `X ::after`);
 *  2. toda regra que cria ::before/::after (content diferente de none/normal)
 *     declara `box-sizing: border-box`, como o reset antigo garantia.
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
        stack.push({ type: "at", head });
      } else {
        // corpo da regra ate a chave que fecha (sem aninhamento de regra)
        let depth = 1;
        let j = i + 1;
        for (; j < text.length && depth > 0; j++) {
          if (text[j] === "{") depth++;
          else if (text[j] === "}") depth--;
        }
        const body = text.slice(i + 1, j - 1);
        const context = stack.map((s) => s.head).join(" ");
        if (!/@keyframes/.test(context)) rules.push({ selector: head, body, context });
        i = j - 1;
      }
    } else if (char === "}") {
      stack.pop();
      buffer = "";
    } else if (char === ";" && stack.length && !buffer.includes("{")) {
      // @import/@layer a; e similares
      if (buffer.trim().startsWith("@")) buffer = "";
      else buffer += char;
    } else {
      buffer += char;
    }
  }
  return rules;
}

/** Virgula de topo (fora de parenteses e colchetes). */
function selectorsOf(group) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of group) {
    if (char === "(" || char === "[") depth++;
    if (char === ")" || char === "]") depth--;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else current += char;
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
}

const PSEUDO = /::?(before|after)\s*$/;
// Composto universal antes do pseudo: "*::before", " ::after", ">::before".
const UNIVERSAL_PSEUDO = /(^|[\s>+~])\*?::?(before|after)\s*$/;
const EXEMPT_CONTEXT = /prefers-reduced-motion|@media print|forced-colors/;

const sheets = walk(src).map((path) => ({
  path: relative(src, path).replaceAll("\\", "/"),
  rules: rulesOf(readFileSync(path, "utf8")),
}));

test("nenhum reset de pseudo-elemento casa com todo elemento", () => {
  const offenders = [];
  for (const sheet of sheets) {
    for (const rule of sheet.rules) {
      if (EXEMPT_CONTEXT.test(rule.context)) continue;
      for (const selector of selectorsOf(rule.selector)) {
        if (UNIVERSAL_PSEUDO.test(selector)) offenders.push(`${sheet.path}: ${selector}`);
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "pseudo-elemento sobre composto universal faz TODO elemento resolver o estilo de ::before/::after; ponha o box-sizing na regra que cria o pseudo-elemento",
  );
});

test("toda regra que cria ::before/::after declara box-sizing", () => {
  const missing = [];
  let checked = 0;
  for (const sheet of sheets) {
    for (const rule of sheet.rules) {
      const selectors = selectorsOf(rule.selector);
      if (!selectors.some((s) => PSEUDO.test(s))) continue;
      const content = rule.body.match(/(?:^|;)\s*content\s*:\s*([^;]+)/);
      if (!content || /^(none|normal)\s*(!important)?$/i.test(content[1].trim())) continue;
      checked++;
      if (!/(?:^|;)\s*box-sizing\s*:/.test(rule.body)) missing.push(`${sheet.path}: ${rule.selector.replace(/\s+/g, " ").slice(0, 120)}`);
    }
  }
  assert.ok(checked > 100, `poucas regras de pseudo-elemento encontradas (${checked}): o parser quebrou?`);
  assert.deepEqual(
    missing,
    [],
    "o reset universal de ::before/::after saiu: a regra que cria o pseudo-elemento declara `box-sizing: border-box`",
  );
});
