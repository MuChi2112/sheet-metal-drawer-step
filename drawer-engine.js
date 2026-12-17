// Dependency-free browser ES module. Dimensions are in mm; volume is in mm³.
// Generates a STEP AP214 analytic B-rep (not a mesh). No network or DOM access.

function number(name, value, fallback) {
  if (value == null || (typeof value === 'string' && !value.trim())) value = fallback;
  const result = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(result) || result < 0.01 || result > 100000) {
    throw new RangeError(`${name} must be a finite number from 0.01 to 100000 mm.`);
  }
  return result;
}

/** Validate inputs, apply defaults, and calculate the outer envelope and volume. */
export function drawerInfo(params = {}) {
  const width = number('Width', params.width);
  const length = number('Length', params.length);
  const height = number('Height', params.height);
  const thickness = number('Thickness', params.thickness);
  const bendRadius = number('Bottom bend radius', params.bendRadius, 1.5 * thickness);
  const hemRadius = number('Hem radius', params.hemRadius, 0.75 * thickness);
  const hemReturn = number('Hem return', params.hemReturn, Math.max(6, 3 * thickness));
  const [w, d, h, t, r, q, leg] = [width, length, height, thickness, bendRadius, hemRadius, hemReturn];
  if (Math.min(w, d) <= 2 * r + 0.01) {
    throw new RangeError('Inside width and length must each exceed twice the bottom bend radius by more than 0.01 mm.');
  }
  const z = h - q - t;
  if (z - leg <= r + 0.01) {
    throw new RangeError('Not enough height for the bottom bend and hem return. Increase height or reduce the bend or hem dimensions.');
  }
  const profile = t * (Math.PI / 4 * (2 * r + t) + (z - r + leg) + Math.PI / 2 * (2 * q + t));
  return {
    width, length, height, thickness, bendRadius, hemRadius, hemReturn,
    outsideWidth: w + 4 * (q + t), outsideLength: d + 4 * (q + t), outsideHeight: h + t,
    volume: (w - 2 * r) * (d - 2 * r) * t + 2 * ((w - 2 * r) + (d - 2 * r)) * profile,
  };
}

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const neg = a => a.map(v => -v);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];
const unit = a => { const length = Math.hypot(...a); return a.map(v => v / length); };
const sense = yes => yes ? '.T.' : '.F.';
const ref = id => `#${id}`;
const refs = ids => `(${ids.map(ref).join(',')})`;
function real(value) {
  const [mantissa, exponent] = String(value).split('e');
  return (mantissa.includes('.') ? mantissa : `${mantissa}.`)
    + (exponent === undefined ? '' : `E${exponent}`);
}
const tuple = values => `(${values.map(real).join(',')})`;

class Step {
  constructor() {
    this.entities = [];
    this.points = new Map();
    this.directions = new Map();
    this.vertices = new Map();
    this.edges = new Map();
    this.faces = [];
  }
  add(value) { return this.entities.push(value); }
  shared(map, key, value) {
    if (!map.has(key)) map.set(key, this.add(value));
    return map.get(key);
  }
  point(xyz) {
    const key = tuple(xyz);
    return this.shared(this.points, key, `CARTESIAN_POINT('',${key})`);
  }
  direction(xyz) {
    const key = tuple(xyz);
    return this.shared(this.directions, key, `DIRECTION('',${key})`);
  }
  vertex(xyz) {
    const pt = this.point(xyz);
    return this.shared(this.vertices, pt, `VERTEX_POINT('',#${pt})`);
  }
  axis(xyz, normal, tangent) {
    return this.add(`AXIS2_PLACEMENT_3D('',#${this.point(xyz)},#${this.direction(normal)},#${this.direction(tangent)})`);
  }
  plane(xyz, normal, tangent) {
    return this.add(`PLANE('',#${this.axis(xyz, normal, tangent)})`);
  }
  cylinder(center, axis, radial, radius) {
    return this.add(`CYLINDRICAL_SURFACE('',#${this.axis(center, axis, radial)},${real(radius)})`);
  }
  edge(start, end, arc) {
    const a = this.vertex(start), b = this.vertex(end);
    const key = a < b ? `${a}/${b}` : `${b}/${a}`;
    if (!this.edges.has(key)) {
      let curve;
      if (arc) {
        curve = this.add(`CIRCLE('',#${this.axis(arc.center, arc.axis, arc.radial)},${real(arc.radius)})`);
      } else {
        const dir = this.direction(unit(sub(end, start)));
        const vec = this.add(`VECTOR('',#${dir},1.)`);
        curve = this.add(`LINE('',#${this.point(start)},#${vec})`);
      }
      const id = this.add(`EDGE_CURVE('',#${a},#${b},#${curve},.T.)`);
      this.edges.set(key, {a, id, uses: 0, balance: 0});
    }
    return [this.edges.get(key), a];
  }
  face(loop, surface, sameSense = true) {
    const edges = loop.map((point, idx) => {
      const [edge, a] = this.edge(point, loop[(idx + 1) % loop.length]);
      const forward = edge.a === a;
      edge.uses++;
      edge.balance += forward ? 1 : -1;
      return this.add(`ORIENTED_EDGE('',*,*,#${edge.id},${sense(forward)})`);
    });
    const wire = this.add(`EDGE_LOOP('',${refs(edges)})`);
    const bound = this.add(`FACE_OUTER_BOUND('',#${wire},.T.)`);
    this.faces.push(this.add(`ADVANCED_FACE('',(#${bound}),#${surface},${sense(sameSense)})`));
  }
  finish() {
    // All loops must be outward, and every joined edge used in both directions.
    if (this.faces.length !== 46 || this.edges.size !== 116 || this.vertices.size !== 72
        || [...this.edges.values()].some(({uses, balance}) => uses !== 2 || balance !== 0)) {
      throw new Error('The drawer shell is not closed.');
    }
    const app = this.add("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
    this.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${app})`);
    const productContext = this.add(`PRODUCT_CONTEXT('',#${app},'mechanical')`);
    const product = this.add(`PRODUCT('Drawer','Drawer','',(#${productContext}))`);
    const formation = this.add(`PRODUCT_DEFINITION_FORMATION('','',#${product})`);
    const definitionContext = this.add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${app},'design')`);
    const definition = this.add(`PRODUCT_DEFINITION('design','',#${formation},#${definitionContext})`);
    const shape = this.add(`PRODUCT_DEFINITION_SHAPE('','',#${definition})`);
    this.add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#${product}))`);
    const mm = this.add('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))');
    const radians = this.add('(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))');
    const sr = this.add('(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())');
    const uncertainty = this.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-7),#${mm},'distance_accuracy_value','')`);
    const context = this.add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${uncertainty})) GLOBAL_UNIT_ASSIGNED_CONTEXT((${ref(mm)},${ref(radians)},${ref(sr)})) REPRESENTATION_CONTEXT('3D',''))`);
    const shell = this.add(`CLOSED_SHELL('',${refs(this.faces)})`);
    const solid = this.add(`MANIFOLD_SOLID_BREP('Drawer',#${shell})`);
    const origin = this.axis([0, 0, 0], Z, X);
    const representation = this.add(`ADVANCED_BREP_SHAPE_REPRESENTATION('Drawer',(#${origin},#${solid}),#${context})`);
    this.add(`SHAPE_DEFINITION_REPRESENTATION(#${shape},#${representation})`);
    return [
      'ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION(('Parametric sheet metal drawer'),'2;1');",
      `FILE_NAME('drawer.step','${new Date().toISOString().slice(0, 19)}',(''),(''),'Drawer STEP engine','','');`,
      "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));", 'ENDSEC;', 'DATA;',
      ...this.entities.map((value, i) => `#${i + 1}=${value};`),
      'ENDSEC;', 'END-ISO-10303-21;', '',
    ].join('\r\n');
  }
}

/** Resolve to ISO 10303-21 STEP text. Invalid input rejects with a RangeError. */
export async function generateStep(params) {
  const {width: w, length: d, height: h, thickness: t, bendRadius: r, hemRadius: q, hemReturn: leg} = drawerInfo(params);
  const z = h - q - t, cx = r + t + q;
  // The same ten-edge section as drawer.py, in local (outward, up) coordinates.
  const profile = [[0, 0], [r, r], [r, z], [cx + q + t, z], [cx + q + t, z - leg],
                   [cx + q, z - leg], [cx + q, z], [r + t, z], [r + t, r], [0, -t]];
  const floor = [[r, r], [w - r, r], [w - r, d - r], [r, d - r]];
  const normals = [neg(Y), X, Y, neg(X)];
  const tangent = [X, Y, neg(X), neg(Y)];
  const step = new Step();

  for (let side = 0; side < 4; side++) {
    const u = normals[side], v = tangent[side];
    const toWorld = ([x, y], [out, up]) => [x + u[0] * out, y + u[1] * out, up];
    const a = floor[side], b = floor[(side + 1) % 4];
    const start = profile.map(pt => toWorld(a, pt)), end = profile.map(pt => toWorld(b, pt));
    // STEP uses each circle's forward direction to select the correct arc,
    // especially when the two endpoints of a hem arc are diametrically opposed.
    const arcs = {
      0: [[0, r], r, neg(v), neg(Z), false],
      2: [[cx, z], q + t, v, neg(u), true],
      6: [[cx, z], q, neg(v), u, false],
      8: [[0, r], r + t, v, u, true],
    };
    for (const [i, [center, radius, axis, radial]] of Object.entries(arcs)) {
      const j = Number(i) + 1;
      step.edge(start[i], start[j], {center: toWorld(a, center), radius, axis, radial});
      step.edge(end[i], end[j], {center: toWorld(b, center), radius, axis, radial});
    }
    // No face along the tenth segment: the plate joins the side there.
    for (let i = 0; i < 9; i++) {
      const loop = [start[i], start[i + 1], end[i + 1], end[i]];
      const arc = arcs[i];
      if (arc) {
        const [center, radius, , radial, outward] = arc;
        step.face(loop, step.cylinder(toWorld(a, center), v, radial, radius), outward);
      } else {
        step.face(loop, step.plane(start[i], unit(cross(sub(start[i + 1], start[i]), v)), v));
      }
    }
    // Adjacent end caps share a thickness edge at each corner of the floor.
    step.face([...start].reverse(), step.plane(start[0], neg(v), u));
    step.face(end, step.plane(end[0], v, u));
  }
  const top = floor.map(([x, y]) => [x, y, 0]);
  const bottom = floor.map(([x, y]) => [x, y, -t]).reverse();
  step.face(top, step.plane(top[0], Z, X));
  step.face(bottom, step.plane(bottom[0], neg(Z), X));
  return step.finish();
}
