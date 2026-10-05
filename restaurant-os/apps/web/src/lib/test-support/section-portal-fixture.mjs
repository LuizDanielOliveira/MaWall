import { fileURLToPath } from "node:url";
import { loadComponent } from "./component-harness.mjs";

const sourceRoot = new URL("../../", import.meta.url);
export function sectionPortalSource(name) {
  return fileURLToPath(new URL(name, sourceRoot));
}

export function loadSectionPortalModules() {
  return {
    ...loadComponent(sectionPortalSource("lib/section-portals.tsx")),
    keep: loadComponent(sectionPortalSource("lib/section-keep-alive.js")),
  };
}

/** Real components share one real context; only browser support detection varies. */
export function loadSectionPortalCore(supported) {
  const owner = loadComponent(sectionPortalSource("lib/section-resource-owner.tsx"));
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
      "../../lib/section-portals": portals,
      "../../lib/section-keep-alive": keep,
    });
  } finally {
    if (before) Object.defineProperty(globalThis, "CSS", before);
    else delete globalThis.CSS;
  }
  return { owner, swap, keep, portals };
}
