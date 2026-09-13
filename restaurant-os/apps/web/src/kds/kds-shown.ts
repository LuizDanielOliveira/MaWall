import { atRest } from "./use-kds-fit";

/**
 * WHAT THE SCREEN REALLY SHOWS (13/09/2026, verification 3).
 *
 * The fit keeps the selected ticket on screen, but when a column cannot hold
 * the card in its undo window AND the selection (Fluxo at 1280x640), the
 * selection gives way by priority. The keyboard then pointed at a ticket the
 * cook could not see: 'n' left no selection mark and Space marked a hidden
 * ticket ready. The keyboard asks the DOM, not the props: a ticket is on
 * screen when one element that stands for it (its card or row, or its order
 * on the pass rail) is whole inside the window and inside everything that
 * clips it. Rects are read at the end of running animations (`atRest`), so a
 * card mid-FLIP is judged where it lands.
 */

const EDGE = 0.5;

function escapeValue(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/["\\]/g, "\\$&");
}

/** Elements that stand for a ticket: its card or row, or its pass rail order. */
function ticketElements(board: HTMLElement, ticketId: string): HTMLElement[] {
  const id = escapeValue(ticketId);
  return [
    ...board.querySelectorAll<HTMLElement>(
      `[data-kds-ticket-id="${id}"], [data-kds-pass-tickets~="${id}"]`,
    ),
  ].filter((element) => !element.closest(".kds-ghost"));
}

function wholeOnScreen(element: HTMLElement): boolean {
  if (element.getClientRects().length === 0) return false;
  const rect = element.getBoundingClientRect();
  const view = element.ownerDocument.defaultView;
  if (!view) return false;
  if (
    rect.left < -EDGE ||
    rect.top < -EDGE ||
    rect.right > view.innerWidth + EDGE ||
    rect.bottom > view.innerHeight + EDGE
  ) {
    return false;
  }
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = view.getComputedStyle(parent);
    const clipsX = style.overflowX !== "visible";
    const clipsY = style.overflowY !== "visible";
    if (!clipsX && !clipsY) continue;
    // The padding box, strictly: the clip margin only paints a ring, and a
    // card that needs it is already cut.
    const box = parent.getBoundingClientRect();
    const left = box.left + parent.clientLeft;
    const top = box.top + parent.clientTop;
    if (clipsX && (rect.left < left - EDGE || rect.right > left + parent.clientWidth + EDGE)) {
      return false;
    }
    if (clipsY && (rect.top < top - EDGE || rect.bottom > top + parent.clientHeight + EDGE)) {
      return false;
    }
  }
  return true;
}

/** The controls a keyboard action stands for: the advance, deliver or undo button. */
const CONTROLS = ".kds-ticket-action, .kds-ticket-undo-button, .kds-focus-row-action";

/**
 * Is `ticketId` whole on screen inside `board` right now? The element and the
 * buttons it carries: a card that fills a column clips its own content, so
 * its box can be inside the column while its action is cut by its own edge.
 */
export function ticketOnScreen(board: HTMLElement, ticketId: string): boolean {
  return atRest(board, () =>
    ticketElements(board, ticketId).some(
      (element) =>
        wholeOnScreen(element) &&
        [...element.querySelectorAll<HTMLElement>(CONTROLS)].every(wholeOnScreen),
    ),
  );
}
