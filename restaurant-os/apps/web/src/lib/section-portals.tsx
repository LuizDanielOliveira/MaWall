import { createContext, useContext } from "react";

/**
 * The retained section's portal target. Its owners (`SectionPortalScope`,
 * `SectionPortalBodyScope`) live in `section-portal-scope.tsx`: a module that
 * exports components exports only components (Fast Refresh), so the context
 * and the hook that reads it stay here, shared by both.
 */
export const SectionPortalContext = createContext<HTMLElement | null>(null);

/** Shell and nonretained surfaces keep their body target. Server render has no target. */
export function useSectionPortalTarget(): HTMLElement | null {
  const host = useContext(SectionPortalContext);
  return host ?? (typeof document === "undefined" ? null : document.body);
}
