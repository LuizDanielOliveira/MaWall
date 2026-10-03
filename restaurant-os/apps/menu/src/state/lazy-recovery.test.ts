import assert from "node:assert/strict";
import test from "node:test";
import { failedChunkRetryUrl } from "./lazy-recovery.ts";

const origin = "https://pedir.mawall.com.br";
const failure = (url: string) =>
  new TypeError(`Failed to fetch dynamically imported module: ${url}`);

test("failed own chunk receives one fresh URL per explicit attempt", () => {
  const path = `${origin}/assets/AddressStep-j8IwwKwm.js`;
  assert.equal(
    failedChunkRetryUrl(failure(path), "AddressStep", origin, 1),
    `${path}?mawall_retry=1`,
  );
  assert.equal(
    failedChunkRetryUrl(
      failure(`${path}?mawall_retry=1`),
      "AddressStep",
      origin,
      2,
    ),
    `${path}?mawall_retry=2`,
  );
});

test("an error cannot make retry import other origins, screens, paths or credentials", () => {
  for (const url of [
    "https://evil.example/assets/AddressStep-j8IwwKwm.js",
    `${origin}/assets/CheckoutScreen-j8IwwKwm.js`,
    `${origin}/api/AddressStep-j8IwwKwm.js`,
    `${origin}/assets/AddressStep-j8IwwKwm.css`,
    `${origin}/assets/AddressStep-j8IwwKwm.js?token=secret`,
    `${origin}/assets/AddressStep-j8IwwKwm.js#fragment`,
    "https://user:password@pedir.mawall.com.br/assets/AddressStep-j8IwwKwm.js",
    `${origin}/assets/../AddressStep-j8IwwKwm.js`,
    `${origin}/assets/%41ddressStep-j8IwwKwm.js`,
    "javascript:alert(1)",
    "data:text/javascript,alert(1)",
    "/assets/AddressStep-j8IwwKwm.js",
  ])
    assert.equal(
      failedChunkRetryUrl(failure(url), "AddressStep", origin, 1),
      null,
      url,
    );
});

test("ordinary render errors, CSS preloads and missing origin do not produce imports", () => {
  for (const error of [
    new RangeError("invalid date"),
    new Error("Unable to preload CSS for /assets/AddressStep-j8IwwKwm.css"),
    {
      message: `Failed to fetch dynamically imported module: ${origin}/assets/AddressStep-j8IwwKwm.js`,
    },
  ])
    assert.equal(failedChunkRetryUrl(error, "AddressStep", origin, 1), null);
  assert.equal(
    failedChunkRetryUrl(
      failure(`${origin}/assets/AddressStep-j8IwwKwm.js`),
      "AddressStep",
      null,
      1,
    ),
    null,
  );
});

/*
 * O DEPLOY QUE QUEBRAVA A ABA ABERTA (X13, 02/10/2026): a recarga UNICA
 * quando a loja publicada mudou. A decisao inteira mora em
 * `reloadForNewRelease`, testada aqui sem navegador; a composicao com o
 * `React.lazy` e a tela de falha esta em `public-error-boundary.behavior.test.ts`.
 */
import { guardDeployReload, isChunkLoadFailure, reloadForNewRelease } from "./lazy-recovery.ts";

function runtime(published: string | null, current: string | null, storage: Map<string, string> | "throws" = new Map()) {
  const reloads: number[] = [];
  return {
    reloads,
    env: {
      origin: () => origin,
      importModule: async () => { throw new Error("not used"); },
      published: async () => published,
      current: () => current,
      reload: () => { reloads.push(1); },
      storage: () => storage === "throws"
        ? { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } }
        : { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } },
    },
  };
}

test("a loja publicada mudou: recarrega UMA vez por versao alvo, e a marca impede o laco", async () => {
  const storage = new Map<string, string>();
  const first = runtime("2026-10-02T10:00:00.000Z", "2026-10-01T09:00:00.000Z", storage);
  assert.equal(await reloadForNewRelease(first.env), true);
  assert.equal(first.reloads.length, 1);
  assert.equal(storage.get("shop:release-reload:v1"), "2026-10-02T10:00:00.000Z");
  // A pagina nova AINDA nao acha o pedaco (CDN atrasada): nada de segunda recarga.
  const again = runtime("2026-10-02T10:00:00.000Z", "2026-10-01T09:00:00.000Z", storage);
  assert.equal(await reloadForNewRelease(again.env), false);
  assert.equal(again.reloads.length, 0);
  // Outro deploy depois disso e outra versao alvo: pode recarregar de novo.
  const later = runtime("2026-10-02T15:00:00.000Z", "2026-10-02T10:00:00.000Z", storage);
  assert.equal(await reloadForNewRelease(later.env), true);
});

test("mesma versao, versao desconhecida ou pagina sem carimbo: nao recarrega (a nova tentativa decide)", async () => {
  for (const [published, current] of [["A", "A"], [null, "A"], ["B", null]] as const) {
    const probe = runtime(published, current);
    assert.equal(await reloadForNewRelease(probe.env), false);
    assert.equal(probe.reloads.length, 0);
  }
  // `/version.json` que falha (rede, 5xx) nunca vira recarga.
  const failing = runtime("B", "A");
  failing.env.published = async () => { throw new TypeError("Failed to fetch"); };
  assert.equal(await reloadForNewRelease(failing.env), false);
});

test("sem onde guardar a marca, recarregar poderia virar laco: nao recarrega", async () => {
  const probe = runtime("B", "A", "throws");
  assert.equal(await reloadForNewRelease(probe.env), false);
  assert.equal(probe.reloads.length, 0);
});

test("com um envio de pedido no ar a recarga automatica nunca acontece", async () => {
  try {
    guardDeployReload(() => false);
    const probe = runtime("B", "A");
    assert.equal(await reloadForNewRelease(probe.env), false);
    assert.equal(probe.reloads.length, 0);
  } finally {
    guardDeployReload(() => true);
  }
});

test("so falha de BUSCA de tela entra na recuperacao — erro de render nao", () => {
  assert.equal(isChunkLoadFailure(new TypeError("Failed to fetch dynamically imported module: https://x/assets/A-1.js")), true);
  assert.equal(isChunkLoadFailure(new TypeError("Importing a module script failed.")), true);
  assert.equal(isChunkLoadFailure(new TypeError("error loading dynamically imported module: https://x/assets/A-1.js")), true);
  assert.equal(isChunkLoadFailure(new Error("Unable to preload CSS for /assets/A-1.css")), true);
  assert.equal(isChunkLoadFailure(new RangeError("invalid date")), false);
  assert.equal(isChunkLoadFailure({ message: "Failed to fetch dynamically imported module: x" }), false);
});
