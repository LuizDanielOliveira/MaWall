import assert from "node:assert/strict";
import test from "node:test";
import { runBounded } from "../lib/bounded-process.mjs";

test("preserves a tool's output and nonzero exit without interpreting shell text", async () => {
  const result = await runBounded(
    process.execPath,
    [
      "-e",
      "process.stdout.write(process.argv[1]); process.stderr.write('diagnostic'); process.exitCode=7",
      "$(never-run); literal",
    ],
    { timeoutMs: 5_000 },
  );
  assert.equal(result.status, 7);
  assert.equal(result.stdout, "$(never-run); literal");
  assert.equal(result.stderr, "diagnostic");
  assert.equal(result.error, null);
});

test("a silent hung tool is unavailable within a finite deadline", async () => {
  const result = await runBounded(
    process.execPath,
    ["-e", "setInterval(()=>{},1000)"],
    { timeoutMs: 250 },
  );
  assert.equal(result.timedOut, true);
  assert.equal(result.error.code, "ETIMEDOUT");
  assert.notEqual(result.status, 0);
  assert.ok(result.durationMs < 7_000);
});

test("timeout also terminates a descendant holding inherited output open", async () => {
  const source =
    "const c=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'inherit'}); console.log(c.pid);setInterval(()=>{},1000)";
  const result = await runBounded(process.execPath, ["-e", source], {
    timeoutMs: 1_000,
  });
  const descendant = Number(result.stdout.trim());
  assert.ok(Number.isInteger(descendant) && descendant > 0);
  assert.equal(result.timedOut, true);
  // Allow the OS to reap the terminated child; this does not extend the tool deadline.
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      process.kill(descendant, 0);
    } catch (error) {
      assert.equal(error.code, "ESRCH");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail("owned descendant survived timeout");
});

test("missing tool and excessive output never become PASS", async () => {
  const missing = await runBounded("mawall-nonexistent-audit-tool", [], {
    timeoutMs: 500,
  });
  assert.equal(missing.error.code, "ENOENT");
  const noisy = await runBounded(
    process.execPath,
    ["-e", "setInterval(()=>process.stdout.write('x'.repeat(10000)),1)"],
    { timeoutMs: 5_000, maxOutputBytes: 1024 },
  );
  assert.equal(noisy.error.code, "MAX_OUTPUT");
  assert.equal(Buffer.byteLength(noisy.stdout), 1024);
});
