import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/studio-staff-geometry.ts', import.meta.url);
const require = createRequire(sourceUrl), ts = require('typescript');
function compile(source) {
  const javascript = ts.transpileModule(prepareStudioFixtureSource(source), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
    .replace(/from '(three[^']*)'/g, (_, name) => 'from ' + JSON.stringify(pathToFileURL(require.resolve(name).replace('/build/three.cjs', '/build/three.module.js')).href));
  return 'data:text/javascript;base64,' + Buffer.from(javascript).toString('base64');
}
const arcadeUrl = compile(await readFile(new URL('./studio-arcade-geometry.ts', sourceUrl), 'utf8'));
const source = (await readFile(sourceUrl, 'utf8')).replace(/(['"])\.\/studio-arcade-geometry\1/g, JSON.stringify(arcadeUrl));
const { buildStudioStaffGeometry, createStudioStaffRig, applyStudioStaffPose, studioStaffWorkPose, STUDIO_STAFF_PARTS,
  STUDIO_STAFF_UPPER_ARM, STUDIO_STAFF_FOREARM, STUDIO_STAFF_CYCLE_MS, STUDIO_STAFF_WORK_MS, STUDIO_STAFF_FPS } =
  await import(compile(source));
const { Box3, MeshBasicMaterial, Vector3 } = await import(pathToFileURL(require.resolve('three').replace('/build/three.cjs', '/build/three.module.js')).href);
const roles = ['cook', 'cashier', 'bartender'];
const material = new MeshBasicMaterial({ vertexColors: true });
const dispose = model => STUDIO_STAFF_PARTS.forEach(part => model[part].dispose());
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < .000001, `${message}: ${actual} ≠ ${expected}`);

// This includes actual object transforms; raw merged geometry bounds alone miss broken joints.
test('48 variations fit nine meshes and 6000 triangles with finite, compact actual bounds', () => {
  for (const role of roles) for (let seed = 0; seed < 16; seed++) {
    const model = buildStudioStaffGeometry(role, `staff-geometry-${seed}`);
    let triangles = 0;
    for (const part of STUDIO_STAFF_PARTS) {
      const geometry = model[part];
      triangles += geometry.getAttribute('position').count / 3;
      assert.equal(geometry.getAttribute('color').count, geometry.getAttribute('position').count);
      assert.ok([...geometry.getAttribute('position').array].every(Number.isFinite), `${role}/${seed}/${part}`);
    }
    assert.ok(triangles <= 6000, `${role}/${seed}: ${triangles} triangles`);
    const rig = createStudioStaffRig(model, material);
    applyStudioStaffPose(model, rig, role, 0);
    let meshes = 0; rig.root.traverse(object => { if (object.isMesh) meshes++; });
    assert.equal(meshes, 9);
    const actual = new Box3().setFromObject(rig.root);
    assert.ok(actual.min.y >= -.001);
    assert.ok(actual.max.y >= 1.35 && actual.max.y <= 1.53, `${role}: height ${actual.max.y}`);
    assert.ok(actual.max.x - actual.min.x <= .55);
    assert.ok(actual.max.z - actual.min.z <= .78);
    assert.ok(model.bounds.containsBox(actual), `${role}: rest geometry outside visibility envelope`);
    dispose(model);
  }
});

test('uniform customisation preserves proportions and every articulation origin', () => {
  for (const role of roles) {
    const before = buildStudioStaffGeometry(role, 'uniform-comparison');
    const after = buildStudioStaffGeometry(role, 'uniform-comparison', '#bb4466');
    for (const field of ['bounds', 'pivot', 'headPivot', 'leftPivot', 'torsoPivot', 'rightRest', 'leftRest']) assert.deepEqual(before[field], after[field]);
    for (const part of STUDIO_STAFF_PARTS) assert.deepEqual(before[part].getAttribute('position').array, after[part].getAttribute('position').array);
    assert.notDeepEqual(before.torso.getAttribute('color').array, after.torso.getAttribute('color').array);
    dispose(before); dispose(after);
  }
});

test('work cycles return all joints to rest with smooth bounded channels', () => {
  for (const role of roles) {
    for (const progress of [-Infinity, -1, 0, 1, 2, Infinity, NaN]) {
      const pose = studioStaffWorkPose(role, progress);
      assert.ok(Object.values(pose).every(value => Math.abs(value) < 1e-12));
    }
    let previous = studioStaffWorkPose(role, 0);
    for (let step = 1; step <= 1000; step++) {
      const current = studioStaffWorkPose(role, step / 1000);
      for (const key of Object.keys(current)) {
        assert.ok(Number.isFinite(current[key]));
        assert.ok(Math.abs(current[key]) <= .95, `${role}/${key}`);
        assert.ok(Math.abs(current[key] - previous[key]) < .02, `${role}/${key}: jerky step`);
      }
      previous = current;
    }
  }
});

test('elbows and wrists remain attached through every role cycle without entering a one-metre worktop', () => {
  for (const role of roles) {
    const model = buildStudioStaffGeometry(role, 'joint-continuity');
    const rig = createStudioStaffRig(model, material);
    const shoulder = new Vector3(), elbow = new Vector3(), wrist = new Vector3();
    for (let step = 0; step <= 120; step++) {
      applyStudioStaffPose(model, rig, role, step / 120); rig.root.updateMatrixWorld(true);
      for (const [upper, lower, hand] of [[rig.right, rig.rightForearm, rig.rightHand], [rig.left, rig.leftForearm, rig.leftHand]]) {
        upper.getWorldPosition(shoulder); lower.getWorldPosition(elbow); hand.getWorldPosition(wrist);
        near(shoulder.distanceTo(elbow), STUDIO_STAFF_UPPER_ARM, `${role}: shoulder→elbow`);
        near(elbow.distanceTo(wrist), STUDIO_STAFF_FOREARM, `${role}: elbow→wrist`);
        assert.ok(wrist.y >= 1.031, `${role}/${step}: wrist inside worktop ${wrist.y}`);
        assert.ok(wrist.z >= .24 && wrist.z <= .43, `${role}/${step}: wrist beyond station reach`);
        assert.ok([...upper.quaternion, ...lower.quaternion, ...hand.quaternion].every(Number.isFinite));
      }
      const actual = new Box3().setFromObject(rig.root);
      assert.ok(model.bounds.containsBox(actual), `${role}/${step}: animated geometry outside visibility envelope ${JSON.stringify(actual)}`);
    }
    dispose(model);
  }
});

test('cashier types then reaches the screen and attends; cook and bartender have distinct second actions', () => {
  const typing = studioStaffWorkPose('cashier', .24), screen = studioStaffWorkPose('cashier', .60), attend = studioStaffWorkPose('cashier', .85);
  assert.ok(Math.abs(typing.rightY - typing.leftY) > .008, 'typing alternates hands');
  assert.ok(screen.rightY > .08 && screen.rightZ > .018, 'right hand reaches higher and forward for screen');
  assert.ok(attend.headY > .20, 'attention turns toward customer');
  const cookPrep = studioStaffWorkPose('cook', .145), cookCheck = studioStaffWorkPose('cook', .855);
  assert.ok(cookCheck.rightY > cookPrep.rightY && cookCheck.rightZ < -.025, 'cook raises utensil back to inspect');
  const mixing = studioStaffWorkPose('bartender', .27), pouring = studioStaffWorkPose('bartender', .745);
  assert.ok(pouring.rightY > mixing.rightY && pouring.rightWristZ > .8, 'shaker rises and tilts to pour');
  assert.ok(Math.abs(pouring.leftX) > .01, 'jigger hand also repositions');
});

test('mesh and material identities remain stable while joints move and settle', () => {
  const model = buildStudioStaffGeometry('cook', 'stable-draw-cost'), rig = createStudioStaffRig(model, material);
  const capture = () => { const meshes = []; rig.root.traverse(object => { if (object.isMesh) meshes.push([object.uuid, object.geometry.uuid, object.material.uuid]); }); return meshes; };
  const identities = capture();
  for (let frame = 0; frame < 96; frame++) applyStudioStaffPose(model, rig, 'cook', frame / 95);
  assert.deepEqual(capture(), identities);
  applyStudioStaffPose(model, rig, 'cook', 0); rig.root.updateMatrixWorld(true);
  const before = rig.rightHand.matrixWorld.clone();
  applyStudioStaffPose(model, rig, 'cook', .4); applyStudioStaffPose(model, rig, 'cook', 0); rig.root.updateMatrixWorld(true);
  assert.deepEqual(rig.rightHand.matrixWorld, before);
  dispose(model);
});

test('richer action sequence retains an explicit rest and a maximum 12 fps draw cadence', () => {
  assert.ok(STUDIO_STAFF_CYCLE_MS <= 7000);
  assert.ok(STUDIO_STAFF_WORK_MS / STUDIO_STAFF_CYCLE_MS >= .7);
  assert.ok(STUDIO_STAFF_CYCLE_MS - STUDIO_STAFF_WORK_MS >= 1000);
  assert.ok(STUDIO_STAFF_FPS > 0 && STUDIO_STAFF_FPS <= 12);
});
