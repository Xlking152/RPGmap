"""Build the editable town cast and export both animated glTF props.

Run with Blender --background --factory-startup --python actors.py.
Assets are authored in metres on XY, facing -Y. glTF exports +Z forward.
"""

from collections import defaultdict
from dataclasses import dataclass
from math import acos, atan2, cos, pi, sin, tau
from pathlib import Path

import bpy
from mathutils import Vector


ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
FRAMES = (0, 6, 12, 18, 24)
MATERIALS = {}


@dataclass
class Leg:
    hip: object
    knee: object
    ankle: object
    rest_height: float
    length: float
    sole: float


def linear(value):
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def pigment(name, hex_code):
    if name in MATERIALS:
        return MATERIALS[name]
    rgb = tuple(linear(int(hex_code[i:i + 2], 16) / 255) for i in (0, 2, 4))
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*rgb, 1)
    material.use_nodes = True
    shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = 0.87
    MATERIALS[name] = material
    return material


def configure(obj, name, parent, position, material=None):
    obj.name = name
    obj.parent = parent
    obj.location = position
    if material:
        obj.data.materials.append(material)
    return obj


def joint(name, parent=None, position=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.empty_display_size = 0.08
    return configure(obj, name, parent, position)


def cube(name, parent, position, dimensions, material):
    bpy.ops.mesh.primitive_cube_add(size=1)
    obj = configure(bpy.context.object, name, parent, position, material)
    obj.scale = dimensions
    return obj


def oval(name, parent, position, radii, material, subdivisions=2):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdivisions, radius=1)
    obj = configure(bpy.context.object, name, parent, position, material)
    obj.scale = radii
    return obj


def taper(name, parent, bottom, top, radii, material, sides=8):
    start, end = Vector(bottom), Vector(top)
    delta = end - start
    bpy.ops.mesh.primitive_cone_add(vertices=sides, radius1=radii[0], radius2=radii[1], depth=delta.length)
    obj = configure(bpy.context.object, name, parent, (start + end) / 2, material)
    obj.rotation_euler = delta.to_track_quat("Z", "Y").to_euler()
    return obj


def mesh(name, parent, vertices, faces, material):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    return configure(obj, name, parent, (0, 0, 0), material)


def jacket(parent, linen):
    # Custom linen silhouette, with a slightly flared hem and narrow shoulders.
    rings = [(0.79, 0.235, 0.127), (1.04, 0.185, 0.119), (1.34, 0.225, 0.122), (1.41, 0.198, 0.100)]
    count = 12
    vertices = [(rx * cos(tau * i / count), ry * sin(tau * i / count), z - 0.95)
                for z, rx, ry in rings for i in range(count)]
    faces = [tuple(reversed(range(count)))]
    for ring in range(len(rings) - 1):
        for i in range(count):
            a, b = ring * count + i, ring * count + (i + 1) % count
            faces.append((a, b, b + count, a + count))
    faces.append(tuple(range((len(rings) - 1) * count, len(vertices))))
    mesh("Linen robe", parent, vertices, faces, linen)


def pose_angles(obj, angles, axis=0, frames=FRAMES):
    for frame, angle in zip(frames, angles):
        obj.rotation_euler[axis] = angle
        obj.keyframe_insert(data_path="rotation_euler", index=axis, frame=frame)


def make_leg(parent, prefix, position, material, foot_material, length, width, heel=0.07):
    upper_length = length * 0.55
    lower_length = length - upper_length - heel / 2
    hip = joint(f"{prefix} hip", parent, (position[0], position[1], position[2] - 0.08))
    knee = joint(f"{prefix} knee", hip, (0, 0, -upper_length))
    ankle = joint(f"{prefix} ankle", knee, (0, 0, -lower_length))
    taper(f"{prefix} thigh", hip, (0, 0, -upper_length), (0, 0, 0.015), (width * 0.70, width), material)
    taper(f"{prefix} shin", knee, (0, 0, -lower_length + heel / 2), (0, 0, 0.01), (width * 0.52, width * 0.73), material)
    oval(f"{prefix} foot", ankle, (0, -0.030, 0), (width * 0.76, width * 1.10, heel / 2), foot_material, 1)
    return Leg(hip, knee, ankle, hip.location.z, length, heel / 2)


def animate_leg(leg, phase, stride, clip_end=24):
    upper_length, lower_length = -leg.knee.location.z, -leg.ankle.location.z
    for frame in range(clip_end + 1):
        # Plant each foot on the ground during the back sweep; flex the knee for clearance on the return.
        t = phase + tau * frame / clip_end
        if stride:
            forward_offset = -stride * leg.length * 0.68 * cos(t)
            foot_height = leg.sole + 0.045 * max(0, sin(t))
            hip_height = leg.rest_height
        else:
            forward_offset = 0.055 * cos(phase)
            foot_height = leg.sole
            hip_height = leg.rest_height + 0.065
        leg.hip.location.z = hip_height
        leg.hip.keyframe_insert(data_path="location", index=2, frame=frame)
        drop = hip_height - foot_height
        knee_cos = (forward_offset ** 2 + drop ** 2 - upper_length ** 2 - lower_length ** 2) / (2 * upper_length * lower_length)
        knee_angle = -acos(max(-1, min(1, knee_cos)))
        hip_angle = atan2(forward_offset, drop) - atan2(lower_length * sin(knee_angle), upper_length + lower_length * cos(knee_angle))
        for obj, angle in ((leg.hip, hip_angle), (leg.knee, knee_angle), (leg.ankle, -hip_angle - knee_angle)):
            obj.rotation_euler.x = angle
            obj.keyframe_insert(data_path="rotation_euler", index=0, frame=frame)


def crate(parent):
    obj = joint("CargoCrate", parent, (0, -0.330, 0.285))
    boards = pigment("Crate boards", "94643c")
    binding = pigment("Crate bands", "614b36")
    for row in range(3):
        cube("Crate slat", obj, (0, 0, -0.082 + row * 0.082), (0.426, 0.21, 0.077), boards)
    cube("Crate lid", obj, (0, 0, 0.134), (0.443, 0.23, 0.032), boards)
    for x in (-0.141, 0.141):
        cube("Crate brace", obj, (x, -0.112, 0.014), (0.039, 0.018, 0.268), binding)
        cube("Crate lid brace", obj, (x, 0, 0.152), (0.039, 0.232, 0.013), binding)
    return obj


def store_action_tracks(root, name):
    for obj in objects_for(root):
        animation = obj.animation_data
        if not animation or not animation.action:
            continue
        action, slot = animation.action, animation.action_slot
        action.name = f"{name} | {obj.name}"
        # The glTF NLA baker samples full local TRS; fill constant components
        # so each track is independent of transforms left by other samplings.
        curves = action.layers[0].strips[0].channelbag(slot).fcurves
        start, end = action.frame_range
        for path in ("location", "rotation_euler", "scale"):
            for component in range(3):
                if not curves.find(path, index=component):
                    obj.keyframe_insert(data_path=path, index=component, frame=start)
                    obj.keyframe_insert(data_path=path, index=component, frame=end)
        track = animation.nla_tracks.new(prev=animation.nla_tracks[-1]) if animation.nla_tracks else animation.nla_tracks.new()
        track.name = name
        strip = track.strips.new(name, 0, action)
        strip.action_slot = slot
        strip.extrapolation = "NOTHING"
        track.mute = True
        animation.action = None


def preview_clip(root, name):
    for obj in objects_for(root):
        if obj.animation_data:
            for track in obj.animation_data.nla_tracks:
                track.mute = track.name != name


def animate_villager(root, torso, head, arms, legs, load):
    for name, clip_end, stride in (("Walk", 24, 0.47), ("Rest", 72, 0), ("Talk", 72, 0), ("Carry", 24, 0.31)):
        frames = tuple(clip_end * i // 4 for i in range(5))
        for i, frame in enumerate(frames):
            moving = name in {"Walk", "Carry"}
            swing = cos(tau * i / 4)
            torso.location.z = 0.95 + (0.024 if name == "Walk" else 0.014 if moving else 0.009) * (i % 2)
            torso.rotation_euler.z = (0.044 if name == "Walk" else 0.012) * swing
            torso.keyframe_insert(data_path="location", index=2, frame=frame)
            torso.keyframe_insert(data_path="rotation_euler", index=2, frame=frame)
            load.scale = (1, 1, 1) if name == "Carry" else (0.0001,) * 3
            load.keyframe_insert(data_path="scale", frame=frame)
        pose_angles(head, {
            "Walk": (0, -0.04, 0, -0.04, 0),
            "Rest": (0, 0.035, 0, -0.045, 0),
            "Talk": (0.05, -0.13, 0.02, -0.09, 0.05),
            "Carry": (-0.04, 0, -0.03, 0, -0.04),
        }[name], frames=frames)
        pose_angles(head, (0, 0.16, 0.22, -0.05, 0) if name == "Rest" else (0,) * 5, axis=2, frames=frames)
        for i, (arm, forearm) in enumerate(arms):
            if name == "Walk":
                angles = [-0.32 * cos(pi * i + tau * j / 4) for j in range(5)]
                bends = [-0.12 - 0.12 * max(0, -angle / 0.32) for angle in angles]
            elif name == "Carry":
                angles = [-0.43] * 5
                bends = [-0.88] * 5
            elif name == "Talk" and i == 1:
                angles = [-0.25, -0.86, -0.51, -0.70, -0.25]
                bends = [-0.28, -0.92, -0.68, -0.94, -0.28]
            else:
                angles = [-0.08, -0.10, -0.13, -0.09, -0.08]
                bends = [-0.15, -0.13, -0.17, -0.14, -0.15]
            pose_angles(arm, angles, frames=frames)
            pose_angles(forearm, bends, frames=frames)
        for i, leg in enumerate(legs):
            animate_leg(leg, i * pi, stride, clip_end)
        store_action_tracks(root, name)


def villager():
    root = joint("Villager")
    torso = joint("Breathing and stride", root, (0, 0, 0.95))
    linen = pigment("Villager Linen", "638772")
    skin = pigment("Skin", "c78c63")
    dark = pigment("Cloth Shoes and Belts", "382f2a")
    pants = pigment("Trousers", "61574e")
    trim = pigment("Unbleached Cloth", "cbb694")
    hat = pigment("Woven Straw", "c2a163")
    hat_edge = pigment("Straw Edge", "927747")
    bag = pigment("Satchel", "955b42")
    jacket(torso, linen)
    taper("Sash", torso, (0, 0, 0.145), (0, 0, 0.200), (0.201, 0.203), dark, 12).scale.y = 0.65
    taper("Crossed collar left", torso, (-0.03, -0.137, 0.28), (0.12, -0.104, 0.438), (0.022, 0.028), trim, 4)
    taper("Crossed collar right", torso, (-0.075, -0.098, 0.438), (0.015, -0.132, 0.365), (0.023, 0.027), trim, 4)
    taper("Satchel strap", torso, (0.168, -0.125, -0.027), (-0.131, -0.11, 0.437), (0.012, 0.013), dark, 5)
    oval("Leather satchel", torso, (0.178, -0.089, -0.025), (0.106, 0.073, 0.107), bag)
    oval("Neck", torso, (0, 0, 0.485), (0.074, 0.060, 0.082), skin)
    head = joint("Head turn", torso, (0, -0.005, 0.510))
    oval("Head", head, (0, 0, 0.095), (0.105, 0.092, 0.125), skin)
    oval("Hair", head, (0, 0.037, 0.159), (0.106, 0.081, 0.082), dark)
    oval("Nose", head, (0, -0.090, 0.082), (0.027, 0.027, 0.031), skin, 1)
    taper("Hat brim", head, (0, 0.005, 0.175), (0, 0.005, 0.196), (0.221, 0.221), hat_edge, 20)
    taper("Woven conical cap", head, (0, 0.005, 0.193), (0, 0.005, 0.332), (0.220, 0.028), hat, 20)
    arms, legs = [], []
    for side, sign in (("Left", -1), ("Right", 1)):
        arm = joint(f"{side} shoulder", torso, (sign * 0.19, 0, 0.368))
        arm.rotation_euler.y = sign * -0.14
        forearm = joint(f"{side} elbow", arm, (0, 0, -0.177))
        taper(f"{side} upper sleeve", arm, (0, 0, -0.186), (0, 0, 0.015), (0.079, 0.103), linen)
        taper(f"{side} lower sleeve", forearm, (0, 0, -0.156), (0, 0, 0.027), (0.072, 0.079), linen)
        taper(f"{side} cuff", forearm, (0, 0, -0.171), (0, 0, -0.139), (0.066, 0.075), trim)
        oval(f"{side} hand", forearm, (0, -0.009, -0.195), (0.044, 0.049, 0.062), skin)
        arms.append((arm, forearm))
        legs.append(make_leg(root, side, (sign * 0.106, 0, 0.845), pants, dark, 0.845, 0.082, 0.105))
    animate_villager(root, torso, head, arms, legs, crate(torso))
    return root


def canopy(parent, cloth, binding):
    count = 9
    rows = (0.03, 0.39, 0.78, 1.17, 1.56)
    vertices = [(0.691 * cos(pi * i / (count - 1)), y, 1.16 + 0.63 * sin(pi * i / (count - 1)))
                for y in rows for i in range(count)]
    faces = [(row * count + i, (row + 1) * count + i, (row + 1) * count + i + 1, row * count + i + 1)
             for row in range(len(rows) - 1) for i in range(count - 1)]
    shell = mesh("Canvas canopy", parent, vertices, faces, cloth)
    thick = shell.modifiers.new("Canvas thickness", "SOLIDIFY")
    thick.thickness = 0.018
    for row in range(len(rows)):
        points = vertices[row * count:(row + 1) * count]
        for index in range(len(points) - 1):
            taper("Canopy seam", parent, points[index], points[index + 1], (0.015, 0.015), binding, 5)


def wheel(parent, side, sign, wood, iron):
    radius = 0.58
    axis = joint(f"{side} wheel rotation", parent, (sign * 0.76, 0.86, radius))
    bpy.ops.mesh.primitive_torus_add(major_segments=24, minor_segments=6, major_radius=radius - 0.052, minor_radius=0.052)
    rim = configure(bpy.context.object, f"{side} wheel wooden rim", axis, (0, 0, 0), wood)
    rim.rotation_euler.y = pi / 2
    bpy.ops.mesh.primitive_torus_add(major_segments=24, minor_segments=5, major_radius=radius - 0.018, minor_radius=0.018)
    tire = configure(bpy.context.object, f"{side} iron tire", axis, (0, 0, 0), iron)
    tire.rotation_euler.y = pi / 2
    taper(f"{side} hub", axis, (-0.145, 0, 0), (0.145, 0, 0), (0.112, 0.112), iron, 10)
    for index in range(10):
        angle = tau * index / 10
        taper(f"{side} spoke {index + 1}", axis, (0, 0, 0), (0, 0.522 * cos(angle), 0.522 * sin(angle)), (0.031, 0.025), wood, 5)
    # One revolution per second at native scale; browser adjusts playback with travel speed.
    pose_angles(axis, [tau * i / 4 for i in range(len(FRAMES))])
    for curve in axis.animation_data.action.layers[0].strips[0].channelbag(axis.animation_data.action_slot).fcurves:
        for key in curve.keyframe_points:
            key.interpolation = "LINEAR"
    return axis


def horse_cart():
    root = joint("Horse and canvas wagon")
    wood = pigment("Oiled Cart Fir", "775436")
    dark_wood = pigment("Cart End Grain", "574032")
    iron = pigment("Oxidized Wheel Iron", "403c36")
    cloth = pigment("Wagon Canvas", "ddc28f")
    binding = pigment("Wagon Canvas Seams", "af8955")
    horse = pigment("Chestnut Horse", "8f5337")
    lower_leg = pigment("Chestnut Lower Leg", "683d2d")
    mane = pigment("Horse Mane", "362823")
    leather = pigment("Harness", "49352b")
    hay = pigment("Straw Straw", "c69d5b")
    sack = pigment("Grain Sacks", "b39872")
    cube("Wagon bed", root, (0, 0.79, 0.80), (1.28, 1.71, 0.13), dark_wood)
    for index in range(7):
        cube("Bed board", root, (-0.54 + 0.18 * index, 0.79, 0.875), (0.174, 1.67, 0.025), wood)
    for sign in (-1, 1):
        for level in range(3):
            cube("Wagon body planking", root, (sign * 0.639, 0.81, 0.94 + 0.091 * level), (0.064, 1.59, 0.087), wood)
        for y in (0.045, 0.80, 1.57):
            cube("Wagon side post", root, (sign * 0.668, y, 1.018), (0.065, 0.065, 0.35), dark_wood)
        taper("Harness shaft", root, (sign * 0.56, 0.47, 0.77), (sign * 0.37, -1.59, 0.91), (0.047, 0.032), wood)
    cube("Tailboard", root, (0, 1.61, 1.04), (1.29, 0.068, 0.32), wood)
    cube("Driver bench", root, (0, 0.02, 1.10), (1.19, 0.29, 0.079), dark_wood)
    taper("Wheel axle", root, (-0.89, 0.86, 0.58), (0.89, 0.86, 0.58), (0.066, 0.066), iron)
    wheels = [wheel(root, "Left", -1, wood, iron), wheel(root, "Right", 1, wood, iron)]
    for x, y in ((-0.35, 1.10), (0.22, 0.85), (0.23, 1.32)):
        oval("Laden sack", root, (x, y, 1.045), (0.251, 0.314, 0.198), sack)
    taper("Woven basket", root, (-0.31, 0.369, 0.885), (-0.31, 0.369, 1.195), (0.169, 0.201), hay, 12)
    canopy(root, cloth, binding)

    animal = joint("Horse stride", root, (0, -1.15, 0))
    oval("Horse barrel", animal, (0, 0, 1.075), (0.335, 0.668, 0.337), horse)
    oval("Horse shoulders", animal, (0, -0.37, 1.107), (0.313, 0.306, 0.381), horse)
    oval("Horse haunches", animal, (0, 0.391, 1.082), (0.319, 0.315, 0.334), horse)
    neck = joint("Horse head carriage", animal, (0, -0.46, 1.225))
    oval("Arched neck", neck, (0, -0.153, 0.238), (0.219, 0.280, 0.440), horse).rotation_euler.x = -0.40
    oval("Mane crest", neck, (0, -0.022, 0.351), (0.080, 0.182, 0.378), mane).rotation_euler.x = -0.44
    oval("Horse head", neck, (0, -0.364, 0.519), (0.149, 0.218, 0.166), horse).rotation_euler.x = 0.34
    oval("Horse foreface", neck, (0, -0.491, 0.438), (0.116, 0.183, 0.125), lower_leg).rotation_euler.x = 0.44
    oval("Muzzle", neck, (0, -0.578, 0.371), (0.115, 0.134, 0.082), mane)
    for sign in (-1, 1):
        taper("Horse ear", neck, (sign * 0.095, -0.272, 0.613), (sign * 0.139, -0.302, 0.807), (0.041, 0.014), lower_leg, 6)
        oval("Eye", neck, (sign * 0.135, -0.395, 0.527), (0.028, 0.033, 0.027), mane, 1)
        taper("Cheek strap", neck, (sign * 0.118, -0.525, 0.407), (sign * 0.143, -0.293, 0.587), (0.021, 0.024), leather, 5)
        taper("Rein", root, (sign * 0.125, -2.12, 1.63), (sign * 0.30, -0.107, 1.13), (0.009, 0.012), leather, 5)
    oval("Saddle blanket", animal, (0, -0.104, 1.324), (0.308, 0.375, 0.108), pigment("Tack Blanket", "a97a53"))
    taper("Girth", animal, (0, 0.015, 1.120), (0, -0.070, 1.120), (0.353, 0.353), leather, 12).scale.y = 0.86
    tail = joint("Tail sway", animal, (0, 0.647, 1.202))
    oval("Tail", tail, (0, 0.072, -0.280), (0.091, 0.114, 0.306), mane).rotation_euler.x = 0.35
    pose_angles(tail, [0.16, 0, -0.16, 0, 0.16], 1)
    pose_angles(neck, [0.015, -0.058, 0.015, -0.058, 0.015])
    legs = []
    for sign in (-1, 1):
        side = "Left" if sign < 0 else "Right"
        phase = 0 if sign < 0 else pi
        fore = make_leg(animal, f"{side} fore", (sign * 0.179, -0.420, 0.944), lower_leg, mane, 0.944, 0.084, 0.097)
        hind = make_leg(animal, f"{side} hind", (sign * 0.201, 0.370, 0.949), horse, mane, 0.949, 0.102, 0.105)
        legs.extend(((fore, phase, 0.42), (hind, phase + pi, 0.43)))
    for leg, phase, stride in legs:
        animate_leg(leg, phase, stride)
    store_action_tracks(root, "Roll")

    frames = (0, 24, 48, 72, 96)
    pose_angles(neck, (0.015, -0.092, -0.049, 0.046, 0.015), frames=frames)
    pose_angles(tail, (0, 0.24, -0.21, 0.09, 0), axis=1, frames=frames)
    for axis in wheels:
        pose_angles(axis, (0,) * 5, frames=frames)
    for leg, phase, _ in legs:
        animate_leg(leg, phase, 0, frames[-1])
    store_action_tracks(root, "Idle")
    return root


def objects_for(root):
    return [root, *root.children_recursive]


def merge_rigid_parts(root):
    # Bake leaf meshes only within their original joint and material.
    groups = defaultdict(list)
    for obj in objects_for(root):
        if (obj.type == "MESH" and len(obj.data.materials) == 1
                and not obj.modifiers and not obj.animation_data and not obj.children):
            groups[(obj.parent, obj.data.materials[0])].append(obj)
    replaced, merged = set(), []
    for (parent, material), members in groups.items():
        if len(members) < 2:
            continue
        vertices, faces = [], []
        for member in members:
            offset = len(vertices)
            vertices.extend(member.matrix_basis @ vertex.co for vertex in member.data.vertices)
            faces.extend(tuple(offset + index for index in polygon.vertices) for polygon in member.data.polygons)
        merged.append(mesh(f"{parent.name} | {material.name}", parent, vertices, faces, material))
        replaced.update(members)
    return replaced, merged


def export_asset(root, filename):
    bpy.context.view_layer.update()
    rest_transforms = {obj: (obj.location.copy(), obj.rotation_euler.copy(), obj.scale.copy()) for obj in objects_for(root)}
    replaced, temporary = merge_rigid_parts(root)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects_for(root):
        if obj not in replaced:
            obj.select_set(True)
    bpy.context.view_layer.objects.active = root
    try:
        bpy.ops.export_scene.gltf(
            filepath=str(ASSETS / filename), export_format="GLB", use_selection=True,
            export_animations=True, export_animation_mode="NLA_TRACKS", export_merge_animation="NLA_TRACK",
            export_yup=True, export_frame_range=False, export_force_sampling=True, export_anim_slide_to_zero=True,
            export_optimize_animation_keep_anim_object=True,
        )
    finally:
        # Blender's exporter restores animated world matrices. Restore local
        # coordinates explicitly before saving the editable parented model.
        for obj, (location, rotation, scale) in rest_transforms.items():
            obj.location, obj.rotation_euler, obj.scale = location, rotation, scale
        for obj in temporary:
            data = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.meshes.remove(data)


def studio(scene):
    scene.world = bpy.data.worlds.new("Warm ambient sky")
    scene.world.use_nodes = True
    background = next(node for node in scene.world.node_tree.nodes if node.type == "BACKGROUND")
    background.inputs["Color"].default_value = (0.28, 0.34, 0.41, 1)
    background.inputs["Strength"].default_value = 0.5
    cube("Studio ground", None, (0, 0, -0.055), (200, 200, 0.1), pigment("Studio clay", "937d62"))
    for name, position, energy, size in (
        ("Warm key", (-3, -4, 7), 1700, 4.5),
        ("Cool rim", (5, 4, 6), 1400, 6),
    ):
        light = bpy.data.lights.new(name, "AREA")
        light.energy, light.size = energy, size
        if name == "Warm key":
            light.color = (1, 0.87, 0.68)
        else:
            light.color = (0.72, 0.85, 1)
        obj = bpy.data.objects.new(name, light)
        bpy.context.collection.objects.link(obj)
        obj.location = position
        obj.rotation_euler = (Vector((0, 0, 0.7)) - obj.location).to_track_quat("-Z", "Y").to_euler()
    camera = bpy.data.cameras.new("Cast overview")
    camera.type = "ORTHO"
    camera.ortho_scale = 7.4
    obj = bpy.data.objects.new("Cast overview", camera)
    bpy.context.collection.objects.link(obj)
    obj.location = (6.8, -9, 5.45)
    obj.rotation_euler = (Vector((0, -0.1, 0.85)) - obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = obj
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 20
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1240, 740
    scene.render.resolution_percentage = 100


def main():
    ASSETS.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.frame_start, scene.frame_end = FRAMES[0], FRAMES[-1]
    person = villager()
    wagon = horse_cart()
    preview_clip(person, "Walk")
    preview_clip(wagon, "Roll")
    scene.frame_set(FRAMES[0])
    export_asset(person, "villager.glb")
    export_asset(wagon, "horse-cart.glb")
    scene.frame_set(FRAMES[0])
    person.location.x = -2
    wagon.location.x = 1
    studio(scene)
    bpy.ops.object.select_all(action="DESELECT")
    person.select_set(True)
    bpy.context.view_layer.objects.active = person
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "blender" / "town-cast.blend"), compress=True)


if __name__ == "__main__":
    main()
