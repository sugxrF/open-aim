# openVaim Multiplayer Server (experimental)

Standalone Node.js room/presence server. It is intentionally separate from the Electron app so it can be deployed to a public host.

## Requirements

- Node.js 20+
- A host that supports persistent Node.js processes and WebSocket upgrades

## Run locally

```bash
cd multiplayer-server
npm install
npm start
```

The server listens on `0.0.0.0:8787` by default.

- `GET /health`: health and counts
- `GET /rooms`: current public rooms
- `WS /ws`: room protocol

Set `PORT`, `HOST`, `MAX_ROOMS`, `MAX_PLAYERS_PER_ROOM`, `ROOM_TTL_MS`, and `ALLOWED_ORIGIN` with environment variables.

## Protocol v1

Send JSON messages over `/ws`:

- `{"type":"rooms:subscribe"}`
- `{"type":"room:create","name":"Practice","playerName":"Player","isPublic":true,"capacity":8}`
- `{"type":"room:join","code":"ABC234","playerName":"Player"}`
- `{"type":"room:leave"}`
- `{"type":"player:move","position":[0,0,0],"rotation":[0,0,0]}`
- `{"type":"player:action","action":"shoot"}`

Server messages include `server:ready`, `rooms:update`, `room:joined`, `room:left`, `player:joined`, `player:left`, `player:moved`, `player:action`, `room:host`, and `error`.

Room codes are six characters, case-insensitive, and avoid ambiguous characters. Empty rooms are removed when their last player disconnects. The host role transfers when the host leaves.

## Current scope and limitations

This is a foundation, not finished multiplayer gameplay. It provides public/private room discovery, invite codes, player presence, host handoff, and a small movement/action relay. It does **not** yet render remote players, synchronize the game simulation, provide authoritative hit detection, persist rooms, authenticate accounts, or include abuse/rate-limit infrastructure suitable for a large public launch.

Before exposing a production instance to the internet, configure `ALLOWED_ORIGIN`, add TLS through the hosting provider, authentication/abuse controls, and monitoring. Room/player state currently lives in memory and resets on restart.
