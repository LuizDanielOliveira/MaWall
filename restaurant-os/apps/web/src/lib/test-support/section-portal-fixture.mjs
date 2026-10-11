import { fileURLToPath } from "node:url";
import { loadComponent } from "./component-harness.mjs";

const sourceRoot = new URL("../../", import.meta.url);
export function sectionPortalSource(name) {
  return fileURLToPath(new URL(name, sourceRoot));
}

/**
 * The hooks module and the components that provide its context, as ONE api:
 * the components module receives this very hooks module, so both read and
 * write the same context instance (as the bundle does).
 */
function withScope(hooksFile, scopeFile, specifier) {
  const hooks = loadComponent(sectionPortalSource(hooksFile));
  return { ...hooks, ...loadComponent(sectionPortalSource(scopeFile), { [specifier]: hooks }) };
}

export function loadSectionPortalModules() {
  return {
    ...withScope("lib/section-portals.tsx", "lib/section-portal-scope.tsx", "./section-portals"),
    keep: loadComponent(sectionPortalSource("lib/section-keep-alive.js")),
  };
}

/** Resource owner hooks plus the owner/scope components, sharing one context. */
export function loadSectionResourceModules() {
  return withScope("lib/section-resource-owner.tsx", "lib/section-resource-scope.tsx", "./section-resource-owner");
}

/** Real components share one real context; only browser support detection varies. */
export function loadSectionPortalCore(supported) {
  const owner = loadSectionResourceModules();
  const portals = loadSectionPortalModules();
  const keep = portals.keep;
  const before = Object.getOwnPropertyDescriptor(globalThis, "CSS");
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: {
    supports: (property, value) => supported && property === "content-visibility" && value === "hidden",
  } });
  let swap;
  try {
    swap = loadComponent(sectionPortalSource("components/layout/SectionSwap.tsx"), {
      "../../lib/section-resource-owner": owner,
      "../../lib/section-resource-scope": owner,
      "../../lib/section-portals": portals,
      "../../lib/section-portal-scope": portals,
      "../../lib/section-keep-alive": keep,
    });
  } finally {
    if (before) Object.defineProperty(globalThis, "CSS", before);
    else delete globalThis.CSS;
  }
  return { owner, swap, keep, portals };
}
