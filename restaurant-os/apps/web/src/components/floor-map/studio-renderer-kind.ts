import type { StudioSVGRenderer } from './studio-renderer';

export function isStudioSVGRenderer(renderer: unknown): renderer is StudioSVGRenderer {
  return typeof renderer === 'object' && renderer !== null &&
    'isStudioSVGRenderer' in renderer && renderer.isStudioSVGRenderer === true;
}
