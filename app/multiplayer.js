(() => {
  "use strict";
  if (window.__openVaimMultiplayerLoaded) return;
  window.__openVaimMultiplayerLoaded = true;

  const DEFAULT_SERVER = "ws://127.0.0.1:8787/ws";
  let socket = null;
  let currentRoom = null;
  let currentPlayerId = null;
  let hostId = null;
  let reconnectTimer = null;
  let rooms = [];
  const el = (tag, attrs = {}, text = "") => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key === "style") node.style.cssText = value;
      else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value);
    }
    if (text) node.textContent = text;
    return node;
  };
  const style = el("style");
  style.textContent = `
    #ovm-launch{position:fixed;right:22px;bottom:22px;z-index:2147483000;border:1px solid #ff4655;background:#171a22;color:#fff;border-radius:7px;padding:12px 17px;font:700 12px/1.2 "Segoe UI",sans-serif;letter-spacing:.08em;cursor:pointer;box-shadow:0 8px 30px #0008}
    #ovm-launch:hover{background:#252a35}
    #ovm-panel{position:fixed;inset:0;z-index:2147483001;display:none;place-items:center;background:#05070bd9;font:14px/1.4 "Segoe UI",sans-serif;color:#e9ebf0}
    #ovm-panel.open{display:grid}
    #ovm-card{box-sizing:border-box;width:min(540px,calc(100vw - 28px));max-height:85vh;overflow:auto;background:#11151d;border:1px solid #303746;border-radius:12px;padding:22px;box-shadow:0 24px 80px #000b}
    #ovm-card h2{margin:0 0 4px;font-size:22px;letter-spacing:.04em;color:#fff}
    #ovm-card p{color:#9ba4b4;margin:0 0 18px;font-size:12px}
    .ovm-row{display:flex;gap:8px;margin:10px 0}
    .ovm-input{min-width:0;flex:1;background:#090c12;border:1px solid #333c4b;border-radius:6px;padding:11px;color:#fff;font:inherit;outline:none}
    .ovm-input:focus{border-color:#ff4655}
    .ovm-btn{border:1px solid #414a59;border-radius:6px;padding:10px 13px;background:#242a35;color:#fff;font:700 11px "Segoe UI",sans-serif;letter-spacing:.05em;cursor:pointer}
    .ovm-btn.primary{background:#ff4655;border-color:#ff4655;color:#fff}
    .ovm-btn:disabled{opacity:.45;cursor:default}
    #ovm-status{min-height:18px;color:#aeb7c5;font-size:12px;margin:10px 0}
    #ovm-status.error{color:#ff7b86}
    #ovm-code{font-size:24px;letter-spacing:.22em;font-weight:800;color:#fff}
    #ovm-players,#ovm-rooms{list-style:none;padding:0;margin:8px 0}
    #ovm-players li,#ovm-rooms li{display:flex;justify-content:space-between;gap:8px;align-items:center;padding:9px 10px;margin:5px 0;background:#1b202a;border-radius:6px;color:#dce0e8;font-size:12px}
    .ovm-muted{color:#8892a2;font-size:11px}
    #ovm-close{float:right}
  `;
  document.documentElement.appendChild(style);

  const launch = el("button", { id: "ovm-launch", type: "button" }, "MULTIPLAYER");
  const panel = el("div", { id: "ovm-panel" });
  const card = el("section", { id: "ovm-card" });
  const close = el("button", { id: "ovm-close", class: "ovm-btn", type: "button" }, "CLOSE");
  const title = el("h2", {}, "MULTIPLAYER");
  const subtitle = el("p", {}, "Create a room, invite friends, or browse public training rooms.");
  const status = el("div", { id: "ovm-status" }, "Not connected");
  const serverInput = el("input", { class: "ovm-input", placeholder: "WebSocket server URL", value: localStorage.getItem("ovm-server") || DEFAULT_SERVER, "aria-label": "Server URL" });
  const nameInput = el("input", { class: "ovm-input", placeholder: "Your player name", maxlength: "20", value: localStorage.getItem("ovm-name") || "Player", "aria-label": "Player name" });
  const connect = el("button", { class: "ovm-btn primary", type: "button" }, "CONNECT");
  const visibility = el("select", { class: "ovm-input", "aria-label": "Room visibility" });
  visibility.append(el("option", { value: "public" }, "Public room"), el("option", { value: "private" }, "Private room"));
  const create = el("button", { class: "ovm-btn primary", type: "button", disabled: "true" }, "CREATE ROOM");
  const codeInput = el("input", { class: "ovm-input", placeholder: "6-CHARACTER CODE", maxlength: "6", "aria-label": "Room code" });
  const join = el("button", { class: "ovm-btn", type: "button", disabled: "true" }, "JOIN");
  const codeLabel = el("div", { id: "ovm-code" });
  const playersTitle = el("div", { class: "ovm-muted" }, "PLAYERS IN ROOM");
  const playersList = el("ul", { id: "ovm-players" });
  const leave = el("button", { class: "ovm-btn", type: "button", disabled: "true" }, "LEAVE ROOM");
  const roomsTitle = el("div", { class: "ovm-muted" }, "PUBLIC ROOMS");
  const roomList = el("ul", { id: "ovm-rooms" });
  const refresh = el("button", { class: "ovm-btn", type: "button", disabled: "true" }, "REFRESH LIST");
  const row = (...children) => { const r = el("div", { class: "ovm-row" }); children.forEach(n => r.appendChild(n)); return r; };
  card.append(close, title, subtitle, row(serverInput, connect), row(nameInput), status, row(visibility, create), row(codeInput, join), codeLabel, playersTitle, playersList, row(leave), roomsTitle, roomList, row(refresh));
  panel.appendChild(card);
  document.documentElement.append(launch, panel);

  function setStatus(message, error = false) {
    status.textContent = message;
    status.classList.toggle("error", error);
  }
  function send(type, data = {}) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ type, ...data }));
    return true;
  }
  function drawRooms() {
    roomList.replaceChildren();
    if (!rooms.length) roomList.appendChild(el("li", {}, "No public rooms right now."));
    for (const room of rooms) {
      const item = el("li");
      const label = el("span", {}, room.name + " · " + room.players + "/" + room.capacity);
      const btn = el("button", { class: "ovm-btn", type: "button" }, "JOIN");
      btn.disabled = room.players >= room.capacity || !!currentRoom;
      btn.addEventListener("click", () => send("room:join", { code: room.code, playerName: nameInput.value }));
      item.append(label, btn);
      roomList.appendChild(item);
    }
  }
  function drawPlayers(players) {
    playersList.replaceChildren();
    for (const player of players || []) {
      const item = el("li");
      item.append(el("span", {}, player.name + (player.id === currentPlayerId ? " (YOU)" : "")),
        el("span", { class: "ovm-muted" }, player.id === hostId ? "HOST" : "PLAYER"));
      playersList.appendChild(item);
    }
  }
  function disconnect(message) {
    if (socket) { const old = socket; socket = null; old.close(); }
    currentRoom = null; currentPlayerId = null; hostId = null;
    create.disabled = true; join.disabled = true; leave.disabled = true; refresh.disabled = true;
    codeLabel.textContent = ""; playersList.replaceChildren();
    setStatus(message, true);
  }
  function connectNow() {
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) { setStatus("Already connected or connecting."); return; }
    const url = serverInput.value.trim();
    if (!/^wss?:\/\//i.test(url)) return setStatus("Use a ws:// or wss:// server URL.", true);
    localStorage.setItem("ovm-server", url);
    localStorage.setItem("ovm-name", nameInput.value.trim().slice(0, 20));
    clearTimeout(reconnectTimer);
    setStatus("Connecting…");
    try { socket = new WebSocket(url); } catch { return disconnect("Invalid server URL."); }
    const ws = socket;
    socket.addEventListener("open", () => {
      setStatus("Connected · " + url);
      create.disabled = false; refresh.disabled = false;
      send("rooms:subscribe");
    });
    socket.addEventListener("message", event => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.type === "rooms:update") { rooms = Array.isArray(msg.rooms) ? msg.rooms : []; drawRooms(); }
      else if (msg.type === "room:joined") {
        currentRoom = msg.room; currentPlayerId = msg.playerId; hostId = msg.hostId;
        codeLabel.textContent = "ROOM CODE  " + currentRoom.code;
        drawPlayers(msg.players);
        leave.disabled = false; join.disabled = true; create.disabled = true;
        setStatus("Joined " + currentRoom.name + ". Share the code with friends.");
        drawRooms();
      } else if (msg.type === "player:joined") {
        const item = msg.player;
        const li = el("li", { "data-player-id": item.id });
        li.append(el("span", {}, item.name), el("span", { class: "ovm-muted" }, "PLAYER"));
        playersList.appendChild(li);
        setStatus(item.name + " joined.");
      } else if (msg.type === "player:left") {
        playersList.querySelector(`[data-player-id="${CSS.escape(msg.playerId)}"]`)?.remove();
        setStatus("A player left.");
      } else if (msg.type === "room:host") { hostId = msg.hostId; }
      else if (msg.type === "room:left") {
        currentRoom = null; currentPlayerId = null; hostId = null;
        codeLabel.textContent = ""; playersList.replaceChildren();
        leave.disabled = true; create.disabled = false; join.disabled = false;
        setStatus("You left the room."); drawRooms();
      } else if (msg.type === "error") setStatus(msg.message || "Multiplayer error.", true);
    });
    socket.addEventListener("close", () => { if (socket === ws) disconnect("Disconnected from multiplayer server."); });
    socket.addEventListener("error", () => { if (socket === ws) setStatus("Could not connect. Check the server URL and that the server is running.", true); });
  }

  launch.addEventListener("click", () => { panel.classList.add("open"); });
  close.addEventListener("click", () => panel.classList.remove("open"));
  panel.addEventListener("click", event => { if (event.target === panel) panel.classList.remove("open"); });
  connect.addEventListener("click", connectNow);
  create.addEventListener("click", () => send("room:create", { name: "Training room", playerName: nameInput.value, isPublic: visibility.value === "public", capacity: 8 }));
  join.addEventListener("click", () => send("room:join", { code: codeInput.value.trim().toUpperCase(), playerName: nameInput.value }));
  codeInput.addEventListener("input", () => { codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6); });
  leave.addEventListener("click", () => send("room:leave"));
  refresh.addEventListener("click", () => send("rooms:subscribe"));
  window.addEventListener("beforeunload", () => { if (socket) socket.close(); });
  if (location.pathname.startsWith("/aim")) launch.style.display = "block";
})();