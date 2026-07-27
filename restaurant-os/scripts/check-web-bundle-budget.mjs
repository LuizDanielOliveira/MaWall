import { readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { gzipSync } from "node:zlib";

const dist = join(process.cwd(), "apps", "web", "dist");
const assetsDir = join(dist, "assets");
const files = assetFiles(assetsDir).map(({ name, path }) => {
  const content = readFileSync(path);
  return { name, raw: content.length, gzip: gzipSync(content).length };
});

const js = files.filter((file) => file.name.endsWith(".js"));
const css = files.filter((file) => file.name.endsWith(".css"));
const entry = largest(js.filter((file) => /^index-[^.]+\.js$/.test(file.name)), "entry JS");
const globalCss = largest(css, "global CSS");
// A Sinapse não carrega mais Three/WebGL: seu grafo operacional DOM/SVG tem
// uma fronteira lazy pequena e própria. O universo 3D da plataforma continua
// isolado em outra rota e recebe um orçamento explícito, sem mascarar as rotas
// operacionais comuns.
const sinapseLive = largest(
  js.filter(
    (file) => file.name.startsWith("CerebroImersivo-"),
  ),
  "Sinapse operational graph chunk",
);
const platformUniverse = largest(
  js.filter((file) => file.name.startsWith("PlatformUniverse-")),
  "platform 3D universe chunk",
);
const dashboard = largest(js.filter((file) => file.name.startsWith("OperationalDashboard-")), "dashboard chunk");
const route = largest(
  js.filter(
    (file) =>
      file !== entry &&
      file !== sinapseLive &&
      file !== platformUniverse &&
      !file.name.startsWith("workbox-"),
  ),
  "route chunk",
);

const KIB = 1024;
const budgets = [
  { label: "entry JS", value: entry.gzip, max: 165 * KIB, file: entry.name },
  { label: "global CSS", value: globalCss.gzip, max: 100 * KIB, file: globalCss.name },
  { label: "largest lazy route", value: route.gzip, max: 70 * KIB, file: route.name },
  {
    label: "Sinapse live graph",
    value: sinapseLive.gzip,
    max: 20 * KIB,
    file: sinapseLive.name,
  },
  {
    label: "platform 3D route",
    value: platformUniverse.gzip,
    max: 270 * KIB,
    file: platformUniverse.name,
  },
  {
    label: "dashboard initial path",
    value: entry.gzip + globalCss.gzip + dashboard.gzip,
    max: 300 * KIB,
    file: `${entry.name} + ${globalCss.name} + ${dashboard.name}`,
  },
];

let failed = false;
console.log("Frontend gzip budgets (binary KiB):");
for (const budget of budgets) {
  const ok = budget.value <= budget.max;
  failed ||= !ok;
  console.log(
    `${ok ? "PASS" : "FAIL"} ${budget.label.padEnd(24)} ${kib(budget.value).padStart(7)} / ${kib(budget.max).padStart(7)}  ${basename(budget.file)}`,
  );
}

if (failed) {
  console.error("Bundle budget exceeded. Split or remove code before raising a budget.");
  process.exit(1);
}

function largest(list, label) {
  if (list.length === 0) throw new Error(`Build asset missing: ${label}`);
  return [...list].sort((a, b) => b.gzip - a.gzip)[0];
}

function kib(bytes) {
  return `${(bytes / KIB).toFixed(2)} KiB`;
}

function assetFiles(directory, prefix = "") {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return assetFiles(path, name);
    if (entry.isFile()) return [{ name, path }];
    return [];
  });
}
