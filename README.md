# Sketch Whisper

A multiplayer "describe and draw" game. One player sees a diagram and explains it out loud;
everyone else draws what they hear. Closest copies score. Built with Node, Express, Socket.IO and React.
Free to host, no database, no accounts.

## Deploy on Render (free)

1. Push this folder to a GitHub repository.
2. On https://render.com choose **New > Blueprint** and pick the repo (it reads `render.yaml`),
   or **New > Web Service** with:
   - Build command: `npm install && npm run build`
   - Start command: `npm start`
   - Instance type: Free
3. Open the URL Render gives you. Share the room link with friends.

Render serves everything over https, which browsers require for microphone access.

## How a game works

- The host creates a room, sets **rounds**, **seconds per turn** (any value from 10 to 600), **difficulty** (simple / medium / hard / mixed)
  and **who judges** (system or player vote), then starts the game.
- A round has one turn per player, so each player describes once per round.
- Voice: everyone's mic is open all the time, in the lobby and during the whole game, like a group call. Everyone can talk to everyone. There are mic mute and sound on/off buttons if someone needs them.
- Describer: sees the object and explains it. Drawers: listen and draw. Anyone can chat while playing.
- Scoring: each drawer whose drawing is close enough earns 1 point. Optional: the describer earns 1 point
  when at least half of the drawers succeed (the host can switch this off in the lobby).
- Final screen: 1st, 2nd, 3rd, then everyone else. Ties share a rank. The host can start a new game.

### Judging

- **System:** both drawings are normalised to their own bounding box (so position and size don't matter),
  rasterised to 64x64 and compared with a tolerance-based precision/recall score.
  Pass marks are in `server/game.js` (`RULES`): simple 62%, medium 66%, hard 72%.
  In simulated tests, noisy copies scored well above these and unrelated objects mostly below 62%.
  Raise `min` to be stricter, lower it to be more forgiving.
- **Vote:** every player except the drawer votes "close enough" or "not really" on each drawing.
  A strict majority of votes wins the point. Ties give no point.

### Diagrams

Each turn shows one recognisable object built from simple shapes, never a random pile of shapes.
27 objects ship in three levels (simple: house, snowman, tent...; medium: kite, umbrella, rocket...;
hard: bicycle, castle, robot...). Objects don't repeat within a game, and are randomly mirrored for variety.
The object's name is revealed with the results after each turn.
To add your own, append `['name', () => [ ...shapes ]]` to a level in `server/generate.js`
(helpers `R`, `C`, `T`, `D`, `L`, `arc`, `bez`; the canvas is 800x600).

### Drawing tools

Pen, line, rectangle, circle, triangle, diamond, arrow, eraser (removes whole strokes), 6 colours, brush size, undo, redo, clear.
Shape tools make drawings cleaner and give better system scores.

## Things to know about the free tier

- Render's free instance sleeps after ~15 minutes without traffic. The first visit then takes about 30-60 seconds.
  Open the site a minute before game night, or ping `/healthz` with a free uptime monitor.
- Rooms live in memory. A server restart or redeploy ends active games.
- Voice is a peer-to-peer group call (WebRTC, audio only) with free Google STUN servers. Every player connects to every
  other player, which is fine for friends (best up to about 8 players). Use headphones, otherwise speakers cause echo.
  A few strict networks (some corporate or mobile networks) block this. If someone hears nothing,
  add a TURN server to `ICE` in `client/src/mesh.js` (Metered's Open Relay has a free tier).

## Run locally

    npm install
    npm run build
    npm start            # http://localhost:3000

Development with hot reload: `npm run dev:server` in one terminal and `npm run dev:client` in another (http://localhost:5173).

## Layout

    server/index.js     Express + static hosting + Socket.IO
    server/game.js      rooms, turns, voting, scoring, WebRTC signalling relay
    server/generate.js  library of objects to describe (simple / medium / hard)
    shared/geom.js      drawing geometry + similarity scoring, used by server and client
    client/src/         React app: lobby, canvas, voting, results
    client/src/mesh.js  group voice call (WebRTC mesh), voice.js is its React wrapper
