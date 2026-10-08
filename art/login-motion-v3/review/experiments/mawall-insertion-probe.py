from pathlib import Path
_package_root = Path(__file__).resolve().parents[2]
import bpy,sys,json
from mathutils import Matrix,Vector,Euler
sys.path.insert(0,str(_package_root / 'scripts'))
from validate import geometry
from trajectories import bounds,broadphase,collision
s=bpy.context.scene;s.frame_set(1);dg=bpy.context.evaluated_depsgraph_get();rigs=sorted([o for o in s.objects if o.get('ingredient')],key=lambda o:o['assembly_index']);meal=rigs[0].parent
bodies=[next(o for o in r.children if 'peel and flesh' in o.name) for r in rigs]
for r in rigs:
 r.animation_data_clear();r.location=r['rest_location'];r.rotation_euler=r['rest_rotation']
bpy.context.view_layer.update();base=[geometry(o,dg) for o in bodies]; boxes=[bounds(g) for g in base]
conflicts=[]
for i,r in enumerate(rigs):
 for z in [.8,.6,.4,.3,.2,.15,.1,.075,.05,.025,.01,0]:
  r.location=Vector(r['rest_location'])+Vector((0,0,z));bpy.context.view_layer.update();g=geometry(bodies[i],dg);box=bounds(g)
  for j,b in enumerate(base):
   if i==j or not broadphase(box,boxes[j]):continue
   count=len(g['bvh'].overlap(b['bvh']))
   if count:conflicts.append((i+1,j+1,z,count))
 r.location=r['rest_location'];bpy.context.view_layer.update()
print('VERTICAL_CONFLICTS',json.dumps(conflicts))
