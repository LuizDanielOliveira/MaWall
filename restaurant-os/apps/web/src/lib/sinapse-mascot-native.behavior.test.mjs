import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

const { NativeMascotModel, sampleMascotClip, poseValue } = loadComponent(
  "components/brain/sinapse-mascot-native-model.ts",
);
const {
  mascotRig,
  neutralRig,
  nativeMeshes,
  nativeLayers,
  skinMascotMesh,
  transformPoint,
} = loadComponent("components/brain/sinapse-mascot-native-rig.ts");
const { renderNativeMascot } = loadComponent(
  "components/brain/sinapse-mascot-native-renderer.ts",
);
const dataText = readFileSync(
  new URL("../components/brain/sinapse-mascot-native-data.ts", import.meta.url),
  "utf8",
);
const data = JSON.parse(
  dataText
    .slice(dataText.indexOf("= ") + 2)
    .trim()
    .slice(0, -1),
);
const step = (model, seconds) => {
  let pose;
  for (let i = 0; i < Math.ceil(seconds * 60); i++)
    pose = model.advance(1 / 60);
  return pose;
};

test("the full renderer draws every clip and prop without Canvas roundRect", () => {
  let path = [],
    depth = 0,
    imagesDrawn = 0;
  const roundedPaths = [];
  const finite = (...args) =>
    assert(args.every(Number.isFinite), "Canvas coordinates must stay finite");
  const append = (name, args) => {
    finite(...args);
    path.push([name, ...args]);
  };
  const paintPath = () => {
    if (path.some(([name]) => name === "arcTo"))
      roundedPaths.push(path.map((command) => [...command]));
  };
  const ctx = {
    canvas: { width: 320, height: 320 },
    save() {
      depth++;
    },
    restore() {
      depth--;
      assert(depth >= 0);
    },
    beginPath() {
      path = [];
    },
    closePath() {
      path.push(["closePath"]);
    },
    moveTo(...args) {
      append("moveTo", args);
    },
    lineTo(...args) {
      append("lineTo", args);
    },
    arcTo(...args) {
      append("arcTo", args);
    },
    quadraticCurveTo(...args) {
      append("quadraticCurveTo", args);
    },
    bezierCurveTo(...args) {
      append("bezierCurveTo", args);
    },
    ellipse(...args) {
      append("ellipse", args);
    },
    translate: finite,
    rotate: finite,
    scale: finite,
    transform: finite,
    setTransform: finite,
    clearRect: finite,
    clip() {},
    fill: paintPath,
    stroke: paintPath,
    drawImage(image, ...args) {
      assert(image.naturalWidth > 0);
      finite(...args);
      imagesDrawn++;
    },
  };
  assert.equal(ctx.roundRect, undefined);
  const images = Object.fromEntries(
    Object.entries(nativeLayers).map(([name, layer]) => [
      name,
      { naturalWidth: layer.w, naturalHeight: layer.h },
    ]),
  );
  for (const [name, clip] of Object.entries(data.clips)) {
    for (const frame of [
      0,
      clip.frames * 0.2,
      clip.frames * 0.5,
      clip.frames * 0.8,
    ]) {
      const pose = sampleMascotClip(name, frame);
      renderNativeMascot(ctx, images, pose, false);
      renderNativeMascot(ctx, images, pose, true);
      assert.equal(depth, 0, `Balanced drawing state for ${name}`);
    }
  }
  // Exercise every sticker, including all three writing lines and tiny widths.
  const props = Object.fromEntries(
    Object.keys(data.props).map((name) => [`${name}.o`, 100]),
  );
  for (const percent of [0.01, 10, 100]) {
    for (const name of ["ln1", "ln2", "ln3"]) props[`${name}.sx`] = percent;
    renderNativeMascot(ctx, images, props, false);
  }
  assert(imagesDrawn > 20_000);
  const sizes = new Set();
  for (const commands of roundedPaths) {
    const arcs = commands.filter(([name]) => name === "arcTo");
    assert.equal(arcs.length, 4);
    assert.equal(commands.at(-1)[0], "closePath");
    const corners = arcs.map(([, x, y]) => [x, y]);
    const left = Math.min(...corners.map(([x]) => x)),
      right = Math.max(...corners.map(([x]) => x));
    const top = Math.min(...corners.map(([, y]) => y)),
      bottom = Math.max(...corners.map(([, y]) => y));
    const width = right - left,
      height = bottom - top;
    const radius = arcs[0][5];
    assert(radius >= 0 && radius <= Math.min(width, height) / 2 + 1e-10);
    for (const [, x1, y1, x2, y2, r] of arcs) {
      assert.equal(r, radius);
      assert(x1 >= left && x1 <= right && x2 >= left && x2 <= right);
      assert(y1 >= top && y1 <= bottom && y2 >= top && y2 <= bottom);
    }
    sizes.add(`${width}:${height}:${radius}`);
  }
  assert(
    sizes.has("20:11:3"),
    "Original confetti dimensions and circular radius",
  );
  assert(
    sizes.has("19:48:9.5"),
    "Original alert dimensions and circular radius",
  );
  assert(
    sizes.has("98:13:6.5"),
    "Original full-width speech line and circular radius",
  );
  assert(
    [...sizes].some((size) => Number(size.split(":")[0]) < 0.01),
    "A writing line can start subpixel-small without oversized corners",
  );
  assert.equal(
    ctx.roundRect,
    undefined,
    "No global or context polyfill is installed",
  );
});

test("native prop palette retains the original authored paints and transparency", () => {
  const source = readFileSync(
    new URL(
      "../../../../../art/sinapse-mascot/scripts/b30-props.mjs",
      import.meta.url,
    ),
    "utf8",
  );
  const rgba = (argb) => {
    const [alpha, red, green, blue] = argb
      .slice(1)
      .match(/../g)
      .map((byte) => Number.parseInt(byte, 16));
    return [red, green, blue, alpha];
  };
  const named = Object.fromEntries(
    [...source.matchAll(/\b([A-Z]+)\s*=\s*'(#[0-9a-f]{8})'/gi)].map((m) => [
      m[1],
      rgba(m[2]),
    ]),
  );
  for (const name of ["blue", "white", "yellow", "amber", "coral", "drop"])
    assert.deepEqual(data.palette[name], named[name.toUpperCase()]);
  const allAuthored = [...source.matchAll(/'(#[0-9a-f]{8})'/gi)].map((m) =>
    JSON.stringify(rgba(m[1])),
  );
  for (const color of [
    data.palette.glass,
    data.palette.glint,
    ...data.palette.confetti,
  ]) {
    assert(
      allAuthored.includes(JSON.stringify(color)),
      "Every native paint must come from the authored illustration",
    );
  }
  const originalConfetti = source
    .match(/const COLORS = \[([^\]]+)\]/)[1]
    .split(",")
    .map((token) => {
      const value = token.trim();
      return value.startsWith("'") ? rgba(value.slice(1, -1)) : named[value];
    });
  assert.deepEqual(data.palette.confetti, originalConfetti);
  assert(data.palette.glass[3] < data.palette.glint[3]);
  assert(data.palette.glint[3] < data.palette.white[3]);
});

test("all five original layers retain exact neutral registration, including asymmetric eyes", () => {
  assert(Math.abs(neutralRig["eye-left"][4] - 422.5) < 0.002);
  assert(Math.abs(neutralRig["eye-left"][5] - 686) < 0.002);
  assert(Math.abs(neutralRig["eye-right"][4] - 559) < 0.002);
  assert(Math.abs(neutralRig["eye-right"][5] - 709.5) < 0.002);
  for (const compact of [false, true])
    for (const name of Object.keys(nativeMeshes)) {
      const mesh = skinMascotMesh(name, neutralRig, compact),
        layer = nativeLayers[name];
      for (let i = 0; i < mesh.uv.length; i += 2) {
        const expected = transformPoint(
          neutralRig[name],
          (mesh.uv[i] - 0.5) * layer.w,
          (mesh.uv[i + 1] - 0.5) * layer.h,
        );
        assert(Math.abs(mesh.positions[i] - expected[0]) < 1e-8, `${name} x`);
        assert(
          Math.abs(mesh.positions[i + 1] - expected[1]) < 1e-8,
          `${name} y`,
        );
      }
    }
});

test("packed native curves reproduce the original authored choreography and physics", async () => {
  const art = fileURLToPath(
    new URL("../../../../../art/sinapse-mascot/", import.meta.url),
  );
  const previous = process.cwd();
  let animations;
  try {
    process.chdir(art);
    animations = (
      await import(pathToFileURL(resolve(art, "scripts/animations.mjs")))
    ).ANIMATIONS;
  } finally {
    process.chdir(previous);
  }
  let checked = 0;
  for (const [name, [, make]] of Object.entries(animations)) {
    const original = make();
    for (let frame = 0; frame < original.frames; frame += 3) {
      const actual = sampleMascotClip(name, frame);
      for (const [key, spec] of Object.entries(original.channels)) {
        const expected = typeof spec === "number" ? spec : spec(frame);
        const tolerance = key.endsWith(".o")
          ? 1.25
          : key.endsWith(".r")
            ? 0.25
            : /\.s[xy]$/.test(key)
              ? 0.18
              : 0.32;
        assert(
          Math.abs(poseValue(actual, key) - expected) <= tolerance,
          `${name} ${key} frame ${frame}: ${poseValue(actual, key)} vs ${expected}`,
        );
        checked++;
      }
    }
  }
  assert(checked > 100_000);
});

test("every state deforms the fur and eyes with finite bounded geometry at hero and compact sizes", () => {
  for (const variant of ["hero", "sidebar"])
    for (const status of [
      "idle",
      "focused",
      "thinking",
      "searching",
      "responding",
      "success",
      "error",
    ]) {
      const model = new NativeMascotModel(status, variant, 1);
      const positions = new Set();
      for (let i = 0; i < 300; i++) {
        const pose = model.advance(0.1),
          rig = mascotRig(pose);
        assert(Object.values(pose).every(Number.isFinite));
        if (i % 5) continue;
        const mesh = skinMascotMesh("body", rig, variant === "sidebar");
        assert(
          mesh.positions.every(
            (v) => Number.isFinite(v) && v > -1000 && v < 2000,
          ),
        );
        positions.add(mesh.positions[0].toFixed(2));
      }
      assert(
        positions.size > 5,
        `${variant} ${status} must have an authored state`,
      );
    }
});

test("status transitions start at the current pose and error cancels every celebratory prop immediately", () => {
  const model = new NativeMascotModel("thinking", "hero", 1);
  const before = step(model, 2.5);
  model.setStatus("searching");
  const beginning = model.advance(0);
  assert.equal(beginning["pose.r"], before["pose.r"]);
  model.setStatus("success");
  const celebrating = step(model, 0.65);
  assert(celebrating["C1.o"] > 0);
  model.setStatus("error");
  for (const pose of [
    model.advance(0),
    model.advance(1 / 60),
    step(model, 0.1),
  ]) {
    for (const [key, value] of Object.entries(pose))
      if (/^(?:C\d+|[SR]\d+|puffL|puffR)\.o$/.test(key))
        assert.equal(value, 0, key);
  }
  model.fire("celebrate");
  model.fire("tap");
  model.setPressed(true);
  const failed = step(model, 3);
  assert.equal(poseValue(failed, "C1.o"), 0);
  assert.equal(poseValue(failed, "react.sy"), 100);
});

test("press remains compressed until release and settles without queued replays", () => {
  const model = new NativeMascotModel("idle", "hero", 1);
  model.setPressed(true);
  const held = step(model, 1);
  assert.equal(poseValue(held, "react.sy"), 72);
  assert.equal(poseValue(held, "puffL.o"), 0);
  assert.equal(poseValue(held, "puffR.o"), 0);
  model.fire("greet");
  model.fire("tap");
  assert.equal(poseValue(step(model, 2), "react.sy"), 72);
  model.setPressed(false);
  assert.equal(poseValue(step(model, 1), "react.sy"), 100);
  assert.equal(poseValue(step(model, 2), "react.sy"), 100);
});

test("compact ignores greetings, work states ignore hover, and invalid pointer values stay finite", () => {
  const compact = new NativeMascotModel("idle", "sidebar", 1);
  compact.fire("greet");
  assert.equal(poseValue(step(compact, 0.4), "react.sy"), 100);
  const work = new NativeMascotModel("thinking", "hero", 1);
  work.setHovered(true);
  work.setLook(NaN, Infinity);
  work.setIntensity(NaN);
  const pose = step(work, 1);
  assert.equal(poseValue(pose, "root.sy"), 100);
  assert(Object.values(pose).every(Number.isFinite));
  assert.equal(pose["lean.r"], 0);
});

test("the generated asset includes every authored clip with no runtime code evaluation", () => {
  assert.equal(Object.keys(data.clips).length, 27);
  assert.equal(Object.keys(data.meshes).length, 3);
  assert(
    Object.values(data.sha256).every((hash) => /^[0-9a-f]{64}$/.test(hash)),
  );
  assert(data.tracks.every((track) => /^[A-Za-z0-9+/]+$/.test(track)));
});
