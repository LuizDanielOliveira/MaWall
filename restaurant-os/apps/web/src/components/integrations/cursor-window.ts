export type CursorWindow = {
  cursors: readonly (string | null)[];
  index: number;
};

export const INITIAL_CURSOR_WINDOW: CursorWindow = {
  cursors: [null],
  index: 0,
};

export function currentCursor(window: CursorWindow): string | null {
  return window.cursors[window.index] ?? null;
}

export function advanceCursor(
  window: CursorWindow,
  nextCursor: string | null,
): CursorWindow {
  if (!nextCursor) return window;
  const knownIndex = window.cursors.indexOf(nextCursor);
  if (knownIndex >= 0) return { ...window, index: knownIndex };
  return {
    cursors: [...window.cursors.slice(0, window.index + 1), nextCursor],
    index: window.index + 1,
  };
}

export function retreatCursor(window: CursorWindow): CursorWindow {
  return window.index > 0 ? { ...window, index: window.index - 1 } : window;
}
