/**
 * Worker do motion do login: monta o filme (film.js + a arte) e calcula, fora do
 * thread principal, a abertura (as camadas do quadro 382) e os remendos dos 480
 * quadros do laço (motion-frames.js), em lotes pequenos para o login começar a
 * tocar logo. Depois do último lote o thread principal encerra o worker: o filme
 * só existe aqui, e só enquanto calcula.
 *
 * Mensagens (para o thread principal):
 *   { type: "key", frame, total, keys, layers }       abertura, uma string por camada
 *   { type: "patches", first, ops: [...] }             remendos dos quadros first, first+1…
 *   { type: "done", ms, bytes }                        o laço inteiro já saiu
 *   { type: "error", message }
 */
import { loadArt } from "./art-loader.js";
import { buildFilm } from "./film.js";
import { createPatchSource, START_FRAME } from "./motion-frames.js";
import * as C1 from "./art/C1.mjs";
import * as C2 from "./art/C2.mjs";
import * as C3 from "./art/C3.mjs";
import * as E1 from "./art/E1.mjs";
import * as E2 from "./art/E2.mjs";
import * as E4 from "./art/E4.mjs";
import * as E5 from "./art/E5.mjs";
import * as K1 from "./art/K1.mjs";
import * as K2 from "./art/K2.mjs";
import * as S1 from "./art/S1.mjs";
import * as S2 from "./art/S2.mjs";
import * as S3 from "./art/S3.mjs";
import * as figurantes from "./art/figurantes.mjs";
import * as index from "./art/index.mjs";
import * as pessoa from "./art/pessoa.mjs";

/** Os mesmos módulos que as ferramentas de art/login-motion-flat acham em art/. */
const MODULES = {
  "art/C1.mjs": C1,
  "art/C2.mjs": C2,
  "art/C3.mjs": C3,
  "art/E1.mjs": E1,
  "art/E2.mjs": E2,
  "art/E4.mjs": E4,
  "art/E5.mjs": E5,
  "art/K1.mjs": K1,
  "art/K2.mjs": K2,
  "art/S1.mjs": S1,
  "art/S2.mjs": S2,
  "art/S3.mjs": S3,
  "art/figurantes.mjs": figurantes,
  "art/index.mjs": index,
  "art/pessoa.mjs": pessoa,
};

const FIRST_BATCH = 8;
const BATCH = 24;
const yieldToEvents = () => new Promise((done) => setTimeout(done, 0));

async function run(start) {
  const t0 = performance.now();
  const art = await loadArt({ list: Object.keys(MODULES), importer: (file) => MODULES[file] });
  const source = createPatchSource(buildFilm({ art }), { start });
  self.postMessage({ type: "key", frame: source.start, total: source.total, keys: source.keys, layers: source.keyframe });
  let bytes = source.keyframe.reduce((sum, layer) => sum + layer.length, 0);
  let first = null;
  let batch = [];
  let size = FIRST_BATCH;
  for (let next = source.next(); next; next = source.next()) {
    if (first === null) first = next.frame;
    batch.push(next.ops);
    for (const value of next.ops) if (typeof value === "string") bytes += value.length;
    if (batch.length >= size) {
      self.postMessage({ type: "patches", first, ops: batch });
      first = null;
      batch = [];
      size = BATCH;
      await yieldToEvents();
    }
  }
  if (batch.length) self.postMessage({ type: "patches", first, ops: batch });
  self.postMessage({ type: "done", ms: Math.round(performance.now() - t0), bytes });
}

self.addEventListener("message", (event) => {
  if (event.data?.type !== "start") return;
  run(Number.isInteger(event.data.start) ? event.data.start : START_FRAME).catch((error) => {
    self.postMessage({ type: "error", message: String(error?.message || error) });
  });
});
