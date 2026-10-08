"""Pack/rebase project resources only. Does not rebuild or render the scene."""
import bpy, json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
assert bpy.app.version[:3]==(4,5,14)
font=ROOT/'references/SpaceGrotesk-Semibold.ttf'
for f in bpy.data.fonts:
    if f.filepath=='<builtin>':continue
    f.filepath=str(font)
    if not f.packed_file:f.pack()
    f.filepath='//references/SpaceGrotesk-Semibold.ttf'
for i in bpy.data.images:
    if i.source=='FILE' and not i.packed_file:i.pack()
notes=bpy.data.texts.get('LEIA-ME • continuidade') or bpy.data.texts.new('LEIA-ME • continuidade')
notes.clear();notes.write((ROOT/'README.md').read_text())
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'mawall-login-motion-v3-blender-4.5.14.blend'))
bpy.ops.wm.open_mainfile(filepath=str(ROOT/'mawall-login-motion-v3-blender-4.5.14.blend'),use_scripts=False)
fonts=[{'name':f.name,'path':f.filepath,'packed':bool(f.packed_file),'builtin':f.filepath=='<builtin>'} for f in bpy.data.fonts]
images=[{'name':i.name,'path':i.filepath,'source':i.source,'packed':bool(i.packed_file)} for i in bpy.data.images if i.source=='FILE']
missing=[f for f in fonts if not f['builtin'] and not f['packed']]+[i for i in images if not i['packed']]
sc=bpy.context.scene
report={'reopened_in':bpy.app.version_string,'fps':sc.render.fps,'frames':[sc.frame_start,sc.frame_end],'resolution':[sc.render.resolution_x,sc.render.resolution_y],'objects':len(sc.objects),'fonts':fonts,'file_images':images,'unpacked_external_assets':missing,'has_external_simulation_cache':any(o.modifiers and any(m.type in {'FLUID','CLOTH','SOFT_BODY'} for m in o.modifiers) for o in bpy.data.objects),'render_final_complete':False,'stop_reason':'User requested stop and commit full handoff.'}
(ROOT/'review/portability-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False))
print('PORTABILITY',json.dumps(report,ensure_ascii=False))
assert not missing
