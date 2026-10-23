import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// jsdom does not implement layered CSS custom-property resolution. Materialize
// the production token declarations, so a theme test cannot accidentally use
// identical fallback colours. This is not a substitute for browser visual QA.
const source = readFileSync(
  new URL("../../design-system/v2/tokens.css", import.meta.url),
  "utf8",
);
const split = source.indexOf('[data-theme="dark"]');
assert.ok(split > 0, "dark token declarations exist");
const declarations = (text) =>
  Object.fromEntries(
    [...text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, key, value]) => [
      key,
      value.trim(),
    ]),
  );
const light = declarations(source.slice(0, split));
const dark = { ...light, ...declarations(source.slice(split)) };
export function deliveryThemeToken(theme, name) {
  const values = theme === "dark" ? dark : light;
  const resolve = (key, seen = new Set()) => {
    assert.ok(!seen.has(key), `cyclic token ${key}`);
    seen.add(key);
    const value = values[key];
    if (!value) return "";
    return value.replace(/var\((--[\w-]+)\)/g, (_, next) =>
      resolve(next, new Set(seen)),
    );
  };
  return resolve(name);
}

export function materializeDeliveryThemeTokens(env) {
  const original = globalThis.getComputedStyle;
  const materialized = (element) => {
    const actual = original(element);
    return new Proxy(actual, {
      get(target, name) {
        if (name === "getPropertyValue")
          return (token) =>
            deliveryThemeToken(
              env.document.documentElement.dataset.theme,
              token,
            ) || target.getPropertyValue(token);
        const value = Reflect.get(target, name);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  globalThis.getComputedStyle = materialized;
  return () => {
    if (globalThis.getComputedStyle === materialized)
      globalThis.getComputedStyle = original;
  };
}
