import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";

const projectRoot = new URL("../", import.meta.url);
const apiEnvironmentFile = new URL("../services/api/.env", import.meta.url);
const LOCAL_DATABASE_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const COMPOSE_DATABASE = Object.freeze({
  host: "localhost",
  port: "5432",
  database: "restaurant_os",
  user: "restaurant",
  password: "restaurant",
});
const options = new Set(process.argv.slice(2));

/**
 * Chaves AES-256 que o ambiente local precisa ter para os fluxos que selam
 * segredo funcionarem.
 *
 * `SECRETS_MASTER_KEY` entrou aqui depois de custar uma sessao de depuracao: sem
 * ela, registrar credencial de integracao devolve `503 Referencia de segredo
 * indisponivel ou invalida`, que nao diz qual variavel falta. O `.env.example`
 * documentava, o bootstrap nao gerava, e o erro aparecia so no meio do wizard.
 *
 * FICA AQUI EM CIMA de proposito: o bloco `try` abaixo chama
 * `ensureDevelopmentMfaKey()` no topo do arquivo. Funcao e hoisted, `const` nao
 * — com a lista declarada depois, a primeira execucao morria em "Cannot access
 * 'DEVELOPMENT_AES_KEYS' before initialization" e o bootstrap local nao subia.
 */
const DEVELOPMENT_AES_KEYS = [
  {
    name: "MFA_ENCRYPTION_KEY",
    versionName: "MFA_ENCRYPTION_KEY_VERSION",
    label: "Chave MFA",
  },
  {
    name: "SECRETS_MASTER_KEY",
    versionName: "SECRETS_MASTER_KEY_VERSION",
    label: "Chave mestra de segredos",
  },
];

if (options.has("--help") || options.has("-h")) {
  printHelp();
  process.exit(0);
}

const unknownOptions = [...options].filter(
  (option) => option !== "--seed-empty",
);
if (unknownOptions.length > 0) {
  fail(`Opcao desconhecida: ${unknownOptions.join(", ")}. Use --help.`);
}

try {
  await assertLocalDatabaseConfiguration();
  await ensureDevelopmentMfaKey();
  await assertDockerIsReady();

  log("Subindo PostgreSQL e Redis (volumes existentes serao preservados)...");
  await run("docker", ["compose", "up", "-d", "postgres", "redis"]);

  await waitForService(
    "PostgreSQL",
    () =>
      succeeds("docker", [
        "compose",
        "exec",
        "-T",
        "postgres",
        "pg_isready",
        "-U",
        COMPOSE_DATABASE.user,
        "-d",
        COMPOSE_DATABASE.database,
      ]),
    60_000,
  );
  await waitForService(
    "Redis",
    async () => {
      const result = await run(
        "docker",
        ["compose", "exec", "-T", "redis", "redis-cli", "ping"],
        { capture: true, allowFailure: true },
      );
      return result.code === 0 && result.stdout.trim() === "PONG";
    },
    30_000,
  );

  log("Gerando o Prisma Client...");
  await runPnpm(["--filter", "api", "db:generate"]);

  log("Aplicando migrations pendentes (sem reset de dados)...");
  await runPnpm(["--filter", "api", "db:migrate:deploy"]);

  if (options.has("--seed-empty")) {
    await seedOnlyWhenDatabaseIsEmpty();
  }

  console.log("");
  log("Ambiente local preparado com sucesso.");
  console.log("  API:        pnpm --filter api start:dev");
  console.log("  Monorepo:   pnpm dev:apps");
  console.log("  Readiness:  http://localhost:3333/api/health/ready");
  console.log("  Encerrar:   pnpm infra:down (preserva os volumes)");
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

async function ensureDevelopmentMfaKey() {
  for (const key of DEVELOPMENT_AES_KEYS) {
    await ensureDevelopmentAesKey(key);
  }
}

async function ensureDevelopmentAesKey({ name, versionName, label }) {
  const contents = await readFile(apiEnvironmentFile, "utf8");
  const nodeEnvironment =
    readEnvironmentValue(contents, "NODE_ENV") ?? "development";
  const configuredKey = readEnvironmentValue(contents, name);

  if (configuredKey) {
    if (!/^[a-fA-F0-9]{64}$/.test(configuredKey)) {
      throw new Error(
        `${name} local e invalida; ela deve conter exatamente 64 caracteres hexadecimais.`,
      );
    }
    log(`${label} local configurada (valor oculto).`);
    return;
  }

  if (nodeEnvironment !== "development") {
    throw new Error(
      `${name} ausente em NODE_ENV=${nodeEnvironment}; configure-a pelo gestor de segredos. O bootstrap nao gera chaves fora de development.`,
    );
  }

  const additions = [
    "",
    "# Gerada automaticamente pelo bootstrap local; nunca versionar ou reutilizar em producao.",
    `${name}=${randomBytes(32).toString("hex")}`,
  ];
  if (!readEnvironmentValue(contents, versionName)) {
    additions.push(`${versionName}=1`);
  }
  additions.push("");

  const separator = contents.endsWith("\n") ? "" : "\n";
  await writeFile(
    apiEnvironmentFile,
    `${contents}${separator}${additions.join("\n")}`,
    "utf8",
  );
  log(`${label} aleatoria criada no .env local (valor oculto).`);
}

async function assertLocalDatabaseConfiguration() {
  let contents;
  try {
    contents = await readFile(apiEnvironmentFile, "utf8");
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") {
      throw new Error(
        "services/api/.env nao existe. Crie-o a partir de .env.example antes do bootstrap.",
      );
    }
    throw error;
  }

  const connectionString = readEnvironmentValue(contents, "DATABASE_URL");
  if (!connectionString) {
    throw new Error("DATABASE_URL nao foi definida em services/api/.env.");
  }

  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL de services/api/.env nao e uma URL valida.");
  }

  const protocolIsPostgres =
    url.protocol === "postgresql:" || url.protocol === "postgres:";
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const port = url.port || "5432";
  const matchesCompose =
    protocolIsPostgres &&
    LOCAL_DATABASE_HOSTS.has(url.hostname.toLowerCase()) &&
    port === COMPOSE_DATABASE.port &&
    database === COMPOSE_DATABASE.database &&
    decodeURIComponent(url.username) === COMPOSE_DATABASE.user &&
    decodeURIComponent(url.password) === COMPOSE_DATABASE.password;

  if (!matchesCompose) {
    throw new Error(
      "DATABASE_URL nao coincide com o PostgreSQL local de docker-compose.yml. O bootstrap foi interrompido para evitar migrations no banco errado.",
    );
  }

  log(
    `Destino validado: postgresql://${COMPOSE_DATABASE.host}:${COMPOSE_DATABASE.port}/${COMPOSE_DATABASE.database} (credenciais ocultas).`,
  );
}

async function assertDockerIsReady() {
  const compose = await run("docker", ["compose", "version"], {
    capture: true,
    allowFailure: true,
  });
  if (compose.code !== 0) {
    throw new Error(
      "Docker Compose nao esta disponivel. Instale ou repare o Docker Desktop.",
    );
  }

  const engine = await run(
    "docker",
    ["info", "--format", "{{.ServerVersion}}"],
    {
      capture: true,
      allowFailure: true,
    },
  );
  if (engine.code !== 0 || !engine.stdout.trim()) {
    throw new Error(
      "Docker Engine nao esta ativo. Abra o Docker Desktop, aguarde ele iniciar e execute novamente.",
    );
  }

  log(`Docker Engine ativo (versao ${engine.stdout.trim()}).`);
}

async function seedOnlyWhenDatabaseIsEmpty() {
  log("Validando se o banco esta vazio antes do seed demo...");
  const result = await run(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "postgres",
      "psql",
      "-U",
      COMPOSE_DATABASE.user,
      "-d",
      COMPOSE_DATABASE.database,
      "-tAc",
      'SELECT COUNT(*) FROM "Tenant";',
    ],
    { capture: true },
  );

  const tenantCount = Number.parseInt(result.stdout.trim(), 10);
  if (!Number.isInteger(tenantCount)) {
    throw new Error(
      "Nao foi possivel confirmar se o banco esta vazio; o seed nao foi executado.",
    );
  }
  if (tenantCount !== 0) {
    throw new Error(
      "Seed recusado: o banco ja contem tenant(s). Nenhum dado foi alterado.",
    );
  }

  log("Banco vazio confirmado; executando seed demo inicial...");
  // `--execute` explicito: o seed demo passou a ser DRY-RUN por padrao (ele cria
  // contas de senha conhecida e apaga linhas). Chamado por `tsx` direto, e nao
  // por `prisma db seed`, porque o encaminhamento de argumentos atravessa
  // `pnpm exec` + Prisma CLI e nao ha por que depender disso aqui.
  await runPnpm([
    "--filter",
    "api",
    "exec",
    "tsx",
    "prisma/seed.ts",
    "--execute",
  ]);
}

async function waitForService(name, check, timeoutMs) {
  const startedAt = Date.now();
  process.stdout.write(`[bootstrap] Aguardando ${name}`);

  while (Date.now() - startedAt < timeoutMs) {
    if (await check()) {
      process.stdout.write(" pronto.\n");
      return;
    }
    process.stdout.write(".");
    await delay(1_000);
  }

  process.stdout.write("\n");
  throw new Error(
    `${name} nao ficou pronto em ${Math.round(timeoutMs / 1_000)}s. Consulte: docker compose logs ${name === "PostgreSQL" ? "postgres" : "redis"}`,
  );
}

async function succeeds(command, args) {
  const result = await run(command, args, {
    capture: true,
    allowFailure: true,
  });
  return result.code === 0;
}

function runPnpm(args) {
  const packageManagerEntrypoint = process.env.npm_execpath;
  if (!packageManagerEntrypoint) {
    throw new Error(
      "Inicie o bootstrap pelo script do pnpm: pnpm dev:bootstrap.",
    );
  }

  const isJavaScriptEntrypoint = /\.(?:c?js|mjs)$/i.test(
    packageManagerEntrypoint,
  );
  const executable = isJavaScriptEntrypoint
    ? process.execPath
    : packageManagerEntrypoint;
  const commandArguments = isJavaScriptEntrypoint
    ? [packageManagerEntrypoint, ...args]
    : args;

  return run(executable, commandArguments);
}

function run(command, args, { capture = false, allowFailure = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      env: process.env,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
      shell: false,
    });

    let stdout = "";
    let stderr = "";
    if (capture) {
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
    }

    child.once("error", (error) => {
      if (allowFailure) {
        resolve({ code: 1, stdout, stderr: error.message });
        return;
      }
      reject(
        new Error(`Nao foi possivel executar ${command}: ${error.message}`),
      );
    });
    child.once("exit", (code, signal) => {
      const exitCode = code ?? 1;
      if (exitCode === 0 || allowFailure) {
        resolve({ code: exitCode, stdout, stderr });
        return;
      }
      reject(
        new Error(
          `${command} ${args.join(" ")} falhou (${signal ?? `exit ${exitCode}`}).${capture && stderr.trim() ? ` ${stderr.trim()}` : ""}`,
        ),
      );
    });
  });
}

function readEnvironmentValue(contents, key) {
  const line = contents
    .split(/\r?\n/)
    .find((candidate) => candidate.trimStart().startsWith(`${key}=`));
  if (!line) return null;

  const raw = line.slice(line.indexOf("=") + 1).trim();
  if (
    raw.length >= 2 &&
    ((raw.startsWith('"') && raw.endsWith('"')) ||
      (raw.startsWith("'") && raw.endsWith("'")))
  ) {
    return raw.slice(1, -1);
  }
  return raw;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function log(message) {
  console.log(`[bootstrap] ${message}`);
}

function fail(message) {
  console.error(`[bootstrap] ERRO: ${message}`);
  process.exit(1);
}

function printHelp() {
  console.log(`Bootstrap local seguro do Restaurant OS

Uso:
  pnpm dev
  pnpm dev:bootstrap
  pnpm dev:bootstrap:seed-empty

O bootstrap sobe PostgreSQL e Redis, aguarda os servicos, gera o Prisma Client
e aplica migrations. Ele nunca remove volumes nem reseta dados.

pnpm dev executa o bootstrap e, depois, inicia os aplicativos. Use dev:apps
somente quando a infraestrutura e o banco ja estiverem preparados.

--seed-empty  Executa o seed demo somente se a tabela Tenant estiver vazia.
              Se existir qualquer tenant, o seed e recusado sem alteracoes.`);
}
