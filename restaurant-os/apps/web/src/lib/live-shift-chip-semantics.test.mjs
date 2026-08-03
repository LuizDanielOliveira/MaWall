import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

const [chipSource, stylesSource, ptBrSource, enUsSource] = await Promise.all([
  readFile(
    new URL("../components/layout/LiveShiftChip.tsx", import.meta.url),
    "utf8",
  ),
  readFile(
    new URL("../components/layout/live-shift-chip.css", import.meta.url),
    "utf8",
  ),
  Promise.resolve(readCatalogSource("pt-BR")),
  Promise.resolve(readCatalogSource("en-US")),
]);

test("live chip keeps sync and shift as independent states", () => {
  assert.match(chipSource, /stateConnected[\s\S]+defaultValue: "Sincronizado"/);
  assert.match(chipSource, /shell\.live\.shiftClosed/);
  assert.doesNotMatch(chipSource, /defaultValue: "AO VIVO"/);
  assert.doesNotMatch(chipSource, /defaultValue: "Sem turno aberto"/);

  assert.match(ptBrSource, /stateConnected: "Sincronizado"/);
  assert.match(ptBrSource, /shiftClosed: "Turno fechado"/);
  assert.match(enUsSource, /stateConnected: "Synced"/);
  assert.match(enUsSource, /shiftClosed: "Shift closed"/);
});

test("known closed shift exposes the existing cash flow as an open action", () => {
  assert.match(chipSource, /\{canCloseShift && shiftKnown && \(/);
  assert.match(chipSource, /data-variant=\{hasOpenShift \? "close" : "open"\}/);
  assert.match(chipSource, /shell\.live\.openShift/);
  assert.match(chipSource, /onGoToCash\(\)/);
  assert.match(stylesSource, /\.lsc-shift-action\[data-variant="open"\]/);
  assert.match(stylesSource, /\.lsc-shift-action\[data-variant="close"\]/);
});
