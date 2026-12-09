// 3D-Szenen: Grundstück mit Baukörper-Varianten (Hero) und das Zeichen (KI-Abschnitt).
// Wird mit esbuild zu assets/js/scenes.js gebündelt.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const gsap = window.gsap;

function boot(canvas, setup) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (e) {
    canvas.style.display = 'none';
    return;
  }
  // höchstens 1,5-fach: auf Retina sonst mehr als doppelt so viele Pixel je Bild, ohne sichtbaren Gewinn bei weichen Szenen
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const api = setup(renderer);
  let visible = false, raf = 0, w = 0, h = 0;
  const clock = new THREE.Clock();
  const size = () => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    w = r.width; h = r.height;
    renderer.setSize(w, h, false);
    api.resize(w, h);
  };
  const loop = () => {
    raf = 0;
    if (!visible) return;
    api.tick(clock.getElapsedTime(), Math.min(clock.getDelta(), 0.05));
    renderer.render(api.scene, api.camera);
    if (!reduce || api.dirty()) raf = requestAnimationFrame(loop);
  };
  new ResizeObserver(() => { size(); if (!raf) loop(); }).observe(canvas);
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible && !raf) loop(); }).observe(canvas);
  size();
}

/* ---------------- Hero: Stadtmodell mit Gelände ---------------- */
function siteScene(renderer) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // Die Schattenkarte wird nur neu gezeichnet, solange sich Baukörper bewegen (Auftakt, Variantenwechsel).
  // Die Sonne dreht mit der Stadt (siehe unten), deshalb bleibt die Karte beim Schwenken gültig.
  renderer.shadowMap.autoUpdate = false;
  let shadowUntil = Infinity; // bis zum Auftakt jedes Bild
  const shadowFor = (s) => { shadowUntil = Math.max(shadowUntil === Infinity ? 0 : shadowUntil, performance.now() + s * 1000); };
  const FOG = 0xeef2f3;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(FOG, 330, 820);
  const camera = new THREE.PerspectiveCamera(28, 1, 10, 1600);
  const CAM = new THREE.Vector3(192, 112, 224), LOOK = new THREE.Vector3(-46, 4, -22);
  camera.position.copy(CAM); camera.lookAt(LOOK);

  const hemi = new THREE.HemisphereLight(0xffffff, 0xd3dde2, 1.75);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(-150, 190, 60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -300, right: 300, top: 300, bottom: -300, near: 1, far: 700 });
  sun.shadow.radius = 6; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.8;
  const world = new THREE.Group();
  scene.add(world);
  world.add(sun, sun.target); // Sonne dreht mit: Schatten liegen fest auf dem Modell
  const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0, ...o });
  const rnd = (() => { let s = 11; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

  // ---- Gelände: in der Stadt eben, nach außen Hügel; zur Kamera hin flach, damit nichts die Sicht verstellt
  const FLAT = 238, CITY = 205;
  const away = new THREE.Vector2(-CAM.x, -CAM.z).normalize();
  function ground(x, z) {
    const r = Math.hypot(x, z);
    const k = sstep(FLAT, 540, r);
    if (!k) return 0;
    const dir = (x * away.x + z * away.y) / (r || 1);
    const side = 0.12 + 0.88 * sstep(-0.55, 0.75, dir);
    const n = Math.sin(x * 0.011 + 0.6) * Math.cos(z * 0.013 - 0.4) * 0.55 + Math.sin((x + z) * 0.007 + 2) * 0.45 + Math.sin(x * 0.029) * Math.sin(z * 0.025) * 0.16;
    return k * side * (30 + 24 * n) + k * k * side * 26;
  }
  const SIZE = 1500, SEG = 220;
  const tGeo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  tGeo.rotateX(-Math.PI / 2);
  const tp = tGeo.attributes.position;
  for (let i = 0; i < tp.count; i++) tp.setY(i, ground(tp.getX(i), tp.getZ(i)));
  tGeo.computeVertexNormals();
  const LINE = { value: new THREE.Color(0.55, 0.63, 0.65) };
  const tMat = mat(0xf1f4f4);
  // Höhenlinien wie bei einem Schichtenmodell
  tMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = position.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vH;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float hStep = 3.2;
        float f = fract(vH / hStep);
        float dl = min(f, 1.0 - f) * hStep / max(fwidth(vH), 0.0001);
        float ln = (1.0 - smoothstep(0.0, 1.3, dl)) * smoothstep(0.4, 1.6, vH);
        diffuseColor.rgb = mix(diffuseColor.rgb, uLine, ln * 0.8);`).replace('#include <common>', '#include <common>\nuniform vec3 uLine;');
    sh.uniforms.uLine = LINE;
  };
  const terrain = new THREE.Mesh(tGeo, tMat);
  terrain.receiveShadow = true;
  world.add(terrain);

  // ---- Bausteine
  const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
  const boxEdges = new THREE.EdgesGeometry(box);
  const gable = (() => {
    const v = [[-0.5, 0, -0.5], [0.5, 0, -0.5], [-0.5, 0, 0.5], [0.5, 0, 0.5], [-0.5, 1, 0], [0.5, 1, 0]];
    const f = [[2, 3, 5], [2, 5, 4], [1, 0, 4], [1, 4, 5], [0, 2, 4], [3, 1, 5]];
    const p = []; f.forEach((t) => t.forEach((i) => p.push(...v[i])));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); return g;
  })();
  const gableEdges = new THREE.EdgesGeometry(gable);
  const clay = mat(0xf7f9f9), roofMat = mat(0xeceff0), padMat = mat(0xf9fbfb);
  const lineMat = new THREE.LineBasicMaterial({ color: 0x93a5a6, transparent: true, opacity: 0.5 });
  const faint = new THREE.LineBasicMaterial({ color: 0x93a5a6, transparent: true, opacity: 0.22 });
  const F = 3.2;
  // Geschosslinien für eine Einheitsbox mit n Geschossen
  const floorCache = {};
  const floorLines = (n) => floorCache[n] || (floorCache[n] = (() => {
    const p = [];
    for (let i = 1; i < n; i++) { const y = i / n; p.push(-0.5, y, 0.5, 0.5, y, 0.5, 0.5, y, 0.5, 0.5, y, -0.5, 0.5, y, -0.5, -0.5, y, -0.5, -0.5, y, -0.5, -0.5, y, 0.5); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); return g;
  })());
  const part = (parent, geo, edg, m, x, y, z, w, h, d, lines = lineMat) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z); mesh.scale.set(w, h, d);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.add(new THREE.LineSegments(edg, lines));
    parent.add(mesh);
    return mesh;
  };
  const ctx = [], pads = [];
  let blockY = null;
  /** Ein Haus: Körper mit Geschosslinien und einer Dachform. sink: Sockel für Häuser am Hang. */
  function house(x, z, w, d, floors, roof, sink = 0) {
    const g = new THREE.Group();
    g.position.set(x, (blockY ?? ground(x, z)) - sink, z);
    const h = floors * F + sink;
    const body = part(g, box, boxEdges, clay, 0, 0, 0, w, h, d);
    if (floors > 1 && !sink) body.add(new THREE.LineSegments(floorLines(floors), faint));
    if (roof === 'gable') {
      const along = w >= d;
      const r = part(g, gable, gableEdges, roofMat, 0, h, 0, along ? w : d, Math.min(w, d) * 0.4, along ? d : w);
      if (!along) r.rotation.y = Math.PI / 2;
    } else if (roof === 'set') {
      // Staffelgeschoss: allseitig zurückgesetzt
      part(g, box, boxEdges, clay, 0, h, 0, w - 4, F, d - 4, faint);
    } else {
      part(g, box, boxEdges, roofMat, 0, h, 0, w - 1.6, 0.6, d - 1.6, faint); // Attika
      if (w > 20 || d > 20) part(g, box, boxEdges, roofMat, 0, h + 0.6, 0, 3.2, 1.8, 3.2, faint); // Aufzugsüberfahrt
    }
    world.add(g); ctx.push(g);
    return g;
  }

  // ---- Stadt: Blockraster auf ebenem Grund, Straßen als Fugen. Zur Kamera hin niedrig, nach hinten dichter.
  const BW = 78, BD = 62, GX = 96, GZ = 80, PADY = 0.45;
  const parks = [];
  // P Blockrand, Z Zeilen, T Punkthäuser, E Einfamilienhäuser, G Park, H Schule
  const PLAN = { '-1,-2': 'Z', '0,-2': 'P', '1,-2': 'T', '-1,-1': 'P', '0,-1': 'P', '1,-1': 'Z', '-2,0': 'E', '-1,0': 'P', '1,0': 'H', '2,0': 'E', '-1,1': 'Z', '0,1': 'G', '1,1': 'E', '-1,2': 'E', '0,2': 'E', '1,2': 'E' };
  for (let ix = -2; ix <= 2; ix++) for (let iz = -2; iz <= 2; iz++) {
    const cx = ix * GX, cz = iz * GZ;
    if (Math.hypot(cx, cz) > CITY) continue;
    const pad = new THREE.Mesh(box, padMat);
    pad.position.set(cx, 0, cz); pad.scale.set(BW + 6, PADY, BD + 6); pad.receiveShadow = true;
    world.add(pad); pads.push(pad);
    const t = PLAN[ix + ',' + iz];
    if (!t) continue; // das Grundstück
    blockY = PADY;
    if (t === 'P') {
      // geschlossener Blockrand mit Hof, Satteldächer, eine Traufhöhe
      const f = 4 + (rnd() > 0.5 ? 1 : 0), wing = 12;
      house(cx, cz - BD / 2 + wing / 2, BW, wing, f, 'gable');
      house(cx, cz + BD / 2 - wing / 2, BW, wing, f, 'gable');
      house(cx - BW / 2 + wing / 2, cz, wing, BD - 2 * wing, f, 'gable');
      house(cx + BW / 2 - wing / 2, cz, wing, BD - 2 * wing, f, 'gable');
      parks.push([cx, cz, 14, 10, 4]);
    } else if (t === 'Z') {
      // drei Zeilen, Abstand nach Höhe
      const f = 3 + (rnd() > 0.6 ? 1 : 0), roof = rnd() > 0.5 ? 'gable' : 'flat';
      for (let i = -1; i <= 1; i++) house(cx + i * 3, cz + i * 21, BW - 12, 11, f, roof);
      parks.push([cx, cz - 10.5, 30, 2, 4], [cx, cz + 10.5, 30, 2, 4]);
    } else if (t === 'T') {
      [[-21, -15, 7], [21, -15, 6], [-21, 15, 6], [21, 15, 8]].forEach(([dx, dz, f]) => house(cx + dx, cz + dz, 16, 16, f, 'set'));
      parks.push([cx, cz, 6, 20, 6]);
    } else if (t === 'E') {
      // zwei Reihen Einzelhäuser, Gärten in der Mitte
      for (let i = 0; i < 5; i++) for (const sz of [-1, 1]) {
        if (rnd() < 0.1) continue;
        house(cx + (i - 2) * 15.4 + (rnd() - 0.5) * 2, cz + sz * (BD / 2 - 8.5), 9 + rnd() * 2.5, 8.5 + rnd() * 1.5, 2, 'gable');
      }
      parks.push([cx, cz, 32, 4, 5]);
    } else if (t === 'H') {
      // Schule: Winkelbau, Turnhalle, Hof
      house(cx - 6, cz - BD / 2 + 8, BW - 20, 14, 3, 'flat');
      house(cx - BW / 2 + 11, cz + 8, 14, 30, 3, 'flat');
      house(cx + 20, cz + 16, 30, 18, 2, 'flat');
      parks.push([cx + 2, cz + 2, 8, 4, 3]);
    } else if (t === 'G') {
      parks.push([cx - 12, cz - 6, 20, 16, 9], [cx + 20, cz + 12, 10, 10, 4]);
    }
  }
  blockY = null;
  // Dörfer am Hang: lockere Gruppen, kein Haus berührt ein anderes
  const placed = [];
  for (let c = 0; c < 9; c++) {
    const a = rnd() * Math.PI * 2, r = 330 + rnd() * 170, gx = Math.cos(a) * r, gz = Math.sin(a) * r;
    if ((gx * away.x + gz * away.y) / r < -0.2) continue;
    const turn = rnd() * Math.PI;
    for (let i = 0; i < 9; i++) {
      const x = gx + (rnd() - 0.5) * 120, z = gz + (rnd() - 0.5) * 120;
      if (Math.hypot(x, z) < FLAT + 40 || placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 24)) continue;
      placed.push([x, z]);
      const w = 10 + rnd() * 4, d = 8.5 + rnd() * 2;
      const lo = Math.min(ground(x - 7, z - 7), ground(x + 7, z - 7), ground(x - 7, z + 7), ground(x + 7, z + 7));
      house(x, z, w, d, 2, 'gable', ground(x, z) - lo + 0.4).rotation.y = turn + (rnd() > 0.5 ? Math.PI / 2 : 0);
    }
  }

  // ---- Bäume: entlang der Straßen und als Gruppen am Hang
  const treeGeo = new THREE.IcosahedronGeometry(1, 1);
  const treeMat = mat(0xcbd8d2, { flatShading: true });
  const trees = new THREE.InstancedMesh(treeGeo, treeMat, 900);
  trees.castShadow = true; trees.receiveShadow = true;
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
  let tn = 0;
  const tree = (x, z) => { if (tn >= 900) return; const s = 1.7 + rnd() * 1.3; P.set(x, ground(x, z) + s * 1.05, z); S.setScalar(s); Q.setFromEuler(new THREE.Euler(rnd(), rnd() * 6, rnd())); trees.setMatrixAt(tn++, M.compose(P, Q, S)); };
  // Straßenbäume am Gehweg, an Kreuzungen frei
  const off = (v, G) => Math.abs(((v / G - 0.5) % 1 + 1) % 1 - 0.5) * G;
  for (let ix = -3; ix <= 2; ix++) for (let k = -18; k <= 18; k++) for (const sd of [-7, 7]) { const x = (ix + 0.5) * GX + sd, z = k * 12; if (Math.hypot(x, z) < CITY + 24 && off(z + GZ / 2, GZ) > 12 && rnd() > 0.45) tree(x, z); }
  for (let iz = -3; iz <= 2; iz++) for (let k = -18; k <= 18; k++) for (const sd of [-7, 7]) { const z = (iz + 0.5) * GZ + sd, x = k * 12; if (Math.hypot(x, z) < CITY + 24 && off(x + GX / 2, GX) > 12 && rnd() > 0.45) tree(x, z); }
  // Höfe, Gärten, Park
  parks.forEach(([x, z, rx, rz, n]) => { for (let i = 0; i < n; i++) tree(x + (rnd() - 0.5) * 2 * rx, z + (rnd() - 0.5) * 2 * rz); });
  // Wald am Hang, nicht in den Dörfern
  for (let i = 0; i < 30; i++) {
    const a = rnd() * Math.PI * 2, r = FLAT + 30 + rnd() * 300, gx = Math.cos(a) * r, gz = Math.sin(a) * r, n = 5 + Math.floor(rnd() * 9);
    for (let j = 0; j < n; j++) { const x = gx + (rnd() - 0.5) * 50, z = gz + (rnd() - 0.5) * 50; if (!placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 12)) tree(x, z); }
  }
  trees.count = tn; trees.instanceMatrix.needsUpdate = true;
  world.add(trees);

  // ---- Grundstück
  const PW = 78, PD = 62, PY = 0.5;
  const plot = new THREE.Mesh(new THREE.PlaneGeometry(PW, PD), new THREE.MeshBasicMaterial({ color: 0x2f6fd0, transparent: true, opacity: 0.16 }));
  plot.rotation.x = -Math.PI / 2; plot.position.y = PY + 0.06; world.add(plot);
  const rim = new THREE.MeshBasicMaterial({ color: 0x2f6fd0 });
  [[0, -PD / 2, PW + 0.8, 0.8], [0, PD / 2, PW + 0.8, 0.8], [-PW / 2, 0, 0.8, PD], [PW / 2, 0, 0.8, PD]].forEach(([x, z, w, d]) => { const m = new THREE.Mesh(box, rim); m.position.set(x, PY, z); m.scale.set(w, 0.5, d); world.add(m); });

  // ---- Zusammenfassen: Nach dem Auftakt steht die Stadt still. Dann werden alle Häuser, Sockel und Linien
  // je Material zu einem Objekt verschmolzen – rund 15 statt 600 Zeichenaufrufe je Bild, gleiches Aussehen.
  function bake() {
    if (!ctx.length) return;
    world.updateMatrixWorld(true);
    const inv = world.matrixWorld.clone().invert(), M2 = new THREE.Matrix4();
    const groups = new Map();
    const take = (o) => {
      if (!groups.has(o.material)) groups.set(o.material, { line: !!o.isLineSegments, geos: [] });
      let g = o.geometry.clone().applyMatrix4(M2.multiplyMatrices(inv, o.matrixWorld));
      if (g.index) g = g.toNonIndexed();
      for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal') g.deleteAttribute(n);
      groups.get(o.material).geos.push(g);
    };
    const roots = [...ctx, ...pads];
    roots.forEach((r) => r.traverse((o) => { if ((o.isMesh || o.isLineSegments) && o.visible) take(o); }));
    roots.forEach((r) => r.removeFromParent());
    groups.forEach(({ line, geos }, m) => {
      const g = mergeGeometries(geos);
      geos.forEach((x) => x.dispose());
      const o = line ? new THREE.LineSegments(g, m) : new THREE.Mesh(g, m);
      if (!line) { o.castShadow = m !== padMat; o.receiveShadow = true; }
      world.add(o);
    });
    ctx.length = 0; pads.length = 0;
    needs = true; shadowFor(0.2);
  }

  // Varianten: [x, z, w, d, Geschosse] relativ zur Grundstücksmitte
  // Grundstück 78 x 62, 3 m Abstand zur Grenze, Gebäudetiefe 13, Abstände >= 0,4 H je Seite
  const O = [0, 0, 0.01, 0.01, 1];
  const variants = [
    [[0, -21.5, 72, 13, 5], [0, 21.5, 72, 13, 5], [-29.5, 0, 13, 30, 5], [29.5, 0, 13, 30, 5]],   // Blockrand, geschlossen
    [[-29.5, 0, 13, 56, 4], [0, 0, 13, 56, 4], [29.5, 0, 13, 56, 4], O],                           // drei Zeilen
    [[-24, -18, 17, 17, 6], [22, -19, 17, 17, 5], [-20, 18, 17, 17, 5], [25, 17, 17, 17, 7]],     // Punkthäuser
    [[0, -21.5, 72, 13, 5], [-29.5, 6.5, 13, 43, 4], [29.5, 6.5, 13, 43, 4], O],                   // U-Hof, nach Süden offen
    [[0, -21.5, 72, 13, 5], [-29.5, 4, 13, 38, 5], [25, 16, 19, 19, 10], O],                       // Winkel mit Hochpunkt
  ];
  const newMat = mat(0xffffff, { roughness: 0.85 });
  const newLine = new THREE.LineBasicMaterial({ color: 0x2f6fd0, transparent: true, opacity: 0.75 });
  const newFloor = new THREE.LineBasicMaterial({ color: 0x2f6fd0, transparent: true, opacity: 0.3 });
  const blds = variants[0].map(([x, z, w, d]) => {
    const m = part(world, box, boxEdges, newMat, x, PY, z, w, 0.01, d, newLine);
    m.userData.fl = new THREE.LineSegments(floorLines(5), newFloor); m.add(m.userData.fl);
    return m;
  });

  let vi = 0, started = false, needs = true;
  function show(i, first) {
    vi = i;
    shadowFor(first ? 3 : 2.2);
    window.dispatchEvent(new CustomEvent('plotra:variant', { detail: i }));
    blds.forEach((m, k) => {
      const [x, z, w, d, f] = variants[i][k], h = f * F;
      const place = () => { m.position.set(x, PY, z); m.scale.x = w; m.scale.z = d; m.userData.fl.geometry = floorLines(f); m.visible = w > 1; };
      if (reduce || !gsap) { place(); m.scale.y = h; return; }
      const tl = gsap.timeline({ delay: k * 0.07 });
      if (!first) tl.to(m.scale, { y: 0.01, duration: 0.45, ease: 'power3.in' });
      tl.add(place).to(m.scale, { y: h, duration: 1.1, ease: 'elastic.out(1, 0.75)' });
    });
  }
  function start() {
    if (started) return; started = true;
    shadowUntil = performance.now() + 3200;
    if (reduce || !gsap) { show(0, true); bake(); return; }
    gsap.delayedCall(3.0, bake); // Auftakt der Stadt ist nach 0,2 + 1,1 + 1,6 s fertig
    gsap.from(ctx.map((m) => m.scale), { y: 0.01, duration: 1.6, ease: 'expo.out', stagger: { amount: 1.1, from: 'random' }, delay: 0.2 });
    gsap.from(world.rotation, { y: -0.5, duration: 2.8, ease: 'expo.out' });
    gsap.from(camera, { fov: 36, duration: 2.8, ease: 'expo.out', onUpdate: () => camera.updateProjectionMatrix() });
    gsap.delayedCall(0.9, () => show(0, true));
    const cycle = () => gsap.delayedCall(3.6, () => { if (!document.hidden) show((vi + 1) % variants.length); cycle(); });
    cycle();
  }
  // Darkmode wie in der App: dunkler Boden, helle Gebäude, grüne Bäume (Farben wie der 3D-Betrachter im dunklen Thema)
  const PAL = {
    light: { fog: 0xeef2f3, sky: 0xffffff, gnd: 0xd3dde2, hemi: 1.75, sun: 1.7, terr: 0xf1f4f4, line: [0.55, 0.63, 0.65], clay: 0xf7f9f9, roof: 0xeceff0, pad: 0xf9fbfb, edge: 0x93a5a6, tree: 0xcbd8d2, neu: 0xffffff, blau: 0x2f6fd0 },
    dark: { fog: 0x15191a, sky: 0xdde5e8, gnd: 0x1b2122, hemi: 1.5, sun: 1.6, terr: 0x1c2223, line: [0.05, 0.065, 0.07], clay: 0xd3d8da, roof: 0xc2c8cb, pad: 0x2a3132, edge: 0x5c686a, tree: 0x7ba68f, neu: 0xe9eef1, blau: 0x5c97f0 },
  };
  const theme = () => {
    const c = PAL[document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'];
    scene.fog.color.setHex(c.fog); hemi.color.setHex(c.sky); hemi.groundColor.setHex(c.gnd); hemi.intensity = c.hemi; sun.intensity = c.sun;
    tMat.color.setHex(c.terr); LINE.value.setRGB(...c.line); clay.color.setHex(c.clay); roofMat.color.setHex(c.roof); padMat.color.setHex(c.pad);
    lineMat.color.setHex(c.edge); faint.color.setHex(c.edge); treeMat.color.setHex(c.tree); newMat.color.setHex(c.neu);
    [plot.material, rim, newLine, newFloor].forEach((m) => m.color.setHex(c.blau));
    needs = true;
  };
  theme(); window.addEventListener('plotra:theme', theme);
  window.addEventListener('plotra:intro', start);
  if (!document.body.classList.contains('is-loading')) start();

  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  addEventListener('pointermove', (e) => { ptr.tx = e.clientX / innerWidth - 0.5; ptr.ty = e.clientY / innerHeight - 0.5; });
  let narrow = false;

  return {
    scene, camera,
    dirty: () => { const d = needs; needs = false; return d; },
    resize(w, h) {
      camera.aspect = w / h; narrow = camera.aspect < 1;
      camera.fov = narrow ? 46 : 30;
      camera.updateProjectionMatrix(); needs = true;
    },
    tick(t) {
      renderer.shadowMap.needsUpdate = performance.now() < shadowUntil;
      ptr.x += (ptr.tx - ptr.x) * 0.05; ptr.y += (ptr.ty - ptr.y) * 0.05;
      const sc = Math.min(scrollY / innerHeight, 1.2);
      world.rotation.y += ((reduce ? 0 : Math.sin(t * 0.13) * 0.07) + ptr.x * 0.16 + sc * 0.28 - world.rotation.y) * 0.05;
      camera.position.set(CAM.x, CAM.y - ptr.y * 14 + sc * 30, CAM.z);
      camera.lookAt(narrow ? 0 : LOOK.x, 0, narrow ? 30 : LOOK.z);
    },
  };
}

/* ---------------- KI: das Zeichen ---------------- */
function logoScene(renderer) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  const camera = new THREE.PerspectiveCamera(28, 1, 1, 400);
  camera.position.set(0, 0, 118);

  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(30, 50, 60); scene.add(key);
  const rimL = new THREE.PointLight(0x9fc4ff, 900, 200); rimL.position.set(-40, -20, 30); scene.add(rimL);

  // Eine Ecke des Zeichens: M17.2 14.8 V1 L20.4 11.6 L31 14.8 Z, um (16,16) zentriert
  const shape = new THREE.Shape();
  [[17.2, 14.8], [17.2, 1], [20.4, 11.6], [31, 14.8]].forEach(([x, y], i) => (i ? shape.lineTo(x - 16, 16 - y) : shape.moveTo(x - 16, 16 - y)));
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 3.4, bevelEnabled: true, bevelThickness: 0.5, bevelSize: 0.4, bevelSegments: 4 });
  geo.translate(0, 0, -1.7);
  const material = new THREE.MeshPhysicalMaterial({ color: 0x2a62c4, metalness: 0.35, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.18, envMapIntensity: 1.3 });
  const mark = new THREE.Group();
  const shards = [0, 1, 2, 3].map((k) => {
    const g = new THREE.Group(); g.rotation.z = (-k * Math.PI) / 2;
    const m = new THREE.Mesh(geo, material); g.add(m); mark.add(g);
    return m;
  });
  const rig = new THREE.Group(); rig.add(mark); scene.add(rig);

  // Bahnen und Punkte: Rechenarbeit sichtbar
  const ringMat = new THREE.LineBasicMaterial({ color: 0x2f6fd0, transparent: true, opacity: 0.35 });
  const rings = [26, 31].map((r, i) => {
    const pts = []; for (let a = 0; a <= 128; a++) pts.push(new THREE.Vector3(Math.cos((a / 128) * Math.PI * 2) * r, Math.sin((a / 128) * Math.PI * 2) * r, 0));
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ringMat);
    l.rotation.x = 1.15 + i * 0.25; l.rotation.y = i ? -0.5 : 0.4; rig.add(l); return l;
  });
  const N = 220, pos = new Float32Array(N * 3), seed = [];
  for (let i = 0; i < N; i++) seed.push({ a: Math.random() * Math.PI * 2, r: 22 + Math.random() * 12, s: 0.2 + Math.random() * 0.5, y: (Math.random() - 0.5) * 8 });
  const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const points = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0x1f4a8c, size: 0.55, transparent: true, opacity: 0.8, sizeAttenuation: true }));
  points.rotation.x = 1.25; rig.add(points);

  const st = { think: 0, target: 0, spin: 0, needs: true };
  window.addEventListener('plotra:think', (e) => (st.target = e.detail ? 1 : 0));
  const ptr = { x: 0, y: 0, tx: 0, ty: 0 };
  addEventListener('pointermove', (e) => { ptr.tx = e.clientX / innerWidth - 0.5; ptr.ty = e.clientY / innerHeight - 0.5; });

  return {
    scene, camera,
    dirty: () => { const d = st.needs; st.needs = false; return d; },
    resize(w, h) { camera.aspect = w / h; camera.updateProjectionMatrix(); st.needs = true; },
    tick(t, dt) {
      st.think += (st.target - st.think) * 0.05;
      ptr.x += (ptr.tx - ptr.x) * 0.05; ptr.y += (ptr.ty - ptr.y) * 0.05;
      st.spin += dt * (0.25 + st.think * 3.2);
      mark.rotation.z = reduce ? 0 : -st.spin * 0.35;
      rig.rotation.y = (reduce ? 0.35 : Math.sin(t * 0.5) * 0.45) + ptr.x * 0.9;
      rig.rotation.x = (reduce ? -0.2 : Math.cos(t * 0.4) * 0.18) + ptr.y * 0.6;
      rings.forEach((r, i) => (r.rotation.z = st.spin * (i ? -0.5 : 0.7)));
      for (let i = 0; i < N; i++) { const s = seed[i], a = s.a + st.spin * s.s; pos[i * 3] = Math.cos(a) * s.r; pos[i * 3 + 1] = Math.sin(a) * s.r; pos[i * 3 + 2] = s.y + Math.sin(a * 3 + t) * 1.5; }
      pGeo.attributes.position.needsUpdate = true;
    },
  };
}

document.querySelectorAll('canvas[data-scene]').forEach((c) => boot(c, c.dataset.scene === 'site' ? siteScene : logoScene));
