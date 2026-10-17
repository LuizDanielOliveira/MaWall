import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { replaceGateReportSync } from "../lib/gate-local-report.mjs";

for (const code of ["EPERM", "EACCES", "EBUSY"]) {
  test("atomic report replacement retries transient Windows " + code, (t) => {
    const directory = mkdtempSync(join(tmpdir(), "mawall-report-retry-"));
    // O antivirus do Windows segura a pasta por alguns ms (ENOTEMPTY): a
    // limpeza tenta de novo, e o que o teste confere nao muda.
    t.after(() =>
      rmSync(directory, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      }),
    );
    const destination = join(directory, "report.json");
    const temporary = join(directory, "report.json.tmp");
    writeFileSync(destination, '{"result":"previous"}');
    writeFileSync(temporary, '{"result":"next"}');
    let attempts = 0;
    const waits = [];
    replaceGateReportSync(temporary, destination, {
      platform: "win32",
      rename(source, target) {
        assert.equal(source, temporary);
        assert.equal(target, destination);
        assert.equal(JSON.parse(readFileSync(target, "utf8")).result, "previous");
        attempts += 1;
        if (attempts <= 2) throw Object.assign(new Error("locked"), { code });
        renameSync(source, target);
      },
      pause: (delay) => waits.push(delay),
    });
    assert.equal(attempts, 3);
    assert.deepEqual(waits, [25, 50]);
    assert.equal(JSON.parse(readFileSync(destination, "utf8")).result, "next");
  });
}

test("persistent lock has a finite budget and preserves the last complete report", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "mawall-report-retry-"));
  t.after(() =>
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    }),
  );
  const destination = join(directory, "report.json");
  const temporary = join(directory, "report.json.tmp");
  writeFileSync(destination, '{"result":"previous"}');
  writeFileSync(temporary, '{"result":"next"}');
  const failure = Object.assign(new Error("still locked"), { code: "EPERM" });
  let attempts = 0;
  const waits = [];
  assert.throws(() => replaceGateReportSync(temporary, destination, {
    platform: "win32",
    rename() { attempts += 1; throw failure; },
    pause: (delay) => waits.push(delay),
  }), (error) => error === failure);
  assert.equal(attempts, 7);
  assert.equal(waits.reduce((sum, delay) => sum + delay, 0), 775);
  assert.equal(JSON.parse(readFileSync(destination, "utf8")).result, "previous");
  assert.equal(JSON.parse(readFileSync(temporary, "utf8")).result, "next");
});

for (const [platform, code] of [["linux", "EPERM"], ["darwin", "EBUSY"], ["win32", "ENOENT"], ["win32", "ENOSPC"]]) {
  test("report replacement propagates " + platform + "/" + code + " immediately", () => {
    const failure = Object.assign(new Error("filesystem error"), { code });
    let attempts = 0;
    assert.throws(() => replaceGateReportSync("temporary", "destination", {
      platform,
      rename() { attempts += 1; throw failure; },
      pause() { assert.fail("must not retry"); },
    }), (error) => error === failure);
    assert.equal(attempts, 1);
  });
}
