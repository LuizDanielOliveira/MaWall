import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * O PORTAO LOCAL RODA OS TESTES DO APP DESKTOP.
 *
 * Ate 24/09/2026 os testes de `apps/desktop` (preload, IPC, permissoes,
 * impressao e spooler, com o Electron simulado) nao rodavam em portao nenhum.
 * Esta prova prende a etapa pelo nome, comando e argumentos exatos, sem
 * `knownFailure` nem `exige`, e a posicao dela entre os pacotes, para que ela
 * nao saia nem vire decoracao sem que alguem escreva por que.
 */
const gate = readFileSync(
  new URL("../gate-local.mjs", import.meta.url),
  "utf8",
);
const desktopPackage = JSON.parse(
  readFileSync(
    new URL("../../apps/desktop/package.json", import.meta.url),
    "utf8",
  ),
);

const DESKTOP_STAGE =
  /\{\s*(?:\/\/[^\n]*\n\s*)*nome: "app desktop \(Electron com runtime simulado\)",\s*comando: "pnpm",\s*args: \["--filter", "@restaurant-os\/desktop", "test"\],\s*\},/;

test("o portao tem a etapa do app desktop, com comando e argumentos exatos", () => {
  assert.match(gate, DESKTOP_STAGE);
  assert.equal(
    gate.match(/nome: "app desktop \(Electron com runtime simulado\)"/g)
      ?.length,
    1,
    "a etapa do app desktop precisa ser unica",
  );
});

test("a etapa do app desktop fica entre a sincronizacao offline e o cliente Prisma", () => {
  const offline = gate.indexOf('nome: "sincronizacao offline"');
  const desktop = gate.search(DESKTOP_STAGE);
  const prisma = gate.indexOf('nome: "cliente Prisma gerado no clone limpo"');
  assert.ok(offline >= 0 && desktop >= 0 && prisma >= 0);
  assert.ok(offline < desktop && desktop < prisma);
});

test("`pnpm --filter @restaurant-os/desktop test` roda os testes do app, nao um no-op", () => {
  assert.equal(desktopPackage.name, "@restaurant-os/desktop");
  assert.equal(desktopPackage.scripts.test, "node --test test/*.test.cjs");
});
