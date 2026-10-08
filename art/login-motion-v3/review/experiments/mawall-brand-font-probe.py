from pathlib import Path
_package_root = Path(__file__).resolve().parents[2]
import bpy
font=bpy.data.fonts.load(str(_package_root / 'references/SpaceGrotesk-Semibold.ttf'), check_existing=True)
print('PACK', hasattr(font,'pack'))
c=bpy.data.curves.new('probe','FONT');c.body='MaWall';c.font=font;c.size=1.0;c.resolution_u=24;o=bpy.data.objects.new('probe',c);bpy.context.scene.collection.objects.link(o)
for kern in [0,-1,-2,-5,-20]:
 for f in c.body_format: f.kerning=kern
 bpy.context.view_layer.update()
 print('KERN', kern, 'bounds',o.dimensions[:], 'xs',[v[0] for v in o.bound_box])
for space in [1,.98,.9]:
 for f in c.body_format: f.kerning=0
 c.space_character=space;bpy.context.view_layer.update();print('SPACE',space,'bounds',o.dimensions[:])
