import { createContext, useContext } from "react";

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

/*
 * The owner and the section it scopes. Their providers (`SectionResourceOwner`,
 * `SectionResourceScope`) live in `section-resource-scope.tsx`: a module that
 * exports components exports only components (Fast Refresh), so the contexts
 * and the hook that reads them stay here, shared by both.
 */
export type SectionResourceOwnerValue = {
  manager: ReturnType<typeof createSectionResourceManager>;
  allowed: ReadonlySet<string>;
};
export const OwnerContext = createContext<SectionResourceOwnerValue | null>(null);
export const SectionContext = createContext<string | null>(null);

export function useSectionResourceOwner() {
  const owner = useContext(OwnerContext);
  const section = useContext(SectionContext);
  if (owner && section && !owner.allowed.has(section)) throw new Error("Unauthorized section resource.");
  return owner && section ? { ...owner, section } : null;
}
