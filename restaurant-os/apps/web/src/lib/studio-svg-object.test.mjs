import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import * as THREE from 'three';
import { SVGRenderer } from 'three/examples/jsm/renderers/SVGRenderer.js';

const require = createRequire(import.meta.url), ts = require('typescript');
const source = readFileSync(new URL('../components/floor-map/studio-svg-object.ts', import.meta.url), 'utf8');
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
new Function('module', 'exports', 'require', output)(module, module.exports, name => name === 'three' ? THREE : require(name));
const { StudioSVGObject } = module.exports;

test('native preview primitive renders through the official SVGRenderer without copying or replacing its node', () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  try {
    const node = dom.window.document.createElementNS('http://www.w3.org/2000/svg', 'g');
    const circle = dom.window.document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('r', '12'); node.append(circle);
    const object = new StudioSVGObject(node), scene = new THREE.Scene();
    object.position.set(.5, .25, 0); scene.add(object);
    assert.equal(object.isSVGObject, true); assert.equal(object.isObject3D, true); assert.equal(object.node, node);
    const renderer = new SVGRenderer(); renderer.setSize(200, 200);
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 10); camera.position.z = 3; camera.updateMatrixWorld();
    renderer.render(scene, camera);
    assert.equal(node.parentNode, renderer.domElement);
    assert.match(node.getAttribute('transform'), /translate\(50,-25\)/);
    assert.equal(node.firstChild, circle);
    object.position.x = -.25; renderer.render(scene, camera);
    assert.match(node.getAttribute('transform'), /translate\(-25,-25\)/);
    assert.equal(renderer.domElement.childNodes.length, 1);
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original); else delete globalThis.document;
    dom.window.close();
  }
});
