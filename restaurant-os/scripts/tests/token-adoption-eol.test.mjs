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
