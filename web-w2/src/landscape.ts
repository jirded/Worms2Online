// The strip of ground at the start page's foot, and the stars above it: a landscape the page makes up anew on
// every load and draws itself (no picture of the game's is used), and that takes a crater where it is clicked.
// Decoration: nothing of the page depends on it.
//
// The canvas is transparent where the sky is (the page's own background shows) and ends in solid ground, whose
// feet the page's water covers.  Heights are a function of the x in CSS pixels, so a wider window shows more of
// the same hills and the craters stay where they were made.

interface Crater { x: number; y: number; r: number }
interface Bit { x: number; y: number; vx: number; vy: number; size: number }

export function mountLandscape(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const css = getComputedStyle(canvas);
  const soil = css.getPropertyValue('--earth').trim() || '#7d5249', deep = css.getPropertyValue('--earth-deep').trim() || '#563630';
  const grass = css.getPropertyValue('--earth-edge').trim() || '#e2b45c';      // the ground's edge
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const phase = Array.from({ length: 4 }, () => Math.random() * Math.PI * 2);
  const craters: Crater[] = [];
  let bits: Bit[] = [], flash: (Crater & { t: number }) | null = null, raf = 0, last = 0;
  let w = 0, h = 0, begun = false;

  /** the ground's surface at x, from the canvas's top */
  const surface = (x: number) => h * (0.42 + 0.17 * Math.sin(x / 210 + phase[0]) + 0.1 * Math.sin(x / 83 + phase[1])
    + 0.045 * Math.sin(x / 29 + phase[2]) + 0.015 * Math.sin(x / 9 + phase[3]));

  function draw() {
    const r = devicePixelRatio || 1;
    ctx!.setTransform(r, 0, 0, r, 0, 0);
    ctx!.clearRect(0, 0, w, h);
    const line = () => { ctx!.beginPath(); ctx!.moveTo(-8, surface(-8)); for (let x = -6; x <= w + 8; x += 2) ctx!.lineTo(x, surface(x)); };
    line(); ctx!.lineTo(w + 8, h); ctx!.lineTo(-8, h); ctx!.closePath();
    ctx!.fillStyle = soil; ctx!.fill();
    line(); ctx!.strokeStyle = grass; ctx!.lineWidth = 6; ctx!.lineJoin = 'round'; ctx!.stroke();
    // a crater: scorched ground around a hole
    ctx!.globalCompositeOperation = 'source-atop';
    ctx!.fillStyle = deep;
    for (const c of craters) { ctx!.beginPath(); ctx!.arc(c.x, c.y, c.r + 6, 0, Math.PI * 2); ctx!.fill(); }
    ctx!.globalCompositeOperation = 'destination-out';
    for (const c of craters) { ctx!.beginPath(); ctx!.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx!.fill(); }
    ctx!.globalCompositeOperation = 'source-over';
    if (flash) {
      ctx!.beginPath(); ctx!.arc(flash.x, flash.y, flash.r * (0.6 + 0.6 * flash.t), 0, Math.PI * 2);
      ctx!.fillStyle = `rgb(255 244 214 / ${0.85 * (1 - flash.t)})`; ctx!.fill();
    }
    ctx!.fillStyle = soil;
    for (const b of bits) ctx!.fillRect(b.x - b.size / 2, b.y - b.size / 2, b.size, b.size);
  }
  function size() {
    const box = canvas.getBoundingClientRect(), r = devicePixelRatio || 1;
    if (!box.width || !box.height) return;                 // hidden while the game plays
    w = box.width; h = box.height;
    canvas.width = Math.round(w * r); canvas.height = Math.round(h * r);
    // two holes to begin with (the first time the hills are shown): this ground can be blown up
    if (!begun) { begun = true; for (const f of [0.62, 0.87]) { const x = w * f; blast(x, surface(x) - 8, true); } }
    draw();
  }
  function frame(now: number) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    for (const b of bits) { b.vy += 900 * dt; b.x += b.vx * dt; b.y += b.vy * dt; }
    bits = bits.filter(b => b.y < h + 10);
    if (flash && (flash.t += dt / 0.18) >= 1) flash = null;
    draw();
    raf = bits.length || flash ? requestAnimationFrame(frame) : 0;
  }
  /** a crater at (x, y); it never reaches the canvas's lower edge, where the page's ground begins */
  function blast(x: number, y: number, quiet = false) {
    const r = 20 + Math.random() * 16;
    const c = { x, y: Math.min(y, h - r - 10), r };
    craters.push(c);
    if (craters.length > 300) craters.shift();
    if (quiet || still.matches) { draw(); return; }
    flash = { ...c, t: 0 };
    for (let i = 0; i < 12; i++) {
      const a = -Math.PI * (0.15 + 0.7 * Math.random()), v = 160 + Math.random() * 260;
      bits.push({ x: c.x, y: c.y - r * 0.4, vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: 3 + Math.random() * 5 });
    }
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }

  size();
  new ResizeObserver(size).observe(canvas);
  canvas.addEventListener('pointerdown', e => {
    if (!w) return;
    const box = canvas.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
    blast(x, Math.max(y, surface(x) - 8));               // a click in the sky lands on the ground below it
  });
}

/** a few stars over the whole page, grey and gold: one element's shadows, placed anew on every load */
export function mountStars(el: HTMLElement): void {
  const out: string[] = [];
  for (let i = 0; i < 150; i++) {
    const gold = Math.random() < 0.35, big = Math.random() < 0.25;
    out.push(`${(Math.random() * 100).toFixed(2)}vw ${Math.round(Math.random() * 2800)}px 0 ${big ? 1 : 0.5}px ${gold ? 'rgb(226 180 92 / 0.8)' : 'rgb(150 156 196 / 0.7)'}`);
  }
  el.style.boxShadow = out.join(',');
}
