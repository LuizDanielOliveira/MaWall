import studioMaterialTokens from './studio-materials/reflection-environment.json';
import { BackSide, BoxGeometry, Color, FrontSide, Mesh, MeshBasicMaterial, Scene } from 'three';

/** Local reflection studio: broad windows, warm light strips and dark mullions. */
export function createStudioReflectionEnvironment() {
  const source = new Scene(), geometry = new BoxGeometry();
  const materials: MeshBasicMaterial[] = [];
  const card = (position: [number, number, number], size: [number, number, number], color: string, strength = 1, inside = false) => {
    const material = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(strength), side: inside ? BackSide : FrontSide });
    const mesh = new Mesh(geometry, material); mesh.position.set(...position); mesh.scale.set(...size);
    source.add(mesh); materials.push(material);
  };
  card([0, 5, 0], [24, 16, 24], studioMaterialTokens.ceiling, .65, true);
  card([0, -2.6, 0], [23, .2, 23], studioMaterialTokens.floor, .55);
  card([-10, 5, 1], [.12, 8, 13], studioMaterialTokens.window, 3.2);
  // Window divisions create readable long highlights on polished curved metal.
  for (const z of [-3, 1, 5]) card([-9.9, 5, z], [.15, 8.1, .16], studioMaterialTokens.windowMullion, .7);
  card([-9.88, 5.5, 1], [.16, .15, 13.1], studioMaterialTokens.windowMullion, .7);
  card([2, 11, 0], [11, .12, 7], studioMaterialTokens.skylight, 2.8);
  card([9, 5, -4], [.12, 5.8, 2.4], studioMaterialTokens.warmSide, 2.5);
  card([0, 4, -10], [12, .5, .12], studioMaterialTokens.warmRear, 3.4);
  card([4, 5, 10], [5, 6, .12], studioMaterialTokens.frontBounce, 1.25);
  return { scene: source, dispose: () => { geometry.dispose(); materials.forEach(material => material.dispose()); } };
}
