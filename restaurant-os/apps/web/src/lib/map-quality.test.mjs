import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

/**
 * O ORCAMENTO VISUAL ADAPTATIVO (lib/map-quality.ts) — executado, nao lido.
 *
 * O medidor decide se o aparelho paga a decoracao do mapa. Errar para um
 * lado deixa o tablet fraco travando; errar para o outro tira o tracejado e
 * o vidro de quem nao precisava. Por isso cada regra e testada com o relogio
 * na mao: janela de 2 s, p95 relativo ao passo previsto, tarefas longas,
 * histerese 3/10, preferencia que vence, e ausencia de medida que nao conta.
 */

async function importTs(url) {
  const source = await readFile(url, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  });
  return outputText;
}

// map-quality importa a constante do passo de map-animation: os dois modulos
// entram no mesmo bundle transpilado para o import relativo resolver.
const animation = await importTs(new URL("./map-animation.ts", import.meta.url));
const quality = (
  await importTs(new URL("./map-quality.ts", import.meta.url))
).replace(
  /import \{ MAP_LOOP_STEP_MS \} from "\.\/map-animation";/,
  `import { MAP_LOOP_STEP_MS } from "data:text/javascript;base64,${Buffer.from(animation).toString("base64")}";`,
);
const {
  MAX_RICH_MARKERS,
  MAP_QUALITY_WINDOW_MS,
  MAP_QUALITY_BAD_WINDOWS_TO_LITE,
  MAP_QUALITY_GOOD_WINDOWS_TO_FULL,
  MAP_QUALITY_STEP_P95_FACTOR,
  MAP_QUALITY_RECOVERY_P95_FACTOR,
  MAP_QUALITY_LONG_TASK_LIMIT_MS,
  MAP_QUALITY_ATTRIBUTE,
  createMapQualityMeter,
  observeLongTasks,
  pickRichMarkers,
  applyMapQualityAttribute,
  clearMapQualityAttribute,
} = await import(
  `data:text/javascript;base64,${Buffer.from(quality).toString("base64")}`
);

const {
  MODEST_DEVICE_MEMORY_GB,
  MODEST_HARDWARE_CONCURRENCY,
  looksLikeModestHardware,
} = await import(
  `data:text/javascript;base64,${Buffer.from(
    await importTs(new URL("./modest-hardware.ts", import.meta.url)),
  ).toString("base64")}`
);

const STEP = 125;
const WINDOW = MAP_QUALITY_WINDOW_MS;

/** Um medidor com gravador de transicoes, e o primeiro passo em t=0. */
function meterWithLog(options = {}) {
  const log = [];
  const meter = createMapQualityMeter({
    onChange: (mode, reason) => log.push(`${mode}:${reason}`),
    ...options,
  });
  meter.recordStep(0, STEP);
  return { meter, log, boundary: 0 };
}

/**
 * Anda `windows` janelas INTEIRAS a partir da fronteira `boundary` (o ultimo
 * passo registrado esta exatamente nela), com passos de `gapMs`, e devolve a
 * nova fronteira. `gapMs` divide a janela, entao cada caminhada abre e fecha
 * as suas janelas sem carregar um intervalo da cadencia anterior para a
 * proxima — o que importa e a cadencia DESTA caminhada.
 */
function walk(meter, boundary, windows, gapMs, expected = STEP) {
  const steps = (windows * WINDOW) / gapMs;
  assert.ok(Number.isInteger(steps), `${gapMs} nao divide a janela`);
  for (let k = 1; k <= steps; k += 1) {
    meter.recordStep(boundary + k * gapMs, expected);
  }
  return boundary + windows * WINDOW;
}

test("as constantes do orcamento sao as combinadas", () => {
  assert.equal(MAX_RICH_MARKERS, 12);
  assert.equal(MAP_QUALITY_WINDOW_MS, 2_000);
  assert.equal(MAP_QUALITY_BAD_WINDOWS_TO_LITE, 3);
  assert.equal(MAP_QUALITY_GOOD_WINDOWS_TO_FULL, 10);
  assert.equal(MAP_QUALITY_STEP_P95_FACTOR, 2);
  // A recuperacao e mais exigente que a queda (26/09/2026, M5).
  assert.equal(MAP_QUALITY_RECOVERY_P95_FACTOR, 1.1);
  assert.ok(MAP_QUALITY_RECOVERY_P95_FACTOR < MAP_QUALITY_STEP_P95_FACTOR);
  assert.equal(MAP_QUALITY_LONG_TASK_LIMIT_MS, 200);
  assert.equal(MAP_QUALITY_ATTRIBUTE, "data-map-quality");
});

test("nasce 'full' e anuncia uma vez; passos no ritmo nunca baixam a qualidade", () => {
  const { meter, log, boundary } = meterWithLog();
  assert.deepEqual(log, ["full:initial"]);
  // Um minuto de passos a 125 ms.
  walk(meter, boundary, 30, STEP);
  assert.equal(meter.effective(), "full");
  assert.deepEqual(log, ["full:initial"]);
});

test("3 janelas ruins seguidas baixam para 'lite' pelo p95; 2 ruins e 1 boa nao", () => {
  const { meter, log } = meterWithLog();
  // Passos de 400 ms contra 125 previstos: p95 = 400 > 250 -> janela ruim.
  let b = walk(meter, 0, 2, 400);
  assert.equal(meter.effective(), "full", "duas ruins ainda nao decidem");
  // Uma janela boa zera a sequencia.
  b = walk(meter, b, 1, STEP);
  b = walk(meter, b, 2, 400);
  assert.equal(meter.effective(), "full", "a boa no meio zerou a contagem");
  // Tres seguidas: cai.
  walk(meter, b, 3, 400);
  assert.equal(meter.effective(), "lite");
  assert.deepEqual(log, ["full:initial", "lite:step-p95"]);
});

test("um unico soluco por janela, tres janelas seguidas, e engasgo — e o p95 o pega", () => {
  /*
   * A 8 passos por segundo uma janela tem ~16 intervalos: o p95 e o MAXIMO.
   * Um intervalo de 300 ms (mais que o dobro do passo) por janela, tres
   * janelas seguidas, e a moto tropecando a cada 2 s na frente do operador.
   * O medidor tem de ver isso — e ver que UM soluco isolado nao decide nada.
   * O soluco cruza a fronteira da janela de proposito: ele pertence a janela
   * em que aconteceu, nao a seguinte.
   */
  const { meter } = meterWithLog();
  let now = 0;
  for (let janela = 0; janela < 3; janela += 1) {
    for (let i = 0; i < 14; i += 1) {
      now += STEP;
      meter.recordStep(now, STEP);
    }
    now += 300;
    meter.recordStep(now, STEP);
  }
  assert.equal(meter.automatic(), "lite");
  const { meter: isolado } = meterWithLog();
  now = 0;
  for (let i = 1; i <= 40; i += 1) {
    now += i === 5 ? 300 : STEP;
    isolado.recordStep(now, STEP);
  }
  assert.equal(isolado.automatic(), "full");
});

test("o p95 e relativo ao passo PREVISTO: no modo leve 400 ms de passo ainda e ritmo", () => {
  const { meter } = meterWithLog();
  // Passos de 400 ms com 250 previstos (o modo leve): 400 < 500, boa.
  walk(meter, 0, 6, 400, 250);
  assert.equal(meter.automatic(), "full");
  // Os mesmos 400 ms com 125 previstos (o modo cheio): 400 > 250, ruim.
  const { meter: cheio } = meterWithLog();
  walk(cheio, 0, 4, 400, 125);
  assert.equal(cheio.automatic(), "lite");
});

test("tarefas longas somando mais que o limite na janela tambem baixam", () => {
  const { meter, log } = meterWithLog();
  // Duas tarefas de 120 ms por janela (240 > 200). A janela abriu em t=0 e
  // fecha com a primeira medida 2 s depois: cada nudge de 1 ms na fronteira
  // ainda pertence a janela que fecha.
  let now = 0;
  for (let janela = 0; janela < 3; janela += 1) {
    meter.recordLongTask(120, now + 100);
    meter.recordLongTask(120, now + 900);
    now += WINDOW;
    meter.recordLongTask(1, now);
  }
  assert.equal(meter.effective(), "lite");
  assert.deepEqual(log, ["full:initial", "lite:long-tasks"]);
  // Tarefas somando MENOS que o limite nao contam como ruim.
  const { meter: leve } = meterWithLog();
  now = 0;
  for (let janela = 0; janela < 6; janela += 1) {
    leve.recordLongTask(60, now + 100);
    leve.recordLongTask(60, now + 900);
    now += WINDOW;
    leve.recordLongTask(1, now);
  }
  assert.equal(leve.effective(), "full");
});

test("volta a 'full' so depois de 10 janelas boas SEGUIDAS", () => {
  const { meter, log } = meterWithLog();
  let b = walk(meter, 0, 3, 400);
  assert.equal(meter.effective(), "lite");
  // Nove boas e uma ruim: continua leve.
  b = walk(meter, b, 9, STEP);
  b = walk(meter, b, 1, 400);
  assert.equal(meter.effective(), "lite", "uma ruim zerou as nove boas");
  b = walk(meter, b, 9, STEP);
  assert.equal(meter.effective(), "lite", "nove ainda nao sao dez");
  walk(meter, b, 1, STEP);
  assert.equal(meter.effective(), "full");
  assert.deepEqual(log, ["full:initial", "lite:step-p95", "full:recovered"]);
});

test("a preferencia explicita vence o medidor, e 'auto' devolve o veredito vigente", () => {
  const { meter, log } = meterWithLog({ preference: "lite" });
  assert.deepEqual(log, ["lite:initial"]);
  // O medidor continua medindo por baixo: tudo no ritmo.
  let b = walk(meter, 0, 3, STEP);
  assert.equal(meter.effective(), "lite", "'lite' explicito ignora o ritmo bom");
  assert.equal(meter.automatic(), "full");
  meter.setPreference("full");
  assert.equal(meter.effective(), "full");
  // Trava em 'full' mesmo com o aparelho engasgando.
  b = walk(meter, b, 4, 400);
  assert.equal(meter.automatic(), "lite");
  assert.equal(meter.effective(), "full", "'full' explicito ignora o engasgo");
  // De volta ao automatico: o veredito fresco do medidor e o que vale.
  meter.setPreference("auto");
  assert.equal(meter.effective(), "lite");
  assert.deepEqual(log, [
    "lite:initial",
    "full:preference",
    "lite:preference",
  ]);
  // Repetir a mesma preferencia nao anuncia nada.
  meter.setPreference("auto");
  assert.equal(log.length, 3);
});

test("uma janela sem medida nao conta; um intervalo maior que a janela e sono, nao atraso", () => {
  const { meter } = meterWithLog();
  // Duas ruins...
  let b = walk(meter, 0, 2, 400);
  assert.equal(meter.effective(), "full");
  // ...a aba fica oculta por 30 s (nenhum passo)...
  b += 30_000;
  // ...e volta: o primeiro intervalo (30 s) e descartado, nao vira "ruim",
  // e a janela vazia que ficou para tras nao conta para lado nenhum.
  walk(meter, b, 1, STEP);
  assert.equal(meter.effective(), "full");
  // Mais duas ruins depois disso ainda nao sao tres seguidas: a janela vazia
  // nao valeu "boa", mas a boa de agora valeu, e zerou.
  const { meter: outro } = meterWithLog();
  let c = walk(outro, 0, 2, 400);
  c += 30_000;
  outro.recordStep(c, STEP);
  walk(outro, c, 2, 400);
  assert.equal(outro.effective(), "lite", "a pausa nao apaga as ruins");
  // Uma janela com UM passo so nao tem intervalo: nao conta para nenhum lado.
  const { meter: solitario } = meterWithLog();
  solitario.recordStep(WINDOW + 1);
  solitario.recordStep(2 * WINDOW + 2);
  solitario.recordStep(3 * WINDOW + 3);
  assert.equal(solitario.automatic(), "full");
});

test("M4 (26/09/2026): a pausa da camera anunciada por markGap nao vira passo lento; sem o aviso, tres arrastes curtos derrubavam", () => {
  /*
   * Os motores suspendem o laco em `movestart` e acordam em `moveend`. O
   * primeiro passo depois do arraste media a DURACAO do arraste (1,5 s aqui:
   * menor que a janela de 2 s, entao nao era descartado como sono). Meio
   * segundo de passos no ritmo + 1,5 s de arraste, tres vezes em ~6 s, era
   * 'lite' para um aparelho que nao engasgou uma vez.
   */
  const arrastes = (meter, avisar) => {
    let now = 0;
    for (let ciclo = 0; ciclo < 3; ciclo += 1) {
      for (let i = 0; i < 4; i += 1) {
        now += STEP;
        meter.recordStep(now, STEP);
      }
      if (avisar) meter.markGap();
      now += 1_500;
      meter.recordStep(now, STEP);
    }
    return now;
  };
  // O DEFEITO, executavel: sem o aviso, cai.
  const { meter: cego } = meterWithLog();
  arrastes(cego, false);
  assert.equal(cego.automatic(), "lite", "o cenario do achado deixou de reproduzir");
  // Com o aviso, os tres arrastes nao contam, e o aparelho continua cheio.
  const { meter, log } = meterWithLog();
  const fim = arrastes(meter, true);
  assert.equal(meter.effective(), "full");
  assert.deepEqual(log, ["full:initial"]);
  // O aviso descarta SO o proximo intervalo: um passo lento de verdade
  // depois do arraste continua sendo medido.
  let now = fim;
  for (let janela = 0; janela < 3; janela += 1) {
    meter.markGap();
    now += 1_500;
    meter.recordStep(now, STEP);
    for (let i = 0; i < 4; i += 1) {
      now += 400;
      meter.recordStep(now, STEP);
    }
  }
  assert.equal(meter.effective(), "lite", "o engasgo real depois do arraste tem de contar");
  // markGap sem passo anterior, repetido, ou depois de dispose: inofensivo.
  const { meter: vazio } = meterWithLog();
  vazio.markGap();
  vazio.markGap();
  vazio.recordStep(WINDOW + 1, STEP);
  assert.equal(vazio.automatic(), "full");
  vazio.dispose();
  assert.doesNotThrow(() => vazio.markGap());
});

test("M5 (26/09/2026): p95 de 300 ms estavel cai para 'lite' e FICA; so quem cumpre o passo leve com folga volta a 'full'", () => {
  /*
   * A janela era julgada contra o DOBRO do passo TENTADO: 250 em 'full',
   * 500 em 'lite'. Um aparelho que so da um passo a cada ~300 ms caia
   * (300 > 250), passava dez janelas "boas" (300 < 500), voltava, caia —
   * a cada ~26 s. Agora a recuperacao exige o p95 dentro do passo leve com
   * 10% de folga (275 ms): 300 nao cumpre, e o aparelho fica onde esta.
   */
  // 300 nao divide a janela de 2 s (`walk` exige que divida): um condutor
  // proprio, com instantes exatos. As janelas fecham em 2100, 4200, 6300...
  const andar = (meter, from, count, gapMs, expected) => {
    let now = from;
    for (let k = 0; k < count; k += 1) {
      now += gapMs;
      meter.recordStep(now, expected);
    }
    return now;
  };
  const { meter, log } = meterWithLog();
  // Em 'full' (passo 125): 300 ms e ruim — tres janelas e cai.
  let b = andar(meter, 0, 21, 300, STEP);
  assert.equal(meter.effective(), "lite");
  // Em 'lite' (passo 250): os mesmos 300 ms por ~30 s (100 passos, ~14
  // janelas). Antes, na decima janela o medidor voltava a 'full'.
  b = andar(meter, b, 100, 300, 250);
  assert.equal(meter.effective(), "lite", "oscilou de volta para 'full'");
  assert.deepEqual(log, ["full:initial", "lite:step-p95"]);
  // Um aparelho que CUMPRE o passo leve (250 ms cravados) volta depois de
  // dez janelas boas — a recuperacao continua existindo para quem merece.
  // 100 passos = 25 s: a primeira janela ainda carrega 300s da fase
  // anterior e nao conta como boa; sobram mais de dez limpas.
  b = andar(meter, b, 100, 250, 250);
  assert.equal(meter.effective(), "full");
  assert.deepEqual(log, ["full:initial", "lite:step-p95", "full:recovered"]);
  // E o jitter do timer cabe na folga: passos alternando 250 e 270 (p95 =
  // 270 <= 275) tambem recuperam.
  const { meter: jitter } = meterWithLog();
  let c = andar(jitter, 0, 21, 300, STEP);
  assert.equal(jitter.automatic(), "lite");
  for (let k = 1; k <= 100; k += 1) {
    c += k % 2 ? 250 : 270;
    jitter.recordStep(c, 250);
  }
  assert.equal(jitter.automatic(), "full", "jitter de timer dentro da folga tem de recuperar");
  // Mas 290 ms (fora dos 10%) nao: quem nao cumpre o passo leve fica.
  const { meter: fora } = meterWithLog();
  let d = andar(fora, 0, 21, 300, STEP);
  d = andar(fora, d, 100, 290, 250);
  assert.equal(fora.automatic(), "lite");
});

test("depois de dispose nada muda nem anuncia; entradas invalidas sao ignoradas", () => {
  const { meter, log } = meterWithLog();
  meter.recordStep(Number.NaN);
  meter.recordLongTask(-5, 0);
  meter.recordLongTask(50, Number.NaN);
  meter.dispose();
  walk(meter, 0, 5, 400);
  meter.setPreference("lite");
  assert.equal(meter.effective(), "full");
  assert.deepEqual(log, ["full:initial"]);
});

test("observeLongTasks so observa quando o navegador declara 'longtask'; sem suporte, nada", () => {
  const recorded = [];
  // Sem PerformanceObserver: no-op que se desliga sem erro.
  assert.doesNotThrow(() =>
    observeLongTasks((d, at) => recorded.push([d, at]), {
      PerformanceObserver: undefined,
      now: () => 0,
    })(),
  );
  // Com suporte declarado sem 'longtask' (Firefox/Safari hoje): nao observa.
  class SemLongTask {
    static supportedEntryTypes = ["paint", "measure"];
    constructor() {
      assert.fail("nao devia instanciar o observador");
    }
  }
  observeLongTasks(() => {}, { PerformanceObserver: SemLongTask, now: () => 0 })();
  // Com suporte: recebe as entradas e desliga no dispose.
  let instance;
  class ComLongTask {
    static supportedEntryTypes = ["longtask"];
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      instance = this;
    }
    observe(options) {
      assert.deepEqual(options, { type: "longtask", buffered: false });
    }
    disconnect() {
      this.disconnected = true;
    }
  }
  const stop = observeLongTasks((d, at) => recorded.push([d, at]), {
    PerformanceObserver: ComLongTask,
    now: () => 0,
  });
  instance.callback({
    getEntries: () => [{ duration: 80, startTime: 1000 }],
  });
  assert.deepEqual(recorded, [[80, 1080]]);
  stop();
  assert.equal(instance.disconnected, true);
});

test("pickRichMarkers: selecionado e focado sempre; depois os mais proximos do centro; teto respeitado", () => {
  const candidates = [];
  for (let i = 0; i < 30; i += 1) {
    // Uma linha de pinos indo para o leste, 0,01 grau por passo.
    candidates.push({ id: `p${i}`, lng: -46.6 + i * 0.01, lat: -23.55 });
  }
  const rich = pickRichMarkers(candidates, {
    selectedId: "p29",
    focusedId: "p28",
    center: { lng: -46.6, lat: -23.55 },
  });
  assert.equal(rich.size, MAX_RICH_MARKERS);
  assert.ok(rich.has("p29"), "o selecionado e sempre rico");
  assert.ok(rich.has("p28"), "o focado e sempre rico");
  // Os outros dez sao os dez mais proximos do centro (p0..p9).
  for (let i = 0; i < 10; i += 1) assert.ok(rich.has(`p${i}`), `p${i}`);
  assert.equal(rich.has("p10"), false);
  // Sem centro: a ordem de entrada decide, deterministicamente.
  const semCentro = pickRichMarkers(candidates, {
    selectedId: null,
    focusedId: null,
    center: null,
    max: 3,
  });
  assert.deepEqual([...semCentro], ["p0", "p1", "p2"]);
  // Selecionado que nao existe entre os candidatos nao ocupa vaga.
  const fantasma = pickRichMarkers(candidates.slice(0, 2), {
    selectedId: "nao-existe",
    focusedId: null,
    center: { lng: -46.6, lat: -23.55 },
    max: 2,
  });
  assert.deepEqual([...fantasma], ["p0", "p1"]);
  // Teto zero: ninguem.
  assert.equal(
    pickRichMarkers(candidates, {
      selectedId: "p1",
      focusedId: null,
      center: null,
      max: 0,
    }).size,
    0,
  );
  // A latitude corrige a distancia em longitude: perto do polo, um grau de
  // longitude vale menos que um de latitude.
  const polar = pickRichMarkers(
    [
      { id: "leste", lng: 1, lat: 80 },
      { id: "norte", lng: 0, lat: 80.5 },
    ],
    { selectedId: null, focusedId: null, center: { lng: 0, lat: 80 }, max: 1 },
  );
  assert.deepEqual([...polar], ["leste"]);
});

test("o atributo do modo e escrito so na transicao e limpo na saida", () => {
  const writes = [];
  const attrs = new Map();
  const root = {
    getAttribute: (name) => attrs.get(name) ?? null,
    setAttribute: (name, value) => {
      writes.push(`${name}=${value}`);
      attrs.set(name, value);
    },
    removeAttribute: (name) => {
      writes.push(`-${name}`);
      attrs.delete(name);
    },
  };
  applyMapQualityAttribute(root, "full");
  applyMapQualityAttribute(root, "full");
  applyMapQualityAttribute(root, "lite");
  clearMapQualityAttribute(root);
  assert.deepEqual(writes, [
    "data-map-quality=full",
    "data-map-quality=lite",
    "-data-map-quality",
  ]);
  assert.doesNotThrow(() => applyMapQualityAttribute(null, "lite"));
  assert.doesNotThrow(() => clearMapQualityAttribute(null));
});

test("04/10/2026: o aparelho que se declarou fraco e PISO de 'auto' — o medidor nao o devolve a 'full'; a escolha explicita do operador ainda vence", () => {
  // Mac Intel: nasce leve, mesmo antes de medir qualquer passo.
  const { meter, log, boundary } = meterWithLog({ deviceLite: true });
  assert.equal(meter.effective(), "lite");
  assert.deepEqual(log, ["lite:initial"]);
  // O laco no modo leve anda folgado: dez, vinte janelas "boas" seguidas NAO
  // devolvem o tracejado e a cadencia cheia — o gargalo (GPU integrada com
  // Retina) e invisivel para este medidor.
  walk(meter, boundary, 30, 250, 250);
  assert.equal(meter.effective(), "lite");
  assert.deepEqual(log, ["lite:initial"]);
  // O operador escolhe "Completo" no mapa: vence, como qualquer preferencia.
  meter.setPreference("full");
  assert.equal(meter.effective(), "full");
  // Volta a "Automatico": o piso do aparelho vale de novo.
  meter.setPreference("auto");
  assert.equal(meter.effective(), "lite");
  // O aparelho deixa de se dizer fraco (o dono escolheu o modo completo nas
  // Configuracoes): 'auto' volta ao veredito do medidor, que e 'full'.
  meter.setDeviceLite(false);
  assert.equal(meter.effective(), "full");
  assert.deepEqual(log, [
    "lite:initial",
    "full:preference",
    "lite:preference",
    "full:device",
  ]);
  // Repetir o mesmo estado nao anuncia nada.
  meter.setDeviceLite(false);
  assert.equal(log.length, 4);
});

test("18/10/2026: aparelho modesto so pelo que o Chromium anuncia; sem deviceMemory nao presume nada", () => {
  assert.equal(MODEST_DEVICE_MEMORY_GB, 4);
  assert.equal(MODEST_HARDWARE_CONCURRENCY, 2);
  for (const deviceMemory of [0.5, 1, 2, 4])
    assert.equal(looksLikeModestHardware({ deviceMemory, hardwareConcurrency: 8 }), true, `${deviceMemory} GB`);
  assert.equal(looksLikeModestHardware({ deviceMemory: 8, hardwareConcurrency: 8 }), false);
  assert.equal(looksLikeModestHardware({ deviceMemory: 8, hardwareConcurrency: 4 }), false);
  assert.equal(looksLikeModestHardware({ deviceMemory: 8, hardwareConcurrency: 2 }), true);
  // Safari, Firefox e jsdom: sem memoria anunciada, nem os nucleos decidem.
  assert.equal(looksLikeModestHardware({ hardwareConcurrency: 2 }), false);
  assert.equal(looksLikeModestHardware({ deviceMemory: 0, hardwareConcurrency: 1 }), false);
  assert.equal(looksLikeModestHardware({ deviceMemory: "x" }), false);
  assert.equal(looksLikeModestHardware(null), false);
});
