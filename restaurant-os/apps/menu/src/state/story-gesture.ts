export type StoryGesture = { x: number; y: number; at: number; width: number };
/** Hold does not also navigate; horizontal and downward gestures are distinct. */
export function storyGesture(
  start: StoryGesture,
  x: number,
  y: number,
  at: number,
): "previous" | "next" | "close" | "hold" {
  const dx = x - start.x,
    dy = y - start.y;
  if (dy > 88 && dy > Math.abs(dx)) return "close";
  if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy))
    return dx < 0 ? "next" : "previous";
  if (at - start.at >= 250 || Math.abs(dx) > 12 || Math.abs(dy) > 12)
    return "hold";
  return start.x < start.width / 3 ? "previous" : "next";
}
