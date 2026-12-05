"use strict";

const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { WebSocket } = require("ws");
const { test } = require("node:test");
const assert = require("node:assert/strict");

const PORT = 18787;
let child;

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (response.ok) return;
    } catch {}
    await delay(100);
  }
  throw new Error("Multiplayer server did not start");
}
function client() {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const messages = [];
  ws.on("message", raw => {
    try { messages.push(JSON.parse(raw.toString())); } catch {}
  });
  return { ws, messages };
}
async function waitForMessage(peer, type) {
  for (let i = 0; i < 60; i++) {
    const found = peer.messages.find(m => m.type === type);
    if (found) return found;
    await delay(25);
  }
  throw new Error(`Timed out waiting for ${type}`);
}

test("public room creation, invite-code joining and presence", async t => {
  child = spawn(process.execPath, ["src/server.js"], {
    cwd: __dirname + "/..",
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1" },
    stdio: "ignore"
  });
  t.after(() => { if (child && !child.killed) child.kill("SIGTERM"); });
  await waitForServer();

  const host = client();
  const guest = client();
  t.after(() => { host.ws.terminate(); guest.ws.terminate(); });
  await Promise.all([once(host.ws, "open"), once(guest.ws, "open")]);

  host.ws.send(JSON.stringify({ type: "room:create", name: "Test lobby", playerName: "Host", isPublic: true }));
  const joined = await waitForMessage(host, "room:joined");
  assert.match(joined.room.code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(joined.room.players, 1);
  assert.equal(joined.hostId, joined.playerId);

  guest.ws.send(JSON.stringify({ type: "room:join", code: joined.room.code, playerName: "Guest" }));
  const guestJoined = await waitForMessage(guest, "room:joined");
  assert.equal(guestJoined.room.code, joined.room.code);
  assert.equal(guestJoined.players.length, 2);

  const roomList = await fetch(`http://127.0.0.1:${PORT}/rooms`).then(r => r.json());
  assert.equal(roomList.rooms.length, 1);
  assert.equal(roomList.rooms[0].players, 2);

  guest.ws.close();
  await waitForMessage(host, "player:left");
});
