import { BufferGeometry, Float32BufferAttribute } from 'three';

type Vertex = number[];
type Triangle = [Vertex, Vertex, Vertex];

/**
 * Split only oversized faces of the studio's static procedural furniture.
 * SVGRenderer sorts triangles by average depth; broad cabinet faces can cover
 * their own handles, oven windows and burners. Smaller coplanar faces reduce
 * that painter-order error without assigning fictitious z-order to objects.
 *
 * Shape, winding, material groups, UVs and interpolated normals are preserved.
 * At most `maxAddedTriangles` are created per geometry. If no split is needed,
 * returns the original geometry. The caller owns and disposes both instances.
 * This is deliberately limited to static geometries, not imported/skinned GLBs.
 */
export function subdivideFurnitureFaces(
  source: BufferGeometry,
  maxEdge = .55,
  maxAddedTriangles = 640,
): BufferGeometry {
  const position = source.getAttribute('position');
  if (!position || position.itemSize !== 3 || !Number.isFinite(maxEdge) || maxEdge <= 0 ||
      !Number.isFinite(maxAddedTriangles) || maxAddedTriangles < 1 ||
      Object.keys(source.morphAttributes).length || source.hasAttribute('skinIndex') ||
      source.drawRange.start !== 0 || source.drawRange.count !== Infinity) return source;

  const entries = Object.entries(source.attributes);
  const layout: { name: string; size: number; offset: number }[] = [];
  let stride = 0;
  for (const [name, attribute] of entries) {
    if (attribute.count !== position.count) return source;
    layout.push({ name, size: attribute.itemSize, offset: stride });
    stride += attribute.itemSize;
  }
  const posOffset = layout.find(attribute => attribute.name === 'position')!.offset;
  const normal = layout.find(attribute => attribute.name === 'normal');
  const index = source.getIndex();
  const vertexCount = index?.count ?? position.count;
  if (vertexCount % 3 !== 0) return source;
  const edgeSquared = maxEdge * maxEdge;
  let budget = Math.max(0, Math.floor(maxAddedTriangles));
  let splits = 0;
  const output = layout.map(() => [] as number[]);
  const groups: { start: number; count: number; materialIndex: number }[] = [];
  let outputVertices = 0;

  function readVertex(offset: number): Vertex {
    const id = index ? index.getX(offset) : offset;
    const result: Vertex = [];
    for (const [, attribute] of entries) {
      for (let component = 0; component < attribute.itemSize; component++) {
        result.push(attribute.getComponent(id, component));
      }
    }
    return result;
  }
  function lengthSquared(a: Vertex, b: Vertex): number {
    const x = a[posOffset] - b[posOffset];
    const y = a[posOffset + 1] - b[posOffset + 1];
    const z = a[posOffset + 2] - b[posOffset + 2];
    return x * x + y * y + z * z;
  }
  function significantArea(a: Vertex, b: Vertex, c: Vertex): boolean {
    const ux = b[posOffset] - a[posOffset], uy = b[posOffset + 1] - a[posOffset + 1], uz = b[posOffset + 2] - a[posOffset + 2];
    const vx = c[posOffset] - a[posOffset], vy = c[posOffset + 1] - a[posOffset + 1], vz = c[posOffset + 2] - a[posOffset + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    // Long, millimetre-thin bevel strips do not hide appliance details. Avoid
    // spending the finite budget on them before broad, opaque cabinet faces.
    return (x * x + y * y + z * z) / 4 > (edgeSquared * .02) ** 2;
  }
  function midpoint(a: Vertex, b: Vertex): Vertex {
    const result = a.map((value, offset) => (value + b[offset]) / 2);
    if (normal && normal.size >= 3) {
      const offset = normal.offset;
      const length = Math.hypot(result[offset], result[offset + 1], result[offset + 2]);
      if (length > 1e-10) {
        result[offset] /= length; result[offset + 1] /= length; result[offset + 2] /= length;
      }
    }
    return result;
  }
  function emit(triangle: Triangle, materialIndex: number) {
    for (const vertex of triangle) {
      for (let attributeIndex = 0; attributeIndex < layout.length; attributeIndex++) {
        const attribute = layout[attributeIndex];
        for (let component = 0; component < attribute.size; component++) {
          output[attributeIndex].push(vertex[attribute.offset + component]);
        }
      }
    }
    if (source.groups.length) {
      const previous = groups.at(-1);
      if (previous?.materialIndex === materialIndex) previous.count += 3;
      else groups.push({ start: outputVertices, count: 3, materialIndex });
    }
    outputVertices += 3;
  }

  const pending: { triangle: Triangle; materialIndex: number }[] = [];
  const finished: typeof pending = [];
  for (let offset = 0; offset < vertexCount; offset += 3) {
    const materialIndex = source.groups.find(group => offset >= group.start && offset < group.start + group.count)?.materialIndex ?? 0;
    pending.push({ triangle: [readVertex(offset), readVertex(offset + 1), readVertex(offset + 2)], materialIndex });
  }
  // Breadth-first refinement shares the finite budget among all cabinet faces.
  // A depth-first split can exhaust it on the first cap and leave the entire
  // appliance front as two original, excessively broad triangles.
  for (let cursor = 0; cursor < pending.length; cursor++) {
    const { triangle, materialIndex } = pending[cursor];
    const edges = [lengthSquared(triangle[0], triangle[1]), lengthSquared(triangle[1], triangle[2]), lengthSquared(triangle[2], triangle[0])];
    const longest = edges[0] >= edges[1] && edges[0] >= edges[2] ? 0 : edges[1] >= edges[2] ? 1 : 2;
    if (budget > 0 && edges[longest] > edgeSquared && significantArea(...triangle)) {
      const a = triangle[longest], b = triangle[(longest + 1) % 3], c = triangle[(longest + 2) % 3];
      const middle = midpoint(a, b);
      pending.push({ triangle: [a, middle, c], materialIndex }, { triangle: [middle, b, c], materialIndex });
      budget--; splits++;
    } else finished.push({ triangle, materialIndex });
  }
  if (!splits) return source;
  if (source.groups.length) finished.sort((a, b) => a.materialIndex - b.materialIndex);
  for (const { triangle, materialIndex } of finished) emit(triangle, materialIndex);
  const result = new BufferGeometry();
  for (let attributeIndex = 0; attributeIndex < layout.length; attributeIndex++) {
    const attribute = layout[attributeIndex];
    result.setAttribute(attribute.name, new Float32BufferAttribute(output[attributeIndex], attribute.size));
  }
  for (const group of groups) result.addGroup(group.start, group.count, group.materialIndex);
  result.name = source.name;
  result.userData = { ...source.userData };
  result.boundingBox = source.boundingBox?.clone() ?? null;
  result.boundingSphere = source.boundingSphere?.clone() ?? null;
  return result;
}

/** Cheap regular subdivision for rectangular panels and appliance casings. */
export function furnitureBoxSegments(width: number, height: number, depth: number): [number, number, number] {
  const dimensions = [width, height, depth];
  const counts = dimensions.map(value => Math.max(1, Math.min(20, Math.ceil(Math.abs(value) / .45))));
  // A box has 4 * (xy + xz + yz) triangles. Cap a single unusually large
  // custom panel at 1,200 triangles, then leave its authored dimensions exact.
  while (4 * (counts[0] * counts[1] + counts[0] * counts[2] + counts[1] * counts[2]) > 1200) {
    const largest = counts[0] >= counts[1] && counts[0] >= counts[2] ? 0 : counts[1] >= counts[2] ? 1 : 2;
    counts[largest]--;
  }
  return counts as [number, number, number];
}
