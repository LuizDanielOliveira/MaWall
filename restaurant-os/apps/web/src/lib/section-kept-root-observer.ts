/** The wrapper, not the child style, remains the hidden/inaccessible boundary. */
function canRetain(frame: HTMLElement) {
  return frame.isConnected &&
    frame.dataset.sectionKept === "hidden" &&
    frame.hasAttribute("inert") &&
    frame.getAttribute("aria-hidden") === "true";
}

function rootsOf(frame: HTMLElement): HTMLElement[] {
  const ElementClass = frame.ownerDocument.defaultView?.HTMLElement;
  return ElementClass
    ? Array.from(frame.children).filter((child): child is HTMLElement => child instanceof ElementClass)
    : [];
}

/** Preserve author display values; remove only React Activity's hidden marker. */
export function retainKeptSectionRoots(frame: HTMLElement) {
  if (!canRetain(frame)) return;
  for (const child of rootsOf(frame)) {
    if (child.style.display === "none" && child.style.getPropertyPriority("display") === "important") {
      child.style.removeProperty("display");
    }
  }
}

/**
 * A hidden lazy child may commit without its SectionSwap parent committing.
 * Watch only this wrapper's direct roots, never descendants or body portals.
 * This repairs the CV retention invariant; it is not a visibility/focus guard.
 */
export function observeKeptSectionRoots(frame: HTMLElement): () => void {
  const Observer = frame.ownerDocument.defaultView?.MutationObserver;
  if (!canRetain(frame) || !Observer) return () => {};
  let alive = true;
  const observer = new Observer((records) => {
    // A queued callback must not mutate a revealed, removed or superseded frame.
    if (!alive || !canRetain(frame)) return;
    if (records.some((record) => record.type === "childList" && record.target === frame)) subscribeRoots();
    retainKeptSectionRoots(frame);
  });
  function subscribeRoots() {
    observer.disconnect();
    observer.observe(frame, { childList: true });
    for (const child of rootsOf(frame)) {
      observer.observe(child, { attributes: true, attributeFilter: ["style"] });
    }
  }
  subscribeRoots();
  retainKeptSectionRoots(frame);
  return () => {
    alive = false;
    observer.disconnect();
  };
}
