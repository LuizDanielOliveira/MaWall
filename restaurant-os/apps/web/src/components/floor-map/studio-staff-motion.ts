/** One finite action after mount. A camera/visibility event may sample its pose,
 * but never starts another decorative action or leaves an idle timer behind. */
export function createStudioStaffBurst(start: number, duration: number, frameMs: number) {
  const end = start + duration;
  return (now: number) => {
    if (now >= end) return { progress: 0, next: Infinity };
    if (now < start) return { progress: 0, next: start };
    return {
      progress: (now - start) / duration,
      next: Math.min(end, start + (Math.floor((now - start) / frameMs + 1e-5) + 1) * frameMs),
    };
  };
}
