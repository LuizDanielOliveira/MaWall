import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

/**
 * O MAPA E A CASCA NA GPU CERTA, E PARADOS QUANDO NADA MUDA (04/10/2026).
 *
 * O dono abre o MaWall num MacBook Pro 16" (2019, Intel) no Brave. O
 * brave://gpu dele: Intel UHD 630 ATIVA, Radeon Pro 5500M parada, ANGLE
 * Metal, workarounds `msaa_is_slow`. Com qualquer aba do painel aberta a GPU
 * ia a 93-95% — e ao arrastar o mapa de Entregas a carga era da UHD. O custo
 * dominante era compor e rasterizar na GPU integrada com tela Retina, nao
 * JavaScript. O que este arquivo prende:
 *
 *  - o contexto WebGL do mapa pede a GPU de ALTO DESEMPENHO no Mac
 *    (`powerPreference`), pelo unico caminho que o GL JS 3.9.0 oferece — o
 *    objeto `mapboxgl.supported.webGLContextAttributes`, que o
 *    `_setupPainter` do Map espalha no `getContext` (lido na fonte carregada,
 *    rodada3/C.md). O Chromium (ui/gl/gl_switches.cc, `kEGLDualGPURendering`,
 *    LIGADO por padrao no Mac) cria esse contexto na GPU dedicada;
 *  - o teto de resolucao do canvas do mapa no modo leve (o GL JS 3.9 nao tem
 *    opcao `pixelRatio`: o canvas segue `window.devicePixelRatio`);
 *  - MSAA so onde compensa, globo so fora do modo leve;
 *  - os sinais "ao vivo" da casca e do Inicio sem animacao infinita.
 */

async function importTs(path) {
  const sourceText = await readFile(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(sourceText, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
  );
}

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const semComentarios = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("a GPU de alto desempenho e pedida so no Mac, no objeto que o GL JS espalha no getContext", async () => {
  // O carregador importa so tipos; o resto do modulo depende de `document`
  // apenas dentro das funcoes.
  const { preferHighPerformanceGpuOnMac } = await importTs(
    "./mapbox-gl-loader.ts",
  );
  const mac = { supported: { webGLContextAttributes: { antialias: false } } };
  assert.equal(preferHighPerformanceGpuOnMac(mac, "MacIntel"), true);
  assert.equal(mac.supported.webGLContextAttributes.powerPreference, "high-performance");
  // O resto do objeto fica como o GL JS o criou.
  assert.equal(mac.supported.webGLContextAttributes.antialias, false);
  // Windows/Linux: quem escolhe a GPU e o sistema, e o Windows do dono ja e liso.
  for (const platform of ["Win32", "Linux x86_64", ""]) {
    const other = { supported: { webGLContextAttributes: {} } };
    assert.equal(preferHighPerformanceGpuOnMac(other, platform), false);
    assert.equal(other.supported.webGLContextAttributes.powerPreference, undefined);
  }
  // GL JS sem o objeto (versao futura): nada quebra, nada e inventado.
  assert.equal(preferHighPerformanceGpuOnMac({}, "MacIntel"), false);
  assert.equal(preferHighPerformanceGpuOnMac({ supported: {} }, "MacIntel"), false);
  const loader = await read("./mapbox-gl-loader.ts");
  // As duas portas de entrada do SDK (ja carregado e recem-carregado) pedem.
  assert.equal(
    (loader.match(/preferHighPerformanceGpuOnMac\((existing|gl)\);/g) ?? []).length,
    2,
  );
  assert.match(loader, /const MAPBOX_GL_VERSION = "3\.9\.0";/, "outra versao do GL JS: releia o _setupPainter dela antes de mudar isto");
});

test("o teto de resolucao do mapa leve: corta para baixo, divide entre mapas e devolve o original intacto", async () => {
  const { holdMapPixelRatioCap, LITE_MAP_PIXEL_RATIO } = await importTs(
    "./map-pixel-ratio.ts",
  );
  assert.equal(LITE_MAP_PIXEL_RATIO, 1.5);
  // Uma janela de mentira com o MESMO formato da de verdade: acessor proprio
  // e configuravel (Window e [Global] no WebIDL).
  let screenRatio = 2;
  const original = {
    configurable: true,
    enumerable: true,
    get: () => screenRatio,
  };
  const win = {};
  Object.defineProperty(win, "devicePixelRatio", original);
  const releaseA = holdMapPixelRatioCap(1.5, win);
  assert.equal(win.devicePixelRatio, 1.5);
  // O segundo mapa leve (minimapa do endereco) divide o mesmo teto.
  const releaseB = holdMapPixelRatioCap(1.5, win);
  // Lido a cada acesso: a janela vai para um monitor 1x e o valor acompanha.
  screenRatio = 1;
  assert.equal(win.devicePixelRatio, 1);
  screenRatio = 2;
  releaseA();
  releaseA(); // idempotente
  assert.equal(win.devicePixelRatio, 1.5, "o outro mapa ainda segura o teto");
  releaseB();
  assert.equal(win.devicePixelRatio, 2);
  assert.equal(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio").get,
    original.get,
    "o descritor original volta, nao uma copia",
  );
  // Tela comum (1x): nada a fazer e nada a desfazer.
  screenRatio = 1;
  const noop = holdMapPixelRatioCap(1.5, win);
  assert.equal(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio").get,
    original.get,
  );
  noop();
  // Sem janela, ou propriedade travada: nao muda nada.
  assert.doesNotThrow(() => holdMapPixelRatioCap(1.5, undefined)());
  const locked = {};
  Object.defineProperty(locked, "devicePixelRatio", { value: 2, configurable: false });
  holdMapPixelRatioCap(1.5, locked)();
  assert.equal(locked.devicePixelRatio, 2);
});

test("o mapa de Entregas: MSAA so em tela 1x fora do modo leve, globo so fora do modo leve, teto de resolucao so no leve", async () => {
  const map = await read("../components/delivery/MapboxDeliveryMap.tsx");
  // MSAA decidido no nascimento (o contexto nao troca depois).
  assert.match(
    map,
    /const msaa =\s*!liteAtBirth &&\s*!\(\(typeof window\.devicePixelRatio === "number"\s*\? window\.devicePixelRatio\s*: 1\) >= 2\);/,
  );
  assert.match(map, /antialias: msaa,/);
  assert.doesNotMatch(map, /antialias: true/);
  // Projecao: nasce pelo modo e o acompanha sem recriar o Map.
  assert.match(map, /projection: liteAtBirth \? "mercator" : "globe",/);
  assert.match(
    map,
    /const wanted = lite \? "mercator" : "globe";\s*try \{\s*if \(map\.getProjection\?\.\(\)\?\.name !== wanted\) map\.setProjection\?\.\(wanted\);/,
  );
  // Inclinacao: plana por padrao; 48 graus so por escolha do operador.
  assert.match(
    map,
    /resumed\?\.pitch \?\? \(perspectiveRef\.current === "tilted" \? 48 : 0\)/,
  );
  // O teto de resolucao existe SO enquanto o mapa leve vive.
  assert.match(
    map,
    /if \(!map \|\| !lite \|\| liveMapRef\.current !== map\) return;\s*const release = holdMapPixelRatioCap\(\);/,
  );
  // O aparelho que se declarou fraco nasce leve (o contexto WebGL e decidido
  // no nascimento).
  assert.match(
    map,
    /qualityMode === "lite" \|\| \(qualityMode === "auto" && isLowPowerMode\(\)\)/,
  );
});

test("os sinais ao vivo da casca e do Inicio nao animam para sempre", async () => {
  const overview = semComentarios(
    await read("../features/overview/overview-v2.css"),
  );
  // O ponto do estado do turno: UM pulso por mudanca de estado (o `<i>`
  // renasce com `key` no tom).
  assert.match(
    overview,
    /\.ros-overview-state-label i \{\s*animation: ros-overview-pulse-once 1\.6s ease-in-out 1;/,
  );
  const section = await read("../features/overview/OverviewSection.tsx");
  assert.match(section, /<i key=\{stateTone\} aria-hidden="true" \/>/);
  // No Inicio so o esqueleto de carregamento segue infinito.
  const infinitos = [
    ...overview.matchAll(/^\s*([^{}]+)\{[^}]*animation:[^;]*\binfinite\b/gm),
  ].map(([, selector]) => selector.trim());
  for (const selector of infinitos) {
    assert.match(selector, /is-loading/, `animacao infinita fora de carregamento: ${selector}`);
  }
  const shell = semComentarios(
    await read("../features/shell/operations-shell-v2.css"),
  );
  assert.match(
    shell,
    /\.ros-operations-shell \.ros-live-dot \{[^}]*animation: ros-live-pulse 2s ease-in-out 1;/,
  );
  // O chip do turno: o arco de "sincronizando" da seis voltas e fica parado.
  const chip = semComentarios(
    await read("../components/layout/live-shift-chip.css"),
  );
  assert.match(
    chip,
    /\.lsc-chip\[data-state="syncing"\] \.lsc-dot-wrap::before \{[^}]*animation: lsc-spin 900ms linear 6;/,
  );
});

test("a rede do Posto de comando desenha por evento: para sozinha, acorda com noticia e dorme fora da tela", async () => {
  const page = await read("../pages/PlatformAccountsPage.tsx");
  assert.match(page, /const AMBIENT_MS = 6_000;/);
  // O quadro seguinte so e pedido com o que mostrar e com o canvas visivel.
  assert.match(
    page,
    /if \(canRun\(\) && \(settling \|\| performance\.now\(\) < ambientUntil\)\) \{\s*raf = requestAnimationFrame\(draw\);\s*\} else raf = 0;/,
  );
  assert.match(
    page,
    /const canRun = \(\) =>\s*running && onScreen && document\.visibilityState !== "hidden";/,
  );
  // Quem acorda: o evento do socket, o tema, o tamanho, a volta a tela.
  assert.match(page, /\/\/ O pacote novo precisa de quadros para viajar ate o cliente\.\s*canvasKickRef\.current\(\);/);
  assert.match(page, /paletteRef\.current = readCanvasPalette\(shellRef\.current\);\s*\/\/[^\n]*\n\s*canvasKickRef\.current\(\);/);
  assert.match(page, /new ResizeObserver\(kick\)/);
  assert.match(page, /new IntersectionObserver\(/);
  // E tudo sai junto na limpeza.
  assert.match(
    page,
    /canvasKickRef\.current = \(\) => \{\};\s*document\.removeEventListener\("visibilitychange", onVisibility\);\s*resizeObserver\?\.disconnect\(\);\s*screenObserver\?\.disconnect\(\);/,
  );
});
