// Rebaseline CIRURGICO das baselines estruturais do gate do painel.
//
// Le as evidencias da matriz completa ANTES e DEPOIS da mudanca (mesma
// maquina, mesmo navegador), calcula o que a mudanca alterou em cada entrada
// (B -> A) e aplica SO essa transformacao a entrada da baseline (L, gravada no
// container Linux). Nada que a mudanca nao tocou muda: as regressoes que ja
// existiam (L != B) continuam la.
//
// Uso: node rebase.mjs <theme> <before-dir> <after-dir> <baseline.json> [--write]
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [theme, beforeDir, afterDir, baselinePath, ...flags] = process.argv.slice(2);
const write = flags.includes("--write");
const { structuralContractDifferences } = await import(
  pathToFileURL(
    "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/scripts/lib/structural-visual-contract.mjs",
  ).href
);

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );

function contractOf(result) {
  const structure = result.visual.structure;
  return {
    path: result.path,
    viewport: result.viewport,
    readySelector: result.readySelector,
    readyVisible: structure.readyVisible,
    readyElement: structure.readyElement
      ? {
          tag: structure.readyElement.tag,
          id: structure.readyElement.id,
          classes: structure.readyElement.classes,
        }
      : null,
    mainVisible: structure.mainVisible,
    h1Text: structure.h1Text,
    stableVisibleTextLengthBand:
      Math.floor(
        Math.max(0, structure.visibleTextLength - (structure.volatileTextLength ?? 0)) / 32,
      ) * 32,
    visibleInteractiveCount: structure.visibleInteractiveCount,
    visibleSectionCount: structure.visibleSectionCount,
    visibleDialogCount: structure.visibleDialogCount,
    visibleLandmarkCount: structure.visibleLandmarkCount,
    visualAnchors: structure.visualAnchors,
  };
}

function load(dir) {
  const map = new Map();
  for (const file of walk(dir).filter((name) => /case-.*\.json$/.test(name))) {
    const doc = JSON.parse(readFileSync(file, "utf8"));
    if (!doc.result) {
      // Caso que caiu (ex.: CDP_WEBSOCKET_CONNECTION_FAILED): fica sem
      // evidencia; so entra por --after-override medido isolado.
      console.error(`caso sem resultado: ${doc.case?.id} (${doc.error})`);
      continue;
    }
    const contract = contractOf(doc.result);
    map.set(`${contract.viewport}:${contract.path}`, {
      contract,
      textLength: doc.result.visual.structure.visibleTextLength - (doc.result.visual.structure.volatileTextLength ?? 0),
    });
  }
  return map;
}

const identity = (anchor) => {
  const { rect4: _rect, ...rest } = anchor;
  return JSON.stringify(rest);
};
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// Alinhamento por LCS das identidades (tag, id, classes, cores, raio).
function align(left, right) {
  const n = left.length;
  const m = right.length;
  const table = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1)
    for (let j = m - 1; j >= 0; j -= 1)
      table[i][j] =
        identity(left[i]) === identity(right[j])
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (identity(left[i]) === identity(right[j])) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) i += 1;
    else j += 1;
  }
  return pairs;
}

const before = load(beforeDir);
const after = load(afterDir);
// Casos que a matriz completa nao chegou a gravar (queda do CDP) e foram
// medidos isolados por uma copia do gate com baseline em scratch.
const overrideFlag = flags.find((flag) => flag.startsWith("--after-override="));
if (overrideFlag) {
  const [file, ...keys] = overrideFlag.slice("--after-override=".length).split(",");
  const measured = JSON.parse(readFileSync(file, "utf8")).entries;
  for (const key of keys) {
    if (after.has(key)) throw new Error(`override de caso que ja existe: ${key}`);
    after.set(key, { contract: measured[key].contract, textLength: "(medido isolado)" });
  }
}
const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
const report = [];
const preexisting = [];
const postFailures = [];
let changed = 0;

for (const [key, entry] of Object.entries(baseline.entries)) {
  const B = before.get(key)?.contract;
  const A = after.get(key)?.contract;
  if (!B || !A) {
    report.push({ key, note: "sem evidencia antes/depois" });
    continue;
  }
  const L = entry.contract;
  const beforeDiff = structuralContractDifferences(L, B);
  if (beforeDiff.length) preexisting.push({ key, differences: beforeDiff });
  if (JSON.stringify(A) === JSON.stringify(B)) {
    const after0 = structuralContractDifferences(L, A);
    if (after0.length) postFailures.push({ key, differences: after0 });
    continue;
  }

  const next = structuredClone(L);
  const notes = [];
  for (const field of [
    "readyVisible",
    "readyElement",
    "mainVisible",
    "h1Text",
  ]) {
    if (JSON.stringify(A[field]) !== JSON.stringify(B[field])) {
      notes.push(`${field}: ${JSON.stringify(B[field])} -> ${JSON.stringify(A[field])} (REVISAR)`);
      next[field] = A[field];
    }
  }
  for (const field of [
    "visibleInteractiveCount",
    "visibleSectionCount",
    "visibleDialogCount",
    "visibleLandmarkCount",
  ]) {
    const delta = A[field] - B[field];
    if (delta) {
      next[field] = L[field] + delta;
      notes.push(`${field}: ${L[field]} -> ${next[field]} (windows ${B[field]} -> ${A[field]})`);
    }
  }
  if (A.stableVisibleTextLengthBand !== B.stableVisibleTextLengthBand) {
    // O texto visivel nao depende do sistema operacional: quando a faixa da
    // baseline e a mesma de antes, a faixa nova e a medida agora. Quando ja
    // divergia (regressao antiga), aplica-se so o deslocamento.
    next.stableVisibleTextLengthBand =
      L.stableVisibleTextLengthBand === B.stableVisibleTextLengthBand
        ? A.stableVisibleTextLengthBand
        : L.stableVisibleTextLengthBand + (A.stableVisibleTextLengthBand - B.stableVisibleTextLengthBand);
    notes.push(
      `stableVisibleTextLengthBand: ${L.stableVisibleTextLengthBand} -> ${next.stableVisibleTextLengthBand} (windows ${B.stableVisibleTextLengthBand} -> ${A.stableVisibleTextLengthBand}; texto ${before.get(key).textLength} -> ${after.get(key).textLength})`,
    );
  }

  // Ancoras: B -> A por identidade.
  const ba = align(B.visualAnchors, A.visualAnchors);
  const bToA = new Map(ba);
  const aFromB = new Set(ba.map(([, j]) => j));
  const lb = align(L.visualAnchors, B.visualAnchors);
  const bToL = new Map(lb.map(([i, j]) => [j, i]));
  const removedB = B.visualAnchors
    .map((_, index) => index)
    .filter((index) => !bToA.has(index));
  const addedA = A.visualAnchors
    .map((_, index) => index)
    .filter((index) => !aFromB.has(index));
  // Edita L no lugar: tira o que saiu de B, desloca o que se moveu de B para
  // A, mantem intacto o que L tem e B nao (regressao antiga) e poe as ancoras
  // novas de A logo depois da vizinha que veio de B.
  const lToB = new Map(lb);
  const label = (anchor) => {
    const parsed = JSON.parse(identity(anchor));
    return parsed.classes.join(".") || parsed.tag;
  };
  const newAnchors = [];
  const placedAfterB = new Map(); // bi -> posicao em newAnchors
  for (let li = 0; li < L.visualAnchors.length; li += 1) {
    const bi = lToB.get(li);
    if (bi === undefined) {
      notes.push(`L[${li}] ${label(L.visualAnchors[li])} sem par em B (regressao antiga, mantida) (REVISAR)`);
      newAnchors.push(structuredClone(L.visualAnchors[li]));
      continue;
    }
    if (!bToA.has(bi)) {
      notes.push(`ancora removida L[${li}] ${label(L.visualAnchors[li])}`);
      continue;
    }
    const anchor = structuredClone(L.visualAnchors[li]);
    const rb = B.visualAnchors[bi].rect4;
    const ra = A.visualAnchors[bToA.get(bi)].rect4;
    const moved = [];
    for (const axis of ["x", "y", "width", "height"]) {
      const delta = ra[axis] - rb[axis];
      if (delta) {
        anchor.rect4[axis] += delta;
        moved.push(`${axis}${delta > 0 ? "+" : ""}${delta}`);
      }
    }
    if (moved.length) notes.push(`ancora L[${li}] ${label(anchor)}: ${moved.join(" ")}`);
    newAnchors.push(anchor);
    placedAfterB.set(bi, newAnchors.length - 1);
  }
  for (const bi of removedB)
    if (!bToL.has(bi)) notes.push(`ancora removida B[${bi}] ${label(B.visualAnchors[bi])} sem par em L (REVISAR)`);
  const aToB = new Map(ba.map(([i, j]) => [j, i]));
  let inserted = 0;
  for (const j of addedA) {
    let at = 0;
    for (let k = j - 1; k >= 0; k -= 1) {
      if (aToB.has(k) && placedAfterB.has(aToB.get(k))) {
        at = placedAfterB.get(aToB.get(k)) + 1 + inserted;
        break;
      }
    }
    newAnchors.splice(at, 0, structuredClone(A.visualAnchors[j]));
    inserted += 1;
    notes.push(`ancora nova A[${j}] ${label(A.visualAnchors[j])} na posicao ${at} (medida windows)`);
  }
  next.visualAnchors = newAnchors;

  changed += 1;
  entry.contract = next;
  entry.signatureSha256 = sha256(Buffer.from(JSON.stringify(next), "utf8"));
  report.push({ key, notes });
  const afterDiff = structuralContractDifferences(next, A);
  if (afterDiff.length) postFailures.push({ key, differences: afterDiff });
}

console.log(JSON.stringify({ theme, changed, report, preexisting, postFailures }, null, 2));
if (write) writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, "utf8");
