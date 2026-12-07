/* Built by hairline/build-embed.mjs from hairline/{parzelle,geschosse,quartier}.js. Edit the sources, not this file. */

/* ---- parzelle ---- */
(() => {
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
})();

/* ---- geschosse ---- */
(() => {
/**
 * Geschosse: a house of five floor plates, standing a little apart, the top
 * one lifted like a lid. Each plate is a floor plan: a slab with a loggia cut
 * into its front (an entrance recess on the ground floor), the stair core
 * standing on it, and its partition walls as dim lines. The pointer's x
 * scrubs the gap between the plates, from a closed house to an exploded one;
 * its y picks a floor, which takes the bright edge and goes to the read-out.
 * Dashed drops join the corners while the plates are apart. The slider is the
 * widest gap, in world units.
 *
 * The pattern: scrub and pick. One spring for the gap (the pointer's x moves
 * every frame), a choice read from the target pose, never the pose on screen,
 * and a rest that is already a slight explode.
 */
const {
  Cam, clamp, facing, fillet, fit, poly, prism, proj, rings, seg, spring, stepS,
  mk, pointer, put, register, disposer, solid,
} = HL;

const N = 5, W = 120, D = 70, T = 2.5, H0 = 10, REST = 6, LID = 9, WIDEST = 24;
const CORE = [78, 40, 98, 56];
/** The partition walls, the same on every floor: the corridor wall, and four that cross it. */
const WALLS = [[6, 40, 78, 40], [60, 40, 60, D - 1.5], [30, 1.5, 30, 40], [88, 1.5, 88, 40], [98, 48, W - 1.5, 48]];
/** The three corners the dashed drops fall from: left, right and nearest, each on its rounded corner. */
const DROPS = [[0.15, D - 0.15], [W - 0.15, 0.15], [W - 0.15, D - 0.15]];

/** Floor i's outline: the ground floor has its entrance recessed on the right face; the others a loggia on the left face, alternating sides. */
function outline(i) {
  if (i === 0) return fillet([[0, 0], [W, 0], [W, 20], [W - 9, 20], [W - 9, 44], [W, 44], [W, D], [0, D]], [0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4]);
  const a = i % 2 ? 16 : 70, b = a + 34;
  return fillet([[0, 0], [W, 0], [W, D], [b, D], [b, D - 10], [a, D - 10], [a, D], [0, D]], [0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4]);
}

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let widest = value;

  // The camera is fitted to the widest explode the slider allows, so nothing leaves the frame.
  const C = Cam(45, 0.5, 1.36), top = ((N - 1) / 2) * (H0 + WIDEST);
  fit(C, [[0, 0, top + H0], [W, 0, top], [0, D, top], [W, D, -top], [W, 0, -top], [0, D, -top]], 200, 166);
  const P = proj(C), front = facing(C);
  const gap = spring(REST), lid = spring(LID);
  /** The underside of plate i when the gap is g and the lid is lifted by l. */
  const zOf = (i, g, l) => (i - (N - 1) / 2) * (H0 + g) + (i === N - 1 ? l : 0);

  const g = mk("g", {}, svg);
  const drops = mk("path", { class: "nf dash" }, g);
  const [cr, ci] = rings(CORE[0], CORE[1], CORE[2], CORE[3], 0.4, 1);
  const plates = [];
  for (let i = 0; i < N; i++) {
    const grp = mk("g", {}, g);
    plates.push({
      shape: outline(i), under: mk("path", {}, grp), face: mk("path", { class: "sil" }, grp),
      walls: mk("path", { class: "nf lo" }, grp), core: solid(grp), z: NaN,
    });
  }

  let pick = N - 1;
  function draw() {
    const z0 = zOf(0, gap.x, 0) + T, z1 = zOf(N - 1, gap.x, lid.x);
    drops.setAttribute("d", DROPS.map((q) => seg(P(q[0], q[1], z0), P(q[0], q[1], z1))).join(""));
    plates.forEach((p, i) => {
      const z = zOf(i, gap.x, lid.x);
      p.face.classList.toggle("hi", i === pick);
      if (z === p.z) return;
      p.z = z;
      p.under.setAttribute("d", poly(p.shape.map((q) => P(q[0], q[1], z))));
      p.face.setAttribute("d", poly(p.shape.map((q) => P(q[0], q[1], z + T))));
      p.walls.setAttribute("d", WALLS.map((w) => seg(P(w[0], w[1], z + T), P(w[2], w[3], z + T))).join(""));
      put(p.core, prism(P, front, cr, ci, z + T, z + H0));
    });
  }

  const B = register(stage, (dt) => {
    const a = stepS(gap, dt), b = stepS(lid, dt);
    draw();
    return a || b;
  });
  bag.add(B.unregister);

  const name = (i) => (i === 0 ? "EG" : "OG " + i);
  bag.add(pointer(stage, {
    move: (p) => {
      gap.t = widest * clamp((p[0] - 90) / 220, 0, 1);
      lid.t = 0;
      // the floor whose face, where the gap is going to, is nearest the pointer's height
      let best = 0, bd = 1e9;
      for (let i = 0; i < N; i++) {
        const d = Math.abs(P(W / 2, D / 2, zOf(i, gap.t, 0) + T)[1] - p[1]);
        if (d < bd) { bd = d; best = i; }
      }
      pick = best;
      read.textContent = name(pick);
      B.wake();
    },
    leave: () => { gap.t = REST; lid.t = LID; pick = N - 1; read.textContent = "rest"; B.wake(); },
  }));
  bag.add(() => svg.replaceChildren());

  return {
    set: (v) => { widest = v; },
    destroy: bag.dispose,
  };
}

hairline({
  name: "geschosse",
  means: "A house comes apart into its floor plans: across scrubs the gap between the plates, up and down picks a floor.",
  rules: [1, 3, 5, 6],
  range: [10, 18, 24],
  tour: [[110, 150], [300, 90], [300, 230], [200, 160], null],
  mount,
});
})();

/* ---- quartier ---- */
(() => {
/**
 * Quartier: six perimeter blocks round a green, on one rounded ground. Each
 * block is a ring of houses round its own sunken court; the green is a low
 * plate with a handful of trees. The block under the pointer stands up to
 * full height and takes the bright stroke; the others step away from it, the
 * nearer the farther, staggered outwards by their distance to it on the 700ms
 * lift curve. At rest one tree is bright; it gives the bright up to the block
 * the pointer picks. The slider is the stagger, in ms.
 *
 * The pattern: one of many. Tweens, a stagger by distance, and a hit test on
 * the blocks' resting volumes, so a block rising under the pointer cannot
 * flip the choice.
 */
const {
  Cam, facing, fit, open, poly, prism, proj, ringAt, rings, rrect, unproj, tdone, tset, tval, tween,
  flatDot, mk, place, pointer, put, register, disposer, solid,
} = HL;

const EXT = 136, M = 12, PB = 4, UP = 40, PUSH = 9, WING = 9, COURT = 3, TRIM = 6;
/** [x0, y0, x1, y1, height at rest], from the far corner: the order of the list is the paint order. */
const BLOCKS = [[0, 0, 88, 40, 14], [96, 0, 136, 40, 24], [0, 48, 40, 88, 18], [96, 48, 136, 88, 12], [0, 96, 40, 136, 10], [48, 96, 136, 136, 16]];
const GREEN = [48, 48, 88, 88], GH = 1.2;
const TREES = [[58, 58], [70, 55], [80, 63], [61, 72], [74, 76], [81, 81]];

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let stag = value;

  const C = Cam(45, 0.5, 1.3);
  fit(C, [[-M, -M, -PB], [EXT + M, EXT + M, -PB], [EXT + M, -M, -PB], [-M, EXT + M, -PB], [0, 0, UP], [-M, -M, 0]], 200, 166);
  const P = proj(C), front = facing(C);

  const g = mk("g", {}, svg);
  const [pr, pi] = rings(-M, -M, EXT + M, EXT + M, 0.6, 2.4);
  put(solid(g), prism(P, front, pr, pi, -PB, 0));

  const blocks = BLOCKS.map(([x0, y0, x1, y1, h0], n) => {
    // the green lies between the third block and the fourth, in depth
    if (n === 3) {
      const [gr, gi] = rings(GREEN[0], GREEN[1], GREEN[2], GREEN[3], 0.5, 2);
      put(solid(g), prism(P, front, gr, gi, 0, GH));
    }
    const grp = mk("g", {}, g);
    const court = rrect(x0 + WING, y0 + WING, x1 - WING, y1 - WING, 0.4);
    return {
      x0, y0, x1, y1, h0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, ring: rrect(x0, y0, x1, y1, 0.4, 6), court,
      // the court's floor, where it meets the two far wings: the far corner's arc, and the two walls short of the near ones
      seam: [[x0 + WING, y1 - WING - TRIM], ...court.slice(10, 15).map((q) => [q.u, q.v]), [x1 - WING - TRIM, y0 + WING]],
      body: mk("path", { class: "sil" }, grp), rim: mk("path", {}, grp), floor: mk("path", { class: "nf lo" }, grp),
      h: tween(h0), px: tween(0), py: tween(0),
    };
  });

  // the trees: dots lying on the green, one of them the bright mark at rest
  const trees = TREES.map((q, k) => {
    const el = flatDot(g, C, 2.3, k === 3 ? "dot" : "dot m");
    place(el, P(q[0], q[1], GH));
    blocks[3].body.parentNode.before(el);
    return el;
  });

  function draw(b, now) {
    const h = tval(b.h, now), dx = tval(b.px, now), dy = tval(b.py, now);
    const Q = (x, y, z) => P(x + dx, y + dy, z);
    b.body.setAttribute("d", prism(Q, front, b.ring, null, 0, h).sil);
    b.rim.setAttribute("d", poly(ringAt(Q, b.court, h)));
    b.floor.setAttribute("d", open(b.seam.map((q) => Q(q[0], q[1], h - COURT))));
  }

  const B = register(stage, (_dt, now) => {
    let moving = false;
    for (const b of blocks) { draw(b, now); if (!tdone(b.h, now) || !tdone(b.px, now) || !tdone(b.py, now)) moving = true; }
    return moving;
  });
  bag.add(B.unregister);

  /** The block whose resting volume holds the point: its roof, its middle or its foot, the nearest block first. -1 outside. */
  function hit(p) {
    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i];
      for (const z of [b.h0, b.h0 / 2, 0]) {
        const [x, y] = unproj(C, p[0], p[1], z);
        if (x > b.x0 - 2 && x < b.x1 + 2 && y > b.y0 - 2 && y < b.y1 + 2) return i;
      }
    }
    return -1;
  }

  let act = -1;
  /** Stands block a up (-1 puts them all back). The others step away from it, staggered by their distance to it, or to the one let go. */
  function setActive(a) {
    if (a === act) return;
    const now = performance.now(), o = blocks[a >= 0 ? a : act];
    act = a;
    blocks.forEach((b, i) => {
      const dx = b.cx - o.cx, dy = b.cy - o.cy, d = Math.hypot(dx, dy), delay = (d / 48) * stag;
      const m = a < 0 || i === a ? 0 : Math.min(PUSH, (PUSH * 48) / d) / d;
      tset(b.h, i === a ? UP : b.h0, now, delay);
      tset(b.px, dx * m, now, delay);
      tset(b.py, dy * m, now, delay);
      b.body.classList.toggle("hi", i === a);
    });
    trees[3].classList.toggle("m", a >= 0);
    read.textContent = a < 0 ? "rest" : "Baufeld " + (a + 1);
    B.wake();
  }

  bag.add(pointer(stage, { move: (p) => setActive(hit(p)), leave: () => setActive(-1) }));
  bag.add(() => svg.replaceChildren());

  return {
    set: (v) => { stag = v; },
    destroy: bag.dispose,
  };
}

hairline({
  name: "quartier",
  means: "Six blocks round a green: the one under the pointer stands up, and its neighbours step away in turn.",
  rules: [1, 2, 8, 10],
  range: [0, 40, 90],
  tour: [[156, 138], [288, 154], [178, 196], null],
  mount,
});
})();
