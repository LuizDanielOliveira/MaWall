import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A TELA DE BOOT NAO PINTA COM A FONTE DE RESERVA.
 *
 * O boot e a primeira pintura do React em toda rota e escreve com a fonte de
 * titulo. Sem pedido antecipado, a Space Grotesk so era baixada no quadro do
 * proprio boot e chegava depois dele: o "OS" fantasma andava 142 px, a tinta
 * do h1 subia 5 px e, em 1280 x 640, o titulo perdia uma linha e o palco
 * saltava 36 px — 0,034 a 0,063 de CLS em 78 de 179 cargas medidas, em
 * qualquer rota. `awaitBootFonts` pede as faces do boot e o primeiro render
 * espera por elas (com teto), enquanto a abertura estatica do index.html, em
 * `system-ui`, segura a tela.
 */
registerTsxHooks();
const { BOOT_FONTS, BOOT_FONT_SAMPLE, BOOT_FONT_WAIT_MS, awaitBootFonts } =
  await import("./boot-fonts.ts");

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

function fakeFonts(result) {
  const calls = [];
  return {
    calls,
    load(font, text) {
      calls.push({ font, text });
      return result();
    },
  };
}

test("pede as faces do boot com a amostra e resolve quando elas chegam", async () => {
  const fonts = fakeFonts(() => Promise.resolve([]));
  const started = Date.now();
  await awaitBootFonts(fonts, 5_000);
  assert.ok(Date.now() - started < 1_000, "nao esperou o teto a toa");
  assert.deepEqual(
    fonts.calls.map((call) => call.font),
    [...BOOT_FONTS],
  );
  for (const call of fonts.calls) assert.equal(call.text, BOOT_FONT_SAMPLE);
});

test("fonte que nao chega nunca segura o painel alem do teto", async () => {
  const fonts = fakeFonts(() => new Promise(() => {}));
  const started = Date.now();
  await awaitBootFonts(fonts, 30);
  const waited = Date.now() - started;
  assert.ok(waited >= 25, `resolveu cedo demais: ${waited} ms`);
  assert.ok(waited < 1_000, `passou do teto: ${waited} ms`);
  assert.ok(BOOT_FONT_WAIT_MS <= 1_000, "o teto de producao subiu");
});

test("falha de carga, API ausente ou excecao contam como prontas", async () => {
  await awaitBootFonts(
    fakeFonts(() => Promise.reject(new Error("404"))),
    5_000,
  );
  await awaitBootFonts(undefined, 5_000);
  await awaitBootFonts({}, 5_000);
  await awaitBootFonts(
    {
      load() {
        throw new SyntaxError("font invalida");
      },
    },
    5_000,
  );
});

test("as faces pedidas sao as que o boot usa, pelos tokens", () => {
  const tokens = read("../design-system/v2/tokens.css");
  const first = (token) => {
    const match = new RegExp(`${token}:\\s*"([^"]+)"`).exec(tokens);
    assert.ok(match, `${token} sumiu de tokens.css`);
    return match[1];
  };
  const display = first("--ros-font-display");
  const ui = first("--ros-font-ui");
  assert.ok(BOOT_FONTS.some((font) => font.endsWith(`"${display}"`)));
  assert.ok(BOOT_FONTS.some((font) => font.endsWith(`"${ui}"`)));

  const boot = read("../components/boot/restaurant-boot-screen.css");
  for (const selector of [
    ".ros-boot-screen::before {",
    ".ros-boot-stage h1 {",
    ".ros-boot-brand strong {",
  ]) {
    const start = boot.indexOf(selector);
    assert.notEqual(start, -1, selector);
    assert.match(
      boot.slice(start, boot.indexOf("}", start)),
      /var\(--ros-font-display/,
      `${selector} mudou de fonte: revise BOOT_FONTS`,
    );
  }
});

test("o primeiro render espera o idioma E as fontes do boot", () => {
  const main = read("../main.tsx");
  assert.match(main, /import \{ awaitBootFonts \} from "\.\/lib\/boot-fonts";/);
  assert.match(
    main,
    /void Promise\.all\(\[initI18n\(\), awaitBootFonts\(\), rumReady\]\)\s*\.then\(\(\) => \{\s*root\.render\(/,
  );
  /*
   * O preload continua so da Hanken: preload de fonte conta no orcamento de
   * stylesheetTransfer do portao, e e por isso que a Space e pedida pela API.
   */
  const vite = read("../../vite.config.ts");
  assert.match(vite, /hanken-grotesk-latin-wght-normal/);
  assert.doesNotMatch(vite, /space-grotesk-latin-wght-normal/);
});
