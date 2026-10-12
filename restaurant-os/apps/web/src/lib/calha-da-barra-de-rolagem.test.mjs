import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * A CALHA QUE A SINAPSE E ENTREGAS TIRAM DO `html` (12/10/2026).
 *
 * Sem a calha, a barra do topo cresce 12px e os botoes da direita pulavam a
 * cada troca de tela. `publishGutterCompensation` mede a calha antes de ela
 * sair e publica a largura em `--ros-gutter-comp`, que a barra soma ao respiro.
 *
 * A primeira versao mediu `clientWidth`, que no Chromium IGNORA a calha
 * reservada enquanto nao ha barra visivel: a compensacao saia 0 e os botoes da
 * Sinapse ficavam 12px a direita dos das outras telas (visto no print). Este
 * contrato executa o modulo real com um `html` medido como no navegador.
 */

const requireFromApp = createRequire(import.meta.url);
const esbuild = createRequire(requireFromApp.resolve("vite/package.json"))(
  "esbuild",
);

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".ts")) {
      const file = fileURLToPath(url);
      const { code } = esbuild.transformSync(readFileSync(file, "utf8"), {
        loader: "ts",
        format: "esm",
        sourcefile: file,
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { publishGutterCompensation } = await import("./scrollbar-gutter.ts");

/** Um `html` como o do Chromium: `clientWidth` cheio, a caixa sem a calha. */
function fakeRoot({ client, box }) {
  const props = new Map();
  return {
    clientWidth: client,
    getBoundingClientRect: () => ({ width: box }),
    style: {
      setProperty: (name, value) => props.set(name, value),
      removeProperty: (name) => props.delete(name),
      getPropertyValue: (name) => props.get(name) ?? "",
    },
  };
}

function withWindow(innerWidth, run) {
  const previous = globalThis.window;
  globalThis.window = { innerWidth };
  try {
    run();
  } finally {
    globalThis.window = previous;
  }
}

test("mede a calha pela caixa do html, nao pelo clientWidth", () => {
  withWindow(1919, () => {
    const root = fakeRoot({ client: 1919, box: 1907 });
    const release = publishGutterCompensation(root);
    assert.equal(root.style.getPropertyValue("--ros-gutter-comp"), "12px");
    release();
    assert.equal(root.style.getPropertyValue("--ros-gutter-comp"), "");
  });
});

test("barra sobreposta: calha zero, a barra do topo nao muda", () => {
  withWindow(1440, () => {
    const root = fakeRoot({ client: 1440, box: 1440 });
    publishGutterCompensation(root);
    assert.equal(root.style.getPropertyValue("--ros-gutter-comp"), "0px");
  });
});

test("diferenca grande nao e calha (zoom de pinca): nao empurra a barra", () => {
  withWindow(1180, () => {
    const root = fakeRoot({ client: 1180, box: 820 });
    publishGutterCompensation(root);
    assert.equal(root.style.getPropertyValue("--ros-gutter-comp"), "0px");
  });
});
