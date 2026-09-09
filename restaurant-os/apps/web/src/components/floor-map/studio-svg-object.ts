import { Object3D } from 'three';

/** The official SVGRenderer consumes this marker and node reference. Keeping
 * the tiny primitive here avoids importing its CPU projector into WebGL scenes. */
export class StudioSVGObject extends Object3D {
  readonly isSVGObject = true;
  constructor(public node: SVGElement) { super(); }
}
