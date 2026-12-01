"""Editable, texture-free Northern Song low-poly architecture. Run with Blender."""
import bpy
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets"
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
bpy.context.preferences.filepaths.save_version = 0

PALETTE = {
    "roof": (0.19, 0.25, 0.27, 1),
    "tile": (0.22, 0.28, 0.29, 1),
    "ridge": (0.15, 0.21, 0.22, 1),
    "wood": (0.27, 0.13, 0.08, 1),
    "beam": (0.37, 0.22, 0.14, 1),
    "wall": (0.64, 0.60, 0.47, 1),
    "stone": (0.46, 0.48, 0.42, 1),
    "lightStone": (0.61, 0.62, 0.53, 1),
    "dark": (0.09, 0.13, 0.12, 1),
    "cloth": (0.55, 0.32, 0.20, 1),
    "indigo": (0.115, 0.233, 0.245, 1),
    "linen": (0.67, 0.57, 0.39, 1),
    "wicker": (0.41, 0.25, 0.123, 1),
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
roof_material = bpy.data.materials.new("KilnGreyTile")
roof_material.diffuse_color = (.57, .62, .60, 1)
roof_material.roughness = .93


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
        if any(shade == PALETTE["roof"] for shade in self.colors):
            mesh.materials.append(roof_material)
            uv = mesh.uv_layers.new(name="RoofCoursing")
            for face, shade in zip(mesh.polygons, self.colors):
                if shade != PALETTE["roof"] or face.normal.z < .05:
                    continue
                face.material_index = 1
                along_x = abs(face.normal.y) >= abs(face.normal.x)
                for i in face.loop_indices:
                    co = mesh.vertices[mesh.loops[i].vertex_index].co
                    u, v = (co.x, co.y) if along_x else (co.y, co.x)
                    uv.data[i].uv = (u / .96, v / .84)
        obj["assetType"] = self.name
        obj["origin"] = "ground-center"
        return obj

    def place(self, piece, x=0, y=0, z=0, turn=0):
        offset = len(self.vertices)
        c, s = math.cos(turn), math.sin(turn)
        self.vertices.extend((x+c*a-s*b, y+s*a+c*b, z+h) for a, b, h in piece.vertices)
        self.faces.extend(tuple(i+offset for i in face) for face in piece.faces)
        self.colors.extend(piece.colors)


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
for i in range(7):
    left, right = -1.08+i*2.16/7, -1.08+(i+1)*2.16/7
    shade = "linen" if i in (1,5) else "cloth"
    market.poly([(left,-.85,.56),(right,-.85,.56),(right,-.57,.627),(left,-.57,.627),
                 (left,-.38,.73),(right,-.38,.73)], [(0,1,2,3),(3,2,5,4)], shade)
    market.box((left+right)/2,-.85,.53,right-left,.027,.06,shade)
for x in (-1.04, 1.04):
    market.box(x, -.80, .28, .05, .05, .56, "wood")
market.box(0, -.66, .24, 1.42, .23, .30, "beam")
for x in (-.46,0,.46):
    market.ring(x,-.68,.40,.16,.135,.08,"wicker",sides=10)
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
for side in (-1, 1):
    gate.box(side*.96, -.706, .09, .98, .085, .12, "stone")
    for tier in range(3):
        # Stepped arch stones frame the actual opening without placing a false door.
        gate.box(side*(.52-tier*.04), -.69, .80+tier*.08, .11, .12, .095, "lightStone")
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

dyer = Model("DyerStall")
for x in (-.79, .79):
    for y in (-.44, .44):
        dyer.box(x, y, .48, .045, .045, .96, "wood")
dyer.beam((-.90,.46,1.02),(.90,.46,1.02),.055,"beam")
for i in range(7):
    x0, x1 = -.92+i*1.84/7, -.92+(i+1)*1.84/7
    shade = "indigo" if i%3 else "linen"
    dyer.poly([(x0,-.57,.82),(x1,-.57,.82),(x1,.05,.875),(x0,.05,.875),
               (x0,.53,1.01),(x1,.53,1.01)], [(0,1,2,3),(3,2,5,4)], shade)
    dyer.box((x0+x1)/2, -.575, .77, x1-x0, .018, .10, shade)
dyer.box(0,-.24,.33,1.60,.50,.12,"beam")
for i in range(4):
    dyer.box(-.52+i*.33,-.25,.41+i%2*.025,.26,.38,.05, "indigo" if i%2 else "linen")
models.append(dyer.finish())

basket = Model("BasketStall")
basket.box(0,0,.19,1.63,.67,.16,"wood")
for x in (-.71,.71):
    basket.box(x,.21,.53,.065,.065,1.05,"beam")
basket.beam((-.9,.21,1.03),(.9,.21,1.03),.055,"beam")
for i in range(3):
    x = -.49+i*.49
    basket.ring(x,-.075,.28,.205,.169,.22,"wicker",sides=10)
    basket.ring(x,-.075,.48,.216,.168,.035,"linen",sides=10)
for x in (-.52,.52):
    basket.box(x,.19,.82,.35,.03,.37,"linen")
models.append(basket.finish())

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

# Compound roof masses are built in local coordinates; the client fits each
# finished kit to the original Feature polygon without moving the entrance.
def wing(width, depth, wall_height, rise, bays):
    piece = Model("Wing")
    piece.box(0, 0, .055, width, depth, .11, "stone")
    piece.facade(width-.16, depth-.22, .11, wall_height, bays)
    piece.roof(width+.06, depth+.05, .14+wall_height, rise)
    return piece


magistrate = Model("MagistrateHall")
for i in range(3):
    magistrate.box(0, 0, .055+i*.105, 3.30-i*.14, 2.00-i*.13, .11, "lightStone" if i == 2 else "stone")
magistrate.place(wing(2.82, 1.36, .77, .50, 5), y=.22, z=.32)
for x in (-1.31, -.9, .9, 1.31):
    magistrate.box(x, -.78, .74, .09, .09, .83, "wood")
    magistrate.box(x, -.78, 1.08, .23, .18, .11, "beam")
magistrate.box(0, -.78, 1.18, 2.85, .16, .13, "wood")
magistrate.roof(3.08, .83, 1.24, .13, -.58)
for i in range(4):
    magistrate.box(0, -.80-i*.125, .04*(4-i), 1.02, .18, .08*(4-i), "lightStone")
models.append(magistrate.finish())

gallery = Model("Gallery")
gallery.place(wing(2.90, .96, .63, .27, 5), y=.15)
for x in (-1.35, -.67, 0, .67, 1.35):
    gallery.box(x, -.63, .39, .058, .058, .76, "wood")
gallery.box(0, -.63, .78, 2.86, .13, .10, "beam")
gallery.roof(2.95, .56, .80, .095, -.49)
models.append(gallery.finish())

barracks = Model("Barracks")
barracks.box(0, 0, .045, 2.95, 1.18, .09, "stone")
barracks.box(0, .06, .37, 2.76, .87, .62, "wall")
for i in range(5):
    x = -1.12+i*.56
    barracks.box(x, -.39, .33, .29, .045, .48, "wood")
    barracks.box(x, -.424, .48, .26, .012, .15, "indigo")
    barracks.box(x+.235, -.39, .39, .047, .065, .63, "beam")
barracks.box(0, -.46, .67, 2.87, .14, .06, "beam")
barracks.roof(3.05, 1.22, .72, .28)
models.append(barracks.finish())

granary = Model("Granary")
for x in (-.98, -.32, .32, .98):
    for y in (-.40, .40):
        granary.box(x,y,.13,.16,.16,.26,"stone")
granary.box(0,0,.29,2.47,1.23,.11,"wood")
granary.box(0,.05,.68,2.22,.88,.71,"beam")
for z in (.42,.57,.72,.87):
    granary.box(0,-.405,z,2.24,.035,.036,"wood")
for x in (-1.06,-.69,-.34,.34,.69,1.06):
    granary.box(x,-.43,.67,.055,.065,.72,"linen")
for x in (-.71,.71):
    granary.box(x,-.438,.92,.34,.028,.12,"dark")
granary.box(0,-.46,.61,.41,.048,.53,"wood")
granary.roof(2.66,1.40,1.07,.36)
for i in range(3):
    granary.box(0,-.48-i*.12,.043*(3-i),.46,.18,.086*(3-i),"stone")
models.append(granary.finish())

stable = Model("Stable")
stable.box(0,0,.04,2.80,1.38,.08,"stone")
stable.box(0,.41,.37,2.48,.09,.68,"wall")
for x in (-1.23,-.61,0,.61,1.23):
    stable.box(x,-.45,.48,.063,.064,.89,"wood")
    stable.box(x,-.04,.28,.065,.81,.38,"beam")
stable.box(0,-.46,.91,2.62,.11,.10,"wood")
stable.roof(2.83,1.20,.95,.27,.04)
stable.box(0,-.65,.15,2.47,.24,.14,"beam")
stable.box(0,-.65,.228,2.33,.16,.025,"dark")
models.append(stable.finish())

workshop = Model("Workshop")
workshop.place(wing(1.65,1.12,.65,.31,3), x=-.42, y=.23)
workshop.box(.75,.03,.06,.96,1.30,.12,"stone")
workshop.cylinder(.78,.29,.12,.34,.56,"stone",sides=10,top_radius=.31)
workshop.cylinder(.78,.29,.68,.24,.35,"wall",sides=8,top_radius=.15)
workshop.ring(.78,.29,1.03,.16,.091,.08,"wood",sides=8)
workshop.box(.78,-.029,.34,.28,.048,.29,"dark")
workshop.box(-.47,-.51,.36,1.62,.29,.12,"beam")
for x in (-1.15,.19):
    workshop.box(x,-.51,.20,.083,.21,.40,"wood")
models.append(workshop.finish())

exchange = Model("Exchange")
exchange.place(wing(2.45,1.13,.78,.40,4),y=.25)
for x in (-1.14,0,1.14):
    exchange.box(x,-.67,.40,.07,.07,.80,"wood")
exchange.poly([(-1.27,-.75,.80),(1.27,-.75,.80),(1.27,-.22,1.02),(-1.27,-.22,1.02)],[(0,1,2,3)],"indigo")
exchange.box(0,-.70,.33,2.14,.27,.12,"beam")
for x in (-.80,-.35,.10):
    exchange.box(x,-.61,.445,.25,.16,.10,"linen")
exchange.cylinder(.76,-.62,.41,.12,.31,"wicker",sides=9)
models.append(exchange.finish())

lane = Model("LaneHouse")
lane.place(wing(1.62,.92,.60,.32,3),x=-.34,y=.16)
lane.place(wing(.89,.70,.43,.18,1),x=.82,y=-.04,turn=math.pi/2)
lane.box(-.61,-.43,.18,.60,.12,.15,"beam")
models.append(lane.finish())

court = Model("CourtyardHouse")
court.box(0,0,.026,2.64,1.80,.052,"wall")
court.place(wing(2.52,.76,.65,.30,3),y=.47,z=.05)
for sign in (-1,1):
    court.place(wing(1.07,.60,.46,.20,2),x=sign*.96,y=-.31,z=.05,turn=sign*math.pi/2)
    court.box(sign*.76,-.85,.18,.84,.08,.26,"wall")
court.box(0,-.82,.07,.64,.17,.075,"lightStone")
models.append(court.finish())

shrine = Model("ShrineCourt")
shrine.box(0,0,.045,2.62,2.04,.09,"stone")
shrine.place(wing(2.07,1.06,.71,.43,3),y=.34,z=.13)
for x in (-.89,-.47,.47,.89):
    shrine.box(x,-.28,.60,.085,.085,.84,"cloth")
shrine.box(0,-.28,1.02,2.03,.13,.13,"wood")
shrine.roof(2.30,.71,1.06,.18,-.19)
for sign in (-1,1):
    shrine.box(sign*1.20,0,.27,.085,1.86,.38,"wall")
    shrine.box(sign*.83,-.93,.27,.78,.09,.38,"wall")
shrine.cylinder(0,-.70,.10,.20,.10,"lightStone")
shrine.cylinder(0,-.70,.20,.15,.17,"wicker",top_radius=.20)
shrine.ring(0,-.70,.37,.215,.155,.05,"dark")
models.append(shrine.finish())

for name in ("GrainStack","Trough","LaundryFrame","Stele","ToolBench"):
    prop = Model(name)
    if name == "GrainStack":
        prop.box(0,0,.09,1.46,.83,.18,"wood")
        for x,y,z in ((-.39,-.18,.15),(.36,-.18,.15),(-.41,.22,.15),(.36,.22,.15),(0,.02,.46)):
            prop.cylinder(x,y,z,.27,.31,"linen",sides=9,top_radius=.22)
            prop.ring(x,y,z+.16,.265,.245,.035,"wicker",sides=9)
    elif name == "Trough":
        for x in (-.64,.64):
            prop.box(x,0,.17,.16,.46,.34,"wood")
        prop.box(0,0,.29,1.54,.50,.13,"stone")
        for y in (-.23,.23):
            prop.box(0,y,.43,1.55,.10,.26,"beam")
        prop.box(0,0,.37,1.40,.34,.04,"indigo")
    elif name == "LaundryFrame":
        for x in (-.86,.86):
            prop.box(x,0,.56,.06,.065,1.12,"wood")
            prop.beam((x,-.36,.03),(x,0,.58),.045,"beam")
        prop.beam((-.90,0,1.10),(.90,0,1.10),.04,"wood")
        for i in range(4):
            prop.box(-.62+i*.39,0,.80-i%2*.06,.32,.037,.58+i%2*.10,"indigo" if i%2==0 else "linen")
    elif name == "Stele":
        prop.box(0,0,.07,.88,.53,.14,"stone")
        prop.box(0,0,.18,.69,.40,.13,"lightStone")
        prop.box(0,0,.65,.48,.19,.83,"stone")
        prop.box(0,-.105,.65,.34,.025,.61,"lightStone")
        prop.roof(.67,.35,1.08,.12)
    else:
        for x in (-.67,.67):
            for y in (-.27,.27):
                prop.box(x,y,.32,.085,.09,.64,"wood")
        prop.box(0,0,.67,1.57,.72,.11,"beam")
        prop.cylinder(.38,0,.73,.21,.12,"stone")
        for i in range(3):
            prop.box(-.40+i*.14,.02,.76,.075,.53,.06,"dark")
    models.append(prop.finish())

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
