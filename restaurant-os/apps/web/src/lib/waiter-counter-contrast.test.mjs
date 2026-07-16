import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const css = await readFile(
  new URL("../waiter/waiter.css", import.meta.url),
  "utf8",
);

function luminance(hex) {
  const channels = hex
    .slice(1)
    .match(/.{2}/g)
    .map((channel) => Number.parseInt(channel, 16) / 255)
    .map((channel) =>
      channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4,
    );
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(first, second) {
  const light = Math.max(luminance(first), luminance(second));
  const dark = Math.min(luminance(first), luminance(second));
  return (light + 0.05) / (dark + 0.05);
}

test("waiter priority counters share an AA danger token", () => {
  const token = css.match(
    /--wt-danger-counter:\s*var\(--ros-danger-strong,\s*(#[0-9a-f]{6})\)/i,
  );
  assert.ok(token, "waiter shell must expose a semantic danger counter token");
  assert.ok(
    contrast(token[1], "#ffffff") >= 4.5,
    `white counter text must reach WCAG AA on ${token[1]}`,
  );

  assert.match(
    css,
    /\.wt-tab b\s*\{[\s\S]*?background:\s*var\(--wt-danger-counter\)/,
  );
  assert.match(
    css,
    /\.wt-side-link b\s*\{[\s\S]*?background:\s*var\(--wt-danger-counter\)/,
  );
  assert.doesNotMatch(css, /\.wt-side-link b\s*\{[\s\S]*?background:\s*#ef4444/);
});
