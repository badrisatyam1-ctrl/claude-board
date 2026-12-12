// Phone access: a small web server on your local network that serves the mobile app
// and lets it call the same functions as the desktop window. Every API call needs the pairing token.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

// what the phone may do (no folder pickers, no opening things on the Mac, no account sign-in)
const ALLOWED = new Set([
  'board:get', 'board:save', 'runs:get', 'sessions:list', 'session:messages', 'session:rename',
  'chat:send', 'chat:stop', 'perm:respond', 'voice:status', 'voice:transcribe', 'account:status',
  'devices:list', 'devices:frame', 'devices:input', 'pending:list', 'cards:insight', 'git:status', 'daily:run', 'claude:update', 'browser:close', 'chat:watch', 'chat:busyList', 'usage:limits', 'usage:tokens', 'chat:summary', 'account:switchContinue', 'widget:status', 'changes:list', 'schedule:set', 'plane:comment', 'tickets:comment',
]);
const STATIC = { '/m/': ['index.html', 'text/html'], '/m/index.html': ['index.html', 'text/html'], '/m/app.js': ['app.js', 'text/javascript'],
  '/m/styles.css': ['styles.css', 'text/css'], '/m/manifest.json': ['manifest.json', 'application/manifest+json'], '/m/icon.svg': ['icon.svg', 'image/svg+xml'], '/m/icon-180.png': ['icon-180.png', 'image/png'], '/m/icon-512.png': ['icon-512.png', 'image/png'] };

// Tailscale gives each device a 100.64.0.0/10 address on a VPN (utun) interface. Some Wi-Fi and mobile
// networks use the same range on en0, so the interface type matters, not just the address.
const isTailnet = (ip) => { const [a, b] = ip.split('.').map(Number); return a === 100 && b >= 64 && b <= 127; };

export function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || [])
    if (a.family === 'IPv4' && !a.internal && !(name.startsWith('utun') && isTailnet(a.address))) out.push({ name, address: a.address });
  return out.sort((a, b) => (a.name === 'en0' ? -1 : b.name === 'en0' ? 1 : 0));
}

const TS_CLI = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'];
let tsCache = { at: 0, v: null };
/** Is Tailscale installed and connected? Returns { installed, connected, ip, name }. */
export async function tailscaleInfo() {
  if (process.env.CB_SHOT && process.env.CB_FAKE_TS) return JSON.parse(process.env.CB_FAKE_TS); // test hook
  if (Date.now() - tsCache.at < 4000 && tsCache.v) return tsCache.v;
  const cli = TS_CLI.find((p) => fs.existsSync(p));
  const installed = !!cli || fs.existsSync('/Applications/Tailscale.app');
  let ip = null, name = null;
  for (const [ifname, list] of Object.entries(os.networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && ifname.startsWith('utun') && isTailnet(a.address)) ip = ip || a.address;
  if (cli) {
    try {
      const { execFile } = await import('node:child_process');
      const out = await new Promise((res, rej) => execFile(cli, ['status', '--json'], { timeout: 2500 }, (e, so) => (e && !so ? rej(e) : res(so))));
      const j = JSON.parse(out);
      if (j.BackendState === 'Running' && j.Self) {
        ip = (j.Self.TailscaleIPs || []).find((x) => x.includes('.')) || ip;
        name = (j.Self.DNSName || '').replace(/\.$/, '') || null;
      } else if (j.BackendState) ip = null; // stopped or logged out
    } catch {}
  }
  tsCache = { at: Date.now(), v: { installed, connected: !!ip, ip, name } };
  return tsCache.v;
}

export function createRemote({ dir, handlers }) {
  let server = null, token = null, port = 7420;
  const clients = new Set();
  const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };

  function broadcast(ch, data) {
    if (!clients.size) return;
    const line = `data: ${JSON.stringify({ ch, data })}\n\n`;
    for (const res of clients) res.write(line);
  }

  async function onRequest(req, res) {
    const url = new URL(req.url, 'http://x');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/m')) { res.writeHead(302, { Location: '/m/' }); return res.end(); }
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      res.writeHead(200, { 'Content-Type': type + (type.startsWith('image/png') ? '' : '; charset=utf-8'), 'Cache-Control': 'no-cache',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'" });
      return fs.createReadStream(path.join(dir, file)).pipe(res);
    }
    const tok = req.headers['x-token'] || url.searchParams.get('t');
    if (!url.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }
    if (!same(tok, token)) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end('{"ok":false,"error":"Not paired. Scan the QR code in Claude Board on your Mac again."}'); }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': hi\n\n'); clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    const name = url.pathname.slice(5);
    if (!ALLOWED.has(name) || !handlers[name]) { res.writeHead(404); return res.end(); }
    let body = '', size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 25e6) { res.writeHead(413); return res.end(); } body += chunk; }
    try {
      let arg = body ? JSON.parse(body).arg : undefined;
      if (name === 'voice:transcribe') arg = Buffer.from(String(arg || ''), 'base64');
      const result = await handlers[name](arg, { remote: true });
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, result: result ?? null }));
    } catch (e) {
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
    }
  }

  return {
    broadcast,
    get running() { return !!server; },
    clients: () => clients.size,
    async start(opts) {
      token = opts.token; port = opts.port || 7420;
      if (server) return;
      server = http.createServer((q, s) => onRequest(q, s).catch(() => { try { s.writeHead(500); s.end(); } catch {} }));
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '0.0.0.0', resolve); })
        .catch((e) => { server = null; throw e; });
    },
    stop() { for (const c of clients) c.end(); clients.clear(); server?.close(); server = null; },
    setToken(t) { token = t; for (const c of clients) c.end(); clients.clear(); },
  };
}
