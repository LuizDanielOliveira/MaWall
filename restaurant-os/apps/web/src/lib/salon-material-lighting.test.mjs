import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/StudioMaterialLighting.tsx', import.meta.url);
const require = createRequire(sourceUrl), ts = require('typescript'), React = require('react');
const { JSDOM } = require('jsdom');
const runtimeKey = '__mawallMaterialLightingTestRuntime';
const compile = (source, replacements = {}) => {
  let javascript = ts.transpileModule(prepareStudioFixtureSource(source), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  for (const [name, url] of Object.entries({ react: import.meta.resolve('react'), 'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), ...replacements })) {
    javascript = javascript.replaceAll(`from '${name}'`, `from ${JSON.stringify(url)}`).replaceAll(`from "${name}"`, `from ${JSON.stringify(url)}`);
  }
  return 'data:text/javascript;base64,' + Buffer.from(javascript).toString('base64');
};
const bridgeUrl = compile(`
  const runtime = () => globalThis.${runtimeKey};
  export function useThree(selector) { return selector(runtime()); }
  export function isStudioSVGRenderer(renderer) { return renderer?.isStudioSVGRenderer === true; }
  export function studioTheme() { return { environmentIntensity: .72, exposure: 1 }; }
  export const ACESFilmicToneMapping = 4, PCFShadowMap = 1;
  export class Object3D {}
  export function createStudioReflectionEnvironment() {
    const source = { scene: {}, disposed: 0, dispose() { this.disposed++; } };
    runtime().sources.push(source); return source;
  }
  export class PMREMGenerator {
    constructor(gl) { this.gl = gl; this.disposed = 0; runtime().generators.push(this); }
    fromScene(scene, sigma) {
      const result = { texture: {}, disposed: 0, dispose() { this.disposed++; } };
      runtime().builds.push({ scene, sigma, result, gl: this.gl }); return result;
    }
    dispose() { this.disposed++; }
  }
`);
const { StudioMaterialLighting } = await import(compile(await readFile(sourceUrl, 'utf8'), {
  '@react-three/fiber': bridgeUrl, three: bridgeUrl,
  './studio-renderer-kind': bridgeUrl, './studio-reflection-environment': bridgeUrl, './studio-theme': bridgeUrl,
}));

const renderer = () => ({ toneMapping: 3, toneMappingExposure: .65, shadowMap: { type: 0 } });
const scene = () => ({ environment: { original: true }, environmentIntensity: .45 });
const light = { environmentIntensity: .72, exposure: 1 };
const dark = { environmentIntensity: .24, exposure: .84 };

async function harness(t, { strict = false, gl = renderer() } = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://mawall.test/' });
  let invalidations = 0, closed = false;
  const runtime = { gl, scene: scene(), invalidate: () => { invalidations++; }, sources: [], generators: [], builds: [] };
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true, [runtimeKey]: runtime };
  const originals = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const { createRoot } = require('react-dom/client');
  const root = createRoot(dom.window.document.getElementById('root'));
  const render = async theme => {
    const content = React.createElement(StudioMaterialLighting, { theme });
    await React.act(() => root.render(strict ? React.createElement(React.StrictMode, null, content) : content));
  };
  const close = async () => {
    if (closed) return; closed = true;
    await React.act(() => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  };
  t.after(close);
  return { runtime, render, close, invalidations: () => invalidations };
}

test('light/dark changes reuse the filtered environment and keep the exact theme scalars', async t => {
  const h = await harness(t), r = h.runtime;
  const original = { environment: r.scene.environment, intensity: r.scene.environmentIntensity, mapping: r.gl.toneMapping, exposure: r.gl.toneMappingExposure, shadow: r.gl.shadowMap.type };
  await h.render(light);
  const environment = r.scene.environment;
  assert.equal(r.builds.length, 1);
  assert.equal(r.builds[0].sigma, .035);
  assert.equal(r.builds[0].scene, r.sources[0].scene);
  assert.equal(r.sources[0].disposed, 1);
  assert.equal(r.generators[0].disposed, 1, 'temporary filtering resources are released immediately');
  for (const theme of [dark, light, dark, light]) {
    const before = h.invalidations();
    await h.render(theme);
    assert.equal(r.scene.environment, environment);
    assert.equal(r.scene.environmentIntensity, theme.environmentIntensity);
    assert.equal(r.gl.toneMappingExposure, theme.exposure);
    assert.equal(r.gl.toneMapping, 4);
    assert.equal(r.gl.shadowMap.type, 1);
    assert.equal(h.invalidations(), before + 1, 'theme updates request one frame');
    assert.equal(r.builds.length, 1, 'no cubemap render or PMREM filtering for a scalar change');
    assert.equal(r.builds[0].result.disposed, 0);
  }
  const before = h.invalidations();
  await h.render({ ...light });
  assert.equal(h.invalidations(), before, 'equivalent theme objects cause no work');
  await h.close();
  assert.equal(r.scene.environment, original.environment);
  assert.equal(r.scene.environmentIntensity, original.intensity);
  assert.equal(r.gl.toneMapping, original.mapping);
  assert.equal(r.gl.toneMappingExposure, original.exposure);
  assert.equal(r.gl.shadowMap.type, original.shadow);
  assert.equal(r.builds[0].result.disposed, 1);
});

test('StrictMode releases only the replayed environment and restores the original state on unmount', async t => {
  const h = await harness(t, { strict: true }), r = h.runtime;
  const previous = r.scene.environment;
  await h.render(dark);
  assert.equal(r.builds.length, 2, 'StrictMode deliberately replays the initial resource lifecycle');
  assert.equal(r.builds[0].result.disposed, 1);
  assert.equal(r.builds[1].result.disposed, 0);
  assert.equal(r.scene.environment, r.builds[1].result.texture);
  await h.render(light);
  assert.equal(r.builds.length, 2);
  await h.close();
  assert.equal(r.scene.environment, previous);
  assert.equal(r.scene.environmentIntensity, .45);
  assert.equal(r.gl.toneMappingExposure, .65);
  assert.equal(r.gl.toneMapping, 3);
  assert.equal(r.gl.shadowMap.type, 0);
  for (const resource of [...r.sources, ...r.generators, ...r.builds.map(build => build.result)]) assert.equal(resource.disposed, 1);
});

test('replacing the WebGL scene or renderer restores its predecessor and owns a fresh environment', async t => {
  const h = await harness(t), r = h.runtime;
  const firstScene = r.scene, firstGl = r.gl, firstTexture = firstScene.environment;
  await h.render(light);
  r.scene = scene();
  const secondTexture = r.scene.environment;
  await h.render(dark);
  assert.equal(r.builds.length, 2);
  assert.equal(r.builds[0].result.disposed, 1);
  assert.equal(firstScene.environment, firstTexture);
  assert.equal(firstScene.environmentIntensity, .45);
  assert.equal(r.scene.environment, r.builds[1].result.texture);
  assert.equal(r.scene.environmentIntensity, .24);
  r.gl = renderer();
  await h.render(dark);
  assert.equal(r.builds.length, 3);
  assert.equal(r.builds[1].result.disposed, 1);
  assert.equal(firstGl.toneMapping, 3);
  assert.equal(firstGl.toneMappingExposure, .65);
  assert.equal(firstGl.shadowMap.type, 0);
  assert.equal(r.builds[2].gl, r.gl);
  await h.close();
  assert.equal(r.scene.environment, secondTexture);
  assert.equal(r.scene.environmentIntensity, .45);
  assert.equal(r.builds[2].result.disposed, 1);
});

test('SVG catalog rendering never creates GPU resources or changes its exposure', async t => {
  const gl = { ...renderer(), isStudioSVGRenderer: true }, h = await harness(t, { gl }), r = h.runtime;
  const previous = r.scene.environment;
  await h.render(light);
  await h.render(dark);
  await h.close();
  assert.equal(r.builds.length, 0);
  assert.equal(r.generators.length, 0);
  assert.equal(r.sources.length, 0);
  assert.equal(r.scene.environment, previous);
  assert.equal(r.scene.environmentIntensity, .45);
  assert.equal(gl.toneMapping, 3);
  assert.equal(gl.toneMappingExposure, .65);
  assert.equal(gl.shadowMap.type, 0);
  assert.equal(h.invalidations(), 0);
});
