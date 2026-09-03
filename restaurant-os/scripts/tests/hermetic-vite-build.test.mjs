import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  HERMETIC_VITE_DISABLED_ENV_PREFIX,
  HERMETIC_VITE_ENV_DIRECTORY,
  HERMETIC_VITE_PROFILE_ENV,
  RELEASE_BETA_VITE_PROFILE,
  createHermeticViteBuildEnvironment,
  expectedHermeticViteFingerprints,
  hermeticViteConfigProblems,
  validateHermeticViteArtifacts,
  validateHermeticViteProfile,
} from "../lib/hermetic-vite-build.mjs";

const SHA = "1dcb53badf370fe3274e380974d97daae2b584f4";
const RESTAURANT_OS_ROOT = fileURLToPath(new URL("../..", import.meta.url));

test("perfil beta publico e versionado, sem ativar paredes externas", () => {
  assert.deepEqual(validateHermeticViteProfile(RELEASE_BETA_VITE_PROFILE), []);
  assert.equal(RELEASE_BETA_VITE_PROFILE.schemaVersion, 1);
  assert.equal(RELEASE_BETA_VITE_PROFILE.profileId, "rel00-beta-v1");
  assert.deepEqual(RELEASE_BETA_VITE_PROFILE.applications.web.publicEnv, {
    VITE_API_URL: "",
    VITE_REALTIME_URL: "",
    VITE_SOCKET_URL: "",
    VITE_STOREFRONT_ORIGIN: "",
    VITE_RUM_SAMPLE_RATE: "",
  });
  assert.deepEqual(RELEASE_BETA_VITE_PROFILE.applications.menu.publicEnv, {
    VITE_API_URL: "",
    VITE_MAPBOX_PUBLIC_TOKEN: "",
    VITE_RUM_SAMPLE_RATE: "",
  });
  for (const fingerprint of Object.values(expectedHermeticViteFingerprints())) {
    assert.match(fingerprint, /^sha256:[0-9a-f]{16}$/u);
  }
});

test("ambiente filho usa allowlist e remove VITE, segredos e opcoes de Node herdados", () => {
  const environment = createHermeticViteBuildEnvironment({
    candidateSha: SHA.toUpperCase(),
    parentEnv: {
      PATH: "toolchain-path",
      SystemRoot: "windows-root",
      TEMP: "temp-root",
      VITE_API_URL: "https://sentinel-process-env.invalid",
      vite_lowercase_sentinel: "must-not-pass",
      DATABASE_URL: "postgresql://must-not-pass",
      ANTHROPIC_API_KEY: "must-not-pass",
      NODE_OPTIONS: "--require=must-not-pass",
      RAILWAY_GIT_COMMIT_SHA: "a".repeat(40),
      NPM_CONFIG_USERCONFIG: "must-not-pass",
    },
  });

  assert.equal(environment.PATH, "toolchain-path");
  assert.equal(environment.SystemRoot, "windows-root");
  assert.equal(environment.APP_GIT_SHA, SHA);
  assert.equal(environment.RELEASE_CANDIDATE, "true");
  assert.equal(environment.NODE_ENV, "production");
  assert.equal(environment.CI, "true");
  assert.ok(environment[HERMETIC_VITE_PROFILE_ENV]);
  for (const forbidden of [
    "VITE_API_URL",
    "vite_lowercase_sentinel",
    "DATABASE_URL",
    "ANTHROPIC_API_KEY",
    "NODE_OPTIONS",
    "RAILWAY_GIT_COMMIT_SHA",
    "NPM_CONFIG_USERCONFIG",
  ]) {
    assert.equal(environment[forbidden], undefined, forbidden);
  }
});

test("configs reais tornam perfil autoritativo e apontam Vite para envDir vazio", async () => {
  const configurations = [
    ["web", join(RESTAURANT_OS_ROOT, "apps", "web", "vite.config.ts")],
    ["menu", join(RESTAURANT_OS_ROOT, "apps", "menu", "vite.config.ts")],
  ];
  for (const [application, path] of configurations) {
    const source = await readFile(path, "utf8");
    assert.deepEqual(hermeticViteConfigProblems(source, application), []);
    assert.match(source, /envDir:\s*hermetic\s*\?/u);
    assert.match(source, /envPrefix:\s*hermetic\s*\?/u);
    assert.match(source, /loadEnv\(mode, process\.cwd\(\)/u);
  }
  assert.equal(HERMETIC_VITE_DISABLED_ENV_PREFIX.startsWith("VITE_"), false);
  assert.match(
    HERMETIC_VITE_ENV_DIRECTORY.replaceAll("\\", "/"),
    /scripts\/lib\/hermetic-vite-env\/?$/u,
  );
});

test("arquivo .env.local ignorado fica fora do envDir usado pelo candidato", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "mawall-vite-dotenv-sentinel-"));
  try {
    const applicationRoot = join(fixture, "apps", "web");
    await mkdir(applicationRoot, { recursive: true });
    await writeFile(
      join(applicationRoot, ".env.local"),
      "VITE_API_URL=https://sentinel-dotenv.invalid\n",
      "utf8",
    );
    assert.notEqual(
      resolve(applicationRoot),
      resolve(HERMETIC_VITE_ENV_DIRECTORY),
    );
    assert.equal(
      (await readFile(join(applicationRoot, ".env.local"), "utf8")).includes(
        "sentinel-dotenv",
      ),
      true,
    );
    assert.equal(
      JSON.stringify(RELEASE_BETA_VITE_PROFILE).includes("sentinel-dotenv"),
      false,
    );
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

test("manifestos construidos precisam carregar os fingerprints esperados", async () => {
  const fixture = await mkdtemp(join(tmpdir(), "mawall-vite-artifacts-"));
  try {
    const expected = expectedHermeticViteFingerprints();
    for (const [application, service] of [
      ["web", "restaurant-os-web"],
      ["menu", "restaurant-os-menu"],
    ]) {
      const distribution = join(fixture, "apps", application, "dist");
      await mkdir(distribution, { recursive: true });
      await writeFile(
        join(distribution, "version.json"),
        JSON.stringify({
          service,
          configFingerprint: expected[service],
        }),
        "utf8",
      );
    }
    assert.equal(
      (await validateHermeticViteArtifacts({ projectRoot: fixture })).length,
      2,
    );
    await writeFile(
      join(fixture, "apps", "menu", "dist", "version.json"),
      JSON.stringify({
        service: "restaurant-os-menu",
        configFingerprint: "sha256:ffffffffffffffff",
      }),
      "utf8",
    );
    await assert.rejects(
      validateHermeticViteArtifacts({ projectRoot: fixture }),
      /HERMETIC_VITE_ARTIFACT_FINGERPRINT_MISMATCH:restaurant-os-menu/u,
    );
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});
