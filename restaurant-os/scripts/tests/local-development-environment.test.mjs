import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import {
  localDevelopmentEnvironment,
  inspectApiEnvironmentSchema,
} from "../lib/local-development-environment.mjs";
import { runBounded } from "../lib/bounded-process.mjs";

// Offline guard tests use only the public development service credentials
// declared in Compose; no real environment secret or database connection.
const composeSource = readFileSync(
  new URL("../../docker-compose.yml", import.meta.url),
  "utf8",
);
const composeValue = (name) => {
  const value = composeSource.match(
    new RegExp(`^\\s+${name}:\\s+([^\\s#]+)`, "m"),
  )?.[1];
  assert.ok(value, `Missing public Compose setting: ${name}`);
  return value;
};
const composeUser = composeValue("POSTGRES_USER");
const composePassword = composeValue("POSTGRES_PASSWORD");
const composeDatabase = composeValue("POSTGRES_DB");
function databaseUrl(overrides = {}) {
  const url = new URL("postgresql://localhost:5432/");
  url.username = composeUser;
  url.password = composePassword;
  url.pathname = composeDatabase;
  url.searchParams.set("schema", "public");
  Object.assign(url, overrides);
  return url.href;
}
const local = databaseUrl();
const contents = `NODE_ENV=development\nDATABASE_URL="${local}"\nREDIS_URL=redis://localhost:6379\n`;
const requireApi = createRequire(
  new URL("../../services/api/package.json", import.meta.url),
);

test("bootstrap rejects a remote inherited URL before invoking any infrastructure", () => {
  assert.throws(
    () =>
      localDevelopmentEnvironment(contents, {
        DATABASE_URL: databaseUrl({ hostname: "production.invalid" }),
      }),
    (error) =>
      error.message.includes("DATABASE_URL") &&
      !error.message.includes(composePassword) &&
      !error.message.includes("production.invalid"),
  );
});

test("dotenv's last declaration and shell precedence cannot bypass the local guard", () => {
  const remote = databaseUrl({ hostname: "production.invalid" });
  assert.throws(
    () =>
      localDevelopmentEnvironment(`${contents}\nDATABASE_URL=${remote}`, {}),
    /DATABASE_URL/,
  );
  assert.equal(
    localDevelopmentEnvironment(`DATABASE_URL=${remote}`, {
      DATABASE_URL: local,
    }).DATABASE_URL,
    local,
  );
  assert.equal(
    localDevelopmentEnvironment(
      `${contents}\nexport DATABASE_URL = '${local}' # trailing comment`,
      {},
    ).DATABASE_URL,
    local,
  );
});

test("guard uses the actual dotenv parser for colon declarations and BOMs", () => {
  const remote = databaseUrl({ hostname: "production.invalid" });
  for (const declaration of [
    `DATABASE_URL: ${remote}`,
    `export DATABASE_URL: ${remote}`,
    `\uFEFFDATABASE_URL=${remote}`,
  ]) {
    const source = `${contents}\n${declaration}\n`;
    assert.equal(requireApi("dotenv").parse(source).DATABASE_URL, remote);
    assert.throws(
      () => localDevelopmentEnvironment(source, {}),
      /DATABASE_URL/,
    );
  }
});

test("guard rejects effective dotenv reload controls without printing their values", () => {
  for (const [name, value] of [
    ["DOTENV_CONFIG_PATH", "private-alternate.env"],
    ["DOTENV_CONFIG_OVERRIDE", "true"],
    ["DOTENV_CONFIG_OVERRIDE", "false"],
    ["DOTENV_CONFIG_ENCODING", "utf16le"],
    ["DOTENV_CONFIG_DOTENV_KEY", "synthetic-vault-key"],
    ["DOTENV_KEY", "synthetic-vault-key"],
  ]) {
    for (const [source, inherited] of [
      [contents, { [name]: value }],
      [`${contents}\n${name}=${value}`, {}],
    ]) {
      assert.throws(
        () => localDevelopmentEnvironment(source, inherited),
        (error) =>
          error.message.includes("DOTENV") && !error.message.includes(value),
      );
    }
  }
});

test("empty reload controls and dotenv logging preferences do not change the target", () => {
  const inherited = {
    DOTENV_CONFIG_PATH: "",
    DOTENV_CONFIG_OVERRIDE: "",
    DOTENV_CONFIG_ENCODING: "",
    DOTENV_CONFIG_DOTENV_KEY: "",
    DOTENV_KEY: "",
    DOTENV_CONFIG_QUIET: "true",
    DOTENV_CONFIG_DEBUG: "false",
  };
  assert.equal(
    localDevelopmentEnvironment(contents, inherited).DATABASE_URL,
    local,
  );
});

test(
  "Windows inherited names retain case-insensitive precedence",
  {
    skip: process.platform !== "win32",
  },
  () => {
    for (const inherited of [
      { database_url: databaseUrl({ hostname: "production.invalid" }) },
      { node_env: "production" },
      { redis_url: "redis://remote.invalid:6379" },
      { shadow_database_url: local },
      { dotenv_config_override: "true" },
      { Dotenv_Config_Path: "private-alternate.env" },
    ]) {
      assert.throws(() => localDevelopmentEnvironment(contents, inherited));
    }
    assert.equal(
      localDevelopmentEnvironment(contents, { database_url: local })
        .DATABASE_URL,
      local,
    );
  },
);

test(
  "Windows rejects conflicting case variants rather than guessing their order",
  {
    skip: process.platform !== "win32",
  },
  () => {
    const remote = databaseUrl({ hostname: "production.invalid" });
    assert.throws(
      () =>
        localDevelopmentEnvironment(`${contents}\ndatabase_url=${remote}`, {}),
      /maiusculas\/minusculas/,
    );
    assert.throws(
      () =>
        localDevelopmentEnvironment(contents, {
          DATABASE_URL: local,
          database_url: remote,
        }),
      /maiusculas\/minusculas/,
    );
    assert.equal(
      localDevelopmentEnvironment(`${contents}\ndatabase_url=${local}`, {})
        .DATABASE_URL,
      local,
    );
  },
);

test("real dotenv/config can reload a remote URL but the guard refuses its controls", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "mawall-dotenv-reload-"));
  try {
    const alternate = join(workspace, "alternate.env");
    writeFileSync(
      alternate,
      `DATABASE_URL=${databaseUrl({ hostname: "production.invalid" })}\n`,
    );
    const inherited = {
      ...process.env,
      NODE_ENV: "development",
      DATABASE_URL: local,
      DOTENV_KEY: "",
      DOTENV_CONFIG_DOTENV_KEY: "",
      DOTENV_CONFIG_PATH: alternate,
      // dotenv's current Boolean conversion treats this nonempty string as true.
      DOTENV_CONFIG_OVERRIDE: "false",
      DOTENV_CONFIG_ENCODING: "utf8",
      DOTENV_CONFIG_DEBUG: "",
      DOTENV_CONFIG_QUIET: "true",
    };
    const result = await runBounded(
      process.execPath,
      [
        "-e",
        `
      require(${JSON.stringify(requireApi.resolve("dotenv/config"))});
      console.log(new URL(process.env.DATABASE_URL).hostname);
    `,
      ],
      { env: inherited, timeoutMs: 5000 },
    );
    assert.equal(result.status, 0);
    assert.equal(result.stdout.trim(), "production.invalid");
    assert.throws(
      () => localDevelopmentEnvironment(contents, inherited),
      (error) =>
        error.message.includes("DOTENV") && !error.message.includes(alternate),
    );
  } finally {
    assert.ok(workspace.startsWith(join(tmpdir(), "mawall-dotenv-reload-")));
    rmSync(workspace, { recursive: true, force: true });
  }
});

test("bootstrap rejects production mode, shadow URLs and libpq query overrides", () => {
  assert.throws(
    () => localDevelopmentEnvironment(contents, { NODE_ENV: "production" }),
    /NODE_ENV/,
  );
  assert.throws(
    () => localDevelopmentEnvironment(contents, { SHADOW_DATABASE_URL: local }),
    /SHADOW_DATABASE_URL/,
  );
  for (const value of [
    `${local}&host=production.invalid`,
    `${local}&dbname=other`,
    databaseUrl({ hostname: "localhost.attacker.invalid" }),
    databaseUrl({ pathname: "/production" }),
    databaseUrl({ port: "15432" }),
  ])
    assert.throws(
      () => localDevelopmentEnvironment(contents, { DATABASE_URL: value }),
      /DATABASE_URL/,
    );
});

test("bootstrap validates the effective Redis endpoint without exposing credentials", () => {
  for (const value of [
    "redis://password@remote.invalid:6379",
    "redis://localhost:6379?host=remote.invalid",
  ]) {
    assert.throws(
      () => localDevelopmentEnvironment(contents, { REDIS_URL: value }),
      /REDIS_URL/,
    );
  }
  assert.throws(
    () =>
      localDevelopmentEnvironment(contents, {
        REDIS_URL: "",
        REDIS_HOST: "remote.invalid",
      }),
    /REDIS_HOST/,
  );
  assert.equal(
    localDevelopmentEnvironment(contents, {}).REDIS_URL,
    "redis://localhost:6379",
  );
});

test("actual API schema rejects bad secrets and reports only field names", async () => {
  const secret = "too-short";
  const report = await inspectApiEnvironmentSchema({
    ...process.env,
    NODE_ENV: "development",
    DATABASE_URL: local,
    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: secret,
  });
  assert.equal(report.valid, false);
  assert.ok(report.fields.includes("JWT_ACCESS_SECRET"));
  assert.ok(!JSON.stringify(report).includes(secret));
});

test("bootstrap CLI refuses inherited production URL without writing keys or running Docker", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "mawall-bootstrap-guard-"));
  try {
    mkdirSync(join(workspace, "scripts", "lib"), { recursive: true });
    mkdirSync(join(workspace, "services", "api"), { recursive: true });
    for (const file of [
      "dev-bootstrap.mjs",
      "lib/local-development-environment.mjs",
      "lib/bounded-process.mjs",
    ]) {
      copyFileSync(
        new URL(`../${file}`, import.meta.url),
        join(workspace, "scripts", file),
      );
    }
    const envFile = join(workspace, "services", "api", ".env");
    writeFileSync(envFile, contents);
    const dotenvDirectory = join(
      workspace,
      "services",
      "api",
      "node_modules",
      "dotenv",
    );
    mkdirSync(dotenvDirectory, { recursive: true });
    // The isolated CLI uses the installed parser, not a second implementation.
    writeFileSync(
      join(dotenvDirectory, "index.js"),
      `module.exports = require(${JSON.stringify(requireApi.resolve("dotenv"))});\n`,
    );
    const result = await runBounded(
      process.execPath,
      [join(workspace, "scripts", "dev-bootstrap.mjs")],
      {
        cwd: workspace,
        env: {
          ...process.env,
          DATABASE_URL: databaseUrl({ hostname: "production.invalid" }),
        },
        timeoutMs: 5000,
      },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /DATABASE_URL efetiva/);
    assert.doesNotMatch(
      result.stdout + result.stderr,
      /production\.invalid|Subindo PostgreSQL|Gerando o Prisma/,
    );
    assert.ok(!(result.stdout + result.stderr).includes(composePassword));
    assert.equal(readFileSync(envFile, "utf8"), contents);
    const reloadResult = await runBounded(
      process.execPath,
      [join(workspace, "scripts", "dev-bootstrap.mjs")],
      {
        cwd: workspace,
        env: {
          ...process.env,
          DATABASE_URL: local,
          DOTENV_CONFIG_OVERRIDE: "true",
          DOTENV_CONFIG_PATH: "private-alternate.env",
        },
        timeoutMs: 5000,
      },
    );
    assert.equal(reloadResult.status, 1);
    assert.match(reloadResult.stderr, /DOTENV/);
    assert.doesNotMatch(
      reloadResult.stdout + reloadResult.stderr,
      /private-alternate\.env|Subindo PostgreSQL|Gerando o Prisma|Aplicando migrations/,
    );
    assert.equal(readFileSync(envFile, "utf8"), contents);
  } finally {
    assert.ok(workspace.startsWith(join(tmpdir(), "mawall-bootstrap-guard-")));
    rmSync(workspace, { recursive: true, force: true });
  }
});
