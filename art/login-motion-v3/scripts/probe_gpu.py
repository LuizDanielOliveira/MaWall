import bpy, gpu, json
from pathlib import Path
s=bpy.context.preferences.system
result={'renderer':gpu.platform.renderer_get(),'vendor':gpu.platform.vendor_get(),'backend':gpu.platform.backend_type_get(),'version':gpu.platform.version_get(),'preferred':s.gpu_preferred_device,'options':[(e.identifier,e.name) for e in s.bl_rna.properties['gpu_preferred_device'].enum_items]}
Path(__file__).resolve().parents[1].joinpath('review/gpu-window.json').write_text(json.dumps(result,indent=2))
bpy.ops.wm.quit_blender()
