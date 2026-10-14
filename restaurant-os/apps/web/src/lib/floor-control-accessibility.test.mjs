import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const [view, stylesheet, appShell] = await Promise.all([
  readFile(
    new URL("../components/floor-map/SalonView.tsx", import.meta.url),
    "utf8",
  ),
  readFile(new URL("../features/floor/floor-v2.css", import.meta.url), "utf8"),
  readFile(
    new URL("../components/layout/AppShell.tsx", import.meta.url),
    "utf8",
  ),
]);

test("floor radar selectors expose a roving radio-group contract", () => {
  assert.match(view, /role="radiogroup"/);
  assert.match(view, /aria-label=\{t\("floor\.controls\.layerAria"\)\}/);
  assert.match(view, /role="radio"/);
  assert.match(view, /aria-checked=\{viewMode === "operation"\}/);
  assert.match(view, /tabIndex=\{viewMode === "operation" \? 0 : -1\}/);
  assert.match(view, /handleViewModeKeyDown/);
  assert.match(view, /handleHeatModeKeyDown/);
  assert.match(view, /key === "Home"/);
  assert.match(view, /key === "End"/);
});

test("floor controls keep a 44px mobile and coarse-pointer target floor", () => {
  assert.match(stylesheet, /@media \(pointer: coarse\), \(max-width: 820px\)/);
  assert.match(stylesheet, /\.salon-context-open/);
  assert.match(stylesheet, /\.salon-action-buttons button/);
  assert.match(stylesheet, /min-block-size: 44px;/);
  assert.match(stylesheet, /min-inline-size: 44px;/);
});

test("floor search is an on-demand keyboard locator, not a permanent overlay", () => {
  assert.doesNotMatch(view, /className="salon-search-float"/);
  assert.match(view, /event\.key\.toLowerCase\(\) === "k"/);
  assert.match(view, /event\.key !== "\/"/);
  assert.match(view, /role="combobox"/);
  assert.match(view, /aria-activedescendant=/);
  assert.match(view, /role="listbox"/);
  assert.match(
    view,
    /locateTable\(locatorResults\[locatorActiveIndex\]\.table\.id\)/,
  );
});

test("floor locator owns its shortcuts without opening the global palette", () => {
  const shortcutEffect = appShell.match(
    /const openCommand = \(event: KeyboardEvent\) => \{([\s\S]*?)\n\s*\};\s*window\.addEventListener\("keydown", openCommand\);\s*return \(\) => window\.removeEventListener\("keydown", openCommand\);\s*\},\s*\[([^\]]*)\]\);/,
  );
  assert.ok(shortcutEffect, "missing global shortcut effect and cleanup");
  const [, handler, dependencies] = shortcutEffect;
  const floorGuard = handler.search(/if \(activeSection === "floor"\) return;/);
  assert.ok(
    floorGuard >= 0 && floorGuard < handler.indexOf("openPalette()"),
    "floor must yield the shortcuts before any global palette opening",
  );
  const dependencyNames = dependencies.split(",").map((name) => name.trim());
  for (const dependency of ["activeSection", "openPalette", "menuPanelBlocked"]) {
    assert.ok(
      dependencyNames.includes(dependency),
      "global shortcut effect must observe " + dependency,
    );
  }
  assert.match(view, /stopImmediatePropagation\(\)/);
});

/*
 * O localizador é ancorado numa BORDA do backdrop, então o recuo daquela borda e
 * o teto do modal disputam a mesma altura de janela: se as duas contas saírem de
 * fontes diferentes, elas se somam e o modal termina fora da dobra. O gate de
 * navegador flagra isso só no viewport "short" (1280x640); aqui a aritmética é
 * refeita para toda altura que o gate emula, para a regressão aparecer sem
 * precisar subir o Chromium.
 */
const GATE_VIEWPORT_HEIGHTS = [640, 768, 800, 844, 900, 920, 932, 1024];

function splitTopLevel(input, separator) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of input) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === separator && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}

// Avaliador estreito de propósito: entende só o que estas regras usam e explode
// em qualquer outra construção, para uma reescrita não passar despercebida.
function evaluateCssLength(expression, viewportHeight, variables) {
  const input = expression.trim();
  const functional = /^(min|max|calc)\(([\s\S]*)\)$/.exec(input);
  if (functional) {
    const [, name, body] = functional;
    if (name === "calc") {
      const terms = splitTopLevel(body, "-").map((term) =>
        evaluateCssLength(term, viewportHeight, variables),
      );
      return terms.slice(1).reduce((total, term) => total - term, terms[0]);
    }
    const operands = splitTopLevel(body, ",").map((operand) =>
      evaluateCssLength(operand, viewportHeight, variables),
    );
    return name === "min" ? Math.min(...operands) : Math.max(...operands);
  }
  const variable = /^var\((--[a-z0-9-]+)\)$/.exec(input);
  if (variable) {
    const declared = variables[variable[1]];
    assert.ok(declared, `variável CSS não declarada: ${variable[1]}`);
    return evaluateCssLength(declared, viewportHeight, variables);
  }
  const literal = /^(\d+(?:\.\d+)?)(px|vh|dvh)$/.exec(input);
  assert.ok(literal, `expressão CSS não suportada pelo contrato: ${input}`);
  const value = Number(literal[1]);
  return literal[2] === "px" ? value : (value / 100) * viewportHeight;
}

function ruleBlocks(selector) {
  return [
    ...stylesheet.matchAll(
      new RegExp(`(?:^|\\n)\\s*${selector}\\s*\\{([^}]*)\\}`, "g"),
    ),
  ].map((match) => match[1]);
}

function declaration(block, property) {
  const match = new RegExp(`(?:^|\\n)\\s*${property}:\\s*([^;]+);`).exec(block);
  assert.ok(match, `declaração ausente: ${property}`);
  return match[1];
}

test("floor locator fits every gate viewport height, anchor plus ceiling", () => {
  const [backdrop, mobileBackdrop] = ruleBlocks("\\.salon-locator-backdrop");
  const [modal, mobileModal] = ruleBlocks("\\.salon-locator");
  assert.ok(backdrop && mobileBackdrop && modal && mobileModal);

  // O recuo precisa ser CONSUMIDO das variáveis, senão padding e teto voltam a
  // divergir sem que este contrato perceba.
  assert.match(
    declaration(backdrop, "padding"),
    /var\(--salon-locator-inset-top\)[\s\S]*var\(--salon-locator-inset-bottom\)/,
  );
  assert.match(declaration(backdrop, "place-items"), /start center/);
  assert.match(declaration(mobileBackdrop, "place-items"), /end center/);

  for (const [block, ceiling, anchoredInset] of [
    [backdrop, modal, "--salon-locator-inset-top"],
    [mobileBackdrop, mobileModal, "--salon-locator-inset-bottom"],
  ]) {
    const variables = {
      "--salon-locator-inset-top": declaration(
        block,
        "--salon-locator-inset-top",
      ),
      "--salon-locator-inset-bottom": declaration(
        block,
        "--salon-locator-inset-bottom",
      ),
    };
    const maxHeight = declaration(ceiling, "max-height");
    for (const viewportHeight of GATE_VIEWPORT_HEIGHTS) {
      const inset = evaluateCssLength(
        variables[anchoredInset],
        viewportHeight,
        variables,
      );
      const height = evaluateCssLength(maxHeight, viewportHeight, variables);
      assert.ok(
        inset + height <= viewportHeight,
        `localizador vaza ${(inset + height - viewportHeight).toFixed(1)}px em uma janela de ${viewportHeight}px`,
      );
      // Encolher até sumir também seria "contido": o modal ainda precisa caber
      // cabeçalho, campo, rodapé e alguns resultados roláveis.
      assert.ok(
        height >= 360,
        `localizador ficou inutilizável (${height.toFixed(1)}px) em ${viewportHeight}px`,
      );
    }
  }
});

test("floor theme exposes semantic map and operational-status tokens", () => {
  for (const token of [
    "--map-page-bg",
    "--map-shell-bg",
    "--map-viewport-bg",
    "--map-floor-bg",
    "--map-zone-bg",
    "--map-wall",
    "--map-divider",
    "--map-object-bg",
    "--map-border",
    "--map-text-primary",
    "--map-text-secondary",
    "--map-selection",
    "--map-focus-ring",
    "--status-free",
    "--status-occupied",
    "--status-waiting",
    "--status-production",
    "--status-payment",
    "--status-cleaning",
    "--status-attention",
  ]) {
    assert.match(stylesheet, new RegExp(`${token.replaceAll("-", "\\-")}:`));
  }
  assert.match(
    stylesheet,
    /\.salon-live-loading[\s\S]*background:\s*var\(--map-viewport-bg\)/,
  );
});
