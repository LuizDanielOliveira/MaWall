import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  hslToRgb,
  nodeBodyColor,
  parseColor,
  rgbToHs,
  withAlpha,
} from "../features/platform/canvas-palette.ts";

/**
 * O RESOLVEDOR DA PALETA DO CANVAS.
 *
 * Ele existe porque a cena vivia com dezoito cores cravadas no TSX e ficava de
 * fora de toda troca de identidade. Trazer a paleta para a folha resolveu isso e
 * criou tres pontos novos onde da para errar CALADO — que e o que este contrato
 * cobre:
 *
 *  1. `getComputedStyle` de uma custom property devolve o TEXTO DECLARADO, nao
 *     uma forma canonica. Um parser que so aceitasse `rgb()` (o que o navegador
 *     devolve para propriedades comuns) receberia `#55d39a` e falharia — e a
 *     falha nao estoura: ela cai no fallback e a cena fica presa numa paleta que
 *     ninguem declarou.
 *  2. O corpo do no varia a LUMINOSIDADE por quadro. Isso exigia guardar matiz
 *     e saturacao; um round-trip errado ali muda a cor do grafo inteiro sem
 *     nenhum erro no console.
 *  3. A cirurgia de string `hsl(` -> `hsla(` que existia antes so funcionava
 *     porque os valores eram literais em hsl. Com a cor vindo da folha em
 *     qualquer notacao, o alfa precisa ser explicito.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

const css = read("../pages/platform-accounts.css");
const page = read("../pages/PlatformActivityPage.tsx");
const universe = read("../pages/PlatformUniverse.tsx");
const module = read("../features/platform/canvas-palette.ts");

test("o parser aceita as tres notacoes que uma custom property pode carregar", () => {
  assert.deepEqual(parseColor("#55d39a"), { r: 85, g: 211, b: 154 });
  assert.deepEqual(parseColor("  #fff  "), { r: 255, g: 255, b: 255 });
  assert.deepEqual(parseColor("rgb(12, 17, 31)"), { r: 12, g: 17, b: 31 });
  assert.deepEqual(parseColor("rgba(12, 17, 31, 0.72)"), {
    r: 12,
    g: 17,
    b: 31,
  });
  // hsl com virgula e sem, que e como as duas geracoes de CSS escrevem.
  assert.deepEqual(
    parseColor("hsl(151 58% 48%)"),
    parseColor("hsl(151,58%,48%)"),
  );
  // Texto vazio e lixo devolvem null para que o chamador caia no fallback em
  // vez de pintar preto.
  assert.equal(parseColor(""), null);
  assert.equal(parseColor("   "), null);
  assert.equal(parseColor("var(--pu-grid)"), null);
});

test("matiz e saturacao sobrevivem ao ida e volta — o grafo depende disso", () => {
  for (const hex of ["#55d39a", "#e9b750", "#f36a67", "#3c8560", "#6ea0d8"]) {
    const rgb = parseColor(hex);
    const { h, s } = rgbToHs(rgb);
    // Reconstruir com a luminosidade ORIGINAL tem de devolver a mesma cor.
    const l =
      (Math.max(rgb.r, rgb.g, rgb.b) + Math.min(rgb.r, rgb.g, rgb.b)) / 510;
    const back = hslToRgb(h, s, l);
    for (const channel of ["r", "g", "b"]) {
      assert.ok(
        Math.abs(back[channel] - rgb[channel]) <= 1,
        `${hex}: canal ${channel} voltou ${back[channel]} em vez de ${rgb[channel]}`,
      );
    }
  }
  // Cinza puro nao tem matiz; devolver NaN aqui pintaria o no de transparente.
  assert.deepEqual(rgbToHs({ r: 128, g: 128, b: 128 }), { h: 0, s: 0 });
});

test("o alfa e explicito, e a luminosidade viva continua variando", () => {
  assert.equal(
    withAlpha({ r: 129, g: 195, b: 158 }, 0.15),
    "rgba(129, 195, 158, 0.15)",
  );
  const hs = rgbToHs(parseColor("#3c8560"));
  // Dois quadros com luminosidades diferentes precisam dar cores diferentes —
  // era esse o efeito de "no aceso" que a cirurgia de string produzia.
  assert.notEqual(nodeBodyColor(hs, 30), nodeBodyColor(hs, 60));
  assert.match(nodeBodyColor(hs, 38), /^rgb\(\d+, \d+, \d+\)$/);
});

test("todo token que o resolvedor le existe declarado na folha", () => {
  const wanted = [
    ...new Set(
      [...module.matchAll(/readToken\(styles, "(--pu-[\w-]+)"\)/g)].map(
        (m) => m[1],
      ),
    ),
  ];
  assert.ok(wanted.length >= 14, "o resolvedor encolheu sem aviso");
  for (const token of wanted) {
    assert.ok(
      new RegExp(`^\\s*${token}:`, "m").test(css),
      `${token} e lido pelo canvas e nao existe em platform-accounts.css: a cena cairia no fallback calado`,
    );
  }
});

test("the activity page loads the universe lazily without a permanent canvas loop", () => {
  assert.match(
    page,
    /retryableLazyComponent\(\s*\(\)\s*=>\s*import\("\.\/PlatformUniverse"\)/,
  );
  assert.doesNotMatch(
    page,
    /getComputedStyle|requestAnimationFrame|readCanvasPalette/,
  );
  assert.match(universe, /frameloop="demand"/);
});

test("a releitura cobre os TRES caminhos de troca de tema", () => {
  // 1 e 2: escolha explicita, que `theme.ts` estampa no <html>.
  assert.match(module, /attributeFilter: \["data-theme"\]/);
  // 3: preferencia "system" antes do carimbo — sem isto a cena ficaria presa
  // na paleta do primeiro quadro num contexto sem `initTheme`.
  assert.match(module, /matchMedia\("\(prefers-color-scheme: dark\)"\)/);
  // E os dois assinantes saem juntos: observer pendurado vaza a cada remontagem.
  assert.match(module, /observer\.disconnect\(\)/);
  assert.match(module, /removeEventListener\("change", onChange\)/);
  assert.doesNotMatch(page, /observeThemeChanges/);
});
