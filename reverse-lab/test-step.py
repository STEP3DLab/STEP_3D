"""Optional STEP cross-checks against Open CASCADE, offline.

Run python3 test-step.py with CadQuery 2.7 and Node installed. All temporary
fixtures are generated in this process. No additional application dependency.
"""
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import cadquery as cq


ROOT = Path(__file__).resolve().parent


def profiles():
    def plate():
        return cq.Workplane("XY").box(80, 60, 10).faces(">Z").workplane()

    def ring():
        return cq.Workplane("XY").circle(14).circle(12).extrude(30)

    def countersunk():
        return plate().cskHole(8, 16, 90)

    return {
        "block": cq.Workplane("XY").box(50, 40, 12),
        "drilled": cq.Workplane("XY").box(50, 40, 12).faces(">Z").workplane().hole(14),
        "rounded": (
            cq.Workplane("XY").box(80, 60, 10).edges("|Z").fillet(5)
            .faces(">Z").workplane().rect(58, 38, forConstruction=True).vertices()
            .hole(8).faces(">Z").workplane().hole(24)
        ),
        "sleeve": ring(),
        "ring": ring().faces(">Z").chamfer(0.5),
        "axle": cq.Workplane("XY").circle(14).extrude(30).faces(">Z").workplane().circle(12).extrude(10),
        "rounded_box": cq.Workplane("XY").box(30, 40, 10).edges().fillet(1),
        "ball": cq.Workplane("XY").sphere(10),
        "pin": cq.Workplane("XY").circle(14).extrude(30).edges("%Circle").fillet(2),
        "washer": cq.Workplane("XY").circle(14).circle(6).extrude(20).edges("%Circle").fillet(1),
        "counterbore": plate().cboreHole(8, 16, 3),
        "countersunk": countersunk(),
        "blind": plate().hole(8, 6),
        "slot": cq.Workplane("XY").box(50, 40, 12).faces(">Z").workplane().slot2D(30, 8).cutThruAll(),
        "chamfers": (
            cq.Workplane("XY").box(50, 40, 12).faces(">Z").workplane()
            .rect(34, 24, forConstruction=True).vertices().hole(6).edges(">Z").chamfer(1)
        ),
        "tilted": countersunk().rotate((0, 0, 0), (1, 2, 3), 23),
    }


def check():
    shapes = profiles()
    script = """
import {parseStep} from './step.mjs';
import {readFileSync} from 'node:fs';
const result = process.argv.slice(1).map(path => {
  const {cad} = parseStep(Uint8Array.from(readFileSync(path)).buffer);
  return [cad.volume_mesh_mm3, cad.size_mm];
});
console.log(JSON.stringify(result));
"""
    with TemporaryDirectory() as folder:
        paths = []
        for name, shape in shapes.items():
            path = str(Path(folder) / (name + ".step"))
            cq.exporters.export(shape, path)
            paths.append(path)
        output = subprocess.check_output(
            ["node", "--input-type=module", "-e", script, *paths],
            cwd=ROOT, text=True, timeout=90
        )
    for (name, shape), (volume, size) in zip(shapes.items(), json.loads(output), strict=True):
        solid = shape.val()
        bbox = solid.BoundingBox()
        size_error = max(abs(a - b) for a, b in zip((bbox.xlen, bbox.ylen, bbox.zlen), size, strict=True))
        volume_error = abs(volume / solid.Volume() - 1)
        print(f"{name:15} extents {size_error:.7f} mm, volume {volume_error:.5%}")
        # Fixture-specific regression thresholds, not general bounds.
        assert size_error < 0.002, name
        assert volume_error < 0.0006, name
    print(f"PASS STEP: {len(shapes)} analytic CAD solids versus Open CASCADE")


if __name__ == "__main__":
    check()
