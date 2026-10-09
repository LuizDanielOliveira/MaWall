/**
 * Carregador das ilustrações: acha os módulos dos lotes A e B em src/art/
 * (ou src/arte/, o nome do storyboard), normaliza para o contrato do motor e
 * completa com os MARCADORES (placeholders.js) o que ainda não existir.
 *
 * Neutro de ambiente: recebe a lista de arquivos e a função de import (o
 * navegador usa o servidor local; o Node usa fs + pathToFileURL).
 *
 * Quais arquivos são importados (para não executar scripts de prancha):
 *   <ID>.js|.mjs e <ID>-qualquer.js (ID = S1, S2, S3, C1, C2, C3, E1, E2, E4,
 *   E5, K1, K2, sem diferença de maiúsculas), salao|cozinha|entrega|caixa.*,
 *   index.*, pessoa*.*, figurantes*.*
 *
 * Formas aceitas de exportar uma janela (qualquer uma):
 *   export default { id: "S1", w, h, piso?, camadas: { chao, objetos, ... } }
 *   export const S1 = { ...mesmo objeto... }          (vários por arquivo)
 *   export default { S1: {...}, S2: {...} }
 *   export const id = "S1"; export const camadas = {...}; (w, h, piso)
 * Camadas também aceitas em inglês (floor, objects, hanging, people, door).
 * Pessoa (A0): export function pessoa(opts) → string SVG.
 * Figurantes: export const figurantes = { render(id, estado) → SVG master }.
 */
import { PLACEHOLDERS, FIGURANTES, makeFigurantes, pessoa as pessoaMarcador } from "./placeholders.js";

export const WINDOW_IDS = Object.freeze(Object.keys(PLACEHOLDERS));
const STATION_FILES = ["salao", "cozinha", "entrega", "caixa"];

const LAYER_ALIASES = {
  chao: ["chao", "chão", "floor", "piso", "ground"],
  objetos: ["objetos", "objects", "objeto"],
  suspensos: ["suspensos", "hanging", "pendurados", "suspenso"],
  pessoas: ["pessoas", "people", "gente", "pessoa"],
  porta: ["porta", "door"],
};

const baseName = (p) => p.split("/").pop().replace(/\.(m?js)$/i, "");
const idOf = (s) => WINDOW_IDS.find((w) => w.toLowerCase() === String(s).toLowerCase()) || null;
const idFromFile = (base) => {
  const b = base.toLowerCase();
  return WINDOW_IDS.find((w) => b === w.toLowerCase() || /^[-_.]/.test(b.slice(w.length)) && b.startsWith(w.toLowerCase())) || null;
};

/** Filtra a lista de arquivos para os que o motor importa. */
export function pickArtFiles(list) {
  return list
    .filter((p) => /\.(m?js)$/i.test(p))
    .filter((p) => {
      const b = baseName(p).toLowerCase();
      if (b === "index" || b.startsWith("pessoa") || b.startsWith("figurantes")) return true;
      if (STATION_FILES.some((s) => b === s || b.startsWith(`${s}-`) || b.startsWith(`${s}_`))) return true;
      return idFromFile(b) !== null;
    })
    // index.* primeiro: um arquivo por janela (S1.mjs) sobrescreve o agregado
    .sort((a, b) => (baseName(a).toLowerCase() === "index" ? -1 : baseName(b).toLowerCase() === "index" ? 1 : a < b ? -1 : a > b ? 1 : 0));
}

function normWindow(obj, id) {
  if (!obj || typeof obj !== "object") return null;
  const cam = obj.camadas || obj.layers;
  if (!cam || typeof cam !== "object") return null;
  const camadas = {};
  for (const [k, aliases] of Object.entries(LAYER_ALIASES)) {
    for (const a of aliases) {
      if (typeof cam[a] === "function") {
        camadas[k] = cam[a];
        break;
      }
    }
  }
  if (!Object.keys(camadas).length) return null;
  return { id, w: obj.w, h: obj.h, piso: obj.piso ?? obj.chaoY ?? undefined, camadas };
}

function windowsFromModule(mod, base) {
  const found = {};
  const take = (obj, hint) => {
    const id = (obj && obj.id && idOf(obj.id)) || hint;
    if (!id) return;
    const w = normWindow(obj, id);
    if (w) found[id] = w;
  };
  const d = mod.default;
  if (d && typeof d === "object" && (d.camadas || d.layers)) take(d, idFromFile(base));
  if (d && typeof d === "object") for (const [k, v] of Object.entries(d)) if (idOf(k)) take(v, idOf(k));
  for (const [k, v] of Object.entries(mod)) {
    if (k === "default") continue;
    if (idOf(k)) take(v, idOf(k));
    else if (v && typeof v === "object" && (v.camadas || v.layers) && v.id) take(v, null);
  }
  if (mod.camadas) take({ id: mod.id, w: mod.w, h: mod.h, piso: mod.piso, camadas: mod.camadas }, idFromFile(base));
  return found;
}

/** Figurantes com o A0 da arte; se ele falhar numa chamada, cai no marcador. */
function figurantesWith(builder, report) {
  const real = makeFigurantes(builder);
  const fallback = FIGURANTES;
  return {
    render(id, estado) {
      try {
        const s = real.render(id, estado);
        if (typeof s === "string" && s) return s;
      } catch (e) {
        if (!report.errors.some((x) => x.file === "pessoa")) report.errors.push({ file: "pessoa", error: String(e?.message || e) });
      }
      return fallback.render(id, estado);
    },
  };
}

/**
 * loadArt({ list, importer, placeholdersOnly })
 *   list: caminhos relativos à raiz (ex.: "src/art/S1.js")
 *   importer: (rel) => Promise<módulo>
 * → { windows, figurantes, pessoa, source: {id: arquivo|"placeholder"}, report }
 */
export async function loadArt({ list = [], importer, placeholdersOnly = false } = {}) {
  const windows = {};
  const source = {};
  const report = { files: [], errors: [], warnings: [] };
  let pessoa = null;
  let figurantes = null;
  if (!placeholdersOnly && importer) {
    for (const file of pickArtFiles(list)) {
      let mod;
      try {
        mod = await importer(file);
      } catch (e) {
        report.errors.push({ file, error: String(e?.message || e) });
        continue;
      }
      report.files.push(file);
      const base = baseName(file);
      for (const [id, w] of Object.entries(windowsFromModule(mod, base))) {
        windows[id] = w;
        source[id] = file;
      }
      if (typeof mod.pessoa === "function") pessoa = mod.pessoa;
      else if (base.toLowerCase().startsWith("pessoa") && typeof mod.default === "function") pessoa = mod.default;
      const FIG_IDS = ["gerente", "cliente", "clienteCaixa"];
      if (mod.figurantes && typeof mod.figurantes.render === "function") figurantes = mod.figurantes;
      else if (FIG_IDS.every((k) => typeof mod[k] === "function")) {
        // B7: gerente(e, { ergue, sobe }) etc. O motor faz a subida atrás do chão: sobe = 1.
        const fm = mod;
        figurantes = { render: (id, e) => fm[id]({}, { ...(e?.[id] || {}), sobe: 1 }) };
      } else if (base.toLowerCase().startsWith("figurantes") && typeof mod.render === "function" && mod.render.length >= 2) figurantes = { render: mod.render };
    }
  }
  for (const id of WINDOW_IDS) {
    const ph = PLACEHOLDERS[id];
    if (!windows[id]) {
      windows[id] = ph;
      source[id] = "placeholder";
    } else if ((windows[id].w && windows[id].w !== ph.w) || (windows[id].h && windows[id].h !== ph.h)) {
      report.warnings.push(`${id}: tamanho ${windows[id].w}×${windows[id].h} ≠ janela ${ph.w}×${ph.h} (o motor recorta pela janela)`);
    }
  }
  source.pessoa = pessoa ? "art" : "placeholder";
  if (!figurantes) figurantes = pessoa ? figurantesWith(pessoa, report) : FIGURANTES;
  source.figurantes = figurantes === FIGURANTES ? "placeholder" : "art";
  return { windows, figurantes, pessoa: pessoa || pessoaMarcador, source, report };
}
