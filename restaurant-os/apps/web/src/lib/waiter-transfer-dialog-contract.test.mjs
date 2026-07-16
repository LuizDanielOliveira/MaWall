import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

const [detail, styles] = await Promise.all([
  read("../waiter/routes/WaiterTableDetail.tsx"),
  read("../waiter/waiter.css"),
]);

test("waiter table transfer is a portal dialog with the shared lifecycle", () => {
  assert.match(detail, /import \{ createPortal \} from "react-dom"/);
  assert.match(detail, /import \{ useDialogLifecycle \}/);
  assert.match(detail, /useDialogLifecycle\(dialogRef, onClose\)/);
  assert.match(detail, /return createPortal\(/);
  assert.match(detail, /document\.body/);
  assert.match(detail, /role="dialog"/);
  assert.match(detail, /aria-modal="true"/);
  assert.match(detail, /aria-labelledby=\{titleId\}/);
  assert.match(detail, /aria-describedby=\{descriptionId\}/);
  assert.match(detail, /ref=\{dialogRef\}/);
});

test("waiter table transfer contains scrolling content between fixed dialog rows", () => {
  assert.match(styles, /\.wt-transfer-sheet\s*\{[\s\S]*?grid-template-rows:\s*auto minmax\(0, 1fr\) auto/);
  assert.match(styles, /max-height:\s*min\(760px, calc\(100dvh - 12px\)\)/);
  assert.match(styles, /\.wt-transfer-body\s*\{[\s\S]*?overflow-y:\s*auto/);
  assert.match(styles, /overscroll-behavior:\s*contain/);
  assert.match(styles, /\.wt-transfer-sheet > footer\s*\{[\s\S]*?border-top:/);
});
