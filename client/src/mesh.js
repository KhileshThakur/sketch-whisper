// Full-mesh group voice: every player connects to every other player (WebRTC, audio only).
// The player with the smaller id always makes the offer, so two peers never collide.
// Signalling is relayed by the game server (see 'rtc:signal' in server/game.js).
// Framework-free on purpose so it can be tested in Node.
const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };

export function createMesh({ socket, me, micPromise, onStream = () => {}, RTC = globalThis.RTCPeerConnection }) {
  const peers = {}, cands = {}, chain = {}, offerQueued = {};
  let ids = [], dead = false, stream = null;
  micPromise.then((s) => { stream = s; });

  const send = (to, data) => socket.emit('rtc:signal', { to, data });
  const bad = (e) => !e || ['failed', 'closed'].includes(e.pc.connectionState) ||
    (e.pc.connectionState !== 'connected' && Date.now() - e.born > 15000);
  const enqueue = (id, fn) => { chain[id] = (chain[id] || Promise.resolve()).then(() => (dead ? null : fn())).catch((e) => console.warn('voice', e)); };

  function close(id) {
    const e = peers[id];
    if (e) { e.pc.onicecandidate = null; e.pc.ontrack = null; try { e.pc.close(); } catch {} delete peers[id]; onStream(id, null); }
    delete cands[id];
  }
  function make(id) {
    close(id);
    const pc = new RTC(ICE);
    peers[id] = { pc, born: Date.now() }; cands[id] = [];
    pc.onicecandidate = (ev) => ev.candidate && send(id, { type: 'cand', c: ev.candidate });
    pc.ontrack = (ev) => ev.streams[0] && onStream(id, ev.streams[0]);
    return pc;
  }
  const addLocal = (pc, offerer) => {
    if (stream) stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    else if (offerer) pc.addTransceiver('audio', { direction: 'recvonly' }); // no mic: still listen
  };
  const flush = async (id, pc) => { for (const c of cands[id] || []) await pc.addIceCandidate(c).catch(() => {}); cands[id] = []; };

  async function offerTo(id) {
    await micPromise; if (dead) return;
    const pc = make(id); addLocal(pc, true);
    await pc.setLocalDescription(await pc.createOffer());
    send(id, { type: 'offer', sdp: pc.localDescription });
  }
  function queueOffer(id) {
    if (offerQueued[id]) return;
    offerQueued[id] = true;
    enqueue(id, async () => { offerQueued[id] = false; await offerTo(id); });
  }

  async function handle(from, d) {
    if (d.type === 'hello') {
      // a bigger-id peer (re)started and has no connection to us: offer again, unless we just did
      if (me < from && !(peers[from] && Date.now() - peers[from].born < 4000)) await offerTo(from);
    } else if (d.type === 'offer') {
      await micPromise; if (dead) return;
      const pc = make(from);
      await pc.setRemoteDescription(d.sdp);
      addLocal(pc, false);
      await flush(from, pc);
      await pc.setLocalDescription(await pc.createAnswer());
      send(from, { type: 'answer', sdp: pc.localDescription });
    } else if (d.type === 'answer') {
      const e = peers[from];
      if (e && e.pc.signalingState === 'have-local-offer') { await e.pc.setRemoteDescription(d.sdp); await flush(from, e.pc); }
    } else if (d.type === 'cand') {
      const e = peers[from];
      if (e && e.pc.remoteDescription) await e.pc.addIceCandidate(d.c).catch(() => {});
      else (cands[from] ??= []).push(d.c);
    }
  }
  const onSignal = ({ from, data }) => { if (from !== me && data) enqueue(from, () => handle(from, data)); };
  socket.on('rtc:signal', onSignal);

  function reconcile() {
    if (dead) return;
    const want = new Set(ids);
    for (const id of Object.keys(peers)) if (!want.has(id)) close(id);
    for (const id of ids) {
      if (!bad(peers[id])) continue;
      if (me < id) queueOffer(id); else send(id, { type: 'hello' });
    }
  }
  const ticker = setInterval(reconcile, 3000);

  return {
    setIds(list) { ids = [...new Set(list)].filter((x) => x !== me).sort(); reconcile(); },
    setMic(on) { stream?.getAudioTracks().forEach((t) => { t.enabled = on; }); },
    states() { return Object.fromEntries(Object.entries(peers).map(([id, e]) => [id, e.pc.connectionState])); },
    destroy() {
      dead = true; clearInterval(ticker); socket.off('rtc:signal', onSignal);
      Object.keys(peers).forEach(close);
    },
  };
}
