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
 *    rodada3/C.md). Isto prova o pedido; a GPU real exige medicao no Mac;
 *  - o teto de resolucao do canvas do mapa no modo leve (o GL JS 3.9 nao tem
 *    opcao `pixelRatio`: o canvas segue `window.devicePixelRatio`);
 *  - MSAA so onde compensa, projecao sempre mercator;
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
  assert.equal(
    mac.supported.webGLContextAttributes.powerPreference,
    "high-performance",
  );
  // O resto do objeto fica como o GL JS o criou.
  assert.equal(mac.supported.webGLContextAttributes.antialias, false);
  // Windows/Linux: quem escolhe a GPU e o sistema, e o Windows do dono ja e liso.
  for (const platform of ["Win32", "Linux x86_64", ""]) {
    const other = { supported: { webGLContextAttributes: {} } };
    assert.equal(preferHighPerformanceGpuOnMac(other, platform), false);
    assert.equal(
      other.supported.webGLContextAttributes.powerPreference,
      undefined,
    );
  }
  // GL JS sem o objeto (versao futura): nada quebra, nada e inventado.
  assert.equal(preferHighPerformanceGpuOnMac({}, "MacIntel"), false);
  assert.equal(
    preferHighPerformanceGpuOnMac({ supported: {} }, "MacIntel"),
    false,
  );
  const frozen = { supported: { webGLContextAttributes: Object.freeze({}) } };
  assert.equal(preferHighPerformanceGpuOnMac(frozen, "MacIntel"), false);
  const loader = await read("./mapbox-gl-loader.ts");
  // As duas portas de entrada do SDK (ja carregado e recem-carregado) pedem.
  assert.equal(
    (loader.match(/preferHighPerformanceGpuOnMac\((existing|gl)\);/g) ?? [])
      .length,
    2,
  );
  assert.match(
    loader,
    /const MAPBOX_GL_VERSION = "3\.9\.0";/,
    "outra versao do GL JS: releia o _setupPainter dela antes de mudar isto",
  );
});

test("o teto de resolucao do mapa leve: corta para baixo, divide entre mapas e devolve o original intacto", async () => {
  const {
    holdMapPixelRatioCap,
    readMapDevicePixelRatio,
    LITE_MAP_PIXEL_RATIO,
  } = await importTs("./map-pixel-ratio.ts");
  assert.equal(LITE_MAP_PIXEL_RATIO, 1.5);
  // Acessor proprio/configuravel com getter E setter, como o Window nativo.
  let screenRatio = 2;
  const original = {
    configurable: true,
    enumerable: true,
    get: () => screenRatio,
    set: () => {
      throw new Error("o setter nativo nao deve ser chamado pelo teto");
    },
  };
  const win = {};
  Object.defineProperty(win, "devicePixelRatio", original);
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    win,
    "devicePixelRatio",
  );
  const releaseA = holdMapPixelRatioCap(1.5, win);
  assert.equal(win.devicePixelRatio, 1.5);
  assert.equal(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio").set,
    undefined,
  );
  assert.equal(
    readMapDevicePixelRatio(win),
    2,
    "MSAA le a resolucao fisica, sem o teto do outro mapa",
  );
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
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
    originalDescriptor,
    "getter, setter e flags originais voltam intactos",
  );
  // Um mapa aberto na tela comum tambem acompanha a ida para a Retina.
  screenRatio = 1;
  const releaseMonitor = holdMapPixelRatioCap(1.5, win);
  assert.equal(win.devicePixelRatio, 1);
  screenRatio = 2;
  assert.equal(win.devicePixelRatio, 1.5);
  releaseMonitor();
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
    originalDescriptor,
  );
  // Sem janela, ou propriedade travada: nao muda nada.
  assert.doesNotThrow(() => holdMapPixelRatioCap(1.5, undefined)());
  const locked = {};
  Object.defineProperty(locked, "devicePixelRatio", {
    value: 2,
    configurable: false,
  });
  holdMapPixelRatioCap(1.5, locked)();
  assert.equal(locked.devicePixelRatio, 2);
  for (const limit of [0, -1, NaN, Infinity])
    holdMapPixelRatioCap(limit, win)();
  assert.equal(win.devicePixelRatio, 2);
});

test("tetos e descritores sao independentes entre janelas e respeitam o menor teto vivo", async () => {
  const { holdMapPixelRatioCap } = await importTs("./map-pixel-ratio.ts");
  const winA = {},
    winB = {};
  Object.defineProperty(winA, "devicePixelRatio", {
    configurable: true,
    enumerable: false,
    value: 3,
    writable: true,
  });
  Object.defineProperty(winB, "devicePixelRatio", {
    configurable: true,
    value: 2,
  });
  const originalA = Object.getOwnPropertyDescriptor(winA, "devicePixelRatio");
  const originalB = Object.getOwnPropertyDescriptor(winB, "devicePixelRatio");
  const a = holdMapPixelRatioCap(2, winA),
    smaller = holdMapPixelRatioCap(1.25, winA);
  const b = holdMapPixelRatioCap(1.5, winB);
  assert.equal(winA.devicePixelRatio, 1.25);
  assert.equal(winB.devicePixelRatio, 1.5);
  smaller();
  assert.equal(winA.devicePixelRatio, 2);
  b();
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(winB, "devicePixelRatio"),
    originalB,
  );
  assert.equal(
    winA.devicePixelRatio,
    2,
    "a outra janela continua com sua concessao",
  );
  a();
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(winA, "devicePixelRatio"),
    originalA,
  );
});

test("a limpeza nunca sobrescreve um override externo configuravel ou travado", async () => {
  const { holdMapPixelRatioCap, readMapDevicePixelRatio } = await importTs(
    "./map-pixel-ratio.ts",
  );
  for (const configurable of [true, false]) {
    const win = {};
    Object.defineProperty(win, "devicePixelRatio", {
      configurable: true,
      value: 2,
    });
    const releaseA = holdMapPixelRatioCap(1.5, win),
      releaseB = holdMapPixelRatioCap(1.5, win);
    Object.defineProperty(win, "devicePixelRatio", {
      configurable,
      get: () => 2.5,
    });
    const external = Object.getOwnPropertyDescriptor(win, "devicePixelRatio");
    assert.equal(readMapDevicePixelRatio(win), 2.5);
    const noOverride = holdMapPixelRatioCap(1, win);
    assert.equal(win.devicePixelRatio, 2.5);
    noOverride();
    releaseA();
    assert.doesNotThrow(releaseB);
    releaseB();
    assert.deepEqual(
      Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
      external,
    );
    // Uma concessao nova pode usar o descritor externo so depois da limpeza.
    const fresh = holdMapPixelRatioCap(1.5, win);
    assert.equal(win.devicePixelRatio, configurable ? 1.5 : 2.5);
    fresh();
    assert.deepEqual(
      Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
      external,
    );
  }
});

test("um setter externo com o nosso getter nao pode ser apagado pela limpeza", async () => {
  const { holdMapPixelRatioCap } = await importTs("./map-pixel-ratio.ts");
  const win = {};
  Object.defineProperty(win, "devicePixelRatio", {
    configurable: true,
    enumerable: true,
    get: () => 2,
    set: () => {},
  });
  const releaseA = holdMapPixelRatioCap(1.5, win);
  const releaseB = holdMapPixelRatioCap(1.25, win);
  const cappedGetter = Object.getOwnPropertyDescriptor(
    win,
    "devicePixelRatio",
  ).get;
  const externalSetter = () => {};
  Object.defineProperty(win, "devicePixelRatio", { set: externalSetter });
  const external = Object.getOwnPropertyDescriptor(win, "devicePixelRatio");
  assert.equal(external.get, cappedGetter);
  assert.equal(external.set, externalSetter);
  const noOverride = holdMapPixelRatioCap(1, win);
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
    external,
  );
  noOverride();
  releaseA();
  releaseB();
  releaseB();
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
    external,
    "mudar so o setter tambem transfere a posse; nao restaurar o descritor anterior",
  );
});

test("ocultar, reativar e desmontar a superficie solta e recupera o DPR sem polling", async () => {
  const { createMapPixelRatioController } = await importTs(
    "./map-pixel-ratio.ts",
  );
  const win = {};
  let changes = 0;
  Object.defineProperty(win, "devicePixelRatio", {
    configurable: true,
    get: () => 2,
  });
  const original = Object.getOwnPropertyDescriptor(win, "devicePixelRatio");
  const ratio = createMapPixelRatioController({
    target: win,
    onChange: () => changes++,
  });
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
    original,
  );
  ratio.setVisible(false);
  assert.equal(changes, 0);
  ratio.setVisible(true);
  ratio.setVisible(true);
  assert.equal(win.devicePixelRatio, 1.5);
  assert.equal(changes, 1);
  ratio.setVisible(false);
  ratio.setVisible(false);
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
    original,
  );
  assert.equal(changes, 2);
  ratio.setVisible(true);
  assert.equal(win.devicePixelRatio, 1.5);
  ratio.dispose();
  ratio.dispose();
  ratio.setVisible(true);
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
    original,
  );
  assert.equal(changes, 4);
});

test("full para lite para full restaura o acessor nativo antes do refit, inclusive no dispose", async () => {
  const { createMapPixelRatioController, readMapDevicePixelRatio } =
    await importTs("./map-pixel-ratio.ts");
  const win = {};
  let setterCalls = 0;
  const originalGetter = function () {
    assert.equal(
      this,
      win,
      "o getter original recebe a janela, nao o descritor",
    );
    return 2;
  };
  const originalSetter = function (value) {
    assert.equal(this, win);
    setterCalls++;
    Object.defineProperty(this, "devicePixelRatio", {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    });
  };
  Object.defineProperty(win, "devicePixelRatio", {
    configurable: true,
    enumerable: true,
    get: originalGetter,
    set: originalSetter,
  });
  const original = Object.getOwnPropertyDescriptor(win, "devicePixelRatio");
  const refits = [];
  const ratio = createMapPixelRatioController({
    target: win,
    onChange: () => {
      refits.push({
        effective: win.devicePixelRatio,
        physical: readMapDevicePixelRatio(win),
        setter: Object.getOwnPropertyDescriptor(win, "devicePixelRatio").set,
      });
    },
  });
  ratio.setVisible(true);
  ratio.setVisible(true);
  assert.equal(
    Reflect.set(win, "devicePixelRatio", 3),
    false,
    "a concessao nao aceita o setter Replaceable original enquanto esta viva",
  );
  ratio.setVisible(false);
  ratio.setVisible(false);
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
    original,
  );
  ratio.setVisible(true);
  ratio.dispose();
  ratio.dispose();
  ratio.setVisible(true);
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(win, "devicePixelRatio"),
    original,
  );
  assert.deepEqual(refits, [
    { effective: 1.5, physical: 2, setter: undefined },
    { effective: 2, physical: 2, setter: originalSetter },
    { effective: 1.5, physical: 2, setter: undefined },
    { effective: 2, physical: 2, setter: originalSetter },
  ]);
  assert.equal(setterCalls, 0);
  assert.equal(Reflect.set(win, "devicePixelRatio", 3), true);
  assert.equal(
    setterCalls,
    1,
    "o setter nativo volta com sua semantica original",
  );
  assert.equal(win.devicePixelRatio, 3);
});

test("o mapa de Entregas: MSAA so em tela 1x fora do modo leve, projecao sempre mercator, teto de resolucao so no leve", async () => {
  const map = await read("../components/delivery/MapboxDeliveryMap.tsx");
  // MSAA decidido no nascimento (o contexto nao troca depois).
  assert.match(
    map,
    /const msaa = !liteAtBirth && readMapDevicePixelRatio\(\) < 2;/,
  );
  assert.match(map, /antialias: msaa,/);
  assert.doesNotMatch(map, /antialias: true/);
  assert.match(map, /repaint: false,/);
  // Projecao: sempre mercator (18/10/2026), no nascimento e depois de um
  // estilo novo; o globo nao volta por modo nenhum.
  assert.match(map, /const MAP_PROJECTION = "mercator";/);
  assert.match(map, /projection: MAP_PROJECTION,/);
  assert.match(
    map,
    /if \(map\.getProjection\?\.\(\)\?\.name !== MAP_PROJECTION\)\s*map\.setProjection\?\.\(MAP_PROJECTION\);/,
  );
  assert.doesNotMatch(map, /"globe"/);
  // Inclinacao: plana por padrao; 48 graus so por escolha do operador.
  assert.match(
    map,
    /resumed\?\.pitch \?\? \(perspectiveRef\.current === "tilted" \? 48 : 0\)/,
  );
  // O teto de resolucao existe SO enquanto o mapa leve esta visivel.
  assert.match(
    map,
    /if \(!map \|\| !lite \|\| liveMapRef\.current !== map\) return;/,
  );
  assert.match(
    map,
    /const ratio = createMapPixelRatioController\(\{ onChange: refit \}\);/,
  );
  assert.match(
    map,
    /document\.addEventListener\("visibilitychange", syncVisibility\);/,
  );
  assert.match(
    map,
    /document\.removeEventListener\("visibilitychange", syncVisibility\);\s*ratio\.dispose\(\);/,
  );
  assert.match(map, /\}, \[map, lite, surfaceVisible\]\);/);
  // O aparelho que se declarou fraco nasce leve (o contexto WebGL e decidido
  // no nascimento); o que se anuncia modesto tambem, pelo mesmo piso.
  assert.match(
    map,
    /qualityMode === "lite" \|\|\s*\(qualityMode === "auto" && \(isLowPowerMode\(\) \|\| modestAtMount\)\)/,
  );
  assert.match(
    map,
    /const \[modestAtMount\] = useState\(looksLikeModestHardware\);/,
  );
  assert.match(map, /deviceLite: isLowPowerMode\(\) \|\| modestAtMount,/);
  assert.match(
    map,
    /meter\.setDeviceLite\(isLowPowerMode\(\) \|\| modestAtMount\)/,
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
    assert.match(
      selector,
      /is-loading/,
      `animacao infinita fora de carregamento: ${selector}`,
    );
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

test("platform shell has no permanent canvas loop and the optional universe retains demand rendering", async () => {
  const page = await read("../pages/PlatformAccountsPage.tsx");
  const activity = await read("../pages/PlatformActivityPage.tsx");
  const universe = await read("../pages/PlatformUniverse.tsx");
  assert.doesNotMatch(page, /canvasKickRef|requestAnimationFrame\(draw/);
  assert.doesNotMatch(activity, /requestAnimationFrame|<canvas/);
  assert.match(
    activity,
    /retryableLazyComponent\(\s*\(\)\s*=>\s*import\("\.\/PlatformUniverse"\)/,
  );
  assert.match(activity, /universe && active/);
  assert.match(universe, /frameloop="demand"/);
  assert.match(universe, /createFiniteFrameDemand/);
  assert.match(universe, /useImmersiveRenderPolicy/);
});
