"use strict";

const http = require("node:http");
const crypto = require("node:crypto");
const { WebSocketServer, WebSocket } = require("ws");

const PORT = boundedInt(process.env.PORT, 8787, 1, 65535);
const HOST = process.env.HOST || "0.0.0.0";
const MAX_ROOMS = boundedInt(process.env.MAX_ROOMS, 500, 1, 10000);
const MAX_PLAYERS = boundedInt(process.env.MAX_PLAYERS_PER_ROOM, 8, 2, 32);
const ROOM_TTL_MS = boundedInt(process.env.ROOM_TTL_MS, 1800000, 60000, 86400000);
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const rooms = new Map();
const membership = new WeakMap();
const roomWatchers = new Set();
let roomVersion = 0;

function boundedInt(value, fallback, min, max) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}
function clean(value, max, fallback) {
  if (typeof value !== "string") return fallback;
  const result = value.replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, max);
  return result || fallback;
}
function send(ws, type, data = {}) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, ...data }));
}
function summary(room) {
  return { code: room.code, name: room.name, players: room.players.size,
    capacity: room.capacity, createdAt: room.createdAt, isPublic: room.isPublic };
}
function publicRooms() {
  return [...rooms.values()].filter(r => r.isPublic).map(summary);
}
function publishRooms() {
  const packet = JSON.stringify({ type: "rooms:update", version: ++roomVersion, rooms: publicRooms() });
  for (const ws of roomWatchers) if (ws.readyState === WebSocket.OPEN) ws.send(packet);
}
function makeCode() {
  for (let tries = 0; tries < 40; tries++) {
    let code = "";
    for (let i = 0; i < 6; i++) code += ALPHABET[crypto.randomInt(ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error("Unable to allocate room code");
}
function leave(ws) {
  const state = membership.get(ws);
  if (!state) return;
  membership.delete(ws);
  const room = rooms.get(state.code);
  if (!room) return;
  room.players.delete(state.playerId);
  if (room.players.size === 0) rooms.delete(room.code);
  else {
    if (room.hostId === state.playerId) {
      room.hostId = room.players.keys().next().value;
      broadcast(room, "room:host", { hostId: room.hostId });
    }
    broadcast(room, "player:left", { playerId: state.playerId, players: room.players.size });
  }
  publishRooms();
}
function broadcast(room, type, data, except) {
  const packet = JSON.stringify({ type, ...data });
  for (const player of room.players.values()) {
    if (player.ws !== except && player.ws.readyState === WebSocket.OPEN) player.ws.send(packet);
  }
}
function fail(ws, code, message) { send(ws, "error", { code, message }); }
function join(ws, code, playerName) {
  const room = rooms.get(code);
  if (!room) return fail(ws, "ROOM_NOT_FOUND", "That room does not exist.");
  if (room.players.size >= room.capacity) return fail(ws, "ROOM_FULL", "That room is full.");
  const id = crypto.randomUUID();
  const player = { id, name: clean(playerName, 20, "Player"), ws, lastMove: 0 };
  room.players.set(id, player);
  membership.set(ws, { code, playerId: id });
  send(ws, "room:joined", { room: summary(room), playerId: id, hostId: room.hostId,
    players: [...room.players.values()].map(p => ({ id: p.id, name: p.name })) });
  broadcast(room, "player:joined", { player: { id, name: player.name }, players: room.players.size }, ws);
  publishRooms();
}
function vector(value) {
  return Array.isArray(value) && value.length === 3 &&
    value.every(n => Number.isFinite(n) && Math.abs(n) <= 1000000);
}
function handle(ws, raw) {
  let msg;
  try {
    if (raw.length > 4096) throw new Error();
    msg = JSON.parse(raw.toString());
  } catch { return fail(ws, "BAD_MESSAGE", "Expected a small JSON message."); }
  if (!msg || typeof msg.type !== "string") return;

  if (msg.type === "rooms:subscribe") {
    roomWatchers.add(ws);
    return send(ws, "rooms:update", { version: roomVersion, rooms: publicRooms() });
  }
  if (msg.type === "room:create") {
    if (membership.has(ws)) return fail(ws, "ALREADY_IN_ROOM", "Leave your current room first.");
    if (rooms.size >= MAX_ROOMS) return fail(ws, "SERVER_FULL", "The server is full.");
    const room = { code: makeCode(), name: clean(msg.name, 32, "Training room"),
      capacity: Math.min(MAX_PLAYERS, Math.max(2, boundedInt(msg.capacity, MAX_PLAYERS, 2, MAX_PLAYERS))),
      isPublic: msg.isPublic === true, createdAt: Date.now(), hostId: null, players: new Map() };
    rooms.set(room.code, room);
    // The creator becomes the first member and room owner.
    join(ws, room.code, msg.playerName);
    room.hostId = membership.get(ws).playerId;
    send(ws, "room:host", { hostId: room.hostId });
    publishRooms();
    return;
  }
  if (msg.type === "room:join") {
    if (membership.has(ws)) return fail(ws, "ALREADY_IN_ROOM", "Leave your current room first.");
    const code = typeof msg.code === "string" ? msg.code.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
    return join(ws, code, msg.playerName);
  }
  if (msg.type === "room:leave") {
    leave(ws);
    return send(ws, "room:left");
  }

  const state = membership.get(ws);
  if (!state) return fail(ws, "NOT_IN_ROOM", "Join a room first.");
  const room = rooms.get(state.code);
  if (!room) return leave(ws);

  if (msg.type === "player:move") {
    const player = room.players.get(state.playerId);
    const now = Date.now();
    if (now - player.lastMove < 33) return;
    if (!vector(msg.position) || !vector(msg.rotation)) return;
    player.lastMove = now;
    broadcast(room, "player:moved", { playerId: player.id, position: msg.position, rotation: msg.rotation }, ws);
  } else if (msg.type === "player:action") {
    if (!["shoot", "reload", "jump", "crouch"].includes(msg.action)) return;
    broadcast(room, "player:action", { playerId: state.playerId, action: msg.action, at: Date.now() }, ws);
  } else if (msg.type === "room:update" && room.hostId === state.playerId) {
    if (typeof msg.isPublic === "boolean") room.isPublic = msg.isPublic;
    if (typeof msg.name === "string") room.name = clean(msg.name, 32, room.name);
    publishRooms();
  }
}

const server = http.createServer((req, res) => {
  const origin = process.env.ALLOWED_ORIGIN || "*";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ status: "ok", rooms: rooms.size,
      players: [...rooms.values()].reduce((sum, r) => sum + r.players.size, 0) }));
  }
  if (req.method === "GET" && req.url === "/rooms") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ rooms: publicRooms() }));
  }
  res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Not found" }));
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
server.on("upgrade", (req, socket, head) => {
  if (req.url !== "/ws") { socket.write("HTTP/1.1 404 Not Found\\r\\n\\r\\n"); return socket.destroy(); }
  const allowed = (process.env.ALLOWED_ORIGIN || "").split(",").map(value => value.trim()).filter(Boolean);
  const origin = req.headers.origin;
  if (allowed.length && origin && !allowed.includes(origin)) {
    socket.write("HTTP/1.1 403 Forbidden\\r\\n\\r\\n");
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit("connection", ws, req));
});
wss.on("connection", ws => {
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });
  ws.on("message", raw => handle(ws, raw));
  ws.on("close", () => { roomWatchers.delete(ws); leave(ws); });
  ws.on("error", () => { roomWatchers.delete(ws); leave(ws); });
  send(ws, "server:ready", { protocol: 1, maxPlayersPerRoom: MAX_PLAYERS });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
heartbeat.unref();

server.listen(PORT, HOST, () => console.log(`openVaim multiplayer listening on ${HOST}:${PORT}`));
function shutdown() {
  clearInterval(heartbeat);
  for (const ws of wss.clients) ws.close(1001, "Server shutting down");
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
