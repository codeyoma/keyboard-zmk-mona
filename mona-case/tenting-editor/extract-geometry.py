"""Extract plan and conservative floor-depth polygons for the browser editor."""

import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re

import numpy as np
import shapely
from shapely.affinity import affine_transform
from shapely.geometry import Polygon, box
import trimesh


def polygons(shape):
    for part in shapely.get_parts(shape):
        if part.geom_type == "Polygon" and part.area > 0.02:
            yield part


def ring(coords, transform):
    return np.round(transform(np.asarray(coords)[:-1, :2]), 4).tolist()


def paths(shape, transform):
    return [
        [ring(poly.exterior.coords, transform),
         *[ring(hole.coords, transform) for hole in poly.interiors]]
        for poly in polygons(shape)
    ]


def provenance(file):
    return {"file": file.name, "sha256": hashlib.sha256(file.read_bytes()).hexdigest()}


def part_geometry(mesh, original, side, magnet_design):
    # The photo shows the actual right half on the left. Both transforms
    # preserve scale and keep the thumb end at the top of the underside view.
    signs = np.array((-1, 1) if side == "right" else (1, -1))
    outline = np.array(original["outline"])
    origin = (outline[:, ::-1] * signs).min(axis=0)

    def transform(coords):
        return coords[:, ::-1] * signs - origin

    on_side = [part for part in mesh if (part.centroid[0] < -80) == (side == "left")]
    floor, = [part for part in on_side if len(part.faces) > 1000 and np.isclose(part.bounds[1, 2], 5)]
    rim, = [part for part in on_side if len(part.faces) > 1000 and part.is_volume
            and part.bounds[1, 2] > 10]
    upward = floor.triangles[floor.face_normals[:, 2] > 0.0001]
    # Round down, so sloped triangles never overstate available material.
    depth = np.floor((upward[:, :, 2].min(axis=1) + 0.00001) * 100) / 100
    floor_layers = []
    coverage = []
    for height in np.unique(depth):
        layer = shapely.union_all(shapely.polygons(upward[depth == height, :, :2]))
        floor_layers.extend(
            {"depth": float(height), "rings": item} for item in paths(layer, transform)
        )
        coverage.append(layer)

    # The original solid outer wall rises from Z=0 through the floor plane.
    rim_bottom = rim.triangles[np.isclose(rim.triangles[:, :, 2], 0, atol=.00001).all(axis=1)]
    rim_shape = shapely.union_all(shapely.polygons(rim_bottom[:, :, :2]))
    coverage.append(rim_shape)
    outline_shape = Polygon(outline)
    holes = [hole for hole in original["holes"] if Polygon(hole["outline"]).area > .05]
    # Exclude modeling seams and known openings, which are checked separately.
    coverage.extend(Polygon(hole["outline"]) for hole in holes)
    gaps = outline_shape.difference(shapely.union_all(coverage).buffer(.035))
    unresolved = [poly for poly in polygons(gaps) if poly.area > .15]
    width, length = np.ptp(transform(outline), axis=0)
    triangles = floor.triangles
    floor_faces = shapely.polygons(triangles[:, :, :2])
    features = []
    for hole in holes:
        points = np.array(hole["outline"])
        local_ring = transform(points).round(4).tolist()
        feature = {"kind": hole["type"], "ring": local_ring}
        local_shape = Polygon(local_ring)
        if hole["type"] == "opening":
            original_opening = Polygon(points)
            source_center = np.asarray(
                shapely.maximum_inscribed_circle(original_opening, tolerance=.00001).coords[0])
            center = transform(source_center[np.newaxis, :])[0]
            opening, _, notch = magnet_design.split_seat(
                source_center, original_opening, triangles, floor_faces)
            inner = (center[0] > width / 2) == (side == "right")
            design = {
                "center": np.round(center, 4).tolist(),
                "position": "inner" if inner else "outer",
                "diameter": magnet_design.base.DIAMETER,
                "seatDepth": magnet_design.base.SEAT_DEPTH,
                "depth": magnet_design.NOTCH_DEPTH,
                "ring": ring(opening.exterior.coords, transform),
                "notch": ring(notch.exterior.coords, transform),
            }
            if local_shape.bounds[3] < 25:
                feature["magnet"] = design
            else:
                feature["fixedMagnet"] = design
                feature["stockRing"] = local_ring
                feature["ring"] = design["ring"]
        features.append(feature)
    return {
        "origin": origin.round(6).tolist(),
        "signs": signs.tolist(),
        "height": round(rim.bounds[1, 2], 2),
        "size": [round(width, 4), round(length, 4)],
        "outline": transform(outline).round(4).tolist(),
        "rim": paths(rim_shape, transform),
        "holes": features,
        "floor": floor_layers,
        "unresolved": [item for poly in unresolved for item in paths(poly, transform)],
    }


def horizontal_surface(mesh, model, z, direction):
    triangles = mesh.triangles
    on_left = (triangles[:, :, 0] < -80).all(axis=1)
    flat = np.isclose(triangles[:, :, 2], z, atol=.00001).all(axis=1)
    facing = mesh.face_normals[:, 2] * direction > .99
    surface = shapely.union_all(shapely.polygons(triangles[on_left & flat & facing, :, :2]),
                                grid_size=.0001)
    origin_x, origin_y = model["origin"]
    sign_x, sign_y = model["signs"]
    local = affine_transform(surface, [0, sign_x, sign_y, 0, -origin_x, -origin_y])
    return shapely.set_precision(local, .0001)


def load_left_floor(cases, original, edited_file):
    left = cases["left"]
    edited = trimesh.load_mesh(edited_file)
    assert edited.bounds[1, 0] < -80
    original_base = horizontal_surface(original, left, 0, -1)
    edited_base = horizontal_surface(edited, left, 0, -1)
    original_outline = Polygon(max(polygons(original_base), key=lambda poly: poly.area).exterior)
    edited_outline = Polygon(max(polygons(edited_base), key=lambda poly: poly.area).exterior)
    extension, = polygons(edited_outline.difference(original_outline))
    depth = max(layer["depth"] for layer in cases["right"]["floor"])
    top = horizontal_surface(edited, left, depth, 1)
    assert edited_outline.is_valid and original_outline.difference(edited_outline).area < .02
    assert box(-1, 46, 22, 98).covers(extension) and extension.difference(top).area < .02
    assert all(extension.distance(Polygon(hole["ring"])) > .8 for hole in left["holes"])

    def local_coords(points):
        return points

    floor = {"depth": depth, "rings": paths(extension, local_coords)[0]}
    left["outline"] = ring(edited_outline.exterior.coords, local_coords)
    left["size"] = np.ptp(np.asarray(left["outline"]), axis=0).round(4).tolist()
    left["floor"].append(floor)
    left["floorExtension"] = floor
    left["editedSource"] = provenance(edited_file)


def totem_geometry(file):
    mesh = trimesh.load_mesh(file)
    bottom = float(mesh.bounds[0, 2])
    section = mesh.section(plane_origin=[0, 0, bottom + .01], plane_normal=[0, 0, 1])
    contours = sorted((Polygon(line[:, :2]) for line in section.discrete),
                      key=lambda shape: shape.area, reverse=True)
    min_x, _, max_x, max_y = contours[0].bounds
    min_y = contours[0].bounds[1]

    def transform(coords):
        return (coords - [min_x, max_y]) * [1, -1]

    return {
        "source": provenance(file),
        "size": mesh.extents.round(2).tolist(),
        "sliceAboveBottom": .01,
        "sliceSize": [round(max_x - min_x, 2), round(max_y - min_y, 2)],
        "rings": [ring(shape.exterior.coords, transform) for shape in contours if shape.area > .05],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    root = Path(__file__).resolve().parent
    parser.add_argument("mona_stl", type=Path)
    parser.add_argument("totem_stl", nargs="?", type=Path,
                        help="Reuse the embedded TOTEM section if the source file is omitted.")
    parser.add_argument("--left-stl", type=Path, default=root / "mona2-left-floor-extended.stl")
    args = parser.parse_args()
    source_editor = root.parent / "magsafe" / "position-editor" / "index.html"
    original = json.loads(re.search(
        r'id="source-geometry" type="application/json">\s*(.*?)\s*</script>',
        source_editor.read_text(), re.S)[1])
    magnet_builder = root.parent / "magsafe" / "v8-split-magnet-seat" / "build.py"
    spec = importlib.util.spec_from_file_location("split_magnet_seat", magnet_builder)
    magnet_design = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(magnet_design)
    stock = trimesh.load_mesh(args.mona_stl)
    parts = stock.split(only_watertight=False, repair=False)
    destination = root / "geometry-data.js"
    if args.totem_stl:
        totem = totem_geometry(args.totem_stl)
    else:
        existing = destination.read_text().split("window.caseGeometry = ", 1)[1]
        totem = json.loads(existing.strip().removesuffix(";"))["totem"]
    data = {
        "monaSource": provenance(args.mona_stl),
        "cases": {
            side: part_geometry(parts, original[side], side, magnet_design) for side in ("right", "left")
        },
        "totem": totem,
    }
    load_left_floor(data["cases"], stock, args.left_stl)
    destination.write_text(
        "/* Generated by extract-geometry.py. */\nwindow.caseGeometry = " +
        json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n")


if __name__ == "__main__":
    main()
