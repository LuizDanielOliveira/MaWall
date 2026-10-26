import { spawn, spawnSync } from "node:child_process";
import {
  createWriteStream,
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { createConnection } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { localDevelopmentEnvironment } from "./lib/local-development-environment.mjs";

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
    environment: {
      BACKGROUND_JOBS_ROLE: "api",
      LISTEN_HOST: "127.0.0.1",
      PORT: "3333",
    },
  },
  {
    name: "worker",
    cwd: "services/api",
    entry: "dist/worker.js",
    args: [],
    environment: { BACKGROUND_JOBS_ROLE: "worker", LISTEN_HOST: "127.0.0.1" },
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
async function readiness() {
  return Object.fromEntries(
    await Promise.all(
      Object.entries(links).map(async ([name, url]) => {
        try {
          const response = await fetch(url, {
            signal: AbortSignal.timeout(3000),
          });
          await response.body?.cancel();
          return [name, response.ok];
        } catch {
          return [name, false];
        }
      }),
    ),
  );
}
async function openWorkspace() {
  if (process.platform !== "win32")
    throw new Error("A abertura pela área de trabalho usa Windows.");
  const editor = [
    join(
      process.env.LOCALAPPDATA ?? "",
      "Programs",
      "Microsoft VS Code",
      "Code.exe",
    ),
    join(process.env.ProgramFiles ?? "", "Microsoft VS Code", "Code.exe"),
  ].find(existsSync);
  if (!editor) throw new Error("Visual Studio Code não foi encontrado.");
  mkdirSync(stateDirectory, { recursive: true });
  const lock = join(stateDirectory, "open.json");
  try {
    const previous = JSON.parse(readFileSync(lock, "utf8"));
    if (ownsSupervisor(previous)) {
      console.log(
        "O MaWall está sendo aberto. Aguarde a preparação em andamento.",
      );
      return;
    }
    if (previous.workspace !== workspace)
      throw new Error("O registro de abertura pertence a outro checkout.");
    unlinkSync(lock);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  try {
    writeFileSync(lock, JSON.stringify({ pid: process.pid, workspace }), {
      flag: "wx",
    });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    console.log("Outra abertura já está preparando este checkout.");
    return;
  }
  try {
    const existingSession = savedSession();
    let supervisorPid;
    if (!ownsSupervisor(existingSession)) {
      const logFile = join(stateDirectory, "launcher.log");
      const log = openSync(logFile, "a");
      let supervisor;
      try {
        supervisor = spawn(
          process.execPath,
          [fileURLToPath(import.meta.url), "start", "--supervisor"],
          {
            cwd: root,
            env: process.env,
            detached: true,
            windowsHide: true,
            stdio: ["ignore", log, log],
          },
        );
        await new Promise((done, fail) => {
          supervisor.once("spawn", done);
          supervisor.once("error", fail);
        });
      } finally {
        closeSync(log);
      }
      supervisorPid = supervisor.pid;
      supervisor.unref();
      console.log(`Preparando Docker e os aplicativos. Log: ${logFile}`);
      const deadline = Date.now() + 300000;
      while (savedSession()?.pid !== supervisorPid) {
        if (!alive(supervisor.pid))
          throw new Error(`A preparação encerrou. Consulte ${logFile}.`);
        if (Date.now() >= deadline)
          throw new Error(
            `A preparação ainda não terminou. Consulte ${logFile}.`,
          );
        await new Promise((done) => setTimeout(done, 500));
      }
    } else {
      supervisorPid = existingSession.pid;
      console.log("Reutilizando os serviços locais que já estão ligados.");
    }
    const deadline = Date.now() + 300000;
    let ready = false;
    let lastProgress = 0;
    while (Date.now() < deadline) {
      const session = savedSession();
      if (!alive(supervisorPid))
        throw new Error(`A preparação encerrou. Consulte ${stateDirectory}.`);
      // The supervisor can be replacing the preparing record with running.
      if (!session) {
        await new Promise((done) => setTimeout(done, 100));
        continue;
      }
      if (session.pid !== supervisorPid || session.workspace !== workspace)
        throw new Error("O registro da sessão local mudou durante a abertura.");
      const status = await readiness();
      ready =
        session.phase === "running" &&
        session.children?.length === services.length &&
        session.children.every((child) => alive(child.pid)) &&
        Object.values(status).every(Boolean);
      if (ready) break;
      if (Date.now() - lastProgress >= 15000) {
        console.log(
          `Aguardando: ${
            session.phase === "preparing"
              ? "preparação e build"
              : Object.keys(status)
                  .filter((name) => !status[name])
                  .join(", ") || "worker"
          }.`,
        );
        lastProgress = Date.now();
      }
      await new Promise((done) => setTimeout(done, 1000));
    }
    if (!ready)
      throw new Error(
        `Os serviços ainda não estão prontos. Consulte ${stateDirectory}.`,
      );
    const code = spawn(editor, ["--reuse-window", workspace], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    await new Promise((done, fail) => {
      code.once("spawn", done);
      code.once("error", fail);
    });
    code.unref();
    const browser = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Start-Process -FilePath '${links.web}'`,
      ],
      { windowsHide: true, encoding: "utf8", timeout: 15000 },
    );
    if (browser.status !== 0)
      throw new Error(
        `Não foi possível abrir o navegador. Acesse ${links.web}.`,
      );
    console.log(
      `MaWall pronto. VS Code aberto e painel disponível em ${links.web}.`,
    );
  } finally {
    unlinkSync(lock);
  }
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
async function delegateAbsolute(mode, flag) {
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), mode, flag],
    { cwd: root, env: process.env, windowsHide: true, stdio: "inherit" },
  );
  child.once("error", (error) => {
    console.error(error.message);
    process.exit(1);
  });
  if (mode === "start") {
    process.once("SIGINT", () => terminateTree(child.pid));
    process.once("SIGTERM", () => terminateTree(child.pid));
  }
  child.once("exit", (code) => process.exit(code ?? 1));
  await new Promise(() => {});
}
if (command === "status") {
  const session = savedSession();
  const ready = await readiness();
  console.log(
    JSON.stringify(
      {
        running: ownsSupervisor(session),
        phase: session?.phase ?? null,
        ready,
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
if (!["start", "open"].includes(command))
  throw new Error("Use start, open, status ou stop.");
if (command === "open") {
  // The controller's absolute command line also identifies a live opening lock.
  if (!process.argv.includes("--desktop-controller"))
    await delegateAbsolute("open", "--desktop-controller");
  const requiredNode = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
  ).engines.node;
  if (process.versions.node !== requiredNode)
    throw new Error(`Use Node ${requiredNode}. Abra Iniciar MaWall Local.cmd.`);
  if (!existsSync(join(root, "services/api/.env")))
    throw new Error(
      "services/api/.env local ausente. Prepare o ambiente antes de iniciar.",
    );
  await openWorkspace();
  process.exit(0);
}
// The absolute supervisor path identifies this exact checkout for status/stop.
if (!process.argv.includes("--supervisor")) {
  await delegateAbsolute("start", "--supervisor");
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
// Fail before starting Docker/builds when shell overrides target another database.
localDevelopmentEnvironment(
  readFileSync(join(root, "services/api/.env"), "utf8"),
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
  // The API compiler exceeds 2 GiB with the complete module graph. Keep a
  // bounded heap while matching the successful standalone development build.
  NODE_OPTIONS: "--max-old-space-size=4096",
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
