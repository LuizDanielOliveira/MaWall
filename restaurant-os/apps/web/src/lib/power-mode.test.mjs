import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  POWER_ATTRIBUTE,
  POWER_PREFERENCE_KEY,
  looksLikeMac,
  readPowerPreference,
  resolvePowerMode,
  setPowerPreference,
  startPowerMode,
} from "./power-mode.js";

/**
 * Ambiente de mentira: raiz que registra o atributo, armazenamento e
 * navegador. O armazenamento e um Map de verdade, para a troca ao vivo de
 * Configuracoes (gravar, ler, apagar) passar pelo mesmo caminho do boot.
 */
function fakeEnv({ stored = null, navigator = {}, storageThrows = false, blocked = [] } = {}) {
  const attributes = new Map();
  const storage = new Map(stored === null ? [] : [[POWER_PREFERENCE_KEY, stored]]);
  const guard = (key, operation) => {
    assert.equal(key, POWER_PREFERENCE_KEY);
    if (storageThrows || blocked.includes(operation)) throw new Error("SecurityError");
  };
  return {
    attributes,
    storage,
    env: {
      localStorage: {
        getItem(key) {
          guard(key, "get");
          return storage.has(key) ? storage.get(key) : null;
        },
        setItem(key, value) {
          guard(key, "set");
          storage.set(key, String(value));
        },
        removeItem(key) {
          guard(key, "remove");
          storage.delete(key);
        },
      },
      navigator,
      document: {
        documentElement: {
          setAttribute(name, value) {
            attributes.set(name, value);
          },
          removeAttribute(name) {
            attributes.delete(name);
          },
        },
      },
    },
  };
}

const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36";
const SAFARI_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15";
const WINDOWS_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36";
const LINUX_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36";
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";

const neverAsked = () => assert.fail("perguntou a arquitetura fora do Mac");

/**
 * Um Chromium no Mac (Chrome, Edge, Brave, o app de mesa). `answer` e o que a
 * dica de alta entropia devolve: `{ architecture }`, `{}` (dica omitida) ou a
 * palavra "reject" (dica recusada).
 */
function chromiumMac(answer) {
  return {
    platform: "MacIntel",
    userAgent: MAC_UA,
    maxTouchPoints: 0,
    userAgentData: {
      platform: "macOS",
      getHighEntropyValues: async (hints) => {
        assert.deepEqual(hints, ["architecture"]);
        if (answer === "reject") throw new Error("dica recusada");
        return { platform: "macOS", ...answer };
      },
    },
  };
}

/*
 * A TABELA DE DECISAO (rodada 3, 04/10/2026). Linha a linha, o aparelho do
 * mundo real e o modo que ele recebe sem preferencia gravada. A linha que
 * motivou a mudanca e a do Brave: o Mac do dono (MacBook Pro 2019, i9, Intel
 * UHD 630) com o Brave, que recusa ou embaralha a arquitetura por privacidade
 * — na regra antiga ("so quem prova ser x86") o modo leve nunca ligava.
 */
const TABLE = [
  ["Brave no Mac Intel, dica de arquitetura vazia", chromiumMac({ architecture: "" }), "lite"],
  ["Brave no Mac Intel, dica omitida", chromiumMac({}), "lite"],
  ["Brave no Mac Intel, dica recusada", chromiumMac("reject"), "lite"],
  ["Chrome no Mac Intel (x86)", chromiumMac({ architecture: "x86" }), "lite"],
  ["Chrome no Mac com chip Apple (arm)", chromiumMac({ architecture: "arm" }), "full"],
  [
    "Safari no Mac (sem userAgentData)",
    { platform: "MacIntel", userAgent: SAFARI_UA, maxTouchPoints: 0 },
    "lite",
  ],
  [
    "Firefox no Mac (sem userAgentData)",
    {
      platform: "MacIntel",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0",
      maxTouchPoints: 0,
    },
    "lite",
  ],
  [
    "iPad no modo desktop (MacIntel com toque, sempre chip Apple)",
    { platform: "MacIntel", userAgent: SAFARI_UA, maxTouchPoints: 5 },
    "full",
  ],
  [
    "Windows (Chrome/Brave)",
    {
      platform: "Win32",
      userAgent: WINDOWS_UA,
      userAgentData: { platform: "Windows", getHighEntropyValues: neverAsked },
    },
    "full",
  ],
  [
    "Linux (Chrome)",
    {
      platform: "Linux x86_64",
      userAgent: LINUX_UA,
      userAgentData: { platform: "Linux", getHighEntropyValues: neverAsked },
    },
    "full",
  ],
  [
    "iPhone (Safari, 'like Mac OS X' no user agent)",
    { platform: "iPhone", userAgent: IPHONE_UA, maxTouchPoints: 5 },
    "full",
  ],
  ["Navegador sem nada (teste, SSR)", {}, "full"],
];

for (const [name, navigator, expected] of TABLE) {
  test(`tabela: ${name} -> ${expected}`, async () => {
    const { env, attributes } = fakeEnv({ navigator });
    assert.equal(await startPowerMode(env), expected);
    if (expected === "lite") assert.equal(attributes.get(POWER_ATTRIBUTE), "lite");
    // No modo cheio a raiz fica identica ao que sempre foi: sem atributo.
    else assert.equal(attributes.has(POWER_ATTRIBUTE), false);
  });
}

test("resolvePowerMode: so a resposta POSITIVA de chip Apple mantem o Mac cheio", () => {
  assert.equal(resolvePowerMode(null, { platform: "macOS", architecture: "x86" }), "lite");
  assert.equal(resolvePowerMode(null, { platform: "macOS", architecture: "" }), "lite");
  assert.equal(resolvePowerMode(null, { platform: "macOS" }), "lite");
  assert.equal(resolvePowerMode(null, { platform: "macOS", architecture: "arm" }), "full");
  assert.equal(resolvePowerMode(null, { platform: "macOS", architecture: "ARM" }), "full");
  assert.equal(resolvePowerMode(null, { platform: "Windows", architecture: "x86" }), "full");
  assert.equal(resolvePowerMode(null, { platform: "Linux", architecture: "" }), "full");
  assert.equal(resolvePowerMode(null, null), "full");
  assert.equal(resolvePowerMode(null, {}), "full");
});

test("a preferencia gravada no aparelho vence o automatico", () => {
  assert.equal(resolvePowerMode("full", { platform: "macOS", architecture: "x86" }), "full");
  assert.equal(resolvePowerMode("lite", { platform: "Windows" }), "lite");
  assert.equal(resolvePowerMode("lite", { platform: "macOS", architecture: "arm" }), "lite");
  // Valor estranho gravado nao e preferencia: o automatico decide.
  assert.equal(resolvePowerMode("qualquer", { platform: "macOS", architecture: "x86" }), "lite");
  assert.equal(resolvePowerMode("qualquer", { platform: "Windows" }), "full");
});

test("looksLikeMac: qualquer um dos tres sinais basta", () => {
  assert.equal(looksLikeMac({ platform: "MacIntel" }), true);
  assert.equal(looksLikeMac({ userAgent: MAC_UA }), true);
  assert.equal(looksLikeMac({ userAgentData: { platform: "macOS" } }), true);
  assert.equal(looksLikeMac({ platform: "Win32", userAgent: WINDOWS_UA }), false);
  assert.equal(looksLikeMac({ platform: "Linux x86_64", userAgent: LINUX_UA }), false);
  // O iPhone diz "like Mac OS X" no user agent e nao e Mac.
  assert.equal(looksLikeMac({ platform: "iPhone", userAgent: IPHONE_UA }), false);
  assert.equal(looksLikeMac(null), false);
  assert.equal(looksLikeMac(undefined), false);
});

test("preferencia gravada aplica na hora, sem perguntar ao navegador", async () => {
  const lite = fakeEnv({
    stored: "lite",
    navigator: { platform: "Win32", userAgentData: { platform: "Windows", getHighEntropyValues: neverAsked } },
  });
  const pending = startPowerMode(lite.env);
  // Sincrono: o atributo ja esta la quando a chamada volta.
  assert.equal(lite.attributes.get(POWER_ATTRIBUTE), "lite");
  assert.equal(await pending, "lite");

  const full = fakeEnv({
    stored: "full",
    navigator: { ...chromiumMac({ architecture: "x86" }), userAgentData: { platform: "macOS", getHighEntropyValues: neverAsked } },
  });
  assert.equal(await startPowerMode(full.env), "full");
  assert.equal(full.attributes.has(POWER_ATTRIBUTE), false);
});

test("Safari e Firefox no Mac ligam o leve no mesmo tique, sem esperar dica", () => {
  const { env, attributes } = fakeEnv({ navigator: { platform: "MacIntel", userAgent: SAFARI_UA } });
  void startPowerMode(env);
  assert.equal(attributes.get(POWER_ATTRIBUTE), "lite");
});

test("armazenamento bloqueado segue o automatico", async () => {
  const intel = fakeEnv({ storageThrows: true, navigator: chromiumMac({ architecture: "x86" }) });
  assert.equal(await startPowerMode(intel.env), "lite");
  const apple = fakeEnv({ storageThrows: true, navigator: chromiumMac({ architecture: "arm" }) });
  assert.equal(await startPowerMode(apple.env), "full");
  assert.equal(readPowerPreference(apple.env), "auto");
});

test("Configuracoes: Ligado, Desligado e Automatico trocam ao vivo, sem recarregar", async () => {
  // Mac com chip Apple: o automatico e cheio.
  const { env, attributes, storage } = fakeEnv({ navigator: chromiumMac({ architecture: "arm" }) });
  assert.equal(readPowerPreference(env), "auto");
  assert.equal(await startPowerMode(env), "full");

  assert.equal(await setPowerPreference("lite", env), "lite");
  assert.equal(storage.get(POWER_PREFERENCE_KEY), "lite");
  assert.equal(attributes.get(POWER_ATTRIBUTE), "lite");
  assert.equal(readPowerPreference(env), "lite");

  assert.equal(await setPowerPreference("full", env), "full");
  assert.equal(storage.get(POWER_PREFERENCE_KEY), "full");
  assert.equal(attributes.has(POWER_ATTRIBUTE), false);

  // Automatico apaga a escolha e devolve a decisao ao aparelho.
  assert.equal(await setPowerPreference("auto", env), "full");
  assert.equal(storage.has(POWER_PREFERENCE_KEY), false);
  assert.equal(readPowerPreference(env), "auto");
});

test("Configuracoes: Desligado no Mac Intel apaga o leve; Automatico o devolve", async () => {
  const { env, attributes } = fakeEnv({ navigator: chromiumMac({ architecture: "" }) });
  assert.equal(await startPowerMode(env), "lite");
  assert.equal(await setPowerPreference("full", env), "full");
  assert.equal(attributes.has(POWER_ATTRIBUTE), false);
  assert.equal(await setPowerPreference("auto", env), "lite");
  assert.equal(attributes.get(POWER_ATTRIBUTE), "lite");
});

test("Configuracoes com armazenamento bloqueado: vale ate fechar a aba", async () => {
  const { env, attributes } = fakeEnv({ storageThrows: true, navigator: { platform: "Win32" } });
  assert.equal(await setPowerPreference("lite", env), "lite");
  assert.equal(attributes.get(POWER_ATTRIBUTE), "lite");
});

test("uma dica que chega DEPOIS de uma escolha em Configuracoes nao desfaz a escolha", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const navigator = {
    platform: "MacIntel",
    userAgent: MAC_UA,
    userAgentData: {
      platform: "macOS",
      getHighEntropyValues: () => gate.then(() => ({ architecture: "x86" })),
    },
  };
  const { env, attributes } = fakeEnv({ navigator });
  const boot = startPowerMode(env);
  // A pessoa escolhe "Desligado" antes de a dica voltar.
  env.localStorage.setItem(POWER_PREFERENCE_KEY, "full");
  release();
  assert.equal(await boot, "full");
  assert.equal(attributes.has(POWER_ATTRIBUTE), false);
});

test("a escolha aplica ANTES de persistir, mesmo quando um valor antigo continua gravado", async () => {
  const { env, attributes, storage } = fakeEnv({ stored: "full", navigator: chromiumMac({ architecture: "arm" }) });
  env.localStorage.setItem = () => {
    assert.equal(attributes.get(POWER_ATTRIBUTE), "lite");
    assert.equal(readPowerPreference(env), "lite");
    throw new Error("escrita recusada");
  };
  assert.equal(await setPowerPreference("lite", env), "lite");
  assert.equal(storage.get(POWER_PREFERENCE_KEY), "full", "o valor antigo nao saiu do disco");
  assert.equal(await startPowerMode(env), "lite", "um boot tardio nao relê o valor antigo por cima da escolha");
  assert.equal(readPowerPreference(env), "lite");
});

for (const blocked of [["get"], ["set"], ["remove"], ["get", "set", "remove"]]) {
  test(`escolhas desta aba vencem disco antigo com ${blocked.join("/")} recusado`, async () => {
    const { env, attributes } = fakeEnv({
      stored: "full",
      navigator: chromiumMac({ architecture: "x86" }),
      blocked,
    });
    assert.equal(await setPowerPreference("lite", env), "lite");
    assert.equal(readPowerPreference(env), "lite");
    assert.equal(await startPowerMode(env), "lite");
    assert.equal(attributes.get(POWER_ATTRIBUTE), "lite");
    assert.equal(await setPowerPreference("full", env), "full");
    assert.equal(readPowerPreference(env), "full");
    assert.equal(attributes.has(POWER_ATTRIBUTE), false);
    assert.equal(await setPowerPreference("auto", env), "lite");
    assert.equal(readPowerPreference(env), "auto");
    assert.equal(await startPowerMode(env), "lite", "Automatico permanece Automatico mesmo se removeItem falhou");
  });
}

for (const storage of ["ausente", "metodos ausentes", "getter recusado"]) {
  test(`preferencia funciona com armazenamento ${storage}, inclusive Automatico`, async () => {
    const { env, attributes } = fakeEnv({ stored: "full", navigator: { platform: "MacIntel" } });
    if (storage === "ausente") delete env.localStorage;
    else if (storage === "metodos ausentes") env.localStorage = {};
    else Object.defineProperty(env, "localStorage", { get() { throw new Error("SecurityError"); } });
    assert.equal(await setPowerPreference("full", env), "full");
    assert.equal(readPowerPreference(env), "full");
    assert.equal(await startPowerMode(env), "full");
    assert.equal(attributes.has(POWER_ATTRIBUTE), false);
    assert.equal(await setPowerPreference("auto", env), "lite");
    assert.equal(readPowerPreference(env), "auto");
    assert.equal(attributes.get(POWER_ATTRIBUTE), "lite");
  });
}

test("a escolha em memoria pertence ao ambiente: outra janela continua no seu automatico", async () => {
  const a = fakeEnv({ navigator: { platform: "Win32" }, storageThrows: true });
  const b = fakeEnv({ navigator: { platform: "Win32" }, storageThrows: true });
  assert.equal(await setPowerPreference("lite", a.env), "lite");
  assert.equal(await startPowerMode(b.env), "full");
  assert.equal(readPowerPreference(a.env), "lite");
  assert.equal(readPowerPreference(b.env), "auto");
});

function pendingMacHints() {
  const reads = [];
  const navigator = {
    ...chromiumMac({}),
    userAgentData: {
      platform: "macOS",
      getHighEntropyValues: () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
    },
  };
  return { ...fakeEnv({ navigator, storageThrows: true }), reads };
}

test("Mac sem dica pronta liga o leve imediatamente, sem esperar uma pergunta que pode nunca responder", async () => {
  const { env, attributes, reads } = pendingMacHints();
  const pending = startPowerMode(env);
  assert.equal(attributes.get(POWER_ATTRIBUTE), "lite");
  await Promise.resolve();
  assert.equal(reads.length, 1);
  reads[0].resolve({ architecture: "arm" });
  assert.equal(await pending, "full");
});

for (const [first, latest, expected] of [["x86", "arm", "full"], ["arm", "x86", "lite"]]) {
  test(`dicas fora de ordem ${first}/${latest}: so a chamada mais nova decide ${expected}`, async () => {
    const { env, attributes, reads } = pendingMacHints();
    const old = startPowerMode(env);
    await Promise.resolve();
    const current = startPowerMode(env);
    await Promise.resolve();
    assert.equal(reads.length, 2);
    reads[1].resolve({ architecture: latest });
    assert.equal(await current, expected);
    reads[0].resolve({ architecture: first });
    assert.equal(await old, expected, "o chamador antigo tambem recebe o modo vigente");
    assert.equal(attributes.get(POWER_ATTRIBUTE) ?? "full", expected);
  });
}

for (const reject of [false, true]) {
  test(`dica antiga ${reject ? "recusada" : "confirmada"} nao desfaz escolha com escrita bloqueada`, async () => {
    const { env, attributes, reads } = pendingMacHints();
    const old = startPowerMode(env);
    await Promise.resolve();
    assert.equal(await setPowerPreference("full", env), "full");
    if (reject) reads[0].reject(new Error("dica recusada"));
    else reads[0].resolve({ architecture: "x86" });
    assert.equal(await old, "full");
    assert.equal(readPowerPreference(env), "full");
    assert.equal(attributes.has(POWER_ATTRIBUTE), false);
  });
}

test("Automatico pendente nao vence Ligado escolhido depois, mesmo quando nao pode apagar ou gravar", async () => {
  const { env, attributes, reads } = pendingMacHints();
  const automatic = setPowerPreference("auto", env);
  await Promise.resolve();
  assert.equal(await setPowerPreference("lite", env), "lite");
  reads[0].resolve({ architecture: "arm" });
  assert.equal(await automatic, "lite");
  assert.equal(readPowerPreference(env), "lite");
  assert.equal(attributes.get(POWER_ATTRIBUTE), "lite");
});

/*
 * A FOLHA SO CASA NO MODO LEVE.
 *
 * O contrato do modo leve e "Windows, Linux e Mac com chip Apple ficam
 * identicos". A folha garante isso por construcao: toda regra dela comeca no
 * atributo da raiz. Uma regra solta ali vazaria para todo mundo.
 */
test("toda regra de power-lite.css comeca no atributo do modo leve", () => {
  const css = readFileSync(
    new URL("../design-system/power-lite.css", import.meta.url),
    "utf8",
  ).replaceAll(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...css.matchAll(/([^{}]+)\{/g)]
    .map((match) => match[1].trim())
    .filter((selector) => selector && !selector.startsWith("@"));
  assert.ok(selectors.length > 0, "a folha do modo leve esta vazia");
  // Virgula so separa seletor fora de parenteses: `:is(a, b)` e um seletor so.
  const topLevel = (group) => {
    const parts = [];
    let depth = 0;
    let current = "";
    for (const char of group) {
      if (char === "(") depth += 1;
      if (char === ")") depth -= 1;
      if (char === "," && depth === 0) {
        parts.push(current.trim());
        current = "";
      } else current += char;
    }
    parts.push(current.trim());
    return parts;
  };
  for (const group of selectors) {
    for (const selector of topLevel(group)) {
      assert.ok(
        selector.startsWith(`html[${POWER_ATTRIBUTE}="lite"]`),
        `regra fora do modo leve: ${selector}`,
      );
    }
  }
});

/*
 * O MODULO NAO ENTRA NO CAMINHO DE TODA ROTA.
 *
 * O script de Entregas mora perto do teto de 400 KiB por rota
 * (check-web-bundle-budget). Importado estaticamente no main, este modulo
 * pesaria em Windows e Linux para servir so o Mac. O main baixa o modulo no
 * Mac ou quando o aparelho ja escolheu um modo em Configuracoes.
 */
test("main.tsx so baixa o modo leve no Mac ou com escolha gravada", () => {
  const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(main, /^import .*lib\/power-mode/m, "import estatico do modo leve no main");
  assert.match(
    main,
    /if \(\/\^Mac\/\.test\(navigator\.platform\) \|\| powerChoice\) \{\s*void import\("\.\/lib\/power-mode"\)/,
    "o modulo do modo leve precisa ficar atras da checagem do Mac ou da escolha gravada",
  );
  assert.match(main, /localStorage\.getItem\("ros-power"\)/, "a escolha gravada e a mesma chave do modulo");
  assert.equal(POWER_PREFERENCE_KEY, "ros-power");
  assert.match(main, /import "\.\/design-system\/power-lite\.css";/);
});
