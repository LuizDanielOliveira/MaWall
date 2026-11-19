import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O MOVIMENTO DO CARDAPIO NOVO (onda 9):
 * - o numero que rola (anel de Hoje, conta da Pizza) chega exatamente ao
 *   valor e nunca passa dele;
 * - nenhuma entrada parte de opacidade zero: se o quadro nao avancar, o
 *   conteudo continua visivel (a unica excecao e o selo de salvo, que nasce
 *   e some por desenho);
 * - toda folha com @keyframes tem a guarda de movimento reduzido.
 */
registerTsxHooks();
const { countFrame, easeOutCubic } = await import("../features/cardapio/hooks/use-count-up.ts");

const root = fileURLToPath(new URL("../features/cardapio/", import.meta.url));
function cssFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) cssFiles(path, out);
    else if (entry.endsWith(".css")) out.push(path);
  }
  return out;
}

test("o numero que rola sai do anterior, pousa no valor e nunca passa", () => {
  assert.equal(countFrame(0, 60, 0), 0);
  assert.equal(countFrame(0, 60, 1), 60);
  assert.equal(countFrame(0, 60, 2), 60, "depois do fim fica no valor");
  assert.equal(countFrame(6500, 6000, 1), 6000, "desce tambem");
  let last = 0;
  for (let step = 0; step <= 20; step += 1) {
    const value = countFrame(0, 100, step / 20);
    assert.ok(value >= last && value <= 100, `quadro ${step}`);
    last = value;
  }
  assert.ok(easeOutCubic(0.5) > 0.5, "saida suave: corre no comeco");
});

test("nenhuma entrada do Cardapio novo parte de opacidade zero", () => {
  const offenders = [];
  for (const file of cssFiles(root)) {
    const css = readFileSync(file, "utf8");
    for (const match of css.matchAll(/@keyframes\s+([\w-]+)\s*\{\s*(?:from|0%)[^{]*\{([^}]*)\}/g)) {
      if (match[1] === "cdp-okpop") continue;
      if (/opacity:\s*0(?:\.0+)?\s*;/.test(match[2])) offenders.push(`${file}: ${match[1]}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("toda folha com @keyframes tem a guarda de movimento reduzido", () => {
  for (const file of cssFiles(root)) {
    const css = readFileSync(file, "utf8");
    if (!/@keyframes/.test(css)) continue;
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)/, file);
  }
});
