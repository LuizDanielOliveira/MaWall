"""Render the editable file in the current Blender process, no global preferences."""
import bpy, sys, json, argparse, time
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--out',required=True);p.add_argument('--size',type=int,default=2160);p.add_argument('--samples',type=int,default=128);p.add_argument('--start',type=int,default=1);p.add_argument('--end',type=int,default=480);p.add_argument('--step',type=int,default=1);p.add_argument('--mobile',action='store_true');p.add_argument('--engine',choices=['cycles','eevee'],default='cycles')
a=p.parse_args(sys.argv[sys.argv.index('--')+1:]);out=Path(a.out).resolve();out.mkdir(parents=True,exist_ok=True)
s=bpy.context.scene;s.render.engine='CYCLES';s.cycles.samples=a.samples;s.cycles.use_denoising=True;s.cycles.adaptive_threshold=.035 if a.samples>=32 else .1
s.render.resolution_x=a.size;s.render.resolution_y=round(a.size*2/3) if a.mobile else a.size;s.render.resolution_percentage=100
if a.mobile:s.camera=bpy.data.objects['CAM • mobile 3 por 2']
s.render.use_persistent_data=True;s.render.image_settings.file_format='PNG';s.render.image_settings.color_mode='RGB';s.render.image_settings.color_depth='8'
s.render.threads_mode='AUTO'
if a.engine=='eevee':
    s.render.engine='BLENDER_EEVEE_NEXT';s.eevee.taa_render_samples=a.samples;s.eevee.use_raytracing=True
timings=[]
for f in range(a.start,a.end+1,a.step):
    target=out/('f_%04d.png'%f)
    if target.exists():continue
    s.frame_set(f);s.render.filepath=str(target);now=time.monotonic();bpy.ops.render.render(write_still=True)
    timings.append({'frame':f,'seconds':round(time.monotonic()-now,3)})
    (out/'render-report.json').write_text(json.dumps({'version':bpy.app.version_string,'samples':a.samples,'resolution':[s.render.resolution_x,s.render.resolution_y],'timings':timings},indent=2))
print('RENDER_FINISHED',str(out))
