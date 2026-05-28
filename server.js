const http = require('http');
const { WebSocketServer } = require('ws');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const rooms = new Map();

function getRoom(code) {
  if (!rooms.has(code)) rooms.set(code, { camera: null, viewers: new Set(), pin: null, lastStatus: null });
  return rooms.get(code);
}
function send(ws, obj) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}
function relay(target, msg) {
  if (!target || target.readyState !== target.OPEN) return false;
  target.send(JSON.stringify(msg));
  return true;
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  if (u.pathname === '/rooms') {
    const data = [];
    for (const [code, r] of rooms.entries()) data.push({ room: code, cameraOnline: !!(r.camera && r.camera.readyState === r.camera.OPEN), viewers: r.viewers.size, lastStatus: r.lastStatus });
    res.writeHead(200, {'Content-Type': 'application/json'});
    return res.end(JSON.stringify(data, null, 2));
  }
  res.writeHead(200, {'Content-Type': 'text/plain'});
  res.end('EVJUST Home Cam V10 signaling server is running. WebSocket port: ' + PORT + '\nOpen /rooms to check online rooms.\n');
});
const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  const roomCode = (u.searchParams.get('room') || '').trim();
  const role = (u.searchParams.get('role') || '').trim();
  const pin = (u.searchParams.get('pin') || '').trim();

  if (!roomCode || !role || !pin) {
    send(ws, {type:'error', message:'Missing room, role or PIN.'});
    return ws.close();
  }

  const room = getRoom(roomCode);
  ws.evjust = { roomCode, role, alive: true };
  ws.on('pong', () => { ws.evjust.alive = true; });

  if (role === 'camera') {
    if (room.camera && room.camera.readyState === room.camera.OPEN) {
      send(room.camera, {type:'error', message:'Another camera replaced this room connection.'});
      try { room.camera.close(); } catch(e) {}
    }
    room.camera = ws;
    room.pin = pin;
    room.lastStatus = null;
    send(ws, {type:'camera-ready', room: roomCode});
    for (const viewer of room.viewers) send(viewer, {type:'ready'});
    console.log('Camera online:', roomCode);
  } else if (role === 'viewer') {
    if (room.pin && room.pin !== pin) {
      send(ws, {type:'error', message:'Wrong PIN for this camera room.'});
      return ws.close();
    }
    room.viewers.add(ws);
    if (!room.camera || room.camera.readyState !== room.camera.OPEN) {
      send(ws, {type:'camera-offline'});
    } else {
      send(room.camera, {type:'viewer-joined'});
      send(ws, {type:'ready'});
      if (room.lastStatus) send(ws, room.lastStatus);
    }
    console.log('Viewer joined:', roomCode);
  } else {
    send(ws, {type:'error', message:'Role must be camera or viewer.'});
    return ws.close();
  }

  ws.on('message', data => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch(e) { return; }
    const r = getRoom(ws.evjust.roomCode);
    if (ws.evjust.role === 'camera') {
      if (msg.type === 'camera-status') r.lastStatus = msg;
      for (const viewer of r.viewers) relay(viewer, msg);
    } else {
      if (!relay(r.camera, msg)) send(ws, {type:'camera-offline'});
    }
  });

  ws.on('close', () => {
    const r = getRoom(ws.evjust.roomCode);
    if (ws.evjust.role === 'camera' && r.camera === ws) {
      r.camera = null;
      for (const viewer of r.viewers) send(viewer, {type:'camera-offline'});
      console.log('Camera offline:', ws.evjust.roomCode);
    } else if (ws.evjust.role === 'viewer') {
      r.viewers.delete(ws);
      console.log('Viewer left:', ws.evjust.roomCode);
    }
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.evjust) continue;
    if (!ws.evjust.alive) { try { ws.terminate(); } catch(e) {} continue; }
    ws.evjust.alive = false;
    try { ws.ping(); } catch(e) {}
  }
}, 30000);

server.listen(PORT, () => console.log('EVJUST Home Cam V10 signaling server listening on port ' + PORT));
