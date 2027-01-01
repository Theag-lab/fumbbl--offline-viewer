#!/usr/bin/env node
// Serves the built PWA (dist/) and relays /ffb-ws to the FFB game server.
// Needed when the app is served over https: browsers refuse ws:// connections from https pages,
// and the FFB server only offers plain ws:// (its wss port currently has an expired certificate).
//
//   PORT=8080 FFB_SERVER=ws://fumbbl.com:22223/command node server/relay.mjs
// Put it behind an https reverse proxy (Caddy, nginx, Cloudflare…) for production.

import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8080);
const TARGET = process.env.FFB_SERVER || 'ws://fumbbl.com:22223/command';
const ROOT = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const MAX_CLIENTS = Number(process.env.MAX_CLIENTS || 200);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  let file = normalize(join(ROOT, decodeURIComponent(url.pathname)));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(ROOT, 'index.html');
  if (!existsSync(file)) { res.writeHead(404).end('Run "npm run build" first'); return; }
  const type = TYPES[extname(file)] || 'application/octet-stream';
  const cache = /\/assets\//.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
  createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });

server.on('upgrade', (req, socket, head) => {
  if (!req.url?.replace(/\?.*/, '').endsWith('/ffb-ws') || wss.clients.size >= MAX_CLIENTS) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, client => {
    const upstream = new WebSocket(TARGET);
    const pending = [];
    upstream.on('open', () => { for (const m of pending.splice(0)) upstream.send(m); });
    upstream.on('message', data => client.readyState === WebSocket.OPEN && client.send(data.toString()));
    upstream.on('close', () => client.close());
    upstream.on('error', () => client.close());
    client.on('message', data => {
      const msg = data.toString();
      if (upstream.readyState === WebSocket.OPEN) upstream.send(msg); else pending.push(msg);
    });
    client.on('close', () => upstream.close());
    client.on('error', () => upstream.close());
  });
});

server.listen(PORT, () => console.log(`FUMBBL Replay on http://localhost:${PORT} (relay /ffb-ws -> ${TARGET})`));
