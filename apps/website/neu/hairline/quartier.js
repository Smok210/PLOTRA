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
