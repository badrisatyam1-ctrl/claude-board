// Claude Board — main process.
// Runs Claude Code chats through the Claude Agent SDK with the user's own `claude` CLI and logins.
import { app, BrowserWindow, ipcMain, dialog, shell, systemPreferences, nativeTheme, Tray, Menu, nativeImage, Notification, safeStorage, powerSaveBlocker, powerMonitor } from 'electron';
import { query, listSessions, getSessionMessages, renameSession, getSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { pickModel, MODEL_NAMES } from './pick.mjs';
import { changes as listChanges, touchedFiles, keep as keepFile, undo as undoFile } from './changes.mjs';
import { nextRun, describe as describeSchedule } from './schedule.mjs';
import { trackerClient, trackerList, TRACKERS } from './trackers.mjs';
import { lastReply, replyPrompt, cached as cachedSummary, store as storeSummary } from './summary.mjs';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync, execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import QRCode from 'qrcode';
import { listDevices, frame as deviceFrame, input as deviceInput, openSimulatorApp } from './devices.mjs';
import { createRemote, lanAddresses, tailscaleInfo } from './remote.mjs';
import { question as cardQuestion, gitStatus } from './insight.mjs';
import { windowFor, gather as gatherDay, prompt as dailyPrompt } from './daily.mjs';
import { startSync, setWatched, busyCards } from './sync.mjs';
import { planLimits, tokenUsage } from './usage.mjs';
import { check as checkUpdate, install as installUpdate, REPO } from './updater.mjs';
import { initSounds, playSound, TONES } from './sounds.mjs';
import { setBrowserHooks, startBridge, bridgeEnv, listBrowsers, browserFrame, browserInput, closeBrowser } from './browser.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOME = os.homedir();
const CLAUDE_HOME = path.join(HOME, '.claude');
let win = null;

// ---------- environment ----------
let CLAUDE = null;
function loadShellEnv() {
  try {
    const out = execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'echo "__PATH__=$PATH"; echo "__CLAUDE__=$(which -a claude | tr "\\n" ":")"; echo __ENV__; env -0'],
      { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] });
    const p = out.match(/__PATH__=(.*)/); if (p && p[1]) process.env.PATH = p[1].trim();
    // take the rest of your shell setup too (e.g. GITLAB_TOKEN for glab), without overriding what is already set
    for (const kv of (out.split('__ENV__\n')[1] || '').split('\0')) { const i = kv.indexOf('='); if (i > 0 && !(kv.slice(0, i) in process.env)) process.env[kv.slice(0, i)] = kv.slice(i + 1); }
    const c = out.match(/__CLAUDE__=(.*)/); if (c) SHELL_CLAUDES = c[1].split(':').map((x) => x.trim()).filter(Boolean);
  } catch { /* fall back to the SDK's bundled Claude Code */ }
  pickClaude();
}
// You may have several copies of Claude Code (npm, native installer, the one inside this app).
// Use the newest: an old copy fails with "version X or newer is required" on newer models.
let SHELL_CLAUDES = [], CLAUDE_VERSION = null;
const verNum = (v) => (v || '0').split('.').map(Number).reduce((a, n) => a * 10000 + (n || 0), 0);
function bundledClaude() {
  try {
    const dir = path.dirname(createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk-darwin-arm64/package.json'));
    return path.join(dir, 'claude').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
  } catch { return null; }
}
function pickClaude() {
  const seen = new Set(), found = [];
  const cands = [...SHELL_CLAUDES, path.join(HOME, '.local/bin/claude'), path.join(HOME, '.claude/local/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude', bundledClaude()];
  for (const c of cands) {
    if (!c || !fs.existsSync(c)) continue;
    let real; try { real = fs.realpathSync(c); } catch { continue; }
    if (seen.has(real)) continue; seen.add(real);
    try {
      const v = execFileSync(c, ['--version'], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).match(/\d+\.\d+\.\d+/)?.[0];
      if (v) found.push({ path: c, version: v });
    } catch {}
  }
  found.sort((a, b) => verNum(b.version) - verNum(a.version));
  if (found[0]) { CLAUDE = found[0].path; CLAUDE_VERSION = found[0].version; }
  return found;
}
// Never hand a host app's Claude session settings to the chats we start.
function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(CLAUDE|CLAUDECODE)/.test(k) || ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN'].includes(k)) delete env[k];
  return env;
}
function accountEnv(acc) {
  const env = cleanEnv();
  if (acc?.dir) env.CLAUDE_CONFIG_DIR = acc.dir;
  return env;
}

// ---------- storage ----------
const STORE = () => path.join(app.getPath('userData'), 'board.json');
const DEFAULT_COLUMNS = () => [
  { id: 'todo', name: 'Todo' }, { id: 'doing', name: 'In Progress' },
  { id: 'testing', name: 'Testing' }, { id: 'done', name: 'Done' },
];
let board = null;
function newProject(name, key, color, root = '', repos = []) {
  return { id: 'p_' + crypto.randomUUID().slice(0, 8), name, key, color, root, repos, columns: DEFAULT_COLUMNS(), seq: 0 };
}
function loadBoard() {
  let b = null;
  try { b = JSON.parse(fs.readFileSync(STORE(), 'utf8')); } catch { b = {}; }
  if (b.version !== 2) {
    // v1 -> v2: one board becomes the first project
    const benmo = path.join(HOME, 'BENMO');
    const repos = scanRepos(benmo);
    const p = repos.length ? newProject('Move2Pay', 'M2P', '#e8461c', benmo, repos) : newProject('General', 'GEN', '#e8461c');
    if (b.columns?.length) p.columns = b.columns;
    const cards = (b.cards || []).filter((c) => !c.preview).map((c) => ({ ...c, projectId: p.id, key: `${p.key}-${++p.seq}`, priority: c.priority || 'none' }));
    b = {
      version: 2, projects: [p], activeProject: p.id, cards,
      accounts: [{ id: 'main', name: 'Main account', dir: null }], activeAccount: 'main',
      settings: { mode: b.settings?.mode || 'default', autoMove: b.settings?.autoMove ?? true, theme: 'system', accent: '#e8461c', density: 'comfortable', chatsTray: true },
    };
  }
  b.settings = { mode: 'default', autoMove: true, theme: 'system', accent: '#e8461c', density: 'comfortable', chatsTray: true, ...(b.settings || {}) };
  b.accounts ||= [{ id: 'main', name: 'Main account', dir: null }];
  b.activeAccount ||= 'main';
  board = b;
  saveBoard(false);
}
const extraWatch = new Map(); // chats open on a screen that are not on the board yet: screen ('desktop' | 'phone') -> { cardId, sessionId }
const runEnded = new Map();
function refreshWatch() {
  const onBoard = new Set(board.cards.map((c) => c.sessionId).filter(Boolean));
  setWatched([...board.cards.map((c) => ({ sessionId: c.sessionId, cardId: c.id })), ...[...extraWatch.values()].filter((x) => !onBoard.has(x.sessionId))]);
}
function saveBoard(notify = true) {
  try { refreshWatch(); } catch {}
  try { ticketSync(); } catch {}
  fs.mkdirSync(path.dirname(STORE()), { recursive: true });
  const tmp = STORE() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(board, null, 2));
  fs.renameSync(tmp, STORE());
  if (notify) send('board:changed', board);
}
// ---- planning tools: helpers shared by the handlers and the ticket status sync ----
const secretOf = (id) => (id === 'plane' ? 'plane' : `tracker:${id}`);
const trackers = () => (board.settings.trackers ||= {});
function tc(id) {
  const cfg = trackers()[id], key = readSecret(secretOf(id));
  if (!cfg || !key) throw new Error(`Connect ${TRACKERS[id]?.name || 'this tool'} first in Settings → Planning tools.`);
  return trackerClient(id, cfg, key);
}
const ticketOf = (card) => card?.ticket || (card?.plane ? { provider: 'plane', project: { id: card.plane.projectId }, issueId: card.plane.issueId, ident: card.plane.ident, link: card.plane.link } : null);

// What a column means for its ticket. Columns are the user's own, so go by name, then by position.
function colStep(project, colId) {
  const cols = project?.columns || [], i = cols.findIndex((c) => c.id === colId); if (i < 0) return null;
  const n = `${cols[i].id} ${cols[i].name}`;
  if (/done|complete|closed|shipped|finished|released/i.test(n)) return 'done';
  if (/test|review|qa|verif/i.test(n)) return 'review';
  if (/to ?do|backlog|later|ideas|next/i.test(n)) return 'todo';
  if (i === 0) return 'todo';
  if (i === cols.length - 1) return 'done';
  return 'started';
}
// When a card linked to a ticket really changes column (dragged here or on the phone, or moved by auto-move),
// move the ticket too. Opt-in (Settings → Planning tools). Waits a moment so dragging across columns counts once.
const ticketCols = new Map(), ticketTimers = new Map();
function ticketSync() {
  for (const c of board.cards) {
    if (!ticketOf(c)) continue;
    const key = `${c.projectId}|${c.col}`, prev = ticketCols.get(c.id);
    ticketCols.set(c.id, key);
    if (prev === undefined || prev === key || !board.settings.ticketSync) continue; // first sight only records where it is
    clearTimeout(ticketTimers.get(c.id));
    ticketTimers.set(c.id, setTimeout(() => pushTicketState(c.id), 4000));
  }
}
async function pushTicketState(cardId) {
  ticketTimers.delete(cardId);
  const c = cardById(cardId), t = ticketOf(c);
  if (!c || !t || !board.settings.ticketSync) return;
  const step = colStep(projectOf(c), c.col), tool = TRACKERS[t.provider]?.name || 'the planning tool';
  if (!step) return;
  try {
    const client = tc(t.provider); if (!client.move) return;
    const name = await client.move(t.project, t.issueId, step);
    if (name) send('ticket:moved', { cardId, text: `${t.ident} is now “${name}” in ${tool}.` });
  } catch (e) {
    send('ticket:moved', { cardId, error: true, text: `Couldn't update ${t.ident} in ${tool}: ${e.message}` });
  }
}

// The other way: a ticket finished in the planning tool moves its card to Done.
// Only acts when the ticket's state changes, so dragging a card out of Done afterwards is respected.
const ticketSeen = new Map(); // cardId -> ticket state type last seen
let pulling = false;
async function pullTicketStates() {
  if (pulling || !board.settings.ticketSync) return;
  pulling = true;
  try {
    for (const c of [...board.cards]) {
      const t = ticketOf(c), p = projectOf(c);
      if (!t || colStep(p, c.col) === 'done') { ticketSeen.delete(c.id); continue; }
      let st; try { const client = tc(t.provider); if (!client.status) continue; st = await client.status(t.project, t.issueId); } catch { continue; } // offline or not connected: try next round
      const prev = ticketSeen.get(c.id); ticketSeen.set(c.id, st.type);
      if (!['done', 'cancel'].includes(st.type) || prev === st.type) continue;
      const live = cardById(c.id); if (!live || runs.has(c.id) || colStep(p, live.col) === 'done') continue; // never pull a card out from under a running Claude
      const done = [...p.columns].reverse().find((x) => colStep(p, x.id) === 'done'); if (!done) continue;
      patchCard(c.id, { col: done.id });
      send('ticket:moved', { cardId: c.id, text: `${t.ident} was ${st.type === 'cancel' ? 'cancelled' : 'closed'} in ${TRACKERS[t.provider]?.name || 'the planning tool'} (“${st.name}”), so its card moved to ${done.name}.` });
    }
  } finally { pulling = false; }
}

const toWindow = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };
const send = (ch, data) => { toWindow(ch, data); remote?.broadcast(ch, data); };
// every function the window can call; the phone may call the ones remote.mjs allows
const handlers = {};
function handle(name, fn) { handlers[name] = fn; ipcMain.handle(name, (_e, arg) => fn(arg, { remote: false })); }
let remote = null;
const cardById = (id) => board.cards.find((c) => c.id === id);
const projectOf = (card) => board.projects.find((p) => p.id === card.projectId) || board.projects[0];
// Main-side card changes go out as patches so they never overwrite what the window is editing.
function patchCard(id, patch) {
  const c = cardById(id); if (!c) return;
  Object.assign(c, patch); saveBoard(false); send('card:patch', { id, patch });
}

function scanRepos(root) {
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && fs.existsSync(path.join(root, d.name, '.git')) && fs.statSync(path.join(root, d.name, '.git')).isDirectory())
      .map((d) => ({ name: d.name, path: path.join(root, d.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch { return []; }
}

// ---------- accounts: each extra account is its own Claude config folder that links the shared history ----------
const SHARED = ['projects', 'file-history', 'todos', 'settings.json', 'CLAUDE.md', 'agents', 'commands', 'skills', 'plugins', 'output-styles'];
function accountDir(id) { return path.join(app.getPath('userData'), 'accounts', id); }
function linkShared(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(CLAUDE_HOME, 'projects'), { recursive: true });
  for (const name of SHARED) {
    const src = path.join(CLAUDE_HOME, name), dst = path.join(dir, name);
    if (!fs.existsSync(src)) continue;
    let present = true; try { fs.lstatSync(dst); } catch { present = false; }
    if (!present) fs.symlinkSync(src, dst);
  }
  // carry over the user's MCP servers so tools work the same on every account
  const cfg = path.join(dir, '.claude.json');
  if (!fs.existsSync(cfg)) {
    try { const main = JSON.parse(fs.readFileSync(path.join(HOME, '.claude.json'), 'utf8')); fs.writeFileSync(cfg, JSON.stringify({ mcpServers: main.mcpServers || {} }, null, 2), { mode: 0o600 }); } catch {}
  }
}
function authStatus(acc) {
  return new Promise((resolve) => {
    if (!CLAUDE) return resolve({ loggedIn: false, error: 'Claude Code (claude) was not found.' });
    execFile(CLAUDE, ['auth', 'status'], { env: accountEnv(acc), timeout: 20000, cwd: HOME }, (err, stdout) => {
      try { const j = JSON.parse(stdout); resolve({ loggedIn: !!j.loggedIn, email: j.email || '', org: j.orgName || '', method: j.authMethod }); }
      catch { resolve({ loggedIn: false, error: (err && err.message) || 'Unknown' }); }
    });
  });
}
const logins = new Map();
function startLogin(acc, kind) {
  if (logins.has(acc.id)) return;
  if (acc.dir) linkShared(acc.dir);
  const args = ['auth', 'login']; if (kind === 'console') args.push('--console');
  const p = spawn(CLAUDE, args, { env: accountEnv(acc), cwd: HOME });
  logins.set(acc.id, p);
  const out = (d) => {
    const t = String(d);
    send('account:log', { id: acc.id, text: t });
    const url = t.match(/https:\/\/\S+/); if (url) shell.openExternal(url[0]);
  };
  p.stdout.on('data', out); p.stderr.on('data', out);
  p.on('close', async (code) => { logins.delete(acc.id); send('account:log', { id: acc.id, done: true, code, status: await authStatus(acc) }); });
}

// ---------- running chats ----------
const runs = new Map();      // cardId -> { q, state, finishedTurn, closed }
const pending = new Map();   // permission id -> { resolve, input, cardId }
function runState(cardId, state) { send('run:state', { cardId, state: state || 'idle' }); trayRefresh(); }
function askPermission(cardId, toolName, input, signal) {
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    pending.set(id, { resolve, input, cardId, toolName });
    const r = runs.get(cardId); if (r) r.state = 'waiting';
    runState(cardId, 'waiting');
    send('perm:request', { id, cardId, toolName, input });
    const kind = toolName === 'AskUserQuestion' || toolName.endsWith('browser_ask_user') ? 'question' : 'permission';
    const body = toolName.endsWith('browser_ask_user') ? 'Claude needs you in its browser.' : kind === 'question' ? 'Claude has a question for you.' : 'Claude is waiting for your approval.';
    const detail = permDetail(toolName, input);
    alertCard(cardId, kind, body, detail);
    const remind = notifSettings().remind;
    if (remind > 0) setTimeout(() => { if (pending.has(id)) alertCard(cardId, kind, `Still waiting for you. ${body}`, detail); }, remind * 60000);
    signal?.addEventListener('abort', () => { if (pending.delete(id)) { resolve({ behavior: 'deny', message: 'Cancelled' }); send('perm:cancel', { id }); } });
  });
}
const BROWSER_TOOLS = 'mcp__claude-board-browser__';
const BROWSER_MCP = path.join(__dirname, 'browser-mcp.cjs').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
const AUTH_ERR = /Failed to authenticate|OAuth session expired|Invalid API key|Please run \/login|not logged in/i;
const LIMIT_ERR = /usage limit reached|(hit|reached) your [\w -]{0,20}limit|limit will reset|out of (extra )?usage|rate_limit_error|exceeded your (current )?quota/i;
const VERSION_ERR = /does not support this model; version ([\d.]+) or newer is required/i;

// A new chat gets the title Claude Code gives it (written to the session a little after the first reply)
async function takeClaudeTitle(cardId) {
  for (const wait of [1500, 5000, 12000, 30000]) {
    await new Promise((r) => setTimeout(r, wait));
    const c = cardById(cardId); if (!c?.autoTitle || !c.sessionId) return;
    const info = await getSessionInfo(c.sessionId).catch(() => null);
    const t = String(info?.customTitle || '').replace(/\s+/g, ' ').trim();
    if (t) { patchCard(cardId, { title: t.length > 90 ? t.slice(0, 89) + '…' : t, autoTitle: false }); return; }
  }
}

async function startRun(cardId, text, images = [], mode, retried = false) {
  let card = cardById(cardId);
  if (!card) throw new Error('Card not found');
  const prev = runs.get(cardId);
  if (prev && !prev.finishedTurn) throw new Error('Claude is still working on this chat. Stop it first or wait.');
  if (prev) await Promise.race([prev.closed, new Promise((r) => setTimeout(r, 8000))]);
  if (runs.has(cardId)) { try { runs.get(cardId).q.close?.(); } catch {} runs.delete(cardId); }

  const acc = board.accounts.find((a) => a.id === board.activeAccount) || board.accounts[0];
  const permissionMode = mode || card.mode || board.settings.mode || 'default';
  const options = {
    cwd: card.cwd && fs.existsSync(card.cwd) ? card.cwd : (projectOf(card).root && fs.existsSync(projectOf(card).root) ? projectOf(card).root : HOME),
    permissionMode, includePartialMessages: true, env: accountEnv(acc),
    // Claude's own browser: its page tools need no approval (you watch it live); handing it to you does
    canUseTool: (toolName, input, { signal }) => toolName.startsWith(BROWSER_TOOLS) && !toolName.endsWith('browser_ask_user')
      ? Promise.resolve({ behavior: 'allow', updatedInput: input }) : askPermission(cardId, toolName, input, signal),
    // Claude's browser can be switched off in Settings → Features
    mcpServers: board.settings.browser === false ? {} : { 'claude-board-browser': { type: 'stdio', command: process.execPath, args: [BROWSER_MCP], env: { ELECTRON_RUN_AS_NODE: '1', ...bridgeEnv(cardId) } } },
  };
  // which model: per chat, else Settings; "auto" guesses from the message (short question → Sonnet/low, big task → Opus/high)
  const pref = card.model || board.settings.model || 'auto';
  let pick = null;
  if (pref === 'auto') { pick = pickModel(text, { images: images.length, last: card.lastPick }); options.model = pick.model; options.effort = pick.effort; }
  else if (pref !== 'default') options.model = pref;
  if (permissionMode === 'bypassPermissions') options.allowDangerouslySkipPermissions = true;
  if (CLAUDE) options.pathToClaudeCodeExecutable = CLAUDE;
  if (card.sessionId) options.resume = card.sessionId;

  let prompt = text;
  if (images.length) {
    const content = [...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })), { type: 'text', text: text || 'See the attached image.' }];
    prompt = (async function* () { yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }; })();
  }
  const q = query({ prompt, options });
  let markClosed; const run = { q, state: 'running', finishedTurn: false, closed: new Promise((r) => (markClosed = r)) };
  runs.set(cardId, run);
  const patch = { lastActivity: Date.now(), accountId: acc.id, ...(pick ? { lastPick: { model: pick.model, effort: pick.effort } } : {}) };
  if (pick) send('chat:event', { cardId, m: { type: 'app_pick', model: MODEL_NAMES[pick.model] || pick.model, effort: pick.effort, why: pick.why } });
  if (board.settings.autoMove && card.col !== 'doing' && card.col !== 'done' && projectOf(card).columns.some((c) => c.id === 'doing')) patch.col = 'doing';
  patchCard(cardId, patch);
  runState(cardId, 'running');

  (async () => {
    try {
      for await (const m of q) {
        card = cardById(cardId); if (!card) break;
        if (m.type === 'system' && m.subtype === 'init' && m.session_id && card.sessionId !== m.session_id) patchCard(cardId, { sessionId: m.session_id });
        const vm = (m.type === 'assistant' || m.type === 'result') && JSON.stringify(m.type === 'result' ? m.result || '' : m.message?.content || '').match(VERSION_ERR);
        if (vm) { run.versionError = vm[1]; if (m.type === 'result') break; continue; } // handled below: switch to a newer Claude Code
        if (m.type === 'assistant' && AUTH_ERR.test(JSON.stringify(m.message?.content || ''))) {
          send('chat:event', { cardId, m: { type: 'app_error', message: `The account "${acc.name}" is not signed in to Claude Code. Open Settings → Accounts and press Sign in, then send again.` } });
          continue;
        }
        if (m.type === 'rate_limit_event') {
          const i = m.rate_limit_info || {};
          if (i.status === 'rejected' && !i.isUsingOverage && i.overageStatus !== 'allowed' && i.overageStatus !== 'allowed_warning') run.limit = i;
          continue;
        }
        if (((m.type === 'assistant' && (m.message?.model === '<synthetic>' || m.error)) || (m.type === 'result' && m.is_error)) && LIMIT_ERR.test(m.type === 'result' ? String(m.result || '') : JSON.stringify(m.message?.content || ''))) run.limit ||= { status: 'rejected', note: (m.type === 'result' ? String(m.result || '') : JSON.stringify(m.message?.content || '')).slice(0, 300) };
        send('chat:event', { cardId, m });
        if (m.type === 'result' && run.limit) {
          send('limit:hit', { cardId, accountId: acc.id, accountName: acc.name, resetsAt: run.limit.resetsAt || null, kind: run.limit.rateLimitType || (/5-hour/i.test(run.limit.note || '') ? 'five_hour' : /week/i.test(run.limit.note || '') ? 'seven_day' : null), note: run.limit.note || null });
        }
        if (m.type === 'result') {
          run.finishedTurn = true;
          recentDone.set(cardId, Date.now());
          if (!run.stopping) {
            const failed = !!(run.limit || m.is_error);
            alertCard(cardId, failed ? 'error' : 'done', run.limit ? 'Stopped: this account is out of usage.' : m.is_error ? 'Claude stopped with an error.' : 'Claude finished. Open it to see the reply.', typeof m.result === 'string' ? m.result : '');
          }
          const p = { lastActivity: Date.now() };
          if (board.settings.autoMove && !run.stopping && card.col === 'doing' && projectOf(card).columns.some((c) => c.id === 'testing')) p.col = 'testing';
          patchCard(cardId, p);
          if (!run.stopping) runState(cardId, null);
          if (cardById(cardId)?.autoTitle) takeClaudeTitle(cardId);
        }
      }
    } catch (err) {
      const vm = String(err?.message || err).match(VERSION_ERR);
      if (vm) run.versionError = vm[1];
      else send('chat:event', { cardId, m: { type: 'app_error', message: String(err?.message || err) } });
    } finally {
      runEnded.set(cardId, Date.now());
      if (run.versionError) {
        try { q.close?.(); } catch {}
        const old = CLAUDE_VERSION; pickClaude();
        if (!retried && verNum(CLAUDE_VERSION) >= verNum(run.versionError)) {
          send('chat:event', { cardId, m: { type: 'app_note', message: `Claude Code ${old} was too old for this chat. Switched to ${CLAUDE_VERSION} and sent your message again.` } });
          runs.delete(cardId); markClosed();
          startRun(cardId, text, images, mode, true).catch((e) => send('chat:event', { cardId, m: { type: 'app_error', message: String(e?.message || e) } }));
          return;
        }
        send('chat:event', { cardId, m: { type: 'app_error', action: 'updateClaude', message: `This chat needs Claude Code ${run.versionError} or newer. The newest on your Mac is ${CLAUDE_VERSION}. Press Update Claude Code, then send again.` } });
      }
      if (runs.get(cardId) === run) {
        runs.delete(cardId);
        for (const [id, p] of pending) if (p.cardId === cardId) { pending.delete(id); send('perm:cancel', { id }); }
        runState(cardId, null);
      }
      markClosed();
    }
  })();
}

// ---------- voice: local speech-to-text with whisper.cpp ----------
// best model first: large-v3-turbo is far more accurate than base (names, code words, accents) and still fast on Apple silicon
const VOICE_DIR = () => path.join(app.getPath('userData'), 'whisper');
const VOICE_MODELS = ['ggml-large-v3-turbo-q5_0.bin', 'ggml-large-v3-turbo.bin', 'ggml-medium.bin', 'ggml-small.bin', 'ggml-base.bin'];
const VOICE_BEST = { file: VOICE_MODELS[0], url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin', mb: 574 };
const voiceModel = () => VOICE_MODELS.map((f) => path.join(VOICE_DIR(), f)).find((f) => fs.existsSync(f)) || null;
// phrases whisper invents on silence or noise (it learned them from subtitles)
const VOICE_JUNK = /^(thanks for watching!?|thank you for watching\.?|please subscribe.*|\.+|untertitel (im auftrag des zdf|der amara\.org-community|von stephanie geiges).*|copyright wdr.*)$/i;
let voiceDl = null;
function whisperBin() {
  for (const p of ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli']) if (fs.existsSync(p)) return p;
  return null;
}

// ---------- IPC ----------
function ipc() {
  handle('board:get', () => board);
  handle('board:save', (next, ctx) => {
    // account folders and phone-access settings are owned here, never by a window or a phone
    board = { ...next, accounts: board.accounts.map((a) => ({ ...a, name: next.accounts?.find((x) => x.id === a.id)?.name || a.name })),
      settings: { ...next.settings, remote: board.settings.remote, plane: board.settings.plane, trackers: board.settings.trackers } };
    saveBoard(false); applyShell(); applyAwake();
    if (ctx?.remote) toWindow('board:replace', board); else remote?.broadcast('board:replace', board);
    return true;
  });
  handle('cards:insight', (ids) => Object.fromEntries((ids || []).map((id) => { try { return [id, cardQuestion(path.join(CLAUDE_HOME, 'projects'), id)]; } catch { return [id, null]; } })));
  handle('git:status', async (list) => Object.fromEntries(await Promise.all((list || []).map(async (x) => [x.cwd + '|' + (x.branch || ''), await gitStatus(x, x.fresh ? 0 : 90000).catch(() => null)]))));
  // daily sync: gather the day, let Claude write the stand-up, stream it to whoever asked
  handle('daily:run', async ({ which = 'yesterday', scope = 'all', lang = 'en', reqId } = {}) => {
    const w = windowFor(which);
    const sessions = await listSessions({ limit: 2000 });
    const data = await gatherDay({ projectsDir: path.join(CLAUDE_HOME, 'projects'), sessions, board, from: w.from, to: w.to, scope });
    const stats = { chats: data.chats.length, commits: data.commits.length, mrs: data.mrs.length };
    send('daily:chunk', { reqId, stats, label: w.label });
    if (!stats.chats && !stats.commits && !stats.mrs) return { text: '', label: w.label, stats, empty: true };
    const acc = board.accounts.find((a) => a.id === board.activeAccount) || board.accounts[0];
    const q = query({ prompt: dailyPrompt(data, { label: w.label, lang, which }), options: {
      cwd: HOME, env: accountEnv(acc), tools: [], maxTurns: 1, persistSession: false, settingSources: [], strictMcpConfig: true, mcpServers: {},
      includePartialMessages: true, ...(CLAUDE ? { pathToClaudeCodeExecutable: CLAUDE } : {}) } });
    let text = '';
    for await (const m of q) {
      if (m.type === 'stream_event' && m.event?.type === 'content_block_delta' && m.event.delta?.type === 'text_delta') { text += m.event.delta.text; send('daily:chunk', { reqId, text }); }
      if (m.type === 'assistant') { const t = (m.message?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''); if (t) text = t; }
      if (m.type === 'result' && (m.is_error || m.subtype !== 'success') && !text) throw new Error(m.result || 'Claude could not write the summary.');
    }
    if (AUTH_ERR.test(text)) throw new Error(`The account "${acc.name}" is not signed in to Claude Code.`);
    const dir = path.join(app.getPath('userData'), 'daily'); fs.mkdirSync(dir, { recursive: true });
    const day = new Date(w.from); const name = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}${which === 'today' ? '-today' : ''}.md`;
    fs.writeFileSync(path.join(dir, name), `# Daily sync · ${w.label}\n\n${text}\n`);
    return { text, label: w.label, stats, file: path.join(dir, name) };
  });
  // plain-language summary of one chat (cached until the chat grows)
  const summaryJobs = new Map();
  handle('chat:summary', async ({ sessionId, title, lang = 'en', fresh = false, peek = false, reqId } = {}) => {
    if (!sessionId) throw new Error('This chat has not started yet.');
    const dir = path.join(app.getPath('userData'), 'summaries', 'last-reply');
    const msgs = await getSessionMessages(sessionId);
    const hit = cachedSummary(dir, sessionId, msgs.length);
    if (peek) return { ...(hit && !hit.stale ? hit : {}), messages: msgs.length };
    if (hit && !hit.stale && !fresh) return { ...hit, cached: true };
    if (summaryJobs.has(sessionId)) return summaryJobs.get(sessionId);
    const job = (async () => {
      const { ask, reply, count, earlier } = lastReply(msgs);
      if (!reply.trim()) throw new Error('Claude has not written a reply yet.');
      const acc = board.accounts.find((a) => a.id === board.activeAccount) || board.accounts[0];
      const run = async (model, acc) => {
        const q = query({ prompt: replyPrompt(ask, reply, lang), options: {
          cwd: HOME, env: accountEnv(acc), tools: [], maxTurns: 1, persistSession: false, settingSources: [], strictMcpConfig: true, mcpServers: {},
          includePartialMessages: true, ...(model ? { model } : {}), ...(CLAUDE ? { pathToClaudeCodeExecutable: CLAUDE } : {}) } });
        let text = '', err = '';
        for await (const m of q) {
          if (m.type === 'stream_event' && m.event?.type === 'content_block_delta' && m.event.delta?.type === 'text_delta') { text += m.event.delta.text; send('summary:chunk', { reqId, sessionId, text }); }
          if (m.type === 'assistant') { const t = (m.message?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''); if (t) text = t; }
          if (m.type === 'result' && (m.is_error || m.subtype !== 'success')) err = m.result || 'error';
        }
        if (!text || AUTH_ERR.test(text) || /^API Error/.test(text)) throw new Error(text || err || 'Claude could not write the summary.');
        return text;
      };
      // fast and light on your usage; if this account is out of limit, borrow another signed-in one for this small job
      const tryAcc = async (a) => { try { return await run('haiku', a); } catch (e) { if (AUTH_ERR.test(e.message) || LIMIT_ERR.test(e.message)) throw e; return run(null, a); } };
      let text, firstErr;
      for (const a of [acc, ...board.accounts.filter((x) => x.id !== acc.id)]) {
        try { text = await tryAcc(a); break; }
        catch (e) {
          firstErr ||= e;
          if (a === acc && LIMIT_ERR.test(e.message)) send('limit:hit', { cardId: null, accountId: acc.id, accountName: acc.name, resetsAt: null, kind: /5-hour|five/i.test(e.message) ? 'five_hour' : /week/i.test(e.message) ? 'seven_day' : null, note: e.message });
          if (!LIMIT_ERR.test(e.message) && !AUTH_ERR.test(e.message)) throw e;
        }
      }
      if (!text) throw new Error(LIMIT_ERR.test(firstErr?.message) ? 'All your accounts are out of usage right now.' : `The account "${acc.name}" is not signed in to Claude Code.`);
      const data = { text, count, at: Date.now(), lang, earlier };
      storeSummary(dir, sessionId, data);
      return data;
    })().finally(() => summaryJobs.delete(sessionId));
    summaryJobs.set(sessionId, job);
    return job;
  });
  // ran out of limit: switch the active account and (optionally) let Claude carry on in that chat
  handle('account:switchContinue', async ({ accountId, cardId, resume = true } = {}) => {
    if (!board.accounts.some((a) => a.id === accountId)) throw new Error('That account no longer exists.');
    board.activeAccount = accountId; saveBoard(false);
    toWindow('board:replace', board); remote?.broadcast('board:replace', board);
    if (cardId && resume && cardById(cardId)) await startRun(cardId, 'Please continue where you left off.');
    return true;
  });
  // ---- review what Claude changed in this chat ----
  const cardFiles = async (cardId) => { const c = cardById(cardId); if (!c?.sessionId) return { c, msgs: [] }; return { c, msgs: await getSessionMessages(c.sessionId) }; };
  handle('changes:list', async (cardId) => { const { c, msgs } = await cardFiles(cardId); return c ? listChanges(msgs, c.cwd) : []; });
  const ownFile = async (cardId, file) => { const { c, msgs } = await cardFiles(cardId); if (!c || !touchedFiles(msgs, c.cwd).includes(file)) throw new Error('Claude did not change that file in this chat.'); };
  handle('changes:keep', async ({ cardId, file }) => { await ownFile(cardId, file); await keepFile(file); return true; });
  handle('changes:undo', async ({ cardId, file }) => { await ownFile(cardId, file); return undoFile(file, (f) => shell.trashItem(f)); });

  // ---- planning tools (Plane, Linear, Jira, GitHub, GitLab): tickets in, results out ----
  handle('tickets:providers', () => trackerList().map((t) => {
    const cfg = trackers()[t.id]; const on = !!cfg && !!readSecret(secretOf(t.id));
    return { ...t, connected: on, cfg: cfg ? Object.fromEntries(Object.entries(cfg).filter(([k]) => k !== 'who')) : {}, who: cfg?.who || '' };
  }));
  handle('tickets:connect', async ({ id, cfg = {}, key } = {}) => {
    if (!TRACKERS[id]) throw new Error('Unknown planning tool.');
    const k = String(key || '').trim() || readSecret(secretOf(id));
    if (!k) throw new Error(`Paste your ${TRACKERS[id].name} ${TRACKERS[id].keyLabel.toLowerCase()} first.`);
    const clean = Object.fromEntries(TRACKERS[id].fields.map((f) => [f.key, String(cfg[f.key] || '').trim()]));
    const me = await trackerClient(id, clean, k).verify();
    await trackerClient(id, clean, k).projects();
    trackers()[id] = { ...clean, who: me.name }; writeSecret(secretOf(id), k);
    if (id === 'plane') delete board.settings.plane;
    saveBoard(false); return { ok: true, name: me.name };
  });
  handle('tickets:disconnect', ({ id } = {}) => { writeSecret(secretOf(id), null); delete trackers()[id]; if (id === 'plane') delete board.settings.plane; saveBoard(false); return true; });
  handle('tickets:projects', async ({ id }) => tc(id).projects());
  handle('tickets:issues', async ({ id, project }) => tc(id).issues(project));
  handle('tickets:comment', async ({ cardId, text }) => {
    const t = ticketOf(cardById(cardId)); if (!t) throw new Error('This card is not linked to a ticket.');
    await tc(t.provider).comment(t.project, t.issueId, String(text)); return true;
  });
  handle('plane:comment', (a) => handlers['tickets:comment'](a)); // older phone pages

  // ---- repeating chats ----
  handle('schedule:set', ({ cardId, schedule }) => {
    const c = cardById(cardId); if (!c) throw new Error('Card not found');
    const s = schedule?.every ? { ...schedule, next: nextRun(schedule) } : null;
    patchCard(cardId, { schedule: s }); return s;
  });
  // ---------- updates ----------
  handle('update:status', () => ({ ...(updateInfo || {}), current: appVersion(), auto: board.settings.autoUpdate !== false, checkedAt: board.settings.lastUpdateCheck || null, busy: updating, working: statusSnapshot().working.length, repo: REPO }));
  handle('update:check', () => updateCheck(true));
  handle('update:auto', (on) => { board.settings.autoUpdate = !!on; saveBoard(false); return true; });
  handle('update:install', async () => {
    if (updating) return { busy: true };
    if (!updateInfo?.available) await updateCheck(true);
    if (!updateInfo?.available) return { none: true };
    if (!app.isPackaged && !(process.env.CB_UPDATE_URL && process.env.CB_UPDATE_TARGET)) throw new Error('Updates only work in the installed app.');
    updating = true;
    try {
      const res = await installUpdate(updateInfo, {
        workDir: path.join(app.getPath('userData'), 'update'),
        onProgress: (p) => send('update:progress', p),
        relaunchArgs: process.argv.slice(app.isPackaged ? 1 : 2),
      });
      setTimeout(() => app.quit(), 900);
      return res;
    } catch (e) { updating = false; send('update:progress', { phase: 'error', message: e.message }); throw e; }
  });
  handle('widget:status', async () => { if (!lastLimits) { try { await handlers['usage:limits']({}); } catch {} } return statusSnapshot(); });
  handle('sound:preview', ({ tone, volume }) => playSound(tone, { volume: volume ?? notifSettings().volume, force: true }));
  handle('sound:tones', () => TONES);
  handle('notif:test', (kind = 'done') => alertCard(null, kind, 'This is how Claude Board will tell you.', 'A test notification from Settings → Notifications.', { test: true }));
  handle('shell:status', () => ({ menuBar: !!tray, notify: Notification.isSupported() }));

  handle('pending:list', () => [...pending].map(([id, p]) => ({ id, cardId: p.cardId, toolName: p.toolName, input: p.input })));
  const bId = (id) => String(id).startsWith('browser:') ? String(id).slice(8) : null;
  handle('devices:list', async () => { const r = await listDevices(); r.devices = [...listBrowsers(), ...r.devices]; return r; });
  handle('devices:frame', ({ id, maxW }) => bId(id) ? browserFrame(bId(id), Math.min(1280, maxW || 540)) : deviceFrame(id, Math.min(1200, maxW || 540)));
  handle('devices:input', ({ id, action }) => (bId(id) ? browserInput(bId(id), action) : deviceInput(id, action)).then(() => true));
  handle('browser:close', (cardId) => { closeBrowser(cardId); return true; });
  handle('devices:openSim', () => openSimulatorApp());
  handle('remote:status', () => remoteStatus());
  handle('remote:set', async (on) => {
    board.settings.remote.enabled = !!on;
    if (on) await remote.start(board.settings.remote); else remote.stop();
    saveBoard(false); applyAwake(); return remoteStatus();
  });
  handle('remote:awake', async (on) => { board.settings.keepAwake = !!on; saveBoard(false); applyAwake(); return remoteStatus(); });
  handle('tailscale:open', () => { if (fs.existsSync('/Applications/Tailscale.app')) shell.openPath('/Applications/Tailscale.app'); else shell.openExternal('https://tailscale.com/download/mac'); return true; });
  handle('remote:newCode', async () => {
    board.settings.remote.token = crypto.randomBytes(18).toString('base64url');
    remote.setToken(board.settings.remote.token); saveBoard(false); return remoteStatus();
  });
  handle('runs:get', () => Object.fromEntries([...runs].filter(([, v]) => !v.finishedTurn).map(([k, v]) => [k, v.state])));
  handle('sessions:list', async () => {
    const list = await listSessions({ limit: 2000 });
    return list.map((s) => ({ sessionId: s.sessionId, title: s.customTitle || s.summary || s.firstPrompt || 'Untitled chat', firstPrompt: s.firstPrompt || '', cwd: s.cwd || '', branch: s.gitBranch || '', lastModified: s.lastModified, createdAt: s.createdAt }));
  });
  handle('session:messages', async (id) => (await getSessionMessages(id)).slice(-400));
  handle('session:rename', async ({ sessionId, title }) => { try { await renameSession(sessionId, title); } catch {} return true; });

  handle('chat:send', async ({ cardId, text, images, mode }) => { await startRun(cardId, text, images, mode); return true; });
  handle('chat:watch', ({ cardId, sessionId, who = 'desktop' }) => { if (cardId && sessionId) extraWatch.set(who, { cardId, sessionId }); else extraWatch.delete(who); refreshWatch(); return true; });
  handle('chat:busyList', () => busyCards());
  // usage: plan limits per account, and which chats used the most tokens
  handle('usage:limits', async ({ fresh } = {}) => { lastLimits = Object.fromEntries(await Promise.all(board.accounts.map(async (acc) =>
    [acc.id, await planLimits(acc, { env: accountEnv(acc), claude: CLAUDE, cwd: HOME }, fresh ? 0 : 60000)]))); trayRefresh(); return lastLimits; });
  handle('usage:tokens', async () => {
    const u = await tokenUsage(path.join(CLAUDE_HOME, 'projects'));
    const cards = board.cards.filter((c) => c.sessionId && u.bySession[c.sessionId]).map((c) => ({ cardId: c.id, key: c.key, title: c.title, projectId: c.projectId, ...u.bySession[c.sessionId] }));
    const names = Object.fromEntries((await listSessions({ limit: 2000 }).catch(() => [])).map((x) => [x.sessionId, x.customTitle || x.summary || x.firstPrompt]));
    const onBoard = new Set(board.cards.map((c) => c.sessionId));
    const other = Object.entries(u.bySession).filter(([sid]) => !onBoard.has(sid)).map(([sid, v]) => ({ sessionId: sid, title: String(names[sid] || 'Chat').slice(0, 90), ...v }));
    const top = (k) => [...cards, ...other].filter((x) => x[k]).sort((a, b) => b[k] - a[k]).slice(0, 12);
    return { today: u.today, week: u.week, days: u.days, byModel: u.byModel, topToday: top('today'), topWeek: top('week') };
  });
  // Stop right away: refuse open approvals, ask Claude Code to interrupt, and end the process if it hasn't within 2.5 s
  handle('chat:stop', async (cardId) => {
    const r = runs.get(cardId); if (!r || r.stopping) return !!r;
    r.stopping = true; r.finishedTurn = true;
    for (const [id, p] of pending) if (p.cardId === cardId) { pending.delete(id); p.resolve({ behavior: 'deny', message: 'Stopped by the user.', interrupt: true }); send('perm:cancel', { id }); }
    runState(cardId, null);
    const ok = await Promise.race([r.q.interrupt().then(() => true, () => false), new Promise((res) => setTimeout(() => res(false), 2500))]);
    if (!ok && runs.get(cardId) === r) { try { r.q.close(); } catch {} }
    send('chat:event', { cardId, m: { type: 'app_note', message: 'Stopped.' } });
    return true;
  });
  handle('perm:respond', ({ id, allow, answers, message }) => {
    const p = pending.get(id); if (!p) return false;
    pending.delete(id);
    p.resolve(allow ? { behavior: 'allow', updatedInput: answers ? { ...p.input, answers } : p.input } : { behavior: 'deny', message: message || 'The user said no in Claude Board.' });
    if (![...pending.values()].some((x) => x.cardId === p.cardId)) { const r = runs.get(p.cardId); if (r) r.state = 'running'; runState(p.cardId, 'running'); }
    return true;
  });

  handle('repos:scan', (root) => scanRepos(root));
  handle('folder:pick', async () => { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] }); return r.canceled ? null : r.filePaths[0]; });
  handle('files:pick', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return [];
    return r.filePaths.map((p) => {
      const ext = path.extname(p).toLowerCase();
      const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }[ext];
      const size = fs.statSync(p).size;
      return type && size < 5e6 ? { path: p, type, data: fs.readFileSync(p).toString('base64') } : { path: p };
    });
  });
  handle('open:external', (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
  handle('open:folder', (p) => { if (p && fs.existsSync(p)) shell.openPath(p); });
  handle('home:dir', () => HOME);
  // pictures Claude links in a reply (screenshots it saved, images in the repo); desktop only, images only
  handle('file:image', (p) => {
    const f = path.resolve(String(p || '').replace(/^~(?=\/|$)/, HOME));
    const type = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' }[path.extname(f).toLowerCase()];
    if (!type) return null;
    try { const st = fs.statSync(f); if (!st.isFile() || st.size > 20e6) return null; return `data:${type};base64,${fs.readFileSync(f).toString('base64')}`; } catch { return null; }
  });

  handle('account:add', (name) => {
    const id = 'a_' + crypto.randomUUID().slice(0, 8);
    const dir = accountDir(id); linkShared(dir);
    board.accounts.push({ id, name: name || 'Account', dir }); saveBoard();
    return id;
  });
  handle('account:remove', (id) => {
    if (id === 'main') return false;
    const acc = board.accounts.find((a) => a.id === id); if (!acc) return false;
    board.accounts = board.accounts.filter((a) => a.id !== id);
    if (board.activeAccount === id) board.activeAccount = 'main';
    saveBoard();
    // remove only this account's own folder; the linked history stays where it is
    if (acc.dir && acc.dir.startsWith(path.join(app.getPath('userData'), 'accounts'))) {
      for (const name of fs.readdirSync(acc.dir)) { const f = path.join(acc.dir, name); if (fs.lstatSync(f).isSymbolicLink()) fs.unlinkSync(f); }
      fs.rmSync(acc.dir, { recursive: true, force: true });
    }
    return true;
  });
  handle('account:status', (id) => authStatus(board.accounts.find((a) => a.id === id)));
  handle('account:login', ({ id, kind }) => { const a = board.accounts.find((x) => x.id === id); if (a) startLogin(a, kind); return true; });
  handle('account:logout', (id) => new Promise((res) => {
    const a = board.accounts.find((x) => x.id === id); if (!a || !CLAUDE) return res(false);
    execFile(CLAUDE, ['auth', 'logout'], { env: accountEnv(a), cwd: HOME, timeout: 20000 }, () => res(true));
  }));

  handle('theme:set', (t) => { nativeTheme.themeSource = t === 'light' || t === 'dark' ? t : 'system'; });
  handle('voice:status', () => { const m = voiceModel(); return { bin: !!whisperBin(), model: !!m, modelName: m ? path.basename(m) : null, best: m ? path.basename(m) === VOICE_BEST.file : false, mb: VOICE_BEST.mb, downloading: !!voiceDl }; });
  handle('voice:mic', async () => (process.platform !== 'darwin' ? true : systemPreferences.askForMediaAccess('microphone')));
  // fetch the accurate model once (about 570 MB), with progress for the settings pane
  handle('voice:download', async () => {
    if (voiceDl) return voiceDl;
    voiceDl = (async () => {
      const dest = path.join(VOICE_DIR(), VOICE_BEST.file), part = dest + '.part';
      fs.mkdirSync(VOICE_DIR(), { recursive: true });
      const res = await fetch(VOICE_BEST.url);
      if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}).`);
      const total = +res.headers.get('content-length') || VOICE_BEST.mb * 1e6; let got = 0, last = 0;
      const out = fs.createWriteStream(part);
      try {
        for await (const chunk of res.body) {
          got += chunk.length; if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
          if (Date.now() - last > 250) { last = Date.now(); toWindow('voice:progress', { got, total }); }
        }
        await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
        fs.renameSync(part, dest); toWindow('voice:progress', { got: total, total, done: true });
        return true;
      } catch (e) { out.destroy(); fs.rmSync(part, { force: true }); throw e; }
    })().finally(() => { voiceDl = null; });
    return voiceDl;
  });
  handle('voice:transcribe', async (arg) => {
    const { wav, prompt = '', lang = 'auto' } = arg instanceof Uint8Array ? { wav: arg } : arg || {};
    const bin = whisperBin(), model = voiceModel();
    if (!bin || !model) throw new Error('Voice is not set up yet.');
    const f = path.join(os.tmpdir(), `claude-board-${Date.now()}.wav`);
    fs.writeFileSync(f, Buffer.from(wav));
    try {
      const args = ['-m', model, '-f', f, '-l', ['en', 'de'].includes(lang) ? lang : 'auto', '-nt', '-np', '-sns',
        '-bs', '5', '-bo', '5', '-t', String(Math.min(8, Math.max(4, os.cpus().length - 2)))];
      // the prompt primes whisper with this chat's words (project names, files, tech terms) so they come out spelled right
      const p = String(prompt).replace(/\s+/g, ' ').trim().slice(-600); if (p) args.push('--prompt', p);
      const text = await new Promise((resolve, reject) => execFile(bin, args, { timeout: 120000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
      const clean = text.replace(/\[[^\]]*\]|\([^)]*(music|musik|applause|noise|silence|stille)[^)]*\)/gi, '').replace(/\s+/g, ' ').trim();
      return VOICE_JUNK.test(clean) ? '' : clean;
    } finally { fs.rmSync(f, { force: true }); }
  });
  handle('app:info', () => ({ claude: CLAUDE, claudeVersion: CLAUDE_VERSION, version: app.getVersion(), userData: app.getPath('userData') }));
  // update Claude Code in place, then pick the newest copy again
  handle('claude:update', () => new Promise((resolve) => {
    if (!CLAUDE) return resolve({ ok: false, error: 'Claude Code was not found.' });
    execFile(CLAUDE, ['update'], { timeout: 300000, env: cleanEnv(), cwd: HOME }, (err, out, errOut) => {
      const before = CLAUDE_VERSION; pickClaude();
      resolve({ ok: !err || verNum(CLAUDE_VERSION) > verNum(before), before, version: CLAUDE_VERSION, log: String(out || errOut || err?.message || '').slice(-1500) });
    });
  }));
}

// ---------- secrets (encrypted with the macOS keychain) ----------
const SECRETS = () => path.join(app.getPath('userData'), 'secrets.json');
function readSecret(name) {
  try { const v = JSON.parse(fs.readFileSync(SECRETS(), 'utf8'))[name]; return v ? safeStorage.decryptString(Buffer.from(v, 'base64')) : null; } catch { return null; }
}
function writeSecret(name, value) {
  let all = {}; try { all = JSON.parse(fs.readFileSync(SECRETS(), 'utf8')); } catch {}
  if (value) all[name] = safeStorage.encryptString(value).toString('base64'); else delete all[name];
  fs.writeFileSync(SECRETS(), JSON.stringify(all), { mode: 0o600 });
}

// ---------- menu bar + notifications ----------
let tray = null, trayT = null, lastLimits = null;
const recentDone = new Map();
function showWindow(cmd) {
  if (!win || win.isDestroyed()) createWindow();
  win.show(); win.focus(); app.focus({ steal: true });
  if (cmd) { if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => setTimeout(() => toWindow('shell:cmd', cmd), 600)); else toWindow('shell:cmd', cmd); }
}
// Everything about pop-ups and sounds is in board.settings: notify (all pop-ups), sounds (all sounds) and notif (the details, Settings → Notifications).
const NOTIF_EVENTS = { permission: 'permission', question: 'question', done: 'done', error: 'question' }; // event → default tone
function notifSettings() {
  const n = board.settings.notif || {};
  const events = {};
  for (const [k, tone] of Object.entries(NOTIF_EVENTS)) events[k] = { popup: true, sound: true, tone, ...(n.events?.[k] || {}) };
  return { volume: 0.7, popupFocused: false, soundFocused: true, details: true, remind: 0, mutedProjects: [], ...n, quiet: { on: false, from: '22:00', to: '08:00', ...(n.quiet || {}) }, events };
}
function inQuietHours(q) {
  if (!q.on) return false;
  const min = (t) => { const [h, m] = String(t).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const d = new Date(), now = d.getHours() * 60 + d.getMinutes(), a = min(q.from), b = min(q.to);
  return a === b ? false : a < b ? now >= a && now < b : now >= a || now < b; // also works across midnight
}
function permDetail(toolName, input = {}) {
  if (toolName === 'AskUserQuestion') return input.questions?.[0]?.question || '';
  if (toolName === 'ExitPlanMode') return 'Claude has a plan ready for you to approve.';
  const what = input.command || input.file_path || input.url || input.path || input.pattern || input.description || '';
  return `${toolName.replace(/^mcp__[^_]+__/, '')}${what ? `: ${what}` : ''}`;
}
const oneLine = (t, max = 160) => { const s = String(t || '').replace(/[#*`_>]/g, '').replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 1) + '…' : s; };
// kind: 'permission' | 'question' | 'done' | 'error'
function alertCard(cardId, kind, body, detail = '', { test = false } = {}) {
  const s = board.settings, n = notifSettings(), ev = n.events[kind];
  const c = test ? { key: 'TEST', title: 'Claude Board', projectId: null } : cardById(cardId);
  if (!c || !ev) return;
  if (!test && (n.mutedProjects.includes(c.projectId) || c.muted || inQuietHours(n.quiet))) return;
  const focused = !test && win && !win.isDestroyed() && win.isVisible() && win.isFocused();
  if (s.sounds !== false && ev.sound && (!focused || n.soundFocused)) playSound(ev.tone, { volume: n.volume, force: test });
  if (s.notify === false || !ev.popup || !Notification.isSupported() || (focused && !n.popupFocused)) return;
  const text = n.details && oneLine(detail) ? `${body}\n${oneLine(detail)}` : body;
  const note = new Notification({ title: `${c.key} · ${c.title}`.slice(0, 90), body: text, silent: true });
  if (!test) note.on('click', () => showWindow({ cmd: 'open', cardId }));
  note.show();
}
function applyShell() {
  const s = board.settings;
  if (s.menuBar !== false) {
    if (!tray) { tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'tray', 'trayTemplate.png'))); tray.setToolTip('Claude Board'); }
    trayRefresh();
  } else if (tray) { tray.destroy(); tray = null; }
  if (process.platform === 'darwin' && app.dock) { if (s.hideDock && s.menuBar !== false) app.dock.hide(); else app.dock.show(); }
}
function trayRefresh() {
  if (!tray) return;
  clearTimeout(trayT); trayT = setTimeout(() => {
    if (!tray) return;
    const label = (c) => `${c.key} · ${c.title.length > 42 ? c.title.slice(0, 41) + '…' : c.title}`;
    const st = statusSnapshot();
    const needs = new Map(st.needs.map((x) => [x.id, `${label(cardById(x.id))} — ${x.why === 'approval' ? 'wants approval' : 'asked you something'}`]));
    const working = st.working.map((x) => cardById(x.id)), done = st.done.map((x) => cardById(x.id));
    const open = (cardId) => () => showWindow({ cmd: 'open', cardId });
    const items = [];
    const section = (title, rows) => { if (!rows.length) return; items.push({ label: title, enabled: false }); rows.forEach((r) => items.push(r)); items.push({ type: 'separator' }); };
    section(`Needs you (${needs.size})`, [...needs].map(([id, l]) => ({ label: l, click: open(id) })));
    section(`Working (${working.length})`, working.map((c) => ({ label: label(c), click: open(c.id) })));
    section('Finished recently', done.map((c) => ({ label: label(c), click: open(c.id) })));
    const u = st.usage, sched = st.nextRepeat;
    if (u) items.push({ label: `${u.account}: 5-hour ${u.five ?? '–'}${u.five != null ? '%' : ''} · week ${u.week ?? '–'}${u.week != null ? '%' : ''}`, enabled: false });
    if (sched) items.push({ label: `Next repeat: ${sched.key} · ${new Date(sched.at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`, enabled: false });
    if (u || sched) items.push({ type: 'separator' });
    if (updateInfo?.available) items.push({ label: `Update to version ${updateInfo.latest}…`, click: () => showWindow({ cmd: 'update' }) }, { type: 'separator' });
    items.push({ label: 'Open Claude Board', click: () => showWindow() }, { label: 'New chat…', click: () => showWindow({ cmd: 'new' }) }, { type: 'separator' }, { label: 'Quit Claude Board', click: () => app.quit() });
    tray.setContextMenu(Menu.buildFromTemplate(items));
    if (process.env.CB_DEBUG) console.log('[tray]', JSON.stringify(items.map((i) => i.label || '—')));
    tray.setTitle(needs.size ? ` ${needs.size}` : working.length ? ' …' : '');
    tray.setToolTip(needs.size ? `Claude Board · ${needs.size} chat${needs.size === 1 ? '' : 's'} need you` : working.length ? `Claude Board · ${working.length} working` : 'Claude Board');
  }, 300);
}

// ---------- updates from GitHub releases ----------
let updateInfo = null, updating = false;
const appVersion = () => (process.env.CB_UPDATE_URL && process.env.CB_FAKE_VERSION) || app.getVersion();
async function updateCheck(manual) {
  try {
    updateInfo = await checkUpdate(appVersion());
    board.settings.lastUpdateCheck = Date.now(); saveBoard(false);
    send('update:state', { ...updateInfo, current: appVersion() });
    trayRefresh();
    if (updateInfo.available && !manual && board.settings.updateNotified !== updateInfo.latest && !(win && !win.isDestroyed() && win.isFocused()) && Notification.isSupported()) {
      board.settings.updateNotified = updateInfo.latest; saveBoard(false);
      const n = new Notification({ title: `Claude Board ${updateInfo.latest} is available`, body: 'Click to see what\'s new and install it.' });
      n.on('click', () => showWindow({ cmd: 'update' })); n.show();
    }
    return { ...updateInfo, current: appVersion() };
  } catch (e) { if (manual) throw new Error(`Couldn't check for updates: ${e.message}`); return null; }
}
// Automatic checks: once at launch, then about twice a day, but only while
// someone is at the Mac (not idle, not locked), so nobody misses a release.
const UPDATE_EVERY = 12 * 3600e3, PROMPT_EVERY = 20 * 3600e3, IDLE_LIMIT = 5 * 60; // seconds
let promptOnFocus = false;
const userActive = () => { try { return powerMonitor.getSystemIdleState(IDLE_LIMIT) === 'active'; } catch { return true; } };
async function autoUpdateCheck(reason = 'timer') {
  if (board.settings.autoUpdate === false || updating) return;
  const due = reason === 'launch' || Date.now() - (board.settings.lastUpdateCheck || 0) >= UPDATE_EVERY;
  if (due && (reason === 'launch' || userActive())) await updateCheck(false);
  promptUpdate(reason);
}
// Tell the user about a waiting update: the update dialog in the app when they're
// looking at it, else a notification and the dialog the next time they come back.
// At launch always; otherwise at most once every 20 hours per version ("Later" snoozes).
function promptUpdate(reason) {
  if (!updateInfo?.available || updating || board.settings.autoUpdate === false) return;
  const last = board.settings.updatePrompted || {};
  if (reason !== 'launch' && last.version === updateInfo.latest && Date.now() - (last.at || 0) < PROMPT_EVERY) return;
  if (win && !win.isDestroyed() && win.isVisible() && win.isFocused() && !win.webContents.isLoading()) {
    promptOnFocus = false;
    board.settings.updatePrompted = { version: updateInfo.latest, at: Date.now() }; saveBoard(false);
    toWindow('shell:cmd', { cmd: 'updatePrompt' });
  } else promptOnFocus = true;
}
function watchUpdates() {
  setTimeout(() => autoUpdateCheck('launch'), 15000);
  setInterval(() => autoUpdateCheck('timer'), 15 * 60e3);
  const back = () => setTimeout(() => autoUpdateCheck('back'), 5000);
  powerMonitor.on('resume', back); powerMonitor.on('unlock-screen', back);
  app.on('browser-window-focus', (_e, w) => { if (w === win) { if (promptOnFocus) setTimeout(() => promptUpdate('focus'), 1500); else autoUpdateCheck('back'); } });
}

// what needs you / is working / just finished: shared by the menu bar and the iPhone widgets
function statusSnapshot() {
  const brief = (c, extra) => ({ id: c.id, key: c.key, title: c.title, project: projectOf(c)?.name || '', ...extra });
  const needs = new Map();
  for (const [, p] of pending) { const c = cardById(p.cardId); if (c && !needs.has(c.id)) needs.set(c.id, brief(c, { why: 'approval' })); }
  for (const c of board.cards) {
    if (needs.has(c.id) || !c.sessionId || runs.has(c.id) || c.col === 'done') continue;
    try { if (cardQuestion(path.join(CLAUDE_HOME, 'projects'), c.sessionId)) needs.set(c.id, brief(c, { why: 'question' })); } catch {}
  }
  const working = [...runs].filter(([id, r]) => !r.finishedTurn && !needs.has(id)).map(([id]) => cardById(id)).filter(Boolean).map((c) => brief(c));
  const done = [...recentDone].filter(([id, t]) => Date.now() - t < 2 * 3600e3 && !runs.has(id) && !needs.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 6)
    .map(([id, t]) => { const c = cardById(id); return c && brief(c, { at: t }); }).filter(Boolean);
  const act = board.accounts.find((a) => a.id === board.activeAccount), l = lastLimits?.[act?.id];
  const w5 = l?.windows?.find((w) => /Current/.test(w.label)), wk = l?.windows?.find((w) => w.label === 'This week · all models');
  const sched = board.cards.filter((c) => c.schedule?.next).sort((a, b) => a.schedule.next - b.schedule.next)[0];
  return { at: Date.now(), needs: [...needs.values()], working, done,
    usage: act && (w5 || wk) ? { account: act.name, five: w5 ? Math.round(w5.pct) : null, week: wk ? Math.round(wk.pct) : null } : null,
    nextRepeat: sched ? { id: sched.id, key: sched.key, title: sched.title, at: sched.schedule.next } : null };
}

// ---------- repeating chats ----------
function scheduleTick() {
  const now = Date.now();
  for (const c of [...board.cards]) {
    const s = c.schedule; if (!s?.every || s.paused) continue;
    if (!s.next) { patchCard(c.id, { schedule: { ...s, next: nextRun(s, now) } }); continue; }
    if (now < s.next) continue;
    const late = now - s.next;
    patchCard(c.id, { schedule: { ...s, last: now, next: nextRun(s, now) } });
    if (late > 12 * 3600e3) continue; // the Mac was off or asleep for long: skip instead of a surprise run
    fireSchedule(c);
  }
}
function fireSchedule(c) {
  const text = c.schedule.prompt || c.prompt || 'Check again and tell me what changed since last time.';
  let target = c;
  if (c.schedule.fresh) {
    const p = projectOf(c); p.seq = (p.seq || 0) + 1;
    target = { id: 'c_' + crypto.randomBytes(6).toString('hex') + Date.now().toString(36), projectId: p.id, key: `${p.key}-${p.seq}`, sessionId: null,
      title: `${c.title} · ${new Date().toLocaleDateString([], { day: 'numeric', month: 'short' })}`, prompt: text, cwd: c.cwd, col: p.columns[0].id,
      priority: c.priority || 'none', createdAt: Date.now(), mode: c.mode, model: c.model, fromSchedule: c.id };
    board.cards.push(target); saveBoard(false); send('board:replace', board);
  } else if (runs.get(c.id) && !runs.get(c.id).finishedTurn) return; // still busy from last time
  startRun(target.id, text).catch((e) => send('chat:event', { cardId: target.id, m: { type: 'app_error', message: 'Scheduled run could not start: ' + String(e?.message || e) } }));
}

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1520, height: 940, minWidth: 980, minHeight: 620, title: 'Claude Board',
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111214' : '#f6f6f4',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (process.env.CB_DEBUG) win.webContents.on('console-message', (e) => console.log('RENDERER', e.level, e.message, e.lineNumber));
  // test only: replay a made-up conversation into one card
  if (process.env.CB_SHOT && process.env.CB_FAKE_EVENTS) win.webContents.once('did-finish-load', () => setTimeout(() => {
    for (const m of JSON.parse(fs.readFileSync(process.env.CB_FAKE_EVENTS, 'utf8'))) toWindow('chat:event', { cardId: process.env.CB_FAKE_CARD, m });
  }, 4500));
  if (process.env.CB_SHOT && process.env.CB_FAKE_LIMIT) win.webContents.once('did-finish-load', () => setTimeout(() => toWindow('limit:hit', JSON.parse(process.env.CB_FAKE_LIMIT)), 1500));
  if (process.env.CB_SHOT) win.webContents.once('did-finish-load', () => setTimeout(async () => {
    if (process.env.CB_EVAL) { try { fs.writeFileSync(process.env.CB_SHOT + '.json', JSON.stringify(await win.webContents.executeJavaScript(process.env.CB_EVAL))); } catch (e) { fs.writeFileSync(process.env.CB_SHOT + '.json', String(e)); } }
    const img = await win.webContents.capturePage(); fs.writeFileSync(process.env.CB_SHOT, img.toPNG());
    app.quit();
  }, Number(process.env.CB_WAIT || 4000)));
}

app.setName('Claude Board');
// keep the Mac from going to sleep while the phone may need it (only while phone access is on)
let awakeId = null;
function applyAwake() {
  const want = board.settings.keepAwake === true && board.settings.remote?.enabled && remote?.running;
  if (want && (awakeId == null || !powerSaveBlocker.isStarted(awakeId))) awakeId = powerSaveBlocker.start('prevent-app-suspension');
  if (!want && awakeId != null) { if (powerSaveBlocker.isStarted(awakeId)) powerSaveBlocker.stop(awakeId); awakeId = null; }
}

async function remoteStatus() {
  const r = board.settings.remote, ips = lanAddresses(), ts = await tailscaleInfo();
  const link = (host) => `http://${host}:${r.port}/m/#t=${r.token}`;
  const home = ips.map((i) => link(i.address)), anywhere = ts.connected ? link(ts.ip) : null;
  const qr = (u) => (u ? QRCode.toDataURL(u, { margin: 1, width: 360 }) : null);
  const urls = anywhere ? [anywhere, ...home] : home;
  return { enabled: r.enabled, running: remote.running, port: r.port, phones: remote.clients(), urls, ips, tailscale: ts,
    home: home[0] || null, anywhere, qr: await qr(urls[0]), qrHome: await qr(home[0]), qrAnywhere: await qr(anywhere),
    awake: { on: board.settings.keepAwake === true, active: awakeId != null && powerSaveBlocker.isStarted(awakeId), battery: powerMonitor.isOnBatteryPower() } };
}

app.whenReady().then(async () => {
  initSounds(app.getPath('userData'));
  loadShellEnv();
  loadBoard();
  if (board.settings.plane && !board.settings.trackers?.plane) { (board.settings.trackers ||= {}).plane = { url: board.settings.plane.url || '', slug: board.settings.plane.slug || '' }; delete board.settings.plane; }
  board.settings.remote = { enabled: false, port: 7420, token: crypto.randomBytes(18).toString('base64url'), ...(board.settings.remote || {}) };
  saveBoard(false);
  const usedBrowser = new Set();
  setBrowserHooks({
    onChange: () => send('devices:changed', {}),
    onUse: (cardId) => { if (!usedBrowser.has(cardId)) { usedBrowser.add(cardId); send('browser:active', { cardId }); } },
  });
  startSync({ projectsDir: path.join(CLAUDE_HOME, 'projects'), emit: send, isOurs: (cardId) => runs.has(cardId) || Date.now() - (runEnded.get(cardId) || 0) < 4000 });
  refreshWatch();
  await startBridge((cardId) => { const c = cardById(cardId); return c ? `Browser · ${c.key}` : 'Browser'; });
  remote = createRemote({ dir: path.join(__dirname, 'mobile'), handlers });
  if (board.settings.remote.enabled) remote.start(board.settings.remote).then(applyAwake).catch((e) => console.error('Phone access could not start:', e.message));
  nativeTheme.themeSource = ['light', 'dark'].includes(board.settings.theme) ? board.settings.theme : 'system';
  ipc();
  createWindow();
  applyShell();
  setTimeout(scheduleTick, 8000); setInterval(scheduleTick, 30000);
  setTimeout(pullTicketStates, 15000); setInterval(pullTicketStates, 120000);
  setInterval(trayRefresh, 30000);
  watchUpdates();
  app.on('activate', () => { if (!win || win.isDestroyed()) createWindow(); else win.show(); }); // Claude's hidden browser pages are windows too
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
