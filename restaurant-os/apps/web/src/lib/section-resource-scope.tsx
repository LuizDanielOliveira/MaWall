import { useEffect, useLayoutEffect, useMemo, type ReactNode } from "react";
import { createSectionResourceManager, OwnerContext, SectionContext } from "./section-resource-owner";

export function SectionResourceOwner({ sections, activeSection, children }: {
  sections: readonly string[]; activeSection: string; children: ReactNode;
}) {
  const manager = useMemo(createSectionResourceManager, []);
  const signature = sections.join("\0");
  const allowed = useMemo(() => new Set(signature ? signature.split("\0") : []), [signature]);
  const owner = useMemo(() => ({ manager, allowed }), [manager, allowed]);
  // Child layout setup has already acquired its authorized resources. Removal
  // of a hidden section still disposes it although its effects are disconnected.
  useLayoutEffect(() => manager.reconcile(allowed, activeSection));
  useEffect(() => {
    // StrictMode disconnect/reconnect in the same turn must not destroy a root.
    const lifetime = {};
    ownerLifetimes.set(manager, lifetime);
    return () => {
      queueMicrotask(() => {
        if (ownerLifetimes.get(manager) === lifetime) {
          ownerLifetimes.delete(manager);
          manager.dispose();
        }
      });
    };
  }, [manager]);
  return <OwnerContext.Provider value={owner}>{children}</OwnerContext.Provider>;
}
const ownerLifetimes = new WeakMap<object, object>();

export function SectionResourceScope({ section, children }: { section: string; children: ReactNode }) {
  return <SectionContext.Provider value={section}>{children}</SectionContext.Provider>;
}
