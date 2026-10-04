#!/usr/bin/env node
/**
 * Junta a rodada intercalada (comparacao.json) com a regravacao isolada do
 * ocioso (ocioso-isolado.json): na rodada longa, a aba pesada do braco
 * "antes" ainda viva dividia o processo do renderer com a aba seguinte e
 * contaminava o ocioso dela (Entregas: 2,3% e 123 quadros/s de outra aba,
 * contra 0,3% e 0 isolada). O fechamento de aba da bancada passou a esperar
 * a aba sumir; o ocioso das telas afetadas foi medido de novo assim.
 */
import { readFileSync, writeFileSync } from "node:fs";
const base = JSON.parse(readFileSync("lisura-runs/comparacao.json", "utf8"));
const redo = JSON.parse(readFileSync("lisura-runs/ocioso-isolado.json", "utf8"));
for (const arm of Object.keys(base)) {
  for (const screen of redo[arm].screens) {
    const target = base[arm].screens.find((s) => s.id === screen.id);
    if (target && screen.idle) target.idle = { ...screen.idle, source: "ocioso-isolado.json" };
  }
}
writeFileSync("lisura-runs/comparacao-final.json", `${JSON.stringify(base, null, 2)}\n`);
console.log("ok");
