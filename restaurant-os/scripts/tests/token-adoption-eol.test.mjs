/**
 * A catraca de bytes do substrato legado (scripts/check-token-adoption.mjs)
 * media `statSync().size`, e no Windows a worktree e CRLF enquanto o objeto do
 * git, o CI e o container do gate sao LF. So no substrato isso valia ~17,4 KB
 * de penalidade FANTASMA — 17x a tolerancia de 1 KiB — e a catraca decidia por
 * fim de linha em vez de por CSS: em 15/08/2026 o substrato tinha ENCOLHIDO
 * 15 KB e o gate reportou crescimento.
 *
 * Este contrato existe para que ninguem "otimize" a normalizacao de volta.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  BASELINE_PATH,
  SUBSTRATE_FILES,
  WEB_SRC,
  normalizedByteLength,
} from "../check-token-adoption.mjs";

test("a medicao de bytes ignora o fim de linha", () => {
  const dir = mkdtempSync(join(tmpdir(), "token-adoption-eol-"));
  try {
    const lines = [":root{", "  --a: 1px;", "  --b: 2px;", "}", ""];
    const lf = join(dir, "lf.css");
    const crlf = join(dir, "crlf.css");
    writeFileSync(lf, lines.join("\n"));
    writeFileSync(crlf, lines.join("\r\n"));

    // Precondicao: os arquivos SAO diferentes em bytes crus de disco.
    assert.ok(
      readFileSync(crlf).length > readFileSync(lf).length,
      "o fixture CRLF precisa ser maior em disco, senao o teste nao prova nada",
    );
    assert.equal(normalizedByteLength(crlf), normalizedByteLength(lf));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a medicao de bytes ignora a grafia da unidade de tipografia", () => {
  // px -> rem e migracao MECANICA: `11px` e `0.6875rem` pintam o mesmo pixel
  // no padrao de 16px, mas a grafia custa 5 bytes a mais. Sem esta
  // normalizacao a catraca do substrato reprovaria a migracao inteira do
  // painel (+3.527 bytes) sem uma regra de CSS ter sido acrescentada.
  const dir = mkdtempSync(join(tmpdir(), "token-adoption-unit-"));
  try {
    const px = join(dir, "px.css");
    const rem = join(dir, "rem.css");
    writeFileSync(
      px,
      ".a{font-size:11px}.b{font:700 12.5px/1 serif}.c{padding:11px}\n",
    );
    writeFileSync(
      rem,
      ".a{font-size:0.6875rem}.b{font:700 0.78125rem/1 serif}.c{padding:11px}\n",
    );

    // Precondicao: em bytes crus os dois arquivos SAO diferentes.
    assert.ok(
      readFileSync(rem).length > readFileSync(px).length,
      "o fixture em rem precisa ser maior em disco, senao o teste nao prova nada",
    );
    assert.equal(normalizedByteLength(rem), normalizedByteLength(px));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a normalizacao so alcanca tipografia — o resto conta byte a byte", () => {
  // A catraca continua exata para tudo que nao e `font-size`/`font`: um raio
  // ou um espacamento escrito em rem NAO ganha desconto de grafia.
  const dir = mkdtempSync(join(tmpdir(), "token-adoption-unit-scope-"));
  try {
    const antes = join(dir, "antes.css");
    const depois = join(dir, "depois.css");
    writeFileSync(antes, ".a{border-radius:8px}\n");
    writeFileSync(depois, ".a{border-radius:0.5rem}\n");
    assert.ok(
      normalizedByteLength(depois) > normalizedByteLength(antes),
      "so a tipografia e normalizada; outras propriedades contam a grafia real",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a baseline gravada esta na unidade normalizada em LF", () => {
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  assert.equal(baseline.substrateBytesUnit, "lf-normalized");

  const measured = SUBSTRATE_FILES.reduce(
    (total, rel) => total + normalizedByteLength(join(WEB_SRC, rel)),
    0,
  );
  // Regravar a baseline com uma versao revertida do script (bytes crus, CRLF)
  // deixaria este numero acima do medido e reprovaria aqui.
  assert.equal(
    baseline.substrateBytes,
    measured,
    "baseline fora da unidade LF: regrave com `pnpm check:web:tokens:update`",
  );
});
