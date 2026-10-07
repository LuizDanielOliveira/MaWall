import { spawn, spawnSync } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { createConnection } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workspace = resolve(root, "..");
const stateDirectory = join(root, ".local", "dev");
const stateFile = join(stateDirectory, "session.json");
const command = process.argv[2] ?? "start";
const services = [
  {
    name: "api",
    cwd: "services/api",
    entry: "dist/main.js",
    args: [],
    port: 3333,
  },
  {
    name: "worker",
    cwd: "services/api",
    entry: "dist/worker.js",
    args: [],
    environment: { BACKGROUND_JOBS_ROLE: "worker" },
  },
  {
    name: "web",
    cwd: "apps/web",
    entry: "node_modules/vite/bin/vite.js",
    args: ["--host", "127.0.0.1", "--port", "5173", "--strictPort"],
    port: 5173,
  },
  {
    name: "menu",
    cwd: "apps/menu",
    entry: "node_modules/vite/bin/vite.js",
    args: ["--host", "127.0.0.1", "--port", "5176", "--strictPort"],
    port: 5176,
  },
];
const links = {
  web: "http://localhost:5173",
  menu: "http://localhost:5176",
  api: "http://localhost:3333/api/health/ready",
};

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
function savedSession() {
  try {
    return JSON.parse(readFileSync(stateFile, "utf8"));
  } catch {
    return null;
  }
}
function ownsSupervisor(session) {
  if (
    !Number.isInteger(session?.pid) ||
    session.workspace !== workspace ||
    !alive(session.pid)
  )
    return false;
  if (process.platform !== "win32") return false;
  const check = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `$p = Get-CimInstance Win32_Process -Filter 'ProcessId = ${session.pid}'; if ($p -and $p.CommandLine.Contains('local-workspace.mjs') -and $p.CommandLine.Replace('/', '\\').Contains('${root.replaceAll("'", "''")}')) { exit 0 }; exit 1`,
    ],
    { windowsHide: true, timeout: 15000 },
  );
  return check.status === 0;
}
function terminateTree(pid) {
  if (!alive(pid)) return;
  if (process.platform === "win32")
    spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
  else process.kill(pid, "SIGTERM");
}
async function portOpen(port) {
  return new Promise((done) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(750);
    let completed = false;
    function finish(value) {
      if (!completed) {
        completed = true;
        socket.destroy();
        done(value);
      }
    }
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
}
if (command === "status") {
  const session = savedSession();
  const readiness = await Promise.all(
    Object.entries(links).map(async ([name, url]) => {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(3000),
        });
        return [name, response.ok];
      } catch {
        return [name, false];
      }
    }),
  );
  console.log(
    JSON.stringify(
      {
        running: ownsSupervisor(session),
        phase: session?.phase ?? null,
        ready: Object.fromEntries(readiness),
        links,
        children:
          session?.children?.map((child) => ({
            name: child.name,
            running: alive(child.pid),
          })) ?? [],
      },
      null,
      2,
    ),
  );
  process.exit(0);
}
if (command === "stop") {
  const session = savedSession();
  if (!ownsSupervisor(session)) {
    console.log("Nenhum supervisor local deste checkout foi encontrado.");
    process.exit(0);
  }
  terminateTree(session.pid);
  if (existsSync(stateFile)) unlinkSync(stateFile);
  console.log(
    "Aplicativos locais encerrados. PostgreSQL, Redis e seus dados foram preservados.",
  );
  process.exit(0);
}
if (command !== "start") throw new Error("Use start, status ou stop.");
// The absolute supervisor path identifies this exact checkout for status/stop.
if (!process.argv.includes("--supervisor")) {
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), "start", "--supervisor"],
    { cwd: root, env: process.env, windowsHide: true, stdio: "inherit" },
  );
  child.once("error", (error) => {
    console.error(error.message);
    process.exit(1);
  });
  process.once("SIGINT", () => terminateTree(child.pid));
  process.once("SIGTERM", () => terminateTree(child.pid));
  child.once("exit", (code) => process.exit(code ?? 1));
  await new Promise(() => {});
}
const requiredNode = JSON.parse(
  readFileSync(join(root, "package.json"), "utf8"),
).engines.node;
if (process.versions.node !== requiredNode)
  throw new Error(`Use Node ${requiredNode}. Abra Iniciar MaWall Local.cmd.`);
if (!existsSync(join(root, "services/api/.env")))
  throw new Error(
    "services/api/.env local ausente. Prepare o ambiente antes de iniciar.",
  );
if (ownsSupervisor(savedSession())) {
  console.log(
    "MaWall já tem uma sessão local. Consulte pnpm local:status:",
    links,
  );
  process.exit(0);
}
for (const service of services)
  if (service.port && (await portOpen(service.port)))
    throw new Error(
      `Porta ${service.port} já está ocupada. Nenhum processo foi encerrado.`,
    );
const pnpm = process.env.npm_execpath;
if (!pnpm)
  throw new Error("Inicie com pnpm local:up ou Iniciar MaWall Local.cmd.");
mkdirSync(stateDirectory, { recursive: true });
const startedAt = new Date().toISOString();
// Claim the session before compilation so a second click cannot start two builds.
writeFileSync(
  stateFile,
  JSON.stringify(
    {
      pid: process.pid,
      workspace,
      node: process.versions.node,
      startedAt,
      phase: "preparing",
      children: [],
      links,
    },
    null,
    2,
  ),
);
async function runPnpm(args, environment = process.env) {
  const entry = pnpm.toLowerCase().endsWith(".exe") ? pnpm : process.execPath;
  const commandArgs = entry === pnpm ? args : [pnpm, ...args];
  await new Promise((done, fail) => {
    const child = spawn(entry, commandArgs, {
      cwd: root,
      stdio: "inherit",
      windowsHide: true,
      env: environment,
    });
    child.once("error", fail);
    child.once("exit", (code) =>
      code === 0 ? done() : fail(new Error(`Preparação falhou (${code}).`)),
    );
  });
}
const engine = spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], {
  windowsHide: true,
  stdio: "ignore",
});
if (engine.status !== 0) {
  const desktop = spawnSync("docker", ["desktop", "start", "--detach"], {
    windowsHide: true,
    stdio: "inherit",
  });
  if (desktop.status !== 0) throw new Error("Docker Desktop não iniciou.");
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (
      spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], {
        windowsHide: true,
        stdio: "ignore",
      }).status === 0
    ) {
      ready = true;
      break;
    }
    await new Promise((done) => setTimeout(done, 1000));
  }
  if (!ready) throw new Error("Docker Engine ainda não está pronto.");
}
await runPnpm(["dev:bootstrap"]);
await runPnpm(["build:packages"]);
// Nest's compiled output preserves DI decorator metadata for both processes.
// All shared packages were built above; compile Nest without building them twice.
await runPnpm(["--filter", "api", "exec", "nest", "build"], {
  ...process.env,
  NODE_OPTIONS: "--max-old-space-size=2048",
});
mkdirSync(stateDirectory, { recursive: true });
const children = [];
let stopping = false;
function save() {
  writeFileSync(
    stateFile,
    JSON.stringify(
      {
        pid: process.pid,
        workspace,
        node: process.versions.node,
        startedAt,
        phase: "running",
        children: children.map(({ child, service }) => ({
          name: service.name,
          pid: child.pid,
        })),
        links,
      },
      null,
      2,
    ),
  );
}
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const { child } of children) terminateTree(child.pid);
  if (savedSession()?.pid === process.pid) unlinkSync(stateFile);
  process.exit(code);
}
process.once("SIGINT", () => stop());
process.once("SIGTERM", () => stop());
for (const service of services) {
  const cwd = join(root, service.cwd);
  const output = createWriteStream(
    join(stateDirectory, `${service.name}.log`),
    { flags: "a" },
  );
  const child = spawn(
    process.execPath,
    [join(cwd, service.entry), ...service.args],
    {
      cwd,
      env: { ...process.env, ...service.environment },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout.pipe(output, { end: false });
  child.stderr.pipe(output, { end: false });
  children.push({ child, service });
  child.once("error", (error) => {
    console.error(`${service.name}: ${error.message}`);
    stop(1);
  });
  child.once("exit", (code) => {
    if (!stopping) {
      console.error(
        `${service.name} encerrou (${code}). Consulte .local/dev/${service.name}.log.`,
      );
      stop(code || 1);
    }
  });
}
save();
console.log(
  "MaWall local iniciado. Consulte a prontidão com pnpm local:status.",
);
console.log(
  `Painel: ${links.web}\nCardápio: ${links.menu}\nAPI: ${links.api}\nLogs: ${stateDirectory}\nPara encerrar: Ctrl+C ou pnpm local:stop.`,
);
