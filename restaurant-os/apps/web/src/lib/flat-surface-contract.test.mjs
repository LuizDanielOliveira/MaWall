import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [waiterStyles, platformStyles, waiterApp, waiterShell] =
  await Promise.all([
    readFile(new URL("../waiter/waiter.css", import.meta.url), "utf8"),
    readFile(
      new URL("../pages/platform-accounts.css", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../waiter/WaiterApp.tsx", import.meta.url), "utf8"),
    readFile(new URL("../waiter/WaiterShell.tsx", import.meta.url), "utf8"),
  ]);

const forbiddenGradient =
  /(?:linear|radial|conic|repeating-linear|repeating-radial)-gradient\s*\(/i;
const forbiddenMask = /(?:-webkit-)?mask(?:-image)?\s*:/i;

test("waiter cockpit and platform console use flat surfaces without gradient masks", () => {
  for (const [name, stylesheet] of [
    ["waiter", waiterStyles],
    ["platform", platformStyles],
  ]) {
    assert.doesNotMatch(
      stylesheet,
      forbiddenGradient,
      `${name} must not reintroduce gradients`,
    );
    assert.doesNotMatch(
      stylesheet,
      forbiddenMask,
      `${name} must not hide content with masks`,
    );
  }
});

test("waiter roots opt into UI V2 and keep the green operational identity", () => {
  assert.match(waiterApp, /className="wt-runtime" data-ui-version="2"/);
  assert.match(waiterApp, /className="wt-denied" data-ui-version="2"/);
  assert.match(waiterShell, /className="wt-app" data-ui-version="2"/);
  assert.match(waiterStyles, /--wt-blue:\s*#2c7766/);
  assert.match(waiterStyles, /--wt-indigo:\s*#168455/);
  assert.match(waiterStyles, /\.wt-sidebar\s*\{[^}]*background:\s*#0a3828/s);
});

test("platform universe preserves depth with solid color and light", () => {
  assert.match(
    platformStyles,
    /\.pc-canvas-wrap\s*\{[^}]*background:\s*#0e1320/s,
  );
  assert.match(platformStyles, /\.pu-vignette\s*\{[^}]*box-shadow:\s*inset/s);
  assert.match(
    platformStyles,
    /\.pu-panel\s*\{[^}]*background:\s*rgba\(12, 17, 31, 0\.72\)/s,
  );
});
