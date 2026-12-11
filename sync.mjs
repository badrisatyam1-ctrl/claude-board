// Live sync with Claude Code: every chat is one file under ~/.claude/projects. Whoever writes to it
// (the Claude desktop app, the claude CLI, or this board), we follow the file and pass new messages on,
// so a reply or an answer made anywhere shows up on the board and the phone straight away.
import fs from 'node:fs';
import path from 'node:path';

const NOISE = /^\s*<(system-reminder|command-|local-command|bash-|task-notification|user-prompt|desktop-app|side-sessions|ci-monitor)/;
const watched = new Map(); // sessionId -> { cardId, file, offset, rest, lastGrow, busy }
let projectsDir = '', emit = () => {}, isOurs = () => false;

function findFile(id) {
  for (const d of fs.readdirSync(projectsDir)) { const f = path.join(projectsDir, d, id + '.jsonl'); if (fs.existsSync(f)) return f; }
  return null;
}
// which chats to follow: the cards on the board plus whatever chat is open on a screen
export function setWatched(list) {
  const keep = new Set();
  for (const { sessionId, cardId } of list) {
    if (!sessionId) continue; keep.add(sessionId);
    const w = watched.get(sessionId);
    if (w) { w.cardId = cardId; continue; }
    const file = findFile(sessionId);
    const size = file ? fs.statSync(file).size : 0;
    watched.set(sessionId, { cardId, file, offset: size, rest: '', lastGrow: 0, busy: false });
  }
  for (const id of watched.keys()) if (!keep.has(id)) watched.delete(id);
}
export function busyCards() { return [...watched.values()].filter((w) => w.busy).map((w) => w.cardId); }

function relevant(e) {
  if (e.isSidechain || e.isMeta || (e.type !== 'user' && e.type !== 'assistant')) return null;
  const c = e.message?.content;
  if (e.type === 'user') {
    if (typeof c === 'string') return NOISE.test(c) || c.startsWith('Caveat:') ? null : { type: 'user', message: { role: 'user', content: [{ type: 'text', text: c }] } };
    if (!Array.isArray(c)) return null;
    const text = c.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
    if (text && NOISE.test(text) && !c.some((b) => b.type === 'tool_result' || b.type === 'image')) return null;
    return { type: 'user', message: { role: 'user', content: c } };
  }
  return { type: 'assistant', message: { role: 'assistant', content: c || [], stop_reason: e.message?.stop_reason } };
}

function tick() {
  const now = Date.now();
  for (const [id, w] of watched) {
    try {
      if (!w.file) { w.file = findFile(id); if (!w.file) continue; w.offset = 0; }
      const size = fs.statSync(w.file).size;
      if (size < w.offset) { w.offset = size; w.rest = ''; continue; }
      if (size > w.offset) {
        const fd = fs.openSync(w.file, 'r'), buf = Buffer.alloc(size - w.offset);
        fs.readSync(fd, buf, 0, buf.length, w.offset); fs.closeSync(fd);
        w.offset = size; w.lastGrow = now;
        const lines = (w.rest + buf.toString('utf8')).split('\n'); w.rest = lines.pop();
        const ours = isOurs(w.cardId); // this board is running the chat: it already shows these messages
        for (const l of lines) {
          let e; try { e = JSON.parse(l); } catch { continue; }
          const m = relevant(e); if (!m) continue;
          w.last = m;
          if (!ours) emit('chat:event', { cardId: w.cardId, m: { ...m, external: true } });
        }
        if (!ours) emit('chat:external', { cardId: w.cardId, sessionId: id });
      }
      // still being worked on elsewhere? the last reply has not ended its turn and the file moved recently
      const ended = w.last?.type === 'assistant' && w.last.message.stop_reason === 'end_turn';
      const busy = !isOurs(w.cardId) && !!w.last && !ended && now - w.lastGrow < 10 * 60 * 1000;
      if (busy !== w.busy) { w.busy = busy; emit('chat:busy', { cardId: w.cardId, busy }); }
    } catch {}
  }
}
export function startSync(opts) {
  projectsDir = opts.projectsDir; emit = opts.emit; isOurs = opts.isOurs;
  setInterval(tick, 1200);
}
