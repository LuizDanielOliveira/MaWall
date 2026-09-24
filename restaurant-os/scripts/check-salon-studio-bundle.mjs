import { readFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Resolve from the repository, not the caller's shell directory. Existing old
// assets in dist are intentionally ignored: index.html owns this deployment.
const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(projectRoot, "apps", "web", "dist");
const sources = new Map();

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

function read(name) {
  if (!sources.has(name)) {
    try { sources.set(name, readFileSync(join(dist, name), "utf8")); }
    catch (cause) { throw new Error(`Build asset missing: ${name}. Run the web build first.`, { cause }); }
  }
  return sources.get(name);
}

function dependency(from, specifier) {
  if (!specifier.startsWith(".")) return null;
  const name = posix.normalize(posix.join(posix.dirname(from), specifier));
  ensure(name.startsWith("assets/") && !name.includes("?"), `Unexpected bundle dependency: ${from} -> ${specifier}`);
  return name.endsWith(".js") ? name : null;
}

function imports(name, dynamic) {
  const source = read(name), result = new Set();
  // Static import declarations/export-from use quoted specifiers. Rolldown also
  // emits constant template literals in import(), which must not be overlooked.
  const patterns = [/(?:\bfrom\s*|\bimport\s*)["'](\.[^"']+)["']/g];
  if (dynamic) patterns.push(/\bimport\(\s*["'`](\.[^"'`]+)["'`]\s*\)/g);
  for (const pattern of patterns) for (const match of source.matchAll(pattern)) {
    const target = dependency(name, match[1]);
    if (target) result.add(target);
  }
  return result;
}

function closure(roots, dynamic = false) {
  const found = new Set(), pending = [...roots];
  while (pending.length) {
    const next = pending.pop();
    if (found.has(next)) continue;
    found.add(next);
    pending.push(...imports(next, dynamic));
  }
  return found;
}

function exactlyOne(graph, pattern, label) {
  const matches = [...graph].filter(name => pattern.test(name));
  ensure(matches.length === 1, `Expected one reachable ${label}; got ${matches.join(", ") || "none"}. Build the integrated web app first.`);
  return matches[0];
}

export const HEAVY_STUDIO_CHUNK = /\/studio-(?:three-|fiber(?:[-~])|react-reconciler(?:[-~])|scene(?:-controls)?(?:[-~])|art-)/;
export const STUDIO_ENTRY = /\/(?:FloorStudioBridge|SalonStudio|StudioImportedModel|studio-renderer)-[^/]+\.js$/;
const SOFTWARE_ENTRY = /\/(?:studio-renderer|StudioImportedModel)-[^/]+\.js$/;
// Test implementation/error signatures, not isStudioSVGRenderer: that tiny
// marker deliberately supports both renderers without importing either one.
const THREE_IMPLEMENTATION = /THREE\.WebGLRenderer|WebGLRenderer:|three\.js|WebGLProgram:|ShaderChunk/;
const SOFTWARE_IMPLEMENTATION = /THREE\.(?:GLTFLoader|SVGRenderer|Projector)|GLTFLoader:|RenderableFace|RenderableSprite/;

function matching(graph, predicate) {
  return [...graph].filter(name => predicate(name, read(name)));
}

export function readBuiltStudioGraph() {
  const html = read("index.html"), entries = [];
  for (const match of html.matchAll(/<script\b[^>]*>/gi)) {
    if (!/\btype=["']module["']/.test(match[0])) continue;
    const src = /\bsrc=["']([^"']+)["']/.exec(match[0])?.[1];
    if (src?.startsWith("/assets/") && src.endsWith(".js")) entries.push(src.slice(1));
  }
  ensure(entries.length === 1, "Expected one built module entry in dist/index.html. Run the web build first.");
  const reachable = closure(entries, true);
  const floor = exactlyOne(reachable, /\/FloorSection-[^/]+\.js$/, "FloorSection");
  const studio = exactlyOne(reachable, /\/FloorStudioBridge-[^/]+\.js$/, "FloorStudioBridge");
  const editor = exactlyOne(reachable, /\/SalonStudio-[^/]+\.js$/, "SalonStudio editor");
  const imported = exactlyOne(reachable, /\/StudioImportedModel-[^/]+\.js$/, "local GLTF importer");
  const software = exactlyOne(reachable, /\/studio-renderer-[^/]+\.js$/, "software preview renderer");
  return { dist, entries, reachable, floor, studio, editor, imported, software, read, closure };
}

function check() {
  const { floor, studio, editor, imported, software } = readBuiltStudioGraph();
  const classic = closure([floor]), operation = closure([studio]);
  const early = matching(classic, (name, source) => HEAVY_STUDIO_CHUNK.test(name) || STUDIO_ENTRY.test(name)
    || THREE_IMPLEMENTATION.test(source) || SOFTWARE_IMPLEMENTATION.test(source));
  ensure(!early.length, `Classic map loads 3D code eagerly: ${early.join(", ")}`);

  const editorOrSoftware = matching(operation, (name, source) => name === editor || name === imported || name === software
    || SOFTWARE_ENTRY.test(name) || SOFTWARE_IMPLEMENTATION.test(source));
  ensure(!editorOrSoftware.length, `Operational 3D loads editor/import/software-only code: ${editorOrSoftware.join(", ")}`);
  ensure(matching(operation, (name, source) => HEAVY_STUDIO_CHUNK.test(name) || THREE_IMPLEMENTATION.test(source)).length,
    "Operational scene has no reachable 3D runtime; the integration appears missing.");

  // Service-worker manifest entries are exact hashed URLs. Small icons shared
  // with the waiter shell are allowed; dedicated 3D modules never belong here.
  const worker = read("sw.js"), precache = new Set();
  for (const match of worker.matchAll(/\burl\s*:\s*["'`]\/?(assets\/[^"'`]+\.js)["'`]/g)) precache.add(match[1]);
  ensure(precache.size > 0, "No JavaScript precache manifest found in dist/sw.js.");
  const offline3d = matching(precache, (name, source) => HEAVY_STUDIO_CHUNK.test(name) || STUDIO_ENTRY.test(name)
    || THREE_IMPLEMENTATION.test(source) || SOFTWARE_IMPLEMENTATION.test(source));
  ensure(!offline3d.length, `PWA precaches heavy 3D code: ${offline3d.join(", ")}`);

  console.log(`PASS salon studio lazy boundary: ${posix.basename(floor)} (${classic.size} static chunks, no 3D)`);
  console.log(`PASS operation: ${posix.basename(studio)} (${operation.size} static chunks, no editor/GLTF/SVG)`);
  console.log(`PASS editor, local imports and software preview stay lazy: ${posix.basename(editor)}`);
  console.log(`PASS PWA: ${precache.size} precached JavaScript files, no heavy 3D`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { check(); }
  catch (error) {
    console.error(`FAIL salon studio bundle: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
