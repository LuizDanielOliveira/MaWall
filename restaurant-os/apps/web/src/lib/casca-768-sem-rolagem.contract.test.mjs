import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * A CASCA A 768 PX NAO ROLA PARA QUEM TEM O PAINEL FOCADO NO PAPEL (Integrar,
 * 16/11/2026, J2 e X-R2-2 na conta local).
 *
 * A Tela de Tudo a 768 x 1024 (tablet em retrato, tamanho da espec. 8) rolava
 * 68 px para a Caixa da Tela de Tudo e para a Cozinha, e nao para o gerente.
 * Medido no Chromium: `.app-shell.is-role-focused` ganha `padding-bottom: 68px`
 * ate 768 px (styles.css, a vaga da barra de baixo da navegacao antiga). Na
 * navegacao v3 a barra de baixo so existe ate 760 px (operations-shell-v2.css:
 * ela vira coluna unica e a `.app-main` guarda a vaga dela); de 761 a 768 o
 * trilho fica a esquerda e a vaga de 68 px sobra no fim da pagina: a casca
 * mede 1092 px numa janela de 1024. A Tela de Tudo encolhe para caber, mas a
 * pagina rola mesmo assim.
 *
 * CSS nao se mede sem navegador: este contrato amarra a premissa (o recuo
 * antigo e o limiar REAL da barra da v3, lidos dos arquivos) e exige que a v3
 * zere esse recuo onde o trilho existe. A prova de tela e o J2 e o X-R2-2 do
 * roteiro (services/api/test/ready-clock/cenarios-tela.cjs).
 */

const here = dirname(fileURLToPath(import.meta.url));
const legacyCss = readFileSync(join(here, "..", "styles.css"), "utf8");
const shellCss = readFileSync(join(here, "..", "features", "shell", "operations-shell-v2.css"), "utf8");

/** Blocos de estilo com o @ que os envolve: `{ at, selector, body }`. */
function cssRules(source) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const walk = (text, at) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i);
      if (open < 0) break;
      const head = text.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === "{") depth += 1;
        else if (text[j] === "}") depth -= 1;
        j += 1;
      }
      const body = text.slice(open + 1, j - 1);
      if (head.startsWith("@")) walk(body, head.replace(/\s+/g, " "));
      else out.push({ at, selector: head.replace(/\s+/g, " "), body });
      i = j;
    }
  };
  walk(css, null);
  return out;
}

function declares(rule, property, value) {
  return rule.body
    .split(";")
    .map((line) => line.trim().replace(/\s+/g, " "))
    .some((line) => line === `${property}: ${value}`);
}

const selectorsOf = (rule) => rule.selector.split(",").map((part) => part.trim());

/** `@media (max-width: Npx)` -> N; outra forma -> null. */
function maxWidthOf(at) {
  const match = /^@media \(max-width: (\d+)px\)$/.exec(at ?? "");
  return match ? Number(match[1]) : null;
}

/** O limiar em que a barra de baixo da v3 aparece (a `.app-main` guarda a vaga dela). */
function v3BottomBarUpTo() {
  const rules = cssRules(shellCss).filter(
    (rule) =>
      selectorsOf(rule).includes(".ros-nav-v3 .app-main") &&
      /(^|;)\s*padding-bottom\s*:\s*calc\(72px/.test(rule.body) &&
      maxWidthOf(rule.at) !== null,
  );
  assert.equal(rules.length, 1, "a barra de baixo da v3 guarda a vaga num lugar so");
  return maxWidthOf(rules[0].at);
}

test("premissa: a casca focada no papel ganha a vaga antiga de 68 px ate 768 px", () => {
  const legacy = cssRules(legacyCss).filter(
    (rule) =>
      selectorsOf(rule).includes(".app-shell.is-role-focused") &&
      declares(rule, "padding-bottom", "68px"),
  );
  const widths = legacy.map((rule) => maxWidthOf(rule.at));
  assert.ok(widths.includes(768), `a vaga antiga chega a 768 px: ${JSON.stringify(widths)}`);
  assert.ok(v3BottomBarUpTo() < 768, "a barra de baixo da v3 nao existe a 768 px (o trilho fica a esquerda)");
});

test("na v3, onde o trilho existe ate 768 px, a casca focada no papel nao guarda a vaga de 68 px", () => {
  const upTo = v3BottomBarUpTo();
  const zero = cssRules(shellCss).filter((rule) =>
    selectorsOf(rule).some(
      (selector) =>
        selector.includes(".ros-nav-v3") &&
        selector.includes(".is-role-focused") &&
        !/\s/.test(selector.replace(/\[[^\]]*\]/g, "")),
    ) && declares(rule, "padding-bottom", "0"),
  );
  assert.ok(zero.length > 0, "a casca v3 focada no papel zera o recuo de baixo (padding-bottom: 0)");
  const range = /^@media \(min-width: (\d+)px\) and \(max-width: (\d+)px\)$/.exec(zero[0].at ?? "");
  assert.ok(range, `o zero vale so onde o trilho existe; hoje: ${zero[0].at ?? "(sempre)"}`);
  assert.equal(Number(range[1]), upTo + 1, "comeca logo acima da barra de baixo da v3");
  assert.ok(Number(range[2]) >= 768, "cobre o tablet em retrato (768 px)");
});
