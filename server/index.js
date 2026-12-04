import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import { attach } from './game.js';

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 2e6, cors: { origin: true } });
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../client/dist');

app.get('/healthz', (_q, r) => r.send('ok'));
app.use(express.static(dist));
app.use((_q, r) => {
  const f = path.join(dist, 'index.html');
  fs.existsSync(f) ? r.sendFile(f) : r.status(503).send('Client not built. Run: npm run build');
});

attach(io);
const port = process.env.PORT || 3000;
server.listen(port, '0.0.0.0', () => console.log(`Sketch Whisper on :${port}`));
