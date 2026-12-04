import { useEffect, useRef, useState } from 'react';
import { createMesh } from './mesh.js';

// Open mic for everyone, all the time: joins the group call as soon as you are in a room.
// Mute/sound buttons are there if you need them, but the default is mic on.
export function useVoice(socket, me, peerIds) {
  const [micOn, setMicOn] = useState(true), [soundOn, setSoundOn] = useState(true);
  const [status, setStatus] = useState(''), [streams, setStreams] = useState({});
  const mesh = useRef(null), micRef = useRef(true);
  micRef.current = micOn;
  const key = peerIds.join('|');

  useEffect(() => {
    if (!me) return undefined;
    let dead = false;
    let micPromise;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('Microphone needs a secure (https) page. You can still listen.');
      micPromise = Promise.resolve(null);
    } else {
      micPromise = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .then((s) => {
          if (dead) { s.getTracks().forEach((t) => t.stop()); return null; }
          s.getAudioTracks().forEach((t) => { t.enabled = micRef.current; });
          return s;
        })
        .catch(() => { setStatus('Microphone blocked: you can hear others but they cannot hear you. Allow the mic in your browser and reload.'); return null; });
    }
    const m = createMesh({
      socket, me, micPromise,
      onStream: (id, s) => setStreams((cur) => { const n = { ...cur }; if (s) n[id] = s; else delete n[id]; return n; }),
    });
    mesh.current = m;
    return () => {
      dead = true; m.destroy(); mesh.current = null;
      micPromise.then((s) => s?.getTracks().forEach((t) => t.stop()));
      setStreams({}); setStatus('');
    };
  }, [me]);

  useEffect(() => { mesh.current?.setIds(peerIds); }, [key, me]);
  useEffect(() => { mesh.current?.setMic(micOn); }, [micOn]);
  useEffect(() => { // browsers may hold audio until a click
    const go = () => document.querySelectorAll('audio.remote').forEach((a) => a.paused && a.play().catch(() => {}));
    document.addEventListener('click', go);
    return () => document.removeEventListener('click', go);
  }, []);

  return { micOn, setMicOn, soundOn, setSoundOn, status, streams };
}
