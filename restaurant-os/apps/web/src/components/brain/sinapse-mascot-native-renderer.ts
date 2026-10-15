import { NATIVE_MASCOT_DATA } from "./sinapse-mascot-native-data";
import {
  mascotRig,
  nativeLayers,
  skinMascotMesh,
  type LayerName,
  type Matrix,
} from "./sinapse-mascot-native-rig";
import { poseValue, type MascotPose } from "./sinapse-mascot-native-model";

export type MascotImages = Record<LayerName, HTMLImageElement>;
const propRest: Record<string, number[]> = NATIVE_MASCOT_DATA.props;
// Numeric paint data is compiled directly from the original prop artwork.
const paint = (color: number[]) =>
  `rgba(${color[0]},${color[1]},${color[2]},${color[3] / 255})`;
const palette = NATIVE_MASCOT_DATA.palette;
const blue = paint(palette.blue),
  white = paint(palette.white),
  yellow = paint(palette.yellow),
  amber = paint(palette.amber),
  coral = paint(palette.coral);
const confetti = palette.confetti.map(paint);

// Canvas roundRect is newer than the oldest supported Firefox. The original
// props only need a uniform circular radius, which arcTo preserves exactly.
function roundedRectangle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const left = Math.min(x, x + width),
    right = Math.max(x, x + width);
  const top = Math.min(y, y + height),
    bottom = Math.max(y, y + height);
  const r = Math.max(
    0,
    Math.min(radius, (right - left) / 2, (bottom - top) / 2),
  );
  ctx.moveTo(left + r, top);
  ctx.lineTo(right - r, top);
  ctx.arcTo(right, top, right, top + r, r);
  ctx.lineTo(right, bottom - r);
  ctx.arcTo(right, bottom, right - r, bottom, r);
  ctx.lineTo(left + r, bottom);
  ctx.arcTo(left, bottom, left, bottom - r, r);
  ctx.lineTo(left, top + r);
  ctx.arcTo(left, top, left + r, top, r);
  ctx.closePath();
}

function triangle(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  p: Float64Array,
  uv: Float64Array,
  a: number,
  b: number,
  c: number,
  edge: number,
) {
  const ax = p[a * 2],
    ay = p[a * 2 + 1],
    bx = p[b * 2],
    by = p[b * 2 + 1],
    cx = p[c * 2],
    cy = p[c * 2 + 1];
  const u0 = uv[a * 2] * image.naturalWidth,
    v0 = uv[a * 2 + 1] * image.naturalHeight;
  const u1 = uv[b * 2] * image.naturalWidth,
    v1 = uv[b * 2 + 1] * image.naturalHeight;
  const u2 = uv[c * 2] * image.naturalWidth,
    v2 = uv[c * 2 + 1] * image.naturalHeight;
  const det = u0 * (v1 - v2) + u1 * (v2 - v0) + u2 * (v0 - v1);
  const m0 = (ax * (v1 - v2) + bx * (v2 - v0) + cx * (v0 - v1)) / det;
  const m1 = (ay * (v1 - v2) + by * (v2 - v0) + cy * (v0 - v1)) / det;
  const m2 = (ax * (u2 - u1) + bx * (u0 - u2) + cx * (u1 - u0)) / det;
  const m3 = (ay * (u2 - u1) + by * (u0 - u2) + cy * (u1 - u0)) / det;
  const m4 =
    (ax * (u1 * v2 - u2 * v1) +
      bx * (u2 * v0 - u0 * v2) +
      cx * (u0 * v1 - u1 * v0)) /
    det;
  const m5 =
    (ay * (u1 * v2 - u2 * v1) +
      by * (u2 * v0 - u0 * v2) +
      cy * (u0 * v1 - u1 * v0)) /
    det;
  // A fraction of a device pixel overlaps adjacent clips. This prevents
  // antialiasing cracks without changing the source texture or fur outline.
  const mx = (ax + bx + cx) / 3,
    my = (ay + by + cy) / 3;
  const expanded = (x: number, y: number): [number, number] => {
    const d = Math.hypot(x - mx, y - my);
    return [x + (edge * (x - mx)) / d, y + (edge * (y - my)) / d];
  };
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(...expanded(ax, ay));
  ctx.lineTo(...expanded(bx, by));
  ctx.lineTo(...expanded(cx, cy));
  ctx.closePath();
  ctx.clip();
  ctx.transform(m0, m1, m2, m3, m4, m5);
  ctx.drawImage(image, 0, 0);
  ctx.restore();
}

function drawMesh(
  ctx: CanvasRenderingContext2D,
  images: MascotImages,
  name: string,
  rig: Record<string, Matrix>,
  compact: boolean,
  edge: number,
) {
  const { positions: p, uv, grid } = skinMascotMesh(name, rig, compact),
    image = images[name as LayerName];
  for (let y = 0; y < grid; y++)
    for (let x = 0; x < grid; x++) {
      const a = y * (grid + 1) + x,
        b = a + 1,
        c = a + grid + 1,
        d = c + 1;
      triangle(ctx, image, p, uv, a, b, d, edge);
      triangle(ctx, image, p, uv, a, d, c, edge);
    }
}

function props(
  ctx: CanvasRenderingContext2D,
  pose: MascotPose,
  rig: Record<string, Matrix>,
  behind: boolean,
) {
  const prop = (name: string, paint: () => void, parent?: Matrix) => {
    const opacity = poseValue(pose, `${name}.o`) / 100;
    if (opacity <= 0.002) return;
    const [x, y, r] = propRest[name];
    ctx.save();
    if (parent) ctx.transform(...parent);
    ctx.translate(
      x + poseValue(pose, `${name}.x`),
      y + poseValue(pose, `${name}.y`),
    );
    ctx.rotate(((r + poseValue(pose, `${name}.r`)) * Math.PI) / 180);
    ctx.scale(
      poseValue(pose, `${name}.sx`) / 100,
      poseValue(pose, `${name}.sy`) / 100,
    );
    ctx.globalAlpha = Math.min(1, Math.max(0, opacity));
    ctx.fillStyle = white;
    ctx.strokeStyle = blue;
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    paint();
    ctx.restore();
  };
  const ellipse = (
    x: number,
    y: number,
    rx: number,
    ry: number,
    stroke = true,
  ) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    if (stroke) ctx.stroke();
  };
  const lines = (angles: number[], inner: number, outer: number) => {
    ctx.beginPath();
    for (const angle of angles) {
      const a = (angle * Math.PI) / 180;
      ctx.moveTo(Math.cos(a) * inner, -Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * outer, -Math.sin(a) * outer);
    }
    ctx.stroke();
  };
  if (behind) {
    for (let i = 1; i <= 12; i++)
      prop(`C${i}`, () => {
        ctx.fillStyle = confetti[(i - 1) % confetti.length];
        ctx.beginPath();
        roundedRectangle(ctx, -10, -5.5, 20, 11, 3);
        ctx.fill();
      });
    return;
  }
  prop("tb1", () => {
    ctx.lineWidth = 5;
    ellipse(0, 0, 11, 11);
  });
  prop("tb2", () => {
    ctx.lineWidth = 5;
    ellipse(0, 0, 18, 18);
  });
  prop("thought", () => {
    ellipse(0, 0, 78, 56);
    ctx.fillStyle = blue;
    for (let i = 1; i <= 3; i++)
      ellipse((i - 2) * 36, poseValue(pose, `dot${i}.y`), 9, 9, false);
  });
  prop("speech", () => {
    ctx.beginPath();
    ctx.moveTo(-52, -52);
    ctx.lineTo(52, -52);
    ctx.quadraticCurveTo(80, -52, 80, -24);
    ctx.lineTo(80, 24);
    ctx.quadraticCurveTo(80, 52, 52, 52);
    ctx.lineTo(-18, 52);
    ctx.lineTo(-62, 88);
    ctx.lineTo(-46, 52);
    ctx.lineTo(-52, 52);
    ctx.quadraticCurveTo(-80, 52, -80, 24);
    ctx.lineTo(-80, -24);
    ctx.quadraticCurveTo(-80, -52, -52, -52);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = blue;
    for (let i = 1; i <= 3; i++) {
      const w = ([98, 74, 50][i - 1] * poseValue(pose, `ln${i}.sx`)) / 100;
      if (w > 0) {
        ctx.beginPath();
        roundedRectangle(
          ctx,
          -50,
          (i - 2) * 24 - 6.5,
          w,
          13,
          Math.min(6.5, w / 2),
        );
        ctx.fill();
      }
    }
  });
  prop("glass", () => {
    ctx.lineWidth = 17;
    ctx.beginPath();
    ctx.moveTo(31, 31);
    ctx.lineTo(64, 64);
    ctx.stroke();
    ctx.lineWidth = 9;
    ctx.fillStyle = paint(palette.glass);
    ellipse(0, 0, 43, 43);
    ctx.fillStyle = paint(palette.glint);
    ellipse(-15, -17, 9, 5.5, false);
  });
  for (let i = 1; i <= 3; i++)
    prop(`z${i}`, () => {
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(-13, -13);
      ctx.lineTo(13, -13);
      ctx.lineTo(-13, 13);
      ctx.lineTo(13, 13);
      ctx.stroke();
    });
  for (const [name, diameter] of [
    ["S1", 46],
    ["S2", 46],
    ["S3", 38],
    ["S4", 34],
    ["R1", 62],
    ["R2", 62],
    ["R3", 46],
  ] as const)
    prop(name, () => {
      ctx.fillStyle = yellow;
      ctx.strokeStyle = amber;
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 - Math.PI / 2,
          radius = (diameter / 2) * (i % 2 ? 0.36 : 1);
        if (!i) ctx.moveTo(Math.cos(a) * radius, Math.sin(a) * radius);
        else ctx.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    });
  prop("sweat", () => {
    ctx.fillStyle = paint(palette.drop);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, -18);
    ctx.bezierCurveTo(11, -4, 13, 5, 9, 11);
    ctx.bezierCurveTo(5, 18, -5, 18, -9, 11);
    ctx.bezierCurveTo(-13, 5, -11, -4, 0, -18);
    ctx.fill();
    ctx.stroke();
  });
  prop("ticks", () => {
    ctx.lineWidth = 7;
    lines([72, 42, 12], 16, 42);
  });
  prop("bang", () => {
    ctx.fillStyle = coral;
    ctx.strokeStyle = white;
    ctx.lineWidth = 4;
    ctx.beginPath();
    roundedRectangle(ctx, -9.5, -38, 19, 48, 9.5);
    ctx.fill();
    ctx.stroke();
    ellipse(0, 30, 10, 10);
  });
  prop("puffL", () => lines([176, 150, 124], 12, 36));
  prop("puffR", () => lines([4, 30, 56], 12, 36));
  for (let i = 1; i <= 3; i++)
    prop(
      `arc${i}`,
      () => {
        const r = 6 + 6 * i;
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.bezierCurveTo(r * 0.55, -r * 0.5, r * 0.55, r * 0.5, 0, r);
        ctx.stroke();
      },
      rig.lobeSmall_b,
    );
  prop(
    "hi",
    () => {
      for (const [x, r] of [
        [0, 14],
        [16, 22],
      ]) {
        ctx.beginPath();
        ctx.moveTo(x, -r);
        ctx.bezierCurveTo(x + r * 0.55, -r * 0.5, x + r * 0.55, r * 0.5, x, r);
        ctx.stroke();
      }
    },
    rig.lobeBig_b,
  );
}

export function renderNativeMascot(
  ctx: CanvasRenderingContext2D,
  images: MascotImages,
  pose: MascotPose,
  compact: boolean,
  lowDetail = compact,
) {
  const { width, height } = ctx.canvas,
    scale = Math.min(width, height) / 960;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.setTransform(
    scale,
    0,
    0,
    scale,
    (width - 960 * scale) / 2,
    (height - 960 * scale) / 2,
  );
  const rig = mascotRig(pose);
  if (!compact) props(ctx, pose, rig, true);
  for (const name of ["lobe-small", "body", "lobe-big"])
    drawMesh(ctx, images, name, rig, lowDetail, 0.45 / Math.max(0.01, scale));
  for (const name of ["eye-left", "eye-right"] as const) {
    const size = nativeLayers[name];
    ctx.save();
    ctx.transform(...rig[name]);
    ctx.drawImage(images[name], -size.w / 2, -size.h / 2, size.w, size.h);
    ctx.restore();
  }
  if (!compact) props(ctx, pose, rig, false);
  // Compact avatars retain expression; fine particles would turn into noise.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
