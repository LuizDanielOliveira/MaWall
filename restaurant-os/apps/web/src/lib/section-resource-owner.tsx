import { createContext, useContext, useEffect, useLayoutEffect, useMemo, type ReactNode } from "react";

export type KeptResource = {
  dispose: () => void;
  connected: () => boolean;
  setSectionActive?: (active: boolean) => void;
};

/** A resource belongs to the authorized section list, not to Activity effects. */
export function createSectionResourceManager() {
  const resources = new Map<object, { section: string; resource: KeptResource }>();
  let closed = false;
  return {
    acquire<T extends KeptResource>(section: string, key: object, create: () => T): T {
      if (closed) throw new Error("Section resource owner has been disposed.");
      const current = resources.get(key);
      if (current) {
        if (current.section !== section) throw new Error("Resource belongs to another section.");
        return current.resource as T;
      }
      const resource = create();
      resources.set(key, { section, resource });
      return resource;
    },
    release(key: object, resource: KeptResource) {
      if (resources.get(key)?.resource !== resource) return;
      resources.delete(key);
      resource.dispose();
    },
    reconcile(allowed: ReadonlySet<string>, activeSection?: string) {
      for (const [key, { section, resource }] of resources) {
        if (!allowed.has(section) || !resource.connected()) this.release(key, resource);
        else resource.setSectionActive?.(section === activeSection);
      }
    },
    dispose() {
      closed = true;
      for (const [key, { resource }] of resources) this.release(key, resource);
    },
  };
}

type Owner = { manager: ReturnType<typeof createSectionResourceManager>; allowed: ReadonlySet<string> };
const OwnerContext = createContext<Owner | null>(null);
const SectionContext = createContext<string | null>(null);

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

export function useSectionResourceOwner() {
  const owner = useContext(OwnerContext);
  const section = useContext(SectionContext);
  if (owner && section && !owner.allowed.has(section)) throw new Error("Unauthorized section resource.");
  return owner && section ? { ...owner, section } : null;
}
