import assert from "node:assert/strict";
import test from "node:test";
import { platformOverviewVerdict } from "./platform-overview-verdict.ts";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";
import { readFileSync } from "node:fs";

registerTsxHooks();
const base = {
  commercialAttention: 0,
  readFailed: false,
  readPending: false,
  deadLetter: {
    total: 0,
    awaitingHumanGroups: 0,
    scanExhausted: true,
    automatic: { enabled: false },
  },
};
test("empty confirmed queue remains healthy even when there is nothing to clean", () => {
  assert.deepEqual(platformOverviewVerdict(base), {
    tone: "success",
    key: "calm",
  });
});
test("a truncated zero-human sample cannot claim everything is stable", () => {
  assert.deepEqual(
    platformOverviewVerdict({
      ...base,
      deadLetter: { ...base.deadLetter, total: 71042, scanExhausted: false },
    }),
    { tone: "warning", key: "partial" },
  );
});
test("missing summary is unknown rather than an empty queue", () => {
  assert.deepEqual(
    platformOverviewVerdict({ ...base, deadLetter: undefined }),
    { tone: "warning", key: "partial" },
  );
});
test("query error outranks cached healthy data and loading", () => {
  assert.deepEqual(
    platformOverviewVerdict({ ...base, readFailed: true, readPending: true }),
    { tone: "danger", key: "unreadable" },
  );
});
test("a complete historical inventory distinguishes disabled cleanup from automatic cleanup", () => {
  const deadLetter = { ...base.deadLetter, total: 71042 };
  assert.deepEqual(platformOverviewVerdict({ ...base, deadLetter }), {
    tone: "warning",
    key: "historyDisabled",
  });
  assert.deepEqual(
    platformOverviewVerdict({
      ...base,
      deadLetter: { ...deadLetter, automatic: { enabled: true } },
    }),
    { tone: "neutral", key: "history" },
  );
});
test("human cases remain actionable even in a partial inventory", () => {
  assert.deepEqual(
    platformOverviewVerdict({
      ...base,
      deadLetter: {
        ...base.deadLetter,
        total: 71042,
        awaitingHumanGroups: 1,
        scanExhausted: false,
      },
    }),
    { tone: "warning", key: "needsYou" },
  );
});
test("loading and commercial attention keep their own precedence", () => {
  assert.deepEqual(platformOverviewVerdict({ ...base, readPending: true }), {
    tone: "neutral",
    key: "reading",
  });
  assert.deepEqual(
    platformOverviewVerdict({ ...base, commercialAttention: 1 }),
    { tone: "warning", key: "needsYou" },
  );
});
test("the page uses the verdict and includes the dead-letter query error", () => {
  const source = readFileSync(
    new URL("../pages/PlatformAccountsPage.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /overviewRead\.failed\s*\|\|\s*tenantsRead\.failed\s*\|\|\s*deadLetterRead\.failed/,
  );
  for (const name of ["overview", "tenants", "deadLetter"]) {
    assert.match(source, new RegExp(`const ${name}Read = platformReadPresentation\\(${name}Query\\);`));
  }
  assert.match(source, /const verdict = platformOverviewVerdict\(/);
  assert.match(source, /verdict\.key === "calm"/);
});
test("all resulting states have separate title and explanation in both languages", async () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const { default: catalog } = await import(
      `../i18n/locales/parts/${locale}.platform.ts`
    );
    const copy = catalog.platformPage.accounts.verdict;
    for (const key of [
      "unreadable",
      "needsYou",
      "reading",
      "partial",
      "historyDisabled",
      "history",
      "calm",
    ]) {
      assert.equal(typeof copy[key], "string", `${locale}.${key}`);
      assert.equal(typeof copy[key + "Sub"], "string", `${locale}.${key}Sub`);
    }
  }
});
