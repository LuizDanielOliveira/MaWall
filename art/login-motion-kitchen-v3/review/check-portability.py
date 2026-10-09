import bpy
import hashlib
import json
from pathlib import Path

project = Path(bpy.data.filepath)
unpacked = []
for collection in (bpy.data.images, bpy.data.fonts, bpy.data.sounds, bpy.data.movieclips,
                   bpy.data.cache_files, bpy.data.volumes):
    for block in collection:
        path = getattr(block, 'filepath', '')
        if not path or path == '<builtin>' or getattr(block, 'source', '') in {'GENERATED', 'VIEWER'}:
            continue
        if not getattr(block, 'packed_file', None):
            unpacked.append({'name': block.name, 'path': path})
ids = list(bpy.data.objects) + list(bpy.data.materials) + list(bpy.data.worlds) + list(bpy.data.scenes) + list(bpy.data.shape_keys)
ids += list(bpy.data.node_groups)
ids += [block.node_tree for block in list(bpy.data.materials) + list(bpy.data.worlds) if block.node_tree]
drivers = [{'id': block.name, 'path': driver.data_path}
           for block in ids if getattr(block, 'animation_data', None)
           for driver in block.animation_data.drivers]
libraries = [library.filepath for library in bpy.data.libraries]
autorun = [text.name for text in bpy.data.texts if getattr(text, 'use_module', False)]
scene = bpy.context.scene
report = {
    'status': 'passed' if not (unpacked or drivers or libraries or autorun) else 'failed',
    'blenderVersion': bpy.app.version_string,
    'source': str(project),
    'sourceSHA256': hashlib.sha256(project.read_bytes()).hexdigest(),
    'objects': len(scene.objects), 'fps': scene.render.fps / scene.render.fps_base,
    'frameRange': [scene.frame_start, scene.frame_end],
    'resolution': [scene.render.resolution_x, scene.render.resolution_y],
    'renderPath': scene.render.filepath,
    'unpackedExternalFiles': unpacked, 'linkedLibraries': libraries,
    'drivers': drivers, 'autorunTextModules': autorun,
    'mode': 'Read-only reopen in Blender 4.5.14 with autoexec disabled; no rendering or save',
}
output = Path(__file__).parent / 'portability-report.json'
output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report))
if report['status'] != 'passed':
    raise RuntimeError('The scene is not self-contained native animation')
