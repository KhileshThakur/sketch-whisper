import { useEffect, useRef, useState } from 'react';
import { W, H, polylines, hit } from '../../shared/geom.js';

export function paint(ctx, ops) {
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const o of ops) {
    ctx.strokeStyle = o.c || '#111'; ctx.lineWidth = o.w || 3;
    for (const pl of polylines(o)) {
      ctx.beginPath();
      pl.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
  }
}

export function Thumb({ ops }) {
  const ref = useRef(null);
  useEffect(() => { paint(ref.current.getContext('2d'), ops || []); }, [ops]);
  return <canvas ref={ref} width={W} height={H} className="thumb" />;
}

const TOOLS = [['pen', '✏️', 'Pen'], ['line', '╱', 'Line'], ['rect', '▭', 'Rectangle'], ['circle', '◯', 'Circle'],
  ['tri', '△', 'Triangle'], ['diamond', '◇', 'Diamond'], ['arrow', '➜', 'Arrow'], ['erase', '🧽', 'Eraser']];
const COLORS = ['#111111', '#2f5bea', '#e5484d', '#16a34a', '#f59e0b', '#9333ea'];

export default function DrawPad({ disabled, onOps }) {
  const cv = useRef(null), drag = useRef(null), hist = useRef({ u: [], r: [] }), live = useRef([]);
  const [ops, setOps] = useState([]), [cur, setCur] = useState(null);
  const [tool, setTool] = useState('pen'), [color, setColor] = useState('#111111'), [width, setWidth] = useState(4);

  const put = (n) => { live.current = n; setOps(n); onOps(n); };
  const commit = (n) => { hist.current.u.push(live.current); hist.current.r = []; put(n); };
  const undo = () => { const h = hist.current; if (disabled || !h.u.length) return; h.r.push(live.current); put(h.u.pop()); };
  const redo = () => { const h = hist.current; if (disabled || !h.r.length) return; h.u.push(live.current); put(h.r.pop()); };

  useEffect(() => { paint(cv.current.getContext('2d'), cur ? [...ops, cur] : ops); }, [ops, cur]);

  const pos = (e) => {
    const r = cv.current.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) * W) / r.width), Math.round(((e.clientY - r.top) * H) / r.height)];
  };
  const erase = (p) => {
    const n = live.current.filter((o) => !hit(o, p, 12));
    if (n.length !== live.current.length) { drag.current.changed = true; put(n); }
  };
  const down = (e) => {
    if (disabled || e.button > 0) return;
    e.preventDefault(); cv.current.setPointerCapture(e.pointerId);
    const p = pos(e);
    if (tool === 'erase') { drag.current = { erase: true, snap: live.current }; erase(p); return; }
    const o = tool === 'pen' ? { t: 'pen', p: [p], c: color, w: width } : { t: tool, a: p, b: p, c: color, w: width };
    drag.current = { o }; setCur(o);
  };
  const move = (e) => {
    const d = drag.current; if (!d) return;
    const p = pos(e);
    if (d.erase) return erase(p);
    const o = d.o;
    if (o.t === 'pen') { const l = o.p[o.p.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 2) return; o.p.push(p); } else o.b = p;
    setCur({ ...o });
  };
  const up = () => {
    const d = drag.current; drag.current = null;
    if (!d) return;
    if (d.erase) { if (d.changed) { hist.current.u.push(d.snap); hist.current.r = []; } return; }
    setCur(null);
    if (d.o.t !== 'pen' && Math.hypot(d.o.b[0] - d.o.a[0], d.o.b[1] - d.o.a[1]) < 5) return;
    commit([...live.current, d.o]);
  };

  return (
    <div className={'pad' + (disabled ? ' locked' : '')}>
      <div className="tools">
        {TOOLS.map(([k, ic, label]) => (
          <button key={k} title={label} aria-label={label} className={tool === k ? 'on' : ''} onClick={() => setTool(k)}>{ic}</button>
        ))}
        <span className="sep" />
        {COLORS.map((c) => (
          <button key={c} aria-label={'Color ' + c} className={'sw' + (color === c && tool !== 'erase' ? ' sel' : '')} style={{ background: c }}
            onClick={() => { setColor(c); if (tool === 'erase') setTool('pen'); }} />
        ))}
        <input type="range" min="2" max="16" value={width} onChange={(e) => setWidth(+e.target.value)} aria-label="Brush size" />
        <span className="sep" />
        <button onClick={undo} title="Undo" aria-label="Undo">↶</button>
        <button onClick={redo} title="Redo" aria-label="Redo">↷</button>
        <button onClick={() => ops.length && commit([])} title="Clear all" aria-label="Clear all">🗑</button>
      </div>
      <canvas ref={cv} width={W} height={H} className="drawcv"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
    </div>
  );
}
