import assert from 'node:assert/strict';
import test from 'node:test';
import { React, act, click, loadComponent, mount } from './test-support/component-harness.mjs';

const noop = () => null;

test('a retained Salon Canvas reads a changed power attribute on Activity reactivation without losing its state', async () => {
  document.documentElement.removeAttribute('data-ros-power');
  let canvasProps, canvasInitializations = 0;
  function CanvasLeaf(props) {
    canvasProps = props;
    const [camera, setCamera] = React.useState(() => { canvasInitializations++; return 'original-camera'; });
    return React.createElement('button', { 'data-camera': camera, onClick: () => setCamera('operator-camera') }, 'Move camera');
  }
  const modules = {};
  for (const [file, names] of Object.entries({
    StudioLabelLayer: ['StudioLabelLayer'], 'studio-label-context': ['useStudioLabelVisibility'],
    'studio-label-layout': ['estimateLabelWidth', 'stationLabelLift', 'tableLabelLift'],
    StudioDecor: ['StudioModel'], StudioContactShadow: ['StudioContactShadow'], StudioArchitecture: ['StudioArchitecture'],
    SalonStudioFloor: ['StudioFloorSurface'], StudioMaterialLighting: ['StudioMaterialLighting', 'StudioSceneLighting'],
    StudioSurfaceMaterial: ['StudioSurfaceLibrary'], StudioTableBadge: ['StudioTableBadge'], StudioArcadeOverlay: ['StudioArcadeOverlay'],
    StudioStaffAvatar: ['StudioStaffAvatar'], StudioStaffPlacement: ['StudioStaffPlacement'], StudioShadowCache: ['StudioShadowCache'],
    StudioStationEffects: ['StudioStationEffects'], 'salon-staff-model': ['studioStaffRole', 'studioStaffSettings'],
    'salon-arcade-model': ['arcadeGuestIndex'], StudioOccupancyGlow: ['StudioOccupancyGlow'],
    'studio-radial-falloff': ['studioRadialFalloff'], 'salon-view-model': ['salonPointerWasTap'],
  })) modules[`./${file}`] = Object.fromEntries(names.map(name => [name, noop]));
  const renderer = () => ({}), theme = { name: 'light', occupancyGlow: 0, glowColor: '#ff6b4a' };
  const { SalonStudioScene } = loadComponent('components/floor-map/SalonStudioScene.tsx', {
    ...modules,
    './StudioRetainedCanvas': { StudioRetainedCanvas: CanvasLeaf },
    '@react-three/fiber': { useThree: noop },
    './StudioAdaptiveDpr': { StudioAdaptiveDpr: noop },
    '@react-three/drei': { Html: noop, OrbitControls: noop },
    'react-i18next': { useTranslation: () => ({ t: key => key }) },
    '../../i18n/studio-copy': { studioT: key => key },
    './studio-webgl-renderer': { createStudioWebGLRenderer: renderer },
    './studio-renderer-lifecycle': { guardStudioRendererFactory: factory => factory, observeStudioContextLoss: noop },
    './studio-theme': { useStudioTheme: () => theme },
    './studio-operational-marker': { studioStationSignalAnchors: () => new Map(), studioOperationalStationSignal: noop, studioOperationalTone: noop },
    '../../lib/retryable-lazy': { retryableLazyComponent: () => noop },
  });
  const room = { id: 'one', width: 900, depth: 700 };
  const props = { document: { objects: [], rooms: [room], brightness: 1 }, room, tables: [],
    arcade: { trips: [], guests: { tables: {} }, finishTrip: noop }, editing: false,
    onSelect: noop, onMove: noop, onDragStart: noop, onDragEnd: noop,
    fitKey: 0, zoom: 1, grid: false, labels: false, requireWebGL: true };
  function RetainedSalon({ hidden }) {
    return React.createElement(React.Activity, { mode: hidden ? 'hidden' : 'visible' }, React.createElement(SalonStudioScene, props));
  }
  const screen = await mount(RetainedSalon, { hidden: false });
  try {
    assert.deepEqual(canvasProps.dpr, [1, 1.5]);
    const factory = canvasProps.gl;
    await click(screen.element.querySelector('button'));
    assert.equal(screen.element.querySelector('button').dataset.camera, 'operator-camera');
    await screen.render({ hidden: true });
    await act(async () => { document.documentElement.setAttribute('data-ros-power', 'lite'); await Promise.resolve(); });
    await screen.render({ hidden: false });
    assert.equal(canvasProps.dpr, 1, 'the actual Canvas prop must use the current power policy after reactivation');
    assert.equal(canvasProps.gl, factory, 'updating DPR must not replace the renderer factory');
    assert.equal(canvasInitializations, 1, 'Activity preserved the Canvas owner');
    assert.equal(screen.element.querySelector('button').dataset.camera, 'operator-camera');
    await screen.render({ hidden: true });
    await act(async () => { document.documentElement.removeAttribute('data-ros-power'); await Promise.resolve(); });
    await screen.render({ hidden: false });
    assert.deepEqual(canvasProps.dpr, [1, 1.5]);
    assert.equal(canvasProps.gl, factory);
    assert.equal(canvasInitializations, 1);
    assert.equal(screen.element.querySelector('button').dataset.camera, 'operator-camera');
  } finally { await screen.unmount(); document.documentElement.removeAttribute('data-ros-power'); }
});
