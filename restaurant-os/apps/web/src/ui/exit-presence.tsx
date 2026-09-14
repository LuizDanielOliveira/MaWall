import { Component, type ReactNode, type RefObject } from "react";
import {
  FLIP_CAP,
  cancelFlipElement,
  flipMotionAllowed,
  reserveExitMotion,
  trackFlipAnimation,
} from "./flip";
import { playOperationalChange } from "./operational-motion";

export type ExitPresenceState = { revision: string; completed?: boolean };
export type ExitPresenceEntities = ReadonlyMap<string, ExitPresenceState>;

type Props = {
  rootRef: RefObject<HTMLElement | null>;
  attributes: readonly string[];
  entities: ExitPresenceEntities;
  layoutKey: string;
  settled: boolean;
  children: ReactNode;
};

type Copy = {
  id: string;
  copy: HTMLElement;
  rect: DOMRect;
  clip: { left: number; top: number; right: number; bottom: number };
  completed: boolean;
};
type Snapshot = { root: HTMLElement; host: HTMLElement; copies: Copy[] };

export const EXIT_PRESENCE_DURATION = 360;
// Freeze only the departing visual, while it still has its original ancestors.
// This preserves Foco container typography and theme when its view is replaced
// by the empty state, without retaining a live React card or its handlers.
const PAINT_PROPERTIES = [
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "z-index",
  "box-sizing",
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "padding",
  "margin",
  "border",
  "border-radius",
  "background-color",
  "background-image",
  "background-position",
  "background-size",
  "background-repeat",
  "box-shadow",
  "opacity",
  "filter",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-variant-numeric",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-transform",
  "text-decoration",
  "text-overflow",
  "white-space",
  "word-break",
  "overflow-wrap",
  "overflow",
  "gap",
  "flex",
  "flex-direction",
  "flex-wrap",
  "order",
  "align-items",
  "align-content",
  "align-self",
  "justify-content",
  "justify-self",
  "grid-template-columns",
  "grid-template-rows",
  "grid-column",
  "grid-row",
  "object-fit",
  "fill",
  "stroke",
  "stroke-width",
  "vertical-align",
  "list-style",
] as const;

function elements(
  root: HTMLElement,
  attributes: readonly string[],
): Map<string, HTMLElement> {
  const nodes = new Map<string, HTMLElement>();
  for (const element of root.querySelectorAll<HTMLElement>(
    attributes.map((a) => `[${a}]`).join(","),
  )) {
    if (element.closest("[data-operation-exit]")) continue;
    const id = attributes.map((a) => element.getAttribute(a)).find(Boolean);
    if (id && !nodes.has(id)) nodes.set(id, element);
  }
  return nodes;
}

function visibleClip(element: HTMLElement, root: HTMLElement) {
  const view = root.ownerDocument.defaultView!;
  const clip = {
    left: 0,
    top: 0,
    right: view.innerWidth,
    bottom: view.innerHeight,
  };
  for (
    let node: HTMLElement | null = element.parentElement;
    node;
    node = node.parentElement
  ) {
    const style = view.getComputedStyle(node),
      rect = node.getBoundingClientRect();
    if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) {
      clip.left = Math.max(clip.left, rect.left);
      clip.right = Math.min(clip.right, rect.right);
    }
    if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
      clip.top = Math.max(clip.top, rect.top);
      clip.bottom = Math.min(clip.bottom, rect.bottom);
    }
  }
  return clip;
}

function paintCopy(element: HTMLElement): HTMLElement {
  const copy = element.cloneNode(true) as HTMLElement;
  const originals = [element, ...element.querySelectorAll<HTMLElement>("*")];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
  const view = element.ownerDocument.defaultView!;
  originals.forEach((original, index) => {
    const target = copies[index],
      style = view.getComputedStyle(original);
    if (!target?.style) return;
    for (const property of PAINT_PROPERTIES) {
      const value = style.getPropertyValue(property);
      if (value) target.style.setProperty(property, value);
    }
    target.style.animation = "none";
    target.style.transition = "none";
    for (const attribute of [...target.attributes]) {
      if (
        attribute.name === "id" ||
        attribute.name.startsWith("data-") ||
        [
          "autofocus",
          "name",
          "for",
          "href",
          "role",
          "aria-live",
          "aria-controls",
          "aria-describedby",
          "aria-labelledby",
        ].includes(attribute.name)
      )
        target.removeAttribute(attribute.name);
    }
    target.classList.remove("is-recent", "is-just-late");
    target.tabIndex = -1;
    if ("disabled" in target) (target as HTMLButtonElement).disabled = true;
  });
  copy.classList.add("operation-exit-copy");
  copy.dataset.operationExit = "";
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  return copy;
}

/**
 * Capture before React removes the DOM. A layout effect is already too late
 * for the last ticket, because its entire view becomes the empty state.
 * No extra wrapper participates in layout, and no request waits for motion.
 */
export class ExitPresence extends Component<
  Props,
  Record<string, never>,
  Snapshot | null
> {
  private stops = new Set<() => void>();
  private departures = new Map<string, () => void>();
  private watched: Window | null = null;
  private owner: HTMLElement | null = null;

  private unwatch = () => {
    this.watched?.removeEventListener("scroll", this.stopAll, true);
    this.watched?.removeEventListener("resize", this.stopAll);
    this.watched?.removeEventListener("pointerdown", this.stopAll, true);
    this.watched?.removeEventListener("keydown", this.stopAll, true);
    this.watched = null;
  };

  private stopAll = () => {
    for (const stop of [...this.stops]) stop();
    this.stops.clear();
    this.departures.clear();
    this.unwatch();
    if (this.owner) reserveExitMotion(this.owner, 0);
  };

  getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
    const root = previous.rootRef.current;
    if (root) reserveExitMotion(root, 0);
    if (
      !root?.isConnected ||
      !root.parentElement ||
      !previous.settled ||
      !this.props.settled ||
      previous.layoutKey !== this.props.layoutKey ||
      !flipMotionAllowed(root.ownerDocument)
    )
      return null;
    const changed = new Set(
      [...previous.entities]
        .filter(
          ([id, state]) =>
            this.props.entities.get(id)?.revision !== state.revision,
        )
        .map(([id]) => id),
    );
    if (!changed.size) return null;
    this.stopAll();
    const copies: Copy[] = [],
      selected: HTMLElement[] = [];
    for (const [id, element] of elements(root, this.props.attributes)) {
      if (copies.length >= FLIP_CAP) break;
      if (
        !changed.has(id) ||
        selected.some((parent) => parent.contains(element))
      )
        continue;
      for (
        let moving: HTMLElement | null = element;
        moving && root.contains(moving);
        moving = moving.parentElement
      )
        cancelFlipElement(moving);
      const rect = element.getBoundingClientRect(),
        clip = visibleClip(element, root);
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        rect.right <= clip.left ||
        rect.left >= clip.right ||
        rect.bottom <= clip.top ||
        rect.top >= clip.bottom
      )
        continue;
      const style = root.ownerDocument.defaultView!.getComputedStyle(element);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        (style.opacity !== "" && Number(style.opacity) === 0)
      )
        continue;
      copies.push({
        id,
        copy: paintCopy(element),
        rect,
        clip,
        completed:
          !previous.entities.get(id)?.completed &&
          Boolean(this.props.entities.get(id)?.completed),
      });
      selected.push(element);
    }
    if (!copies.length) return null;
    this.owner = root;
    // The next DOM, available to descendant layout effects, decides which
    // candidates actually departed. A retained status/group change must not
    // take all eight slots away from the FLIP that moves those same rows.
    reserveExitMotion(root, () => {
      const current = elements(root, this.props.attributes);
      return copies.filter(entry => entry.completed || !current.has(entry.id)).length;
    });
    return { root, host: root.parentElement, copies };
  }

  componentDidUpdate(
    previous: Props,
    _state: Record<string, never>,
    snapshot: Snapshot | null,
  ) {
    if (previous.layoutKey !== this.props.layoutKey || !this.props.settled)
      this.stopAll();
    if (!snapshot && !this.departures.size) return;
    const root = this.props.rootRef.current;
    const current = root
      ? elements(root, this.props.attributes)
      : new Map<string, HTMLElement>();
    // An authoritative reappearance/undo must never coexist with its old copy.
    for (const [id, stop] of this.departures) if (current.has(id)) stop();
    if (
      !snapshot ||
      !snapshot.host.isConnected ||
      !flipMotionAllowed(snapshot.host.ownerDocument)
    )
      return;
    if (root && root !== snapshot.root) {
      this.stopAll();
      return;
    }
    for (const entry of snapshot.copies) {
      const present = current.get(entry.id);
      if (present) {
        if (entry.completed) {
          const stop = playOperationalChange(present, {
            preserveTransform: true,
            onRelease: () => {
              this.stops.delete(stop);
              if (!this.stops.size) this.unwatch();
            },
          });
          if (present.hasAttribute("data-operational-change")) this.stops.add(stop);
        }
        continue;
      }
      this.playExit(snapshot, entry);
    }
    if (this.stops.size) {
      this.watched = snapshot.host.ownerDocument.defaultView;
      this.watched?.addEventListener("scroll", this.stopAll, true);
      this.watched?.addEventListener("resize", this.stopAll);
      // A page turn can be local state in a descendant view: this owner does
      // not necessarily re-render. End its old visual before the new gesture.
      this.watched?.addEventListener("pointerdown", this.stopAll, true);
      this.watched?.addEventListener("keydown", this.stopAll, true);
    }
  }

  private playExit(snapshot: Snapshot, entry: Copy) {
    const { host } = snapshot,
      { copy, rect, clip } = entry;
    const doc = host.ownerDocument,
      view = doc.defaultView!;
    const layer = doc.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    layer.setAttribute("inert", "");
    layer.dataset.operationExit = "";
    Object.assign(layer.style, {
      position: "fixed",
      inset: "0",
      pointerEvents: "none",
      zIndex: "3",
      overflow: "visible",
    });
    host.appendChild(layer);
    const origin = layer.getBoundingClientRect();
    layer.style.clipPath = `inset(${Math.max(0, clip.top - origin.top)}px ${Math.max(0, origin.right - clip.right)}px ${Math.max(0, origin.bottom - clip.bottom)}px ${Math.max(0, clip.left - origin.left)}px)`;
    Object.assign(copy.style, {
      position: "absolute",
      left: `${rect.left - origin.left}px`,
      top: `${rect.top - origin.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      minWidth: "0",
      maxWidth: "none",
      minHeight: "0",
      maxHeight: "none",
      margin: "0",
      pointerEvents: "none",
      transformOrigin: "center",
      transform: "none",
    });
    layer.appendChild(copy);
    let animation: Animation;
    try {
      animation = copy.animate(
        [
          { opacity: 1, transform: "none", offset: 0 },
          {
            opacity: 0.9,
            transform: "translateX(8px) scale(0.995)",
            offset: 0.35,
          },
          { opacity: 0, transform: "translateX(24px) scale(0.98)", offset: 1 },
        ],
        {
          duration: EXIT_PRESENCE_DURATION,
          easing: "cubic-bezier(0.4, 0, 1, 1)",
          fill: "forwards",
        },
      );
    } catch {
      layer.remove();
      return;
    }
    // The owner controls lifetime. A descendant useFlip may cancel its own
    // surface later in this same commit; it must not erase this new exit.
    const stop = trackFlipAnimation(layer, copy, animation, () => {
      view.clearTimeout(timeout);
      layer.remove();
      this.stops.delete(stop);
      this.departures.delete(entry.id);
      if (!this.stops.size) this.unwatch();
    });
    this.stops.add(stop);
    this.departures.set(entry.id, stop);
    const timeout = view.setTimeout(stop, EXIT_PRESENCE_DURATION + 120);
  }

  componentWillUnmount() {
    this.stopAll();
  }
  render() {
    return this.props.children;
  }
}
