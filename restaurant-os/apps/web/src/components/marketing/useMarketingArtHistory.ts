import { useCallback, useReducer } from "react";
import type { MarketingFormat } from "./marketing-export";
import type { MarketingPalette, MarketingStyle } from "./marketing-art-catalog";

export type MarketingArtState = {
  format: MarketingFormat;
  style: MarketingStyle;
  palette: MarketingPalette;
  photoFocus: { x: number; y: number };
  textOnly: boolean;
  showQr: boolean;
};
type History = { past: MarketingArtState[]; present: MarketingArtState; future: MarketingArtState[]; group: string | null };
type Action = { type: "set"; patch: Partial<MarketingArtState>; group?: string }
  | { type: "reset"; value: MarketingArtState } | { type: "undo" | "redo" };
const HISTORY_LIMIT = 30;

// Only visual choices enter this history: no campaign, price, image, token or copy.
function snapshot(value: MarketingArtState): MarketingArtState {
  return { format: value.format, style: value.style, palette: value.palette,
    photoFocus: { x: value.photoFocus.x, y: value.photoFocus.y }, textOnly: value.textOnly, showQr: value.showQr };
}
function initial(value: MarketingArtState): History {
  return { past: [], present: snapshot(value), future: [], group: null };
}
function reducer(state: History, action: Action): History {
  if (action.type === "reset") return initial(action.value);
  if (action.type === "undo") {
    const previous = state.past.at(-1);
    return previous ? { past: state.past.slice(0, -1), present: previous,
      future: [state.present, ...state.future].slice(0, HISTORY_LIMIT), group: null } : state;
  }
  if (action.type === "redo") {
    const next = state.future[0];
    return next ? { past: [...state.past, state.present].slice(-HISTORY_LIMIT), present: next,
      future: state.future.slice(1), group: null } : state;
  }
  if (action.type !== "set") return state;
  const next = snapshot({ ...state.present, ...action.patch });
  if (JSON.stringify(next) === JSON.stringify(state.present)) return state;
  const sameGesture = Boolean(action.group && action.group === state.group);
  return { past: sameGesture ? state.past : [...state.past, state.present].slice(-HISTORY_LIMIT),
    present: next, future: [], group: action.group ?? null };
}

/** Consecutive changes sharing a group (e.g. dragging the photo) undo as one gesture. */
export function useMarketingArtHistory(value: MarketingArtState) {
  const [history, dispatch] = useReducer(reducer, value, initial);
  const set = useCallback((patch: Partial<MarketingArtState>, group?: string) => dispatch({ type: "set", patch, group }), []);
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);
  const reset = useCallback((next: MarketingArtState) => dispatch({ type: "reset", value: next }), []);
  return { value: history.present, set, undo, redo, reset, canUndo: history.past.length > 0, canRedo: history.future.length > 0 };
}
