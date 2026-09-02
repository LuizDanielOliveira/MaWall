// Reescreve links relativos de markdown depois do `git mv` da etapa E0.
// Regra: so mexe em link cujo alvo EXISTIA no tree anterior (HEAD); link ja
// quebrado fica como esta (e historia). Em arquivos mantidos, tambem atualiza
// citacoes textuais `docs/<arquivo>` que apontam para arquivo movido.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const ROOT = "/home/user/MaWall-wt/e0-arquivo-markdown";
const S = "/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad";
const moves = new Map();
for (const line of fs.readFileSync(`${S}/archive-list.txt`, "utf8").trim().split("\n")) {
  const [oldRel, newSuffix] = line.split("\t");
  moves.set(oldRel, `restaurant-os/docs/archive/${newSuffix}`);
}
const movedNewToOld = new Map([...moves].map(([o, n]) => [n, o]));
const git = (cmd) => execSync(cmd, { cwd: ROOT }).toString().trim().split("\n");
const headFiles = new Set(git("git ls-tree -r --name-only HEAD"));
const nowFiles = new Set(git("git ls-files"));
const SKIP = (p) =>
  p.startsWith("restaurant-os/docs/program/") ||
  p.startsWith(".github/") ||
  p === "restaurant-os/deploy/railway/RELEASE_TRIGGER.md" ||
  p === "restaurant-os/docs/archive/README.md" ||
  p.includes("node_modules/");
const mdFiles = [...nowFiles].filter((p) => p.endsWith(".md") && !SKIP(p));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const stats = { filesChanged: 0, linksRewritten: 0, pathTextRewritten: 0, details: [] };

for (const nowPath of mdFiles) {
  const oldPath = movedNewToOld.get(nowPath) ?? nowPath;
  const oldDir = path.posix.dirname(oldPath);
  const newDir = path.posix.dirname(nowPath);
  const src = fs.readFileSync(path.join(ROOT, nowPath), "utf8");
  let links = 0;
  let texts = 0;
  let out = src.replace(/\]\(<?([^)\s<>#]+)(#[^)\s]*)?>?\)/g, (m, target, frag = "") => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("/")) return m;
    const resolvedOld = path.posix.normalize(path.posix.join(oldDir, target));
    if (!headFiles.has(resolvedOld)) return m;
    const resolvedNew = moves.get(resolvedOld) ?? resolvedOld;
    // Reescreve SOMENTE quando a mudanca de lugar (da origem ou do alvo) altera o
    // caminho relativo; normalizacao cosmetica (./x.md -> x.md) nao e mudanca.
    const relOld = path.posix.relative(oldDir, resolvedOld);
    const rel = path.posix.relative(newDir, resolvedNew);
    if (rel === relOld) return m;
    links++;
    return `](${rel}${frag})`;
  });
  if (!movedNewToOld.has(nowPath)) {
    for (const [o, n] of moves) {
      if (!o.startsWith("restaurant-os/")) continue;
      const oShort = o.slice("restaurant-os/".length);
      const nShort = n.slice("restaurant-os/".length);
      const re = new RegExp(`(^|[^A-Za-z0-9_/.\\-])${esc(oShort)}(?![A-Za-z0-9_/-])`, "g");
      out = out.replace(re, (m, pre) => {
        texts++;
        return `${pre}${nShort}`;
      });
    }
  }
  if (out !== src) {
    fs.writeFileSync(path.join(ROOT, nowPath), out);
    stats.filesChanged++;
    stats.linksRewritten += links;
    stats.pathTextRewritten += texts;
    stats.details.push(`${nowPath}: links=${links} textos=${texts}${movedNewToOld.has(nowPath) ? " (movido)" : " (mantido)"}`);
  }
}
console.log(JSON.stringify(stats, null, 2));
