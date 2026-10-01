/** Each form control remains mounted; pages change visibility, never ownership or values. */
export type StorefrontPiece = HTMLElement | SVGElement;

export function packStorefrontPages(
  heights: readonly number[],
  available: number,
  gap = 12,
  keepWithNext: readonly boolean[] = [],
): number[][] {
  const pages: number[][] = [];
  const limit = Math.max(1, available);
  let page: number[] = [];
  let used = 0;
  for (let index = 0; index < heights.length; index += 1) {
    const group = [index];
    let groupHeight = Math.max(1, heights[index]);
    while (keepWithNext[index] && index + 1 < heights.length) {
      const nextHeight = groupHeight + gap + Math.max(1, heights[index + 1]);
      // A label/control pair is preferred, but must not create an overflowing
      // page at large zoom. Each part retains its native label association.
      if (nextHeight > limit) break;
      group.push(++index);
      groupHeight = nextHeight;
    }
    const height =
      group.reduce((total, item) => total + Math.max(1, heights[item]), 0) +
      (group.length - 1) * gap;
    const next = used + (page.length ? gap : 0) + height;
    if (page.length && next > limit) {
      pages.push(page);
      page = [];
      used = 0;
    }
    used += (page.length ? gap : 0) + height;
    page.push(...group);
  }
  if (page.length) pages.push(page);
  return pages.length ? pages : [[]];
}

export function storefrontPageForElement(
  pages: readonly number[][],
  pieces: readonly StorefrontPiece[],
  target: Element,
): number {
  const piece = pieces.findIndex(
    (item) => item === target || item.contains(target),
  );
  return pages.findIndex((page) => page.includes(piece));
}

const FIELD =
  "label, .sfv__field:not(fieldset), .sfp__field:not(fieldset), .sfp__toggle, .sfv__check, .sfv__toggle";
const GROUP =
  ".sfp__pair, .sfv__level, .sfp__hours-day, .sfv__variant-grid, .sfv__actions, .sfc-actions, .sfc-preview, .sfp__actions, .sfp__theme, .sfp__methods, .sfp__funnel, .sfv-qr-print, .sfv__media, .sfv-phone, .sfv-phone__hero, .sfv-phone__body, .sfv-phone__top, .sfv-phone__identity, .sfv-phone__meta, .sfv-phone__modes, .sfv-phone__stories, .sfv-phone__tabs, .sfv-phone__products article, .sfv-preview__tools, .sfv-preview > header, .sfv-preview__link, .sfv__records > li, .coupons__list > li";
const LEAF =
  "h1, h2, h3, h4, h5, h6, p, label, button, a, input, select, textarea, img, svg, progress, summary, legend, dl, tr";

/** Split structural wrappers, including a large upload/editor, into semantic fields.
 * Labels and their error/hint always travel together. Inline text is never discarded.
 * Native details retain their disclosure behaviour, and forms retain submit/validation.
 */
export function storefrontPieces(
  root: HTMLElement,
  available: number,
): StorefrontPiece[] {
  const pieces: StorefrontPiece[] = [];
  const flows: StorefrontPiece[] = [];
  const keep = new Set<StorefrontPiece>();
  const walk = (node: StorefrontPiece) => {
    if (
      (node instanceof HTMLElement && node.hidden) ||
      node.matches("script, style, input[type=file], [data-sfw-skip]")
    )
      return;
    if (getComputedStyle(node).display === "none") return;
    const children = Array.from(node.children).filter(
      (item): item is StorefrontPiece =>
        item instanceof HTMLElement || item instanceof SVGElement,
    );
    const height = node.getBoundingClientRect().height;
    const hasText = Array.from(node.childNodes).some(
      (child) => child.nodeType === 3 && Boolean(child.textContent?.trim()),
    );
    const dividedField =
      node.matches(FIELD) &&
      height > available &&
      !hasText &&
      children.length > 1;
    const atomic =
      !dividedField &&
      (node.matches(FIELD) ||
        node.matches(LEAF) ||
        hasText ||
        !children.length);
    const grouped = node.matches(GROUP) && height <= available;
    if (atomic || grouped) {
      pieces.push(node);
      return;
    }
    if (node instanceof HTMLDetailsElement && !node.open) {
      pieces.push(node);
      return;
    }
    flows.push(node);
    const start = pieces.length;
    for (const child of children) walk(child);
    if (dividedField) {
      // Keep the visible label beside its input while moving a long explanation
      // to the next page. Native label relationships and described-by stay intact.
      const first = pieces[start];
      const second = pieces[start + 1];
      if (
        first?.matches("label,span,legend") &&
        second?.matches("input,select,textarea,.sfp__number,.sfp__slug")
      )
        keep.add(first);
    }
  };
  walk(root);
  for (let index = 0; index + 1 < pieces.length; index++) {
    if (pieces[index].matches("h1,h2,h3,h4,h5,h6,legend,.sfv__media > strong"))
      keep.add(pieces[index]);
  }
  // Keep reads and writes in separate phases. Otherwise a long QR/product list
  // forces a full layout after every display:contents change during traversal.
  for (const flow of flows) flow.classList.add("sfw__flow");
  for (const piece of pieces) piece.classList.add("sfw__piece");
  for (const piece of keep) piece.dataset.sfwKeep = "true";
  return pieces;
}

export function resetStorefrontPagination(root: HTMLElement): void {
  for (const node of root.querySelectorAll<StorefrontPiece>(
    ".sfw__piece, .sfw__flow",
  )) {
    node.classList.remove("sfw__piece", "sfw__flow");
    delete node.dataset.sfwPage;
    delete node.dataset.sfwHidden;
    delete node.dataset.sfwKeep;
  }
}
