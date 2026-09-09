import studioMaterialTokens from './studio-materials/material-lighting.json';
import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { ACESFilmicToneMapping, Object3D, PCFShadowMap, PMREMGenerator } from 'three';
import { isStudioSVGRenderer } from './studio-renderer-kind';
import { createStudioReflectionEnvironment } from './studio-reflection-environment';
import { studioTheme, type StudioTheme } from './studio-theme';

/** As miniaturas do catalogo sao foto de produto: ficam sempre no salao de dia. */
const CATALOG_THEME = studioTheme('light');

export function StudioMaterialLighting({ theme = CATALOG_THEME }: { theme?: StudioTheme } = {}) {
  const { gl, scene, invalidate } = useThree();
  useEffect(() => {
    if (isStudioSVGRenderer(gl)) return;
    const source = createStudioReflectionEnvironment(), generator = new PMREMGenerator(gl);
    const environment = generator.fromScene(source.scene, .035);
    const previous = scene.environment, intensity = scene.environmentIntensity;
    const mapping = gl.toneMapping, exposure = gl.toneMappingExposure, shadowType = gl.shadowMap.type;
    scene.environment = environment.texture; scene.environmentIntensity = theme.environmentIntensity;
    gl.toneMapping = ACESFilmicToneMapping; gl.toneMappingExposure = theme.exposure;
    // three 0.184 removeu o PCFSoftShadowMap: WebGLShadowMap.render() avisa e
    // rebaixa para PCFShadowMap TODO frame. Como o configure() do fiber e um
    // layout effect sem lista de dependencias, ele reescreve o tipo pedido a
    // cada render do <Canvas>; oldType !== type liga needsUpdate e o mapa de
    // 2048x2048 e redesenhado inteiro, anulando o StudioShadowCache. Pedir o
    // tipo que o three de fato usa fecha o laco: os dois lados concordam.
    gl.shadowMap.type = PCFShadowMap;
    source.dispose(); generator.dispose(); invalidate();
    return () => {
      scene.environment = previous; scene.environmentIntensity = intensity;
      gl.toneMapping = mapping; gl.toneMappingExposure = exposure; gl.shadowMap.type = shadowType;
      environment.dispose();
    };
    // O tema entra aqui, e nao num renderer novo: trocar claro/escuro repete
    // este efeito (reflexo e exposicao) e nada mais. O contexto WebGL, as
    // texturas e a arvore da cena continuam de pe.
  }, [gl, scene, invalidate, theme.environmentIntensity, theme.exposure]);
  return null;
}

/** Shadow texels track the room, instead of wasting resolution outside its floor. */
export function StudioSceneLighting({ width, depth, brightness, theme = CATALOG_THEME }: { width: number; depth: number; brightness: number; theme?: StudioTheme }) {
  const gl = useThree(state => state.gl), software = isStudioSVGRenderer(gl);
  const target = useMemo(() => { const object = new Object3D(); object.position.set(width / 2, 0, depth / 2); return object; }, [width, depth]);
  const span = Math.max(width, depth) * .72 + 2, lift = Math.max(12, span * 1.35);
  // A CONTAGEM DE LUZES E A MESMA NOS DOIS TEMAS, de proposito: mudar quantas
  // luzes existem recompila todo material da cena. O tema so mexe na potencia.
  return <>
    <ambientLight intensity={brightness * theme.ambient * (software ? .5 : .15)} color={studioMaterialTokens.ambient} />
    <hemisphereLight args={[studioMaterialTokens.sky, studioMaterialTokens.ground, brightness * theme.hemisphere * (software ? 1 : .45)]} />
    <primitive object={target} />
    <directionalLight position={[width / 2 - 5, lift, depth / 2 + 6]} target={target} intensity={brightness * theme.key * (software ? 2.05 : 2.5)} color={studioMaterialTokens.key} castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-span} shadow-camera-right={span} shadow-camera-top={span} shadow-camera-bottom={-span} shadow-camera-near={.1} shadow-camera-far={lift + span * 2 + 12} shadow-bias={-.00015} shadow-normalBias={.009} shadow-radius={3} />
    <directionalLight position={[width + 3, 7, -4]} intensity={theme.fill * (software ? .65 : .5)} color={studioMaterialTokens.fill} />
    {!software && <>
      <pointLight position={[width * .24, 2.05, .9]} color={studioMaterialTokens.pendantWarm} intensity={brightness * theme.pendant * 5} distance={theme.pendantDistance} decay={2} />
      <pointLight position={[width * .74, 2.05, .9]} color={studioMaterialTokens.pendantSoft} intensity={brightness * theme.pendant * 5} distance={theme.pendantDistance} decay={2} />
    </>}
  </>;
}
