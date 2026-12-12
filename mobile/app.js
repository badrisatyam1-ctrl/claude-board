// Claude Board for your phone. Talks to Claude Board on your Mac over your Wi-Fi.
{
const $ = (s) => document.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const base = (p) => (p || '').split('/').filter(Boolean).pop() || 'Home';
const uid = () => 'c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

// pairing token: from the QR link (#t=...), kept on this phone
const hashParams = new URLSearchParams(location.hash.slice(1));
const fromHash = hashParams.get('t'), openFromHash = hashParams.get('open');
if (fromHash) { localStorage.setItem('cbToken', fromHash); history.replaceState(null, '', location.pathname); }
const TOKEN = localStorage.getItem('cbToken');

async function call(name, arg) {
  const r = await fetch('/api/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN || '' }, body: JSON.stringify({ arg }) });
  if (r.status === 401) { showPair('This phone is no longer paired. Scan the QR code again.'); throw new Error('Not paired'); }
  const j = await r.json(); if (!j.ok) throw new Error(j.error); return j.result;
}
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 3200); }
function showPair(err) { $('#pair').hidden = false; $('#shell').hidden = true; $('#pairErr').textContent = err || ''; }

let B = null, sessions = [], runs = {}, tab = 'board', col = null, openId = null, attachments = [];
const asks = new Map(), toolEls = new Map(), preview = new Map();
let streamEl = null, streamText = '';
let insight = {}, gitInfo = {}; const answered = new Set(), busyElsewhere = new Set(); let extT = null;
const branchOf = (c) => { const s = sessionOf(c.sessionId); return s?.branch && s.branch !== 'HEAD' ? s.branch : ''; };
function badges(c) {
  const g = gitInfo[c.cwd + '|' + branchOf(c)]; if (!g) return '';
  const m = g.mr; let out = '';
  if (m) out = `<span class="chip git ${m.state === 'open' && m.draft ? 'draft' : m.state}">${m.state === 'merged' ? 'Merged' : m.state === 'closed' ? 'Closed' : m.draft ? 'Draft' : 'Open'} ${esc(m.id)}${m.state === 'open' && m.pipeline ? ` <i class="ci ${esc(m.pipeline)}"></i>` : ''}</span>`;
  else if (g.upstream && g.ahead) out = `<span class="chip git push">${g.ahead} to push</span>`;
  else if (g.upstream) out = '<span class="chip git pushed">Pushed</span>';
  else if (g.upstream === false) out = '<span class="chip git">Local only</span>';
  if (g.uncommitted) out += `<span class="chip git push">✎ ${g.uncommitted}</span>`;
  return out;
}
async function refreshExtras() {
  const cards = B.cards.filter((c) => c.projectId === P().id);
  try { insight = await call('cards:insight', cards.map((c) => c.sessionId).filter(Boolean)); } catch {}
  render();
  try { Object.assign(gitInfo, await call('git:status', cards.filter((c) => c.cwd).map((c) => ({ cwd: c.cwd, branch: branchOf(c) })))); } catch {}
  render();
}
async function quick(c, text) {
  if (runs[c.id]) return toast('Claude is still working on this chat.');
  if (c.sessionId) answered.add(c.sessionId);
  try { await call('chat:send', { cardId: c.id, text, images: [], mode: c.mode || B.settings.mode }); toast('Sent to Claude'); } catch (e) { answered.delete(c.sessionId); toast(e.message); }
  render();
}
function qbox(c) {
  const live = [...asks].find(([, a]) => a.cardId === c.id);
  const box = document.createElement('div'); box.className = 'qbox'; box.onclick = (e) => e.stopPropagation();
  const btn = (t, primary, fn) => { const b = document.createElement('button'); b.className = 'qopt' + (primary ? ' primary' : ''); b.textContent = t; b.onclick = fn; return b; };
  const row = document.createElement('div'); row.className = 'qopts';
  if (live) {
    const [id, { toolName, input }] = live; box.classList.add('live');
    const respond = (allow, extra = {}) => { call('perm:respond', { id, allow, ...extra }); asks.delete(id); render(); };
    if (toolName === 'AskUserQuestion' && input?.questions?.length === 1 && !input.questions[0].multiSelect) {
      const q = input.questions[0]; box.innerHTML = `<b>Claude asks</b><p>${esc(q.question)}</p>`;
      (q.options || []).forEach((o) => row.append(btn(o.label, false, () => respond(true, { answers: { [q.question]: o.label } }))));
    } else if (toolName.endsWith('browser_ask_user')) { box.innerHTML = `<b>Claude needs you in the browser</b><p>${esc(input?.message || '')}</p>`; row.append(btn('Open browser', true, () => showBrowser(c.id)), btn("I'm done", false, () => respond(true))); }
    else if (toolName === 'ExitPlanMode') { box.innerHTML = '<b>Plan ready</b>'; row.append(btn('Approve plan', true, () => respond(true)), btn('Read', false, () => openChat(c.id))); }
    else if (toolName === 'AskUserQuestion') { box.innerHTML = '<b>Claude has questions</b>'; row.append(btn('Answer', true, () => openChat(c.id))); }
    else { box.innerHTML = `<b>Wants to use ${esc(toolName)}</b><code>${esc(input?.command || summ(input))}</code>`; row.append(btn('Allow', true, () => respond(true)), btn('Deny', false, () => respond(false))); }
    box.append(row); return box;
  }
  const q = c.sessionId && !runs[c.id] && !busyElsewhere.has(c.id) && !answered.has(c.sessionId) && insight[c.sessionId];
  if (!q) return null;
  box.innerHTML = `<b>Claude asks</b><p>${esc(q.text)}</p>`;
  (q.options || []).forEach((o, i) => row.append(btn(o, i === 0, () => quick(c, o))));
  const inp = document.createElement('input'); inp.placeholder = 'Reply…'; inp.enterKeyHint = 'send';
  inp.onkeydown = (e) => { if (e.key === 'Enter' && inp.value.trim()) { e.preventDefault(); quick(c, inp.value.trim()); } };
  box.append(row, inp); return box;
}

const P = () => B.projects.find((p) => p.id === B.activeProject) || B.projects[0];
const cardById = (id) => B.cards.find((c) => c.id === id) || preview.get(id);
const sessionOf = (id) => sessions.find((s) => s.sessionId === id);
function ago(ts) { if (!ts) return ''; const s = (Date.now() - ts) / 1000; if (s < 60) return 'now'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h'; return Math.floor(s / 86400) + 'd'; }
function repoOf(cwd, p = P()) { let best = null; for (const r of p.repos || []) if (cwd && (cwd === r.path || cwd.startsWith(r.path + '/') || base(cwd).startsWith(r.name + '-')) && (!best || r.path.length > best.path.length)) best = r; return best; }
function inProject(cwd, p) { return !!cwd && ((p.root && (cwd === p.root || cwd.startsWith(p.root + '/'))) || !!repoOf(cwd, p)); }
function statusIcon(id) {
  const k = ['todo', 'doing', 'testing', 'done'].includes(id) ? id : 'other';
  const s = { todo: '<circle cx="7" cy="7" r="5.5" stroke-dasharray="2.2 2"/>', doing: '<circle cx="7" cy="7" r="5.5"/><path d="M7 3.2a3.8 3.8 0 0 1 0 7.6z" fill="currentColor" stroke="none"/>',
    testing: '<circle cx="7" cy="7" r="5.5"/><path d="M7 3.2a3.8 3.8 0 1 1-3.8 3.8H7z" fill="currentColor" stroke="none"/>', done: '<circle cx="7" cy="7" r="6.2" fill="currentColor" stroke="none"/><path d="m4.5 7.2 1.8 1.8 3.4-3.6" stroke="var(--card)"/>', other: '<circle cx="7" cy="7" r="5.5"/>' }[k];
  return `<svg class="st ${k}" viewBox="0 0 14 14">${s}</svg>`;
}
async function save() { await call('board:save', B); }
function nextKey(p) { p.seq = (p.seq || 0) + 1; return `${p.key}-${p.seq}`; }

function md(src) {
  const blocks = []; let s = String(src ?? '').replace(/```\w*\n?([\s\S]*?)```/g, (_, c) => { blocks.push(c); return `\u0000${blocks.length - 1}\u0000`; });
  s = esc(s);
  const inl = (t) => t.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = []; let list = null;
  for (const line of s.split('\n')) {
    const h = line.match(/^#{1,4}\s+(.*)/), li = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/);
    if (li) { (list ||= []).push(`<li>${inl(li[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (h) out.push(`<h3>${inl(h[1])}</h3>`); else if (/^\u0000\d+\u0000$/.test(line.trim())) out.push(line.trim()); else if (line.trim()) out.push(`<p>${inl(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('').replace(/\u0000(\d+)\u0000/g, (_, i) => `<pre><code>${esc(blocks[+i])}</code></pre>`);
}

// ---------- shell ----------
function render() {
  if (!B) return;
  document.documentElement.style.setProperty('--accent', B.settings.accent || '#e8461c');
  if (B.settings.theme === 'light' || B.settings.theme === 'dark') document.documentElement.style.colorScheme = B.settings.theme;
  $('#project').innerHTML = B.projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  $('#project').value = P().id;
  $$('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  $$('.view').forEach((v) => (v.hidden = v.dataset.view !== tab));
  $('#needsDot').hidden = !Object.values(runs).includes('waiting');
  if (tab === 'board') renderBoard(); else if (tab === 'chats') renderSessions(); else renderDevices();
  if (tab !== 'devices') stopDevice();
}
function renderBoard() {
  const p = P(); col ||= p.columns.find((c) => c.id === 'doing')?.id || p.columns[0].id;
  if (!p.columns.some((c) => c.id === col)) col = p.columns[0].id;
  const mine = B.cards.filter((c) => c.projectId === p.id);
  const waiting = mine.filter((c) => runs[c.id] === 'waiting');
  $('#needs').innerHTML = waiting.map((c) => `<div class="need" data-id="${esc(c.id)}"><span>⚠️</span><b>${esc(c.title)}</b><span>Needs you ›</span></div>`).join('');
  $$('.need').forEach((n) => (n.onclick = () => openChat(n.dataset.id)));
  $('#pills').innerHTML = p.columns.map((c) => `<button class="pill${c.id === col ? ' on' : ''}" data-col="${esc(c.id)}">${statusIcon(c.id)}${esc(c.name)}<span class="n">${mine.filter((x) => x.col === c.id).length}</span></button>`).join('');
  $$('.pill').forEach((b) => (b.onclick = () => { col = b.dataset.col; renderBoard(); }));
  const cards = mine.filter((c) => c.col === col);
  $('#cards').innerHTML = cards.length ? '' : '<div class="empty">No chats here. Move one in from the Chats tab, or tap + to start one.</div>';
  for (const c of cards) {
    const s = sessionOf(c.sessionId), st = runs[c.id];
    const el = document.createElement('div'); el.className = 'card';
    el.innerHTML = `<div class="k">${esc(c.key)}</div><div class="t">${esc(c.title)}</div>
      <div class="meta">${st === 'waiting' ? '<span class="chip hot">Needs you</span>' : st ? '<span class="chip live"><span class="pip"></span>Working</span>' : busyElsewhere.has(c.id) ? '<span class="chip live elsewhere"><span class="pip"></span>In Claude Code</span>' : ''}
      <span class="chip">${esc(repoOf(c.cwd)?.name || base(c.cwd))}</span>${badges(c)}<span class="when">${ago(c.lastActivity || s?.lastModified)}</span></div>`;
    const qb = qbox(c); if (qb) el.append(qb);
    el.onclick = () => openChat(c.id);
    let t; el.ontouchstart = () => (t = setTimeout(() => { t = null; moveSheet(c); }, 550));
    el.ontouchend = el.ontouchmove = () => clearTimeout(t);
    el.oncontextmenu = (e) => { e.preventDefault(); moveSheet(c); };
    $('#cards').append(el);
  }
}
function moveSheet(card) {
  const p = P(), sh = document.createElement('section'); sh.className = 'sheet screen-full';
  sh.innerHTML = `<div class="sheet-card"><div class="sheet-head"><span></span><b>Move "${esc(card.title.slice(0, 40))}"</b><span></span></div>
    ${p.columns.map((c) => `<button class="btn opt" data-col="${esc(c.id)}" ${c.id === card.col ? 'disabled' : ''}>${statusIcon(c.id)} ${esc(c.name)}</button>`).join('')}
    <button class="btn" data-x>Cancel</button></div>`;
  sh.onclick = (e) => {
    const b = e.target.closest('[data-col]');
    if (b) { card.col = b.dataset.col; save(); render(); toast('Moved to ' + p.columns.find((c) => c.id === card.col).name); }
    if (b || e.target === sh || e.target.closest('[data-x]')) sh.remove();
  };
  document.body.append(sh);
}
function renderSessions() {
  const p = P(), q = $('#q').value.trim().toLowerCase();
  const on = new Set(B.cards.map((c) => c.sessionId).filter(Boolean));
  const list = sessions.filter((s) => !on.has(s.sessionId) && inProject(s.cwd, p) && (!q || `${s.title} ${s.branch} ${s.cwd}`.toLowerCase().includes(q))).slice(0, q ? 300 : 120);
  const el = $('#sessions'); el.innerHTML = list.length ? '' : '<div class="empty">No other chats in this project.</div>';
  let last = null;
  for (const s of list) {
    const r = repoOf(s.cwd)?.name || base(s.cwd);
    if (r !== last && !q) { el.insertAdjacentHTML('beforeend', ''); }
    last = r;
    const d = document.createElement('div'); d.className = 'sess';
    d.innerHTML = `<b>${esc(s.title)}</b><small>${ago(s.lastModified)} · ${esc(r)}${s.branch && s.branch !== 'HEAD' ? ' · ' + esc(s.branch) : ''}</small>`;
    d.onclick = () => { const id = uid(); preview.set(id, { id, projectId: p.id, key: 'Not on board', sessionId: s.sessionId, title: s.title, cwd: s.cwd, col: p.columns[0].id, priority: 'none', createdAt: Date.now() }); openChat(id); };
    el.append(d);
  }
}

// ---------- chat ----------
async function openChat(id) {
  const c = cardById(id); if (!c) return;
  openId = id; toolEls.clear(); streamEl = null; attachments = []; drawAtts();
  $('#chat').hidden = false;
  $('#cKey').textContent = c.key; $('#cTitle').textContent = c.title;
  $('#cCol').innerHTML = P().columns.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('') + (preview.has(id) ? '<option value="" selected>Not on board</option>' : '');
  $('#cCol').value = preview.has(id) ? '' : c.col;
  const box = $('#msgs'); box.innerHTML = '<div class="sys">Loading…</div>';
  let h = []; if (c.sessionId) try { h = await call('session:messages', c.sessionId); } catch {}
  if (openId !== id) return;
  box.innerHTML = h.length ? '' : (c.prompt && !c.sessionId ? `<div class="sys">Not started yet. Tap send to start:</div><div class="msg user">${esc(c.prompt)}</div>` : '<div class="sys">No messages yet.</div>');
  h.forEach(renderMsg);
  for (const [aid, a] of asks) if (a.cardId === id) renderAsk(aid, a);
  if (runs[id]) typing(true);
  call('chat:watch', preview.has(id) ? { cardId: id, sessionId: c.sessionId, who: 'phone' } : { who: 'phone' }).catch(() => {});
  updComposer(); box.scrollTop = 1e9;
  initSum(c);
}
function closeChat() { call('chat:watch', { who: 'phone' }).catch(() => {}); if (preview.has(openId)) preview.delete(openId); openId = null; $('#chat').hidden = true; render(); }
function updComposer() { const r = !!runs[openId]; $('#stop').hidden = !r; $('#send').disabled = r; }
const near = () => { const b = $('#msgs'); return b.scrollHeight - b.scrollTop - b.clientHeight < 160; };
function add(n) { const s = near(); $('#msgs').append(n); if (s) $('#msgs').scrollTop = 1e9; }
const textOf = (c) => (typeof c === 'string' ? c : (c || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n'));
const noise = (t) => !t || /^\s*<(system-reminder|command-|local-command|bash-|task-notification|user-prompt)/.test(t) || t.startsWith('Caveat:');
const summ = (i = {}) => String(i.command || i.file_path || i.path || i.pattern || i.url || i.query || i.description || '').split('\n')[0].slice(0, 100);
function renderMsg(m) {
  const msg = m.message || {};
  if (m.type === 'user') {
    if (Array.isArray(msg.content)) for (const b of msg.content) if (b.type === 'tool_result') { const d = toolEls.get(b.tool_use_id); if (d) { const p = document.createElement('pre'); p.textContent = (typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text || '').join('\n')).slice(0, 4000); d.append(p); } }
    const t = textOf(msg.content), imgs = Array.isArray(msg.content) ? msg.content.filter((b) => b.type === 'image' && b.source?.data) : [];
    if (noise(t) && !imgs.length) return;
    const d = document.createElement('div'); d.className = 'msg user';
    imgs.forEach((im) => { const i = document.createElement('img'); i.src = `data:${im.source.media_type};base64,${im.source.data}`; d.append(i); });
    d.append(document.createTextNode(t)); add(d);
  } else if (m.type === 'assistant') {
    for (const b of msg.content || []) {
      if (b.type === 'text' && b.text?.trim()) { const d = document.createElement('div'); d.className = 'msg assistant'; d.innerHTML = md(b.text); d.dataset.raw = b.text; addSay(d); add(d); }
      else if (b.type === 'tool_use') { const d = document.createElement('details'); d.className = 'tool'; d.innerHTML = `<summary><b>${esc(b.name)}</b>${esc(summ(b.input))}</summary>`; toolEls.set(b.id, d); add(d); }
    }
  }
}
function typing(on) { const t = $('#msgs .typing'); if (on && !t) { const d = document.createElement('div'); d.className = 'typing'; d.textContent = 'Claude is working…'; add(d); } if (!on && t) t.remove(); }
function renderAsk(id, { toolName, input }) {
  if ($(`.ask[data-id="${id}"]`)) return;
  const box = document.createElement('div'); box.className = 'ask'; box.dataset.id = id;
  const done = (allow, extra = {}) => { call('perm:respond', { id, allow, ...extra }); asks.delete(id); box.remove(); };
  if (toolName === 'AskUserQuestion' && Array.isArray(input?.questions)) {
    const answers = {};
    box.innerHTML = '<h3>Claude has a question</h3>';
    for (const q of input.questions) {
      const g = document.createElement('div'); g.className = 'row'; g.innerHTML = `<p style="margin:0">${esc(q.question)}</p>`;
      for (const o of q.options || []) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn opt'; b.innerHTML = `${esc(o.label)}${o.description ? `<small>${esc(o.description)}</small>` : ''}`;
        b.onclick = () => { if (!q.multiSelect) $$('.opt', g).forEach((x) => x.classList.remove('picked')); b.classList.toggle('picked'); answers[q.question] = $$('.opt.picked', g).map((x) => x.firstChild.textContent).join(', '); };
        g.append(b);
      }
      box.append(g);
    }
    const r = document.createElement('div'); r.className = 'row'; r.innerHTML = '<button class="btn accent" type="button">Send answers</button><button class="btn" type="button">Skip</button>';
    r.children[0].onclick = () => done(true, { answers }); r.children[1].onclick = () => done(false, { message: 'The user skipped the question.' }); box.append(r);
  } else if (toolName.endsWith('browser_ask_user')) {
    const cardId = asks.get(id)?.cardId || openId;
    box.innerHTML = `<h3>Claude needs you in the browser</h3><p>${esc(input?.message || '')}</p><div class="row"><button class="btn accent" type="button">Open browser</button><button class="btn" type="button">I'm done</button><button class="btn" type="button">Skip</button></div>`;
    const [a, b, c] = $$('.row button', box); a.onclick = () => showBrowser(cardId); b.onclick = () => done(true); c.onclick = () => done(false, { message: 'The user skipped this step. Ask how to continue.' });
  } else if (toolName === 'ExitPlanMode') {
    box.innerHTML = `<h3>Claude's plan is ready</h3><div class="msg assistant">${md(input?.plan || '')}</div><div class="row"><button class="btn accent" type="button">Approve</button><button class="btn" type="button">Keep planning</button></div>`;
    const [a, b] = $$('.row button', box); a.onclick = () => done(true); b.onclick = () => done(false, { message: 'The user wants to keep planning.' });
  } else {
    box.innerHTML = `<h3>Claude wants to use ${esc(toolName)}</h3><pre>${esc(input?.command || summ(input) || JSON.stringify(input).slice(0, 300))}</pre><div class="row"><button class="btn accent" type="button">Allow</button><button class="btn" type="button">Deny</button></div>`;
    const [a, b] = $$('.row button', box); a.onclick = () => done(true); b.onclick = () => done(false);
  }
  typing(false); add(box); $('#msgs').scrollTop = 1e9;
  if (navigator.vibrate) navigator.vibrate(60);
}
async function send() {
  let c = cardById(openId); if (!c) return;
  let text = $('#input').value.trim();
  if (!text && !attachments.length && c.prompt && !c.sessionId) text = c.prompt;
  if (!text && !attachments.length) return;
  if (preview.has(c.id)) { preview.delete(c.id); const p = P(); c = { ...c, key: nextKey(p), col: p.columns[0].id }; B.cards.push(c); $('#cKey').textContent = c.key; }
  const imgs = attachments.map(({ type, data }) => ({ type, data }));
  const d = document.createElement('div'); d.className = 'msg user';
  attachments.forEach((a) => { const i = document.createElement('img'); i.src = a.url; d.append(i); });
  d.append(document.createTextNode(text));
  if (!c.sessionId) $('#msgs').innerHTML = '';
  add(d); $('#msgs').scrollTop = 1e9;
  $('#input').value = ''; autoGrow(); attachments = []; drawAtts();
  try { await save(); await call('chat:send', { cardId: c.id, text, images: imgs, mode: c.mode || B.settings.mode }); typing(true); }
  catch (e) { const x = document.createElement('div'); x.className = 'sys err'; x.textContent = e.message; add(x); }
}
$('#composer').onsubmit = (e) => { e.preventDefault(); send(); };
$('#back').onclick = closeChat;
$('#stop').onclick = () => call('chat:stop', openId);
$('#cCol').onchange = async () => {
  let c = cardById(openId); if (!c || !$('#cCol').value) return;
  if (preview.has(c.id)) { preview.delete(c.id); c = { ...c, key: nextKey(P()) }; B.cards.push(c); $('#cKey').textContent = c.key; }
  c.col = $('#cCol').value; await save(); toast('Moved to ' + $('#cCol').selectedOptions[0].text);
};
const autoGrow = () => { const t = $('#input'); t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; };
$('#input').oninput = autoGrow;
$('#photo').onchange = () => {
  for (const f of $('#photo').files) {
    const r = new FileReader();
    r.onload = () => shrink(r.result, (url) => { attachments.push({ type: 'image/jpeg', data: url.split(',')[1], url }); drawAtts(); });
    r.readAsDataURL(f);
  }
  $('#photo').value = '';
};
// phone photos are huge; scale them down before sending
function shrink(src, cb) { const im = new Image(); im.onload = () => { const k = Math.min(1, 1600 / Math.max(im.width, im.height)); const c = document.createElement('canvas'); c.width = im.width * k; c.height = im.height * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); cb(c.toDataURL('image/jpeg', 0.82)); }; im.src = src; }
function drawAtts() {
  const el = $('#atts'); el.innerHTML = '';
  attachments.forEach((a, i) => { const w = document.createElement('div'); w.innerHTML = '<img alt=""><button type="button" aria-label="Remove">✕</button>'; w.querySelector('img').src = a.url; w.querySelector('button').onclick = () => { attachments.splice(i, 1); drawAtts(); }; el.append(w); });
}

// ---------- new chat ----------
$('#newBtn').onclick = () => {
  const p = P();
  $('#nRepo').innerHTML = (p.repos || []).map((r) => `<option value="${esc(r.path)}">${esc(r.name)}</option>`).join('') + (p.root ? `<option value="${esc(p.root)}">${esc(base(p.root))} (main folder)</option>` : '');
  $('#nTitle').value = ''; $('#nPrompt').value = ''; $('#newSheet').hidden = false; $('#nPrompt').focus();
};
$('#newCancel').onclick = () => ($('#newSheet').hidden = true);
$('#newForm').onsubmit = async (e) => {
  e.preventDefault();
  const p = P(), prompt = $('#nPrompt').value.trim(); if (!prompt) return;
  const card = { id: uid(), projectId: p.id, key: nextKey(p), sessionId: null, title: $('#nTitle').value.trim() || prompt.split('\n')[0].slice(0, 80), prompt, cwd: $('#nRepo').value || p.root, col: p.columns.find((c) => c.id === 'doing')?.id || p.columns[0].id, priority: 'none', createdAt: Date.now() };
  B.cards.push(card); $('#newSheet').hidden = true;
  await save(); col = card.col; render(); await openChat(card.id); send();
};

// ---------- devices ----------
let devGen = 0, devSel = null, devList = [];
function stopDevice() { devGen++; }
async function renderDevices() {
  const gen = ++devGen;
  let res; try { res = await call('devices:list'); } catch { return; }
  if (gen !== devGen) return;
  devList = res.devices;
  if (!devList.some((d) => d.id === devSel)) devSel = devList[0]?.id || null;
  $('#devpick').innerHTML = devList.map((d) => `<button class="pill${d.id === devSel ? ' on' : ''}" data-id="${esc(d.id)}">${esc(d.name)}</button>`).join('');
  $$('#devpick .pill').forEach((b) => (b.onclick = () => { devSel = b.dataset.id; renderDevices(); }));
  const w = $('#devwrap');
  if (!devSel) { w.innerHTML = '<div class="empty">No simulator, emulator or browser page is open on your Mac. When Claude starts one, it shows up here.</div>'; setTimeout(() => gen === devGen && tab === 'devices' && renderDevices(), 5000); return; }
  const d = devList.find((x) => x.id === devSel);
  if (d.kind === 'browser') {
    w.innerHTML = `<div class="devctrl"><button class="btn" data-b="back">‹</button><input class="urlbar" value="${esc(d.url || '')}" placeholder="Address" inputmode="url" enterkeyhint="go" autocapitalize="off" spellcheck="false"><button class="btn" data-b="reload">⟳</button></div>
      <div class="phone web"><img alt="Claude's browser"></div>
      <div class="devctrl"><input placeholder="Type into the page" enterkeyhint="send" autocapitalize="off"><button class="btn" data-k="tab">⇥</button><button class="btn" data-k="enter">⏎</button></div>
      <p class="hint">Tap a field on the page, type below, then ⏎. Drag to scroll.</p>`;
    const url = $('.urlbar', w);
    url.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); call('devices:input', { id: d.id, action: { type: 'navigate', url: url.value } }).catch((er) => toast(er.message)); url.blur(); } };
  } else
  w.innerHTML = `<div class="phone"><img alt="${esc(d.name)} screen"></div>
    ${d.canControl ? `<div class="devctrl"><input placeholder="Type into the app" enterkeyhint="send"><button class="btn" data-k="enter">⏎</button></div>
    <div class="devctrl">${d.kind === 'android' ? '<button class="btn" data-b="back" style="flex:1">Back</button>' : ''}<button class="btn" data-b="home" style="flex:1">Home</button></div>` : '<p class="empty">View only: control needs idb on the Mac.</p>'}`;
  const phone = $('.phone', w), img = $('img', w), inp = $$('.devctrl input:not(.urlbar)', w)[0];
  const act = (a) => call('devices:input', { id: d.id, action: a }).catch((e) => toast(e.message));
  let first = true;
  (async () => {
    while (gen === devGen) {
      try {
        const f = await call('devices:frame', { id: d.id, maxW: Math.min(900, Math.round(phone.clientWidth * (devicePixelRatio || 2))) });
        if (gen !== devGen) return;
        img.src = `data:${f.mime};base64,${f.data}`;
        if (first) { phone.style.setProperty('--ar', f.w / f.h); first = false; }
      } catch { await new Promise((r) => setTimeout(r, 1500)); }
      await new Promise((r) => setTimeout(r, document.hidden ? 2000 : 150));
    }
  })();
  if (!d.canControl) return;
  let start = null;
  const pos = (t) => { const r = img.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (t.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (t.clientY - r.top) / r.height)), px: t.clientX - phone.getBoundingClientRect().left, py: t.clientY - phone.getBoundingClientRect().top }; };
  phone.onpointerdown = (e) => { phone.setPointerCapture(e.pointerId); start = { ...pos(e), t: Date.now() }; };
  phone.onpointerup = (e) => {
    if (!start) return; const end = pos(e), ms = Date.now() - start.t;
    const far = Math.hypot((end.x - start.x) * 9, (end.y - start.y) * 19.5) > 0.35;
    const dot = document.createElement('span'); dot.className = 'ripple'; dot.style.left = start.px + 'px'; dot.style.top = start.py + 'px'; phone.append(dot); setTimeout(() => dot.remove(), 500);
    act(far ? { type: 'swipe', x: start.x, y: start.y, x2: end.x, y2: end.y, ms: Math.min(1200, Math.max(150, ms)) } : { type: 'tap', x: start.x, y: start.y, long: ms > 600 });
    start = null;
  };
  phone.onpointercancel = () => (start = null);
  inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (inp.value) act({ type: 'text', text: inp.value }); inp.value = ''; } };
  $$('[data-k]', w).forEach((b) => (b.onclick = () => { if (inp.value) { act({ type: 'text', text: inp.value }); inp.value = ''; } act({ type: 'key', key: b.dataset.k }); }));
  $$('[data-b]', w).forEach((b) => (b.onclick = () => act({ type: 'button', button: b.dataset.b })));
}

function showBrowser(cardId) { devSel = 'browser:' + cardId; if (openId) closeChat(); tab = 'devices'; render(); }

// ---------- daily sync ----------
const daily = { which: new Date().getHours() < 14 ? 'yesterday' : 'today', scope: 'all', lang: 'en', req: 0, text: '' };
function drawDaily() {
  daily.lang = B.settings.dailyLang || daily.lang;
  const opt = (k, v, l) => `<button class="pill${daily[k] === v ? ' on' : ''}" data-k="${k}" data-v="${v}">${l}</button>`;
  $('#dailyOpts').innerHTML = opt('which', 'yesterday', 'Last workday') + opt('which', 'today', 'Today') + opt('scope', 'all', 'Everything') + opt('scope', 'project', 'This project') + opt('lang', 'en', 'English') + opt('lang', 'de', 'Deutsch');
  $$('#dailyOpts .pill').forEach((b) => (b.onclick = () => { daily[b.dataset.k] = b.dataset.v; if (b.dataset.k === 'lang') { B.settings.dailyLang = b.dataset.v; save(); } drawDaily(); runDaily(); }));
}
async function runDaily() {
  const req = 'm' + ++daily.req; daily.cur = req; daily.text = '';
  $('#dailyOut').innerHTML = '<p class="sys">Reading your chats, commits and merge requests…</p>';
  try {
    const r = await call('daily:run', { which: daily.which, scope: daily.scope, lang: daily.lang, reqId: req });
    if (daily.cur !== req) return;
    daily.text = r.text || ''; $('#dailyOut').innerHTML = r.empty ? `<p class="sys">Nothing found for ${esc(r.label)}.</p>` : md(r.text);
  } catch (e) { if (daily.cur === req) $('#dailyOut').innerHTML = `<p class="sys err">${esc(e.message)}</p>`; }
}
function onDailyChunk(d) {
  if (d.reqId !== daily.cur) return;
  if (d.stats) { $('#dailyStats').textContent = `${d.label} · ${d.stats.chats} chats · ${d.stats.commits} commits · ${d.stats.mrs} MRs`; $('#dailyOut').innerHTML = '<p class="sys">Writing your update…</p>'; }
  if (d.text) $('#dailyOut').innerHTML = md(d.text);
}
$('#dailyBtn').onclick = () => { $('#daily').hidden = false; drawDaily(); runDaily(); };
$('#dailyBack').onclick = () => ($('#daily').hidden = true);
$('#dailyAgain').onclick = runDaily;
$('#dailyCopy').onclick = async () => {
  const t = daily.text.replace(/\*\*/g, '');
  try { await navigator.clipboard.writeText(t); toast('Copied'); }
  catch { if (navigator.share) navigator.share({ text: t }).catch(() => {}); else toast('Copy is blocked here; select the text instead.'); }
};

// ---------- live updates from the Mac ----------
function connect() {
  const es = new EventSource('/api/events?t=' + encodeURIComponent(TOKEN));
  es.onopen = () => { $('#conn').className = 'conn on'; };
  es.onerror = () => { $('#conn').className = 'conn off'; };
  es.onmessage = (ev) => {
    const { ch, data } = JSON.parse(ev.data);
    if (ch === 'board:replace') { B = data; if (!$('#chat').hidden && openId) { const c = cardById(openId); if (c) $('#cCol').value = c.col; } render(); }
    else if (ch === 'card:patch') { const c = cardById(data.id); if (c) Object.assign(c, data.patch); render(); }
    else if (ch === 'run:state' && data.state === 'idle' && data.cardId === openId && talkOn) setTimeout(() => readLast(cardById(openId)), 900);
    if (ch === 'run:state') { if (data.state === 'idle') delete runs[data.cardId]; else runs[data.cardId] = data.state; if (data.cardId === openId) { updComposer(); if (!runs[openId]) typing(false); } render(); if (data.state === 'idle') { loadSessions(); const c = cardById(data.cardId); if (c?.sessionId) answered.delete(c.sessionId); setTimeout(refreshExtras, 800); } }
    else if (ch === 'perm:request') { asks.set(data.id, data); render(); if (data.cardId === openId) renderAsk(data.id, data); else toast(`"${cardById(data.cardId)?.title || 'A chat'}" needs you`); }
    else if (ch === 'perm:cancel') { asks.delete(data.id); $(`.ask[data-id="${data.id}"]`)?.remove(); }
    else if (ch === 'chat:event' && data.cardId === openId) onChatEvent(data.m);
    else if (ch === 'daily:chunk') onDailyChunk(data);
    else if (ch === 'limit:hit') onLimit(data);
    else if (ch === 'summary:chunk') { if (data.sessionId === sum.sid && data.text) { const b = $('#sumBody'); b.className = 'sum-body loading'; b.innerHTML = md(data.text); } }
    else if (ch === 'chat:busy') { if (data.busy) busyElsewhere.add(data.cardId); else busyElsewhere.delete(data.cardId); render(); }
    else if (ch === 'chat:external') { const c = cardById(data.cardId); if (c?.sessionId) answered.delete(c.sessionId); clearTimeout(extT); extT = setTimeout(refreshExtras, 700); }
    else if (ch === 'devices:changed') { if (tab === 'devices') call('devices:list').then((r) => {
      if (r.devices.map((d) => d.id).join() !== devList.map((d) => d.id).join()) return renderDevices();
      const d = r.devices.find((x) => x.id === devSel), u = $('#devwrap .urlbar'); if (d && u && document.activeElement !== u) u.value = d.url;
    }).catch(() => {}); }
    else if (ch === 'browser:active') toast(`Claude opened a web page for ${cardById(data.cardId)?.key || 'a chat'}. See it in Devices.`);
  };
}
function onChatEvent(m) {
  if (m.external) { // written in Claude Code (desktop app or terminal)
    typing(false); streamEl = null;
    if (m.type === 'user' && Array.isArray(m.message.content) && m.message.content.some((b) => b.type === 'text' && b.text.trim())) { const n = document.createElement('div'); n.className = 'sys'; n.textContent = 'From Claude Code'; add(n); }
    renderMsg(m); $('#msgs').scrollTop = 1e9; return;
  }
  if (m.type === 'stream_event') {
    const ev = m.event;
    if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && !m.parent_tool_use_id) {
      if (!streamEl) { typing(false); streamEl = document.createElement('div'); streamEl.className = 'msg assistant'; streamText = ''; add(streamEl); }
      streamText += ev.delta.text; streamEl.innerHTML = md(streamText); if (near()) $('#msgs').scrollTop = 1e9;
    }
  } else if (m.type === 'assistant' && !m.parent_tool_use_id) { streamEl?.remove(); streamEl = null; typing(false); renderMsg(m); typing(true); }
  else if (m.type === 'user' && !m.parent_tool_use_id && Array.isArray(m.message?.content) && m.message.content.some((b) => b.type === 'tool_result')) renderMsg(m);
  else if (m.type === 'result') { typing(false); const d = document.createElement('div'); const bad = m.subtype !== 'success' || m.is_error; d.className = 'sys' + (bad ? ' err' : ''); d.textContent = bad ? 'Stopped: ' + String(m.subtype || 'error').replace(/_/g, ' ') : `Done${m.duration_ms ? ` · ${Math.round(m.duration_ms / 1000)}s` : ''}`; add(d); }
  else if (m.type === 'app_note') { const d = document.createElement('div'); d.className = 'sys'; d.textContent = m.message; add(d); }
  else if (m.type === 'app_error' && m.action === 'updateClaude') { typing(false); const d = document.createElement('div'); d.className = 'sys err'; d.textContent = m.message + ' '; const b = document.createElement('button'); b.className = 'qopt primary'; b.textContent = 'Update Claude Code'; b.onclick = async () => { b.disabled = true; b.textContent = 'Updating…'; const r = await call('claude:update'); b.textContent = r.ok ? 'Updated to ' + r.version : 'Update failed'; }; d.append(b); add(d); }
  else if (m.type === 'app_error') { typing(false); const d = document.createElement('div'); d.className = 'sys err'; d.textContent = m.message; add(d); }
}
async function loadSessions() { try { sessions = await call('sessions:list'); } catch {} if (tab === 'chats') renderSessions(); refreshExtras(); }

$$('.tabbar button').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(); }));
$('#project').onchange = async () => { B.activeProject = $('#project').value; col = null; render(); save(); };
$('#q').oninput = renderSessions;
document.addEventListener('visibilitychange', async () => { if (!document.hidden && B) { B = await call('board:get'); runs = await call('runs:get'); render(); } });

(async () => {
  if (!TOKEN) return showPair();
  try {
    B = await call('board:get'); runs = await call('runs:get');
    for (const p of await call('pending:list')) asks.set(p.id, p);
  } catch (e) { return showPair(e.message === 'Not paired' ? 'This phone is no longer paired. Scan the QR code again.' : 'Cannot reach your Mac. Is Claude Board open, and is this phone on the same Wi-Fi?'); }
  $('#pair').hidden = true; $('#shell').hidden = false;
  render(); connect(); loadSessions();
  call('chat:busyList').then((l) => { l.forEach((id) => busyElsewhere.add(id)); render(); }).catch(() => {});
  const usageLine = async () => { try { const l = (await call('usage:limits'))[B.activeAccount]; const w = (k) => l?.windows?.find(k); const f = w((x) => x.label.startsWith('Current')), wk = w((x) => x.label === 'This week · all models');
    const el = $('#usageLine'); if (!el || !l?.ok || !l.available) return; el.hidden = false;
    el.innerHTML = `<span>5-hour <b class="${f?.pct >= 90 ? 'bad' : f?.pct >= 70 ? 'warn' : ''}">${f ? Math.round(f.pct) + '%' : '–'}</b></span><span>Week <b class="${wk?.pct >= 90 ? 'bad' : wk?.pct >= 70 ? 'warn' : ''}">${wk ? Math.round(wk.pct) + '%' : '–'}</b></span>`; } catch {} };
  usageLine(); setInterval(usageLine, 5 * 60000);
})();

// ---------- plain-language summary of this chat ----------
const sum = { sid: null, data: null };
async function initSum(c) {
  // only runs when you tap ✦
  $('#sumBox').hidden = true; sum.sid = c.sessionId || null; sum.data = null;
  $('#cSum').hidden = B.settings?.summary === 'off' || !sum.sid;
}
async function makeSum(c, fresh = false) {
  const sid = c.sessionId; $('#sumBox').hidden = false;
  const b = $('#sumBody'); b.className = 'sum-body loading'; b.innerHTML = '<p>Reading Claude\'s last reply and putting it in plain words…</p>';
  $('#sumMeta').textContent = 'writing…';
  try { const r = await call('chat:summary', { sessionId: sid, title: c.title, lang: B.settings?.dailyLang || 'en', fresh }); if (sum.sid === sid) { sum.data = r; showSum(r, r.count); } }
  catch (e) { if (sum.sid === sid) { b.className = 'sum-body'; b.innerHTML = `<p class="err">${esc(e.message || e)}</p>`; $('#sumMeta').textContent = ''; } }
}
function showSum(r, total) {
  $('#sumBox').hidden = false; const b = $('#sumBody'); b.className = 'sum-body'; b.innerHTML = md(r.text);
  const extra = (total ?? r.count) - r.count, mins = Math.round((Date.now() - r.at) / 60000);
  $('#sumMeta').textContent = (r.earlier ? 'previous reply · ' : '') + (mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} d ago`) + (extra > 0 ? ` · ${extra} new since` : '');
}
$('#cSum').onclick = () => { const c = cardById(openId); if (!c) return; if (!$('#sumBox').hidden) { $('#sumBox').hidden = true; return; } makeSum(c); };
$('#sumRefresh').onclick = () => { const c = cardById(openId); if (c) makeSum(c, true); };

// ---------- out of limit: offer the other account ----------
const limitSeen = new Set();
async function onLimit(d) {
  const key = d.accountId + '|' + (d.resetsAt || Math.floor(Date.now() / 600000));
  if (limitSeen.has(key)) return; limitSeen.add(key);
  const other = (B.accounts || []).find((a) => a.id !== d.accountId);
  const when = d.resetsAt ? new Date(d.resetsAt * (d.resetsAt < 1e12 ? 1000 : 1)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
  const r = d.note?.match(/resets [^·"\\]+/i)?.[0]?.trim();
  const msg = `${d.accountName} is out of usage${when ? ` until ${when}` : r ? ` (${r})` : ''}.`;
  if (!other) { alert(msg + ' Add another Claude account on your Mac to keep going.'); return; }
  if (!confirm(`${msg}\n\nSwitch to "${other.name}" and let Claude continue?`)) return;
  try { await call('account:switchContinue', { accountId: other.id, cardId: d.cardId, resume: true }); toast(`Switched to ${other.name}. Claude is carrying on.`); }
  catch (e) { toast(e.message || String(e)); }
}

// ---------- read replies aloud (your phone's own voice) ----------
let talkOn = localStorage.getItem('cbTalk') === '1';
const SAY = '<svg viewBox="0 0 16 16"><path d="M2.5 6v4h2.5l3.5 3V3L5 6z"/><path d="M11 5.5a3.5 3.5 0 0 1 0 5"/></svg>';
const plain = (t) => String(t).replace(/```[\s\S]*?```/g, ' (code left out) ').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, 'a link').replace(/^\s*\|.*\|\s*$/gm, '').replace(/[*_#>]+/g, '').replace(/^\s*[-•]\s+/gm, '').replace(/\n{2,}/g, '. ').replace(/\s+/g, ' ').trim();
const german = (t) => (String(t).match(/\b(und|der|die|das|ist|nicht|ich|wir|mit|für|auf|ein|eine|du)\b/gi) || []).length > String(t).split(/\s+/).length * 0.06;
function sayIt(text, btn) {
  speechSynthesis.cancel(); const t = plain(text); if (!t) return;
  const u = new SpeechSynthesisUtterance(t); u.lang = german(t) ? 'de-DE' : 'en-US'; u.rate = 1.05;
  u.onend = u.onerror = () => btn?.classList.remove('on'); btn?.classList.add('on'); speechSynthesis.speak(u);
}
function addSay(el) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'say'; b.setAttribute('aria-label', 'Read aloud'); b.innerHTML = SAY;
  b.onclick = (e) => { e.stopPropagation(); if (b.classList.contains('on')) { speechSynthesis.cancel(); b.classList.remove('on'); } else sayIt(el.dataset.raw || el.innerText, b); };
  el.prepend(b);
}
async function readLast(c) {
  const all = [...document.querySelectorAll('#msgs > *')]; let i = all.length - 1;
  while (i >= 0 && !all[i].classList.contains('user')) i--;
  let text = all.slice(i + 1).filter((x) => x.classList.contains('assistant')).map((x) => x.dataset.raw || x.innerText).join('\n\n');
  if (!text.trim()) return;
  if (text.length > 1200 && c?.sessionId) { try { const r = await call('chat:summary', { sessionId: c.sessionId, title: c.title, lang: german(text) ? 'de' : 'en' }); const p = r.text.split(/\*\*[^*]+\*\*/).map((x) => x.trim()).filter(Boolean); text = p.length >= 3 ? `${p[0]} ${p[p.length - 1]}` : r.text; } catch {} }
  sayIt(text);
}
function drawTalk() { $('#cTalk').classList.toggle('on', talkOn); }
$('#cTalk').onclick = () => {
  talkOn = !talkOn; localStorage.setItem('cbTalk', talkOn ? '1' : '0'); drawTalk();
  if (talkOn) { sayIt('Okay. I will read replies aloud.'); toast('Replies are read aloud. Use your keyboard’s mic to answer.'); } else speechSynthesis.cancel();
};
drawTalk();

// ---------- iPhone widgets ----------
// one tap hands this board's address to the Claude Board widgets app; a tapped widget comes back here with #open=<card>
// the widgets app isn't released yet, so the button stays hidden
// if (/iPhone|iPad/.test(navigator.userAgent)) $('#widgetBtn').hidden = false;
$('#widgetBtn').onclick = () => {
  const link = `${location.origin}/m/#t=${encodeURIComponent(TOKEN || '')}`;
  location.href = 'claudeboard://pair?u=' + encodeURIComponent(link);
  setTimeout(() => { if (!document.hidden) toast('Install the Claude Board widgets app on this iPhone first, then tap this again.'); }, 1600);
};
if (openFromHash) {
  const t0 = Date.now(), iv = setInterval(() => {
    if ((() => { try { return cardById(openFromHash); } catch { return null; } })()) { clearInterval(iv); openChat(openFromHash); }
    else if (Date.now() - t0 > 8000) clearInterval(iv);
  }, 250);
}
}
