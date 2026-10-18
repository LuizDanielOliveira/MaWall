import { ShaderChunk, type Material } from 'three';

/**
 * ROUGHNESS AND METALNESS PER VERTEX, LIKE COLOUR ALREADY IS.
 *
 * A batch of static furniture is one draw per material. Colour is baked into
 * vertices, but roughness and metalness stayed uniforms, so pieces that only
 * differed in those two numbers (a chrome leg and a brass leg, two lacquers)
 * still split the batch: a bistro table with its chairs came to ~21 draws.
 * The two numbers now travel in one vec2 attribute and the shader reads them
 * where Three reads the uniforms. The replaced statements are the first lines
 * of Three's roughness/metalness map chunks, so a map would still multiply.
 * Same pixels: the showroom render before and after differs by at most 1/255.
 */
export const STUDIO_SURFACE_ATTRIBUTE = 'studioSurface';

export const studioVertexSurface: Material['onBeforeCompile'] = shader => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\nattribute vec2 ${STUDIO_SURFACE_ATTRIBUTE};\nvarying vec2 vStudioSurface;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\nvStudioSurface = ${STUDIO_SURFACE_ATTRIBUTE};`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vStudioSurface;')
    .replace('#include <roughnessmap_fragment>', ShaderChunk.roughnessmap_fragment.replace('float roughnessFactor = roughness;', 'float roughnessFactor = vStudioSurface.x;'))
    .replace('#include <metalnessmap_fragment>', ShaderChunk.metalnessmap_fragment.replace('float metalnessFactor = metalness;', 'float metalnessFactor = vStudioSurface.y;'));
};

/** Programs with the hook must never be shared with plain standard materials. */
export const studioVertexSurfaceKey = () => 'mawall-vertex-surface-v1';
