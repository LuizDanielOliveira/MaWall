import assert from "node:assert/strict";
import test from "node:test";
import { enqueueModal, removeModal } from "./modal-queue.ts";
test("product, bag and info wait in FIFO without stacking or duplicate requests", () => {
  let queue = enqueueModal([], "product");
  queue = enqueueModal(queue, "bag"); queue = enqueueModal(queue, "info"); queue = enqueueModal(queue, "bag");
  assert.deepEqual(queue, ["product", "bag", "info"]);
  assert.deepEqual(removeModal(queue), ["bag", "info"]);
  assert.deepEqual(removeModal(queue, "bag"), ["product", "info"]);
});
test("explicit branch selection dismisses welcome while retaining other queued gestures", () => {
  assert.deepEqual(enqueueModal(["welcome", "info"], "branches"), ["info", "branches"]);
});
