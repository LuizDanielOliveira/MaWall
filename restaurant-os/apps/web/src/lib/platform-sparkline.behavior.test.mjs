import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

const { createThroughputSparklinePainter } = loadComponent("lib/platform-sparkline.ts");
function surface() {
  const canvas = document.createElement("canvas"), calls = [];
  let width = 160, height = 22, available = true, lost = false;
  Object.defineProperties(canvas, {
    clientWidth: { get: () => width }, clientHeight: { get: () => height },
  });
  const ctx = { isContextLost: () => lost };
  for (const method of ["setTransform", "clearRect", "beginPath", "moveTo", "lineTo", "stroke"])
    ctx[method] = (...args) => calls.push([method, ...args]);
  canvas.getContext = () => available ? ctx : null;
  return { canvas, ctx, calls, size: (w, h) => { width = w; height = h; },
    available: value => { available = value; }, lost: value => { lost = value; },
    clears: () => calls.filter(([name]) => name === "clearRect").length };
}
const paint = (painter, target, history = [0, 0], second = 0, color = "#123456", dpr = 2) =>
  painter.paint(target.canvas, color, history, second, dpr);

test("unchanged flat history does not clear or draw the same pixels every second", () => {
  const painter = createThroughputSparklinePainter(), target = surface();
  paint(painter, target, []);
  assert.equal(target.clears(), 1, "first blank canvas is initialized");
  paint(painter, target, [0]);
  assert.equal(target.clears(), 2, "the first real line must appear");
  for (let count = 2; count <= 60; count++) paint(painter, target, Array(count).fill(0));
  assert.equal(target.clears(), 2);
  assert.equal(target.canvas.width, 320);
  assert.equal(target.canvas.height, 44);
  assert.deepEqual(target.calls.filter(([name]) => name === "lineTo"), [["lineTo", 160, 20]]);
  painter.dispose();
});

test("new traffic, sliding samples and current second preserve the original coordinates", () => {
  const painter = createThroughputSparklinePainter(), target = surface();
  paint(painter, target, [0, 3, 9], 0);
  const Y = value => 22 - 2 - (value / (9 * 1.2)) * (22 - 4);
  assert.deepEqual(target.calls.filter(([name]) => name === "moveTo" || name === "lineTo"), [
    ["moveTo", 0, Y(0)], ["lineTo", (1 / 3) * 160, Y(3)],
    ["lineTo", (2 / 3) * 160, Y(9)], ["lineTo", 160, Y(0)],
  ]);
  assert.equal(target.ctx.strokeStyle, "#123456");
  assert.equal(target.ctx.lineWidth, 1.6);
  assert.equal(target.ctx.lineJoin, "round");
  paint(painter, target, [0, 3, 9], 0);
  assert.equal(target.clears(), 1);
  paint(painter, target, [3, 9, 0], 0);
  paint(painter, target, [3, 9, 0], 2);
  assert.equal(target.clears(), 3, "shift and live count are visible changes");
  painter.dispose();
});

test("theme, layout, fractional dimensions, backing-store reset and DPR redraw", () => {
  const painter = createThroughputSparklinePainter(), target = surface();
  paint(painter, target);
  paint(painter, target, [0, 0], 0, "#abcdef");
  target.size(161, 23); paint(painter, target, [0, 0], 0, "#abcdef");
  paint(painter, target, [0, 0], 0, "#abcdef", 1);
  target.canvas.width = 1; paint(painter, target, [0, 0], 0, "#abcdef", 1);
  assert.equal(target.clears(), 5);
  assert.equal(target.canvas.width, 161);
  assert.equal(target.canvas.height, 23);
  // Different CSS dimensions can share the same rounded backing dimensions.
  target.size(161.2, 23.2); paint(painter, target, [0, 0], 0, "#abcdef", 1);
  assert.equal(target.canvas.width, 161);
  assert.equal(target.canvas.height, 23);
  assert.equal(target.clears(), 6, "CSS coordinate change invalidates even without backing resize");
  paint(painter, target, [0, 0], 0, "#abcdef", 1.25);
  assert.equal(target.canvas.width, 202);
  assert.equal(target.canvas.height, 29);
  assert.equal(target.clears(), 7);
  assert.deepEqual(target.calls.filter(([name]) => name === "setTransform").at(-1),
    ["setTransform", 1.25, 0, 0, 1.25, 0, 0]);
  painter.dispose();
});

test("missing/lost context never records a successful frame and restoration redraws", () => {
  const painter = createThroughputSparklinePainter(), target = surface();
  target.available(false); paint(painter, target);
  target.available(true); paint(painter, target);
  assert.equal(target.clears(), 1);
  target.lost(true); target.canvas.dispatchEvent(new window.Event("contextlost"));
  paint(painter, target);
  assert.equal(target.clears(), 1);
  target.lost(false); target.canvas.dispatchEvent(new window.Event("contextrestored"));
  paint(painter, target);
  assert.equal(target.clears(), 2);
  painter.dispose();
});

test("canvas replacement and disposal release ownership without suppressing fresh paint", () => {
  const painter = createThroughputSparklinePainter(), first = surface(), second = surface();
  paint(painter, first); paint(painter, second);
  first.canvas.dispatchEvent(new window.Event("contextlost"));
  paint(painter, second);
  assert.equal(second.clears(), 1, "old canvas cannot invalidate the new owner");
  painter.dispose(); paint(painter, second);
  assert.equal(second.clears(), 2);
  painter.dispose();
});

test("the rolling window remains 28 previous seconds plus current and copies caller data", () => {
  const painter = createThroughputSparklinePainter(), target = surface();
  const history = [999, ...Array(28).fill(0)], original = [...history];
  paint(painter, target, history, 0);
  assert.deepEqual(history, original);
  assert.equal(target.calls.filter(([name]) => name === "lineTo").length, 28);
  paint(painter, target, Array(28).fill(0), 0);
  assert.equal(target.clears(), 1, "discarded old samples do not alter the graph");
  history[28] = 7; paint(painter, target, history, 0);
  assert.equal(target.clears(), 2);
  painter.dispose();
});

test("blank-to-line and line-to-blank changes are painted; flat values are not confused", () => {
  const painter = createThroughputSparklinePainter(), target = surface();
  paint(painter, target, [], 3);
  paint(painter, target, [], 4);
  assert.equal(target.clears(), 1, "a single sample still has no segment");
  paint(painter, target, [3], 3);
  paint(painter, target, [3, 3, 3], 3);
  assert.equal(target.clears(), 2, "same horizontal segment ignores internal collinear vertices");
  paint(painter, target, [4, 4], 4);
  assert.equal(target.clears(), 3, "different normalized height must redraw");
  paint(painter, target, [], 4);
  assert.equal(target.clears(), 4, "the old line must be cleared");
  painter.dispose();
});

test("restore alone invalidates cache; changed nonflat sample count remains conservative", () => {
  const painter = createThroughputSparklinePainter(), target = surface();
  paint(painter, target, [1, 2], 3);
  target.canvas.dispatchEvent(new window.Event("contextrestored"));
  paint(painter, target, [1, 2], 3);
  assert.equal(target.clears(), 2, "restoration cannot reuse pre-loss pixels");
  paint(painter, target, [1, 1.5, 2, 2.5], 3);
  assert.equal(target.clears(), 3, "only constant paths receive sample-count equivalence");
  painter.dispose();
});
