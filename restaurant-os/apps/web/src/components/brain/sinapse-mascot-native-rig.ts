import { NATIVE_MASCOT_DATA } from "./sinapse-mascot-native-data";
import { poseValue, type MascotPose } from "./sinapse-mascot-native-model";

export type Matrix = [number, number, number, number, number, number];
export type LayerName = keyof typeof NATIVE_MASCOT_DATA.layers;
type RigNode = { parent: string | null; x: number; y: number; r: number };
type Mesh = { grid: number; bones: string[]; vertices: number[][] };
const nodes: Record<string, RigNode> = NATIVE_MASCOT_DATA.nodes;
export const nativeMeshes: Record<string, Mesh> = NATIVE_MASCOT_DATA.meshes;
export const nativeLayers = NATIVE_MASCOT_DATA.layers;
const channels: Record<string, string> = {
  spine_base: "sb",
  spine_mid: "sm",
  spine_top: "st",
  lobeBig_a: "bigA",
  lobeBig_b: "bigB",
  lobeSmall_a: "smA",
  lobeSmall_b: "smB",
  face_state: "face",
  eyeL_state: "eyeL",
  eyeR_state: "eyeR",
  lobeBig_react: "bigR",
  lobeBig_tip: "bigW",
  lobeSmall_react: "smR",
  lobeSmall_tip: "smW",
  face_react: "faceR",
  eyeL_look: "eyeLr",
  eyeR_look: "eyeRr",
  lobeBig_attn: "bigT",
  lobeSmall_attn: "smT",
  face_attn: "faceT",
  eyeL_blink: "blinkL",
  eyeR_blink: "blinkR",
};
export const identity = (): Matrix => [1, 0, 0, 1, 0, 0];
export function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}
export function invert(m: Matrix): Matrix {
  const d = m[0] * m[3] - m[1] * m[2];
  return [
    m[3] / d,
    -m[1] / d,
    -m[2] / d,
    m[0] / d,
    (m[2] * m[5] - m[3] * m[4]) / d,
    (m[1] * m[4] - m[0] * m[5]) / d,
  ];
}
export const transformPoint = (
  m: Matrix,
  x: number,
  y: number,
): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Original local transforms, with each animation layer on its own node. */
export function mascotRig(pose: MascotPose): Record<string, Matrix> {
  const world: Record<string, Matrix> = {};
  const visit = (name: string): Matrix => {
    if (world[name]) return world[name];
    const node = nodes[name],
      prefix = channels[name] ?? name;
    const r = ((node.r + poseValue(pose, `${prefix}.r`)) * Math.PI) / 180;
    const sx = poseValue(pose, `${prefix}.sx`) / 100,
      sy = poseValue(pose, `${prefix}.sy`) / 100;
    const local: Matrix = [
      Math.cos(r) * sx,
      Math.sin(r) * sx,
      -Math.sin(r) * sy,
      Math.cos(r) * sy,
      node.x + poseValue(pose, `${prefix}.x`),
      node.y + poseValue(pose, `${prefix}.y`),
    ];
    if (name === "root") {
      local[4] += 80;
      local[5] += 160;
    }
    world[name] = node.parent ? multiply(visit(node.parent), local) : local;
    return world[name];
  };
  for (const name of Object.keys(nodes)) visit(name);
  return world;
}
export const neutralRig = mascotRig({});
const inverseRest = Object.fromEntries(
  Object.entries(neutralRig).map(([name, m]) => [name, invert(m)]),
);

export function skinMascotMesh(
  name: string,
  rig: Record<string, Matrix>,
  compact = false,
): { positions: Float64Array; uv: Float64Array; grid: number } {
  const mesh = nativeMeshes[name],
    layer = nativeLayers[name as LayerName];
  const stride = compact ? 2 : 1,
    grid = mesh.grid / stride;
  const count = (grid + 1) ** 2,
    positions = new Float64Array(count * 2),
    uv = new Float64Array(count * 2);
  const skin = mesh.bones.map((bone) => multiply(rig[bone], inverseRest[bone]));
  const unbound = multiply(rig.lean, inverseRest.lean);
  const origin = neutralRig[name];
  let i = 0;
  for (let y = 0; y <= mesh.grid; y += stride)
    for (let x = 0; x <= mesh.grid; x += stride) {
      const vertex = mesh.vertices[y * (mesh.grid + 1) + x];
      const [px, py] = transformPoint(
        origin,
        (vertex[0] - 0.5) * layer.w,
        (vertex[1] - 0.5) * layer.h,
      );
      let dx = 0,
        dy = 0,
        total = 0;
      for (let j = 2; j < vertex.length; j += 2) {
        const m = vertex[j] < 0 ? unbound : skin[vertex[j]],
          weight = vertex[j + 1];
        dx += (m[0] * px + m[2] * py + m[4]) * weight;
        dy += (m[1] * px + m[3] * py + m[5]) * weight;
        total += weight;
      }
      positions[i] = dx / total;
      uv[i++] = vertex[0];
      positions[i] = dy / total;
      uv[i++] = vertex[1];
    }
  return { positions, uv, grid };
}
