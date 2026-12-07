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
