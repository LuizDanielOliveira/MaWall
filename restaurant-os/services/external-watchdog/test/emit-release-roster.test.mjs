import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  buildReleaseRoster,
  releaseRosterLine,
} from "../scripts/release-roster.mjs";

const cli = fileURLToPath(
  new URL("../scripts/emit-release-roster.mjs", import.meta.url),
);
const repo = fileURLToPath(new URL("../../../../", import.meta.url));
const sha = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: repo,
  encoding: "utf8",
  timeout: 10_000,
}).trim();
const env = {
  ...process.env,
  RELEASE_SHA: sha,
  GITHUB_OUTPUT: "",
  GITHUB_STEP_SUMMARY: "",
};

test("manual stdout roster can be passed directly as one deploy argument", () => {
  const result = spawnSync(process.execPath, [cli, "--roster-stdout"], {
    env,
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stdout,
    `${releaseRosterLine(sha, buildReleaseRoster(sha))}\n`,
  );
  assert.equal(result.stdout.trim().split(/\r?\n/u).length, 1);
});

test("default human table is preserved, invalid options and SHA fail closed", () => {
  const table = spawnSync(process.execPath, [cli], {
    env,
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(table.status, 0, table.stderr);
  assert.match(table.stdout, /release  [a-f0-9]{40}/u);
  for (const options of [
    { args: ["--typo"], env },
    { args: ["--roster-stdout"], env: { ...env, RELEASE_SHA: "not-a-sha" } },
  ]) {
    const result = spawnSync(process.execPath, [cli, ...options.args], {
      env: options.env,
      encoding: "utf8",
      timeout: 10_000,
    });
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
  }
});
