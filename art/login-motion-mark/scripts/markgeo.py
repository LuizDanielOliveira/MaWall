"""Exact outline of the Restaurant OS mark from BrandMark.tsx paths (viewBox 48x48).

Pure Python (no bpy) so it can be unit-tested outside Blender.
"""
import math
import re

PATHS = {
    "corner_tl": ("M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z", 1.0),
    "corner_tr": ("M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z", 0.72),
    "corner_br": ("M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z", 1.0),
    "corner_bl": ("M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z", 0.72),
}
DOT = (24.0, 24.0, 5.5)
RING = (24.0, 24.0, 11.5, 1.5)  # centre, radius, stroke width -> annulus 10.75..12.25

_TOKEN = re.compile(r"[MmVvHhLlAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")


def _arc_points(x1, y1, rx, ry, phi_deg, fa, fs, x2, y2, seg_per_quarter):
    """SVG 1.1 F.6.5 endpoint -> centre parameterisation, sampled (excludes start point)."""
    phi = math.radians(phi_deg)
    cp, sp = math.cos(phi), math.sin(phi)
    dx2, dy2 = (x1 - x2) / 2, (y1 - y2) / 2
    x1p = cp * dx2 + sp * dy2
    y1p = -sp * dx2 + cp * dy2
    lam = x1p ** 2 / rx ** 2 + y1p ** 2 / ry ** 2
    if lam > 1:
        rx, ry = rx * math.sqrt(lam), ry * math.sqrt(lam)
    num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
    den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
    coef = math.sqrt(max(0.0, num / den)) * (-1 if fa == fs else 1)
    cxp, cyp = coef * rx * y1p / ry, -coef * ry * x1p / rx
    cx = cp * cxp - sp * cyp + (x1 + x2) / 2
    cy = sp * cxp + cp * cyp + (y1 + y2) / 2

    def ang(ux, uy, vx, vy):
        a = math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        return a

    t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not fs and dt > 0:
        dt -= 2 * math.pi
    elif fs and dt < 0:
        dt += 2 * math.pi
    n = max(1, round(abs(dt) / (math.pi / 2) * seg_per_quarter))
    pts = []
    for i in range(1, n + 1):
        t = t1 + dt * i / n
        x = cx + rx * math.cos(t) * cp - ry * math.sin(t) * sp
        y = cy + rx * math.cos(t) * sp + ry * math.sin(t) * cp
        pts.append((x, y))
    pts[-1] = (x2, y2)  # exact endpoint
    return pts, (cx, cy, rx)


def outline(d, seg_big=32, seg_small=8):
    """Return list of (x, y) in SVG units (closing point not repeated) + arcs metadata."""
    toks = _TOKEN.findall(d)
    i = 0
    cmd = None
    x = y = 0.0
    sx = sy = 0.0
    pts = []
    arcs = []

    def num():
        nonlocal i
        v = float(toks[i])
        i += 1
        return v

    while i < len(toks):
        if toks[i].isalpha():
            cmd = toks[i]
            i += 1
            if cmd in "Zz":
                x, y = sx, sy
                continue
        if cmd in "Mm":
            nx, ny = num(), num()
            if cmd == "m":
                nx, ny = x + nx, y + ny
            x, y, sx, sy = nx, ny, nx, ny
            pts.append((x, y))
            cmd = "L" if cmd == "M" else "l"
        elif cmd in "Ll":
            nx, ny = num(), num()
            if cmd == "l":
                nx, ny = x + nx, y + ny
            x, y = nx, ny
            pts.append((x, y))
        elif cmd in "Hh":
            v = num()
            x = x + v if cmd == "h" else v
            pts.append((x, y))
        elif cmd in "Vv":
            v = num()
            y = y + v if cmd == "v" else v
            pts.append((x, y))
        elif cmd in "Aa":
            rx, ry, rot, fa, fs, nx, ny = (num() for _ in range(7))
            if cmd == "a":
                nx, ny = x + nx, y + ny
            seg = seg_big if rx >= 1 else seg_small
            ap, meta = _arc_points(x, y, rx, ry, rot, int(fa), int(fs), nx, ny, seg)
            arcs.append(meta)
            pts.extend(ap)
            x, y = nx, ny
        else:
            raise ValueError(f"unsupported command {cmd}")
    # drop duplicate closing vertex
    if len(pts) > 1 and math.isclose(pts[0][0], pts[-1][0]) and math.isclose(pts[0][1], pts[-1][1]):
        pts.pop()
    dedup = [pts[0]]
    for p in pts[1:]:
        if abs(p[0] - dedup[-1][0]) > 1e-9 or abs(p[1] - dedup[-1][1]) > 1e-9:
            dedup.append(p)
    return dedup, arcs


def signed_area(pts):
    return 0.5 * sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))


def point_in_poly(px, py, pts):
    inside = False
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        if (y1 > py) != (y2 > py):
            xi = x1 + (py - y1) * (x2 - x1) / (y2 - y1)
            if px < xi:
                inside = not inside
    return inside


def dist_point_segment(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    L = vx * vx + vy * vy
    t = 0 if L == 0 else max(0, min(1, ((px - ax) * vx + (py - ay) * vy) / L))
    qx, qy = ax + t * vx, ay + t * vy
    return math.hypot(px - qx, py - qy)


def dist_to_outline(px, py, pts):
    return min(dist_point_segment(px, py, *pts[i], *pts[(i + 1) % len(pts)]) for i in range(len(pts)))


if __name__ == "__main__":
    for name, (d, op) in PATHS.items():
        pts, arcs = outline(d)
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        print(name, "verts", len(pts), "area", round(abs(signed_area(pts)), 4), "bbox", (min(xs), min(ys), max(xs), max(ys)), "arcs", [(round(a[0], 4), round(a[1], 4), a[2]) for a in arcs])
    # ring coverage by corners
    polys = [outline(d)[0] for d, _ in PATHS.values()]
    N = 3600
    covered = 0
    for k in range(N):
        t = 2 * math.pi * k / N
        px, py = 24 + 11.5 * math.cos(t), 24 + 11.5 * math.sin(t)
        if any(point_in_poly(px, py, p) for p in polys):
            covered += 1
    print("ring centreline covered by corners: %.1f%%" % (100 * covered / N))
    md = min(math.hypot(px - 24, py - 24) for p in polys for (px, py) in p)
    print("closest corner vertex to centre:", round(md, 4))
    # minimum distance from centre to any corner edge
    mind = min(dist_to_outline(24, 24, p) for p in polys)
    print("min distance centre->corner outline:", round(mind, 4), "(dot r 5.5, ring inner 10.75, outer 12.25)")
