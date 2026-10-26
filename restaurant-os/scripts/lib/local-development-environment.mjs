import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runBounded } from "./bounded-process.mjs";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const requireApi = createRequire(
  new URL("../../services/api/package.json", import.meta.url),
);
const DOTENV_RELOAD_CONTROLS = new Set([
  "DOTENV_CONFIG_PATH",
  "DOTENV_CONFIG_OVERRIDE",
  "DOTENV_CONFIG_ENCODING",
  "DOTENV_CONFIG_DOTENV_KEY",
  "DOTENV_KEY",
]);

function canonicalEnvironment(environment) {
  if (process.platform !== "win32") return environment;
  const canonical = {};
  for (const [name, value] of Object.entries(environment)) {
    const key = name.toUpperCase();
    if (Object.hasOwn(canonical, key) && canonical[key] !== value) {
      throw new Error(
        "Ambiente local contem variaveis conflitantes que diferem apenas em maiusculas/minusculas; nenhum servico foi alterado.",
      );
    }
    canonical[key] = value;
  }
  return canonical;
}

/** Match dotenv's effective precedence, including duplicate keys and comments. */
export function localDevelopmentEnvironment(contents, inherited = process.env) {
  let configured;
  try {
    // Use the same parser as Prisma and Nest, including colon syntax and BOMs.
    configured = requireApi("dotenv").parse(contents);
  } catch {
    throw new Error(
      "Nao foi possivel interpretar o ambiente local com dotenv da API; nenhum servico foi alterado.",
    );
  }
  const environment = {
    ...canonicalEnvironment(configured),
    ...canonicalEnvironment(inherited),
  };
  for (const name of DOTENV_RELOAD_CONTROLS) {
    // dotenv treats even OVERRIDE=false as truthy; reject every nonempty value.
    if (environment[name] !== undefined && environment[name] !== "") {
      throw new Error(
        "Remova controles de recarga DOTENV do ambiente local; eles podem trocar a configuracao apos a validacao. Nenhum servico foi alterado.",
      );
    }
  }
  if ((environment.NODE_ENV ?? "development") !== "development") {
    throw new Error(
      "Bootstrap local exige NODE_ENV=development; nenhum servico foi alterado.",
    );
  }
  let database;
  try {
    database = new URL(environment.DATABASE_URL);
    const query = [...database.searchParams];
    if (
      !["postgres:", "postgresql:"].includes(database.protocol) ||
      !LOCAL_HOSTS.has(database.hostname) ||
      (database.port || "5432") !== "5432" ||
      decodeURIComponent(database.pathname) !== "/restaurant_os" ||
      decodeURIComponent(database.username) !== "restaurant" ||
      decodeURIComponent(database.password) !== "restaurant" ||
      database.hash ||
      query.some(([key, value]) => key !== "schema" || value !== "public") ||
      query.length > 1
    )
      throw new Error();
  } catch {
    throw new Error(
      "DATABASE_URL efetiva nao coincide com o PostgreSQL local do Compose. Remova overrides do terminal; nenhuma migration foi executada.",
    );
  }
  if (environment.SHADOW_DATABASE_URL) {
    throw new Error(
      "Remova SHADOW_DATABASE_URL da sessao local de bootstrap; migrate deploy nao precisa de shadow database.",
    );
  }
  if (environment.REDIS_URL) {
    try {
      const redis = new URL(environment.REDIS_URL);
      if (
        !["redis:", "rediss:"].includes(redis.protocol) ||
        !LOCAL_HOSTS.has(redis.hostname) ||
        (redis.port || "6379") !== "6379" ||
        redis.search ||
        redis.hash
      )
        throw new Error();
    } catch {
      throw new Error(
        "REDIS_URL efetiva deve apontar para o Redis local do Compose, sem parametros adicionais.",
      );
    }
  } else if (
    environment.REDIS_HOST &&
    (!LOCAL_HOSTS.has(environment.REDIS_HOST) ||
      String(environment.REDIS_PORT || "6379") !== "6379")
  ) {
    throw new Error(
      "REDIS_HOST/REDIS_PORT efetivos devem apontar para o Redis local do Compose.",
    );
  }
  return environment;
}

/** Runs the actual API schema without importing AppModule or connecting to services. */
export async function inspectApiEnvironmentSchema(environment) {
  try {
    const result = await runBounded(
      process.execPath,
      [
        "--import",
        pathToFileURL(requireApi.resolve("tsx")).href,
        fileURLToPath(
          new URL("../check-local-environment.ts", import.meta.url),
        ),
      ],
      { env: environment, timeoutMs: 20_000, maxOutputBytes: 32_768 },
    );
    if (result.status !== 0 && result.status !== 1)
      return { valid: false, fields: [], reason: "SCHEMA_CHECK_UNAVAILABLE" };
    const report = JSON.parse(result.stdout.trim());
    if (typeof report.valid !== "boolean" || !Array.isArray(report.fields))
      throw new Error();
    return report;
  } catch {
    return { valid: false, fields: [], reason: "SCHEMA_CHECK_UNAVAILABLE" };
  }
}
