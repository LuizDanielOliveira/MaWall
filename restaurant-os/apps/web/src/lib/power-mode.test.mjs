import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  POWER_ATTRIBUTE,
  POWER_PREFERENCE_KEY,
  resolvePowerMode,
  startPowerMode,
} from "./power-mode.js";

/** Ambiente de mentira: raiz que registra o atributo, armazenamento e navegador. */
function fakeEnv({ stored = null, navigator = {}, storageThrows = false } = {}) {
  const attributes = new Map();
  return {
    attributes,
    env: {
      localStorage: {
        getItem(key) {
          assert.equal(key, POWER_PREFERENCE_KEY);
          if (storageThrows) throw new Error("SecurityError");
          return stored;
        },
      },
      navigator,
      document: {
        documentElement: {
          setAttribute(name, value) {
            attributes.set(name, value);
          },
        },
      },
    },
  };
}

function macNavigator(architecture, { reject = false } = {}) {
  return {
    userAgentData: {
      platform: "macOS",
      getHighEntropyValues: async (hints) => {
        assert.deepEqual(hints, ["architecture"]);
        if (reject) throw new Error("dica recusada");
        return { platform: "macOS", architecture };
      },
    },
  };
}

const neverAsked = () => assert.fail("perguntou a arquitetura fora do Mac");

test("so o Mac Intel liga o automatico", () => {
  assert.equal(resolvePowerMode(null, { platform: "macOS", architecture: "x86" }), "lite");
  assert.equal(resolvePowerMode(null, { platform: "macOS", architecture: "arm" }), "full");
  assert.equal(resolvePowerMode(null, { platform: "Windows", architecture: "x86" }), "full");
  assert.equal(resolvePowerMode(null, { platform: "Linux", architecture: "x86" }), "full");
  // Sem dica (Safari, navegador antigo): na duvida, o painel de sempre.
  assert.equal(resolvePowerMode(null, null), "full");
  assert.equal(resolvePowerMode(null, {}), "full");
});

test("a preferencia gravada no aparelho vence o automatico", () => {
  assert.equal(resolvePowerMode("full", { platform: "macOS", architecture: "x86" }), "full");
  assert.equal(resolvePowerMode("lite", { platform: "Windows" }), "lite");
  assert.equal(resolvePowerMode("qualquer", { platform: "macOS", architecture: "x86" }), "lite");
});

test("Windows, Linux e Safari ficam no modo cheio, sem atributo e sem perguntar", async () => {
  for (const navigator of [
    { userAgentData: { platform: "Windows", getHighEntropyValues: neverAsked } },
    { userAgentData: { platform: "Linux", getHighEntropyValues: neverAsked } },
    {},
  ]) {
    const { env, attributes } = fakeEnv({ navigator });
    assert.equal(await startPowerMode(env), "full");
    assert.equal(attributes.has(POWER_ATTRIBUTE), false);
  }
});

test("Mac Intel liga o modo leve; Mac com chip Apple nao", async () => {
  const intel = fakeEnv({ navigator: macNavigator("x86") });
  assert.equal(await startPowerMode(intel.env), "lite");
  assert.equal(intel.attributes.get(POWER_ATTRIBUTE), "lite");

  const apple = fakeEnv({ navigator: macNavigator("arm") });
  assert.equal(await startPowerMode(apple.env), "full");
  assert.equal(apple.attributes.has(POWER_ATTRIBUTE), false);
});

test("dica recusada no Mac nao derruba o boot: fica no modo cheio", async () => {
  const { env, attributes } = fakeEnv({ navigator: macNavigator("x86", { reject: true }) });
  assert.equal(await startPowerMode(env), "full");
  assert.equal(attributes.has(POWER_ATTRIBUTE), false);
});

test("preferencia gravada aplica na hora, sem perguntar ao navegador", async () => {
  const lite = fakeEnv({
    stored: "lite",
    navigator: { userAgentData: { platform: "Windows", getHighEntropyValues: neverAsked } },
  });
  const pending = startPowerMode(lite.env);
  // Sincrono: o atributo ja esta la quando a chamada volta.
  assert.equal(lite.attributes.get(POWER_ATTRIBUTE), "lite");
  assert.equal(await pending, "lite");

  const full = fakeEnv({ stored: "full", navigator: macNavigator("x86") });
  assert.equal(await startPowerMode(full.env), "full");
  assert.equal(full.attributes.has(POWER_ATTRIBUTE), false);
});

test("armazenamento bloqueado segue o automatico", async () => {
  const { env } = fakeEnv({ storageThrows: true, navigator: macNavigator("x86") });
  assert.equal(await startPowerMode(env), "lite");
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
 * O script de Entregas estava a 0,25 KiB do teto de 400 KiB por rota
 * (check-web-bundle-budget). Importado estaticamente no main, este modulo
 * estourava o teto em Windows e Linux para servir so o Mac.
 */
test("main.tsx so baixa o modo leve no Mac", () => {
  const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(main, /^import .*lib\/power-mode/m, "import estatico do modo leve no main");
  assert.match(
    main,
    /if \(\/\^Mac\/\.test\(navigator\.platform\)\) \{\s*void import\("\.\/lib\/power-mode"\)/,
    "o modulo do modo leve precisa ficar atras da checagem do Mac",
  );
  assert.match(main, /import "\.\/design-system\/power-lite\.css";/);
});
