"""Parametric open-top sheet-metal drawer. All dimensions are millimeters."""
import argparse
from io import BytesIO
import math
from pathlib import Path
import sys

from OCP.gp import gp_Pnt, gp_Vec
from OCP.GC import GC_MakeArcOfCircle
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeWire, BRepBuilderAPI_MakeFace
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakePrism
from OCP.BRepAlgoAPI import BRepAlgoAPI_Fuse
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepBndLib import BRepBndLib
from OCP.Bnd import Bnd_Box
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.ShapeUpgrade import ShapeUpgrade_UnifySameDomain
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Writer, STEPControl_Reader, STEPControl_AsIs


def dimensions(args):
    w, d, h, t = args.width, args.length, args.height, args.thickness
    r = 1.5 * t if args.bend_radius is None else args.bend_radius
    q = 0.75 * t if args.hem_radius is None else args.hem_radius
    leg = max(6, 3 * t) if args.hem_return is None else args.hem_return
    vals = w, d, h, t, r, q, leg
    if any(not math.isfinite(v) or not 0.01 <= v <= 100000 for v in vals):
        raise ValueError('All inputs must be finite and within 0.01 to 100000 mm.')
    if min(w, d) <= 2 * r + 0.01:
        raise ValueError('Inside width and length must both exceed twice the bottom bend radius.')
    if h - q - t - leg <= r + 0.01:
        raise ValueError('Not enough height for the bends and the hem return. Increase height or reduce the bend/hem dimensions.')
    return vals


def side(p, sweep, h, t, r, q, leg):
    """Sweep a constant-thickness cross section, with a 90 degree bottom bend
    and a 180 degree outward open hem, along one edge of the bottom."""
    z = h - q - t
    cx = r + t + q
    k = math.sqrt(0.5)
    wire = BRepBuilderAPI_MakeWire()

    def line(a, b):
        wire.Add(BRepBuilderAPI_MakeEdge(p(*a), p(*b)).Edge())

    def arc(a, m, b):
        c = GC_MakeArcOfCircle(p(*a), p(*m), p(*b)).Value()
        wire.Add(BRepBuilderAPI_MakeEdge(c).Edge())

    A, B, C = (0, 0), (r, r), (r, z)
    D, E = (cx + q + t, z), (cx + q + t, z - leg)
    F, G = (cx + q, z - leg), (cx + q, z)
    I, J, K = (r + t, z), (r + t, r), (0, -t)
    arc(A, (r * k, r - r * k), B)
    line(B, C)
    arc(C, (cx, z + q + t), D)
    line(D, E)
    line(E, F)
    line(F, G)
    arc(G, (cx, z + q), I)
    line(I, J)
    arc(J, ((r + t) * k, r - (r + t) * k), K)
    line(K, A)
    face = BRepBuilderAPI_MakeFace(wire.Wire()).Face()
    return BRepPrimAPI_MakePrism(face, sweep).Shape()


def make_model(vals):
    w, d, h, t, r, q, leg = vals
    shape = BRepPrimAPI_MakeBox(gp_Pnt(r, r, -t), w - 2 * r, d - 2 * r, t).Shape()
    sides = (
        (lambda x, z: gp_Pnt(r - x, r, z), gp_Vec(0, d - 2 * r, 0)),
        (lambda x, z: gp_Pnt(w - r + x, r, z), gp_Vec(0, d - 2 * r, 0)),
        (lambda x, z: gp_Pnt(r, r - x, z), gp_Vec(w - 2 * r, 0, 0)),
        (lambda x, z: gp_Pnt(r, d - r + x, z), gp_Vec(w - 2 * r, 0, 0)),
    )
    for p, sweep in sides:
        flange = side(p, sweep, h, t, r, q, leg)
        fuse = BRepAlgoAPI_Fuse(shape, flange)
        if not fuse.IsDone():
            raise ValueError('CAD kernel could not join a wall and its bottom bend.')
        shape = fuse.Shape()
    unify = ShapeUpgrade_UnifySameDomain(shape, True, True, False)
    unify.Build()
    return unify.Shape()


def verify(shape, vals):
    w, d, h, t, r, q, leg = vals
    if shape.IsNull() or not BRepCheck_Analyzer(shape).IsValid():
        raise ValueError('The CAD kernel found invalid geometry.')
    exp = TopExp_Explorer(shape, TopAbs_SOLID)
    count = 0
    while exp.More():
        count += 1
        exp.Next()
    if count != 1:
        raise ValueError(f'Expected one solid, found {count}.')
    bounds = Bnd_Box()
    BRepBndLib.AddOptimal_s(shape, bounds, False, False)
    lo, hi = bounds.CornerMin(), bounds.CornerMax()
    actual = tuple(v for pt in (lo, hi) for v in (pt.X(), pt.Y(), pt.Z()))
    over = 2 * (q + t)
    expected = (-over, -over, -t, w + over, d + over, h)
    if max(abs(a - b) for a, b in zip(actual, expected)) > 1e-4:
        raise ValueError(f'Unexpected envelope: {actual!r}; expected {expected!r}.')
    props = GProp_GProps()
    BRepGProp.VolumeProperties_s(shape, props)
    volume = props.Mass()
    bottom_area = (w - 2 * r) * (d - 2 * r)
    z = h - q - t
    profile_area = math.pi / 4 * ((r + t)**2 - r**2) + (z - r + leg) * t + math.pi / 2 * ((q + t)**2 - q**2)
    expected_volume = bottom_area * t + 2 * (w + d - 4 * r) * profile_area
    if not math.isclose(volume, expected_volume, rel_tol=1e-7, abs_tol=1e-5):
        raise ValueError(f'Unexpected volume: {volume:g}; expected {expected_volume:g}.')
    return w + 2 * over, d + 2 * over, h + t, volume


def generate(args):
    vals = dimensions(args)
    shape = make_model(vals)
    verify(shape, vals)
    dest = Path(args.output).expanduser().resolve()
    if dest.suffix.lower() not in ('.stp', '.step'):
        raise ValueError('Output file extension must be .step or .stp.')
    if not dest.parent.is_dir():
        raise ValueError('The destination directory does not exist.')
    stream = BytesIO()
    writer = STEPControl_Writer()
    if writer.Transfer(shape, STEPControl_AsIs) != IFSelect_RetDone or writer.WriteStream(stream) != IFSelect_RetDone:
        raise ValueError('STEP export failed.')
    reader = STEPControl_Reader()
    data = stream.getvalue()
    if not data.startswith(b'ISO-10303-21;'):
        raise ValueError('STEP data is empty or malformed.')
    if reader.ReadStream('drawer.step', BytesIO(data)) != IFSelect_RetDone or reader.TransferRoots() != 1:
        raise ValueError('STEP round-trip import failed.')
    ow, od, oh, volume = verify(reader.OneShape(), vals)
    dest.write_bytes(data)
    print(f'VERIFIED: 1 valid solid | outside W x L x H: {ow:g} x {od:g} x {oh:g} mm | volume: {volume:.3f} mm^3')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--length', type=float, required=True, help='inside length/depth')
    p.add_argument('--width', type=float, required=True, help='inside width')
    p.add_argument('--height', type=float, required=True, help='inside floor to highest point on the rim')
    p.add_argument('--thickness', type=float, required=True)
    p.add_argument('--bend-radius', type=float)
    p.add_argument('--hem-radius', type=float)
    p.add_argument('--hem-return', type=float)
    p.add_argument('--output', required=True)
    try:
        generate(p.parse_args())
    except (ValueError, OSError, RuntimeError, TypeError) as ex:
        print(f'ERROR: {ex}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
