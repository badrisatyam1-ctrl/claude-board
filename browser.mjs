// Claude's browser: one hidden (offscreen) Chromium page per chat card. Claude drives it through the
// tools in browser-mcp.cjs; you watch and use it live on the board and on your phone (Devices view).
// Sign-ins are kept in their own profile ("persist:claude-browser"), separate from the board itself.
import { BrowserWindow } from 'electron';
import http from 'node:http';
import crypto from 'node:crypto';

const W = 1280, H = 860;
const pages = new Map(); // cardId -> { win, img, label }
let onChange = () => {}, onUse = () => {};
export function setBrowserHooks(h) { onChange = h.onChange || onChange; onUse = h.onUse || onUse; }

function ensure(cardId, label) {
  let p = pages.get(cardId);
  if (p && !p.win.isDestroyed()) { if (label) p.label = label; return p; }
  const win = new BrowserWindow({ show: false, width: W, height: H, webPreferences: { offscreen: true, partition: 'persist:claude-browser', sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const wc = win.webContents;
  wc.setFrameRate(10);
  p = { win, img: null, label: label || 'Browser' };
  wc.on('paint', (_e, _dirty, image) => { p.img = image; });
  // links that open a new tab stay in this page, so it can be followed
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) wc.loadURL(url); return { action: 'deny' }; });
  wc.on('did-navigate', () => onChange());
  wc.on('page-title-updated', () => onChange());
  win.on('closed', () => { if (process.env.CB_DEBUG) console.log('CBDEBUG closed', cardId, new Error().stack.split('\n').slice(1,4).join(' | ')); pages.delete(cardId); onChange(); });
  wc.on('render-process-gone', (_e, d) => { if (process.env.CB_DEBUG) console.log('CBDEBUG gone', JSON.stringify(d)); });
  pages.set(cardId, p);
  onChange();
  return p;
}
const host = (u) => { try { return new URL(u).host; } catch { return u || ''; } };

export function listBrowsers() {
  return [...pages].filter(([, p]) => !p.win.isDestroyed()).map(([cardId, p]) => {
    const wc = p.win.webContents;
    return { id: 'browser:' + cardId, kind: 'browser', cardId, name: p.label, os: host(wc.getURL()) || 'blank page', url: wc.getURL(), title: wc.getTitle(), canControl: true };
  });
}
export function closeBrowser(cardId) {
  if (process.env.CB_DEBUG) console.log('CBDEBUG closeBrowser', cardId); pages.get(cardId)?.win.destroy(); }

export async function browserFrame(cardId, maxW = 600) {
  const p = pages.get(cardId); if (!p) throw new Error('This browser was closed.');
  let img = p.img;
  if (!img || img.isEmpty()) img = await p.win.webContents.capturePage();
  const { width } = img.getSize();
  if (width > maxW) img = img.resize({ width: maxW, quality: 'good' });
  const sz = img.getSize();
  return { mime: 'image/jpeg', data: img.toJPEG(70).toString('base64'), w: sz.width, h: sz.height };
}

const KEYS = { enter: 'Return', delete: 'Backspace', tab: 'Tab', escape: 'Escape', up: 'Up', down: 'Down', left: 'Left', right: 'Right', space: 'Space', pagedown: 'PageDown', pageup: 'PageUp' };
function key(wc, k) {
  const keyCode = KEYS[String(k).toLowerCase()] || k;
  wc.sendInputEvent({ type: 'keyDown', keyCode });
  if (keyCode === 'Return') wc.sendInputEvent({ type: 'char', keyCode: '\r' });
  wc.sendInputEvent({ type: 'keyUp', keyCode });
}
function click(wc, x, y) {
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
}
function normUrl(u) { u = String(u || '').trim(); if (!u) throw new Error('No address given.'); if (!/^[a-z]+:/i.test(u)) u = (/^[\w.-]+\.[a-z]{2,}(\/|$|:)/i.test(u) || /^localhost/.test(u) ? 'https://' : 'https://www.google.com/search?q=') + (u.includes(' ') ? encodeURIComponent(u) : u); if (!/^(https?|about):/i.test(u)) throw new Error('Only http and https pages can be opened.'); return u; }
async function load(wc, url) { try { await wc.loadURL(url); } catch (e) { if (!/ERR_ABORTED/.test(e.message)) throw e; } }

// your input from the board or phone; x, y are fractions of the page
export async function browserInput(cardId, a) {
  if (process.env.CB_DEBUG) console.log('CBDEBUG input', cardId, JSON.stringify(a));
  const p = pages.get(cardId); if (!p) throw new Error('This browser was closed.');
  const wc = p.win.webContents;
  if (a.type === 'tap') return click(wc, Math.round(a.x * W), Math.round(a.y * H));
  if (a.type === 'swipe') return wc.sendInputEvent({ type: 'mouseWheel', x: Math.round(a.x * W), y: Math.round(a.y * H), deltaX: Math.round((a.x - a.x2) * W), deltaY: Math.round((a.y - a.y2) * H) * -1 });
  if (a.type === 'scroll') return wc.sendInputEvent({ type: 'mouseWheel', x: W / 2, y: H / 2, deltaX: 0, deltaY: a.dy || -400 });
  if (a.type === 'text') return wc.insertText(a.text);
  if (a.type === 'key') return key(wc, a.key);
  if (a.type === 'button') { if (a.button === 'back') return wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack(); if (a.button === 'forward') return wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward(); if (a.button === 'reload') return wc.reload(); return; }
  if (a.type === 'navigate') return load(wc, normUrl(a.url));
  throw new Error('Unknown action');
}

// ---------- what Claude can do ----------
const SNAP = `(() => {
  let n = 0; const out = [];
  const vis = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  document.querySelectorAll('[data-cbref]').forEach((e) => e.removeAttribute('data-cbref'));
  document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=menuitem],[role=option],[contenteditable=true],summary').forEach((e) => {
    if (!vis(e) || n >= 250) return; const id = ++n; e.setAttribute('data-cbref', id);
    const tag = e.tagName.toLowerCase(), type = e.getAttribute('type');
    const name = (e.getAttribute('aria-label') || e.innerText || e.value || e.getAttribute('placeholder') || e.getAttribute('title') || e.getAttribute('name') || e.getAttribute('alt') || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
    out.push('[' + id + '] ' + tag + (type ? '(' + type + ')' : '') + ' "' + name + '"' + (tag === 'a' ? ' -> ' + (e.getAttribute('href') || '').slice(0, 90) : '') + (e.checked ? ' [checked]' : '') + (e.disabled ? ' [disabled]' : ''));
  });
  return { url: location.href, title: document.title, elements: out.join('\\n'), text: (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 7000) };
})()`;
const iso = (wc, code) => wc.executeJavaScriptInIsolatedWorld(1999, [{ code }]);
const settle = async (wc, ms = 700) => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40 && wc.isLoading(); i++) await new Promise((r) => setTimeout(r, 250)); };
async function snapshot(wc, full = true) {
  const s = await iso(wc, SNAP);
  return `Page: ${s.title}\nURL: ${s.url}\n\nInteractive elements (use the number as ref):\n${s.elements || '(none)'}` + (full ? `\n\nVisible text:\n${s.text}` : '');
}
async function refPoint(wc, ref) {
  const r = await iso(wc, `(() => { const e = document.querySelector('[data-cbref="${Number(ref)}"]'); if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'center' }); const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, password: e.type === 'password' }; })()`);
  if (!r) throw new Error(`No element [${ref}] on the page. Take a new browser_snapshot first; numbers change when the page changes.`);
  await new Promise((res) => setTimeout(res, 150));
  return r;
}

async function runTool(cardId, label, name, args = {}) {
  const p = ensure(cardId, label), wc = p.win.webContents;
  onUse(cardId);
  const text = (t) => ({ content: [{ type: 'text', text: t }] });
  switch (name) {
    case 'browser_open': await load(wc, normUrl(args.url)); await settle(wc); return text(await snapshot(wc));
    case 'browser_snapshot': return text(await snapshot(wc, args.text !== false));
    case 'browser_click': { const r = await refPoint(wc, args.ref); click(wc, r.x, r.y); await settle(wc); return text(await snapshot(wc, false)); }
    case 'browser_type': {
      const r = await refPoint(wc, args.ref);
      if (r.password) return text('This is a password field. Do not type passwords. Call browser_ask_user and let the user sign in themselves.');
      click(wc, r.x, r.y);
      await iso(wc, `(() => { const e = document.querySelector('[data-cbref="${Number(args.ref)}"]'); if (e && e.select) e.select(); else if (e) { const s = getSelection(), rg = document.createRange(); rg.selectNodeContents(e); s.removeAllRanges(); s.addRange(rg); } })()`);
      wc.insertText(String(args.text ?? ''));
      if (args.submit) { key(wc, 'enter'); await settle(wc); }
      return text(await snapshot(wc, false));
    }
    case 'browser_press': key(wc, args.key); await settle(wc, 400); return text(await snapshot(wc, false));
    case 'browser_scroll': wc.sendInputEvent({ type: 'mouseWheel', x: W / 2, y: H / 2, deltaX: 0, deltaY: args.direction === 'up' ? 600 : -600 }); await settle(wc, 400); return text(await snapshot(wc));
    case 'browser_back': if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); await settle(wc); return text(await snapshot(wc));
    case 'browser_screenshot': { await settle(wc, 200); const f = await browserFrame(cardId, 1280); return { content: [{ type: 'image', data: f.data, mimeType: f.mime }] }; }
    case 'browser_ask_user': return text(`The user says they are done. The browser now shows:\n\n${await snapshot(wc, false)}`);
    case 'browser_close': p.win.destroy(); return text('Browser closed.');
  }
  throw new Error('Unknown browser tool ' + name);
}

// a local-only bridge the tool program (browser-mcp.cjs) calls; a random key keeps other programs out
const KEY = crypto.randomBytes(24).toString('hex');
let port = 0, labelOf = () => 'Browser';
export function startBridge(getLabel) {
  labelOf = getLabel || labelOf;
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (req.method !== 'POST' || req.headers['x-key'] !== KEY) { res.writeHead(403).end(); return; }
      let body = ''; req.on('data', (c) => (body += c)); req.on('end', async () => {
        let out;
        try { const { card, tool, args } = JSON.parse(body); out = await runTool(card, labelOf(card), tool, args); }
        catch (e) { out = { content: [{ type: 'text', text: 'Browser error: ' + (e?.message || e) }], isError: true }; }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
      });
    });
    srv.listen(0, '127.0.0.1', () => { port = srv.address().port; resolve(port); });
  });
}
export function bridgeEnv(cardId) { return { CB_BROWSER_PORT: String(port), CB_BROWSER_KEY: KEY, CB_BROWSER_CARD: cardId }; }
