from pathlib import Path
_package_root = Path(__file__).resolve().parents[2]
exec(open(str(Path(__file__).with_name('mawall-insertion-probe.py'))).read().split('conflicts=[]')[0])
import math
for idx in [0,24]:
 r=rigs[idx];rest=Vector(r['rest_location']);angle=r['rest_rotation'][2]; good=[];best=[]
 for ratio in [.5,1,2,3,4,6,8]:
  for offset in [0,45,90,135,180,225,270,315]:
   a=angle+math.radians(offset);direction=Vector((ratio*math.cos(a),ratio*math.sin(a),1));bad=set()
   for z in [.8,.6,.4,.3,.2,.15,.1,.075,.05,.025,.01]:
    r.location=rest+direction*z;bpy.context.view_layer.update();g=geometry(bodies[idx],dg);box=bounds(g)
    for j,b in enumerate(base):
     if idx==j or (idx>=24 and j<24) or not broadphase(box,boxes[j]):continue
     if g['bvh'].overlap(b['bvh']):bad.add(j+1)
   if not bad:good.append((ratio,offset))
   best.append((len(bad),ratio,offset,sorted(bad)))
 print('SAFE_DIRECTION',idx+1,good,'BEST',sorted(best)[:8],flush=True)
 r.location=rest;bpy.context.view_layer.update()
