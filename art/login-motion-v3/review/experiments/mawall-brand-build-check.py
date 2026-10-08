from pathlib import Path
_package_root = Path(__file__).resolve().parents[2]
import bpy,sys,json,bmesh
from mathutils import Vector
sys.path.insert(0,str(_package_root / 'scripts'))
from brand import build_brand
c=bpy.data.collections.new('brand_check');bpy.context.scene.collection.children.link(c)
b=build_brand(None,c)
bpy.context.view_layer.update()
print('BRAND_EVIDENCE',json.dumps(b['evidence']))
points=[o.matrix_world @ Vector(v) for o in b['objects'] for v in o.bound_box]
print('BRAND_BOUNDS',[(min(v[i] for v in points),max(v[i] for v in points)) for i in range(3)])
for o in b['symbol_objects']:
 bm=bmesh.new();bm.from_mesh(o.data)
 print('MESH',o.name, 'volume',bm.calc_volume(signed=True),'nonmanifold',sum(not e.is_manifold for e in bm.edges),'counts',len(o.data.vertices),len(o.data.polygons));bm.free()
print('FONT',b['wordmark'].data.font.name,'packed',b['font'].packed_file is not None)
