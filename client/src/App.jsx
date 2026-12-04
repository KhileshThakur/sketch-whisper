import { useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import DrawPad, { Thumb } from './Canvas.jsx';
import { useVoice } from './voice.js';

const socket = io();
const LS = window.localStorage;
const uid = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
const pid = (() => { let p = LS.getItem('sw_pid'); if (!p) { p = uid(); LS.setItem('sw_pid', p); } return p; })();
const ord = (n) => n + ['th', 'st', 'nd', 'rd'][n % 10 > 3 || Math.floor((n % 100) / 10) === 1 ? 0 : n % 10];
const LV = { simple: 'Simple', medium: 'Medium', hard: 'Hard' };

function RemoteAudio({ stream, muted }) {
  const ref = useRef(null);
  useEffect(() => {
    const a = ref.current; if (!a) return;
    if (a.srcObject !== stream) a.srcObject = stream;
    a.muted = muted; a.play?.().catch(() => {});
  }, [stream, muted]);
  return <audio ref={ref} className="remote" autoPlay playsInline />;
}

function VoiceBar({ voice }) {
  return (
    <div className="voice card row">
      <button className={voice.micOn ? 'on' : ''} onClick={() => voice.setMicOn(!voice.micOn)}>{voice.micOn ? '🎙 Mic on' : '🔇 Mic muted'}</button>
      <button className={voice.soundOn ? 'on' : ''} onClick={() => voice.setSoundOn(!voice.soundOn)}>{voice.soundOn ? '🔊 Sound on' : '🔈 Sound off'}</button>
      <span className="note">Open voice chat for everyone, all game long. Headphones stop echo.</span>
      {voice.status && <span className="note warn">{voice.status}</span>}
    </div>
  );
}

function useLeft(v) {
  const end = useRef(0), [left, setLeft] = useState(Math.ceil(v.remaining / 1000));
  useEffect(() => {
    end.current = Date.now() + v.remaining;
    const tick = () => setLeft(Math.max(0, Math.ceil((end.current - Date.now()) / 1000)));
    tick(); const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [v.phase, v.turnNo, v.remaining]);
  return left;
}

function NumField({ value, min, max, onCommit, disabled }) {
  const [t, setT] = useState(String(value));
  useEffect(() => setT(String(value)), [value]);
  const commit = () => {
    const n = Math.max(min, Math.min(max, Math.round(+t) || value));
    setT(String(n)); if (n !== value) onCommit(n);
  };
  return <input type="number" inputMode="numeric" min={min} max={max} value={t} disabled={disabled}
    onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
}

export default function App() {
  const [v, setV] = useState(null), [err, setErr] = useState(''), [online, setOnline] = useState(socket.connected);
  const peerIds = useMemo(() => (v ? v.players.filter((p) => p.connected && p.id !== v.me).map((p) => p.id).sort() : []), [v]);
  const voice = useVoice(socket, v?.me, peerIds);

  useEffect(() => {
    const onState = (s) => setV(s);
    const rejoin = () => {
      setOnline(true);
      const code = LS.getItem('sw_room');
      if (code) socket.emit('room:join', { code, pid, name: LS.getItem('sw_name') || '' }, (r) => { if (r?.error) { LS.removeItem('sw_room'); setV(null); } });
    };
    const off = () => setOnline(false);
    socket.on('state', onState); socket.on('connect', rejoin); socket.on('disconnect', off);
    if (socket.connected) rejoin();
    return () => { socket.off('state', onState); socket.off('connect', rejoin); socket.off('disconnect', off); };
  }, []);

  const enter = (ev, d) => {
    setErr('');
    socket.emit(ev, { ...d, pid }, (r) => {
      if (r?.error) return setErr(r.error);
      LS.setItem('sw_room', r.code); LS.setItem('sw_name', d.name);
    });
  };
  const leave = () => { socket.emit('room:leave'); LS.removeItem('sw_room'); setV(null); };

  let body;
  if (!v) body = <Home enter={enter} err={err} />;
  else if (v.phase === 'lobby') body = <Lobby v={v} />;
  else if (v.phase === 'describing' || v.phase === 'collecting') body = <Play key={v.turnNo} v={v} />;
  else if (v.phase === 'voting') body = <Vote v={v} />;
  else if (v.phase === 'result') body = <Result v={v} />;
  else body = <Final v={v} leave={leave} />;

  return (
    <div className="wrap">
      {!online && <div className="banner">Connection lost. Reconnecting…</div>}
      <header className="top">
        <div className="logo">Sketch Whisper</div>
        {v && <button onClick={leave}>Leave room</button>}
      </header>
      {v && <VoiceBar voice={voice} />}
      <div className="audios">{Object.entries(voice.streams).map(([id, st]) => <RemoteAudio key={id} stream={st} muted={!voice.soundOn} />)}</div>
      {body}
    </div>
  );
}

function Home({ enter, err }) {
  const [name, setName] = useState(LS.getItem('sw_name') || '');
  const [code, setCode] = useState((new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 4));
  const ok = name.trim().length > 0;
  return (
    <div className="card home">
      <h1>One person describes. Everyone else draws.</h1>
      <p className="lead">Someone sees a diagram and explains it out loud. The rest of the room draws what they hear. The closest copies score.</p>
      <label>Your name
        <input value={name} maxLength={16} onChange={(e) => setName(e.target.value)} placeholder="e.g. Asha" />
      </label>
      <div className="row"><button className="primary" disabled={!ok} onClick={() => enter('room:create', { name })}>Create a room</button></div>
      <div className="or">or join friends</div>
      <div className="row">
        <input className="code" value={code} maxLength={4} placeholder="CODE" onChange={(e) => setCode(e.target.value.toUpperCase())} />
        <button disabled={!ok || code.length < 4} onClick={() => enter('room:join', { name, code })}>Join room</button>
      </div>
      {err && <p className="err">{err}</p>}
    </div>
  );
}

function Lobby({ v }) {
  const host = v.hostId === v.me, s = v.settings, [copied, setCopied] = useState(false);
  const set = (p) => socket.emit('settings:update', { ...s, ...p });
  const link = `${location.origin}/?room=${v.code}`;
  const copy = () => navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  const n = v.players.length;
  return (
    <div className="grid">
      <div className="card">
        <h2>Room <span className="roomcode">{v.code}</span></h2>
        <div className="row">
          <button onClick={copy}>{copied ? 'Link copied' : 'Copy invite link'}</button>
          <span className="note">Share the link or the 4-letter code.</span>
        </div>
        <h3>Game settings</h3>
        <div className="settings">
          <label>Rounds (1 to 10)
            <NumField value={s.rounds} min={1} max={10} disabled={!host} onCommit={(n) => set({ rounds: n })} />
          </label>
          <div className="timeset">
            <label>Seconds per turn (10 to 600)
              <NumField value={s.time} min={10} max={600} disabled={!host} onCommit={(n) => set({ time: n })} />
            </label>
            <div className="chips">
              {[30, 60, 90, 120, 180].map((t) => <button key={t} className={s.time === t ? 'on' : ''} disabled={!host} onClick={() => set({ time: t })}>{t}s</button>)}
            </div>
          </div>
          <label>Difficulty
            <select value={s.level} disabled={!host} onChange={(e) => set({ level: e.target.value })}>
              <option value="mixed">Mixed</option><option value="simple">Simple</option><option value="medium">Medium</option><option value="hard">Hard</option>
            </select>
          </label>
          <label>Who judges the drawings?
            <select value={s.evalMode} disabled={!host} onChange={(e) => set({ evalMode: e.target.value })}>
              <option value="system">The system (automatic)</option><option value="vote">The players (majority vote)</option>
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={s.describerBonus} disabled={!host} onChange={(e) => set({ describerBonus: e.target.checked })} />
            Describer earns a point when at least half the drawers succeed
          </label>
        </div>
        <p className="note">Each round, every player describes once. This game: {s.rounds * n} turns.</p>
        {host
          ? <button className="primary" disabled={n < 2} onClick={() => socket.emit('game:start', {}, (r) => r?.error && alert(r.error))}>{n < 2 ? 'Waiting for another player…' : 'Start game'}</button>
          : <p className="note">Waiting for the host to start the game…</p>}
      </div>
      <div className="card board">
        <h3>Players ({n})</h3>
        {v.players.map((p) => <div className="prow" key={p.id}><span>{p.name}{p.id === v.me ? ' (you)' : ''}</span><span>{p.id === v.hostId ? 'host' : ''}</span></div>)}
      </div>
    </div>
  );
}

function Board({ v }) {
  const live = v.phase === 'describing' || v.phase === 'collecting';
  return (
    <div className="card board">
      <h3>Scores</h3>
      {[...v.players].sort((a, b) => b.score - a.score).map((p) => (
        <div key={p.id} className={'prow' + (p.connected ? '' : ' off')}>
          <span>{p.id === v.describerId ? '🎤 ' : ''}{p.name}{p.id === v.me ? ' (you)' : ''}</span>
          <span>{live && v.done.includes(p.id) ? '✔ ' : ''}<b>{p.score}</b></span>
        </div>
      ))}
    </div>
  );
}

function Bar({ v, left, label }) {
  return (
    <div className="bar card row">
      <span className="pill">Round {v.round}/{v.totalRounds}</span>
      <span className="pill">Turn {v.turnInRound}/{v.turnsPerRound}</span>
      {v.level && <span className={'pill lv ' + v.level}>{LV[v.level]}</span>}
      {label && <b>{label}</b>}
      <span className={'timer' + (left <= 10 ? ' hot' : '')}>{left}s</span>
    </div>
  );
}

function Play({ v }) {
  const isD = v.describerId === v.me, collecting = v.phase === 'collecting', done = v.done.includes(v.me);
  const latest = useRef([]), left = useLeft(v);
  const dn = v.players.find((p) => p.id === v.describerId)?.name;
  useEffect(() => { if (collecting && !isD && !done) socket.emit('draw:submit', { ops: latest.current }); }, [collecting]);
  return (
    <div className="grid">
      <div>
        <Bar v={v} left={left} label={collecting ? 'Time is up. Collecting drawings…' : ''} />
        {isD ? (
          <div className="card">
            <h2>You are describing. Only you can see this.</h2>
            <Thumb ops={v.diagram} />
            <p className="note">Describe it with words only: which shapes, how big, and where each one sits. Don't share your screen.</p>
            <div className="row">
              <button disabled={collecting} onClick={() => socket.emit('turn:end')}>End turn early</button>
            </div>
          </div>
        ) : (
          <div className="card">
            <h2>{dn} is describing. Listen and draw.</h2>
            <DrawPad disabled={done || collecting} onOps={(o) => { latest.current = o; }} />
            <div className="row">
              <button className="primary" disabled={done || collecting} onClick={() => socket.emit('draw:submit', { ops: latest.current })}>{done ? 'Submitted ✔' : "I'm done"}</button>
            </div>
          </div>
        )}
      </div>
      <Board v={v} />
    </div>
  );
}

function Vote({ v }) {
  const left = useLeft(v);
  const targets = v.players.filter((p) => p.id !== v.describerId && v.drawings[p.id]?.length);
  const vote = (target, ok) => socket.emit('vote:cast', { target, ok });
  return (
    <div className="grid">
      <div>
        <Bar v={v} left={left} label="Vote: is each drawing close enough to the original?" />
        <div className="card"><h3>The original</h3><Thumb ops={v.diagram} /></div>
        <div className="gallery">
          {targets.map((p) => (
            <div className="card" key={p.id}>
              <Thumb ops={v.drawings[p.id]} />
              <div className="row"><b>{p.name}</b>
                {p.id === v.me ? <span className="note">your drawing</span> : <>
                  <button className={'yes' + (v.myVotes[p.id] === true ? ' on' : '')} onClick={() => vote(p.id, true)}>✅ Close enough</button>
                  <button className={'no' + (v.myVotes[p.id] === false ? ' on' : '')} onClick={() => vote(p.id, false)}>❌ Not really</button>
                </>}
              </div>
            </div>
          ))}
        </div>
      </div>
      <Board v={v} />
    </div>
  );
}

function Result({ v }) {
  const left = useLeft(v), host = v.hostId === v.me, r = v.result, sys = v.settings.evalMode === 'system';
  const dn = v.players.find((p) => p.id === r.describerId)?.name;
  return (
    <div className="grid">
      <div>
        <Bar v={v} left={left} label="Turn result" />
        <div className="card"><h3>The original: {v.diagramName}</h3><Thumb ops={v.diagram} /></div>
        <div className="gallery">
          {r.entries.map((e) => (
            <div className={'card verdict ' + (e.correct ? 'good' : 'miss')} key={e.id}>
              <Thumb ops={v.drawings[e.id] || []} />
              <div className="row"><b>{e.name}</b><span>{e.correct ? '✅ +1 point' : '❌ No point'}</span>
                <span className="note">{sys ? `${e.pct}% match` : `${e.yes} yes, ${e.no} no`}</span></div>
            </div>
          ))}
        </div>
        {r.bonus > 0 && <p className="card">🎤 {dn} earns +1 for describing well.</p>}
        {host && <button className="primary" onClick={() => socket.emit('turn:next')}>Next turn now</button>}
      </div>
      <Board v={v} />
    </div>
  );
}

function Final({ v, leave }) {
  const host = v.hostId === v.me, top = v.ranking.filter((p) => p.rank <= 3), rest = v.ranking.filter((p) => p.rank > 3);
  return (
    <div className="card final">
      <h1>Final results</h1>
      {top.map((p) => (
        <div key={p.id} className={'podium r' + p.rank}>
          <span className="medal">{['🥇', '🥈', '🥉'][p.rank - 1]}</span>
          <span className="rk">{ord(p.rank)}</span>
          <span className="nm">{p.name}{p.id === v.me ? ' (you)' : ''}</span>
          <b>{p.score} pts</b>
        </div>
      ))}
      {rest.length > 0 && (
        <div className="rest">{rest.map((p) => <div className="prow" key={p.id}><span>{ord(p.rank)}  {p.name}{p.id === v.me ? ' (you)' : ''}</span><b>{p.score} pts</b></div>)}</div>
      )}
      <div className="row">
        {host ? <button className="primary" onClick={() => socket.emit('game:reset')}>Play again</button> : <span className="note">Waiting for the host to start a new game…</span>}
        <button onClick={leave}>Leave room</button>
      </div>
    </div>
  );
}
