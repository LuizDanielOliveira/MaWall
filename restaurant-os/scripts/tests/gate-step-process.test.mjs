import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { runGateStep, terminateOwnedTree } from "../lib/gate-step-process.mjs";

const captured = { stdio: "pipe", encoding: "utf8", timeout: 5_000 };
const sourcePath = new URL("../lib/gate-step-process.mjs", import.meta.url)
  .href;

test("normal exits preserve raw argv, stdout, stderr and EOF on stdin", async () => {
  for (const status of [0, 7]) {
    const result = await runGateStep(
      process.execPath,
      [
        "-e",
        "process.stdin.resume(); process.stdin.on('end',()=>{process.stdout.write(process.argv[1]);process.stderr.write('diagnostic');process.exitCode=Number(process.argv[2])})",
        "$(literal) with spaces; (argument)",
        String(status),
      ],
      captured,
    );
    assert.equal(result.status, status);
    assert.equal(result.stdout, "$(literal) with spaces; (argument)");
    assert.equal(result.stderr, "diagnostic");
    assert.equal(result.error, null);
    assert.equal(result.cleanupError, null);
  }
});

test("inherited stdout and stderr still reach the calling process", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { runGateStep } from ${JSON.stringify(sourcePath)};
    const result = await runGateStep(process.execPath, ["-e", "process.stdout.write('out');process.stderr.write('err');process.exitCode=9"], { stdio: "inherit", timeout: 5000 });
    if (result.stdout !== null || result.stderr !== null) process.exit(10);
    process.exit(result.status);
  `,
    ],
    { encoding: "utf8", timeout: 15_000 },
  );
  assert.equal(result.status, 9, result.stderr);
  assert.equal(result.stdout, "out");
  assert.equal(result.stderr, "err");
});

test("captured UTF-8 remains intact across chunks and output has a bound", async () => {
  const utf8 = await runGateStep(
    process.execPath,
    [
      "-e",
      "const b=Buffer.from('ação');process.stdout.write(b.subarray(0,2));setTimeout(()=>process.stdout.write(b.subarray(2)),25)",
    ],
    captured,
  );
  assert.equal(utf8.status, 0);
  assert.equal(utf8.stdout, "ação");
  const noisy = await runGateStep(
    process.execPath,
    ["-e", "setInterval(()=>process.stdout.write('x'.repeat(10000)),1)"],
    { ...captured, maxBuffer: 1024 },
  );
  assert.equal(noisy.error.code, "ENOBUFS");
  assert.equal(noisy.status, null);
  assert.equal(noisy.cleanupError, null);
  assert.equal(Buffer.byteLength(noisy.stdout), 1024);
});

test("a missing executable returns its error without a green status", async () => {
  const result = await runGateStep(
    "mawall-nonexistent-gate-stage",
    [],
    captured,
  );
  assert.equal(result.status, null);
  assert.equal(result.error.code, "ENOENT");
});

test("timeout waits for tree cleanup even if child close arrives first", async () => {
  let cleaned = false;
  const result = await runGateStep(
    process.execPath,
    ["-e", "setInterval(()=>{},1000)"],
    { ...captured, timeout: 250 },
    {
      async terminateTree(child) {
        child.kill("SIGKILL");
        await delay(150);
        cleaned = true;
      },
    },
  );
  assert.equal(cleaned, true);
  assert.equal(result.status, null);
  assert.equal(result.error.code, "ETIMEDOUT");
  assert.equal(result.cleanupError, null);
});

test("cleanup failure remains an indeterminate timeout and requires gate stop", async () => {
  const cause = new Error("controlled cleanup failure");
  const result = await runGateStep(
    process.execPath,
    ["-e", "setInterval(()=>{},1000)"],
    { ...captured, timeout: 250 },
    {
      terminateTree(child) {
        child.kill("SIGKILL");
        throw cause;
      },
    },
  );
  assert.equal(result.status, null);
  assert.equal(result.error.code, "ETIMEDOUT");
  assert.equal(result.cleanupError, cause);
  const gate = readFileSync(
    new URL("../gate-local.mjs", import.meta.url),
    "utf8",
  );
  assert.match(gate, /const resultado = await runGateStep\(/);
  assert.match(
    gate,
    /resultado\.error\?\.code === "ETIMEDOUT" \|\|\s*resultado\.signal != null \|\|\s*resultado\.cleanupError != null/,
  );
  assert.match(
    gate,
    /if \(resultado\.cleanupError\) break;\s*if \(failFast\) break;/,
  );
});

function createTreeFixture(t) {
  let stopped = false;
  const directory = mkdtempSync(join(tmpdir(), "mawall gate tree "));
  const fixture = join(directory, "fixture.cjs");
  const launcher = join(directory, "stage.cmd");
  writeFileSync(
    fixture,
    `
      const fs = require('node:fs');
      const path = require('node:path');
      const { spawn } = require('node:child_process');
      const role = process.argv[2] || 'root';
      const directory = process.env.GATE_TREE_FIXTURE;
      fs.writeFileSync(path.join(directory, role + '.pid'), String(process.pid));
      const pulse = () => fs.appendFileSync(path.join(directory, role + '.pulse'), '.');
      pulse(); setInterval(pulse, 20);
      // Bound the fixture even if an assertion or its parent crashes.
      setTimeout(() => process.exit(80), 25000);
      if (role !== 'grandchild') spawn(process.execPath, [__filename, role === 'root' ? 'child' : 'grandchild'], { stdio: 'inherit' });
    `,
  );
  writeFileSync(launcher, `@"${process.execPath}" "${fixture}"\r\n`);
  const ownedPids = () =>
    readdirSync(directory)
      .filter((file) => file.endsWith(".pid"))
      .map((file) => Number(readFileSync(join(directory, file), "utf8")));
  t.after(() => {
    // Only fixture PIDs created by this test, including on an assertion failure.
    for (const pid of stopped ? [] : ownedPids()) {
      try {
        process.kill(pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  });
  return {
    directory,
    fixture,
    launcher,
    ownedPids,
    markStopped: () => {
      stopped = true;
    },
  };
}

async function assertTreeStopped(
  { directory, ownedPids, markStopped },
  extraPids = [],
) {
  assert.equal(
    ownedPids().length,
    3,
    "root, child and grandchild must all start",
  );
  // Check immediately after await, before any following stage would start.
  for (const pid of new Set([...ownedPids(), ...extraPids])) {
    assert.throws(
      () => process.kill(pid, 0),
      { code: "ESRCH" },
      `fixture PID ${pid} survived timeout`,
    );
  }
  // Do not signal these numeric PIDs again after proving exit: a later
  // process could reuse one while the test checks the stable heartbeat files.
  markStopped();
  const pulses = ["root", "child", "grandchild"].map((role) =>
    join(directory, `${role}.pulse`),
  );
  const before = pulses.map((path) => readFileSync(path, "utf8"));
  await delay(150);
  assert.deepEqual(
    pulses.map((path) => readFileSync(path, "utf8")),
    before,
  );
}

for (const { stdio, forceNonzero = false } of [
  { stdio: "pipe" },
  { stdio: "inherit" },
  { stdio: "pipe", forceNonzero: true },
]) {
  test(
    `timeout terminates owned child and nested grandchild with ${stdio} stdio${forceNonzero ? " and a conservative nonzero cleanup result" : ""}`,
    {
      skip: forceNonzero && process.platform !== "win32",
    },
    async (t) => {
      const tree = createTreeFixture(t);
      const { directory, fixture, launcher } = tree;
      const started = Date.now();
      let rootPid;
      const result = await runGateStep(
        process.platform === "win32" ? `"${launcher}"` : process.execPath,
        process.platform === "win32" ? [] : [fixture],
        {
          ...captured,
          stdio,
          timeout: 5_000,
          shell: process.platform === "win32",
          env: { ...process.env, GATE_TREE_FIXTURE: directory },
        },
        {
          terminateTree(child) {
            rootPid = child.pid;
            return terminateOwnedTree(child, {
              run(command, args, options) {
                const killed = spawnSync(command, args, options);
                // Run the real tree termination first. Model its benign shell
                // race deterministically without making that result verified.
                return forceNonzero
                  ? {
                      ...killed,
                      status: 23,
                      stderr: "controlled nonzero after real taskkill",
                    }
                  : killed;
              },
            });
          },
        },
      );
      assert.equal(result.error?.code, "ETIMEDOUT");
      assert.equal(result.status, null);
      assert.ok(
        Date.now() - started < 15_000,
        "timeout must return within its cleanup budget",
      );
      assert.ok(Number.isInteger(rootPid) && rootPid > 0);
      // Includes cmd.exe itself on Windows, not just the three Node fixtures.
      await assertTreeStopped(tree, [rootPid]);
      if (process.platform === "win32" && result.cleanupError) {
        assert.equal(result.cleanupError.code, "GATE_TREE_CLEANUP_FAILED");
        const gate = readFileSync(
          new URL("../gate-local.mjs", import.meta.url),
          "utf8",
        );
        assert.match(
          gate,
          /if \(resultado\.cleanupError\) break;\s*if \(failFast\) break;/,
        );
        t.diagnostic(
          "Owned fixture is stopped; nonzero taskkill remains INDETERMINADO and stops the gate.",
        );
      } else {
        assert.equal(result.cleanupError, null);
      }
      if (forceNonzero) {
        assert.equal(result.cleanupError?.code, "GATE_TREE_CLEANUP_FAILED");
      }
    },
  );
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  test(
    `POSIX cancellation by ${signal} terminates the separate stage group`,
    {
      skip: process.platform === "win32",
    },
    async (t) => {
      const tree = createTreeFixture(t);
      const driver = join(tree.directory, "driver.mjs");
      const report = join(tree.directory, "result.json");
      writeFileSync(
        driver,
        `
      import { writeFileSync } from "node:fs";
      import { runGateStep } from ${JSON.stringify(sourcePath)};
      const result = await runGateStep(process.execPath, [${JSON.stringify(tree.fixture)}], {
        stdio: "inherit", timeout: 15000,
        env: { ...process.env, GATE_TREE_FIXTURE: ${JSON.stringify(tree.directory)} },
      });
      writeFileSync(${JSON.stringify(report)}, JSON.stringify(result));
      process.exit(result.interruptedSignal === "SIGINT" ? 130 : result.interruptedSignal === "SIGTERM" ? 143 : 1);
    `,
      );
      const child = spawn(process.execPath, [driver], { stdio: "ignore" });
      const closed = once(child, "close");
      t.after(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
      });
      for (
        let attempt = 0;
        attempt < 100 && tree.ownedPids().length !== 3;
        attempt++
      ) {
        await delay(25);
      }
      assert.equal(
        tree.ownedPids().length,
        3,
        "fixture must start before cancellation",
      );
      child.kill(signal);
      const [status] = await closed;
      assert.equal(status, signal === "SIGINT" ? 130 : 143);
      const result = JSON.parse(readFileSync(report, "utf8"));
      assert.equal(result.signal, signal);
      assert.equal(result.status, null);
      assert.equal(result.error.code, "GATE_INTERRUPTED");
      assert.equal(result.cleanupError, null);
      await assertTreeStopped(tree);
    },
  );
}
