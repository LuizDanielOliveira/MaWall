import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const haptics = await read("./haptics.ts");
const shell = await read("../waiter/WaiterShell.tsx");
const order = await read("../waiter/routes/WaiterOrder.tsx");
const checkout = await read("../waiter/routes/WaiterCheckout.tsx");
const detail = await read("../waiter/routes/WaiterTableDetail.tsx");
const css = await read("../waiter/waiter.css");

test("haptics module guards support and never throws", () => {
  assert.match(
    haptics,
    /typeof navigator !== "undefined" && "vibrate" in navigator/,
    "haptics must feature-detect navigator.vibrate before using it",
  );
  assert.match(
    haptics,
    /navigator\.vibrate\(/,
    "haptics must dispatch through navigator.vibrate",
  );
  assert.match(
    haptics,
    /export function haptic\(/,
    "haptics must export the haptic() trigger",
  );
  assert.match(
    haptics,
    /try\s*\{[\s\S]*navigator\.vibrate\([\s\S]*?\}\s*catch/,
    "the vibrate dispatch must be wrapped in try/catch so it never throws",
  );
});

test("haptics preference persists in localStorage and defaults ON", () => {
  assert.match(
    haptics,
    /"ros-haptics"/,
    "preference must live under the ros-haptics localStorage key",
  );
  assert.match(
    haptics,
    /export function hapticsEnabled\(/,
    "haptics must export hapticsEnabled()",
  );
  assert.match(
    haptics,
    /export function setHapticsEnabled\(/,
    "haptics must export setHapticsEnabled()",
  );
  assert.match(
    haptics,
    /getItem\(STORAGE_KEY\)\s*!==\s*"off"/,
    "default must be ON: only an explicit off value disables haptics",
  );
  assert.match(
    haptics,
    /typeof localStorage === "undefined"\)\s*return true/,
    "environments without localStorage must keep haptics enabled",
  );
});

test("waiter routes fire haptics at key operational moments", () => {
  assert.match(
    order,
    /sendOrder = useMutation\(\{[\s\S]*?haptic\("success"\)/,
    "sending an order must fire a success haptic",
  );
  assert.match(
    order,
    /addItem = useMutation\(\{[\s\S]*?haptic\("confirm"\)/,
    "adding an item to the order must fire a confirm haptic",
  );
  assert.match(
    order,
    /mutationError[\s\S]{0,120}haptic\("error"\)/,
    "order mutation errors must fire an error haptic",
  );
  assert.match(
    checkout,
    /onSuccess:[\s\S]{0,80}haptic\("success"\)/,
    "registering a payment must fire a success haptic",
  );
  assert.match(
    checkout,
    /onError:[\s\S]{0,80}haptic\("error"\)/,
    "payment errors must fire an error haptic",
  );
  assert.match(
    detail,
    /updateStatus = useMutation\(\{[\s\S]*?haptic\("confirm"\)/,
    "confirming a table status change must fire a confirm haptic",
  );
  assert.match(
    detail,
    /finishTable = useMutation\(\{[\s\S]*?haptic\("success"\)/,
    "finishing a table must fire a success haptic",
  );
  assert.match(
    detail,
    /mutationError[\s\S]{0,120}haptic\("error"\)/,
    "table mutation errors must fire an error haptic",
  );
});

test("waiter shell exposes an accessible vibration toggle", () => {
  assert.match(
    shell,
    /HapticsToggle/,
    "shell must render the haptics toggle",
  );
  assert.match(
    shell,
    /aria-pressed=\{enabled\}/,
    "the toggle must announce state via aria-pressed",
  );
  assert.match(
    shell,
    /t\("waiter\.haptics\.label"\)/,
    "the toggle must be labeled via the waiter.haptics.label i18n key",
  );
  assert.match(
    shell,
    /setHapticsEnabled\(next\)/,
    "the toggle must persist the preference via setHapticsEnabled",
  );
  assert.match(
    css,
    /\.wt-haptics-btn\[aria-pressed="true"\]\s*\{[\s\S]*?var\(--ros-brand-action/,
    "the header toggle ON state must use the --ros-brand-action token",
  );
});
