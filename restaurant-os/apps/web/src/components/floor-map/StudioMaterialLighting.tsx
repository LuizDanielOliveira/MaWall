import studioMaterialTokens from './studio-materials/material-lighting.json';
import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { ACESFilmicToneMapping, Object3D, PCFSoftShadowMap, PMREMGenerator } from 'three';
import { isStudioSVGRenderer } from './studio-renderer-kind';
import { createStudioReflectionEnvironment } from './studio-reflection-environment';

export function StudioMaterialLighting() {
  const { gl, scene, invalidate } = useThree();
  useEffect(() => {
    if (isStudioSVGRenderer(gl)) return;
    const source = createStudioReflectionEnvironment(), generator = new PMREMGenerator(gl);
    const environment = generator.fromScene(source.scene, .035);
    const previous = scene.environment, intensity = scene.environmentIntensity;
    const mapping = gl.toneMapping, exposure = gl.toneMappingExposure, shadowType = gl.shadowMap.type;
    scene.environment = environment.texture; scene.environmentIntensity = .72;
    gl.toneMapping = ACESFilmicToneMapping; gl.toneMappingExposure = 1;
    gl.shadowMap.type = PCFSoftShadowMap;
    source.dispose(); generator.dispose(); invalidate();
    return () => {
      scene.environment = previous; scene.environmentIntensity = intensity;
      gl.toneMapping = mapping; gl.toneMappingExposure = exposure; gl.shadowMap.type = shadowType;
      environment.dispose();
    };
  }, [gl, scene, invalidate]);
  return null;
}

/** Shadow texels track the room, instead of wasting resolution outside its floor. */
export function StudioSceneLighting({ width, depth, brightness }: { width: number; depth: number; brightness: number }) {
  const gl = useThree(state => state.gl), software = isStudioSVGRenderer(gl);
  const target = useMemo(() => { const object = new Object3D(); object.position.set(width / 2, 0, depth / 2); return object; }, [width, depth]);
  const span = Math.max(width, depth) * .72 + 2, lift = Math.max(12, span * 1.35);
  return <>
    <ambientLight intensity={brightness * (software ? .5 : .15)} color={studioMaterialTokens.ambient} />
    <hemisphereLight args={[studioMaterialTokens.sky, studioMaterialTokens.ground, brightness * (software ? 1 : .45)]} />
    <primitive object={target} />
    <directionalLight position={[width / 2 - 5, lift, depth / 2 + 6]} target={target} intensity={brightness * (software ? 2.05 : 2.5)} color={studioMaterialTokens.key} castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-span} shadow-camera-right={span} shadow-camera-top={span} shadow-camera-bottom={-span} shadow-camera-near={.1} shadow-camera-far={lift + span * 2 + 12} shadow-bias={-.00015} shadow-normalBias={.009} shadow-radius={3} />
    <directionalLight position={[width + 3, 7, -4]} intensity={software ? .65 : .5} color={studioMaterialTokens.fill} />
    {!software && <>
      <pointLight position={[width * .24, 2.05, .9]} color={studioMaterialTokens.pendantWarm} intensity={brightness * 5} distance={5} decay={2} />
      <pointLight position={[width * .74, 2.05, .9]} color={studioMaterialTokens.pendantSoft} intensity={brightness * 5} distance={5} decay={2} />
    </>}
  </>;
}
