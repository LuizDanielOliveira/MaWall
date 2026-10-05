/** Paint only when the throughput sparkline's pixels can change. */
export function createThroughputSparklinePainter() {
  type Stamp = {
    width: number; height: number; backingWidth: number; backingHeight: number;
    dpr: number; color: string; data: number[];
  };
  let owner: HTMLCanvasElement | null = null;
  let last: Stamp | null = null;
  const invalidate = () => { last = null; };
  const dispose = () => {
    owner?.removeEventListener("contextlost", invalidate);
    owner?.removeEventListener("contextrestored", invalidate);
    owner = null;
    last = null;
  };
  const sameData = (a: number[], b: number[]) => {
    // Fewer than two samples paints no line. Constant samples draw exactly
    // the same horizontal segment regardless of intermediate vertex count.
    if (a.length < 2 || b.length < 2) return a.length < 2 && b.length < 2;
    if (Object.is(a[0], b[0]) && a.every(value => Object.is(value, a[0])) &&
        b.every(value => Object.is(value, b[0]))) return true;
    return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  };
  return {
    dispose,
    paint(canvas: HTMLCanvasElement, color: string, history: readonly number[], second: number, dpr: number) {
      if (owner !== canvas) {
        dispose();
        owner = canvas;
        canvas.addEventListener("contextlost", invalidate);
        canvas.addEventListener("contextrestored", invalidate);
      }
      const width = canvas.clientWidth || 160;
      const height = canvas.clientHeight || 22;
      const backingWidth = Math.max(1, Math.round(width * dpr));
      const backingHeight = Math.max(1, Math.round(height * dpr));
      const resized = canvas.width !== backingWidth || canvas.height !== backingHeight;
      const data = history.slice(-28).concat([second]);
      if (!resized && last && last.width === width && last.height === height &&
          last.backingWidth === backingWidth && last.backingHeight === backingHeight &&
          last.dpr === dpr && last.color === color && sameData(last.data, data)) return;
      if (resized) {
        canvas.width = backingWidth;
        canvas.height = backingHeight;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx || ctx.isContextLost?.()) { last = null; return; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const n = data.length;
      if (n >= 2) {
        const max = Math.max(6, ...data) * 1.2;
        const X = (index: number) => (index / (n - 1)) * width;
        const Y = (value: number) => height - 2 - (value / max) * (height - 4);
        ctx.beginPath();
        ctx.moveTo(X(0), Y(data[0]));
        for (let index = 1; index < n; index++) ctx.lineTo(X(index), Y(data[index]));
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.lineJoin = "round";
        ctx.stroke();
      }
      last = { width, height, backingWidth, backingHeight, dpr, color, data };
    },
  };
}
