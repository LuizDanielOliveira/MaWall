import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("./map-dpr-refit.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
});
const { refitMapPixelRatio } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

// The pinned SDK's public resize intentionally skips a DPR-only change.
// Native shaders/GPU/viewport still require the real browser proof.
function sdk({ width = 800, height = 600, dpr = 2 } = {}) {
  const state = { dpr, live: true };
  const calls = [];
  const canvas = { width: Math.floor(Math.ceil(width) * dpr), height: Math.floor(Math.ceil(height) * dpr), isConnected: true };
  const context = Object.freeze({ id: "same WebGL context" });
  const camera = Object.freeze({ center: Object.freeze([12.3, -45.6]), zoom: 13, pitch: 48, bearing: 7 });
  const transform = Object.freeze({ width, height });
  const map = {
    version: "3.9.0", _removed: false,
    _containerWidth: width, _containerHeight: height,
    camera, transform, context,
    resize() { calls.push(["public"]); },
    getCanvas() { return canvas; },
    _resizeCanvas(w, h) {
      assert.equal(this, map);
      calls.push(["canvas", w, h]);
      canvas.width = Math.floor(Math.ceil(w) * state.dpr);
      canvas.height = Math.floor(Math.ceil(h) * state.dpr);
    },
    painter: {
      width: Math.ceil(width) * dpr, height: Math.ceil(height) * dpr,
      resize(w, h) {
        assert.equal(this, map.painter);
        calls.push(["painter", w, h]);
        this.width = w * state.dpr; this.height = h * state.dpr;
      },
    },
    triggerRepaint() { assert.equal(this, map); calls.push(["repaint"]); },
  };
  const run = () => refitMapPixelRatio(map, { canRefit: () => state.live, readPixelRatio: () => state.dpr });
  return { state, calls, canvas, map, camera, transform, context, run };
}
const kinds = calls => calls.map(row => row[0]);

test("DPR 2 -> 1.5 -> 2 -> 1.5 with the same CSS rectangle refits canvas and painter, preserving camera/context", () => {
  const f = sdk();
  for (const dpr of [1.5, 2, 1.5]) {
    f.state.dpr = dpr;
    assert.equal(f.run(), "refit");
    assert.equal(f.canvas.width, 800 * dpr);
    assert.equal(f.canvas.height, 600 * dpr);
    assert.equal(f.map.painter.width, f.canvas.width);
    assert.equal(f.map.painter.height, f.canvas.height);
    assert.equal(f.map.getCanvas(), f.canvas);
    assert.equal(f.map.camera, f.camera);
    assert.equal(f.map.transform, f.transform);
    assert.equal(f.map.context, f.context);
  }
  assert.deepEqual(kinds(f.calls), ["public", "canvas", "painter", "repaint", "public", "canvas", "painter", "repaint", "public", "canvas", "painter", "repaint"]);
  assert.deepEqual(f.camera, { center: [12.3, -45.6], zoom: 13, pitch: 48, bearing: 7 });
});

test("unchanged backing pixels keep only the ordinary public resize path", () => {
  const f = sdk();
  assert.equal(f.run(), "unchanged"); assert.equal(f.run(), "unchanged");
  assert.deepEqual(kinds(f.calls), ["public", "public"]);
  f.state.dpr = 1.5;
  assert.equal(f.run(), "refit");
  f.calls.length = 0;
  assert.equal(f.run(), "unchanged");
  assert.deepEqual(kinds(f.calls), ["public"]);
});

test("fractional CSS dimensions use native width/height then the SDK ceil and canvas integer truncation", () => {
  const f = sdk({ width: 800.25, height: 600.125 }); f.state.dpr = 1.5;
  assert.equal(f.run(), "refit");
  assert.deepEqual(f.calls, [["public"], ["canvas", 800.25, 600.125], ["painter", 801, 601], ["repaint"]]);
  assert.equal(f.canvas.width, 1201); assert.equal(f.canvas.height, 901);
  assert.equal(f.map.painter.width, 1201.5); assert.equal(f.map.painter.height, 901.5);
  assert.deepEqual(f.transform, { width: 800.25, height: 600.125 });
});

test("correct canvas pixels with a stale painter require a complete refit", () => {
  const f = sdk(); f.state.dpr = 1.5;
  f.canvas.width = 1200; f.canvas.height = 900;
  assert.equal(f.map.painter.width, 1600); assert.equal(f.map.painter.height, 1200);
  assert.equal(f.run(), "refit");
  assert.deepEqual(kinds(f.calls), ["public", "canvas", "painter", "repaint"]);
  assert.equal(f.map.painter.width, 1200); assert.equal(f.map.painter.height, 900);
});

test("a normal public container resize that already fixes backing pixels needs no private refit", () => {
  const f = sdk(); f.state.dpr = 1.5;
  f.map.resize = () => {
    f.calls.push(["public"]);
    f.map._containerWidth = 900;
    f.canvas.width = 1350; f.canvas.height = 900;
    f.map.painter.width = 1350; f.map.painter.height = 900;
  };
  assert.equal(f.run(), "unchanged");
  assert.deepEqual(kinds(f.calls), ["public"]);
});

test("hidden or removed maps do not call even the public resize", () => {
  for (const setup of [f => { f.state.live = false; }, f => { f.map._removed = true; }]) {
    const f = sdk(); f.state.dpr = 1.5; setup(f);
    assert.equal(f.run(), "inactive"); assert.deepEqual(f.calls, []);
  }
});

test("an owner disposed by a public resize callback is checked again before private work", () => {
  const f = sdk(); f.state.dpr = 1.5;
  f.map.resize = () => { f.calls.push(["public"]); f.state.live = false; };
  assert.equal(f.run(), "inactive"); assert.deepEqual(kinds(f.calls), ["public"]);
});

test("a disconnected native canvas is inactive, including removal inside public resize", () => {
  for (const setup of [f => { f.canvas.isConnected = false; }, f => {
    f.map.resize = () => { f.calls.push(["public"]); f.canvas.isConnected = false; };
  }]) {
    const f = sdk(); f.state.dpr = 1.5; setup(f);
    assert.equal(f.run(), "inactive"); assert.deepEqual(kinds(f.calls), ["public"]);
  }
});

test("another SDK version cannot use private 3.9 capabilities", () => {
  for (const version of [undefined, "3.8.0", "3.10.0", "4.0.0"]) {
    const f = sdk(); f.state.dpr = 1.5; f.map.version = version;
    assert.equal(f.run(), "unsupported"); assert.deepEqual(kinds(f.calls), ["public"]);
    assert.equal(f.canvas.width, 1600);
  }
});

test("all partial private capabilities are checked before touching the buffer", () => {
  for (const setup of [
    f => { delete f.map.getCanvas; },
    f => { delete f.map._resizeCanvas; },
    f => { delete f.map.triggerRepaint; },
    f => { delete f.map.painter; },
    f => { delete f.map.painter.resize; },
    f => { f.map.painter.width = NaN; },
    f => { f.map.painter.height = Infinity; },
  ]) {
    const f = sdk(); f.state.dpr = 1.5; setup(f);
    assert.equal(f.run(), "unsupported"); assert.deepEqual(kinds(f.calls), ["public"]);
    assert.equal(f.canvas.width, 1600); assert.equal(f.canvas.height, 1200);
  }
});

test("zero, missing, nonfinite or negative native dimensions/DPR cannot refit", () => {
  for (const key of ["_containerWidth", "_containerHeight"]) {
    for (const value of [undefined, 0, -1, NaN, Infinity]) {
      const f = sdk(); f.state.dpr = 1.5; f.map[key] = value;
      assert.equal(f.run(), "unsupported"); assert.deepEqual(kinds(f.calls), ["public"]);
    }
  }
  for (const dpr of [0, -1, NaN, Infinity]) {
    const f = sdk(); f.state.dpr = dpr;
    assert.equal(f.run(), "unsupported"); assert.deepEqual(kinds(f.calls), ["public"]);
  }
});

test("native dimensions that exceed safe backing arithmetic are rejected before writes", () => {
  const f = sdk(); f.state.dpr = 1.5; f.map._containerWidth = Number.MAX_SAFE_INTEGER;
  assert.equal(f.run(), "unsupported"); assert.deepEqual(kinds(f.calls), ["public"]);
});

test("ownership invalidated while reading effective DPR is checked before touching the buffer", () => {
  const f = sdk(); f.state.dpr = 1.5;
  assert.equal(refitMapPixelRatio(f.map, {
    canRefit: () => f.state.live,
    readPixelRatio: () => { f.state.live = false; return 1.5; },
  }), "inactive");
  assert.deepEqual(kinds(f.calls), ["public"]);
});

test("public resize errors propagate without private work or a success result", () => {
  const f = sdk(); f.map.resize = () => { throw new Error("public failure"); };
  assert.throws(f.run, /public failure/); assert.deepEqual(f.calls, []);
});

test("private canvas errors propagate and cannot schedule a repaint", () => {
  const f = sdk(); f.state.dpr = 1.5;
  f.map._resizeCanvas = () => { f.calls.push(["canvas"]); throw new Error("canvas failure"); };
  assert.throws(f.run, /canvas failure/); assert.deepEqual(kinds(f.calls), ["public", "canvas"]);
});

test("private painter errors propagate and cannot schedule a repaint", () => {
  const f = sdk(); f.state.dpr = 1.5;
  f.map.painter.resize = () => { f.calls.push(["painter"]); throw new Error("painter failure"); };
  assert.throws(f.run, /painter failure/); assert.deepEqual(kinds(f.calls), ["public", "canvas", "painter"]);
});

test("a no-op or incomplete native refit cannot return success or trigger repaint", () => {
  for (const setup of [
    f => { f.map._resizeCanvas = () => { f.calls.push(["canvas"]); }; },
    f => { f.map.painter.resize = () => { f.calls.push(["painter"]); }; },
  ]) {
    const f = sdk(); f.state.dpr = 1.5; setup(f);
    assert.throws(f.run, /canvas\/painter inconsistent/);
    assert.deepEqual(kinds(f.calls), ["public", "canvas", "painter"]);
  }
});

test("a repaint exception cannot be reported as a successful refit", () => {
  const f = sdk(); f.state.dpr = 1.5;
  f.map.triggerRepaint = () => { f.calls.push(["repaint"]); throw new Error("repaint failure"); };
  assert.throws(f.run, /repaint failure/);
  assert.deepEqual(kinds(f.calls), ["public", "canvas", "painter", "repaint"]);
});
