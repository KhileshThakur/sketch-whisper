import { generate } from './generate.js';
import { clean, similarity } from '../shared/geom.js';

const LEVELS = ['simple', 'medium', 'hard'];
// Tolerance (r) and pass mark per level, tuned by simulation (see README).
const RULES = { simple: { r: 2, min: 0.62 }, medium: { r: 2, min: 0.66 }, hard: { r: 2, min: 0.72 } };
const DEFAULTS = { rounds: 2, time: 90, level: 'mixed', evalMode: 'system', describerBonus: true };
const TIMES = { collect: 2500, vote: 40000, result: 10000 };
const MAX_PLAYERS = 12;

const rooms = new Map();
const S2P = new Map(); // socket.id -> { code, pid }
let io;

const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const connected = (r) => [...r.players.values()].filter((p) => p.connected);

function newCode() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; let c;
  do { c = Array.from({ length: 4 }, () => L[Math.floor(Math.random() * L.length)]).join(''); } while (rooms.has(c));
  return c;
}
function newRoom() {
  return { code: newCode(), hostId: null, players: new Map(), settings: { ...DEFAULTS }, phase: 'lobby', order: [], turn: 0, totalTurns: 0,
    describerId: null, diagram: null, diagramName: null, used: new Set(), level: null, drawers: [], subs: {}, votes: {}, result: null, ranking: null, endsAt: 0, timer: null, cleanup: null };
}

function view(r, pid) {
  const n = r.order.length || 1;
  const live = r.phase === 'describing' || r.phase === 'collecting';
  const reveal = r.phase === 'voting' || r.phase === 'result';
  const mine = {};
  for (const t of Object.keys(r.votes)) if (r.votes[t][pid] !== undefined) mine[t] = r.votes[t][pid];
  return {
    code: r.code, hostId: r.hostId, me: pid, settings: r.settings, phase: r.phase,
    players: [...r.players.values()].map((p) => ({ id: p.id, name: p.name, score: p.score, connected: p.connected })),
    turnNo: r.turn, round: Math.floor(r.turn / n) + 1, totalRounds: r.settings.rounds, turnInRound: (r.turn % n) + 1, turnsPerRound: n,
    describerId: r.describerId, level: r.level, remaining: Math.max(0, r.endsAt - Date.now()),
    done: Object.keys(r.subs),
    diagram: reveal || (live && pid === r.describerId) ? r.diagram : null,
    diagramName: r.phase === 'result' ? r.diagramName : null,
    drawings: reveal ? r.subs : null, myVotes: mine,
    result: r.phase === 'result' ? r.result : null, ranking: r.phase === 'final' ? r.ranking : null,
  };
}
function push(r) { for (const p of r.players.values()) if (p.connected) io.to(p.sid).emit('state', view(r, p.id)); }
const setTimer = (r, ms, fn) => { clearTimeout(r.timer); r.endsAt = Date.now() + ms; r.timer = setTimeout(fn, ms); };

function startTurn(r) {
  clearTimeout(r.timer);
  while (r.turn < r.totalTurns) {
    const p = r.players.get(r.order[r.turn % r.order.length]);
    if (p && p.connected && connected(r).length >= 2) break;
    r.turn++;
  }
  if (r.turn >= r.totalTurns) return endGame(r);
  const pid = r.order[r.turn % r.order.length];
  r.describerId = pid;
  r.level = r.settings.level === 'mixed' ? LEVELS[Math.floor(Math.random() * 3)] : r.settings.level;
  const g = generate(r.level, r.used);
  r.diagram = g.ops; r.diagramName = g.name;
  r.subs = {}; r.votes = {}; r.result = null;
  r.drawers = connected(r).filter((p) => p.id !== pid).map((p) => p.id);
  r.phase = 'describing';
  setTimer(r, r.settings.time * 1000, () => collect(r));
  push(r);
}
function collect(r) {
  if (r.phase !== 'describing') return;
  r.phase = 'collecting';
  setTimer(r, TIMES.collect, () => finish(r));
  push(r);
}
const allIn = (r) => r.drawers.filter((id) => r.players.get(id).connected).every((id) => r.subs[id]);

function finish(r) {
  if (r.phase !== 'describing' && r.phase !== 'collecting') return;
  clearTimeout(r.timer);
  const any = r.drawers.some((id) => r.subs[id]?.length);
  if (r.settings.evalMode === 'vote' && any) {
    r.phase = 'voting';
    setTimer(r, TIMES.vote, () => tally(r));
    return push(r);
  }
  const { r: tol, min } = RULES[r.level], det = {};
  for (const id of r.drawers) {
    const s = similarity(r.diagram, r.subs[id] || [], tol);
    det[id] = { correct: s >= min, pct: Math.round(s * 100) };
  }
  conclude(r, det);
}
function votingDone(r) {
  const targets = r.drawers.filter((id) => r.subs[id]?.length);
  return connected(r).every((v) => targets.every((t) => t === v.id || r.votes[t]?.[v.id] !== undefined));
}
function tally(r) {
  if (r.phase !== 'voting') return;
  const det = {};
  for (const id of r.drawers) {
    const v = Object.values(r.votes[id] || {}), yes = v.filter(Boolean).length, no = v.length - yes;
    det[id] = { correct: !!r.subs[id]?.length && yes > no, yes, no };
  }
  conclude(r, det);
}
function conclude(r, det) {
  const entries = r.drawers.map((id) => ({ id, name: r.players.get(id).name, ...det[id] }));
  const n = entries.filter((e) => e.correct).length;
  entries.forEach((e) => { if (e.correct) r.players.get(e.id).score++; });
  let bonus = 0;
  if (r.settings.describerBonus && n > 0 && n * 2 >= entries.length) { bonus = 1; r.players.get(r.describerId).score++; }
  r.result = { entries, bonus, describerId: r.describerId };
  r.phase = 'result';
  setTimer(r, TIMES.result, () => next(r));
  push(r);
}
function next(r) {
  if (r.phase !== 'result') return;
  r.turn++;
  startTurn(r);
}
function endGame(r) {
  clearTimeout(r.timer);
  const list = [...r.players.values()].sort((a, b) => b.score - a.score);
  let rank = 0, prev = null;
  r.ranking = list.map((p, i) => { if (p.score !== prev) { rank = i + 1; prev = p.score; } return { id: p.id, name: p.name, score: p.score, rank }; });
  r.phase = 'final'; r.describerId = null; r.endsAt = 0;
  push(r);
}

function join(socket, r, d) {
  const pid = String(d.pid || '').slice(0, 64) || Math.random().toString(36).slice(2);
  const name = String(d.name || '').trim().slice(0, 16);
  let p = r.players.get(pid);
  if (!p) { p = { id: pid, name: name || 'Player', score: 0, connected: true, sid: socket.id }; r.players.set(pid, p); }
  else { p.connected = true; p.sid = socket.id; if (name && r.phase === 'lobby') p.name = name; }
  if (!r.hostId || !r.players.get(r.hostId)?.connected) r.hostId = pid;
  clearTimeout(r.cleanup);
  S2P.set(socket.id, { code: r.code, pid });
  push(r);
}

function drop(socket) {
  const m = S2P.get(socket.id);
  if (!m) return;
  S2P.delete(socket.id);
  const r = rooms.get(m.code), p = r?.players.get(m.pid);
  if (!p || p.sid !== socket.id) return;
  p.connected = false;
  if (r.phase === 'lobby') r.players.delete(p.id);
  if (r.hostId === p.id) r.hostId = connected(r)[0]?.id || null;
  if (!connected(r).length) {
    if (r.phase === 'lobby') return void rooms.delete(r.code);
    r.cleanup = setTimeout(() => { if (!connected(r).length) { clearTimeout(r.timer); rooms.delete(r.code); } }, 10 * 60e3);
    return;
  }
  if (r.phase === 'describing' || r.phase === 'collecting') {
    if (p.id === r.describerId) { r.turn++; return startTurn(r); }
    if (allIn(r)) return finish(r);
  } else if (r.phase === 'voting' && votingDone(r)) return tally(r);
  push(r);
}

export function attach(server) {
  io = server;
  io.on('connection', (socket) => {
    const ctx = () => {
      const m = S2P.get(socket.id), r = m && rooms.get(m.code);
      return r ? { r, pid: m.pid } : {};
    };

    socket.on('room:create', (d = {}, ack = () => {}) => {
      drop(socket);
      const r = newRoom(); rooms.set(r.code, r);
      join(socket, r, d); ack({ ok: true, code: r.code });
    });
    socket.on('room:join', (d = {}, ack = () => {}) => {
      const r = rooms.get(String(d.code || '').toUpperCase().trim());
      if (!r) return ack({ error: 'Room not found. Check the code.' });
      const known = r.players.has(String(d.pid || ''));
      if (!known && r.phase !== 'lobby') return ack({ error: 'That game has already started.' });
      if (!known && r.players.size >= MAX_PLAYERS) return ack({ error: `Room is full (${MAX_PLAYERS} players).` });
      drop(socket); join(socket, r, d); ack({ ok: true, code: r.code });
    });
    socket.on('room:leave', () => drop(socket));
    socket.on('disconnect', () => drop(socket));

    socket.on('settings:update', (s = {}) => {
      const { r, pid } = ctx();
      if (!r || r.hostId !== pid || r.phase !== 'lobby') return;
      const n = (v, a, b, d) => (Number.isFinite(+v) ? Math.max(a, Math.min(b, Math.round(+v))) : d);
      const t = r.settings;
      t.rounds = n(s.rounds, 1, 10, t.rounds);
      t.time = n(s.time, 10, 600, t.time);
      if ([...LEVELS, 'mixed'].includes(s.level)) t.level = s.level;
      if (['system', 'vote'].includes(s.evalMode)) t.evalMode = s.evalMode;
      if (typeof s.describerBonus === 'boolean') t.describerBonus = s.describerBonus;
      push(r);
    });
    socket.on('game:start', (_d, ack = () => {}) => {
      const { r, pid } = ctx();
      if (!r || r.hostId !== pid || r.phase !== 'lobby') return;
      const ids = connected(r).map((p) => p.id);
      if (ids.length < 2) return ack({ error: 'Need at least 2 players.' });
      r.players.forEach((p) => { p.score = 0; });
      r.used = new Set();
      r.order = shuffle(ids); r.turn = 0; r.totalTurns = r.settings.rounds * ids.length;
      startTurn(r);
    });
    socket.on('game:reset', () => {
      const { r, pid } = ctx();
      if (!r || r.hostId !== pid || r.phase !== 'final') return;
      for (const [id, p] of r.players) { if (!p.connected) r.players.delete(id); else p.score = 0; }
      r.phase = 'lobby'; r.order = []; r.ranking = null; r.diagram = null; r.describerId = null; r.subs = {}; r.votes = {};
      push(r);
    });

    socket.on('draw:submit', (d = {}) => {
      const { r, pid } = ctx();
      if (!r || (r.phase !== 'describing' && r.phase !== 'collecting') || !r.drawers.includes(pid) || r.subs[pid]) return;
      r.subs[pid] = clean(d.ops);
      allIn(r) ? finish(r) : push(r);
    });
    socket.on('turn:end', () => { // describer ends the turn early
      const { r, pid } = ctx();
      if (r && r.phase === 'describing' && pid === r.describerId) collect(r);
    });
    socket.on('vote:cast', (d = {}) => {
      const { r, pid } = ctx();
      if (!r || r.phase !== 'voting' || !r.drawers.includes(d.target) || d.target === pid || !r.subs[d.target]?.length) return;
      (r.votes[d.target] ??= {})[pid] = !!d.ok;
      votingDone(r) ? tally(r) : push(r);
    });
    socket.on('turn:next', () => {
      const { r, pid } = ctx();
      if (r && r.hostId === pid) next(r);
    });

    // WebRTC signalling relay (voice goes describer -> drawers, peer to peer).
    socket.on('rtc:signal', (d = {}) => {
      const { r, pid } = ctx();
      const to = r?.players.get(d.to);
      if (!to?.connected || (pid !== r.describerId && d.to !== r.describerId)) return;
      io.to(to.sid).emit('rtc:signal', { from: pid, data: d.data });
    });
  });
}
