/* Neigung des Telefons steuert Hero und KI-Zeichen (Nutzer 7.12.)
   Die beiden 3D-Szenen (scenes.js) folgen dem Zeiger über pointermove am Fenster. Auf Touch-Geräten gibt es keinen
   schwebenden Zeiger; stattdessen wird die Geräteneigung in denselben Zeigerweg übersetzt. Die Ruhelage gleitet langsam
   mit, damit ein schräg gehaltenes Telefon nach ein paar Sekunden wieder als „gerade“ gilt.
   iOS fragt die Erlaubnis nur nach einer Berührung ab; bis dahin (und bei Ablehnung) bleibt die bisherige Bewegung. */
(() => {
  const touch = matchMedia('(hover: none) and (pointer: coarse)').matches;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!touch || reduce || !('DeviceOrientationEvent' in window)) return;
  const RANGE = 22, DRIFT = 0.004;
  let base = null, tx = 0, ty = 0, queued = false, live = false;
  const cl = (v) => Math.max(-1, Math.min(1, v));
  const angle = () => (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  const send = () => {
    queued = false;
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: (tx * 0.5 + 0.5) * innerWidth, clientY: (ty * 0.5 + 0.5) * innerHeight, pointerType: 'tilt' }));
  };
  const on = (e) => {
    if (e.beta == null || e.gamma == null) return;
    const a = ((angle() % 360) + 360) % 360, b = e.beta, g = e.gamma;
    const [x, y] = a === 90 ? [b, -g] : a === 270 ? [-b, g] : a === 180 ? [-g, -b] : [g, b];
    if (!base) base = [x, y];
    base[0] += (x - base[0]) * DRIFT; base[1] += (y - base[1]) * DRIFT;
    tx = cl((x - base[0]) / RANGE); ty = cl((y - base[1]) / RANGE);
    if (!queued) { queued = true; requestAnimationFrame(send); }
  };
  const start = () => { if (live) return; live = true; addEventListener('deviceorientation', on); };
  const D = window.DeviceOrientationEvent;
  if (typeof D.requestPermission === 'function') {
    let asked = false;
    const ask = () => { if (asked) return; asked = true; D.requestPermission().then((s) => s === 'granted' && start()).catch(() => {}); };
    addEventListener('touchend', ask, { passive: true }); addEventListener('click', ask);
  } else start();
  // Ruhelage neu setzen, wenn das Telefon gedreht wird
  addEventListener('orientationchange', () => (base = null));
})();
