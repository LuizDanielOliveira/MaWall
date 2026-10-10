/**
 * Main-thread side of the live motion: mounted once, one <svg data-k> per film
 * layer (all the same size, stacked in drawing order), and per frame only the
 * operations the worker computed (motion-frames.js documents the format).
 * Nothing here draws: applying a frame is a handful of setAttribute calls and,
 * when something appears, parsing only what appeared.
 *
 * Why one <svg> per layer instead of a <g>: inside one <svg> Blink repaints the
 * whole tree when any element changes (SVG children get no paint layer). Each
 * positioned <svg> is its own paint layer, and an unchanged one is reused whole.
 *
 * Why a shadow root: every changed attribute restyles its element, and in the
 * document that matches it against the app's whole global stylesheet (universal
 * rules cost ~14 us per element). In the shadow root only the one-rule sheet
 * below applies, and the clip url(#id) references resolve inside it. WebKit has
 * had bugs exactly there, so a probe (shadowClipsResolve) checks once per page;
 * without proof the layers live directly on the host (same drawing, slightly
 * dearer styling). scripts/bench-login-motion.mjs measures all of this.
 *
 * Why the HTML sinks below carry a Semgrep suppression
 * (mawall.web.no-untrusted-html-sinks, line by line, approved by the owner on
 * 2026-10-10): every string that reaches innerHTML, outerHTML or
 * insertAdjacentHTML here is SVG this bundle's own film drew inside the worker
 * (film.js and the art modules it imports statically, pure functions of the
 * frame number), plus one literal for the probe. The worker receives only the
 * start frame; no request, storage, URL or user input reaches these lines.
 * Markup from anywhere else must not go through them.
 */
export type MotionOps = ReadonlyArray<string | number>;

const SVG_NS = "http://www.w3.org/2000/svg";
/** The only stylesheet the layers see: every root fills the host, stacked in order. */
const LAYER_STYLE =
  "svg{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;contain:strict}";
const OP_SET = 0;
const OP_DEL = 1;
const OP_HTML = 2;
const OP_REPLACE = 3;
const OP_INSERT = 4;
const OP_REMOVE = 5;
const OP_WRAP = 6;
const OP_UNWRAP = 7;
const OP_WRAPN = 8;

let shadowClips: boolean | undefined;
/** Animation frames the opening mount waits for a conclusive probe (~0.5 s). */
const PROBE_FRAMES = 30;

/**
 * Whether SVG url(#id) references resolve inside a shadow root in this browser:
 * true, false, or null when this moment cannot tell (the panel hidden or covered,
 * a view transition blocking hit tests). One hit test on a throwaway host: a rect
 * clipped to its left half must be hit on the left and not on the right. Nothing
 * is painted (the probe lives for one synchronous task); verdicts are cached.
 * Without hit testing at all (jsdom) the answer is a plain no.
 */
export function shadowClipsResolve(host: Element): boolean | null {
  if (shadowClips !== undefined) return shadowClips;
  const probe = host.ownerDocument.createElement("div");
  host.append(probe);
  try {
    const root = probe.attachShadow({ mode: "open" });
    if (typeof root.elementFromPoint !== "function") return false;
    // nosemgrep: mawall.web.no-untrusted-html-sinks
    root.innerHTML =
      '<svg viewBox="0 0 20 20" style="position:fixed;left:0;top:0;width:20px;height:20px;pointer-events:auto;z-index:2147483647"><clipPath id="lm-probe"><rect width="10" height="20"/></clipPath><rect width="20" height="20" clip-path="url(#lm-probe)"/></svg>';
    const box = (root.firstElementChild as Element).getBoundingClientRect();
    const left = root.elementFromPoint(box.left + 5, box.top + 10);
    if (left?.localName !== "rect") return null;
    const right = root.elementFromPoint(box.left + 15, box.top + 10);
    return (shadowClips = right?.localName !== "rect");
  } catch {
    return false;
  } finally {
    probe.remove();
  }
}

/** Length of the operation starting at `index` (see motion-frames.js). */
function opLength(ops: MotionOps, index: number): number {
  switch (ops[index + 1]) {
    case OP_SET:
    case OP_INSERT:
      return 5;
    case OP_UNWRAP:
      return 3;
    case OP_WRAP:
      return 5 + (ops[index + 4] as number) * 2;
    case OP_WRAPN:
      return 6 + (ops[index + 5] as number) * 2;
    default:
      return 4;
  }
}

export class BrandMotionPlayer {
  readonly total: number;
  private groups: SVGSVGElement[] = [];
  private readonly patches: Array<MotionOps | undefined>;
  /** Resolved nodes per layer and path; a structural operation drops its layer's map. */
  private readonly nodes: Array<Map<string, Element> | undefined>;
  private keyframe: readonly string[] | null = null;
  /** Markup of the next frame, parsed ahead of its animation frame (prepareNext). */
  private prepared: {
    frame: number;
    fragments: Map<number, DocumentFragment>;
  } | null = null;
  private mounted = 0;
  private shown: number;
  /** Where the layers live: the host's shadow root, or the host itself (set by the first mountStep). */
  root: ShadowRoot | Element | null = null;
  private probes = 0;

  /**
   * `isolate`: true or false forces where the layers live; undefined lets the
   * first mount steps ask shadowClipsResolve().
   */
  constructor(
    readonly host: Element,
    private readonly keys: readonly string[],
    start: number,
    total: number,
    private readonly viewBox = "0 0 1440 1440",
    isolate?: boolean,
  ) {
    this.total = total;
    this.shown = start;
    this.patches = new Array<MotionOps | undefined>(total);
    this.nodes = new Array<Map<string, Element> | undefined>(keys.length);
    if (isolate !== undefined) this.createLayers(isolate);
  }

  private createLayers(isolate: boolean) {
    const { host, viewBox } = this;
    const page = host.ownerDocument;
    let root: ShadowRoot | Element = host;
    if (isolate) {
      root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
      const style = page.createElement("style");
      style.textContent = LAYER_STYLE;
      root.replaceChildren(style);
    } else host.replaceChildren();
    this.root = root;
    this.groups = this.keys.map((key) => {
      const layer = page.createElementNS(SVG_NS, "svg");
      layer.setAttribute("viewBox", viewBox);
      layer.setAttribute("data-k", key);
      if (!isolate)
        layer.style.cssText =
          "position:absolute;inset:0;width:100%;height:100%;overflow:hidden;contain:strict";
      root.append(layer);
      return layer;
    });
  }

  /** The frame on screen (0..total-1). */
  get frame(): number {
    return this.shown;
  }

  /** Layers of the opening frame, mounted in slices by mountStep(). */
  setKeyframe(layers: readonly string[]) {
    this.keyframe = layers;
    this.mounted = 0;
  }

  /**
   * Mounts keyframe layers until `maxChars` of markup were parsed in this call
   * (at least one layer). Returns true once every layer is in the DOM.
   */
  mountStep(maxChars: number): boolean {
    const layers = this.keyframe;
    if (!layers) return false;
    if (!this.root) {
      const verdict = shadowClipsResolve(this.host);
      // a moment that cannot tell (e.g. the login's entry transition) is waited out
      if (verdict === null && ++this.probes < PROBE_FRAMES) return false;
      this.createLayers(verdict === true);
    }
    let budget = maxChars;
    while (this.mounted < layers.length) {
      const html = layers[this.mounted];
      if (html.length > budget && budget < maxChars) break;
      // nosemgrep: mawall.web.no-untrusted-html-sinks
      this.groups[this.mounted].innerHTML = html;
      this.nodes[this.mounted] = undefined;
      budget -= html.length;
      this.mounted += 1;
    }
    if (this.mounted < layers.length) return false;
    this.keyframe = null;
    return true;
  }

  /** Stores the operations INTO frames first, first+1, … (mod total). */
  addPatches(first: number, list: readonly MotionOps[]) {
    list.forEach((ops, index) => {
      this.patches[(first + index) % this.total] = ops;
    });
  }

  /** Whether every frame's operations arrived (the full loop can play). */
  get complete(): boolean {
    for (let index = 0; index < this.total; index += 1)
      if (!this.patches[index]) return false;
    return true;
  }

  /**
   * Moves up to `count` frames forward inside this task; the browser paints only
   * the last one. Several frames are composed: within a layer, attribute writes
   * keep only their last value, and a structural operation first flushes that
   * layer's pending writes (its paths are the DOM's at that point), so the result
   * equals applying every frame in order. Stops early when the worker has not
   * delivered a frame yet. Returns frames advanced.
   */
  advance(count: number): number {
    const frames: MotionOps[] = [];
    let at = this.shown;
    while (frames.length < count) {
      const next = (at + 1) % this.total;
      const ops = this.patches[next];
      if (!ops) break;
      frames.push(ops);
      at = next;
    }
    if (!frames.length) return 0;
    const first = (this.shown + 1) % this.total;
    const ready = this.prepared?.frame === first ? this.prepared.fragments : undefined;
    this.prepared = null;
    if (frames.length === 1) this.apply(frames[0], ready);
    else this.applyComposed(frames, ready);
    this.shown = at;
    return frames.length;
  }

  private applyComposed(
    frames: readonly MotionOps[],
    ready?: Map<number, DocumentFragment>,
  ) {
    const pending = new Map<string, [number, string, string, string]>();
    const flush = (layer?: number) => {
      for (const [key, [owner, path, name, value]] of pending) {
        if (layer !== undefined && owner !== layer) continue;
        this.resolve(owner, path).setAttribute(name, value);
        pending.delete(key);
      }
    };
    frames.forEach((ops, frame) => {
      for (let index = 0; index < ops.length; ) {
        const layer = ops[index] as number;
        if (ops[index + 1] === OP_SET) {
          const path = ops[index + 2] as string;
          const name = ops[index + 3] as string;
          pending.set(`${layer} ${path} ${name}`, [
            layer,
            path,
            name,
            ops[index + 4] as string,
          ]);
          index += 5;
          continue;
        }
        flush(layer);
        index = this.applyOp(ops, index, frame === 0 ? ready : undefined);
      }
    });
    flush();
  }

  /**
   * Parses the markup the NEXT frame inserts, outside its animation frame (the
   * login calls this from the timer that arms that frame), so the frame itself
   * only moves ready nodes in. Nothing to do when it only sets attributes.
   */
  prepareNext() {
    const frame = (this.shown + 1) % this.total;
    const ops = this.patches[frame];
    if (!ops || this.prepared?.frame === frame) return;
    this.prepared = null;
    let fragments: Map<number, DocumentFragment> | undefined;
    for (let index = 0; index < ops.length; index += opLength(ops, index)) {
      const code = ops[index + 1];
      const html =
        code === OP_HTML || code === OP_REPLACE
          ? ops[index + 3]
          : code === OP_INSERT
            ? ops[index + 4]
            : null;
      if (typeof html !== "string") continue;
      const range = this.host.ownerDocument.createRange();
      range.selectNodeContents(this.groups[ops[index] as number]);
      (fragments ??= new Map()).set(index, range.createContextualFragment(html));
    }
    if (fragments) this.prepared = { frame, fragments };
  }

  /** Applies one frame's operations (see motion-frames.js for the format). */
  apply(ops: MotionOps, ready?: Map<number, DocumentFragment>) {
    for (let index = 0; index < ops.length; )
      index = this.applyOp(ops, index, ready);
  }

  /** Applies the operation at `start`; returns where the next one begins. */
  private applyOp(
    ops: MotionOps,
    start: number,
    ready?: Map<number, DocumentFragment>,
  ): number {
    let index = start;
    {
      const layer = ops[index] as number;
      const code = ops[index + 1] as number;
      const path = ops[index + 2] as string;
      const node = this.resolve(layer, path);
      // Anything but an attribute moves nodes: later paths in this layer resolve anew.
      if (code !== OP_SET && code !== OP_DEL) this.nodes[layer] = undefined;
      switch (code) {
        case OP_SET:
          node.setAttribute(ops[index + 3] as string, ops[index + 4] as string);
          index += 5;
          break;
        case OP_DEL:
          node.removeAttribute(ops[index + 3] as string);
          index += 4;
          break;
        case OP_HTML: {
          const fragment = ready?.get(index);
          if (fragment) node.replaceChildren(fragment);
          // nosemgrep: mawall.web.no-untrusted-html-sinks
          else node.innerHTML = ops[index + 3] as string;
          index += 4;
          break;
        }
        case OP_REPLACE: {
          const fragment = ready?.get(index);
          if (fragment) node.replaceWith(fragment);
          // nosemgrep: mawall.web.no-untrusted-html-sinks
          else node.outerHTML = ops[index + 3] as string;
          index += 4;
          break;
        }
        case OP_INSERT: {
          const before = node.children[ops[index + 3] as number];
          const fragment = ready?.get(index);
          if (fragment) {
            if (before) before.before(fragment);
            else node.append(fragment);
          } else if (before)
            // nosemgrep: mawall.web.no-untrusted-html-sinks
            before.insertAdjacentHTML("beforebegin", ops[index + 4] as string);
          // nosemgrep: mawall.web.no-untrusted-html-sinks
          else node.insertAdjacentHTML("beforeend", ops[index + 4] as string);
          index += 5;
          break;
        }
        case OP_REMOVE: {
          let current: Element | null = node;
          for (let left = ops[index + 3] as number; left > 0 && current; left -= 1) {
            const next: Element | null = current.nextElementSibling;
            current.remove();
            current = next;
          }
          index += 4;
          break;
        }
        case OP_WRAP: {
          const wrapper = node.ownerDocument.createElementNS(
            SVG_NS,
            ops[index + 3] as string,
          );
          const pairs = ops[index + 4] as number;
          for (let pair = 0; pair < pairs; pair += 1)
            wrapper.setAttribute(
              ops[index + 5 + pair * 2] as string,
              ops[index + 6 + pair * 2] as string,
            );
          node.replaceWith(wrapper);
          wrapper.append(node);
          index += 5 + pairs * 2;
          break;
        }
        case OP_UNWRAP:
          node.replaceWith(...Array.from(node.childNodes));
          index += 3;
          break;
        case OP_WRAPN: {
          const wrapper = node.ownerDocument.createElementNS(
            SVG_NS,
            ops[index + 4] as string,
          );
          const pairs = ops[index + 5] as number;
          for (let pair = 0; pair < pairs; pair += 1)
            wrapper.setAttribute(
              ops[index + 6 + pair * 2] as string,
              ops[index + 7 + pair * 2] as string,
            );
          const siblings: Element[] = [];
          let current: Element | null = node;
          for (let left = ops[index + 3] as number; left > 0 && current; left -= 1) {
            siblings.push(current);
            current = current.nextElementSibling;
          }
          node.before(wrapper);
          wrapper.append(...siblings);
          index += 6 + pairs * 2;
          break;
        }
        default:
          throw new Error(`login motion: unknown operation ${code}`);
      }
    }
    return index;
  }

  private resolve(layer: number, path: string): Element {
    if (!path) return this.groups[layer];
    let known = this.nodes[layer];
    let node = known?.get(path);
    if (node) return node;
    node = this.groups[layer];
    for (const step of path.split(".")) node = node.children[Number(step)];
    if (!known) this.nodes[layer] = known = new Map();
    known.set(path, node);
    return node;
  }
}
