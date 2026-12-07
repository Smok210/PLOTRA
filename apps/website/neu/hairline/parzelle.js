/**
 * Parzelle: a plot of land carrying eleven building volumes, bars and point
 * blocks, and one building window left unbuilt, drawn as a dashed outline.
 * The pointer is projected onto the ground, and every volume takes its
 * number of storeys from its distance to it, on its own spring. The volume
 * nearest the pointer takes the bright stroke and shows its storeys as rings;
 * at rest that is the plot's one tall house. The read-out is the density the
 * plot carries at that moment: floor area over plot area. The slider is the
 * radius of the rise, in world units.
 *
 * The pattern: a continuous field. Springs, a falloff by distance that ends
 * on a floor of one storey, a hit test on the ground plane (which never
 * moves), and a rest that is already a built plot.
 */
const {
  Cam, facing, fit, open, poly, prism, proj, ringAt, rings, rrect, run, unproj, spring, stepS,
  mk, pointer, put, register, disposer, solid,
} = HL;

const EXT = 122, PB = 4, FH = 6.5, SMAX = 7, HMAX = FH * SMAX;
/**
 * [x0, y0, x1, y1, storeys at rest], row by row from the far corner. Boxes
 * that share a row or a column are listed back to front, so the order of the
 * list is the paint order.
 */
const LOTS = [
  [8, 8, 58, 30, 3], [64, 8, 86, 30, 2], [92, 8, 114, 30, 1],
  [8, 36, 30, 86, 2], [36, 36, 58, 58, 5], [92, 36, 114, 58, 2],
  [36, 64, 86, 86, 1], [92, 64, 114, 86, 1],
  [8, 92, 30, 114, 1], [36, 92, 58, 114, 2], [64, 92, 114, 114, 1],
];
/** The building window nobody has built on yet. */
const OPEN = [64, 36, 86, 58];

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  const C = Cam(45, 0.5, 1.7);
  fit(C, [[0, 0, -PB], [EXT, EXT, -PB], [EXT, 0, -PB], [0, EXT, -PB], [8, 8, HMAX]], 200, 166);
  const P = proj(C), front = facing(C);
  let R = value, over = null;

  const g = mk("g", {}, svg);
  const [pr, pi] = rings(0, 0, EXT, EXT, 0.6, 2.4);
  put(solid(g), prism(P, front, pr, pi, -PB, 0));
  mk("path", { class: "nf dash", d: poly(ringAt(P, rrect(OPEN[0], OPEN[1], OPEN[2], OPEN[3], 0.4), 0)) }, g);

  const lots = LOTS.map(([x0, y0, x1, y1, s0]) => {
    const [ring, inner] = rings(x0, y0, x1, y1, 0.4, 1.2), el = solid(g);
    return {
      x0, y0, x1, y1, s0, s: s0, area: (x1 - x0) * (y1 - y0), ring, inner, face: run(ring, front),
      sp: spring(s0 * FH, { eps: 0.04 }), el, floors: mk("path", { class: "nf lo" }, el.g), drawn: "",
    };
  });
  const peak = lots.reduce((a, b) => (b.s0 > a.s0 ? b : a));
  let lit = peak;

  // A volume whose spring has not moved, and whose turn to be bright has not changed, keeps its paths.
  function draw(c) {
    const h = Math.max(0.6, c.sp.x), key = h + (c === lit ? "*" : "");
    if (key === c.drawn) return;
    c.drawn = key;
    put(c.el, prism(P, front, c.ring, c.inner, 0, h));
    c.el.sil.classList.toggle("hi", c === lit);
    // the storeys of the bright volume: one ring a floor, on the faces that look at the camera
    let d = "";
    if (c === lit) for (let z = FH; z < h - 2; z += FH) d += open(ringAt(P, c.face, z));
    c.floors.setAttribute("d", d);
  }

  const B = register(stage, (dt) => {
    let m = false;
    for (const c of lots) { if (stepS(c.sp, dt)) m = true; draw(c); }
    return m;
  });
  bag.add(B.unregister);

  function retarget() {
    let area = 0, best = peak, bd = 1e9;
    for (const c of lots) {
      if (!over) c.s = c.s0;
      else {
        // the distance from the pointer's ground point to the footprint, zero inside it
        const dx = Math.max(c.x0 - over[0], 0, over[0] - c.x1), dy = Math.max(c.y0 - over[1], 0, over[1] - c.y1);
        const d = Math.hypot(dx, dy);
        c.s = Math.round(1 + (SMAX - 1) * Math.max(0, 1 - d / R));
        if (d < bd) { bd = d; best = c; }
      }
      c.sp.t = c.s * FH;
      area += c.area * c.s;
    }
    lit = best;
    read.textContent = over ? "GFZ " + (area / (EXT * EXT)).toFixed(1).replace(".", ",") : "rest";
    B.wake();
  }

  bag.add(pointer(stage, {
    move: (p) => { over = unproj(C, p[0], p[1], 0); retarget(); },
    leave: () => { over = null; retarget(); },
  }));
  bag.add(() => svg.replaceChildren());

  return {
    set: (v) => { R = v; if (over) retarget(); },
    destroy: bag.dispose,
  };
}

hairline({
  name: "parzelle",
  means: "A plot and its building volumes: storeys rise around the pointer, and the read-out is the density the plot then carries.",
  rules: [1, 3, 5, 9],
  range: [36, 60, 90],
  tour: [[150, 166], [200, 178], [267, 209], null],
  mount,
});
