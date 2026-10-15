import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

// Compile the original, user-owned choreography and editable rig. This never
// reads a .riv, contacts an editor, or executes an editor operation.
const here = dirname(fileURLToPath(import.meta.url));
const art = resolve(here, "../../../../art/sinapse-mascot");
const output = resolve(
  here,
  "../src/components/brain/sinapse-mascot-native-data.ts",
);
const originalCwd = process.cwd();
process.chdir(art);
const { ANIMATIONS } = await import(
  pathToFileURL(resolve(art, "scripts/animations.mjs"))
);
const { LAYER_CHANNELS, restOf, buildKeys, OBJ } = await import(
  pathToFileURL(resolve(art, "scripts/anim-lib.mjs"))
);
process.chdir(originalCwd);
const ids = JSON.parse(readFileSync(resolve(art, "rive/ids.json"), "utf8"));
const manifest = JSON.parse(
  readFileSync(resolve(art, "layers/manifest.json"), "utf8"),
);
const xml = readFileSync(resolve(art, "rive/project/scene.rml"), "utf8");
const propSource = readFileSync(resolve(art, "scripts/b30-props.mjs"), "utf8");
// Palette values are illustration data, extracted from the same original
// prop authoring source as the shapes, rather than copied into UI styles.
const rgba = (argb) => {
  assert(/^#[0-9a-f]{8}$/i.test(argb), "Invalid authored ARGB paint");
  const bytes = argb
    .slice(1)
    .match(/../g)
    .map((byte) => Number.parseInt(byte, 16));
  return [...bytes.slice(1), bytes[0]];
};
const namedPaints = Object.fromEntries(
  [...propSource.matchAll(/\b([A-Z]+)\s*=\s*'(#[0-9a-f]{8})'/gi)].map((m) => [
    m[1],
    rgba(m[2]),
  ]),
);
const shapeFill = (name) => {
  const match = propSource.match(
    new RegExp(`name: '${name}'[^\\r\\n]*?fill\\('(#[0-9a-f]{8})'\\)`),
  );
  assert(match, `Missing authored fill ${name}`);
  return rgba(match[1]);
};
const confettiPaints = propSource.match(/const COLORS = \[([^\]]+)\]/);
assert(confettiPaints, "Missing authored confetti palette");
const palette = {
  blue: namedPaints.BLUE,
  white: namedPaints.WHITE,
  yellow: namedPaints.YELLOW,
  amber: namedPaints.AMBER,
  coral: namedPaints.CORAL,
  drop: namedPaints.DROP,
  glass: shapeFill("fx_glass_ring"),
  glint: shapeFill("fx_glass_glint"),
  confetti: confettiPaints[1].split(",").map((paint) => {
    const token = paint.trim();
    const color = token.startsWith("'")
      ? rgba(token.slice(1, -1))
      : namedPaints[token];
    assert(color, `Unknown authored paint ${token}`);
    return color;
  }),
};
for (const name of ["blue", "white", "yellow", "amber", "coral", "drop"])
  assert(palette[name]);
const round = (v) => Math.round(v * 1000) / 1000;

// The original cubic fitter retains the quick blinks and physical lobe curves.
// Delta VLQ stores numeric data compactly; it is decoded as numbers, never code.
const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function vlq(value) {
  let n = value < 0 ? -value * 2 + 1 : value * 2,
    encoded = "";
  do {
    const digit = n & 31;
    n = Math.floor(n / 32);
    encoded += alphabet[digit | (n ? 32 : 0)];
  } while (n);
  return encoded;
}
function pack(track) {
  let frame = 0,
    value = 0,
    result = "";
  for (let i = 0; i < track.length; i += 4) {
    const nextFrame = track[i],
      nextValue = Math.round(track[i + 1] * 100);
    result +=
      vlq(nextFrame - frame) +
      vlq(nextValue - value) +
      vlq(track[i + 2] === 1 / 3 ? -1 : Math.round(track[i + 2] * 100000)) +
      vlq(track[i + 3] === 2 / 3 ? -1 : Math.round(track[i + 3] * 100000));
    frame = nextFrame;
    value = nextValue;
  }
  return result;
}
const clips = {},
  tracks = [],
  trackIds = new Map();
let channelCount = 0,
  keys = 0;
for (const [name, [layer, make]] of Object.entries(ANIMATIONS)) {
  const def = make(),
    channels = {};
  const fitted = buildKeys(layer, def.frames, def.channels).keys;
  for (const channel of LAYER_CHANNELS[layer]) {
    const spec = def.channels[channel] ?? restOf(channel),
      fn = typeof spec === "function" ? spec : () => spec;
    const property = channel.split(".")[1];
    const object =
      ids.rest[OBJ[channel.split(".")[0]] ?? channel.split(".")[0]];
    const propertyKey = {
      r: 15,
      sx: 16,
      sy: 17,
      o: 18,
      x: object.kind === "bone" ? 90 : 13,
      y: object.kind === "bone" ? 91 : 14,
    }[property];
    const base = ["sx", "sy", "o"].includes(property) ? 0 : object[property];
    const channelKeys = fitted.filter(
      (key) => key.objectId === object.id && key.propertyKey === propertyKey,
    );
    const track = channelKeys.flatMap((key, i) => {
      const next = channelKeys[i + 1];
      const linear =
        !next ||
        [0.25, 0.5, 0.75].every(
          (u) =>
            Math.abs(
              fn(key.frame + (next.frame - key.frame) * u) -
                fn(key.frame) -
                (fn(next.frame) - fn(key.frame)) * u,
            ) < 0.0001,
        );
      let y1 = 1 / 3,
        y2 = 2 / 3;
      if (!linear && key.cubicParams) {
        const h = 1e-4,
          delta = fn(next.frame) - fn(key.frame),
          n = next.frame - key.frame;
        y1 = Math.max(
          0,
          Math.min(
            1,
            (((fn(key.frame + h) - fn(key.frame)) / h) * n) / delta / 3,
          ),
        );
        y2 = Math.max(
          0,
          Math.min(
            1,
            1 - (((fn(next.frame) - fn(next.frame - h)) / h) * n) / delta / 3,
          ),
        );
      }
      return [key.frame, Math.round((key.value - base) * 100) / 100, y1, y2];
    });
    if (
      track.every(
        (v, i) => i % 4 !== 1 || Math.abs(v - restOf(channel)) < 0.0005,
      )
    )
      continue;
    if (track.length === 4) channels[channel] = track[1];
    else {
      const signature = JSON.stringify(track);
      if (!trackIds.has(signature)) {
        trackIds.set(signature, tracks.length);
        tracks.push(pack(track));
      }
      channels[channel] = [trackIds.get(signature)];
    }
    channelCount++;
    keys += track.length / 4;
  }
  clips[name] = { frames: def.frames, loop: def.loop === "loop", channels };
}
const attributes = (s) =>
  Object.fromEntries(
    [...s.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]),
  );
const meshes = {};
for (const name of ["lobe-small", "body", "lobe-big"]) {
  const image = xml.match(
    new RegExp(`<Image [^>]*name="${name}"[^>]*>([\\s\\S]*?)</Image>`),
  );
  assert(image, `Missing editable mesh ${name}`);
  const bones = [...image[1].matchAll(/<Tendon ([^>]*)\/>/g)].map((m) => {
    const id = attributes(m[1]).boneId.replace(":", "-");
    const bone = Object.entries(ids.bones).find(
      ([, value]) => value === id,
    )?.[0];
    assert(bone);
    return bone;
  });
  const vertices = [
    ...image[1].matchAll(
      /<(?:ContourMeshVertex|MeshVertex) ([^>]*)>([\s\S]*?)<\/(?:ContourMeshVertex|MeshVertex)>/g,
    ),
  ].map((m) => {
    const v = attributes(m[1]),
      weight = attributes(m[2].match(/<Weight ([^>]*)\/>/)[1]);
    let packedIndices = Number(weight.indices ?? 0),
      packedWeights = Number(weight.values ?? 255);
    const influences = [];
    while (packedIndices) {
      const index = packedIndices & 255,
        value = packedWeights & 255;
      assert(index >= 1 && index <= bones.length);
      influences.push(index - 1, value / 255);
      packedIndices >>>= 8;
      packedWeights >>>= 8;
    }
    if (!influences.length) influences.push(-1, 1);
    assert(
      Math.abs(
        influences.filter((_, i) => i % 2).reduce((a, b) => a + b, 0) - 1,
      ) < 0.009,
      JSON.stringify({ name, v, weight, influences }),
    );
    return [Number(v.u ?? 0), Number(v.v ?? 0), ...influences];
  });
  const fullGrid = name === "body" ? 16 : 8;
  assert.equal(vertices.length, (fullGrid + 1) ** 2);
  // A 9x9 body and 5x5 lobes retain the smooth weight field at UI sizes;
  // compact avatars use one further level. Both use the original weights.
  const grid = fullGrid / 2;
  const sampled = [];
  for (let y = 0; y <= grid; y++)
    for (let x = 0; x <= grid; x++) {
      const vertex = vertices.find(
        (v) => v[0] === x / grid && v[1] === y / grid,
      );
      assert(vertex);
      sampled.push(vertex.map(round));
    }
  meshes[name] = { grid, bones, vertices: sampled };
}
const nodes = Object.fromEntries(
  Object.entries(ids.rest)
    .filter(([name]) => !ids.props[name])
    .map(([name, v]) => [name, { parent: v.parent, x: v.x, y: v.y, r: v.r }]),
);
const props = Object.fromEntries(
  Object.entries(ids.rest)
    .filter(([name]) => ids.props[name] && !name.startsWith("__"))
    .map(([name, v]) => [name, [v.x, v.y, v.r]]),
);
const layers = Object.fromEntries(
  Object.entries(manifest.layers).map(([name, value]) => [name, value.riv]),
);
const sources = [
  "scripts/animations.mjs",
  "scripts/anim-lib.mjs",
  "scripts/b30-props.mjs",
  "rive/ids.json",
  "rive/project/scene.rml",
  "layers/manifest.json",
];
const sha256 = Object.fromEntries(
  sources.map((file) => [
    file,
    createHash("sha256")
      .update(readFileSync(resolve(art, file)))
      .digest("hex"),
  ]),
);
const header =
  "// Generated by apps/web/scripts/generate-sinapse-native.mjs from original artwork sources.\n// Do not edit numeric tracks by hand. No Rive runtime or binary is involved.\n// prettier-ignore\n";
const body = `export const NATIVE_MASCOT_DATA = ${JSON.stringify({ sha256, palette, nodes, props, layers, meshes, clips, tracks })};\n`;
const result = header + body;
if (process.argv.includes("--check"))
  assert.equal(
    readFileSync(output, "utf8"),
    result,
    "Native mascot data is stale",
  );
else writeFileSync(output, result);
console.log(
  JSON.stringify({
    clips: Object.keys(clips).length,
    channelCount,
    keys,
    bytes: Buffer.byteLength(result),
    gzipBytes: gzipSync(result).length,
    check: process.argv.includes("--check"),
  }),
);
