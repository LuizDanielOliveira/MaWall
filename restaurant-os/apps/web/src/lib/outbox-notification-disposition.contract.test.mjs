import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
test("platform exposes a collapsed, lazy review independently of the background-jobs flag", () => {
  const page = read("../pages/PlatformAccountsPage.tsx");
  assert.match(
    page,
    /const OutboxNotificationDispositionPanel = retryableLazyComponent\(\s*\(\) => import\("\.\.\/components\/platform\/OutboxNotificationDispositionPanel"\)/,
  );
  assert.match(page, /\[outboxOpen, setOutboxOpen\] = useState\(false\)/);
  assert.match(page, /\[outboxLoaded, setOutboxLoaded\] = useState\(false\)/);
  assert.match(
    page,
    /hidden=\{!outboxOpen\}[\s\S]*?\{outboxLoaded && \([\s\S]*?<OutboxNotificationDispositionPanel \/>/,
  );
  assert.doesNotMatch(
    read("outbox-notification-disposition-api.ts"),
    /dead-letter\/.*redrive|api\.payments|localStorage|sessionStorage/,
  );
});
test("both platform locale chunks contain every outbox label with matching interpolation", () => {
  const pt = loadComponent("i18n/locales/parts/pt-BR.platform.ts").default
    .platformPage.outbox;
  const en = loadComponent("i18n/locales/parts/en-US.platform.ts").default
    .platformPage.outbox;
  assert.deepEqual(Object.keys(pt).sort(), Object.keys(en).sort());
  const source =
    read("../components/platform/OutboxNotificationDispositionPanel.tsx") +
    read("../pages/PlatformAccountsPage.tsx");
  for (const [, key] of source.matchAll(/"platformPage\.outbox\.(\w+)"/g)) {
    assert.equal(typeof pt[key], "string", key);
    assert.ok(en[key].trim(), key);
    assert.deepEqual(pt[key].match(/{{\w+}}/g), en[key].match(/{{\w+}}/g), key);
  }
});
