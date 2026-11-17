import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * T-9 (cacada de 16/11/2026): Configuracoes > Producao a 1440 x 900, tarefa
 * "Pronto do pedido".
 *
 * - O aviso "Nada avisa o cliente, o iFood ou a 99Food..." caia numa celula
 *   da grade de 2 colunas do editor (`.skit-editor .gbr-task`) e esticava ate
 *   a altura do campo ao lado: uma caixa azul alta e vazia.
 * - A cena (Entrou -> Deve estar pronto -> Prazo da loja) sumia em todo
 *   >= 768 px, mas a previa ao lado (o "Efeito dos ajustes" da casa) so existe
 *   com o conteiner `skit` acima de 87rem (`usePreviewDock`, kit-dom.ts, e a
 *   regra do kit em settings-page.css). Entre 768 px e esse limiar a cena so
 *   aparecia atras do "Ver como aparece".
 *
 * CSS nao se mede sem navegador: este contrato amarra a regra da cena ao
 * limiar REAL do kit (lido do settings-page.css, nunca copiado aqui) e o aviso
 * a linha inteira da grade. A prova de tela e o caso X-T-9 do roteiro
 * (services/api/test/ready-clock/cenarios-tela.cjs).
 */

const here = dirname(fileURLToPath(import.meta.url));
const settingsDir = join(here, "..", "components", "settings");
const kitCss = readFileSync(join(settingsDir, "kit", "settings-page.css"), "utf8");
const readyCss = readFileSync(
  join(settingsDir, "branch-tabs", "branch-scenarios.css"),
  "utf8",
);
const foundationsCss = readFileSync(
  join(here, "..", "design-system", "v2", "foundations.css"),
  "utf8",
);

/** Blocos de primeiro nivel: `{ at: "@container skit (...)" | null, selector, body }`. */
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

function selectorsOf(rule) {
  return rule.selector.split(",").map((part) => part.trim());
}

/** O limiar (em rem) em que o kit esconde a previa ao lado. */
function kitDockThreshold() {
  const hides = cssRules(kitCss).filter(
    (rule) =>
      selectorsOf(rule).includes(".skit-page-preview") &&
      declares(rule, "display", "none"),
  );
  assert.equal(hides.length, 1, "o kit esconde a previa ao lado num lugar so");
  const match = /^@container skit \(max-width: ([\d.]+)rem\)$/.exec(hides[0].at ?? "");
  assert.ok(match, `a previa ao lado sai por conteiner skit: ${hides[0].at}`);
  return Number(match[1]);
}

test("a cena do Pronto do pedido some da pagina so onde a previa ao lado existe", () => {
  const dock = kitDockThreshold();
  const hides = cssRules(readyCss).filter(
    (rule) =>
      selectorsOf(rule).some((selector) => /(^|\s|>)\.gbr-ready-scene$/.test(selector)) &&
      declares(rule, "display", "none"),
  );
  assert.equal(
    hides.length,
    1,
    `a cena some num lugar so: ${hides.map((rule) => rule.at ?? "(sempre)").join(" | ")}`,
  );
  const match = /^@container skit \(min-width: ([\d.]+)rem\)$/.exec(hides[0].at ?? "");
  assert.ok(
    match,
    `a cena so some com a previa ao lado (conteiner skit acima de ${dock}rem); hoje: ${hides[0].at ?? "(sempre)"}`,
  );
  const from = Number(match[1]);
  assert.ok(
    from > dock && from - dock <= 0.01,
    `o limiar da cena (${from}rem) e o complemento do kit (${dock}rem)`,
  );
});

test("o aviso do Pronto do pedido ocupa a linha inteira da grade e nao estica", () => {
  const rules = cssRules(readyCss).filter((rule) => rule.at === null);
  const grid = cssRules(kitCss).find(
    (rule) => rule.at === null && rule.selector === ".skit-editor .gbr-task",
  );
  assert.ok(grid, "o editor do kit tem a grade da tarefa");
  assert.ok(
    declares(grid, "grid-template-columns", "repeat(2, minmax(0, 1fr))"),
    "a grade da tarefa tem 2 colunas no desktop",
  );
  for (const name of ["gbr-ready-callout", "gbr-ready-scene"]) {
    const spans = rules.some(
      (rule) =>
        selectorsOf(rule).some((selector) => new RegExp(`(^|\\s|>)\\.${name}$`).test(selector)) &&
        declares(rule, "grid-column", "1 / -1"),
    );
    assert.ok(spans, `.${name} ocupa as 2 colunas (grid-column: 1 / -1)`);
  }
});

/*
 * Integrar (16/11/2026, X-T-9 na conta local a 1440 e 1920): com a linha
 * inteira da grade, o aviso (um <p>) media 495 px numa grade de 1066 px. O UI
 * v2 limita TODO paragrafo ao teto de leitura (`[data-ui-version="2"] p`,
 * `max-inline-size`, em foundations.css). O aviso azul e uma caixa, nao prosa:
 * ele precisa sair desse teto para ocupar a linha que a grade ja lhe da.
 */
test("o aviso do Pronto do pedido sai do teto de leitura do paragrafo e ocupa a linha", () => {
  const cap = cssRules(foundationsCss).find(
    (rule) =>
      selectorsOf(rule).includes('[data-ui-version="2"] p') &&
      /(^|;)\s*max-inline-size\s*:/.test(rule.body),
  );
  assert.ok(cap, "o UI v2 limita o paragrafo ao teto de leitura (premissa do conserto)");
  const lifts = cssRules(readyCss).some(
    (rule) =>
      rule.at === null &&
      selectorsOf(rule).some((selector) => /(^|\s|>)\.gbr-ready-callout$/.test(selector)) &&
      declares(rule, "max-inline-size", "none"),
  );
  assert.ok(lifts, ".gbr-ready-callout tira o teto de leitura (max-inline-size: none)");
});
