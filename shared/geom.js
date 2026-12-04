// Shared by server (evaluation, validation) and client (rendering, eraser).
// One drawing = list of "ops". What the player sees is exactly what gets scored.
export const W = 800, H = 600, N = 64;

export function polylines(o) {
  if (o.t === 'pen') {
    if (!o.p.length) return [];
    return [o.p.length === 1 ? [o.p[0], [o.p[0][0] + 0.1, o.p[0][1]]] : o.p];
  }
  const [x1, y1] = o.a, [x2, y2] = o.b;
  if (o.t === 'line') return [[o.a, o.b]];
  if (o.t === 'arrow') {
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const L = Math.max(14, Math.min(26, Math.hypot(x2 - x1, y2 - y1) * 0.25));
    return [[o.a, o.b], [
      [x2 - L * Math.cos(ang - 0.45), y2 - L * Math.sin(ang - 0.45)], o.b,
      [x2 - L * Math.cos(ang + 0.45), y2 - L * Math.sin(ang + 0.45)]]];
  }
  const l = Math.min(x1, x2), r = Math.max(x1, x2), t = Math.min(y1, y2), b = Math.max(y1, y2);
  if (o.t === 'rect') return [[[l, t], [r, t], [r, b], [l, b], [l, t]]];
  if (o.t === 'diamond') { const mx = (l + r) / 2, my = (t + b) / 2; return [[[mx, t], [r, my], [mx, b], [l, my], [mx, t]]]; }
  if (o.t === 'tri') return [[[(l + r) / 2, t], [r, b], [l, b], [(l + r) / 2, t]]];
  if (o.t === 'circle') {
    const cx = (l + r) / 2, cy = (t + b) / 2, rx = (r - l) / 2, ry = (b - t) / 2, pts = [];
    for (let i = 0; i <= 64; i++) { const a = (i / 64) * 2 * Math.PI; pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
    return [pts];
  }
  return [];
}

function segDist([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function hit(o, p, r) {
  const rr = r + (o.w || 3) / 2;
  for (const pl of polylines(o))
    for (let i = 1; i < pl.length; i++) if (segDist(p, pl[i - 1], pl[i]) <= rr) return true;
  return false;
}

// Rasterise to a 64x64 bitmap, normalised to the drawing's own bounding box,
// so position/size on the canvas doesn't matter - only the layout of shapes.
export function bitmap(ops) {
  const lines = ops.flatMap(polylines);
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const pl of lines) for (const [x, y] of pl) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x0 > x1) return null;
  const sx = (N - 8) / Math.max(x1 - x0, 40), sy = (N - 8) / Math.max(y1 - y0, 40);
  const ox = N / 2 - ((x0 + x1) / 2) * sx, oy = N / 2 - ((y0 + y1) / 2) * sy;
  const bm = new Uint8Array(N * N);
  for (const pl of lines) for (let i = 1; i < pl.length; i++) {
    const X0 = pl[i - 1][0] * sx + ox, Y0 = pl[i - 1][1] * sy + oy;
    const X1 = pl[i][0] * sx + ox, Y1 = pl[i][1] * sy + oy;
    const n = Math.ceil(Math.hypot(X1 - X0, Y1 - Y0) * 2) + 1;
    for (let k = 0; k <= n; k++) {
      const x = Math.round(X0 + (X1 - X0) * k / n), y = Math.round(Y0 + (Y1 - Y0) * k / n);
      if (x >= 0 && x < N && y >= 0 && y < N) bm[y * N + x] = 1;
    }
  }
  return bm;
}

function dilate(bm, r) {
  const out = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (!bm[y * N + x]) continue;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const ny = y + dy, nx = x + dx;
      if (ny >= 0 && ny < N && nx >= 0 && nx < N) out[ny * N + nx] = 1;
    }
  }
  return out;
}

// F-score of "reference ink near drawn ink" (recall) and "drawn ink near reference ink" (precision).
export function similarity(ref, drawn, r = 3) {
  const a = bitmap(ref), b = bitmap(drawn);
  if (!a || !b) return 0;
  const A = dilate(a, r), B = dilate(b, r);
  let ca = 0, na = 0, cb = 0, nb = 0;
  for (let i = 0; i < N * N; i++) {
    if (a[i]) { na++; if (B[i]) ca++; }
    if (b[i]) { nb++; if (A[i]) cb++; }
  }
  const rec = na ? ca / na : 0, pre = nb ? cb / nb : 0;
  return rec + pre ? (2 * rec * pre) / (rec + pre) : 0;
}

const TYPES = new Set(['pen', 'line', 'rect', 'circle', 'tri', 'diamond', 'arrow']);
const cl = (v, m) => Math.max(0, Math.min(m, Math.round(+v) || 0));
const pt = (p) => (Array.isArray(p) ? [cl(p[0], W), cl(p[1], H)] : [0, 0]);

// Never trust the client: validate and cap everything.
export function clean(ops) {
  if (!Array.isArray(ops)) return [];
  const out = []; let budget = 20000;
  for (const o of ops.slice(0, 500)) {
    if (!o || !TYPES.has(o.t)) continue;
    const base = { t: o.t, c: /^#[0-9a-f]{6}$/i.test(o.c) ? o.c : '#111111', w: Math.max(1, Math.min(24, +o.w || 3)) };
    if (o.t === 'pen') {
      if (!Array.isArray(o.p) || !o.p.length) continue;
      const p = o.p.slice(0, Math.min(budget, 5000)).map(pt);
      budget -= p.length; out.push({ ...base, p });
    } else out.push({ ...base, a: pt(o.a), b: pt(o.b) });
    if (budget <= 0) break;
  }
  return out;
}
