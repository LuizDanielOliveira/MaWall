/** Self-contained: the same implementation is serialized into Chromium by CDP. */
export function createBrowserColorTools(resolveColor) {
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const numeric = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?%?$/i;
  function channel(value, scale) {
    if (!numeric.test(value)) return null;
    const number = Number.parseFloat(value);
    if (!Number.isFinite(number)) return null;
    return clamp(value.endsWith('%') ? number / 100 : number / scale);
  }
  function parseColor(value) {
    const input = value.trim().toLowerCase();
    if (input === 'transparent') return { red: 0, green: 0, blue: 0, alpha: 0 };
    const srgb = /^color\(srgb\s+(.+)\)$/.exec(input);
    const rgb = /^rgba?\((.+)\)$/.exec(input);
    if (!srgb && !rgb) return resolveColor?.(input) ?? null;
    const body = (srgb ?? rgb)[1];
    const pieces = body.split('/');
    if (pieces.length > 2) return null;
    const channels = pieces[0].trim().split(/\s*,\s*|\s+/);
    let alpha = pieces[1]?.trim();
    if (!srgb && channels.length === 4 && pieces.length === 1) alpha = channels.pop();
    if (channels.length !== 3) return null;
    const values = channels.map((value) => channel(value, srgb ? 1 : 255));
    const opacity = alpha === undefined ? 1 : channel(alpha, 1);
    if (values.some((value) => value === null) || opacity === null) return null;
    return { red: values[0] * 255, green: values[1] * 255, blue: values[2] * 255, alpha: opacity };
  }
  function composite(top, bottom) {
    const alpha = top.alpha + bottom.alpha * (1 - top.alpha);
    if (alpha === 0) return { red: 0, green: 0, blue: 0, alpha: 0 };
    const blend = (key) => (top[key] * top.alpha + bottom[key] * bottom.alpha * (1 - top.alpha)) / alpha;
    return { red: blend('red'), green: blend('green'), blue: blend('blue'), alpha };
  }
  return { parseColor, composite };
}
