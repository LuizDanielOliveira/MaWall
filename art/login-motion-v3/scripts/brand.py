"""Faithful, editable MaWall brand geometry for Blender 4.5.14.

The source paths are the 48-unit mark in BrandMark.tsx and desktop/icon.svg;
the dark rounded desktop app tile is deliberately not part of the mark.
Call ``build_brand(parent, collection, width=2.8)`` from a scene builder.
No scene, world, camera, render settings, preferences or handlers are changed.
"""

from pathlib import Path
import hashlib
import math
import struct

import bpy
from mathutils import Vector
from mathutils.geometry import tessellate_polygon


REPO_ROOT = Path(__file__).resolve().parents[3]
FONT_PATH = Path(__file__).resolve().parents[1] / "references/SpaceGrotesk-Semibold.ttf"
MARK_SOURCE = "restaurant-os/apps/web/src/design-system/v2/BrandMark.tsx"
ICON_SOURCE = "restaurant-os/apps/desktop/assets/icon.svg"
WORDMARK_SOURCE = "restaurant-os/apps/desktop/scripts/render-brand-assets.mjs"
BRAND_SRGB = (195 / 255, 60 / 255, 24 / 255)  # login light #c33c18
CANVAS_SRGB = (245 / 255, 239 / 255, 228 / 255)  # #f5efe4
PATHS = (
    "M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z",
    "M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z",
    "M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z",
    "M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z",
)


def _srgb_to_linear(value):
    return value / 12.92 if value <= 0.04045 else ((value + .055) / 1.055) ** 2.4


def _material(name, opacity):
    # SVG opacity is baked over the actual cream design background. These are
    # solid reliefs, so glass/transparency would incorrectly reveal their backs.
    color = tuple(a * opacity + b * (1 - opacity) for a, b in zip(BRAND_SRGB, CANVAS_SRGB))
    linear = tuple(_srgb_to_linear(c) for c in color) + (1,)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.diffuse_color = linear
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = linear
    shader.inputs["Roughness"].default_value = .44
    shader.inputs["Metallic"].default_value = 0
    shader.inputs["Specular IOR Level"].default_value = .20
    mat["source_svg_opacity"] = opacity
    mat["source_srgb"] = list(color)
    mat["opacity_composited_over"] = "#f5efe4"
    return mat, color


def _empty(name, collection, parent):
    ob = bpy.data.objects.new(name, None)
    collection.objects.link(ob)
    ob.parent = parent
    ob.empty_display_type = "PLAIN_AXES"
    ob.empty_display_size = .10
    return ob


def _arc(cx, cy, radius, start, end, segments):
    """Exact SVG circular arc, excluding its already supplied start point."""
    return [(cx + radius * math.cos(math.radians(start + (end - start) * i / segments)),
             cy + radius * math.sin(math.radians(start + (end - start) * i / segments)))
            for i in range(1, segments + 1)]


def _corner_paths():
    # SVG +Y points down. Conversion to Blender +Y up happens once, below.
    # Explicit outlines retain the original asymmetric 19/20/28/29 coordinates.
    return (
        [(7, 19), (7, 13)] + _arc(13, 13, 6, 180, 270, 48)
        + [(20, 7), (20, 15), (15.5, 15)] + _arc(15.5, 15.5, .5, -90, -180, 12)
        + [(15, 19)],
        [(28, 7), (35, 7)] + _arc(35, 13, 6, -90, 0, 48)
        + [(41, 20), (33, 20), (33, 15.5)] + _arc(32.5, 15.5, .5, 0, -90, 12)
        + [(28, 15)],
        [(41, 29), (41, 35)] + _arc(35, 35, 6, 0, 90, 48)
        + [(28, 41), (28, 33), (32.5, 33)] + _arc(32.5, 32.5, .5, 90, 0, 12)
        + [(33, 29)],
        [(20, 41), (13, 41)] + _arc(13, 35, 6, 90, 180, 48)
        + [(7, 28), (15, 28), (15, 32.5)] + _arc(15.5, 32.5, .5, 180, 90, 12)
        + [(20, 33)],
    )


def _mesh(name, vertices, faces, mat, parent, collection):
    data = bpy.data.meshes.new(name + "_mesh")
    data.from_pydata(vertices, [], faces)
    data.materials.append(mat)
    data.update()
    ob = bpy.data.objects.new(name, data)
    collection.objects.link(ob)
    ob.parent = parent
    ob["source"] = MARK_SOURCE
    ob["silhouette_bevel"] = 0.0
    return ob


def _extruded_contour(name, points, unit, depth, mat, parent, collection):
    contour = [((x - 24) * unit, (24 - y) * unit) for x, y in points]
    signed_area = sum(x * contour[(i + 1) % len(contour)][1]
                      - y * contour[(i + 1) % len(contour)][0]
                      for i, (x, y) in enumerate(contour))
    if signed_area < 0:
        contour.reverse()
    n = len(contour)
    base = [Vector((x, y, 0)) for x, y in contour]
    vertex_index = {tuple(v): i for i, v in enumerate(base)}
    triangles = [[v if isinstance(v, int) else vertex_index[tuple(v)] for v in tri]
                 for tri in tessellate_polygon([base])]
    vertices = [tuple(v) for v in base] + [(x, y, depth) for x, y in contour]
    faces = []
    for tri in triangles:
        faces.append(tuple(reversed(tri)))
        faces.append(tuple(i + n for i in tri))
    faces.extend((i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n))
    return _mesh(name, vertices, faces, mat, parent, collection)


def _ring(unit, depth, mat, parent, collection):
    # A flat 1.5-unit annulus, not a torus: inner/outer radii are exact.
    segments = 192
    vertices = []
    for z in (0, depth):
        for radius in (10.75 * unit, 12.25 * unit):
            vertices.extend((radius * math.cos(i * 2 * math.pi / segments),
                             radius * math.sin(i * 2 * math.pi / segments), z)
                            for i in range(segments))
    n = segments
    faces = []
    for i in range(n):
        j = (i + 1) % n
        faces.extend(((i, j, n + j, n + i),
                      (2 * n + i, 3 * n + i, 3 * n + j, 2 * n + j),
                      (i, 2 * n + i, 2 * n + j, j),
                      (n + i, n + j, 3 * n + j, 3 * n + i)))
    ob = _mesh("Brand_Ring_r11.5_stroke1.5", vertices, faces, mat, parent, collection)
    ob["svg_cx_cy_r_stroke"] = [24.0, 24.0, 11.5, 1.5]
    return ob


def _font_metrics(path):
    data = path.read_bytes()
    tables = {}
    for i in range(struct.unpack_from(">H", data, 4)[0]):
        tag, _, offset, length = struct.unpack_from(">4sIII", data, 12 + i * 16)
        tables[tag] = data[offset:offset + length]
    return (struct.unpack_from(">H", tables[b"head"], 18)[0],
            struct.unpack_from(">h", tables[b"OS/2"], 88)[0])


def _bounds(ob):
    bpy.context.view_layer.update()
    return tuple((min(v[i] for v in ob.bound_box), max(v[i] for v in ob.bound_box)) for i in range(3))


def build_brand(parent, collection, width=2.8):
    """Build an undistorted centered symbol/wordmark lockup, front on XY.

    Depth extends from local Z=0 toward +Z. ``root`` is the animation control;
    ``objects`` contains just renderable geometry, making material edits easy.
    The approximately .70-high mark/.48-high wordmark are uniformly fitted to
    ``width``. Native FONT geometry and the packaged original TTF stay editable.
    """
    if width <= 0:
        raise ValueError("Brand width must be positive")
    if not FONT_PATH.is_file():
        raise FileNotFoundError(f"Official Space Grotesk Semibold is required: {FONT_PATH}")
    root = _empty("MaWall_Official_Brand_CTRL", collection, parent)
    symbol_root = _empty("MaWall_Official_Symbol", collection, root)
    solid, solid_color = _material("Brand_Login_Terracotta_100", 1.0)
    secondary, secondary_color = _material("Brand_Login_Terracotta_72", .72)
    ring_mat, ring_color = _material("Brand_Login_Terracotta_25", .25)

    font = bpy.data.fonts.load(str(FONT_PATH), check_existing=True)
    font.pack()
    text = bpy.data.curves.new("MaWall_Space_Grotesk_Semibold_600", "FONT")
    text.font = font
    text.body = "M"  # cap-height probe uses the actual Blender 4.5 font loader
    text.size = 1.0
    text.align_x = "LEFT"
    text.align_y = "BOTTOM_BASELINE"
    text.resolution_u = 24
    text.bevel_depth = 0
    wordmark = bpy.data.objects.new("MaWall_Wordmark_Official_Font", text)
    collection.objects.link(wordmark)
    wordmark.parent = root
    cap_bounds = _bounds(wordmark)
    units_per_em, cap_height_units = _font_metrics(FONT_PATH)
    em = (cap_bounds[1][1] - cap_bounds[1][0]) * units_per_em / cap_height_units

    text.body = "MaWall"
    text.space_character = 1.0
    normal_bounds = _bounds(wordmark)
    normal_width = normal_bounds[0][1] - normal_bounds[0][0]
    # Blender space_character is a spacing factor, not CSS em. Measure its
    # response and solve for five gaps × -.02em instead of assuming .98 works.
    text.space_character = .9
    measured_bounds = _bounds(wordmark)
    measured_width = measured_bounds[0][1] - measured_bounds[0][0]
    width_per_spacing_unit = (normal_width - measured_width) / .1
    text.space_character = 1.0 - (.02 * em * (len(text.body) - 1)) / width_per_spacing_unit
    tracked_bounds = _bounds(wordmark)
    word_scale = .48 / (tracked_bounds[1][1] - tracked_bounds[1][0])
    text_width = (tracked_bounds[0][1] - tracked_bounds[0][0]) * word_scale
    symbol_height, gap = .70, .16
    fit = width / (symbol_height + gap + text_width)
    symbol_height *= fit
    word_scale *= fit
    gap *= fit
    text_width *= fit
    depth = .035 * fit
    symbol_root.location.x = -width / 2 + symbol_height / 2
    unit = symbol_height / 34.0  # visible bounds 7..41, not SVG viewBox whitespace

    symbols = []
    names = ("NW", "NE", "SE", "SW")
    for i, path in enumerate(_corner_paths()):
        ob = _extruded_contour("Brand_Corner_" + names[i], path, unit, depth,
                               solid if i % 2 == 0 else secondary, symbol_root, collection)
        ob["svg_path"] = PATHS[i]
        symbols.append(ob)
    disc = [(24 + 5.5 * math.cos(i * 2 * math.pi / 192),
             24 + 5.5 * math.sin(i * 2 * math.pi / 192)) for i in range(192)]
    center = _extruded_contour("Brand_Center_r5.5", disc, unit, depth, solid, symbol_root, collection)
    center["svg_cx_cy_r"] = [24.0, 24.0, 5.5]
    symbols.append(center)
    symbols.append(_ring(unit, depth * .76, ring_mat, symbol_root, collection))

    text.extrude = depth / (2 * word_scale)
    text.materials.append(solid)
    wordmark.scale = (word_scale,) * 3
    wordmark.location = (-width / 2 + symbol_height + gap - tracked_bounds[0][0] * word_scale,
                         -(tracked_bounds[1][0] + tracked_bounds[1][1]) / 2 * word_scale,
                         depth / 2)
    wordmark["source"] = WORDMARK_SOURCE
    wordmark["css_font_weight"] = 600
    wordmark["css_letter_spacing_em"] = -.02
    wordmark["font_required"] = "Space Grotesk Semibold"
    root["source_mark"] = MARK_SOURCE
    root["source_icon"] = ICON_SOURCE
    root["light_login_color"] = "#c33c18"
    root["source_viewbox"] = "0 0 48 48"
    root["brand_width"] = width

    evidence = {
        "mark_sources": [MARK_SOURCE, ICON_SOURCE],
        "source_paths": list(PATHS),
        "source_circle": {"cx": 24, "cy": 24, "r": 5.5},
        "source_ring": {"cx": 24, "cy": 24, "r": 11.5, "stroke_width": 1.5},
        "outer_arc_chord_max_error_svg_units": 6 * (1 - math.cos(math.pi / 192)),
        "bevel": 0,
        "font_path": str(FONT_PATH),
        "font_sha256": hashlib.sha256(FONT_PATH.read_bytes()).hexdigest(),
        "font_packed": font.packed_file is not None,
        "font_weight": 600,
        "font_units_per_em": units_per_em,
        "font_cap_height_units": cap_height_units,
        "css_letter_spacing_em": -.02,
        "blender_space_character": text.space_character,
        "tracking_total_blender_units_before_fit": normal_width - (tracked_bounds[0][1] - tracked_bounds[0][0]),
        "expected_tracking_total_blender_units_before_fit": .02 * em * 5,
        "colors_srgb": {"solid": list(solid_color), "opacity_72": list(secondary_color), "opacity_25": list(ring_color)},
        "color_composite_canvas": "#f5efe4",
        "width": width,
        "visible_symbol_height": symbol_height,
        "visible_wordmark_height": .48 * fit,
        "symbol_wordmark_gap": gap,
        "depth": depth,
        "front_axis": "+Z",
        "geometry_count": len(symbols) + 1,
    }
    return {"root": root, "symbol_root": symbol_root, "objects": symbols + [wordmark],
            "symbol_objects": symbols, "wordmark": wordmark,
            "materials": [solid, secondary, ring_mat], "font": font, "evidence": evidence}
