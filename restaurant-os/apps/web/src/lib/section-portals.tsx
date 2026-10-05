import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const SectionPortalContext = createContext<HTMLElement | null>(null);

/**
 * A container belongs to one retained section, outside its Activity. React's
 * Activity traversal does not hide portals nested below a host element. Keeping
 * their target outside that traversal lets the section owner exclude all its
 * layers in the same commit, including a lazy layer mounted while hidden.
 *
 * This component MUST remain the first sibling of the Activity. Its layout
 * effects connect the container before descendant layout effects / autofocus.
 * The children render immediately into the detached container, so a suspended
 * destination still suspends the navigation rather than committing an empty page.
 */
function PortalHostLifecycle({ host, active }: { host: HTMLElement | null; active: boolean }) {
  const focusBeforeDetach = useRef<HTMLElement | null>(null);
  // Set current commit visibility before connecting/reconnecting the target.
  useLayoutEffect(() => {
    if (!host) return;
    host.dataset.sectionPortalActive = String(active);
    host.style.display = active ? "contents" : "none";
    host.toggleAttribute("inert", !active);
    if (active) host.removeAttribute("aria-hidden");
    else host.setAttribute("aria-hidden", "true");
  }, [host, active]);

  useLayoutEffect(() => {
    if (!host) return;
    document.body.appendChild(host);
    const previous = focusBeforeDetach.current;
    focusBeforeDetach.current = null;
    // StrictMode replays layout cleanup/setup without remounting the leaf's
    // intrinsic autofocus. Restore only our own still-live field when the
    // document has no competing focus. A new owner has a fresh empty ref.
    if (previous?.isConnected && host.contains(previous) &&
        host.dataset.sectionPortalActive === "true" && !host.hasAttribute("inert") &&
        document.activeElement === document.body) {
      previous.focus({ preventScroll: true });
    }
    return () => {
      const focused = document.activeElement;
      focusBeforeDetach.current = focused instanceof HTMLElement && host.contains(focused) ? focused : null;
      host.remove();
    };
  }, [host]);
  return null;
}

export function SectionPortalScope({ section, active, children }: {
  section: string;
  active: boolean;
  children: ReactNode;
}) {
  const [host] = useState(() => {
    if (typeof document === "undefined") return null;
    // Creation has no external DOM effect. An abandoned render leaves no body
    // child; only a committed owner's lifecycle attaches the detached element.
    const element = document.createElement("div");
    element.dataset.sectionPortalHost = section;
    element.dataset.sectionPortalActive = "false";
    element.style.display = "none";
    element.setAttribute("inert", "");
    element.setAttribute("aria-hidden", "true");
    return element;
  });
  return (
    <SectionPortalContext.Provider value={host}>
      <PortalHostLifecycle host={host} active={active} />
      {children}
    </SectionPortalContext.Provider>
  );
}

/** Shell and nonretained surfaces keep their body target. Server render has no target. */
export function useSectionPortalTarget(): HTMLElement | null {
  const host = useContext(SectionPortalContext);
  return host ?? (typeof document === "undefined" ? null : document.body);
}

/** A nonretained financial surface keeps its original body portals, without adding DOM. */
export function SectionPortalBodyScope({ children }: { children: ReactNode }) {
  return <SectionPortalContext.Provider value={null}>{children}</SectionPortalContext.Provider>;
}
