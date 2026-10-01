import assert from "node:assert/strict";
import test from "node:test";
import { storyGesture } from "./story-gesture.ts";

test("stories distinguish taps, holds, horizontal swipes and downward close", () => {
  const start = { x: 50, y: 50, at: 1000, width: 390 };
  assert.equal(storyGesture(start, 50, 50, 1100), "previous");
  assert.equal(storyGesture({ ...start, x: 200 }, 200, 50, 1100), "next");
  assert.equal(storyGesture(start, 50, 50, 1400), "hold");
  assert.equal(storyGesture({ ...start, x: 200 }, 70, 50, 1400), "next");
  assert.equal(storyGesture(start, 200, 50, 1400), "previous");
  assert.equal(storyGesture(start, 70, 180, 1400), "close");
  assert.equal(storyGesture(start, 70, 55, 1100), "hold");
  assert.equal(storyGesture(start, 50, -100, 1100), "hold");
});
