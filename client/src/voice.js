import { useEffect, useRef, useState } from 'react';

// Voice goes describer -> every drawer over WebRTC (peer to peer, free STUN).
// Signalling is relayed by the game server over the existing socket.
const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };

export function useVoice(socket, me, describerId, turnNo) {
  const [micOn, setMicOn] = useState(true), [soundOn, setSoundOn] = useState(true), [status, setStatus] = useState('');
  const audioRef = useRef(null), micRef = useRef(true), soundRef = useRef(true);
  const R = useRef({ pcs: {}, born: {}, cands: {}, chain: {}, stream: null });
  const isD = me === describerId;
  micRef.current = micOn; soundRef.current = soundOn;

  useEffect(() => { R.current.stream?.getAudioTracks().forEach((t) => { t.enabled = micOn; }); }, [micOn]);
  useEffect(() => { if (audioRef.current) audioRef.current.muted = !soundOn; }, [soundOn]);

  useEffect(() => {
    const st = R.current; let dead = false, gotOffer = false, ticker = null;
    const send = (to, data) => socket.emit('rtc:signal', { to, data });
    const mkPc = (peer) => {
      st.pcs[peer]?.close();
      const pc = new RTCPeerConnection(ICE);
      st.pcs[peer] = pc; st.born[peer] = Date.now(); st.cands[peer] = [];
      pc.onicecandidate = (e) => e.candidate && send(peer, { type: 'cand', c: e.candidate });
      return pc;
    };
    const flush = async (peer, pc) => {
      for (const c of st.cands[peer] || []) await pc.addIceCandidate(c).catch(() => {});
      st.cands[peer] = [];
    };

    let streamP = null;
    if (isD) {
      if (!navigator.mediaDevices?.getUserMedia) setStatus('Microphone unavailable (the page must be opened over https).');
      else streamP = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
        .then((s) => {
          if (dead) { s.getTracks().forEach((t) => t.stop()); return null; }
          st.stream = s; s.getAudioTracks().forEach((t) => { t.enabled = micRef.current; }); return s;
        })
        .catch(() => { setStatus('Microphone blocked. Allow mic access in your browser, then reload the page.'); return null; });
    } else {
      // Ask the describer for audio until an offer arrives (covers late joiners and slow mic prompts).
      const ask = () => { if (!gotOffer) send(describerId, { type: 'ready' }); };
      ask(); ticker = setInterval(ask, 2500);
    }

    const handle = async (from, d) => {
      if (d.type === 'ready' && isD) {
        const s = await streamP;
        if (!s || dead) return;
        if (st.pcs[from] && Date.now() - st.born[from] < 4000) return;
        const pc = mkPc(from);
        s.getTracks().forEach((t) => pc.addTrack(t, s));
        await pc.setLocalDescription(await pc.createOffer());
        send(from, { type: 'offer', sdp: pc.localDescription });
      } else if (d.type === 'offer' && !isD) {
        gotOffer = true; clearInterval(ticker);
        const pc = mkPc(from);
        pc.ontrack = (e) => {
          const a = audioRef.current; if (!a) return;
          a.srcObject = e.streams[0]; a.muted = !soundRef.current;
          a.play().then(() => setStatus('')).catch(() => setStatus('Tap anywhere on the page to start the sound.'));
        };
        await pc.setRemoteDescription(d.sdp);
        await flush(from, pc);
        await pc.setLocalDescription(await pc.createAnswer());
        send(from, { type: 'answer', sdp: pc.localDescription });
      } else if (d.type === 'answer' && isD) {
        const pc = st.pcs[from];
        if (pc && pc.signalingState === 'have-local-offer') { await pc.setRemoteDescription(d.sdp); await flush(from, pc); }
      } else if (d.type === 'cand') {
        const pc = st.pcs[from];
        if (pc && pc.remoteDescription) await pc.addIceCandidate(d.c).catch(() => {});
        else (st.cands[from] ??= []).push(d.c);
      }
    };
    const onSig = ({ from, data }) => {
      st.chain[from] = (st.chain[from] || Promise.resolve()).then(() => handle(from, data)).catch((e) => console.warn('voice', e));
    };
    socket.on('rtc:signal', onSig);
    const unlock = () => { audioRef.current?.srcObject && audioRef.current.play().then(() => setStatus('')).catch(() => {}); };
    document.addEventListener('click', unlock);

    return () => {
      dead = true; clearInterval(ticker);
      socket.off('rtc:signal', onSig); document.removeEventListener('click', unlock);
      Object.values(st.pcs).forEach((p) => p.close());
      st.pcs = {}; st.born = {}; st.cands = {}; st.chain = {};
      st.stream?.getTracks().forEach((t) => t.stop()); st.stream = null;
      if (audioRef.current) audioRef.current.srcObject = null;
      setStatus('');
    };
  }, [describerId, turnNo, me]);

  return { audioRef, micOn, setMicOn, soundOn, setSoundOn, status };
}
