/**
 * QUEM A RAILWAY RECONSTROI PARA CADA MUDANCA (decisao D11 do dono, onda R1,
 * 02/10/2026): "redeploy so do servico afetado".
 *
 * O DEFEITO MEDIDO (analise de 01/10, #407): uma correcao de CSS do painel
 * redeployou a FROTA INTEIRA (7 servicos). A causa nao era a lista de cada
 * servico — era o marcador `deploy/railway/RELEASE_TRIGGER.md`, que todos os
 * servicos da aplicacao observam e que o PR editou junto. E havia um excesso
 * de verdade nas listas: `/restaurant-os/packages/**` em todo servico
 * Railpack fazia uma mudanca em `packages/contracts` (que so a API usa)
 * reconstruir a loja e o painel.
 *
 * O QUE ESTE TESTE PROVA, lendo os `railway.json` DE VERDADE e aplicando as
 * `watchPatterns` como a Railway aplica (padroes de gitignore ancorados na
 * raiz do repositorio):
 *
 *   1. caminhos de exemplo caem exatamente nos servicos certos — so `apps/menu`
 *      reconstroi so a loja, so `apps/web` so o painel, `services/api` so a
 *      familia da API, pacote compartilhado SO os consumidores dele;
 *   2. cada servico observa TODO pacote do workspace que ele consome — lido do
 *      `package.json` (dependencias e scripts de build), das importacoes por
 *      caminho relativo (`packages/<nome>/...`) e por nome
 *      (`@restaurant-os/<nome>`), com as dependencias entre pacotes. Um app
 *      que passar a importar um pacote sem observa-lo fica vermelho AQUI, e
 *      nao em producao servindo o pacote velho;
 *   3. nenhum servico observa pacote que nao consome (o excesso volta a ser
 *      erro), e ninguem observa `packages/**` inteiro.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";

const ROOT = decodeURIComponent(
  new URL("../..", import.meta.url).pathname,
).replace(/^\/([A-Za-z]:)/, "$1");
const REPO = join(ROOT, "..");
const RAILWAY_DIR = join(ROOT, "deploy", "railway");

/** Os servicos, pelo diretorio do manifesto, mais o manifesto da raiz (web). */
function manifests() {
  const services = {};
  for (const name of readdirSync(RAILWAY_DIR)) {
    const file = join(RAILWAY_DIR, name, "railway.json");
    if (existsSync(file))
      services[name] = JSON.parse(readFileSync(file, "utf8"));
  }
  return services;
}

/**
 * Um padrao de gitignore ancorado ("/restaurant-os/apps/menu/**") vira regex:
 * `**` atravessa diretorios, `*` fica num segmento, e o padrao sem curinga no
 * fim casa o arquivo exato. E o subconjunto que os manifestos usam — um padrao
 * fora dele reprova em vez de ser lido errado.
 */
function patternToRegExp(pattern) {
  assert.match(
    pattern,
    /^\/[A-Za-z0-9_./*-]+$/,
    `padrao fora do subconjunto: ${pattern}`,
  );
  let source = "";
  const body = pattern.slice(1);
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (char === "*" && body[index + 1] === "*") {
      source += ".*";
      index += 1;
    } else if (char === "*") {
      source += "[^/]*";
    } else {
      source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}

function servicesTouchedBy(path, services) {
  return Object.entries(services)
    .filter(([, manifest]) =>
      (manifest.build?.watchPatterns ?? []).some((pattern) =>
        patternToRegExp(pattern).test(path),
      ),
    )
    .map(([name]) => name)
    .sort();
}

const API_FAMILY = [
  "api",
  "api-homologacao",
  "kafka-consumer",
  "worker",
  "worker-analytics",
  "worker-outbound",
];
const APP_FLEET = [
  "api",
  "kafka-consumer",
  "menu",
  "web",
  "worker",
  "worker-analytics",
  "worker-outbound",
];

test("D11: cada mudanca reconstroi so os servicos que ela afeta", () => {
  const services = manifests();
  const cases = [
    // Os dois fronts, sozinhos.
    ["restaurant-os/apps/menu/src/screens/CheckoutScreen.tsx", ["menu"]],
    ["restaurant-os/apps/menu/src/shop-loyalty-teaser.css", ["menu"]],
    ["restaurant-os/apps/web/src/components/menu/menu-workspace.css", ["web"]],
    ["restaurant-os/Caddyfile", ["web"]],
    // A API e os processos que rodam o MESMO artefato (homologacao inclusa).
    [
      "restaurant-os/services/api/src/public-store/public-store.controller.ts",
      API_FAMILY,
    ],
    [
      "restaurant-os/services/api/prisma/migrations/x/migration.sql",
      API_FAMILY,
    ],
    // Pacote compartilhado: SO quem o consome.
    [
      "restaurant-os/packages/money-core/src/index.ts",
      [...API_FAMILY, "menu", "web"].sort(),
    ],
    [
      "restaurant-os/packages/offline-sync/src/index.ts",
      [...API_FAMILY, "web"].sort(),
    ],
    [
      "restaurant-os/packages/help-catalog/src/index.ts",
      [...API_FAMILY, "web"].sort(),
    ],
    ["restaurant-os/packages/contracts/src/customer-password.ts", API_FAMILY],
    [
      "restaurant-os/scripts/build-injected-deps.mjs",
      [...API_FAMILY, "menu", "web"],
    ],
    ["restaurant-os/scripts/write-build-info.mjs", API_FAMILY],
    ["restaurant-os/scripts/lib/schema-identity.mjs", API_FAMILY],
    // Pacote que nenhum servico implantado usa nao reconstroi nada.
    ["restaurant-os/packages/api-client/src/index.ts", []],
    // Os servicos independentes.
    [
      "restaurant-os/services/synthetic-monitor/src/core.mjs",
      ["synthetic-monitor"],
    ],
    [
      "restaurant-os/services/db-backup/src/backup.mjs",
      ["db-backup", "db-backup-watchdog"],
    ],
    ["restaurant-os/deploy/railway/redpanda/Dockerfile", ["redpanda"]],
    // Documentacao, auditoria e o app desktop nao reconstroem nada.
    ["restaurant-os/docs/deploy-railway.md", []],
    ["auditoria/loja-app-v5/correcoes-20261002/r1.md", []],
    ["restaurant-os/apps/desktop/src/main.ts", []],
    ["restaurant-os/scripts/check-public-store-isolation.mjs", []],
    // O que e da FROTA continua sendo da frota: lockfile e o marcador.
    ["restaurant-os/pnpm-lock.yaml", [...APP_FLEET, "api-homologacao"].sort()],
    ["restaurant-os/deploy/railway/RELEASE_TRIGGER.md", APP_FLEET],
  ];
  for (const [path, expected] of cases) {
    assert.deepEqual(
      servicesTouchedBy(path, services),
      [...expected].sort(),
      path,
    );
  }
});

/** Os diretorios do workspace, pelo nome do pacote. */
function workspacePackages() {
  const byName = new Map();
  for (const group of ["apps", "services", "packages"]) {
    const base = join(ROOT, group);
    for (const dir of readdirSync(base)) {
      const file = join(base, dir, "package.json");
      if (!existsSync(file)) continue;
      const pkg = JSON.parse(readFileSync(file, "utf8"));
      byName.set(pkg.name, {
        dir: join(base, dir),
        pkg,
        folder: `${group}/${dir}`,
      });
    }
  }
  return byName;
}

function sourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (["node_modules", "dist", "build", ".turbo", "coverage"].includes(entry))
      continue;
    const full = join(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) sourceFiles(full, out);
    else if (/\.(?:[cm]?[jt]sx?|json)$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * Os pacotes de `packages/` que o diretorio consome: dependencias `workspace:`
 * e scripts do `package.json`, mais toda referencia no codigo-fonte por nome
 * (`@restaurant-os/x`) ou por caminho (`packages/x/`), com o fecho transitivo
 * pelas dependencias dos proprios pacotes.
 */
function consumedPackages(entry, byName) {
  const packageFolders = new Map(
    [...byName.values()]
      .filter(({ folder }) => folder.startsWith("packages/"))
      .map(({ folder, pkg }) => [folder.slice("packages/".length), pkg.name]),
  );
  const found = new Set();
  const visit = (name) => {
    // So pacotes de `packages/`: app e servico nao sao dependencia de build.
    if (found.has(name) || !byName.get(name)?.folder.startsWith("packages/"))
      return;
    found.add(name);
    const deps = byName.get(name).pkg;
    for (const dep of Object.keys({
      ...deps.dependencies,
      ...deps.devDependencies,
    })) {
      if (byName.has(dep)) visit(dep);
    }
  };
  const pkg = entry.pkg;
  const declared = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const [dep, version] of Object.entries(declared)) {
    if (String(version).startsWith("workspace:")) visit(dep);
  }
  const scripts = JSON.stringify(pkg.scripts ?? {});
  for (const match of scripts.matchAll(/@restaurant-os\/([a-z0-9-]+)/g)) {
    visit(`@restaurant-os/${match[1]}`);
  }
  for (const file of sourceFiles(entry.dir)) {
    if (file.endsWith("package.json")) continue;
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/@restaurant-os\/([a-z0-9-]+)/g)) {
      visit(`@restaurant-os/${match[1]}`);
    }
    for (const match of text.matchAll(/(?:\.\.\/)+packages\/([a-z0-9-]+)\//g)) {
      const name = packageFolders.get(match[1]);
      if (name) visit(name);
    }
  }
  return [...found].map((name) => byName.get(name).folder).sort();
}

/** De qual diretorio do workspace o servico Railpack constroi o artefato. */
function buildTarget(manifest, byName) {
  const filter = /pnpm --filter (\S+) build/.exec(
    manifest.build?.buildCommand ?? "",
  )?.[1];
  return filter ? byName.get(filter) : null;
}

test("D11: cada servico observa TODO pacote que consome, e so eles", () => {
  const services = manifests();
  const byName = workspacePackages();
  let checked = 0;
  for (const [service, manifest] of Object.entries(services)) {
    const target = buildTarget(manifest, byName);
    const patterns = manifest.build?.watchPatterns ?? [];
    assert.ok(
      !patterns.includes("/restaurant-os/packages/**"),
      `${service}: observa packages/** inteiro — liste so os pacotes que consome (D11)`,
    );
    const watched = patterns
      .map(
        (pattern) =>
          /^\/restaurant-os\/(packages\/[a-z0-9-]+)\/\*\*$/.exec(pattern)?.[1],
      )
      .filter(Boolean)
      .sort();
    if (!target) {
      // Servico de Dockerfile proprio (cron, broker): nao constroi pacote.
      assert.deepEqual(
        watched,
        [],
        `${service} nao constroi pacote do workspace`,
      );
      continue;
    }
    const consumed = consumedPackages(target, byName);
    assert.deepEqual(
      watched,
      consumed,
      `${service} (${relative(REPO, target.dir)}) consome ${consumed.join(", ") || "nada"} e observa ${watched.join(", ") || "nada"}`,
    );
    checked += 1;
  }
  // web, menu e os seis da familia da API: nenhum ficou de fora da conferencia.
  assert.equal(checked, 8);
});

test("D11: o manifesto da raiz (servico web sem caminho de config) espelha o do web", () => {
  const root = JSON.parse(readFileSync(join(ROOT, "railway.json"), "utf8"));
  const web = manifests().web;
  assert.deepEqual(root.build.watchPatterns, web.build.watchPatterns);
});

// Derive shared executable inputs from actual build/prebuild commands, then
// follow static relative imports. The release roster reads these same manifests.
// Helpers elsewhere in scripts/ must not trigger unrelated fleet rebuilds.
test("D11: build commands and their transitive local helpers are watched", () => {
  const byName = workspacePackages();
  for (const [name, manifest] of Object.entries(manifests())) {
    const target = buildTarget(manifest, byName);
    if (!target) continue;
    const inputs = new Set();
    const visit = (file) => {
      const full = resolve(file);
      if (inputs.has(full)) return;
      assert.ok(existsSync(full), `${name}: missing build input ${full}`);
      inputs.add(full);
      const source = readFileSync(full, "utf8");
      for (const match of source.matchAll(
        /(?:from\s*|import\s*|import\s*\()\s*["'](\.[^"']+)["']/gu,
      )) {
        visit(resolve(dirname(full), match[1]));
      }
    };
    for (const [command, cwd] of [
      [manifest.build.buildCommand, ROOT],
      [target.pkg.scripts?.prebuild ?? "", target.dir],
      [target.pkg.scripts?.build ?? "", target.dir],
    ]) {
      for (const match of command.matchAll(
        /\bnode\s+([\w./-]+\.[cm]?js)\b/gu,
      )) {
        visit(resolve(cwd, match[1]));
      }
    }
    for (const file of inputs) {
      const repoPath = relative(REPO, file).replaceAll("\\", "/");
      assert.ok(
        servicesTouchedBy(repoPath, { [name]: manifest }).includes(name),
        `${name} executes ${repoPath} without watching it`,
      );
    }
  }
});

test("D11: o casador de padroes le gitignore ancorado como a Railway", () => {
  assert.ok(
    patternToRegExp("/restaurant-os/apps/menu/**").test(
      "restaurant-os/apps/menu/a/b.ts",
    ),
  );
  assert.ok(
    !patternToRegExp("/restaurant-os/apps/menu/**").test(
      "restaurant-os/apps/menu-x/a.ts",
    ),
  );
  assert.ok(
    patternToRegExp("/restaurant-os/Caddyfile").test("restaurant-os/Caddyfile"),
  );
  assert.ok(
    !patternToRegExp("/restaurant-os/Caddyfile").test(
      "restaurant-os/Caddyfile.bak",
    ),
  );
  assert.ok(
    !patternToRegExp("/restaurant-os/package.json").test(
      "restaurant-os/apps/web/package.json",
    ),
  );
});
