// Aplica a baseline ESCURA a mesma transformacao medida no tema claro.
//
// Por que: a mudanca (tirar o botao flutuante da Sinapse) e de estrutura,
// nao de cor — no claro ela foi, entrada por entrada, so "tira a ancora
// .sinapse-fab, um controle interativo a menos e a faixa de texto que os 19
// caracteres do rotulo cruzam". A passada escura ANTES desta mudanca saiu com
// ruido (4 entradas com estado transitorio que nem L nem o depois tem), entao
// o B->A escuro nao serve de regua; o depois escuro serve de PROVA (ver o
// relatorio no fim).
//
// Uso: node rebase-from-light.mjs <light-before> <light-after> <light-baseline>
//        <dark-baseline> <dark-after-dir> [--after-override=file,key...] [--write]
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [lightBefore, lightAfter, lightBaselinePath, darkBaselinePath, darkAfterDir, ...flags] =
  process.argv.slice(2);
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
      ? { tag: structure.readyElement.tag, id: structure.readyElement.id, classes: structure.readyElement.classes }
      : null,
    mainVisible: structure.mainVisible,
    h1Text: structure.h1Text,
    stableVisibleTextLengthBand:
      Math.floor(Math.max(0, structure.visibleTextLength - (structure.volatileTextLength ?? 0)) / 32) * 32,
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
    if (!doc.result) continue;
    const contract = contractOf(doc.result);
    map.set(`${contract.viewport}:${contract.path}`, contract);
  }
  return map;
}
const isFab = (anchor) => anchor.classes?.includes("sinapse-fab");
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const B = load(lightBefore);
const A = load(lightAfter);
const lightBaseline = JSON.parse(readFileSync(lightBaselinePath, "utf8"));
const dark = JSON.parse(readFileSync(darkBaselinePath, "utf8"));
const darkAfter = load(darkAfterDir);
const overrideFlag = flags.find((flag) => flag.startsWith("--after-override="));
if (overrideFlag) {
  const [file, ...keys] = overrideFlag.slice("--after-override=".length).split(",");
  const measured = JSON.parse(readFileSync(file, "utf8")).entries;
  for (const key of keys) darkAfter.set(key, measured[key].contract);
}

const report = [];
let changed = 0;
for (const [key, entry] of Object.entries(dark.entries)) {
  const b = B.get(key);
  const a = A.get(key);
  if (!b || !a || JSON.stringify(a) === JSON.stringify(b)) continue;
  // A transformacao clara tem de ser SO a do botao; qualquer outra coisa
  // para o script (nao se aplica as cegas).
  const fabB = b.visualAnchors.filter(isFab).length;
  const fabA = a.visualAnchors.filter(isFab).length;
  if (fabA !== 0) throw new Error(`${key}: o depois claro ainda tem o botao`);
  const withoutFab = b.visualAnchors.filter((anchor) => !isFab(anchor));
  if (JSON.stringify(withoutFab) !== JSON.stringify(a.visualAnchors))
    throw new Error(`${key}: o claro mudou ancoras alem do botao`);
  for (const field of ["readyVisible", "readyElement", "mainVisible", "h1Text", "visibleSectionCount", "visibleDialogCount", "visibleLandmarkCount"])
    if (JSON.stringify(a[field]) !== JSON.stringify(b[field])) throw new Error(`${key}: ${field} mudou no claro`);
  const L = entry.contract;
  const next = structuredClone(L);
  const notes = [];
  const countDelta = a.visibleInteractiveCount - b.visibleInteractiveCount;
  if (countDelta !== -1) throw new Error(`${key}: delta de interativos ${countDelta}`);
  next.visibleInteractiveCount = L.visibleInteractiveCount + countDelta;
  notes.push(`visibleInteractiveCount ${L.visibleInteractiveCount} -> ${next.visibleInteractiveCount}`);
  if (a.stableVisibleTextLengthBand !== b.stableVisibleTextLengthBand) {
    const lightL = lightBaseline.entries[key].contract.stableVisibleTextLengthBand;
    next.stableVisibleTextLengthBand =
      L.stableVisibleTextLengthBand === b.stableVisibleTextLengthBand
        ? a.stableVisibleTextLengthBand
        : L.stableVisibleTextLengthBand + (a.stableVisibleTextLengthBand - b.stableVisibleTextLengthBand);
    notes.push(`stableVisibleTextLengthBand ${L.stableVisibleTextLengthBand} -> ${next.stableVisibleTextLengthBand} (claro L ${lightL})`);
  }
  const darkFab = L.visualAnchors.filter(isFab).length;
  if (fabB > 0 && darkFab === 0) notes.push("o claro tinha a ancora do botao e a escura nao (REVISAR)");
  next.visualAnchors = L.visualAnchors.filter((anchor) => !isFab(anchor));
  if (darkFab) notes.push(`ancora sinapse-fab removida (${darkFab})`);
  entry.contract = next;
  entry.signatureSha256 = sha256(Buffer.from(JSON.stringify(next), "utf8"));
  changed += 1;
  report.push({ key, notes });
}

// PROVA: a baseline escura nova contra o DEPOIS escuro medido.
const failing = [];
for (const [key, entry] of Object.entries(dark.entries)) {
  const measured = darkAfter.get(key);
  if (!measured) {
    failing.push({ key, differences: ["(sem medida escura do depois)"] });
    continue;
  }
  const differences = structuralContractDifferences(entry.contract, measured);
  if (differences.length) failing.push({ key, differences });
}
console.log(JSON.stringify({ changed, report, failing }, null, 2));
if (write) writeFileSync(darkBaselinePath, `${JSON.stringify(dark, null, 2)}\n`, "utf8");
