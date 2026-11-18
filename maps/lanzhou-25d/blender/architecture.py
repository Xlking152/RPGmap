"""Editable, texture-free Northern Song low-poly architecture. Run with Blender."""
import bpy
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets"
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)

PALETTE = {
    "roof": (0.19, 0.25, 0.27, 1),
    "tile": (0.29, 0.35, 0.35, 1),
    "ridge": (0.15, 0.21, 0.22, 1),
    "wood": (0.27, 0.13, 0.08, 1),
    "beam": (0.37, 0.22, 0.14, 1),
    "wall": (0.64, 0.60, 0.47, 1),
    "stone": (0.46, 0.48, 0.42, 1),
    "lightStone": (0.61, 0.62, 0.53, 1),
    "dark": (0.09, 0.13, 0.12, 1),
    "cloth": (0.55, 0.32, 0.20, 1),
    "leaf": (0.18, 0.29, 0.14, 1),
    "leafLight": (0.28, 0.38, 0.19, 1),
}
material = bpy.data.materials.new("ArchitectureVertexColor")
material.use_nodes = True
nodes = material.node_tree.nodes
color = nodes.new("ShaderNodeVertexColor")
color.layer_name = "Color"
shader = nodes.get("Principled BSDF")
material.node_tree.links.new(color.outputs["Color"], shader.inputs["Base Color"])
shader.inputs["Roughness"].default_value = 0.88


class Model:
    def __init__(self, name):
        self.name, self.vertices, self.faces, self.colors = name, [], [], []

    def poly(self, vertices, faces, shade):
        start = len(self.vertices)
        self.vertices.extend(vertices)
        self.faces.extend(tuple(start + index for index in face) for face in faces)
        self.colors.extend([PALETTE.get(shade, shade)] * len(faces))

    def box(self, x, y, z, width, depth, height, shade):
        w, d, h = width / 2, depth / 2, height / 2
        self.poly([(x + dx, y + dy, z + dz) for dx, dy, dz in [
            (-w, -d, -h), (w, -d, -h), (w, d, -h), (-w, d, -h),
            (-w, -d, h), (w, -d, h), (w, d, h), (-w, d, h)]],
            [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
             (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], shade)

    def beam(self, start, end, thickness, shade):
        from mathutils import Vector
        a, b = Vector(start), Vector(end)
        axis = (b - a).normalized()
        cross = axis.cross(Vector((0, 0, 1)))
        if cross.length < 0.1:
            cross = axis.cross(Vector((0, 1, 0)))
        u = cross.normalized() * thickness / 2
        v = axis.cross(u).normalized() * thickness / 2
        vertices = [tuple(p + du * u + dv * v) for p in (a, b)
                    for du, dv in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        self.poly(vertices, [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
                             (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], shade)

    def cylinder(self, x, y, z, radius, height, shade, sides=12, top_radius=None):
        top_radius = radius if top_radius is None else top_radius
        vertices = [(x+r*math.cos(2*math.pi*i/sides), y+r*math.sin(2*math.pi*i/sides), z+level*height)
                    for level, r in ((0, radius), (1, top_radius)) for i in range(sides)]
        faces = [tuple(reversed(range(sides))), tuple(range(sides, sides*2))]
        faces.extend((i, (i+1)%sides, (i+1)%sides+sides, i+sides) for i in range(sides))
        self.poly(vertices, faces, shade)

    def ring(self, x, y, z, outer, inner, height, shade, sides=12):
        vertices = [(x+r*math.cos(2*math.pi*i/sides), y+r*math.sin(2*math.pi*i/sides), z+level*height)
                    for level, r in ((0, outer), (1, outer), (1, inner), (0, inner)) for i in range(sides)]
        faces = []
        for i in range(sides):
            j = (i+1)%sides
            faces.extend(((i, j, j+sides, i+sides),
                          (i+sides, j+sides, j+2*sides, i+2*sides),
                          (i+2*sides, j+2*sides, j+3*sides, i+3*sides),
                          (i+3*sides, j+3*sides, j, i)))
        self.poly(vertices, faces, shade)

    def roof(self, width, depth, base, rise, center_y=0):
        w, d, r = width / 2, depth / 2, width * 0.31
        self.poly([(-w, center_y-d, base), (w, center_y-d, base),
                   (w, center_y+d, base), (-w, center_y+d, base),
                   (-r, center_y, base+rise), (r, center_y, base+rise)],
                  [(0, 1, 5, 4), (2, 3, 4, 5), (3, 0, 4), (1, 2, 5), (3, 2, 1, 0)], "roof")
        self.beam((-r-.04, center_y, base+rise+.025), (r+.04, center_y, base+rise+.025), .055, "ridge")
        for side in (-1, 1):
            self.beam((-w, center_y+side*d, base-.02), (w, center_y+side*d, base-.02), .055, "wood")
            count = max(9, round(width / .15))
            for i in range(count + 1):
                x = -r + 2*r*i/count
                self.beam((x, center_y, base+rise+.015),
                          (x * (w/r), center_y+side*d, base+.015), .012, "tile")
        for x in (-r, r):
            self.box(x, center_y, base+rise+.07, .09, .10, .12, "ridge")

    def facade(self, width, depth, base, height, bays=3):
        self.box(0, 0, base+height/2, width, depth, height, "wall")
        front = -depth/2-.012
        for i in range(bays+1):
            x = -width/2 + width*i/bays
            self.box(x, front, base+height/2, .065, .075, height+.04, "wood")
        self.box(0, front, base+height-.04, width+.06, .075, .07, "beam")
        self.box(0, front, base+.08, width+.06, .075, .07, "beam")
        for i in range(bays):
            x = -width/2 + width*(i+.5)/bays
            if i == bays//2:
                self.box(x, front-.026, base+.27, width/bays*.61, .045, .54, "wood")
                self.box(x, front-.052, base+.27, .018, .02, .5, "beam")
            else:
                ww = width/bays*.62
                self.box(x, front-.025, base+height*.56, ww, .04, height*.40, "dark")
                for j in range(4):
                    self.box(x-ww/2+ww*j/3, front-.052, base+height*.56, .018, .02, height*.40, "beam")
                self.box(x, front-.054, base+height*.56, ww, .02, .023, "beam")
        for side in (-1, 1):
            self.box(side*width/2, 0, base+height*.5, .055, depth+.04, .07, "beam")

    def finish(self):
        center_x = (min(v[0] for v in self.vertices) + max(v[0] for v in self.vertices)) / 2
        center_y = (min(v[1] for v in self.vertices) + max(v[1] for v in self.vertices)) / 2
        floor = min(v[2] for v in self.vertices)
        self.vertices = [(x-center_x, y-center_y, z-floor) for x, y, z in self.vertices]
        mesh = bpy.data.meshes.new(self.name + "Geometry")
        mesh.from_pydata(self.vertices, [], self.faces)
        mesh.update()
        attribute = mesh.color_attributes.new(name="Color", type="FLOAT_COLOR", domain="CORNER")
        for polygon, shade in zip(mesh.polygons, self.colors):
            for index in polygon.loop_indices:
                attribute.data[index].color = shade
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.collection.objects.link(obj)
        mesh.materials.append(material)
        obj["assetType"] = self.name
        obj["origin"] = "ground-center"
        return obj


models = []
house = Model("House")
house.box(0, 0, .05, 2.2, 1.22, .10, "stone")
house.facade(1.96, .92, .10, .68, 3)
house.roof(2.2, 1.22, .80, .38)
models.append(house.finish())

market = Model("Market")
market.box(0, 0, .04, 2.4, 1.45, .08, "stone")
market.facade(2.15, .88, .08, .73, 4)
market.roof(2.4, 1.18, .84, .36, .10)
market.box(0, -.60, .64, 2.16, .46, .055, "cloth")
market.box(0, -.82, .58, 2.16, .04, .12, "cloth")
for x in (-1.04, 1.04):
    market.box(x, -.80, .32, .05, .05, .64, "wood")
market.box(0, -.66, .24, 1.42, .23, .30, "beam")
models.append(market.finish())

hall = Model("Hall")
hall.box(0, 0, .07, 3.4, 1.75, .14, "stone")
hall.box(0, -.90, .035, 1.05, .32, .07, "lightStone")
hall.facade(2.98, 1.12, .14, .90, 5)
for x in (-1.42, -.72, 0, .72, 1.42):
    hall.box(x, -.73, .59, .075, .075, .90, "wood")
hall.box(0, -.73, .98, 3.10, .09, .10, "beam")
hall.roof(3.4, 1.75, 1.08, .52)
models.append(hall.finish())

gate = Model("Gate")
for side in (-1, 1):
    gate.box(side*1.00, 0, .52, 1.00, 1.3, 1.04, "stone")
    gate.box(side*1.00, -.67, .52, .88, .055, .85, "lightStone")
    for level in range(1, 5):
        gate.box(side*1.00, -.705, level*.20, .90, .012, .018, "stone")
    gate.box(side*.48, -.67, .49, .07, .08, .98, "wood")
gate.box(0, 0, 1.10, 3.0, 1.32, .18, "lightStone")
gate.facade(2.55, .94, 1.19, .56, 5)
gate.roof(3.05, 1.48, 1.80, .44)
models.append(gate.finish())

tower = Model("Tower")
tower.box(0, 0, .40, 1.50, 1.50, .80, "stone")
tower.box(0, 0, .83, 1.70, 1.70, .12, "lightStone")
tower.facade(1.12, 1.12, .89, .58, 3)
for side in (-1, 1):
    for x in (-.66, 0, .66):
        tower.box(x, side*.76, .98, .20, .17, .22, "stone")
        tower.box(side*.76, x, .98, .17, .20, .22, "stone")
tower.roof(1.70, 1.70, 1.51, .43)
models.append(tower.finish())

tree = Model("Tree")
tree.box(0, 0, .37, .12, .12, .74, "wood")
for x, y, z, rx, ry, rz, shade in [
    (0, 0, 1.12, .47, .45, .60, "leaf"),
    (-.34, -.13, .91, .38, .36, .43, "leaf"),
    (.35, -.06, .98, .36, .38, .46, "leafLight"),
    (-.10, .34, 1.07, .41, .36, .46, "leafLight"),
    (.12, -.30, 1.16, .37, .34, .40, "leafLight")]:
    vertices = [(x+rx*math.sin(math.pi*i/5)*math.cos(2*math.pi*j/9),
                 y+ry*math.sin(math.pi*i/5)*math.sin(2*math.pi*j/9),
                 z+rz*math.cos(math.pi*i/5)) for i in range(6) for j in range(9)]
    faces = [(i*9+j, (i+1)*9+j, (i+1)*9+(j+1)%9, i*9+(j+1)%9)
             for i in range(5) for j in range(9)]
    tree.poly(vertices, faces, shade)
models.append(tree.finish())

stall = Model("Stall")
for x in (-.78, .78):
    for y in (-.47, .47):
        stall.box(x, y, .45, .055, .055, .90, "wood")
stall.box(0, 0, .31, 1.60, .84, .10, "beam")
stall.poly([(-.90,-.57,.86),(.90,-.57,.86),(.90,.57,.86),(-.90,.57,.86),
            (-.90,0,1.02),(.90,0,1.02)],
           [(0,1,5,4),(2,3,4,5),(0,4,3),(1,2,5)], "cloth")
stall.box(0, -.57, .81, 1.80, .03, .12, "cloth")
for x in (-.48, 0, .48):
    stall.box(x, 0, .43, .34, .42, .14, "wall")
models.append(stall.finish())

bridge = Model("Bridge")
for i in range(26):
    bridge.box(0, -1.93+i*.154, .14, 1.20, .145, .10, "beam" if i%3 else "wood")
for x in (-.51, .51):
    bridge.box(x, 0, .06, .10, 4.0, .12, "wood")
    bridge.box(x, 0, .46, .055, 4.0, .055, "beam")
    for i in range(7):
        bridge.box(x, -1.90+i*.63, .29, .065, .065, .48, "wood")
models.append(bridge.finish())

courtyard_wall = Model("CourtyardWall")
courtyard_wall.box(0, 0, .055, 2.50, .36, .11, "stone")
courtyard_wall.box(0, 0, .43, 2.40, .22, .75, "wall")
for side in (-1, 1):
    courtyard_wall.box(side*1.15, 0, .44, .13, .29, .78, "stone")
    courtyard_wall.box(0, side*.115, .23, 2.38, .012, .025, "stone")
    courtyard_wall.box(0, side*.115, .61, 2.38, .012, .018, "lightStone")
courtyard_wall.roof(2.50, .40, .83, .105)
models.append(courtyard_wall.finish())

arbor = Model("Arbor")
arbor.box(0, 0, .035, 2.45, 1.55, .07, "stone")
for x in (-1.02, 1.02):
    for y in (-.55, .55):
        arbor.box(x, y, .10, .17, .17, .20, "lightStone")
        arbor.box(x, y, .70, .075, .075, 1.25, "wood")
        arbor.beam((x, y, 1.05), (x-math.copysign(.25, x), y, 1.29), .045, "beam")
for y in (-.55, .55):
    arbor.box(0, y, 1.27, 2.20, .09, .10, "beam")
arbor.roof(2.50, 1.60, 1.34, .31)
for x in (-.92, .92):
    arbor.box(x, 0, .38, .20, 1.08, .07, "beam")
models.append(arbor.finish())

well = Model("Well")
well.cylinder(0, 0, 0, .62, .07, "lightStone", sides=12)
well.cylinder(0, 0, .075, .37, .015, "dark", sides=12)
well.ring(0, 0, .07, .47, .34, .43, "stone")
well.ring(0, 0, .50, .51, .33, .095, "lightStone")
for x in (-.55, .55):
    well.box(x, 0, .67, .075, .075, 1.28, "wood")
well.box(0, 0, 1.28, 1.25, .10, .10, "beam")
well.beam((-.59, 0, 1.02), (.64, 0, 1.02), .085, "wood")
well.beam((.64, 0, 1.02), (.64, -.16, 1.02), .04, "beam")
well.beam((0, 0, .33), (0, 0, 1.02), .016, "cloth")
well.cylinder(0, 0, .24, .115, .17, "beam", sides=8, top_radius=.14)
well.ring(0, 0, .40, .15, .11, .035, "wood", sides=8)
models.append(well.finish())

rack = Model("Rack")
for x in (-.72, .72):
    for y in (-.27, .27):
        rack.box(x, y, .56, .06, .06, 1.12, "wood")
for z in (.12, .56, 1.01):
    for y in (-.21, 0, .21):
        rack.box(0, y, z, 1.56, .20, .055, "beam")
for x in (-.46, 0, .46):
    rack.box(x, .015, .32, .35, .41, .34, "wall")
    rack.box(x, -.20, .33, .37, .025, .035, "wood")
for x in (-.43, .23):
    rack.cylinder(x, 0, .59, .17, .28, "cloth", sides=8, top_radius=.12)
    rack.ring(x, 0, .61, .175, .16, .025, "wood", sides=8)
    rack.ring(x, 0, .81, .137, .12, .025, "wood", sides=8)
models.append(rack.finish())

harbor_boat = Model("HarborBoat")
hull = [(0, -1.80), (.38, -1.32), (.58, -.65), (.58, .90), (.33, 1.50),
        (0, 1.80), (-.33, 1.50), (-.58, .90), (-.58, -.65), (-.38, -1.32)]
n = len(hull)
vertices = [(x*.55, y*.87, .05) for x, y in hull] + [(x, y, .48) for x, y in hull]
harbor_boat.poly(vertices, [tuple(reversed(range(n)))] + [(i, (i+1)%n, (i+1)%n+n, i+n) for i in range(n)], "wood")
harbor_boat.poly([(x*.78, y*.82, .19) for x, y in hull], [tuple(range(n))], "beam")
for i, start in enumerate(hull):
    end = hull[(i+1)%n]
    harbor_boat.beam((*start, .49), (*end, .49), .055, "beam")
for y in (-.85, -.30, .30, .88):
    harbor_boat.box(0, y, .39, .89, .16, .065, "beam")
for x in (-.39, .39):
    harbor_boat.box(x, .35, .61, .045, .045, .44, "wood")
harbor_boat.poly([(-.46,-.14,.82),(.46,-.14,.82),(.46,.93,.82),(-.46,.93,.82),
                 (-.46,.39,1.03),(.46,.39,1.03)],
                [(0,1,5,4),(2,3,4,5),(0,4,3),(1,2,5)], "cloth")
harbor_boat.box(0, 1.57, .51, .07, .08, .15, "wood")
models.append(harbor_boat.finish())

jetty = Model("Jetty")
for y in (-1.38, -.48, .48, 1.38):
    for x in (-.69, .69):
        jetty.box(x, y, .28, .12, .12, .56, "wood")
for i in range(20):
    jetty.box(0, -1.425+i*.15, .23, 1.60, .14, .10, "beam" if i%4 else "wood")
for x in (-.65, .65):
    jetty.box(x, 0, .13, .10, 3.0, .12, "wood")
for side in (-1, 1):
    jetty.beam((side*.69, -.48, .47), (side*.69, 1.38, .47), .035, "cloth")
jetty.cylinder(.42, 1.08, .285, .12, .08, "cloth", sides=10)
models.append(jetty.finish())

stair = Model("Stair")
for i in range(5):
    height = (i+1)*.095
    y = -.60 + (i+.5)*.24
    stair.box(0, y, height/2, 1.60, .24, height, "stone")
    stair.box(0, y-.105, height-.012, 1.60, .03, .024, "lightStone")
models.append(stair.finish())

bpy.ops.object.select_all(action="DESELECT")
for obj in models:
    obj.select_set(True)
bpy.context.view_layer.objects.active = models[0]
bpy.context.scene.world.color = (.50, .55, .57)
bpy.ops.wm.save_as_mainfile(filepath=str(Path(__file__).with_suffix(".blend")))
options = dict(filepath=str(OUT / "architecture.glb"), export_format="GLB",
               use_selection=True, export_yup=True, export_normals=True,
               export_materials="EXPORT", export_colors=True)
valid = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
bpy.ops.export_scene.gltf(**{key: value for key, value in options.items() if key in valid})
print("ARCHITECTURE_ASSETS", [(obj.name, tuple(round(v, 3) for v in obj.dimensions), len(obj.data.polygons)) for obj in models])
