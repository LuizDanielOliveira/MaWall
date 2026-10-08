"""MaWall / Un pedido, une cuisine. Native Blender 4.5.14, no playback handlers.
Run: Blender --background --factory-startup --python scripts/build.py -- --review
"""
import bpy, bmesh, math, sys, json, argparse, random
from pathlib import Path
from mathutils import Vector
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).parent))
from food import build_food
from brand import build_brand
from receipt import build_receipt
from dining import build_dining
from animate_food import animate_food

parser=argparse.ArgumentParser()
parser.add_argument('--review',action='store_true')
parser.add_argument('--resolution',type=int,default=2160)
parser.add_argument('--samples',type=int,default=128)
parser.add_argument('--fps',type=int,default=60)
args=parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
assert bpy.app.version[:3] == (4,5,14), bpy.app.version_string
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
sc.name='MaWall • V3 • Mesa 08'
sc.frame_start=1; sc.frame_end=240; sc.render.fps=30
sc.unit_settings.system='METRIC'; sc.unit_settings.scale_length=.1
COL={}
for n in ['01 • Cenografia','02 • Pedido e impressora','03 • Cozinha','04 • Ingredientes','05 • Passe mesa 08','06 • Vapor volumetrico','07 • Rigs e controles','08 • Luz e cameras']:
    c=bpy.data.collections.new(n); sc.collection.children.link(c); COL[n[:2]]=c
def link(o,col):
    for c in list(o.users_collection): c.objects.unlink(o)
    COL[col].objects.link(o); return o
def linear(hex):
    a=[int(hex[i:i+2],16)/255 for i in (0,2,4)]
    return tuple(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in a)+(1,)
def mat(n,color,rough=.4,metal=0,bump=0):
    m=bpy.data.materials.new(n); m.diffuse_color=linear(color); m.use_nodes=True
    bs=m.node_tree.nodes.get('Principled BSDF'); bs.inputs['Base Color'].default_value=linear(color); bs.inputs['Roughness'].default_value=rough; bs.inputs['Metallic'].default_value=metal
    if bump:
        noise=m.node_tree.nodes.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value=65; noise.inputs['Detail'].default_value=2
        b=m.node_tree.nodes.new('ShaderNodeBump'); b.inputs['Strength'].default_value=.16; b.inputs['Distance'].default_value=bump
        m.node_tree.links.new(noise.outputs['Fac'],b.inputs['Height']);m.node_tree.links.new(b.outputs['Normal'],bs.inputs['Normal'])
    return m
ivory=mat('Ceramica • creme quente','f5efe4',.24,bump=.009)
chalk=mat('Papel • algodao','fff9ed',.73,bump=.006)
terra=mat('Esmalte • terracota','c33c18',.36,bump=.008)
green=mat('Laca • verde manjericao','254b3c',.31)
sage=mat('Salvia • fosco','a7b89d',.6)
ink=mat('Tinta • verde escuro','1d362d',.65)
brass=mat('Metal • champanhe escovado','b5a075',.3,.74)
steel=mat('Aco • reflexos suaves','c8c5b8',.26,.87)
dark=mat('Abertura • interior','172820',.85)
wood=mat('Madeira • freijo','b78653',.6,bump=.018)
def empty(n,loc=(0,0,0),parent=None,col='07'):
    o=bpy.data.objects.new(n,None); COL[col].objects.link(o);o.location=loc;o.parent=parent;return o
def mesh(n,verts,faces,material,col='03',parent=None):
    me=bpy.data.meshes.new(n);me.from_pydata(verts,[],faces);me.update();o=bpy.data.objects.new(n,me);COL[col].objects.link(o);o.parent=parent
    if material:o.data.materials.append(material)
    return o
def cube(n,loc,dim,material,bevel=.05,col='03',parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc);o=bpy.context.object;o.name=n;link(o,col);o.dimensions=dim;bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    o.parent=parent;o.data.materials.append(material)
    if bevel:
        b=o.modifiers.new('Arestas construidas','BEVEL');b.width=bevel;b.segments=3
        o.modifiers.new('Normais de superficie','WEIGHTED_NORMAL')
    return o
def cyl(n,loc,r,depth,material,col='03',parent=None):
    bpy.ops.mesh.primitive_cylinder_add(vertices=64,radius=r,depth=depth,location=loc);o=bpy.context.object;o.name=n;link(o,col);o.parent=parent;o.data.materials.append(material)
    b=o.modifiers.new('Pequeno raio industrial','BEVEL');b.width=.018;b.segments=3;o.modifiers.new('Normais','WEIGHTED_NORMAL')
    for p in o.data.polygons:p.use_smooth=True
    return o
def uv(n,loc,scale,material,col='03',parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=12,location=loc);o=bpy.context.object;o.name=n;link(o,col);o.scale=scale;o.parent=parent;o.data.materials.append(material)
    for p in o.data.polygons:p.use_smooth=True
    return o
def curve(n,points,r,material,col='03',parent=None):
    cu=bpy.data.curves.new(n,'CURVE');cu.dimensions='3D';cu.resolution_u=16;cu.bevel_depth=r;cu.bevel_resolution=3
    sp=cu.splines.new('BEZIER');sp.bezier_points.add(len(points)-1)
    for p,co in zip(sp.bezier_points,points):p.co=co;p.handle_left_type=p.handle_right_type='AUTO'
    o=bpy.data.objects.new(n,cu);COL[col].objects.link(o);o.parent=parent;o.data.materials.append(material);return o
font_path=ROOT/'references/SpaceGrotesk-Semibold.ttf'
font=bpy.data.fonts.load(str(font_path))
def text(n,body,loc,size,material,parent=None,col='02',rotation=(math.pi/2,0,0),align='CENTER'):
    cu=bpy.data.curves.new(n,'FONT');cu.body=body;cu.font=font;cu.size=size;cu.align_x=align;cu.extrude=.001;cu.resolution_u=8
    o=bpy.data.objects.new(n,cu);COL[col].objects.link(o);o.location=loc;o.rotation_euler=rotation;o.parent=parent;o.data.materials.append(material);return o
def key(o,prop,frame,value):
    setattr(o,prop,value);o.keyframe_insert(data_path=prop,frame=frame)
def smooth(o):
    if o.animation_data and o.animation_data.action:
        for fc in o.animation_data.action.fcurves:
            for p in fc.keyframe_points:p.interpolation='BEZIER';p.handle_left_type=p.handle_right_type='AUTO_CLAMPED'
controls=empty('CTRL • Direcao / duracao / vapor')
for k,v in {'duration_seconds':8.0,'fps':30,'lid_open_start':52.0,'lid_open_end':77.0,'prep_start':77.0,'prep_end':114.0,'steam_start':118.0,'steam_end':158.0,'dispatch_start':163.0,'dispatch_end':226.0,'steam_intensity':.38}.items():controls[k]=v
controls['instructions']='Timing guide in frames. Re-time ordinary keyframes in Dope Sheet. Vapor density uses clearance driver; no Python handlers.'

# A warm architectural counter, two levels, continuous receiving rail.
cube('STUDIO • horizonte creme',(0,0,-.38),(200,200,.15),mat('Fundo • creme','f5efe4',.86),.04,'01')
cube('BASE • bancada flutuante',(0.15,.95,.13),(8.25,5.55,.44),ivory,.24,'01')
cube('BASE • filete salvia',(.15,.95,.035),(8.08,5.38,.11),sage,.16,'01')
cube('COZINHA • corpo canelado',(-.15,.22,.55),(3.18,3.0,.56),terra,.18)
cube('COZINHA • tampo esmaltado',(-.15,.22,.86),(3.35,3.14,.16),ivory,.15)
for i in range(18):cube('COZINHA • canal %02d'%i,(-1.55+i*.165,-1.29,.54),(.05,.034,.32),terra,.014)
dining=build_dining(COL['05'])
# A visible connection supports the service plate between kitchen and table.
cube('SERVICO • ponte ceramica',(1.27,-.28,.88),(.58,2.47,.16),ivory,.045,'05')
checkroot=empty('CTRL • confirmacao mesa 08',(3.72,-1.25,1.08))
curve('CONFIRMACAO • check', [(-.07,0,.02),(-.01,0,-.04),(.10,0,.085)],.021,green,'05',checkroot)
for f,sz in [(1,.001),(184,.001),(192,1.1),(196,1),(214,1),(221,.001),(241,.001)]:key(checkroot,'scale',f,(sz,sz,sz))
smooth(checkroot)

# Terminal with useful logo, actual joint, screen and printer cavity.
pos=empty('CTRL • terminal',(-2.7,.2,.35))
cube('POS • base', (0,0,.04),(1.34,.93,.14),green,.12,'02',pos)
cube('POS • coluna',(0,.13,.63),(.24,.3,1.16),green,.08,'02',pos)
j=cyl('POS • articulacao',(0,.02,1.21),.16,.82,steel,'02',pos);j.rotation_euler[1]=math.pi/2
panel=empty('POS • tela inclinada',(0,-.09,1.84),pos,'02');panel.rotation_euler=(math.radians(78),0,math.radians(-7))
cube('POS • carcaca',(0,0,0),(1.66,2.07,.19),green,.12,'02',panel)
cube('POS • borda champagne',(0,0,.105),(1.54,1.94,.036),brass,.075,'02',panel)
cube('POS • vidro util',(0,0,.129),(1.46,1.86,.025),chalk,.065,'02',panel)
brandroot=empty('MARCA • geometria oficial',(0,.59,.155),panel,'02')
brand=build_brand(brandroot,COL['02'],width=1.23)
text('POS • fluxo','PEDIDO  /  SALÃO',(0,.23,.153),.091,ink,panel,rotation=(0,0,0))
text('POS • numero','08',(-.36,-.18,.154),.40,ink,panel,rotation=(0,0,0))
text('POS • prato','RATATOUILLE',(.22,-.04,.154),.073,ink,panel,rotation=(0,0,0))
text('POS • quantidade','01  PRATO',(.21,-.21,.154),.077,ink,panel,rotation=(0,0,0))
cube('POS • acao',(0,-.58,.163),(1.18,.3,.025),terra,.048,'02',panel)
states=[('ENVIAR À COZINHA',1,25),('PEDIDO RECEBIDO',26,56),('EM PREPARO',57,162),('A CAMINHO DA MESA',163,189),('SERVIDO · MESA 08',190,224)]
for idx,(body,begin,end) in enumerate(states):
    label=text('POS • estado %02d'%idx,body,(0,-.605,.18),.074,chalk,panel,rotation=(0,0,0))
    events=[(1,False),(26,True),(225,False),(241,False)] if idx==0 else [(1,True),(begin,False),(end+1,True),(241,True)]
    for f,hidden in events:
        label.hide_render=hidden;label.hide_viewport=hidden;label.keyframe_insert('hide_render',frame=f);label.keyframe_insert('hide_viewport',frame=f)
    for fc in label.animation_data.action.fcurves:
        for p in fc.keyframe_points:p.interpolation='CONSTANT'
cursor=cube('POS • barra progresso',(-.57,-.82,.158),(.01,.026,.011),green,.01,'02',panel)
for f,x in [(1,1),(12,1),(29,112),(159,112),(195,112),(228,1),(241,1)]:
    key(cursor,'scale',f,(x,1,1));key(cursor,'location',f,(-.56+.005*x,-.82,.158))
smooth(cursor)
printer=empty('IMPRESSORA • conjunto',(-2.38,-1.39,.56),col='02')
cube('IMPRESSORA • apoio',(-2.38,-1.20,.465),(1.02,.75,.23),wood,.04,'02')
cube('IMPRESSORA • fundo',(0,.16,.035),(1.02,.97,.07),green,.04,'02',printer)
cube('IMPRESSORA • teto',(0,.16,.54),(1.02,.97,.07),green,.04,'02',printer)
cube('IMPRESSORA • traseira',(0,.61,.28),(1.02,.07,.55),green,.03,'02',printer)
for x in [-.475,.475]:cube('IMPRESSORA • laterais',(x,.16,.28),(.07,.97,.55),green,.035,'02',printer)

# Two physical cheeks leave the 0.74 wide slot open.
cube('IMPRESSORA • face inferior',(0,-.311,.17),(1.0,.055,.3),green,.024,'02',printer)
cube('IMPRESSORA • face superior',(0,-.311,.459),(1.0,.055,.17),green,.025,'02',printer)
for x in [-.43,.43]:cube('IMPRESSORA • lateral da boca',(x,-.318,.338),(.14,.06,.038),green,.008,'02',printer)

roll=cyl('IMPRESSORA • rolete',(0,-.24,.30),.032,.70,steel,'02',printer);roll.rotation_euler[1]=math.pi/2
receipt=build_receipt(printer,COL['02'],font,chalk,ink)
# Real archival throat beyond the front edge of the counter. No paper through a solid base.
binmat=mat('Arquivo • papel fosco','d4c4a2',.81,bump=.01)
cube('COMANDAS • arquivo frente',(-2.38,-2.15,.07),(.85,.07,.74),green,.035,'02')
cube('COMANDAS • arquivo atras',(-2.38,-1.875,.07),(.85,.055,.74),green,.018,'02')
for x in [-2.80,-1.96]:cube('COMANDAS • arquivo laterais',(x,-2.01,.07),(.06,.30,.74),green,.025,'02')
cube('COMANDAS • fundo arquivo',(-2.38,-2.01,-.277),(.85,.30,.04),binmat,.012,'02')
text('COMANDAS • arquivo legenda','COMANDAS',(-2.38,-2.195,.15),.083,ivory,col='02')

# Back mise-en-place hides the waiting ingredients below its lip, not off-screen pop-ins.
# Four separate walls and a bottom: the ingredient reservoir is genuinely hollow.
cube('MISE • fundo',(-2.60,1.95,1.15),(2.24,1.00,.12),ivory,.05)
cube('MISE • frente opaca',(-2.60,1.46,1.46),(2.24,.09,.62),sage,.04)
cube('MISE • parede traseira',(-2.60,2.44,1.46),(2.24,.09,.62),sage,.04)
for x in [-3.70,-1.50]:cube('MISE • paredes laterais',(x,1.95,1.46),(.09,1.0,.62),sage,.04)
text('MISE • etiqueta','INGREDIENTES',(-2.60,1.397,1.51),.093,ink,col='03')

# Refill is physically masked by a hinged stock lid; no exposed respawn.
stock_lid=empty('CTRL • tampa ingredientes',(-2.60,2.44,1.79))
cube('INGREDIENTES • tampa rigida',(0,-.49,0),(2.32,1.06,.08),ivory,.045,'03',stock_lid)
curve('INGREDIENTES • pegador',[(-.18,-.68,.045),(-.18,-.68,.14),(.18,-.68,.14),(.18,-.68,.045)],.025,brass,'03',stock_lid)
for f,a in [(1,0),(57,0),(73,-1.83),(116,-1.83),(130,0),(241,0)]:key(stock_lid,'rotation_euler',f,(a,0,0))
smooth(stock_lid)

# Plate on a single transport root; returning object resets only wholly enclosed.
meal=empty('CTRL • prato para mesa 08',(-.15,-.28,.965))
food=build_food(meal,COL['04'])
for f,loc in [(1,(-.15,-.28,.965)),(159,(-.15,-.28,.965)),(165,(-.18,-.28,.965)),(186,(2.59,-.28,.965)),(225,(2.59,-.28,.965)),(226,(-.15,-.28,.965)),(241,(-.15,-.28,.965))]:key(meal,'location',f,loc)
smooth(meal)
# Hidden discontinuity is discrete, plate wholly inside enclosure then closed cloche.
for fc in meal.animation_data.action.fcurves:
    for p in fc.keyframe_points:
        if p.co.x==225:p.interpolation='CONSTANT'

# Cloche is a true shell with an open lower rim, hinge and fixed handle.
lid=empty('CTRL • tampa articulada',(-.15,.96,1.005))
lid['opening_radians']=0.0
verts=[];faces=[];N=80;R=26
for j in range(R+1):
    theta=(math.pi/2)*j/R
    rr=1.30*math.cos(theta);zz=1.0*math.sin(theta)
    for i in range(N):
        a=2*math.pi*i/N;verts.append((rr*math.cos(a),-1.24+rr*math.sin(a),zz))
for j in range(R):
    for i in range(N):faces.append((j*N+i,j*N+(i+1)%N,(j+1)*N+(i+1)%N,(j+1)*N+i))
shell=mesh('TAMPA • casca com espessura',verts,faces,terra,parent=lid)
bm=bmesh.new();bm.from_mesh(shell.data);bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=0.00001);bm.to_mesh(shell.data);bm.free()
for p in shell.data.polygons:p.use_smooth=True
s=shell.modifiers.new('Casca interna 3 mm','SOLIDIFY');s.thickness=.032;s.offset=-1
b=shell.modifiers.new('Acabamento borda','BEVEL');b.width=.008;b.segments=2
curve('TAMPA • labio inox',[(1.302*math.cos(i*2*math.pi/80),-1.24+1.302*math.sin(i*2*math.pi/80),0) for i in range(81)],.025,steel,parent=lid)
cyl('TAMPA • fixacao pegador',(0,-1.24,1.008),.095,.06,brass,parent=lid)
curve('TAMPA • alca rigida',[(-.2,-1.24,1.015),(-.2,-1.24,1.21),(.2,-1.24,1.21),(.2,-1.24,1.015)],.054,green,parent=lid)
hinge=cyl('TAMPA • eixo fixo',(-.15,.96,1.01),.07,.66,steel);hinge.rotation_euler[1]=math.pi/2
for x in [-.42,.12]:cube('TAMPA • suporte dobradica',(x,1.03,.97),(.11,.27,.18),green,.02)
for f,a in [(1,0),(50,0),(56,-.035),(76,-1.96),(83,-1.90),(160,-1.90),(202,-1.90),(215,0),(220,0),(241,0)]:key(lid,'rotation_euler',f,(a,0,0))
smooth(lid)

# Rigid arcs and oblique insertion, validated against every neighbouring slice.
animate_food(food,meal)

# Steam: bounded heterogeneous VOLUME, no tubes. Driver requires open lid and meal at kitchen.
steam_mat=bpy.data.materials.new('VAPOR • densidade vinculada a folga');steam_mat.use_nodes=True
nd=steam_mat.node_tree.nodes;nd.clear();lk=steam_mat.node_tree.links
out=nd.new('ShaderNodeOutputMaterial');vol=nd.new('ShaderNodeVolumePrincipled');vol.inputs['Color'].default_value=(.87,.91,.85,1);vol.inputs['Anisotropy'].default_value=.12;lk.new(vol.outputs['Volume'],out.inputs['Volume'])
tex=nd.new('ShaderNodeTexCoord'); noise=nd.new('ShaderNodeTexNoise');noise.noise_dimensions='4D';noise.inputs['Scale'].default_value=4;noise.inputs['Detail'].default_value=2;lk.new(tex.outputs['Generated'],noise.inputs['Vector'])
dist=nd.new('ShaderNodeVectorMath');dist.operation='DISTANCE';dist.inputs[1].default_value=(.5,.5,.46);lk.new(tex.outputs['Generated'],dist.inputs[0])
ramp=nd.new('ShaderNodeMapRange');ramp.inputs['From Min'].default_value=.12;ramp.inputs['From Max'].default_value=.52;ramp.inputs['To Min'].default_value=1;ramp.inputs['To Max'].default_value=0;ramp.clamp=True;lk.new(dist.outputs['Value'],ramp.inputs['Value'])
mul=nd.new('ShaderNodeMath');mul.operation='MULTIPLY';lk.new(ramp.outputs['Result'],mul.inputs[0]);lk.new(noise.outputs['Fac'],mul.inputs[1])
gain=nd.new('ShaderNodeMath');gain.operation='MULTIPLY';lk.new(mul.outputs[0],gain.inputs[0]);lk.new(gain.outputs[0],vol.inputs['Density'])
fc=gain.inputs[1].driver_add('default_value');d=fc.driver;d.type='SCRIPTED';steam_driver=d
for name,target,path in [('open',lid,'rotation_euler[0]'),('intensity',controls,'["steam_intensity"]')]:
    v=d.variables.new();v.name=name;v.type='SINGLE_PROP';v.targets[0].id=target;v.targets[0].data_path=path
d.expression='intensity * (1 if open < -1.85 else 0) * max(0,min(1,(frame-117)/10,(158-frame)/13))'
for i,(loc,sz) in enumerate([((-.41,-.35,2.03),(.18,.17,.52)),((.18,-.15,2.17),(.20,.16,.67)),((-.04,-.51,2.35),(.15,.14,.62))]):
    o=uv('VAPOR • envelope %d'%i,loc,sz,steam_mat,'06');o['steam_envelope']=True
    for f,w in [(1,0),(118,0),(158,1.3),(159,0),(241,0)]:noise.inputs['W'].default_value=w;noise.inputs['W'].keyframe_insert('default_value',frame=f)

# Bistro context: linen, olive oil, herbs and a grounded raw tomato.
cube('LINHO • dobra principal',(-1.05,-1.68,.40),(1.05,.48,.035),mat('Linho • trama leve','d7c5a3',.94,bump=.007),.025,'01')
for x in [-1.48,-1.43,-1.38]:curve('LINHO • costura',[(x,-1.90,.422),(x,-1.70,.425),(x,-1.46,.422)],.004,green,'01')
cyl('AZEITE • frasco',(1.00,1.85,.80),.17,.88,green,'01');cyl('AZEITE • gargalo',(1.00,1.85,1.28),.072,.15,brass,'01');cyl('AZEITE • tampa',(1.00,1.85,1.39),.084,.065,green,'01')
cube('AZEITE • rotulo',(1,1.681,.86),(.21,.018,.24),chalk,.01,'01')

world=bpy.data.worlds.new('Studio • luz ambiente');world.use_nodes=True;world.node_tree.nodes['Background'].inputs[0].default_value=(.70,.77,.84,1);world.node_tree.nodes['Background'].inputs[1].default_value=.38;sc.world=world
def area(n,loc,power,size,color,target=(0,0,1)):
    d=bpy.data.lights.new(n,'AREA');d.energy=power;d.shape='DISK';d.size=size;d.color=color;o=bpy.data.objects.new(n,d);COL['08'].objects.link(o);o.location=loc;o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
area('KEY • softbox quente',(-3,-4,8),1150,6,(1,.87,.72))
area('FILL • janela', (5,-1,6),850,5,(.81,.90,1))
area('RIM • recorte', (1,5,7),1350,4,(1,.91,.76))
def camera(n,loc,target,scale):
    d=bpy.data.cameras.new(n);d.type='ORTHO';d.ortho_scale=scale;o=bpy.data.objects.new(n,d);COL['08'].objects.link(o);o.location=loc;o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler();return o
cam=camera('CAM • desktop / area calma no topo',(6,-15,11),(.05,.7,1.25),10.0);sc.camera=cam
mobile=camera('CAM • mobile 3 por 2',(6,-15,11),(.05,.7,1.25),10.0)
sc.render.engine='CYCLES';sc.cycles.samples=args.samples;sc.cycles.use_denoising=True;sc.cycles.use_adaptive_sampling=True;sc.cycles.adaptive_min_samples=8;sc.cycles.adaptive_threshold=.02;sc.cycles.max_bounces=6;sc.cycles.diffuse_bounces=3;sc.cycles.glossy_bounces=3;sc.cycles.transmission_bounces=3;sc.cycles.volume_bounces=1
prefs=bpy.context.preferences.addons['cycles'].preferences
try:prefs.compute_device_type='METAL';prefs.get_devices()
except Exception:pass
devices=[(d.name,d.type) for d in prefs.devices]
gpu=[d for d in prefs.devices if d.type=='METAL']
for d in prefs.devices:d.use=(d.type=='METAL') if gpu else (d.type=='CPU')
sc.cycles.device='GPU' if gpu else 'CPU'
sc.render.threads_mode='AUTO'
sc.render.resolution_x=args.resolution;sc.render.resolution_y=args.resolution;sc.render.resolution_percentage=100
sc.render.image_settings.file_format='PNG';sc.render.image_settings.color_mode='RGB';sc.render.image_settings.color_depth='8'
sc.render.use_motion_blur=False
sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast';sc.view_settings.exposure=0;sc.view_settings.gamma=1
sc.render.film_transparent=False
for f,name in [(1,'Pedido'),(30,'Comanda'),(60,'Abre tampa'),(85,'Preparo'),(120,'Prato pronto / vapor'),(163,'Passe'),(190,'Mesa 08'),(217,'Reposicao oculta'),(241,'Loop / nao renderizar')]:sc.timeline_markers.new(name,frame=f)
sc['source_version']='Native rebuilt and saved in Blender 4.5.14 LTS; V2 opened read-only as reference.'
sc['story']='Um ratatouille para a mesa 08. Comanda impressa; ingredientes em bandeja articulada; preparo; vapor seguro; prato servido na mesa; cobertura e reposicao oculta.'
sc['render_color']='AgX medium high contrast; terracotta sRGB c33c18 converted to linear shader values.'
sc['motion_blur']='OFF: inspect raw motion and exact volume support; no subframe shutter expansion.'
# Retiming from the direction's 30 fps logical timeline to a native 60 fps master.
ratio=args.fps/30
if ratio!=1:
    for action in bpy.data.actions:
        for fc in action.fcurves:
            for pt in fc.keyframe_points:
                pt.co.x=1+(pt.co.x-1)*ratio
                pt.handle_left.x=1+(pt.handle_left.x-1)*ratio
                pt.handle_right.x=1+(pt.handle_right.x-1)*ratio
            fc.update()
    for marker in sc.timeline_markers:marker.frame=round(1+(marker.frame-1)*ratio)
    steam_driver.expression=steam_driver.expression.replace('frame',f'(1+(frame-1)/{ratio})')
sc.render.fps=args.fps;sc.frame_end=8*args.fps
controls['fps']=args.fps
sc.frame_set(1)
for a in bpy.data.screens:
    for ar in a.areas:
        if ar.type=='VIEW_3D':
            ar.spaces.active.region_3d.view_perspective='CAMERA';ar.spaces.active.overlay.show_overlays=False;ar.spaces.active.shading.type='MATERIAL'
try:bpy.ops.file.pack_all()
except Exception as e:print('PACK',str(e))
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'mawall-login-motion-v3-blender-4.5.14.blend'))
(ROOT/'review'/'build-report.json').write_text(json.dumps({'version':bpy.app.version_string,'devices':devices,'device':sc.cycles.device,'resolution':[args.resolution]*2,'fps':args.fps,'frames':8*args.fps,'objects':len(sc.objects),'font':str(font_path),'motion_blur':False},indent=2))
if args.review:
    sc.render.resolution_x=640;sc.render.resolution_y=640;sc.render.resolution_percentage=100;sc.cycles.samples=16
    for f in [1,48,82,106,135,187,216,240]:
        sc.frame_set(round(1+(f-1)*ratio));sc.render.filepath=str(ROOT/'review'/('key-%03d.png'%f));bpy.ops.render.render(write_still=True)
print('BUILD_COMPLETE',ROOT)
