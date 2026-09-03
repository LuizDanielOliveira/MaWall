import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const center = read("../components/modifiers/ModifierGroupsCenter.tsx");
const ptBR = read("../i18n/locales/pt-BR.ts");
const enUS = read("../i18n/locales/en-US.ts");
const styles = read("../styles.css");

/**
 * O "86" DO COMPLEMENTO NA TELA (03/09/2026).
 *
 * DEFEITO REAL: acabou o bacon. O produto "X-Bacon" pausava certo — a tela do
 * cardapio tem o botao e a API escreve PAUSE_CATALOG_ITEM —, mas o complemento
 * "Adicionar bacon" continuava vendavel dentro de TODOS os outros lanches, e o
 * pedido entrava com um adicional que a cozinha nao tem. A unica saida era
 * republicar o cardapio inteiro, que exige confirmacao humana com
 * justificativa. A tela de complementos nao tinha por onde pausar: o unico
 * clique na opcao abria o formulario de edicao.
 */
test("a opcao tem um botao de pausar/retomar, separado do de editar", () => {
  assert.match(
    center,
    /className="modifier-option-pause"/,
    "sem o botao dedicado, pausar um complemento exige abrir o formulario",
  );
  // Botao dentro de botao nao existe em HTML: a celula virou um container e o
  // que abre o formulario ganhou classe propria.
  assert.match(center, /className="modifier-option-open"/);
  assert.match(styles, /\.modifier-option-cell/);
  assert.doesNotMatch(
    styles,
    /\.modifier-options-list > button\b/,
    "a regra antiga estilizava a celula como botao — ficaria orfa",
  );
});

test("o botao vira o isActive da opcao pela API (e nao so no estado local)", () => {
  const toggle = center.slice(
    center.indexOf("async function toggleModifier"),
    center.indexOf('return (\n    <section className="modifier-center">'),
  );
  assert.ok(toggle.length > 0, "toggleModifier precisa existir");
  assert.match(
    toggle,
    /api\.updateModifier\(\s*token,\s*group\.id,\s*modifier\.id,\s*\{\s*isActive: !modifier\.isActive,/,
    "e a escrita na API que enfileira PAUSE_CATALOG_OPTION no diario",
  );
});

test("o estado do botao chega ao leitor de tela, nao so ao olho", () => {
  assert.match(
    center,
    /aria-pressed=\{!modifier\.isActive\}/,
    "icone sozinho nao anuncia pausado/ativo",
  );
  assert.match(
    center,
    /className="ros-sr-only"[\s\S]{0,400}modifiers\.center\.(pause|resume)Option/,
    "o botao so tem icone: precisa de nome acessivel",
  );
});

test("os dois idiomas nomeiam a acao e o desfecho", () => {
  for (const [locale, source] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of [
      "pauseOption:",
      "resumeOption:",
      "optionPaused:",
      "optionResumed:",
    ]) {
      assert.ok(
        source.includes(key),
        `${locale} sem a chave ${key} mostraria o identificador cru na tela`,
      );
    }
  }
});
