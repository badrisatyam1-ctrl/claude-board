{
const api = window.board;
const $ = (s) => document.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => 'c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const base = (p) => (p || '').split('/').filter(Boolean).pop() || 'Home';
const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

const ICON = {
  folder: '<svg class="i" viewBox="0 0 16 16"><path d="M2 4.5h4l1.5 1.5H14v6.5H2z"/></svg>',
  branch: '<svg class="i" viewBox="0 0 16 16"><circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4"/></svg>',
  plus: '<svg class="i" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>',
  dots: '<svg class="i" viewBox="0 0 16 16"><circle cx="3.5" cy="8" r=".9"/><circle cx="8" cy="8" r=".9"/><circle cx="12.5" cy="8" r=".9"/></svg>',
  chev: '<svg class="i chev" viewBox="0 0 16 16"><path d="m6 4 4 4-4 4"/></svg>',
  check: '<svg class="i" viewBox="0 0 16 16"><path d="m3.5 8.5 3 3 6-7"/></svg>',
  file: '<svg class="i" viewBox="0 0 16 16"><path d="M4 2h5l3 3v9H4z M9 2v3h3"/></svg>',
  grid: '<svg class="i" viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/></svg>',
};
function statusIcon(colId) {
  const k = ['todo', 'doing', 'testing', 'done'].includes(colId) ? colId : 'other';
  const svg = {
    todo: '<circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.2 2"/>',
    doing: '<circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7 3.2a3.8 3.8 0 0 1 0 7.6z" fill="currentColor"/>',
    testing: '<circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7 3.2a3.8 3.8 0 1 1-3.8 3.8H7z" fill="currentColor"/>',
    done: '<circle cx="7" cy="7" r="6.2" fill="currentColor"/><path d="m4.5 7.2 1.8 1.8 3.4-3.6" fill="none" stroke="var(--card)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
    other: '<circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  }[k];
  return `<svg class="st ${k}" viewBox="0 0 14 14">${svg}</svg>`;
}
const PRIOS = [['none', 'No priority'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']];
function prioIcon(p) {
  if (p === 'urgent') return '<span class="prio p4" title="Urgent">!</span>';
  const n = { low: 1, medium: 2, high: 3 }[p] || 0;
  return `<span class="prio p${n}" title="${esc(PRIOS.find((x) => x[0] === p)?.[1] || 'No priority')}"><i></i><i></i><i></i></span>`;
}
const ACCENTS = ['#e8461c', '#3f76ff', '#7c5cdb', '#0e9f6e', '#0891b2', '#db2777', '#d97706', '#16181d'];
const PCOLORS = ['#e8461c', '#3f76ff', '#7c5cdb', '#0e9f6e', '#0891b2', '#db2777', '#d97706', '#64748b'];

let B = null;               // board state (projects, cards, accounts, settings)
let sessions = [];
let runs = {};              // cardId -> 'running' | 'waiting'
let openId = null;
let HOME_DIR = '';
let attachments = [];       // [{kind:'image', type, data, url} | {kind:'file', path}]
let streamEl = null, streamText = '';
let view = 'board', repoFilter = null, trayScope = 'project';
let dragging = false, renderQueued = false;
let acctInfo = {};          // accountId -> {loggedIn, email}
const preview = new Map();  // cards opened from the tray but not yet put on the board
const asks = new Map();
const toolEls = new Map();
const expanded = new Set();
let insight = {};           // sessionId -> Claude's open question {text, options, kind}
let gitInfo = {};           // 'cwd|branch' -> {branch, mr, ahead, uncommitted, upstream}
const answered = new Set(); // sessions you just replied to (hide the question until Claude answers)

// ---------- helpers ----------
function toast(t, ms = 3400) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), ms); }
function ago(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'now'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h';
  if (s < 86400 * 30) return Math.floor(s / 86400) + 'd'; return new Date(ts).toLocaleDateString();
}
let saveT = null;
function persist() { clearTimeout(saveT); saveT = setTimeout(() => api.save(B), 60); }
const P = () => B.projects.find((p) => p.id === B.activeProject) || B.projects[0];
const cardById = (id) => B.cards.find((c) => c.id === id) || preview.get(id);
const sessionOf = (id) => sessions.find((s) => s.sessionId === id);
const filterText = () => $('#search').value.trim().toLowerCase();
const account = (id) => B.accounts.find((a) => a.id === id) || B.accounts[0];

function repoOf(cwd, proj = P()) {
  if (!cwd || !proj) return null;
  let best = null;
  for (const r of proj.repos) {
    const hit = cwd === r.path || cwd.startsWith(r.path + '/') || base(cwd).startsWith(r.name + '-') || base(cwd) === r.name;
    if (hit && (!best || r.path.length > best.path.length)) best = r;
  }
  return best;
}
function inProject(cwd, proj) {
  if (!cwd) return false;
  if (proj.root && (cwd === proj.root || cwd.startsWith(proj.root + '/'))) return true;
  return !!repoOf(cwd, proj);
}
// project badge: its picture if it has one, else the coloured key
function pico(p, cls = '') {
  return p.icon ? `<span class="pico img ${cls}" style="background-image:url('${esc(p.icon)}')" aria-hidden="true"></span>`
    : `<span class="pico ${cls}" style="background:${esc(p.color)}">${esc(p.key.slice(0, 3))}</span>`;
}
function newCard(fields) {
  const p = B.projects.find((x) => x.id === fields.projectId) || P();
  p.seq = (p.seq || 0) + 1;
  return { id: uid(), projectId: p.id, key: `${p.key}-${p.seq}`, sessionId: null, title: 'New chat', prompt: '', cwd: p.root || '', col: p.columns[0].id, priority: 'none', createdAt: Date.now(), ...fields };
}
// a preview card becomes a real board card
function adopt(card) {
  if (!preview.has(card.id)) return card;
  preview.delete(card.id);
  const { key, ...rest } = card;
  const real = newCard(rest);
  B.cards.push(real);
  return real;
}

// markdown like Claude Code shows it (escaped first, so only our own tags come out)
// links show a short label and open in the browser; file links open the file; images and screenshots show inline
function shortUrl(u) {
  try {
    const x = new URL(u.replace(/&amp;/g, '&'));
    let rest = x.pathname === '/' ? '' : x.pathname.replace(/\/$/, '');
    if (rest.length > 36) { const parts = rest.split('/').filter(Boolean); rest = '/…/' + (parts.pop() || '').slice(0, 28); }
    if (x.search || x.hash) rest += '…';
    return esc(x.host.replace(/^www\./, '') + rest);
  } catch { return u.length > 48 ? u.slice(0, 47) + '…' : u; }
}
const isWebUrl = (u) => /^https?:\/\//i.test(u);
const looksLikePath = (u) => /^(\/|~\/|\.{1,2}\/|[\w@.-]+\/)[^\s]*$/.test(u) || /^[\w@.-]+\.\w{1,8}(:\d+)?$/.test(u);
function linkHtml(label, target) {
  const t = target.trim();
  if (isWebUrl(t)) return `<a href="${t}" data-ext="1" title="${t}">${label === t ? shortUrl(t) : label}</a>`;
  if (looksLikePath(t.replace(/&amp;/g, '&'))) return `<a href="#" data-file="${t}" title="${t}">${label}</a>`;
  return label;
}
function imgHtml(alt, src) {
  const t = src.trim();
  if (isWebUrl(t) || t.startsWith('data:image/')) return `<img class="md-img" src="${t}" alt="${alt}" loading="lazy">`;
  if (looksLikePath(t.replace(/&amp;/g, '&'))) return `<img class="md-img" data-local="${t}" alt="${alt}">`;
  return alt;
}
function md(src) {
  const blocks = [];
  let s = String(src ?? '').replace(/```([\w+#.-]*)[^\n]*\n?([\s\S]*?)(```|$)/g, (_, lang, code) => { blocks.push({ lang, code: code.replace(/\n$/, '') }); return `\u0000${blocks.length - 1}\u0000`; });
  s = esc(s);
  const inline = (t) => {
    const keep = []; const put = (h) => { keep.push(h); return `\u0001${keep.length - 1}\u0001`; };
    t = t.replace(/`([^`]+)`/g, (_, c) => {
      const raw = c.replace(/&amp;/g, '&');
      if (isWebUrl(c)) return put(`<a href="${c}" data-ext="1" title="${c}"><code>${shortUrl(c)}</code></a>`);
      if (/^(\/|~\/)[^\s]+$/.test(raw) || /^[\w@.-]+(\/[\w@.-]+)+(:\d+)?$/.test(raw)) return put(`<a href="#" data-file="${c}" title="${c}"><code>${c}</code></a>`);
      return put(`<code>${c}</code>`);
    });
    t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_, a, u) => put(imgHtml(a, u)));
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^)]*&quot;)?\)/g, (_, l, u) => put(linkHtml(l, u)));
    t = t.replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, (_, u) => put(linkHtml(u, u)));
    t = t.replace(/(^|[\s(])(https?:\/\/[^\s<]*[^\s<.,;:!?)'\]])/g, (_, pre, u) => pre + put(linkHtml(u, u)));
    t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/__([^_]+)__/g, '<b>$1</b>')
      .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<i>$2</i>')
      .replace(/~~([^~]+)~~/g, '<s>$1</s>');
    return t.replace(/\u0001(\d+)\u0001/g, (_, i) => keep[+i]);
  };
  const lines = s.split('\n'), out = [];
  let list = null, quote = null;
  const flush = () => {
    if (list) { out.push(`<${list.tag}${list.start > 1 ? ` start="${list.start}"` : ''}>${list.items.map((x) => `<li>${x}</li>`).join('')}</${list.tag}>`); list = null; }
    if (quote) { out.push(`<blockquote>${quote.map((q) => `<p>${inline(q)}</p>`).join('')}</blockquote>`); quote = null; }
  };
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\u0000\d+\u0000$/.test(line.trim())) { flush(); out.push(line.trim()); continue; }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] || '')) {
      flush();
      const head = cells(line), rows = []; i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(cells(lines[i++]));
      i--;
      out.push(`<div class="md-table"><table><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const ul = line.match(/^\s*[-*+]\s+(.*)/), ol = line.match(/^\s*(\d+)[.)]\s+(.*)/), h = line.match(/^(#{1,6})\s+(.*)/), q = line.match(/^&gt;\s?(.*)/);
    if (ul || ol) {
      const tag = ul ? 'ul' : 'ol';
      if (list && list.tag !== tag && !/^\s{2,}/.test(line)) flush();
      if (quote) flush();
      list ||= { tag, items: [], start: ol ? +ol[1] : 1 };
      const body = inline(ul ? ul[1] : ol[2]);
      if (/^\s{2,}/.test(line) && list.items.length) list.items[list.items.length - 1] += `<div class="sub">${ol ? ol[1] + '. ' : '• '}${body}</div>`;
      else list.items.push(body.replace(/^\[ \]\s*/, '☐ ').replace(/^\[x\]\s*/i, '☑ '));
      continue;
    }
    if (q) { if (list) flush(); (quote ||= []).push(q[1]); continue; }
    if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1] += ' ' + inline(line.trim()); continue; }
    flush();
    if (h) out.push(`<h${Math.min(h[1].length + 2, 6)}>${inline(h[2])}</h${Math.min(h[1].length + 2, 6)}>`);
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) out.push('<hr>');
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  flush();
  return out.join('').replace(/\u0000(\d+)\u0000/g, (_, i) => {
    const b = blocks[+i];
    return `<div class="code-block">${b.lang ? `<span class="code-lang">${esc(b.lang)}</span>` : ''}<button class="code-copy" type="button" title="Copy">Copy</button><pre><code>${esc(b.code)}</code></pre></div>`;
  });
}
// local pictures in a message are read through the main process (the page itself can't open files)
const localImgCache = new Map();
function hydrateImages(root) {
  for (const im of root.querySelectorAll('img[data-local]:not([src])')) {
    const raw = im.dataset.local.replace(/&amp;/g, '&');
    const full = raw.startsWith('/') || raw.startsWith('~') ? raw : (cardById(openId)?.cwd || '') + '/' + raw.replace(/^\.\//, '');
    if (localImgCache.has(full)) { im.src = localImgCache.get(full); continue; }
    api.readImage(full).then((url) => { if (url) { localImgCache.set(full, url); im.src = url; } else im.replaceWith(Object.assign(document.createElement('span'), { className: 'note', textContent: `[image not found: ${raw}]` })); }).catch(() => {});
  }
}

// ---------- appearance ----------
function applyAppearance() {
  const s = B.settings, root = document.documentElement;
  root.dataset.theme = s.theme; root.dataset.density = s.density;
  root.style.setProperty('--accent', s.accent);
  root.style.setProperty('--accent-ink', s.accent === '#16181d' ? '#fff' : '#fff');
  api.setTheme(s.theme);
  applyWidths();
}
function applyWidths() {
  const w = B.settings.widths || {}, root = document.documentElement;
  for (const k of ['nav', 'tray', 'peek']) if (w[k]) root.style.setProperty(`--${k}-w`, w[k] + 'px'); else root.style.removeProperty(`--${k}-w`);
}
// drag the edge of a side panel to make it wider or narrower; double-click to reset
const LIMITS = { nav: [170, 440], tray: [190, 560], peek: [360, () => innerWidth * 0.75] };
$$('.resizer').forEach((r) => {
  const k = r.dataset.panel;
  r.onpointerdown = (e) => {
    e.preventDefault(); r.setPointerCapture(e.pointerId);
    const startW = r.parentElement.getBoundingClientRect().width, x0 = e.clientX;
    r.classList.add('active'); document.body.classList.add('resizing');
    r.onpointermove = (ev) => {
      const dx = k === 'peek' ? x0 - ev.clientX : ev.clientX - x0, [min, max] = LIMITS[k];
      const w = Math.round(Math.max(min, Math.min(typeof max === 'function' ? max() : max, startW + dx)));
      (B.settings.widths ||= {})[k] = w; applyWidths();
    };
    r.onpointerup = r.onpointercancel = () => { r.onpointermove = null; r.classList.remove('active'); document.body.classList.remove('resizing'); persist(); };
  };
  r.ondblclick = () => { if (B.settings.widths) delete B.settings.widths[k]; applyWidths(); persist(); };
});


// ---------- rendering ----------
function render() {
  if (dragging) { renderQueued = true; return; }
  renderNav(); renderHeader(); renderFilters();
  if (view === 'board') renderBoard(); else if (view === 'list') renderList(); else renderDevices();
  if (view !== 'devices') stopDevices();
  renderTray();
}

function renderNav() {
  const acc = account(B.activeAccount), info = acctInfo[acc.id];
  $('#acctAvatar').textContent = (acc.name || 'C')[0].toUpperCase();
  $('#acctName').textContent = acc.name;
  $('#acctMail').textContent = info ? (info.loggedIn ? info.email || 'Signed in' : 'Not signed in') : 'Checking…';
  const el = $('#projectList'); el.innerHTML = '';
  for (const p of B.projects) {
    const n = B.cards.filter((c) => c.projectId === p.id).length;
    const g = document.createElement('div'); g.className = 'proj' + (expanded.has(p.id) ? ' open' : '');
    g.innerHTML = `<button class="nav-item${p.id === B.activeProject && !repoFilter ? ' on' : ''}">${ICON.chev}${pico(p)}<span>${esc(p.name)}</span><span class="count">${n}</span></button>`;
    const btn = g.firstElementChild;
    btn.onclick = (e) => {
      if (e.target.closest('.chev')) { expanded.has(p.id) ? expanded.delete(p.id) : expanded.add(p.id); return renderNav(); }
      expanded.add(p.id); switchProject(p.id, null);
    };
    btn.oncontextmenu = (e) => menu(e, [{ label: 'Edit project…', run: () => openProject(p) }, { label: 'Open main folder', run: () => api.openFolder(p.root) }]);
    if (expanded.has(p.id) && p.repos.length) {
      const r = document.createElement('div'); r.className = 'repos';
      for (const repo of p.repos) {
        const k = B.cards.filter((c) => c.projectId === p.id && repoOf(c.cwd, p)?.path === repo.path).length;
        const b = document.createElement('button');
        b.className = 'nav-item' + (p.id === B.activeProject && repoFilter === repo.path ? ' on' : '');
        b.innerHTML = `${ICON.folder}<span>${esc(repo.name)}</span>${k ? `<span class="count">${k}</span>` : ''}`;
        b.onclick = () => switchProject(p.id, repo.path);
        b.oncontextmenu = (e) => menu(e, [{ label: 'Open in Finder', run: () => api.openFolder(repo.path) }, { label: 'New chat in ' + repo.name, run: () => { switchProject(p.id, repo.path); openNew(); } }]);
        r.append(b);
      }
      g.append(r);
    }
    el.append(g);
  }
}
function switchProject(pid, repo) {
  if (B.activeProject !== pid) { B.activeProject = pid; closeChat(); persist(); }
  repoFilter = repo; render();
}
function renderHeader() {
  const p = P();
  $('#crumbIcon').outerHTML = pico(p).replace('<span class="pico', '<span id="crumbIcon" class="pico');
  $('#crumbProject').textContent = p.name;
  $('#crumbRepo').textContent = repoFilter ? base(repoFilter) : 'All repositories';
  $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.view === view));
  $('#board').hidden = view !== 'board'; $('#list').hidden = view !== 'list'; $('#devices').hidden = view !== 'devices';
  $('#repoFilters').hidden = view === 'devices';
  $('#tray').hidden = !B.settings.chatsTray; $('#toggleTray').classList.toggle('on', B.settings.chatsTray);
}
function renderFilters() {
  const p = P(), el = $('#repoFilters'); el.innerHTML = '';
  if (p.repos.length < 2) return;
  const used = new Set(B.cards.filter((c) => c.projectId === p.id).map((c) => repoOf(c.cwd, p)?.path).filter(Boolean));
  const chip = (label, val) => { const b = document.createElement('button'); b.className = 'fchip' + (repoFilter === val ? ' on' : ''); b.textContent = label; b.onclick = () => { repoFilter = repoFilter === val && val ? null : val; render(); }; el.append(b); };
  chip('All', null);
  for (const r of p.repos) if (used.has(r.path) || repoFilter === r.path) chip(r.name, r.path);
}
function visibleCards() {
  const p = P(), q = filterText();
  return B.cards.filter((c) => c.projectId === p.id
    && (!repoFilter || repoOf(c.cwd, p)?.path === repoFilter)
    && (!q || `${c.key} ${c.title} ${c.prompt || ''} ${c.cwd}`.toLowerCase().includes(q)));
}

function renderBoard() {
  const p = P(), cards = visibleCards();
  const el = $('#board'); el.innerHTML = '';
  for (const col of p.columns) {
    const mine = cards.filter((c) => c.col === col.id);
    const c = document.createElement('section');
    c.className = 'col'; c.dataset.col = col.id;
    c.innerHTML = `<div class="col-head">${statusIcon(col.id)}<span class="col-name">${esc(col.name)}</span><span class="count">${mine.length}</span>
      <button class="icon-btn add" title="New chat here" aria-label="New chat here">${ICON.plus}</button><button class="icon-btn menu-btn" aria-label="Column options">${ICON.dots}</button></div>
      <div class="cards"></div><button class="add-card">${ICON.plus}New chat</button>`;
    const list = c.querySelector('.cards');
    if (!mine.length) list.innerHTML = `<div class="empty">Drop chats here</div>`;
    for (const card of mine) list.append(cardEl(card));
    c.querySelector('.add-card').onclick = c.querySelector('.add').onclick = () => openNew(col.id);
    c.querySelector('.menu-btn').onclick = (e) => colMenu(e, col);
    const name = c.querySelector('.col-name');
    name.ondblclick = () => editInline(name, (v) => { if (v) col.name = v; persist(); render(); });
    dropZone(c, col.id);
    el.append(c);
  }
  const add = document.createElement('button');
  add.className = 'add-col'; add.textContent = '+ Add column';
  add.onclick = () => { p.columns.push({ id: 'col_' + Date.now().toString(36), name: 'New column' }); persist(); render(); };
  el.append(add);
}

const busyElsewhere = new Set();
function liveChip(card) {
  const st = runs[card.id];
  if (!st && busyElsewhere.has(card.id)) return '<span class="chip live elsewhere" title="Claude is working on this chat in Claude Code (desktop app or terminal)"><span class="pip"></span>In Claude Code</span>';
  if (st === 'waiting') return '<span class="chip hot">Needs you</span>';
  if (st) return '<span class="chip live"><span class="pip"></span>Working</span>';
  return '';
}
function cardEl(card) {
  const s = sessionOf(card.sessionId), repo = repoOf(card.cwd, B.projects.find((x) => x.id === card.projectId));
  const d = document.createElement('article');
  d.className = 'card' + (card.id === openId ? ' open' : '');
  d.draggable = true; d.dataset.id = card.id;
  const branch = s?.branch && s.branch !== 'HEAD' ? `<span class="chip" title="${esc(s.branch)}">${ICON.branch}${esc(s.branch)}</span>` : '';
  const start = !card.sessionId && card.prompt && !runs[card.id] ? '<button class="btn start">Start</button>' : '';
  d.innerHTML = `<div class="top"><span class="key">${esc(card.key)}</span>${browserCards.has(card.id) ? '<span class="chip badge-web" title="Claude has a web page open · click to see it">◍ Browser</span>' : ''}${gitBadges(card)}<span class="spacer"></span>${prioIcon(card.priority)}</div>
    <div class="title">${esc(card.title)}</div>
    <div class="meta">${liveChip(card)}<span class="chip" title="${esc(card.cwd)}">${ICON.folder}${esc(repo?.name || base(card.cwd))}</span>${branch}
    ${card.schedule?.every ? `<span class="chip sched" title="Repeats · next ${esc(new Date(card.schedule.next || 0).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}">⟳ ${esc(schedLabel(card.schedule))}</span>` : ''}${ticketOf(card) ? `<span class="chip ticket" title="${esc(toolName(ticketOf(card).provider))} ticket ${esc(ticketOf(card).ident)}">✈ ${esc(ticketOf(card).ident)}</span>` : ''}
    <span class="when">${ago(card.lastActivity || s?.lastModified || card.createdAt)}</span></div>${start}`;
  const qb = questionBox(card); if (qb) { d.append(qb); d.classList.add('asking'); if (qb.classList.contains('live')) d.classList.add('live'); }
  d.querySelector('.badge-web')?.addEventListener('click', (e) => { e.stopPropagation(); showBrowser(card.id); });
  d.querySelectorAll('.badge-git[data-url]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); api.openExternal(b.dataset.url); }));
  d.onclick = (e) => { if (e.target.closest('.start, .qbox, .badge-git.link, .badge-web')) return; openChat(card.id); };
  const st = d.querySelector('.start'); if (st) st.onclick = () => startCard(card);
  d.oncontextmenu = (e) => cardMenu(e, card);
  d.ondragstart = (e) => { dragging = true; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/card', card.id); requestAnimationFrame(() => d.classList.add('dragging')); };
  d.ondragend = endDrag;
  return d;
}
function endDrag() {
  dragging = false;
  $$('.dragging').forEach((x) => x.classList.remove('dragging'));
  $$('.drop').forEach((x) => x.classList.remove('drop'));
  $$('.drop-before').forEach((x) => x.classList.remove('drop-before'));
  if (renderQueued) { renderQueued = false; render(); }
}

function dropZone(colEl, colId, rowsSel = '.card') {
  const ok = (e) => [...e.dataTransfer.types].some((t) => t === 'text/card' || t === 'text/session');
  colEl.ondragover = (e) => {
    if (!ok(e)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    colEl.classList.add('drop');
    $$('.drop-before').forEach((x) => x.classList.remove('drop-before'));
    e.target.closest(rowsSel)?.classList.add('drop-before');
  };
  colEl.ondragleave = (e) => { if (!colEl.contains(e.relatedTarget)) { colEl.classList.remove('drop'); $$('.drop-before', colEl).forEach((x) => x.classList.remove('drop-before')); } };
  colEl.ondrop = (e) => {
    if (!ok(e)) return;
    e.preventDefault();
    const beforeId = e.target.closest(rowsSel)?.dataset.id;
    const cid = e.dataTransfer.getData('text/card'), sid = e.dataTransfer.getData('text/session');
    dropInto(colId, cid, sid, beforeId);
    endDrag();
  };
}
function dropInto(colId, cid, sid, beforeId) {
  let card = null;
  if (cid) card = cardById(cid);
  else if (sid) {
    card = B.cards.find((c) => c.sessionId === sid) || [...preview.values()].find((c) => c.sessionId === sid);
    if (!card) { const s = sessionOf(sid); card = newCard({ sessionId: sid, title: s?.title || 'Chat', cwd: s?.cwd || '', col: colId, lastActivity: s?.lastModified }); B.cards.push(card); }
  }
  if (!card) return;
  card = adopt(card);
  const wasCol = card.col;
  card.col = colId; card.projectId = P().id;
  B.cards.splice(B.cards.indexOf(card), 1);
  const at = beforeId && beforeId !== card.id ? B.cards.findIndex((c) => c.id === beforeId) : -1;
  if (at >= 0) B.cards.splice(at, 0, card); else B.cards.push(card);
  persist();
  if (openId === card.id) $('#chatCol').value = colId;
  renderQueued = true;
  if (colId === 'doing' && wasCol !== 'doing' && !card.sessionId && card.prompt && !runs[card.id]) startCard(card);
}

function renderList() {
  const p = P(), cards = visibleCards(), el = $('#list'); el.innerHTML = '';
  for (const col of p.columns) {
    const mine = cards.filter((c) => c.col === col.id);
    const g = document.createElement('div'); g.className = 'lgroup';
    g.innerHTML = `<div class="lgroup-head">${statusIcon(col.id)}${esc(col.name)}<span class="count">${mine.length}</span></div><div class="lrows"></div>`;
    const rows = g.querySelector('.lrows');
    if (!mine.length) rows.innerHTML = '<div class="lempty">No chats</div>';
    for (const card of mine) {
      const s = sessionOf(card.sessionId), repo = repoOf(card.cwd, p);
      const r = document.createElement('div'); r.className = 'lrow' + (card.id === openId ? ' open' : ''); r.draggable = true; r.dataset.id = card.id;
      r.innerHTML = `<span class="key">${esc(card.key)}</span><span class="title">${esc(card.title)}${liveChip(card)}${gitBadges(card)}</span>
        <span><span class="chip">${ICON.folder}${esc(repo?.name || base(card.cwd))}</span></span>
        <span>${s?.branch && s.branch !== 'HEAD' ? `<span class="chip">${ICON.branch}${esc(s.branch)}</span>` : ''}</span>${prioIcon(card.priority)}<span class="when">${ago(card.lastActivity || s?.lastModified || card.createdAt)}</span>`;
      r.onclick = () => openChat(card.id);
      r.oncontextmenu = (e) => cardMenu(e, card);
      r.ondragstart = (e) => { dragging = true; e.dataTransfer.setData('text/card', card.id); };
      r.ondragend = endDrag;
      rows.append(r);
    }
    dropZone(g, col.id, '.lrow');
    el.append(g);
  }
}

function editInline(el, done) {
  el.contentEditable = 'true'; el.focus();
  document.getSelection().selectAllChildren(el);
  const finish = (save) => { el.contentEditable = 'false'; el.onkeydown = el.onblur = null; done(save ? el.textContent.trim() : null); };
  el.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } if (e.key === 'Escape') finish(false); };
  el.onblur = () => finish(true);
}

function menu(e, items, at) {
  e.preventDefault(); e.stopPropagation();
  $('.menu')?.remove();
  const m = document.createElement('div'); m.className = 'menu';
  for (const it of items) {
    if (it === '-') { m.append(document.createElement('hr')); continue; }
    const b = document.createElement('button'); b.innerHTML = it.html || esc(it.label); if (it.danger) b.className = 'del';
    b.onclick = () => { m.remove(); it.run(); }; m.append(b);
  }
  document.body.append(m);
  const r = m.getBoundingClientRect(), x = at?.x ?? e.clientX, y = at?.y ?? e.clientY;
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  setTimeout(() => addEventListener('click', () => m.remove(), { once: true }));
}
function colMenu(e, col) {
  const p = P();
  menu(e, [
    { label: 'Rename', run: () => editInline($(`.col[data-col="${col.id}"] .col-name`), (v) => { if (v) col.name = v; persist(); render(); }) },
    { label: 'Move left', run: () => { const i = p.columns.indexOf(col); if (i > 0) { p.columns.splice(i, 1); p.columns.splice(i - 1, 0, col); persist(); render(); } } },
    { label: 'Move right', run: () => { const i = p.columns.indexOf(col); if (i < p.columns.length - 1) { p.columns.splice(i, 1); p.columns.splice(i + 1, 0, col); persist(); render(); } } },
    '-',
    { label: 'Delete column', danger: true, run: () => {
      if (p.columns.length < 2) return toast('Keep at least one column.');
      const left = p.columns.find((c) => c.id !== col.id);
      B.cards.forEach((c) => { if (c.projectId === p.id && c.col === col.id) c.col = left.id; });
      p.columns = p.columns.filter((c) => c !== col); persist(); render();
      toast(`Column deleted. Its cards moved to ${left.name}.`);
    } },
  ]);
}
function cardMenu(e, card) {
  const p = B.projects.find((x) => x.id === card.projectId) || P();
  menu(e, [
    { label: 'Open chat', run: () => openChat(card.id) },
    { label: card.schedule?.every ? `Repeat: ${schedLabel(card.schedule)}…` : 'Repeat on a schedule…', run: () => openSchedule(card) },
    ...(card.sessionId ? [{ label: 'Review changes…', run: () => openChanges(card) }] : []),
    ...(ticketOf(card) ? [{ label: `Post result to ${toolName(ticketOf(card).provider)} (${ticketOf(card).ident})…`, run: () => openPlanePost(card) }, { label: `Open ${ticketOf(card).ident} in ${toolName(ticketOf(card).provider)}`, run: () => api.openExternal(ticketOf(card).link) }] : []),
    '-',
    ...p.columns.filter((c) => c.id !== card.col).map((c) => ({ html: `${statusIcon(c.id)} Move to ${esc(c.name)}`, run: () => { card.col = c.id; persist(); render(); } })),
    '-',
    ...B.projects.filter((x) => x.id !== card.projectId).map((x) => ({ html: `<span class="pico" style="background:${esc(x.color)}">${esc(x.key.slice(0, 3))}</span> Move to project ${esc(x.name)}`, run: () => { card.projectId = x.id; card.col = x.columns[0].id; persist(); render(); toast(`Moved to ${x.name}.`); } })),
    { label: 'Open folder in Finder', run: () => api.openFolder(card.cwd) },
    { label: 'Remove from board', danger: true, run: () => { B.cards = B.cards.filter((c) => c !== card); if (openId === card.id) closeChat(); persist(); render(); toast('Removed from the board. The chat itself is kept.'); } },
  ]);
}

// ---------- chats tray ----------
function renderTray() {
  if (!B.settings.chatsTray) return;
  const q = filterText(), p = P();
  const onBoard = new Set(B.cards.map((c) => c.sessionId).filter(Boolean));
  const list = sessions.filter((s) => !onBoard.has(s.sessionId)
    && (trayScope === 'all' || (inProject(s.cwd, p) && (!repoFilter || repoOf(s.cwd, p)?.path === repoFilter)))
    && (!q || `${s.title} ${s.firstPrompt} ${s.cwd} ${s.branch}`.toLowerCase().includes(q)));
  $('#trayCount').textContent = list.length;
  $$('#trayScope button').forEach((b) => b.classList.toggle('on', b.dataset.scope === trayScope));
  const groups = new Map();
  for (const s of list) { const r = trayScope === 'project' ? repoOf(s.cwd, p)?.name || base(s.cwd) : base(s.cwd); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(s); }
  const el = $('#sessionList'); el.innerHTML = '';
  for (const [name, items] of [...groups].sort((a, b) => b[1][0].lastModified - a[1][0].lastModified)) {
    const g = document.createElement('div');
    g.innerHTML = `<div class="group-label">${ICON.folder}${esc(name)} · ${items.length}</div>`;
    const limit = q ? 200 : (g.dataset.all ? 1e9 : 25);
    const draw = (n) => {
      $$('.sess, .more', g).forEach((x) => x.remove());
      for (const s of items.slice(0, n)) {
        const it = document.createElement('div');
        it.className = 'sess' + (preview.get(openId)?.sessionId === s.sessionId ? ' active' : ''); it.draggable = true;
        it.innerHTML = `<span class="t">${esc(s.title)}</span><span class="s">${ago(s.lastModified)}${s.branch && s.branch !== 'HEAD' ? ' · ' + esc(s.branch) : ''}</span>`;
        it.ondragstart = (e) => { dragging = true; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/session', s.sessionId); };
        it.ondragend = endDrag;
        it.onclick = () => openSessionPreview(s);
        g.append(it);
      }
      if (items.length > n) { const m = document.createElement('button'); m.className = 'more'; m.textContent = `Show ${items.length - n} more`; m.onclick = () => draw(1e9); g.append(m); }
    };
    draw(limit);
    el.append(g);
  }
  if (!list.length) el.innerHTML = `<div class="empty" style="margin:8px">${q ? 'No chats match.' : trayScope === 'project' ? 'No other chats in this project. Try "All".' : 'Every chat is on the board.'}</div>`;
}
function openSessionPreview(s) {
  for (const [id] of preview) if (id !== openId) preview.delete(id);
  const p = P();
  const card = { id: uid(), projectId: p.id, key: 'Not on board', sessionId: s.sessionId, title: s.title, cwd: s.cwd, col: p.columns[0].id, priority: 'none', createdAt: Date.now(), lastActivity: s.lastModified };
  preview.set(card.id, card);
  openChat(card.id);
}

// ---------- chat panel ----------
function fillSelects() {
  const p = P();
  const cols = p.columns.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  $('#chatCol').innerHTML = cols;
  const prios = PRIOS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  $('#chatPrio').innerHTML = prios;
}
function repoOptions(selected) {
  const p = P();
  const opts = p.repos.map((r) => `<option value="${esc(r.path)}">${esc(r.name)}</option>`);
  if (p.root) opts.unshift(`<option value="${esc(p.root)}">${esc(base(p.root))} (main folder)</option>`);
  if (selected && !p.repos.some((r) => r.path === selected) && selected !== p.root) opts.unshift(`<option value="${esc(selected)}">${esc(base(selected))}</option>`);
  if (!selected) opts.unshift('<option value="">Home folder</option>');
  opts.push('<option value="__pick">Other folder…</option>');
  return opts.join('');
}

async function openChat(cardId) {
  if (rec) cancelRec('');
  const card = cardById(cardId); if (!card) return;
  if (openId && openId !== cardId) dropDraft(openId);
  for (const [id] of preview) if (id !== cardId) preview.delete(id);
  api.watchChat(preview.has(cardId) ? { cardId, sessionId: card.sessionId } : {}).catch(() => {});
  setTimeout(drawBusy, 0);
  openId = cardId; streamEl = null; streamText = ''; toolEls.clear();
  attachments = []; renderAttachments();
  $('#chat').hidden = false;
  fillPeek(card);
  render();
  const box = $('#messages'); box.innerHTML = '<div class="sysline">Loading conversation…</div>';
  let history = [];
  if (card.sessionId) { try { history = await api.messages(card.sessionId); } catch { history = []; } }
  if (openId !== cardId) return;
  box.innerHTML = '';
  if (!history.length) box.innerHTML = card.prompt && !card.sessionId
    ? `<div class="sysline">Not started yet. Press Send to start with this task:</div><div class="msg user">${esc(card.prompt)}</div>`
    : card.draft ? `<div class="new-chat-hint"><b>New chat in ${esc((B.projects.find((x) => x.id === card.projectId) || P()).name)}</b><span>Choose the repository above if needed, then tell Claude what to do. The chat gets its name from Claude after the first reply.</span></div>`
    : '<div class="sysline">No messages yet. Say hello.</div>';
  for (const m of history) renderMessage(m);
  for (const [id, a] of asks) if (a.cardId === cardId) renderAsk(id, a);
  if (runs[cardId]) showTyping();
  updateComposer(); drawQuick(card); fillBrowserBtn(); initSummary(card); refreshChanges(card);
  box.scrollTop = box.scrollHeight;
  if (card.draft) $('#input').focus();
  $('#input').focus();
}
function fillPeek(card) {
  const s = sessionOf(card.sessionId);
  fillSelects();
  $('#chatKey').textContent = card.key;
  const acc = card.accountId ? account(card.accountId) : null;
  $('#chatAcct').innerHTML = acc ? `· last answered by <span class="avatar sm">${esc(acc.name[0].toUpperCase())}</span>${esc(acc.name)}` : '';
  $('#chatTitle').textContent = card.title;
  $('#chatCol').value = card.col;
  $('#chatPrio').value = card.priority || 'none';
  $('#chatRepo').innerHTML = repoOptions(card.cwd);
  $('#chatRepo').value = repoOf(card.cwd)?.path || card.cwd;
  $('#chatRepo').disabled = !!card.sessionId;
  $('#chatRepo').title = card.sessionId ? 'A started chat stays in its folder.' : '';
  $('#chatMode').value = card.mode || B.settings.mode;
  $('#chatModel').value = card.model || '';
  $('#chatBranch').innerHTML = [
    `<span class="chip" title="${esc(card.cwd)}">${ICON.folder}${esc(card.cwd ? card.cwd.replace(/^\/Users\/[^/]+/, '~') : 'Home')}</span>`,
    s?.branch && s.branch !== 'HEAD' ? `<span class="chip">${ICON.branch}${esc(s.branch)}</span>` : '',
  ].join('');
}
function closeChat() {
  if (rec) cancelRec('');
  if (openId) { preview.delete(openId); dropDraft(openId); }
  api.watchChat({}).catch(() => {}); $('#busyNote')?.remove();
  openId = null; sumState.sid = null; $('#chat').hidden = true; render();
}
function updateComposer() { const r = !!runs[openId]; $('#stop').hidden = !r; $('#sendBtn').disabled = r; }
const nearBottom = () => { const b = $('#messages'); return b.scrollHeight - b.scrollTop - b.clientHeight < 140; };
function append(node) { const stick = nearBottom(); $('#messages').append(node); if (stick) $('#messages').scrollTop = 1e9; }
function textOfContent(content) { return typeof content === 'string' ? content : (content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n'); }
function isNoise(t) { return !t || /^\s*<(system-reminder|command-|local-command|bash-|task-notification|user-prompt)/.test(t) || t.startsWith('Caveat:'); }
function toolSummary(name, input = {}) {
  const cwd = cardById(openId)?.cwd || '';
  const short = (p) => { p = String(p); if (cwd && p.startsWith(cwd + '/')) return p.slice(cwd.length + 1); return p.replace(/^\/Users\/[^/]+/, '~'); };
  let v = input.file_path || input.notebook_path ? short(input.file_path || input.notebook_path)
    : input.url ? shortUrl(String(input.url)).replace(/&amp;/g, '&')
    : input.command || (input.path ? short(input.path) : '') || input.pattern || input.query || input.description || input.prompt || '';
  v = String(v).split('\n')[0];
  return v.length > 110 ? v.slice(0, 109) + '…' : v;
}
const toolLabel = (n) => n.startsWith('mcp__') ? n.split('__').slice(2).join(' ').replace(/^browser_/, 'Browser ').replace(/_/g, ' ') : n;
function renderMessage(m) {
  const msg = m.message || {};
  if (m.type === 'user') {
    const content = msg.content;
    if (Array.isArray(content)) for (const b of content) if (b.type === 'tool_result') {
      const det = toolEls.get(b.tool_use_id);
      const out = typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text || '').join('\n');
      if (det) { const pre = document.createElement('pre'); pre.textContent = (b.is_error ? 'Error: ' : '') + out.slice(0, 6000); det.append(pre); }
      const shots = Array.isArray(b.content) ? b.content.filter((x) => x.type === 'image' && x.source?.data) : [];
      if (shots.length) {
        const row = document.createElement('div'); row.className = 'shots';
        for (const x of shots) { const i = document.createElement('img'); i.className = 'shot'; i.alt = 'Screenshot'; i.src = `data:${x.source.media_type || 'image/png'};base64,${x.source.data}`; row.append(i); }
        if (det) det.after(row); else append(row);
      }
    }
    const text = textOfContent(content);
    const imgs = Array.isArray(content) ? content.filter((b) => b.type === 'image' && b.source?.type === 'base64') : [];
    if (isNoise(text) && !imgs.length) return;
    const d = document.createElement('div'); d.className = 'msg user';
    for (const im of imgs) { const i = document.createElement('img'); i.src = `data:${im.source.media_type};base64,${im.source.data}`; d.append(i); }
    d.append(document.createTextNode(text)); append(d);
  } else if (m.type === 'assistant') {
    for (const b of msg.content || []) {
      if (b.type === 'text' && b.text?.trim()) { const d = document.createElement('div'); d.className = 'msg assistant'; d.innerHTML = md(b.text); d.dataset.raw = b.text; hydrateImages(d); addSay(d); append(d); }
      else if (b.type === 'tool_use') {
        const det = document.createElement('details'); det.className = 'tool';
        det.innerHTML = `<summary><b>${esc(toolLabel(b.name))}</b>${esc(toolSummary(b.name, b.input))}</summary><pre>${esc(JSON.stringify(b.input, null, 2).slice(0, 4000))}</pre>`;
        toolEls.set(b.id, det); append(det);
      }
    }
  }
}
function showTyping() { if (!$('#messages .typing')) { const t = document.createElement('div'); t.className = 'typing'; t.textContent = 'Claude is working…'; append(t); } }
function hideTyping() { $('#messages .typing')?.remove(); }

api.onEvent(({ cardId, m }) => {
  if (cardId !== openId) return;
  if (m.external) { // written in Claude Code (desktop app or terminal)
    hideTyping(); streamEl = null;
    if (m.type === 'user' && textOfContent(m.message.content).trim()) { const n = document.createElement('div'); n.className = 'sysline'; n.textContent = 'From Claude Code'; append(n); }
    renderMessage(m); return;
  }
  if (m.type === 'stream_event') {
    const ev = m.event;
    if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && !m.parent_tool_use_id) {
      if (!streamEl) { hideTyping(); streamEl = document.createElement('div'); streamEl.className = 'msg assistant'; streamText = ''; append(streamEl); }
      streamText += ev.delta.text; streamEl.innerHTML = md(streamText); hydrateImages(streamEl);
      if (nearBottom()) $('#messages').scrollTop = 1e9;
    }
    return;
  }
  if (m.type === 'assistant') {
    if (m.parent_tool_use_id) return;
    if (streamEl) { streamEl.remove(); streamEl = null; streamText = ''; }
    hideTyping(); renderMessage(m); showTyping();
  } else if (m.type === 'user') {
    if (!m.parent_tool_use_id && Array.isArray(m.message?.content) && m.message.content.some((b) => b.type === 'tool_result')) renderMessage(m);
  } else if (m.type === 'result') {
    hideTyping();
    const bad = m.subtype !== 'success' || m.is_error;
    const d = document.createElement('div'); d.className = 'sysline' + (bad ? ' err' : '');
    d.textContent = bad ? `Stopped: ${m.subtype && m.subtype !== 'success' ? m.subtype.replace(/_/g, ' ') : 'error'}` : `Done${m.total_cost_usd ? ` · $${m.total_cost_usd.toFixed(2)}` : ''}${m.duration_ms ? ` · ${Math.round(m.duration_ms / 1000)}s` : ''}`;
    append(d);
  } else if (m.type === 'app_pick') {
    const d = document.createElement('div'); d.className = 'sysline pick'; d.textContent = `Auto picked ${m.model} · ${m.effort} effort (${m.why})`; append(d);
  } else if (m.type === 'app_note') {
    const d = document.createElement('div'); d.className = 'sysline'; d.textContent = m.message; append(d);
  } else if (m.type === 'app_error') {
    hideTyping(); const d = document.createElement('div'); d.className = 'sysline err'; d.textContent = m.message;
    if (m.action === 'updateClaude') {
      const b = document.createElement('button'); b.className = 'btn accent'; b.style.marginLeft = '8px'; b.textContent = 'Update Claude Code';
      b.onclick = async () => {
        b.disabled = true; b.textContent = 'Updating…';
        const r = await api.updateClaude();
        b.textContent = r.ok ? `Updated to ${r.version}` : 'Update failed';
        toast(r.ok ? `Claude Code ${r.version} is ready. Send your message again.` : `Could not update: ${r.error || r.log || 'unknown error'}`);
      };
      d.append(b);
    }
    append(d);
  }
});
api.onRunState(({ cardId, state }) => {
  if (state === 'idle') delete runs[cardId]; else runs[cardId] = state;
  if (cardId === openId) { updateComposer(); if (!runs[cardId]) hideTyping(); }
  render(); updateBadge();
  if (state === 'idle') { loadSessions(true); const c = cardById(cardId); if (c) { if (c.sessionId) answered.delete(c.sessionId); setTimeout(() => refreshInsight(), 800); refreshGit([c], true); } }
});
// changes made by the background process arrive as small patches, so nothing you just moved is overwritten
api.onCardPatch(({ id, patch }) => {
  const c = cardById(id); if (!c) return;
  Object.assign(c, patch);
  if (id === openId) fillPeek(c);
  render();
});
function updateBadge() { const n = Object.values(runs).filter((s) => s === 'waiting').length; document.title = n ? `(${n}) Claude Board` : 'Claude Board'; }

api.onPerm((p) => {
  asks.set(p.id, p);
  render();
  if (p.cardId === openId) renderAsk(p.id, p);
  else toast(`"${cardById(p.cardId)?.title || 'A chat'}" needs you.`);
});
api.onPermCancel(({ id }) => { asks.delete(id); $(`.ask[data-id="${id}"]`)?.remove(); render(); });

function renderAsk(id, { toolName, input }) {
  if ($(`.ask[data-id="${id}"]`)) return;
  const box = document.createElement('div'); box.className = 'ask'; box.dataset.id = id;
  const done = (allow, extra = {}) => { api.respond({ id, allow, ...extra }); asks.delete(id); box.remove(); render(); };
  if (toolName === 'AskUserQuestion' && Array.isArray(input?.questions)) {
    const answers = {};
    box.innerHTML = `<h3>Claude has ${input.questions.length > 1 ? 'questions' : 'a question'}</h3>`;
    for (const q of input.questions) {
      const g = document.createElement('div'); g.innerHTML = `<p>${esc(q.question)}</p>`;
      const row = document.createElement('div'); row.className = 'row';
      for (const o of q.options || []) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn opt';
        b.innerHTML = `<b>${esc(o.label)}</b>${o.description ? `<br><span class="note">${esc(o.description)}</span>` : ''}`;
        b.onclick = () => {
          if (q.multiSelect) { b.classList.toggle('picked'); answers[q.question] = $$('.picked b', row).map((x) => x.textContent).join(', '); }
          else { $$('.opt', row).forEach((x) => x.classList.remove('picked')); b.classList.add('picked'); answers[q.question] = o.label; }
        };
        row.append(b);
      }
      const other = document.createElement('input'); other.placeholder = 'Or type your own answer'; other.style.flex = '1 1 100%';
      other.oninput = () => { if (other.value.trim()) answers[q.question] = other.value.trim(); };
      row.append(other); g.append(row); box.append(g);
    }
    const act = document.createElement('div'); act.className = 'row';
    act.innerHTML = `<button class="btn accent" type="button">Send answers</button><button class="btn ghost" type="button">Skip</button>`;
    act.children[0].onclick = () => done(true, { answers });
    act.children[1].onclick = () => done(false, { message: 'The user skipped the question.' });
    box.append(act);
  } else if (toolName.endsWith('browser_ask_user')) {
    const cardId = asks.get(id)?.cardId || openId;
    box.classList.add('handoff');
    box.innerHTML = `<h3>Claude needs you in the browser</h3><p>${esc(input?.message || 'Please finish this step in the browser.')}</p><div class="live"></div>
      <div class="row"><button class="btn accent" type="button">I'm done</button><button class="btn ghost" type="button">Skip</button><button class="btn ghost" type="button">Show in Devices</button></div>`;
    $('.live', box).append(browserCard({ id: 'browser:' + cardId, cardId, kind: 'browser', name: 'Claude\'s browser', url: '' }, () => box.isConnected));
    const [a, b, c] = $$('.row button', box);
    a.onclick = () => done(true); b.onclick = () => done(false, { message: 'The user skipped this step. Ask how to continue.' }); c.onclick = () => showBrowser(cardId);
  } else if (toolName === 'ExitPlanMode') {
    box.innerHTML = `<h3>Claude's plan is ready</h3><div class="msg assistant">${md(input?.plan || '')}</div>
      <div class="row"><button class="btn accent" type="button">Approve plan</button><button class="btn ghost" type="button">Keep planning</button></div>`;
    const [a, b] = $$('.row button', box);
    a.onclick = () => { done(true); const card = cardById(openId); if (card) { card.mode = 'acceptEdits'; $('#chatMode').value = 'acceptEdits'; persist(); } };
    b.onclick = () => done(false, { message: 'The user wants to keep planning. Ask what to change.' });
  } else {
    const detail = toolSummary(toolName, input) || JSON.stringify(input).slice(0, 300);
    box.innerHTML = `<h3>Claude wants to use ${esc(toolName)}</h3><pre><code>${esc(input?.command || detail)}</code></pre>
      <div class="row"><button class="btn accent" type="button">Allow</button><button class="btn ghost" type="button">Deny</button></div>`;
    const [a, b] = $$('.row button', box);
    a.onclick = () => done(true); b.onclick = () => done(false);
  }
  hideTyping(); append(box); $('#messages').scrollTop = 1e9;
}

// sending
async function sendMessage(text) {
  let card = cardById(openId); if (!card) return;
  if (!text && !attachments.length && card.prompt && !card.sessionId) text = card.prompt;
  if (!text && !attachments.length) return;
  if (busyElsewhere.has(card.id) && !confirm('Claude is still working on this chat in Claude Code. Sending now can split the conversation in two. Send anyway?')) return;
  if (preview.has(card.id)) { card = adopt(card); openId = card.id; fillPeek(card); }
  if (card.draft) {
    delete card.draft;
    if (card.autoTitle) { const first = (text || 'New chat').split('\n').find((l) => l.trim()) || 'New chat'; card.title = first.trim().length > 80 ? first.trim().slice(0, 79) + '…' : first.trim(); }
    fillPeek(card);
  }
  if (card.sessionId) answered.add(card.sessionId); $('#quick').hidden = true;
  const imgs = attachments.filter((a) => a.kind === 'image').map(({ type, data }) => ({ type, data }));
  const files = attachments.filter((a) => a.kind === 'file').map((a) => a.path);
  const full = files.length ? `${text}\n\nAttached files:\n${files.map((f) => '- ' + f).join('\n')}`.trim() : text;
  const box = $('#messages');
  if (!card.sessionId) box.innerHTML = '';
  const d = document.createElement('div'); d.className = 'msg user';
  for (const a of attachments) if (a.kind === 'image') { const i = document.createElement('img'); i.src = a.url; d.append(i); }
  if (files.length) { const f = document.createElement('div'); f.className = 'files'; f.innerHTML = files.map((p) => `<span class="chip">${ICON.file}${esc(base(p))}</span>`).join(''); d.append(f); }
  d.append(document.createTextNode(text)); append(d); box.scrollTop = 1e9;
  $('#input').value = ''; attachments = []; renderAttachments();
  clearTimeout(saveT); await api.save(B); render();
  try { await api.send({ cardId: card.id, text: full, images: imgs, mode: $('#chatMode').value }); showTyping(); }
  catch (e) { const x = document.createElement('div'); x.className = 'sysline err'; x.textContent = cleanErr(e); append(x); }
}
async function startCard(card) { if (openId !== card.id) await openChat(card.id); sendMessage(card.prompt || ''); }

$('#composer').onsubmit = (e) => { e.preventDefault(); sendMessage($('#input').value.trim()); };
$('#input').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!runs[openId]) $('#composer').requestSubmit(); } };
$('#stop').onclick = () => {
  const id = openId; if (!id) return;
  $('#stop').disabled = true; hideTyping();
  const t = document.createElement('div'); t.className = 'typing'; t.textContent = 'Stopping…'; append(t);
  api.stop(id).catch(() => {}).finally(() => { $('#stop').disabled = false; if (openId === id) hideTyping(); });
};
$('#chatClose').onclick = closeChat;
$('#chatFolder').onclick = () => { const c = cardById(openId); if (c) api.openFolder(c.cwd); };
$('#chatMenu').onclick = (e) => { const c = cardById(openId); if (c) { const r = e.currentTarget.getBoundingClientRect(); cardMenu(Object.assign(e, {}), c); const m = $('.menu'); if (m) { m.style.left = Math.min(r.left, innerWidth - m.offsetWidth - 8) + 'px'; m.style.top = r.bottom + 4 + 'px'; } } };
$('#chatCol').onchange = () => { let c = cardById(openId); if (!c) return; c = adopt(c); openId = c.id; c.col = $('#chatCol').value; persist(); render(); };
$('#chatPrio').onchange = () => { let c = cardById(openId); if (!c) return; c = adopt(c); openId = c.id; c.priority = $('#chatPrio').value; persist(); render(); };
$('#chatMode').onchange = () => { const c = cardById(openId); if (c) { c.mode = $('#chatMode').value; persist(); } };
$('#chatModel').onchange = () => { const c = cardById(openId); if (c) { c.model = $('#chatModel').value || undefined; persist(); } };
$('#chatRepo').onchange = async () => {
  const c = cardById(openId); if (!c) return;
  let v = $('#chatRepo').value;
  if (v === '__pick') { v = await api.pickFolder(); if (!v) { $('#chatRepo').value = c.cwd; return; } }
  c.cwd = v; persist(); fillPeek(c); render();
};
$('#chatTitle').ondblclick = () => editInline($('#chatTitle'), (v) => {
  let c = cardById(openId); if (!c || !v) { $('#chatTitle').textContent = c?.title || ''; return; }
  c = adopt(c); openId = c.id; c.title = v; c.autoTitle = false; persist(); render(); if (c.sessionId) api.rename(c.sessionId, v);
});
$('#messages').onclick = (e) => {
  const a = e.target.closest('a[data-ext]'); if (a) { e.preventDefault(); api.openExternal(a.href); return; }
  const f = e.target.closest('a[data-file]');
  if (f) {
    e.preventDefault();
    const raw = f.dataset.file.replace(/&amp;/g, '&').replace(/(:\d+)+$/, '').replace(/#L?\d+.*$/, '');
    const full = raw.startsWith('/') || raw.startsWith('~') ? raw : (cardById(openId)?.cwd || '') + '/' + raw.replace(/^\.\//, '');
    api.openFolder(full.replace(/^~/, HOME_DIR || '~')); return;
  }
  const cp = e.target.closest('.code-copy');
  if (cp) { navigator.clipboard.writeText(cp.parentElement.querySelector('code').textContent); cp.textContent = 'Copied'; setTimeout(() => (cp.textContent = 'Copy'), 1200); return; }
  const im = e.target.closest('img.shot, img.md-img, .msg.user img');
  if (im?.src) { $('#imgViewImg').src = im.src; $('#imgView').showModal(); }
};
$('#imgView').onclick = () => $('#imgView').close();
api.homeDir().then((h) => (HOME_DIR = h || '')).catch(() => {});

// attachments: button, drop and paste
$('#attach').onclick = async () => {
  const picked = await api.pickFiles();
  for (const f of picked) {
    if (f.data) attachments.push({ kind: 'image', type: f.type, data: f.data, url: `data:${f.type};base64,${f.data}` });
    else attachments.push({ kind: 'file', path: f.path });
  }
  renderAttachments(); $('#input').focus();
};
const comp = $('#composer');
comp.ondragover = (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); comp.classList.add('drop'); } };
comp.ondragleave = (e) => { if (!comp.contains(e.relatedTarget)) comp.classList.remove('drop'); };
comp.ondrop = (e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); comp.classList.remove('drop'); for (const f of e.dataTransfer.files) addFile(f); };
$('#input').onpaste = (e) => { for (const f of e.clipboardData?.files || []) if (f.type.startsWith('image/')) { e.preventDefault(); addFile(f); } };
function addFile(f) {
  if (/^image\/(png|jpeg|gif|webp)$/.test(f.type) && f.size < 5e6) {
    const r = new FileReader();
    r.onload = () => { const url = r.result; attachments.push({ kind: 'image', type: f.type, data: url.split(',')[1], url }); renderAttachments(); };
    r.readAsDataURL(f);
  } else { const p = api.filePath(f); if (p) { attachments.push({ kind: 'file', path: p }); renderAttachments(); } }
}
function renderAttachments() {
  const el = $('#attachments'); el.innerHTML = '';
  attachments.forEach((a, i) => {
    const w = document.createElement('div'); w.className = 'att';
    w.innerHTML = a.kind === 'image' ? '<img alt="attached image">' : `<span class="chip" title="${esc(a.path)}">${ICON.file}${esc(base(a.path))}</span>`;
    if (a.kind === 'image') w.querySelector('img').src = a.url;
    const x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', 'Remove'); x.textContent = '✕';
    x.onclick = () => { attachments.splice(i, 1); renderAttachments(); }; w.append(x);
    el.append(w);
  });
}
// stop the window from opening files dropped anywhere else
addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
addEventListener('drop', (e) => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });

// ---------- voice: press the mic once, talk, pause — it is turned into text on this Mac (whisper.cpp) and sent ----------
// 16 kHz mono; an adaptive voice detector ends the take after a pause, trims silence and evens out the volume before whisper hears it.
const VOICE = { rate: 16000, block: 1024, pause: 1.6, holdFrom: 0.45, max: 120, waitFirst: 10 };
let rec = null, voiceBusy = false;
const voiceUI = (state, note) => {
  const c = $('#composer'); c.classList.toggle('voice', !!state); c.dataset.voice = state || '';
  $('#voiceBar').hidden = !state; $('#mic').classList.toggle('rec', state === 'listen');
  $('#mic').setAttribute('aria-pressed', state === 'listen' ? 'true' : 'false');
  if (note !== undefined) $('#voiceNote').textContent = note;
  if (!state) { $('#mic').style.removeProperty('--lvl'); $('#voiceBar').style.setProperty('--hold', 0); }
};
// the chat's own words prime whisper, so names, files and tech terms come out spelled the way you mean them
function voicePrompt() {
  const card = cardById(openId), proj = B.projects.find((p) => p.id === card?.projectId);
  const recent = $$('#messages > .msg.user, #messages > .msg.assistant').slice(-4).map((x) => x.dataset.raw || x.innerText).join(' ')
    .replace(/```[\s\S]*?```/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/[#*_>`|\[\]()]+/g, ' ').replace(/\s+/g, ' ').trim().slice(-320);
  const words = String(B.settings.voiceWords || '').replace(/\s+/g, ' ').trim().slice(0, 240);
  return [recent, card?.title && `Chat: ${card.title}.`, proj?.name && `Project: ${proj.name}.`, card?.cwd && `Folder: ${base(card.cwd)}.`,
    `Words: Claude, Claude Code${words ? ', ' + words : ''}.`].filter(Boolean).join(' ');
}
async function startRec(auto = false) {
  if (voiceBusy || $('#composer').dataset.voice === 'start') return;
  if (rec) return finishRec(true);
  voiceUI('start', 'Starting the microphone…');
  const st = await api.voiceStatus();
  if (!st.bin || !st.model) { voiceUI(null, 'Voice is not set up yet. Open Settings → Voice.'); return; }
  if (!(await api.mic())) { voiceUI(null, 'Allow the microphone in System Settings → Privacy.'); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const ctx = new AudioContext({ sampleRate: VOICE.rate });
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser(); an.fftSize = 512; an.smoothingTimeConstant = 0.6; src.connect(an);
    const proc = ctx.createScriptProcessor(VOICE.block, 1, 1);
    const r = rec = { stream, ctx, an, proc, chunks: [], speech: [], auto, t0: performance.now(), floor: 0, floorN: 0, run: 0, heard: false, quiet: 0, levels: [], raf: 0 };
    proc.onaudioprocess = (e) => {
      if (rec !== r) return;
      const d = e.inputBuffer.getChannelData(0); r.chunks.push(new Float32Array(d));
      let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
      const rms = Math.sqrt(sum / d.length), dt = d.length / VOICE.rate, t = r.chunks.length * dt;
      r.levels.push(voiceLevel(rms)); if (r.levels.length > 400) r.levels.splice(0, r.levels.length - 400);
      // learn the room's noise in the first 300 ms, then keep following it while you are quiet
      if (t <= 0.3) { r.floor = (r.floor * r.floorN + Math.min(rms, 0.02)) / ++r.floorN; r.speech.push(false); return; }
      const thr = Math.min(0.05, Math.max(0.01, r.floor * 3.2));
      const loud = rms > thr; r.speech.push(loud);
      if (loud) { r.run += dt; if (r.run >= 0.2) r.heard = true; if (r.heard) r.quiet = 0; }
      else { r.run = Math.max(0, r.run - dt); r.floor = r.floor * 0.97 + Math.min(rms, 0.03) * 0.03; if (r.heard) r.quiet += dt; }
      $('#voiceBar').style.setProperty('--hold', r.heard ? Math.min(1, Math.max(0, (r.quiet - VOICE.holdFrom) / (VOICE.pause - VOICE.holdFrom))).toFixed(3) : 0);
      if (r.heard && r.quiet >= VOICE.pause) finishRec(true);
      else if (t >= VOICE.max) finishRec(true);
      else if (!r.heard && t >= VOICE.waitFirst) cancelRec(auto ? 'Talk mode is ready when you are: press the mic.' : 'I didn’t hear anything. Press the mic and try again.');
    };
    src.connect(proc); proc.connect(ctx.destination);
    voiceUI('listen', auto ? 'Listening… just talk, I send when you pause.' : B.settings.voiceSend === 'fill' ? 'Listening… pause when you’re done.' : 'Listening… pause when you’re done and I’ll send it.');
    drawWave(r);
  } catch { rec = null; voiceUI(null, 'Could not use the microphone.'); }
}
// live bars that follow your voice; while whisper works they ripple
const voiceLevel = (rms) => Math.min(1, Math.max(0, (20 * Math.log10(rms + 1e-6) + 58) / 46));
function drawWave(r) {
  const cv = $('#voiceWave'), g = cv.getContext('2d'), buf = new Float32Array(512);
  const tick = () => {
    const w = cv.clientWidth, h = cv.clientHeight, dpr = devicePixelRatio || 1;
    if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
    const bars = Math.max(8, Math.floor(w / 5));
    let lvl = 0;
    if (rec === r) {
      r.an.getFloatTimeDomainData(buf); let s = 0; for (const x of buf) s += x * x;
      lvl = voiceLevel(Math.sqrt(s / buf.length));
      $('#mic').style.setProperty('--lvl', lvl.toFixed(3)); $('#voiceBar').style.setProperty('--lvl', lvl.toFixed(3));
      const secs = Math.floor((performance.now() - r.t0) / 1000); $('#voiceTime').textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    } else if (!voiceBusy) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = getComputedStyle(cv).color;
    const lv = r.levels.slice(-bars), now = performance.now() / 1000, pad = bars - lv.length;
    for (let i = 0; i < bars; i++) {
      const v = i < pad ? 0 : lv[i - pad];
      let bh = 3 + v * (h - 4);
      if (voiceBusy) bh = 3 + (h - 6) * (0.15 + 0.5 * Math.max(0, Math.sin(now * 5 - i * 0.32)) ** 3) * (0.5 + 0.5 * (v || 0.4));
      g.globalAlpha = i < pad ? 0.25 : 0.35 + 0.65 * Math.min(1, (i - pad + 6) / 12);
      const x = i * 5 + 1, y = (h - bh) / 2;
      g.beginPath(); g.roundRect(x, y, 3, bh, 1.5); g.fill();
    }
    r.raf = requestAnimationFrame(tick);
  };
  tick();
}
function stopStream(r) { r.proc.disconnect(); r.stream.getTracks().forEach((t) => t.stop()); r.ctx.close().catch(() => {}); }
function cancelRec(note = '') {
  const r = rec; if (!r) return; rec = null; stopStream(r); cancelAnimationFrame(r.raf); voiceUI(null, note);
}
async function finishRec(send) {
  const r = rec; if (!r) return; rec = null; stopStream(r);
  const { chunks, speech, auto } = r;
  if (!r.heard && !speech.some(Boolean)) { cancelAnimationFrame(r.raf); voiceUI(null, auto ? 'Talk mode is ready when you are: press the mic.' : 'I didn’t hear anything. Try again a little louder.'); return; }
  // keep only the spoken part (plus a little air), and lift quiet voices to a steady level
  const first = Math.max(0, speech.indexOf(true) - 6), last = Math.min(chunks.length, speech.lastIndexOf(true) + 8);
  const pcm = chunks.slice(first, last); const n = pcm.reduce((a, c) => a + c.length, 0);
  if (n < VOICE.rate * 0.4) { cancelAnimationFrame(r.raf); voiceUI(null, 'Too short, try again.'); return; }
  let peak = 0; for (const c of pcm) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  const gain = peak > 0 ? Math.min(6, 0.9 / peak) : 1;
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, VOICE.rate, true); v.setUint32(28, VOICE.rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44; for (const c of pcm) for (let i = 0; i < c.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, c[i] * gain)) * 0x7fff, true);
  voiceBusy = true; voiceUI('busy', 'Turning speech into text…'); $('#voiceBar').style.setProperty('--hold', 0);
  const cardAtStart = openId;
  try {
    const text = await api.transcribe({ wav: new Uint8Array(buf), prompt: voicePrompt(), lang: B.settings.voiceLang || 'auto' });
    voiceBusy = false; cancelAnimationFrame(r.raf);
    if (openId !== cardAtStart) { voiceUI(null, ''); return; }
    if (!text) { voiceUI(null, 'Did not catch that. Try again.'); return; }
    const t = $('#input'); t.value += (t.value && !/\s$/.test(t.value) ? ' ' : '') + text;
    const autoSend = auto ? talk.on : send && B.settings.voiceSend !== 'fill';
    if (autoSend && !runs[openId]) { voiceUI(null, ''); $('#composer').classList.add('sent'); setTimeout(() => $('#composer').classList.remove('sent'), 500); $('#composer').requestSubmit(); }
    else { voiceUI(null, autoSend ? 'Claude is still working. Your words are in the box, send when ready.' : ''); t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
  } catch (e) { voiceBusy = false; cancelAnimationFrame(r.raf); voiceUI(null, 'Voice failed: ' + cleanErr(e)); }
}
$('#mic').onclick = () => startRec(false);
$('#voiceDone').onclick = () => finishRec(true);
$('#voiceCancel').onclick = () => cancelRec('');
// Esc drops the take (before Esc closes the chat); ⌘⇧Space starts or ends one
addEventListener('keydown', (e) => {
  if (rec && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cancelRec(''); }
  else if (rec && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); finishRec(true); }
  else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'Space' && openId && !$('dialog[open]')) { e.preventDefault(); startRec(false); }
}, true);

// ---------- devices: live simulator / emulator screens you can tap, swipe and type on ----------
let devGen = 0, devBuilt = false, devTimer = null;
function stopDevices() { if (devBuilt) { devGen++; devBuilt = false; clearInterval(devTimer); } }
async function renderDevices() {
  if (devBuilt) return;
  devBuilt = true; const gen = ++devGen;
  const el = $('#devices'); el.innerHTML = '<div class="dev-empty note">Looking for simulators and emulators…</div>';
  const known = new Set();
  const refresh = async () => {
    let res; try { res = await api.devices(); } catch (e) { res = { devices: [], tools: {} }; }
    if (gen !== devGen) return;
    browserCards = new Set(res.devices.filter((d) => d.kind === 'browser').map((d) => d.cardId));
    for (const d of res.devices) if (d.kind === 'browser') { const u = el.querySelector(`.dev[data-id="${d.id}"] .urlbar`); if (u && document.activeElement !== u) u.value = d.url; }
    const ids = res.devices.map((d) => d.id).join();
    if (ids === [...known].join() && known.size) return;
    known.clear(); res.devices.forEach((d) => known.add(d.id));
    el.innerHTML = '';
    if (!res.devices.length) {
      el.innerHTML = `<div class="dev-empty"><b>No simulator or emulator is running</b>
        <span class="note">Start one and it appears here within a few seconds. When Claude runs your app in a simulator, or opens a web page in its browser, you can watch and use it here and from your phone.</span>
        <button class="btn" id="openSim">Open iOS Simulator</button></div>`;
      $('#openSim').onclick = () => api.openSimulator();
      return;
    }
    for (const d of res.devices) el.append(deviceCard(d, gen));
  };
  await refresh();
  devTimer = setInterval(refresh, 5000);
  devRefresh = refresh;
}
let devRefresh = null, browserCards = new Set();
function deviceCard(d, gen, alive = () => gen === devGen) {
  if (d.kind === 'browser') return browserCard(d, alive);
  const w = document.createElement('div'); w.className = 'dev';
  w.innerHTML = `<div class="dev-head"><span class="pip" style="color:var(--ok)"></span><b>${esc(d.name)}</b><span class="note">${esc(d.os)}</span>
      <button class="icon-btn dev-size" title="Bigger / smaller" aria-label="Change size"><svg class="i" viewBox="0 0 16 16"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9"/></svg></button></div>
    <div class="screen${d.canControl ? '' : ' viewonly'}"><img alt="${esc(d.name)} screen"></div>
    <div class="dev-ctrl"><input placeholder="${d.canControl ? 'Type into the app…' : 'View only'}" ${d.canControl ? '' : 'disabled'}>
      <button class="btn" data-k="enter" title="Return key" ${d.canControl ? '' : 'disabled'}>⏎</button>
      ${d.kind === 'android' ? '<button class="btn" data-b="back" title="Back">◀</button>' : ''}
      <button class="btn" data-b="home" title="Home" ${d.canControl ? '' : 'disabled'}>Home</button></div>`;
  const scr = w.querySelector('.screen'), img = w.querySelector('img'), inp = w.querySelector('input');
  w.querySelector('.dev-size').onclick = () => { w.style.width = w.style.width ? '' : '460px'; };
  let first = true;
  setTimeout(async function loop() {
    while (gen === devGen && w.isConnected) {
      try {
        const f = await api.deviceFrame({ id: d.id, maxW: 600 });
        if (gen !== devGen) return;
        img.src = `data:${f.mime};base64,${f.data}`;
        if (first) { scr.style.aspectRatio = `${f.w} / ${f.h}`; first = false; }
      } catch { await new Promise((r) => setTimeout(r, 1500)); }
      await new Promise((r) => setTimeout(r, document.hidden ? 1500 : 120));
    }
  });
  if (d.canControl) attachTouch(scr, (action) => api.deviceInput({ id: d.id, action }).catch((e) => toast('Device: ' + cleanErr(e))));
  const act = (a) => api.deviceInput({ id: d.id, action: a }).catch((e) => toast('Device: ' + cleanErr(e)));
  inp.onkeydown = (e) => { if (e.key === 'Enter' && inp.value) { e.preventDefault(); act({ type: 'text', text: inp.value }); inp.value = ''; } };
  w.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => { if (inp.value) { act({ type: 'text', text: inp.value }); inp.value = ''; } act({ type: 'key', key: b.dataset.k }); }));
  w.querySelectorAll('[data-b]').forEach((b) => (b.onclick = () => act({ type: 'button', button: b.dataset.b })));
  return w;
}
// Claude's browser: live page with an address bar; click, scroll and type straight into it
function browserCard(d, alive) {
  const w = document.createElement('div'); w.className = 'dev web'; w.dataset.id = d.id;
  const card = cardById(d.cardId);
  w.innerHTML = `<div class="dev-head"><span class="pip" style="color:var(--ok)"></span><b>${esc(d.name)}</b><span class="note">${esc(card?.title || '')}</span><span class="spacer"></span>
      ${card ? '<button class="btn ghost sm" data-chat>Open chat</button>' : ''}
      <button class="icon-btn" data-close title="Close this browser" aria-label="Close browser"><svg class="i" viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8"/></svg></button></div>
    <div class="urlrow"><button class="icon-btn" data-b="back" title="Back">‹</button><button class="icon-btn" data-b="forward" title="Forward">›</button><button class="icon-btn" data-b="reload" title="Reload">⟳</button>
      <input class="urlbar" value="${esc(d.url || '')}" placeholder="Address" spellcheck="false"></div>
    <div class="screen web" tabindex="0" title="Click to use the page. Type straight into it; ⌘V pastes."><img alt="Claude's browser"></div>
    <div class="dev-ctrl"><input placeholder="Type into the page…"><button class="btn" data-k="tab" title="Tab key">⇥</button><button class="btn" data-k="enter" title="Return key">⏎</button></div>`;
  const scr = w.querySelector('.screen'), img = w.querySelector('img'), inp = w.querySelector('.dev-ctrl input'), url = w.querySelector('.urlbar');
  const act = (a) => api.deviceInput({ id: d.id, action: a }).catch((e) => toast('Browser: ' + cleanErr(e)));
  setTimeout(async function loop() {
    while (alive() && w.isConnected) {
      try { const f = await api.deviceFrame({ id: d.id, maxW: 1000 }); img.src = `data:${f.mime};base64,${f.data}`; scr.style.aspectRatio = `${f.w} / ${f.h}`; }
      catch { if (!w.isConnected) return; await new Promise((r) => setTimeout(r, 1500)); }
      await new Promise((r) => setTimeout(r, document.hidden ? 1500 : 150));
    }
  });
  attachTouch(scr, (a) => { scr.focus(); act(a); });
  scr.onwheel = (e) => { e.preventDefault(); clearTimeout(scr.wt); scr.dy = (scr.dy || 0) - e.deltaY; scr.wt = setTimeout(() => { act({ type: 'scroll', dy: Math.round(scr.dy) }); scr.dy = 0; }, 60); };
  scr.onkeydown = async (e) => {
    const k = { Enter: 'enter', Backspace: 'delete', Tab: 'tab', Escape: 'escape', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') { e.preventDefault(); const t = await navigator.clipboard.readText().catch(() => ''); if (t) act({ type: 'text', text: t }); return; }
    if (e.metaKey || e.ctrlKey) return;
    if (k) { e.preventDefault(); act({ type: 'key', key: k }); } else if (e.key.length === 1) { e.preventDefault(); act({ type: 'text', text: e.key }); }
  };
  url.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); act({ type: 'navigate', url: url.value }); url.blur(); } };
  inp.onkeydown = (e) => { if (e.key === 'Enter' && inp.value) { e.preventDefault(); act({ type: 'text', text: inp.value }); inp.value = ''; } };
  w.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => { if (inp.value) { act({ type: 'text', text: inp.value }); inp.value = ''; } act({ type: 'key', key: b.dataset.k }); }));
  w.querySelectorAll('[data-b]').forEach((b) => (b.onclick = () => act({ type: 'button', button: b.dataset.b })));
  w.querySelector('[data-close]').onclick = () => api.closeBrowser(d.cardId);
  w.querySelector('[data-chat]')?.addEventListener('click', () => openChat(d.cardId));
  return w;
}
function showBrowser(cardId) {
  view = 'devices'; render();
  setTimeout(() => $(`.dev[data-id="browser:${cardId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }), 400);
}
let devChangeT = null;
api.onDevicesChanged(() => { clearTimeout(devChangeT); devChangeT = setTimeout(async () => {
  if (view === 'devices' && devRefresh) devRefresh(); else { try { const r = await api.devices(); browserCards = new Set(r.devices.filter((d) => d.kind === 'browser').map((d) => d.cardId)); render(); } catch {} }
}, 300); });
api.onBrowserActive(({ cardId }) => { browserCards.add(cardId); render(); const c = cardById(cardId); toast(`Claude opened a web page for ${c?.key || 'a chat'}. See it in Devices.`); if (openId === cardId) fillBrowserBtn(); });
function fillBrowserBtn() { const b = $('#chatBrowser'); if (b) b.hidden = !browserCards.has(openId); }

// click = tap, hold = long press, drag = swipe; coordinates are fractions of the screen
function attachTouch(scr, send) {
  let start = null;
  const pos = (e) => { const r = scr.querySelector('img').getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)), px: e.clientX - scr.getBoundingClientRect().left, py: e.clientY - scr.getBoundingClientRect().top }; };
  scr.onpointerdown = (e) => { scr.setPointerCapture(e.pointerId); start = { ...pos(e), t: Date.now() }; };
  scr.onpointerup = (e) => {
    if (!start) return; const end = pos(e), ms = Date.now() - start.t;
    const far = Math.hypot((end.x - start.x) * 9, (end.y - start.y) * 19.5) > 0.35;
    const dot = document.createElement('span'); dot.className = 'ripple'; dot.style.left = start.px + 'px'; dot.style.top = start.py + 'px'; scr.append(dot); setTimeout(() => dot.remove(), 500);
    send(far ? { type: 'swipe', x: start.x, y: start.y, x2: end.x, y2: end.y, ms: Math.min(1200, Math.max(150, ms)) } : { type: 'tap', x: start.x, y: start.y, long: ms > 600 });
    start = null;
  };
  scr.onpointercancel = () => (start = null);
}

// ---------- phone access ----------
let phoneMode = null;
async function drawPhone(st) {
  st = st || await api.remoteStatus();
  const on = st.enabled && st.running, ts = st.tailscale || {};
  $('#sPhone').checked = st.enabled;
  $('#phoneState').textContent = !st.enabled ? 'Off' : st.running ? `On · ${st.phones} phone${st.phones === 1 ? '' : 's'} connected` : 'Could not start (port in use?)';
  $('#phonePair').hidden = !on;
  // Tailscale: works away from home
  const box = $('#tsBox'); box.hidden = !on;
  if (ts.connected) box.innerHTML = `<div class="ts-ok">✓ <b>Works away from home</b> through Tailscale${ts.name ? ` (${esc(ts.name.split('.')[0])})` : ''}. Your phone needs the Tailscale app too, signed in to the same account.</div>`;
  else if (ts.installed) box.innerHTML = `<div class="ts-warn"><b>Tailscale is installed but not connected.</b> Open it and sign in, then this page updates by itself.<div class="row"><button class="btn sm" type="button" data-ts="open">Open Tailscale</button></div></div>`;
  else box.innerHTML = `<div class="ts-guide"><b>Use your phone when you're out</b> (free, about 2 minutes)
    <ol><li>Install Tailscale on this Mac and sign in (Google, GitHub, Apple or Microsoft).</li>
    <li>Install Tailscale on your phone (App Store or Google Play) and sign in with the same account.</li>
    <li>Come back here. The code below switches to one that works anywhere.</li></ol>
    <p class="note">Tailscale is a private network between your own devices. Nothing on this Mac becomes reachable from the internet, and it's free for personal use.</p>
    <div class="row"><button class="btn accent sm" type="button" data-ts="open">Get Tailscale for Mac</button></div></div>`;
  box.querySelectorAll('[data-ts=open]').forEach((b) => (b.onclick = () => api.tailscaleOpen()));
  // which code to show
  if (!st.anywhere) phoneMode = 'home'; else if (!phoneMode || (phoneMode === 'anywhere' && !st.anywhere)) phoneMode = 'anywhere';
  $('#phoneMode').hidden = !(st.anywhere && st.home);
  $$('#phoneMode button').forEach((b) => b.classList.toggle('on', b.dataset.v === phoneMode));
  const url = phoneMode === 'anywhere' ? st.anywhere : st.home, qr = phoneMode === 'anywhere' ? st.qrAnywhere : st.qrHome;
  if (qr) $('#phoneQr').src = qr;
  $('#phoneScanNote').textContent = phoneMode === 'anywhere' ? 'Works at home and outside, as long as Tailscale is on on your phone. If you added the Wi-Fi version to your Home Screen before, add this one too.' : 'Works only while your phone is on the same Wi-Fi as this Mac.';
  $('#phoneUrl').textContent = url ? url.replace(/#t=.*/, '#t=…') : 'No network found';
  // keep awake
  $('#awakeRow').hidden = !on; $('#sAwake').checked = !!st.awake?.on;
  $('#awakeNote').textContent = st.awake?.active ? (st.awake.battery ? 'Keeping this Mac awake. It is on battery, so plug it in to keep it reachable for long.' : 'Keeping this Mac awake while phone access is on. With the lid closed, a MacBook still sleeps unless it has power and an external display.')
    : 'So your phone can reach it while you\'re out. Keep it plugged in. With the lid closed, a MacBook still sleeps unless it has power and an external display.';
}
$$('#phoneMode button').forEach((b) => (b.onclick = () => { phoneMode = b.dataset.v; drawPhone(); }));
$('#sAwake').onchange = async () => { try { drawPhone(await api.remoteAwake($('#sAwake').checked)); } catch (e) { toast(cleanErr(e)); } };
// refresh while the Phone pane is open, so connecting Tailscale shows up by itself
setInterval(() => { if ($('#setDlg').open && !$('section[data-pane=phone]').hidden && $('#sPhone').checked) drawPhone().catch(() => {}); }, 5000);
$('#sPhone').onchange = async () => { try { drawPhone(await api.remoteSet($('#sPhone').checked)); } catch (e) { toast(cleanErr(e)); drawPhone(); } };
$('#phoneNewCode').onclick = async () => drawPhone(await api.remoteNewCode());
// the phone changed something: take its version of the board
api.onBoardReplace((nb) => { B = nb; if (openId && !cardById(openId)) closeChat(); else if (openId) fillPeek(cardById(openId)); render(); });

// ---------- daily sync ----------
const daily = { which: new Date().getHours() < 14 ? 'yesterday' : 'today', scope: 'all', lang: 'en', req: 0, text: '' };
function drawDailyOpts() {
  daily.lang = B.settings.dailyLang || daily.lang;
  for (const [id, k] of [['#dWhich', 'which'], ['#dScope', 'scope'], ['#dLang', 'lang']]) $$(id + ' button').forEach((b) => b.classList.toggle('on', b.dataset.v === daily[k]));
}
async function runDaily() {
  const req = ++daily.req, out = $('#dailyOut');
  daily.text = ''; out.className = 'daily-out msg assistant loading'; out.textContent = 'Reading your chats, commits and merge requests…';
  $('#dailyStats').textContent = ''; $('#dailyCopy').disabled = true;
  try {
    const r = await api.daily({ which: daily.which, scope: daily.scope, lang: daily.lang, reqId: req });
    if (req !== daily.req) return;
    if (r.empty) { out.textContent = `Nothing found for ${r.label}.`; return; }
    daily.text = r.text; out.className = 'daily-out msg assistant'; out.innerHTML = md(r.text); $('#dailyCopy').disabled = false;
  } catch (e) { if (req === daily.req) { out.className = 'daily-out msg assistant'; out.innerHTML = `<p class="sysline err">${esc(cleanErr(e))}</p>`; } }
}
api.onDaily(({ reqId, text, stats, label }) => {
  if (reqId !== daily.req) return;
  if (stats) { $('#dailyStats').textContent = `${label} · ${stats.chats} chat${stats.chats === 1 ? '' : 's'}, ${stats.commits} commit${stats.commits === 1 ? '' : 's'}, ${stats.mrs} merge request${stats.mrs === 1 ? '' : 's'}`; $('#dailyOut').textContent = 'Writing your update…'; }
  if (text) { const out = $('#dailyOut'); out.className = 'daily-out msg assistant'; out.innerHTML = md(text); }
});
$('#dailyBtn').onclick = () => { B.settings.lastDaily = dayKey(); persist(); drawDailyNudge(); drawDailyOpts(); $('#dailyDlg').showModal(); runDaily(); };
$('#dailyClose').onclick = () => $('#dailyDlg').close();
$('#dailyAgain').onclick = runDaily;
$('#dailyCopy').onclick = async () => { await navigator.clipboard.writeText(daily.text.replace(/\*\*/g, '')); toast('Copied. Paste it into your stand-up channel.'); };
$('#dailyFolder').onclick = async () => { const i = await api.info(); api.openFolder(i.userData + '/daily'); };
for (const [id, k] of [['#dWhich', 'which'], ['#dScope', 'scope'], ['#dLang', 'lang']]) $$(id + ' button').forEach((b) => (b.onclick = () => {
  daily[k] = b.dataset.v; if (k === 'lang') { B.settings.dailyLang = b.dataset.v; persist(); } drawDailyOpts(); runDaily();
}));

// ---------- new chat: opens an empty chat straight away; Claude names it after the first reply ----------
function openNew(col) {
  const p = P(), cwd = repoFilter || p.repos[0]?.path || p.root || '';
  let card = B.cards.find((c) => c.draft && c.projectId === p.id && !c.sessionId);
  if (!card) { card = newCard({ title: 'New chat', cwd, col: col || p.columns[0].id, draft: true, autoTitle: true }); B.cards.push(card); }
  else { if (col) card.col = col; card.cwd = cwd; }
  persist(); openChat(card.id);
}
// an empty new chat you close without writing anything is thrown away
function dropDraft(id) {
  const c = cardById(id); if (!c?.draft || c.sessionId || runs[id]) return false;
  const p = B.projects.find((x) => x.id === c.projectId);
  if (p && c.key === `${p.key}-${p.seq}`) p.seq--; // give its number back
  B.cards = B.cards.filter((x) => x.id !== id); persist(); return true;
}

// ---------- projects ----------
let editing = null, draftRepos = [], draftColor = PCOLORS[0], draftIcon = null;
function openProject(p) {
  editing = p || null;
  $('#projHeading').textContent = p ? 'Edit project' : 'New project';
  $('#pName').value = p?.name || ''; $('#pKey').value = p?.key || ''; $('#pRoot').value = p?.root || '';
  draftRepos = (p?.repos || []).map((r) => ({ ...r })); draftColor = p?.color || PCOLORS[B.projects.length % PCOLORS.length]; draftIcon = p?.icon || null;
  $('#pDelete').hidden = !p || B.projects.length < 2;
  drawProjDraft(); $('#projDlg').showModal(); $('#pName').focus();
}
function drawProjDraft() {
  $('#pColors').innerHTML = PCOLORS.map((c) => `<button type="button" class="swatch${c === draftColor ? ' on' : ''}" style="background:${c}" data-c="${c}" aria-label="Colour ${c}"></button>`).join('');
  $$('#pColors .swatch').forEach((b) => (b.onclick = () => { draftColor = b.dataset.c; drawProjDraft(); }));
  $('#pPicPrev').outerHTML = pico({ icon: draftIcon, color: draftColor, key: $('#pKey').value || $('#pName').value.slice(0, 3).toUpperCase() || '?' }, 'xl').replace('<span class="pico', '<span id="pPicPrev" class="pico');
  $('#pPicClear').hidden = !draftIcon; $('#pPic').textContent = draftIcon ? 'Change picture…' : 'Choose picture…';
  $('#pRepos').innerHTML = '';
  draftRepos.forEach((r, i) => {
    const row = document.createElement('div'); row.className = 'repo-row';
    row.innerHTML = `${ICON.folder}<b>${esc(r.name)}</b><span class="p">${esc(r.path.replace(/^\/Users\/[^/]+/, '~'))}</span>`;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'icon-btn sm'; x.setAttribute('aria-label', 'Remove'); x.textContent = '✕';
    x.onclick = () => { draftRepos.splice(i, 1); drawProjDraft(); }; row.append(x);
    $('#pRepos').append(row);
  });
}
$('#pName').oninput = () => { if (!editing && !$('#pKey').dataset.touched) $('#pKey').value = $('#pName').value.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).map((w) => w[0] || '').join('').toUpperCase().slice(0, 4) || $('#pName').value.slice(0, 3).toUpperCase(); };
$('#pKey').oninput = () => { $('#pKey').dataset.touched = '1'; $('#pKey').value = $('#pKey').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
$('#pRootPick').onclick = async () => { const p = await api.pickFolder(); if (!p) return; $('#pRoot').value = p; if (!draftRepos.length) { draftRepos = await api.scanRepos(p); drawProjDraft(); } };
$('#pScan').onclick = async () => {
  if (!$('#pRoot').value) return toast('Choose a main folder first.');
  const found = await api.scanRepos($('#pRoot').value);
  let added = 0; for (const r of found) if (!draftRepos.some((x) => x.path === r.path)) { draftRepos.push(r); added++; }
  drawProjDraft(); toast(added ? `Found ${added} repositor${added === 1 ? 'y' : 'ies'}.` : 'No new repositories found.');
};
$('#pAddRepo').onclick = async () => { const p = await api.pickFolder(); if (p && !draftRepos.some((r) => r.path === p)) { draftRepos.push({ name: base(p), path: p }); drawProjDraft(); } };
$('#pDelete').onclick = () => {
  if (!editing) return;
  const n = B.cards.filter((c) => c.projectId === editing.id).length;
  if (!confirm(`Delete the project "${editing.name}"? ${n ? `Its ${n} card${n === 1 ? '' : 's'} leave the board. ` : ''}Your Claude chats and repositories are not touched.`)) return;
  B.cards = B.cards.filter((c) => c.projectId !== editing.id);
  B.projects = B.projects.filter((p) => p !== editing);
  if (B.activeProject === editing.id) B.activeProject = B.projects[0].id;
  $('#projDlg').close(); persist(); closeChat(); render(); drawSettings();
};
$('#projDlg').onclose = () => {
  if ($('#projDlg').returnValue !== 'save') return;
  const name = $('#pName').value.trim(), key = $('#pKey').value.trim() || name.slice(0, 3).toUpperCase();
  if (!name) return;
  if (editing) Object.assign(editing, { name, key, color: draftColor, icon: draftIcon || undefined, root: $('#pRoot').value, repos: draftRepos });
  else {
    const p = { id: 'p_' + Math.random().toString(36).slice(2, 10), name, key, color: draftColor, icon: draftIcon || undefined, root: $('#pRoot').value, repos: draftRepos, seq: 0,
      columns: [{ id: 'todo', name: 'Todo' }, { id: 'doing', name: 'In Progress' }, { id: 'testing', name: 'Testing' }, { id: 'done', name: 'Done' }] };
    B.projects.push(p); B.activeProject = p.id; expanded.add(p.id); repoFilter = null; closeChat();
  }
  $('#pKey').dataset.touched = '';
  persist(); render(); drawSettings();
};
// project picture: any image, cropped to a square and shrunk to 128 px so the board file stays small
$('#pPic').onclick = () => $('#pPicFile').click();
$('#pPicClear').onclick = () => { draftIcon = null; drawProjDraft(); };
$('#pPicFile').onchange = async (e) => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  try {
    const bmp = await createImageBitmap(f);
    const side = Math.min(bmp.width, bmp.height), c = document.createElement('canvas'); c.width = c.height = 128;
    c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 128, 128);
    draftIcon = c.toDataURL('image/png'); drawProjDraft();
  } catch { toast('That file could not be read as an image.'); }
};
$('#pName').addEventListener('input', () => { if (!draftIcon) drawProjDraft(); });
$('#pKey').addEventListener('input', () => { if (!draftIcon) drawProjDraft(); });
$('#addProject').onclick = () => openProject(null);
$('#addProject2').onclick = () => openProject(null);

// ---------- accounts ----------
async function refreshAccounts() {
  await Promise.all(B.accounts.map(async (a) => { acctInfo[a.id] = await api.accountStatus(a.id); }));
  renderNav(); drawAccounts();
}
function switchAccount(id) {
  B.activeAccount = id; persist(); renderNav(); drawAccounts(); drawUsageMini();
  const a = account(id), info = acctInfo[id];
  toast(info?.loggedIn ? `Now using ${a.name}${info.email ? ` (${info.email})` : ''}. Your chats continue where they left off.` : `${a.name} is not signed in yet. Open Settings → Claude accounts to sign in.`);
}
$('#acctBtn').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  menu(e, [
    ...B.accounts.map((a) => ({
      html: `<span class="avatar sm">${esc(a.name[0].toUpperCase())}</span><span>${esc(a.name)}</span><span class="sub">${esc(acctInfo[a.id]?.loggedIn ? acctInfo[a.id].email || 'Signed in' : 'Not signed in')}</span>${a.id === B.activeAccount ? ICON.check : ''}`,
      run: () => switchAccount(a.id),
    })),
    '-',
    { label: 'Manage accounts…', run: () => openSettings('accounts') },
  ], { x: r.left, y: r.bottom + 4 });
};
function drawAccounts() {
  const el = $('#acctList'); if (!el) return; el.innerHTML = '';
  for (const a of B.accounts) {
    const info = acctInfo[a.id];
    const d = document.createElement('div'); d.className = 'acct-card' + (a.id === B.activeAccount ? ' on' : '');
    d.innerHTML = `<span class="avatar">${esc(a.name[0].toUpperCase())}</span>
      <span class="who"><b>${esc(a.name)} ${a.id === B.activeAccount ? '<span class="badge">In use</span>' : ''}</b>
      <small>${info ? (info.loggedIn ? `${esc(info.email || 'Signed in')}${info.org ? ' · ' + esc(info.org) : ''}` : 'Not signed in') : 'Checking…'}${a.id === 'main' ? ' · your normal Claude Code login' : ''}</small></span>`;
    const btn = (label, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ' + cls; b.textContent = label; b.onclick = fn; d.append(b); };
    if (a.id !== B.activeAccount) btn('Use', 'accent', () => switchAccount(a.id));
    if (info && !info.loggedIn) btn('Sign in', '', () => login(a.id));
    if (info?.loggedIn && a.id !== 'main') btn('Sign out', 'ghost', async () => { await api.accountLogout(a.id); refreshAccounts(); });
    if (a.id !== 'main') btn('Remove', 'ghost danger-text', async () => {
      if (!confirm(`Remove the account "${a.name}" from Claude Board? Your chats are kept.`)) return;
      await api.accountRemove(a.id); B = await api.get(); delete acctInfo[a.id]; render(); drawAccounts();
    });
    el.append(d);
  }
}
function login(id) {
  const log = $('#acctLog'); log.hidden = false; log.textContent = 'Opening the Claude sign-in page in your browser…\n';
  api.accountLogin({ id });
}
api.onAccountLog(({ id, text, done, status }) => {
  const log = $('#acctLog');
  if (text) { log.hidden = false; log.textContent += text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ''); log.scrollTop = 1e9; }
  if (done) { acctInfo[id] = status; renderNav(); drawAccounts(); log.textContent += status?.loggedIn ? `\nSigned in as ${status.email}.\n` : '\nSign-in did not finish.\n'; }
});
$('#addAcct').onclick = async () => {
  const name = $('#newAcctName').value.trim() || `Account ${B.accounts.length + 1}`;
  const id = await api.accountAdd(name);
  B = await api.get(); $('#newAcctName').value = '';
  acctInfo[id] = { loggedIn: false }; drawAccounts(); renderNav();
  login(id);
};
api.onBoard((nb) => { B.accounts = nb.accounts; B.activeAccount = nb.activeAccount; renderNav(); drawAccounts(); });

// ---------- settings ----------
function openSettings(pane = 'appearance') { drawSettings(); showPane(pane); $('#setDlg').showModal(); }
function showPane(pane) {
  $$('#setNav button').forEach((b) => b.classList.toggle('on', b.dataset.pane === pane));
  $$('.set-body section').forEach((s) => (s.hidden = s.dataset.pane !== pane));
  if (pane === 'accounts') refreshAccounts();
  if (pane === 'phone') drawPhone();
  if (pane === 'updates') api.updateStatus().then(drawUpdate);
  if (pane === 'voice') drawVoiceModel();
  if (pane === 'notifications') drawNotif();
}
function drawSettings() {
  const s = B.settings;
  $$('#sTheme button').forEach((b) => b.classList.toggle('on', b.dataset.v === s.theme));
  $$('#sDensity button').forEach((b) => b.classList.toggle('on', b.dataset.v === s.density));
  $('#sAccent').innerHTML = ACCENTS.map((c) => `<button type="button" class="swatch${c === s.accent ? ' on' : ''}" style="background:${c}" data-c="${c}" aria-label="Accent ${c}"></button>`).join('');
  $$('#sAccent .swatch').forEach((b) => (b.onclick = () => { s.accent = b.dataset.c; applyAppearance(); persist(); drawSettings(); }));
  $('#sMode').value = s.mode; $('#sAuto').checked = !!s.autoMove; $('#sTicketSync').checked = !!s.ticketSync; $('#sModel').value = s.model || 'auto';
  $('#sMenuBar').checked = s.menuBar !== false; $('#sHideDock').checked = !!s.hideDock; $('#sNotify').checked = s.notify !== false; $('#sSounds').checked = s.sounds !== false;
  $$('#sSummary button').forEach((b) => b.classList.toggle('on', b.dataset.v === (s.summary === 'off' ? 'off' : 'tap')));
  $('#sDaily').checked = s.dailyReminder !== false; $('#sBrowser').checked = s.browser !== false; $('#sUsageWarn').checked = s.usageWarn !== false;
  const ps = $('#projSettings'); ps.innerHTML = '';
  for (const p of B.projects) {
    const d = document.createElement('div'); d.className = 'acct-card';
    d.innerHTML = `${pico(p, 'lg')}<span class="who"><b>${esc(p.name)}</b><small>${p.repos.length} repositor${p.repos.length === 1 ? 'y' : 'ies'} · ${esc((p.root || 'no main folder').replace(/^\/Users\/[^/]+/, '~'))}</small></span>`;
    const b = document.createElement('button'); b.className = 'btn'; b.type = 'button'; b.textContent = 'Edit'; b.onclick = () => openProject(p); d.append(b);
    ps.append(d);
  }
  drawAccounts();
}
$$('#setNav button').forEach((b) => (b.onclick = () => showPane(b.dataset.pane)));
$$('#sTheme button').forEach((b) => (b.onclick = () => { B.settings.theme = b.dataset.v; applyAppearance(); persist(); drawSettings(); }));
$$('#sDensity button').forEach((b) => (b.onclick = () => { B.settings.density = b.dataset.v; applyAppearance(); persist(); drawSettings(); }));
$('#sMode').onchange = () => { B.settings.mode = $('#sMode').value; persist(); };
$('#sAuto').onchange = () => { B.settings.autoMove = $('#sAuto').checked; persist(); };
$('#sTicketSync').onchange = () => { B.settings.ticketSync = $('#sTicketSync').checked; persist(); if (B.settings.ticketSync) toast('From now on, moving a card from a ticket also moves the ticket.'); };
api.onTicketMoved(({ text, error }) => toast(text, error ? 6000 : 3400));
$$('#sSummary button').forEach((b) => (b.onclick = () => { B.settings.summary = b.dataset.v; persist(); drawSettings(); if (openId) initSummary(cardById(openId)); }));
$('#sDaily').onchange = () => { B.settings.dailyReminder = $('#sDaily').checked; persist(); drawDailyNudge(); };
$('#sBrowser').onchange = () => { B.settings.browser = $('#sBrowser').checked; persist(); toast(B.settings.browser ? "Claude's browser is on for new messages." : "Claude's browser is off. Claude won't open web pages from the board."); };
$('#sUsageWarn').onchange = () => { B.settings.usageWarn = $('#sUsageWarn').checked; persist(); };
$$('[data-goto]').forEach((b) => (b.onclick = () => showPane(b.dataset.goto)));
$('#sTour').onclick = () => { $('#setDlg').close(); openTour(); };
$('#setClose').onclick = () => $('#setDlg').close();
$('#openSettings').onclick = () => openSettings();
$('#themeQuick').onclick = () => {
  const dark = B.settings.theme === 'dark' || (B.settings.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  B.settings.theme = dark ? 'light' : 'dark'; applyAppearance(); persist();
};

// ---------- top bar ----------
$('#search').oninput = () => render();
$$('.tab').forEach((t) => (t.onclick = () => { view = t.dataset.view; render(); }));
$('#toggleTray').onclick = () => { B.settings.chatsTray = !B.settings.chatsTray; persist(); render(); };
$$('#trayScope button').forEach((b) => (b.onclick = () => { trayScope = b.dataset.scope; renderTray(); }));
$('#newChat').onclick = () => openNew();
addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key === 'n') { e.preventDefault(); openNew(); }
  if (mod && e.key === 'f') { e.preventDefault(); $('#search').focus(); }
  if (mod && e.key === ',') { e.preventDefault(); openSettings(); }
  if (mod && /^[1-9]$/.test(e.key) && B.projects[+e.key - 1]) { e.preventDefault(); switchProject(B.projects[+e.key - 1].id, null); }
  if (e.key === 'Escape' && openId && !$('dialog[open]') && document.activeElement?.id !== 'search') closeChat();
});

async function loadSessions(quiet) {
  try { sessions = await api.sessions(); } catch { if (!quiet) toast('Could not read your Claude chats.'); }
  render();
  refreshInsight(); refreshGit();
}

// ---------- where each branch stands, and Claude's open questions ----------
function cardBranch(card) { const s = sessionOf(card.sessionId); return s?.branch && s.branch !== 'HEAD' ? s.branch : ''; }
async function refreshGit(only, fresh = false) {
  const list = (only || B.cards.filter((c) => c.projectId === P().id)).filter((c) => c.cwd).map((c) => ({ cwd: c.cwd, branch: cardBranch(c), fresh }));
  if (!list.length) return;
  try {
    const res = await api.gitStatus(list);
    if (JSON.stringify(res) === JSON.stringify(Object.fromEntries(Object.keys(res).map((k) => [k, gitInfo[k]])))) return;
    Object.assign(gitInfo, res); render();
  } catch {}
}
function gitBadges(card) {
  const g = gitInfo[card.cwd + '|' + cardBranch(card)]; if (!g) return '';
  const out = [], m = g.mr;
  if (m) {
    const label = m.state === 'merged' ? 'Merged' : m.state === 'closed' ? 'Closed' : m.draft ? 'Draft' : 'Open';
    const cls = m.state === 'merged' ? 'merged' : m.state === 'closed' ? 'closed' : m.draft ? 'draft' : 'open';
    const ci = m.state === 'open' && m.pipeline ? `<span class="ci ${esc(m.pipeline)}" title="Pipeline: ${esc(m.pipeline)}"></span>` : '';
    out.push(`<span class="chip badge-git ${cls} link" data-url="${esc(m.url)}" title="${esc(label)} merge request ${esc(m.id)} on ${esc(g.branch)} · click to open">${ci}${esc(label)} ${esc(m.id)}</span>`);
  } else if (g.upstream && g.ahead) out.push(`<span class="chip badge-git push" title="${g.ahead} commit(s) on ${esc(g.branch)} not pushed yet">${g.ahead} to push</span>`);
  else if (g.upstream) out.push(`<span class="chip badge-git pushed" title="${esc(g.branch)} is pushed, no merge request yet">Pushed</span>`);
  else if (g.upstream === false) out.push(`<span class="chip badge-git local" title="${esc(g.branch)} exists only on this Mac">Local only</span>`);
  if (g.uncommitted) out.push(`<span class="chip badge-git dirty" title="${g.uncommitted} file(s) changed but not committed">✎ ${g.uncommitted}</span>`);
  return out.join('');
}
async function refreshInsight() {
  const ids = B.cards.map((c) => c.sessionId).filter(Boolean);
  if (!ids.length) return;
  try {
    const res = await api.insight(ids);
    if (JSON.stringify(res) === JSON.stringify(Object.fromEntries(ids.map((i) => [i, insight[i] ?? null])))) return;
    insight = res; render(); if (openId) drawQuick(cardById(openId));
  } catch {}
}
function liveAsk(card) { for (const [id, a] of asks) if (a.cardId === card.id) return [id, a]; return null; }
function openQuestion(card) {
  if (!card.sessionId || runs[card.id] || busyElsewhere.has(card.id) || answered.has(card.sessionId)) return null;
  return insight[card.sessionId] || null;
}
function questionBox(card) {
  const box = document.createElement('div'); box.className = 'qbox';
  box.onclick = (e) => e.stopPropagation();
  box.onpointerdown = () => (box.closest('.card').draggable = false);
  box.onpointerup = box.onmouseleave = () => { const c = box.closest('.card'); if (c) c.draggable = true; };
  const live = liveAsk(card);
  const btn = (label, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'qopt' + (cls ? ' ' + cls : ''); b.textContent = label; b.title = label; b.onclick = fn; return b; };
  if (live) {
    const [id, { toolName, input }] = live;
    box.classList.add('live');
    const opts = document.createElement('div'); opts.className = 'qopts';
    if (toolName === 'AskUserQuestion' && input?.questions?.length) {
      const q = input.questions[0];
      box.innerHTML = `<div class="qh">● Claude asks</div><p>${esc(q.question)}</p>`;
      if (input.questions.length === 1 && !q.multiSelect) for (const o of q.options || []) opts.append(btn(o.label, '', () => answerLive(id, true, { answers: { [q.question]: o.label } })));
      else opts.append(btn('Answer in chat', 'primary', () => openChat(card.id)));
    } else if (toolName.endsWith('browser_ask_user')) {
      box.innerHTML = `<div class="qh">● Claude needs you in the browser</div><p>${esc(input?.message || '')}</p>`;
      opts.append(btn('Open browser', 'primary', () => showBrowser(card.id)), btn("I'm done", '', () => answerLive(id, true)));
    } else if (toolName === 'ExitPlanMode') {
      box.innerHTML = '<div class="qh">● Plan ready for approval</div>';
      opts.append(btn('Approve plan', 'primary', () => { answerLive(id, true); card.mode = 'acceptEdits'; persist(); }), btn('Read plan', '', () => openChat(card.id)));
    } else {
      box.innerHTML = `<div class="qh">● Claude wants to use ${esc(toolName)}</div><code title="${esc(input?.command || toolSummary(toolName, input))}">${esc(input?.command || toolSummary(toolName, input))}</code>`;
      opts.append(btn('Allow', 'primary', () => answerLive(id, true)), btn('Deny', '', () => answerLive(id, false)));
    }
    box.append(opts);
    return box;
  }
  const q = openQuestion(card); if (!q) return null;
  box.innerHTML = `<div class="qh">Claude asks</div><p title="${esc(q.text)}">${esc(q.text)}</p>`;
  if (q.options?.length) { const opts = document.createElement('div'); opts.className = 'qopts'; q.options.forEach((o, i) => opts.append(btn(o, i === 0 ? 'primary' : '', () => quickSend(card, o)))); box.append(opts); }
  const inp = document.createElement('input'); inp.className = 'qreply'; inp.placeholder = 'Reply to Claude…  Enter to send';
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' && inp.value.trim()) quickSend(card, inp.value.trim()); };
  box.append(inp);
  return box;
}
function answerLive(id, allow, extra = {}) {
  api.respond({ id, allow, ...extra }); asks.delete(id); $(`.ask[data-id="${id}"]`)?.remove(); render();
}
async function quickSend(card, text) {
  if (runs[card.id]) return toast('Claude is still working on this chat.');
  if (busyElsewhere.has(card.id) && !confirm('Claude is still working on this chat in Claude Code. Send anyway?')) return;
  if (card.sessionId) answered.add(card.sessionId);
  clearTimeout(saveT); await api.save(B);
  try {
    await api.send({ cardId: card.id, text, images: [], mode: card.mode || B.settings.mode });
    toast(`Sent to "${card.title}"`);
    if (openId === card.id) { const d = document.createElement('div'); d.className = 'msg user'; d.textContent = text; append(d); showTyping(); drawQuick(card); }
  } catch (e) { if (card.sessionId) answered.delete(card.sessionId); toast(cleanErr(e)); }
  render();
}
// the same answers, above the message box of an open chat
function drawQuick(card) {
  const el = $('#quick'); el.innerHTML = '';
  const q = card && !preview.has(card.id) && openQuestion(card);
  el.hidden = !q; if (!q) return;
  el.innerHTML = `<div class="qh">Claude asks</div><p>${esc(q.text)}</p>`;
  if (q.options?.length) {
    const opts = document.createElement('div'); opts.className = 'qopts';
    q.options.forEach((o, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'qopt' + (i === 0 ? ' primary' : ''); b.textContent = o; b.onclick = () => quickSend(card, o); opts.append(b); });
    el.append(opts);
  }
}

(async () => {
  B = await api.get();
  runs = await api.runs();
  applyAppearance();
  expanded.add(B.activeProject);
  fillSelects();
  render();
  await loadSessions();
  refreshAccounts();
  setInterval(() => loadSessions(true), 60000);
  setInterval(() => refreshGit(null), 120000);
  setInterval(() => refreshInsight(), 20000);
  setInterval(() => { if (!dragging) render(); }, 60000);
})();

$('#chatBrowser').onclick = () => showBrowser(openId);

// ---------- live sync with Claude Code ----------
api.onBusy(({ cardId, busy }) => { if (busy) busyElsewhere.add(cardId); else busyElsewhere.delete(cardId); render(); if (cardId === openId) drawBusy(); });
api.busyList().then((l) => { l.forEach((id) => busyElsewhere.add(id)); render(); }).catch(() => {});
let extT = null;
api.onExternal(({ cardId }) => {
  const c = cardById(cardId); if (c) { c.lastActivity = Date.now(); }
  if (c?.sessionId) answered.delete(c.sessionId);
  clearTimeout(extT); extT = setTimeout(() => { refreshInsight(); render(); if (openId) drawQuick(cardById(openId)); }, 600);
});
function drawBusy() {
  let el = $('#busyNote'); const on = openId && busyElsewhere.has(openId) && !runs[openId];
  if (!on) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'busyNote'; el.className = 'busy-note'; $('#composer').before(el); }
  el.textContent = 'Claude is working on this chat in Claude Code right now. New messages appear here as they come.';
}

// ---------- usage: plan limits and the chats that use them ----------
let usage = { limits: null, tokens: null, top: 'today', warned: {} };
const fmtTok = (n) => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n || 0);
const barCls = (p) => (p >= 90 ? 'bad' : p >= 70 ? 'warn' : '');
function resetText(iso) {
  if (!iso) return ''; const ms = Date.parse(iso) - Date.now(); if (!(ms > 0)) return 'resets soon';
  const h = Math.floor(ms / 3600000), m = Math.round((ms % 3600000) / 60000);
  if (h < 24) return `resets in ${h ? h + 'h ' : ''}${m}m`;
  return 'resets ' + new Date(iso).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}
async function loadLimits(fresh = false) {
  try { usage.limits = await api.usageLimits({ fresh }); } catch { return; }
  drawUsageMini(); if ($('#usageDlg').open) drawUsageAccts();
  // close to the limit while another account still has room? suggest switching
  const act = usage.limits[B.activeAccount], five = act?.windows?.[0];
  if (B.settings.usageWarn !== false && five && five.pct >= 90 && !usage.warned[B.activeAccount + five.resetsAt]) {
    const alt = B.accounts.find((a) => a.id !== B.activeAccount && usage.limits[a.id]?.windows?.[0]?.pct < 70);
    usage.warned[B.activeAccount + five.resetsAt] = true;
    toast(`${accountName(B.activeAccount)} is at ${Math.round(five.pct)}% of its 5-hour limit (${resetText(five.resetsAt)}).${alt ? ` "${alt.name}" still has room: switch accounts in the top left.` : ''}`, 9000);
  }
}
function accountName(id) { return B.accounts.find((a) => a.id === id)?.name || 'This account'; }
function drawUsageMini() {
  const l = usage.limits?.[B.activeAccount];
  const set = (bar, txt, w) => { const p = w ? Math.round(w.pct) : null; $(bar).style.width = (p ?? 0) + '%'; $(bar).className = p == null ? '' : barCls(p); $(txt).textContent = p == null ? '–' : p + '%'; };
  set('#um5', '#um5t', l?.windows?.find((w) => w.label.startsWith('Current')));
  set('#umW', '#umWt', l?.windows?.find((w) => w.label === 'This week · all models'));
  $('#usageMini').title = l?.ok === false ? 'Usage unavailable: ' + l.error : l && !l.available ? 'Plan limits do not apply to this account (API key)' : 'Your Claude usage · click for details';
}
function drawUsageAccts() {
  const el = $('#usageAccts'); el.innerHTML = '';
  for (const a of B.accounts) {
    const l = usage.limits?.[a.id], d = document.createElement('div'); d.className = 'u-acct' + (a.id === B.activeAccount ? ' active' : '');
    d.innerHTML = `<div class="u-acct-h"><b>${esc(a.name)}</b><span class="note">${esc(l?.email || '')}${l?.plan ? ' · ' + esc(l.plan) + ' plan' : ''}${a.id === B.activeAccount ? ' · in use' : ''}</span></div>`;
    if (!l) d.insertAdjacentHTML('beforeend', '<p class="note">Loading…</p>');
    else if (!l.ok) d.insertAdjacentHTML('beforeend', `<p class="note">Could not read usage: ${esc(l.error)}</p>`);
    else if (!l.available) d.insertAdjacentHTML('beforeend', '<p class="note">Plan limits do not apply to this account (API key or cloud provider).</p>');
    else {
      for (const w of l.windows) d.insertAdjacentHTML('beforeend', `<div class="u-win"><span>${esc(w.label)}</span><span class="u-bar"><i class="${barCls(w.pct)}" style="width:${Math.min(100, w.pct)}%"></i></span><b>${Math.round(w.pct)}%</b><small>${esc(resetText(w.resetsAt))}</small></div>`);
      if (l.extra) d.insertAdjacentHTML('beforeend', `<div class="u-win"><span>Extra usage this month</span><span class="u-bar"><i style="width:${Math.min(100, l.extra.pct || 0)}%"></i></span><b>${Math.round(l.extra.pct || 0)}%</b><small>${l.extra.used ?? 0} of ${l.extra.limit ?? '∞'} ${esc(l.extra.currency)}</small></div>`);
    }
    el.append(d);
  }
}
async function loadTokens() {
  try { usage.tokens = await api.usageTokens(); } catch { return; }
  if ($('#usageDlg').open) drawTokens();
}
function drawTokens() {
  const t = usage.tokens; if (!t) { $('#usageDays').innerHTML = '<p class="note">Counting your chats…</p>'; return; }
  $('#usageTotals').textContent = `· today ${fmtTok(t.today)} · 7 days ${fmtTok(t.week)}`;
  const max = Math.max(1, ...t.days.map((d) => d.tokens)), today = t.days[t.days.length - 1].day;
  $('#usageDays').innerHTML = t.days.map((d) => `<div class="u-day${d.day === today ? ' today' : ''}" title="${fmtTok(d.tokens)} tokens"><span class="col" style="height:${Math.max(2, Math.round((d.tokens / max) * 80))}px"></span><b>${fmtTok(d.tokens)}</b><span>${new Date(d.day + 'T12:00').toLocaleDateString('en-GB', { weekday: 'short' })}</span></div>`).join('');
  const models = Object.entries(t.byModel).sort((a, b) => b[1] - a[1]), tot = models.reduce((a, b) => a + b[1], 0) || 1;
  $('#usageModels').textContent = models.length ? 'By model: ' + models.map(([m, n]) => `${m} ${Math.round((n / tot) * 100)}%`).join(' · ') : '';
  const list = usage.top === 'today' ? t.topToday : t.topWeek, total = usage.top === 'today' ? t.today : t.week;
  const el = $('#usageTop'); el.innerHTML = list.length ? '' : '<p class="note">No chats yet.</p>';
  for (const x of list) {
    const n = x[usage.top], r = document.createElement('div'); r.className = 'u-top';
    r.innerHTML = `<span class="key">${esc(x.key || '')}</span><span class="t" title="${esc(x.title)}">${esc(x.title)}</span><span class="u-bar"><i style="width:${Math.round((n / Math.max(1, total)) * 100)}%"></i></span><b>${fmtTok(n)}</b>`;
    r.onclick = () => { $('#usageDlg').close(); if (x.cardId && cardById(x.cardId)) openChat(x.cardId); else if (x.sessionId) { const s = sessionOf(x.sessionId); if (s) openSessionPreview(s); } };
    el.append(r);
  }
}
$('#usageMini').onclick = () => { $('#usageDlg').showModal(); drawUsageAccts(); drawTokens(); loadLimits(); loadTokens(); };
$('#usageClose').onclick = () => $('#usageDlg').close();
$('#usageRefresh').onclick = () => { usage.limits = null; drawUsageAccts(); loadLimits(true); loadTokens(); };
$$('#usageTopSeg button').forEach((b) => (b.onclick = () => { usage.top = b.dataset.v; $$('#usageTopSeg button').forEach((x) => x.classList.toggle('on', x === b)); drawTokens(); }));
setTimeout(() => { loadLimits(); loadTokens(); }, 2500);
setInterval(() => loadLimits(), 5 * 60000);
setInterval(() => loadTokens(), 10 * 60000);
api.onRunState(({ state }) => { if (state === 'idle' || state === null) { clearTimeout(usage.t); usage.t = setTimeout(() => loadLimits(), 3000); } });

// ---------- plain-language chat summaries ----------
const SUM_LONG = 50;                                  // messages before a chat counts as "long"
const sumState = { sid: null, req: 0, data: null };
async function initSummary(card) {
  // only ever runs when you press ✦ Summary
  const btn = $('#chatSummary');
  $('#sumBox').hidden = true; $('#sumBody').innerHTML = '';
  sumState.sid = card?.sessionId || null; sumState.data = null;
  btn.hidden = B.settings.summary === 'off' || !sumState.sid;
}
async function makeSummary(card, fresh = false) {
  const req = ++sumState.req, sid = card.sessionId, box = $('#sumBox'), body = $('#sumBody');
  box.hidden = false; box.classList.remove('folded');
  body.className = 'sum-body loading';
  body.innerHTML = '<p class="note">Reading Claude\'s last reply and putting it in plain words…</p>';
  $('#sumMeta').textContent = 'writing…'; $('#sumRefresh').disabled = true;
  try {
    const r = await api.summary({ sessionId: sid, title: card.title, lang: B.settings.dailyLang || 'en', fresh, reqId: req });
    if (sumState.sid !== sid) return;
    sumState.data = r; showSummary(r, r.count);
  } catch (e) { if (sumState.sid === sid) { body.className = 'sum-body'; body.innerHTML = `<p class="sysline err">${esc(cleanErr(e))}</p>`; $('#sumMeta').textContent = ''; } }
  finally { $('#sumRefresh').disabled = false; }
}
function showSummary(r, total) {
  $('#sumBox').hidden = false;
  const b = $('#sumBody'); b.className = 'sum-body'; b.innerHTML = md(r.text);
  const extra = (total ?? r.count) - r.count;
  $('#sumMeta').textContent = `${r.earlier ? 'previous reply (Claude is still on your latest message) · ' : ''}${ago(r.at) === 'now' ? 'just now' : ago(r.at) + ' ago'}${extra > 0 ? ` · ${extra} new message${extra === 1 ? '' : 's'} since` : ''}`;
}
api.onSummary(({ sessionId, text }) => {
  if (sessionId !== sumState.sid || !text) return;
  const b = $('#sumBody'); b.className = 'sum-body loading'; b.innerHTML = md(text);
});
$('#chatSummary').onclick = () => {
  const card = cardById(openId); if (!card?.sessionId) return;
  const box = $('#sumBox');
  if (!box.hidden) { box.hidden = true; return; }
  makeSummary(card); // cached on the Mac until Claude writes something new
};
$('#sumRefresh').onclick = () => { const c = cardById(openId); if (c) makeSummary(c, true); };
$('#sumToggle').onclick = () => { $('#sumBox').hidden = true; };

// ---------- daily sync reminder ----------
function dayKey(d = new Date()) { return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }
function drawDailyNudge() {
  const d = new Date(), wk = d.getDay() > 0 && d.getDay() < 6;
  const on = B?.settings && B.settings.dailyReminder !== false && wk && d.getHours() >= 6 && d.getHours() < 13 && B.settings.lastDaily !== dayKey();
  $('#dailyBtn').classList.toggle('nudge', !!on);
  $('#dailyBtn').title = on ? 'Good morning! Write your daily sync update' : 'Write my daily sync update';
}
setInterval(drawDailyNudge, 10 * 60000);

// ---------- welcome tour ----------
const REC = { summary: true, autoMove: true, dailyReminder: true, browser: true, usageWarn: true, autoModel: true, menuBar: true, phone: false };
const FEAT = [['summary', '#ofSummary'], ['autoMove', '#ofAuto'], ['dailyReminder', '#ofDaily'], ['browser', '#ofBrowser'], ['phone', '#ofPhone'], ['usageWarn', '#ofUsage'], ['autoModel', '#ofModel'], ['menuBar', '#ofMenuBar']];
const tour = { step: 0, pick: null, phoneWas: false };
async function openTour() {
  const s = B.settings;
  let ph = { enabled: false }; try { ph = await api.remoteStatus(); } catch {}
  tour.phoneWas = !!ph.enabled;
  tour.pick = { summary: (s.summary || 'auto') !== 'off', autoMove: s.autoMove !== false, dailyReminder: s.dailyReminder !== false, browser: s.browser !== false, usageWarn: s.usageWarn !== false, autoModel: (s.model || 'auto') === 'auto', menuBar: s.menuBar !== false && s.notify !== false, phone: tour.phoneWas };
  $('#onbDots').innerHTML = $$('.onb-step').map(() => '<i></i>').join('');
  const o = $('#onb'); o.classList.remove('leaving'); o.hidden = false;
  drawPicks(); tourGo(0);
}
function drawPicks() {
  for (const [k, sel] of FEAT) { const i = $(sel); i.checked = !!tour.pick[k]; i.closest('.feat').classList.toggle('on', i.checked); }
}
for (const [k, sel] of FEAT) $(sel).onchange = () => { tour.pick[k] = $(sel).checked; drawPicks(); };
function tourGo(n, back = false) {
  tour.step = Math.max(0, Math.min($$('.onb-step').length - 1, n));
  $$('.onb-step').forEach((el) => {
    const on = +el.dataset.step === tour.step;
    el.hidden = !on; el.classList.remove('in', 'back');
    if (on) { void el.offsetWidth; el.classList.add('in'); if (back) el.classList.add('back'); }
  });
  $$('#onbDots i').forEach((d, i) => d.classList.toggle('on', i === tour.step));
  if (tour.step === 3) drawTourAccounts();
  if (tour.step === 4) applyTour();
}
function drawTourAccounts() {
  const el = $('#onbAccts'); el.innerHTML = '';
  B.accounts.forEach((a, i) => {
    const info = acctInfo[a.id], d = document.createElement('div');
    d.className = 'onb-acct' + (a.id === B.activeAccount ? ' on' : ''); d.style.animationDelay = i * 0.08 + 's';
    d.innerHTML = `<span class="avatar">${esc(a.name[0].toUpperCase())}</span><span><b>${esc(a.name)}</b><small>${info ? (info.loggedIn ? esc(info.email || 'Signed in') : 'Not signed in yet') : 'Checking…'}</small></span>${a.id === B.activeAccount ? '<span class="tag">IN USE</span>' : ''}`;
    el.append(d);
  });
}
async function applyTour() {
  const p = tour.pick, s = B.settings;
  s.summary = p.summary ? 'tap' : 'off';
  s.autoMove = p.autoMove; s.dailyReminder = p.dailyReminder; s.browser = p.browser; s.usageWarn = p.usageWarn;
  s.model = p.autoModel ? 'auto' : (!s.model || s.model === 'auto' ? 'default' : s.model);
  s.menuBar = p.menuBar; s.notify = p.menuBar;
  persist(); drawDailyNudge();
  const on = [p.summary && 'the ✦ Summary button', p.autoMove && 'cards that move themselves', p.dailyReminder && 'the daily sync reminder', p.browser && "Claude's browser", p.phone && 'your phone', p.usageWarn && 'usage warnings', p.autoModel && 'auto model', p.menuBar && 'the menu bar and notifications'].filter(Boolean);
  $('#onbSummary').textContent = on.length ? `Turned on: ${on.join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : 'Everything extra is off. Claude Board is just your board now.';
  $('#onbPhone').hidden = true;
  if (p.phone !== tour.phoneWas || p.phone) {
    try {
      const st = await api.remoteSet(p.phone); tour.phoneWas = p.phone;
      if (p.phone && st.qr && tour.step === 4) { $('#onbQr').src = st.qr; $('#onbPhone').hidden = false; }
    } catch (e) { toast(cleanErr(e)); }
  }
}
function closeTour(then) {
  B.settings.onboarded = 1; persist();
  const o = $('#onb'); o.classList.add('leaving');
  setTimeout(() => { o.hidden = true; o.classList.remove('leaving'); then?.(); }, 480);
}
$$('#onb [data-next]').forEach((b) => (b.onclick = () => tourGo(tour.step + 1)));
$$('#onb [data-back]').forEach((b) => (b.onclick = () => tourGo(tour.step - 1, true)));
$('#onbRec').onclick = () => {
  tour.pick = { ...REC, phone: tour.pick.phone };
  $$('.feat').forEach((f, i) => { f.classList.remove('on'); setTimeout(() => drawPicks(), 0); f.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.04)' }, { transform: 'scale(1)' }], { duration: 380, delay: i * 70, easing: 'ease-out' }); });
  toast('Recommended setup selected. Phone access is up to you: it needs the same Wi-Fi.');
};
$('#onbSkip').onclick = async () => { tour.pick = { ...REC, phone: tour.phoneWas }; await applyTour(); closeTour(); };
$('#onbFinish').onclick = () => { closeTour(); toast('You can take the tour any time from Settings → Features.', 4500); };
$('#onbTour').onclick = () => { const pick = { ...tour.pick }; closeTour(() => startCoach(pick)); };
$('#onbAddAcct').onclick = async () => { await applyTour(); closeTour(() => { openSettings('accounts'); setTimeout(() => $('#newAcctName').focus(), 50); }); };
addEventListener('keydown', (e) => {
  if ($('#onb').hidden) return;
  if (e.key === 'ArrowRight' && !e.target.closest('input')) tourGo(tour.step + 1);
  if (e.key === 'ArrowLeft' && !e.target.closest('input')) tourGo(tour.step - 1, true);
}, true);
const tourWait = setInterval(() => { if (!B) return; clearInterval(tourWait); { const n = B.cards.length; B.cards = B.cards.filter((c) => !(c.draft && !c.sessionId)); if (B.cards.length !== n) { persist(); render(); } } drawDailyNudge(); if (!B.settings.onboarded) openTour(); }, 120);

// ---------- out of limit: one-click switch to another account ----------
const limitSeen = new Set();
let limitCtx = null;
api.onLimit(async (d) => {
  const key = d.accountId + '|' + (d.resetsAt || Math.floor(Date.now() / 600000));
  if (limitSeen.has(key)) return; limitSeen.add(key);
  limitCtx = d;
  await Promise.all([loadLimits(true).catch(() => {}), refreshAccounts().catch(() => {})]);
  drawLimit();
  if (!$('#limitDlg').open) $('#limitDlg').showModal();
});
function drawLimit() {
  const d = limitCtx; if (!d) return;
  const kind = { five_hour: '5-hour', seven_day: 'weekly', seven_day_opus: 'weekly Opus', seven_day_sonnet: 'weekly Sonnet' }[d.kind] || '';
  $('#limitTitle').textContent = `${d.accountName} is out of ${kind ? kind + ' ' : ''}usage`;
  const when = d.resetsAt ? new Date(d.resetsAt * (d.resetsAt < 1e12 ? 1000 : 1)) : null;
  $('#limitSub').textContent = `${cardById(d.cardId) ? `"${cardById(d.cardId).title}" stopped. ` : ''}${when ? `It resets ${when.toDateString() === new Date().toDateString() ? 'at' : 'on'} ${when.toLocaleString([], when.toDateString() === new Date().toDateString() ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.` : (d.note?.match(/resets [^·"\\]+/i) ? 'It ' + d.note.match(/resets [^·"\\]+/i)[0].trim() + '.' : 'It resets after a while.')} Continue right away with another account:`;
  const el = $('#limitAccts'); el.innerHTML = '';
  const others = B.accounts.filter((a) => a.id !== d.accountId).map((a) => {
    const l = usage.limits?.[a.id], w = l?.windows?.[0], pct = w ? Math.round(w.pct) : null;
    return { a, pct, ok: acctInfo[a.id]?.loggedIn !== false };
  }).sort((x, y) => (y.ok - x.ok) || ((x.pct ?? 50) - (y.pct ?? 50)));
  if (!others.length) { el.innerHTML = '<p class="note">You only have one Claude account in Claude Board. Add another one to keep going.</p>'; $('#limitAdd').className = 'btn accent'; return; }
  $('#limitAdd').className = 'btn ghost';
  others.forEach((o, i) => {
    const r = document.createElement('div'); r.className = 'lim-acct' + (i === 0 && o.ok && (o.pct ?? 0) < 95 ? ' best' : '');
    r.innerHTML = `<span class="avatar">${esc(o.a.name[0].toUpperCase())}</span><span class="who"><b>${esc(o.a.name)}</b><small>${!o.ok ? 'Not signed in' : o.pct == null ? (acctInfo[o.a.id]?.email ? esc(acctInfo[o.a.id].email) : 'Signed in') : `${o.pct}% of 5-hour limit used`}</small></span>${o.pct != null ? `<span class="mini"><i style="width:${o.pct}%;background:${o.pct >= 90 ? 'var(--danger)' : o.pct >= 70 ? 'var(--warn)' : 'var(--ok)'}"></i></span>` : ''}`;
    const b = document.createElement('button'); b.type = 'button';
    if (!o.ok) { b.className = 'btn'; b.textContent = 'Sign in'; b.onclick = () => { $('#limitDlg').close(); openSettings('accounts'); login(o.a.id); }; }
    else { b.className = 'btn ' + (r.classList.contains('best') ? 'accent' : ''); b.textContent = cardById(d.cardId) ? 'Switch & continue' : 'Switch'; b.onclick = () => limitSwitch(o.a.id); }
    r.append(b); el.append(r);
  });
}
async function limitSwitch(id) {
  const d = limitCtx; $('#limitDlg').close();
  try {
    await api.switchContinue({ accountId: id, cardId: d?.cardId, resume: !!cardById(d?.cardId) });
    B.activeAccount = id; renderNav(); drawAccounts(); drawUsageMini();
    toast(`Switched to ${accountName(id)}.${cardById(d?.cardId) ? ' Claude is carrying on where it stopped.' : ''}`, 5000);
  } catch (e) { toast(cleanErr(e)); }
}
$('#limitWait').onclick = () => $('#limitDlg').close();
$('#limitAdd').onclick = () => { $('#limitDlg').close(); openSettings('accounts'); setTimeout(() => $('#newAcctName').focus(), 50); };

// ---------- model ----------
$('#sModel').onchange = () => { B.settings.model = $('#sModel').value; persist(); };

// ---------- menu bar, dock, notifications ----------
$('#sMenuBar').onchange = () => { B.settings.menuBar = $('#sMenuBar').checked; if (!B.settings.menuBar) B.settings.hideDock = false; persist(); drawSettings(); };
$('#sHideDock').onchange = () => { B.settings.hideDock = $('#sHideDock').checked; if (B.settings.hideDock) B.settings.menuBar = true; persist(); drawSettings(); };
$('#sNotify').onchange = () => { B.settings.notify = $('#sNotify').checked; persist(); drawNotif(); };
$('#sSounds').onchange = () => { B.settings.sounds = $('#sSounds').checked; persist(); drawNotif(); };

// ---------- Settings → Notifications ----------
const NT_EVENTS = [
  { k: 'permission', name: 'Needs approval', note: 'Claude wants to run a command or edit a file.', tone: 'permission' },
  { k: 'question', name: 'Has a question', note: 'Claude asks you something, or needs you in its browser.', tone: 'question' },
  { k: 'done', name: 'Finished', note: 'Claude is done and the reply is ready.', tone: 'done' },
  { k: 'error', name: 'Stopped with a problem', note: 'An error, or the account ran out of usage.', tone: 'question' },
];
let ntTones = null;
// fills in defaults (same as main.mjs notifSettings) and returns the live settings object
function notif() {
  const n = (B.settings.notif ||= {});
  n.events ||= {}; for (const e of NT_EVENTS) n.events[e.k] = { popup: true, sound: true, tone: e.tone, ...n.events[e.k] };
  n.quiet = { on: false, from: '22:00', to: '08:00', ...n.quiet }; n.mutedProjects ||= [];
  for (const [k, v] of Object.entries({ volume: 0.7, popupFocused: false, soundFocused: true, details: true, remind: 0 })) if (n[k] === undefined) n[k] = v;
  return n;
}
async function drawNotif() {
  ntTones ||= await api.soundTones().catch(() => []);
  const s = B.settings, n = notif(), popOn = s.notify !== false, soundOn = s.sounds !== false;
  $('#sNotify').checked = popOn; $('#sSounds').checked = soundOn;
  $('#nVolume').value = n.volume; $('#nVolume').disabled = !soundOn;
  $('#nSoundFocused').checked = n.soundFocused; $('#nPopupFocused').checked = n.popupFocused; $('#nDetails').checked = n.details;
  $('#nRemind').value = String(n.remind); $('#nQuiet').checked = n.quiet.on; $('#nQuietFrom').value = n.quiet.from; $('#nQuietTo').value = n.quiet.to;
  $('#nEvents').innerHTML = `<div class="nt-h"></div><div class="nt-h">Pop-up</div><div class="nt-h">Sound</div><div class="nt-h">Tone</div>` + NT_EVENTS.map((e) => {
    const ev = n.events[e.k];
    return `<div class="nt-name"><b>${esc(e.name)}</b><p>${esc(e.note)}</p></div>
      <label class="switch${popOn ? '' : ' off'}"><input type="checkbox" data-ev="${e.k}" data-f="popup"${ev.popup ? ' checked' : ''}${popOn ? '' : ' disabled'}><span></span></label>
      <label class="switch${soundOn ? '' : ' off'}"><input type="checkbox" data-ev="${e.k}" data-f="sound"${ev.sound ? ' checked' : ''}${soundOn ? '' : ' disabled'}><span></span></label>
      <div class="row"><select data-ev="${e.k}" data-f="tone"${soundOn && ev.sound ? '' : ' disabled'}>${ntTones.map((t) => `<option value="${esc(t.id)}"${t.id === ev.tone ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <button class="btn icon-play" type="button" data-play="${e.k}" title="Play" aria-label="Play the ${esc(e.name)} sound"${soundOn ? '' : ' disabled'}>▶</button></div>`;
  }).join('');
  $$('#nEvents [data-ev]').forEach((el) => (el.onchange = () => {
    const ev = notif().events[el.dataset.ev]; ev[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value; persist();
    if (el.dataset.f === 'tone') api.previewSound({ tone: el.value, volume: notif().volume });
    drawNotif();
  }));
  $$('#nEvents [data-play]').forEach((b) => (b.onclick = () => api.previewSound({ tone: notif().events[b.dataset.play].tone, volume: notif().volume })));
  $('#nProjects').innerHTML = B.projects.map((p) => `<div class="set-row"><div><b>${esc(p.name)}</b></div><label class="switch"><input type="checkbox" data-proj="${esc(p.id)}"${n.mutedProjects.includes(p.id) ? '' : ' checked'}><span></span></label></div>`).join('');
  $$('#nProjects [data-proj]').forEach((el) => (el.onchange = () => {
    const m = notif().mutedProjects, i = m.indexOf(el.dataset.proj);
    if (el.checked && i >= 0) m.splice(i, 1); if (!el.checked && i < 0) m.push(el.dataset.proj); persist();
  }));
}
const ntSet = (f, v) => { notif()[f] = v; persist(); };
$('#nVolume').onchange = () => { const v = Number($('#nVolume').value); ntSet('volume', v); api.previewSound({ tone: notif().events.done.tone, volume: v }); };
$('#nSoundFocused').onchange = () => ntSet('soundFocused', $('#nSoundFocused').checked);
$('#nPopupFocused').onchange = () => ntSet('popupFocused', $('#nPopupFocused').checked);
$('#nDetails').onchange = () => ntSet('details', $('#nDetails').checked);
$('#nRemind').onchange = () => ntSet('remind', Number($('#nRemind').value));
const ntQuiet = () => { notif().quiet = { on: $('#nQuiet').checked, from: $('#nQuietFrom').value || '22:00', to: $('#nQuietTo').value || '08:00' }; persist(); };
$('#nQuiet').onchange = ntQuiet; $('#nQuietFrom').onchange = ntQuiet; $('#nQuietTo').onchange = ntQuiet;
$('#nTest').onclick = () => { api.testNotification('done'); toast('Sent. If no banner shows, allow Claude Board in System Settings → Notifications.'); };
api.onShell(({ cmd, cardId }) => { if (cmd === 'open' && cardById(cardId)) openChat(cardId); if (cmd === 'new') openNew(); if (cmd === 'update') openUpdate(); if (cmd === 'updatePrompt') promptUpdate(); });

// ---------- review what Claude changed ----------
const chg = { list: [], sel: null, cardId: null };
async function refreshChanges(card) {
  const b = $('#chatChanges'); b.hidden = true;
  if (!card?.sessionId) return;
  try {
    const l = await api.changes(card.id); if (openId !== card.id) return;
    const open = l.filter((f) => f.root && f.status !== 'committed' && !f.kept);
    b.hidden = !l.some((f) => f.root && f.status !== 'committed');
    b.textContent = open.length ? `± ${open.length} change${open.length === 1 ? '' : 's'}` : '± Changes ✓';
    b.title = open.length ? 'Review the files Claude changed in this chat' : 'All changes kept';
  } catch {}
}
async function openChanges(card) {
  chg.cardId = card.id; chg.sel = null;
  $('#chgFiles').innerHTML = '<p class="note">Reading the changes…</p>'; $('#chgDiff').innerHTML = ''; $('#chgSum').textContent = '';
  $('#chgDlg').showModal();
  await loadChanges();
}
async function loadChanges() {
  try { chg.list = (await api.changes(chg.cardId)).sort((a, b) => (!a.root) - (!b.root)); } catch (e) { $('#chgFiles').innerHTML = `<p class="sysline err">${esc(cleanErr(e))}</p>`; return; }
  const live = chg.list.filter((f) => f.root && f.status !== 'committed');
  const outside = chg.list.filter((f) => !f.root);
  const adds = live.reduce((a, f) => a + f.adds, 0), dels = live.reduce((a, f) => a + f.dels, 0);
  $('#chgSum').textContent = live.length ? `${live.length} file${live.length === 1 ? '' : 's'} · +${adds} −${dels}${chg.list.length - live.length - outside.length > 0 ? ` · ${chg.list.length - live.length - outside.length} already committed` : ''}${outside.length ? ` · ${outside.length} outside git` : ''}` : chg.list.length ? 'Nothing left to review: everything is committed.' : '';
  const el = $('#chgFiles'); el.innerHTML = chg.list.length ? '' : '<p class="note">No files.</p>';
  for (const f of chg.list) {
    const r = document.createElement('div'); r.className = 'chg-file' + (chg.sel === f.file ? ' on' : '');
    const st = f.status === 'committed' ? 'committed' : f.kept ? 'kept' : f.status;
    r.innerHTML = `<span class="cst ${st}">${st.toUpperCase()}</span><span class="nm" title="${esc(f.file)}">${esc(f.rel)}</span><span class="n"><span class="a">+${f.adds}</span> <span class="d">−${f.dels}</span></span>`;
    r.onclick = () => { chg.sel = f.file; loadChangesView(); };
    el.append(r);
  }
  if (!chg.sel && live[0]) chg.sel = live[0].file;
  loadChangesView();
  const c = cardById(chg.cardId); if (c && openId === c.id) refreshChanges(c);
}
function loadChangesView() {
  $$('#chgFiles .chg-file').forEach((r, i) => r.classList.toggle('on', chg.list[i]?.file === chg.sel));
  const f = chg.list.find((x) => x.file === chg.sel), el = $('#chgDiff');
  if (!f) { el.innerHTML = `<p class="note" style="padding:14px">${chg.list.length ? 'Pick a file.' : 'Claude has not changed any files in this chat.'}</p>`; return; }
  const can = f.root && f.status !== 'committed';
  el.innerHTML = `<div class="bar"><b title="${esc(f.file)}">${esc(f.rel)}</b>${can && !f.kept ? '<button class="btn sm accent" data-a="keep">Keep</button>' : ''}${can ? '<button class="btn sm ghost danger-text" data-a="undo">Undo</button>' : ''}</div><pre></pre>`;
  const pre = el.querySelector('pre');
  if (!f.diff) pre.innerHTML = `<span class="ln-m">${f.status === 'committed' ? 'This change is already committed.' : f.status === 'outside' ? 'This file is not in a git repository, so there is nothing to compare with.' : 'No difference to show.'}</span>`;
  else pre.innerHTML = f.diff.split('\n').filter((l) => !/^(diff --git|index |new file mode|deleted file mode)/.test(l)).map((l) => `<span class="${l.startsWith('@@') ? 'ln-h' : l.startsWith('+++') || l.startsWith('---') ? 'ln-m' : l.startsWith('+') ? 'ln-a' : l.startsWith('-') ? 'ln-d' : ''}">${esc(l) || ' '}</span>`).join('');
  el.querySelector('[data-a=keep]')?.addEventListener('click', async () => { try { await api.keepChange({ cardId: chg.cardId, file: f.file }); toast(`Kept ${f.rel}. It is staged for your next commit.`); loadChanges(); } catch (e) { toast(cleanErr(e)); } });
  el.querySelector('[data-a=undo]')?.addEventListener('click', async () => {
    if (!confirm(f.status === 'added' ? `Undo "${f.rel}"? It is a new file, so it moves to the Trash.` : `Undo all changes to "${f.rel}"? It goes back to the last commit.`)) return;
    try { const r = await api.undoChange({ cardId: chg.cardId, file: f.file }); toast(r === 'trashed' ? `Moved ${f.rel} to the Trash.` : `Put ${f.rel} back to the last commit.`); chg.sel = null; loadChanges(); } catch (e) { toast(cleanErr(e)); }
  });
}
$('#chatChanges').onclick = () => { const c = cardById(openId); if (c) openChanges(c); };
$('#chgClose').onclick = () => $('#chgDlg').close();
$('#chgKeepAll').onclick = async () => {
  const todo = chg.list.filter((f) => f.root && f.status !== 'committed' && !f.kept);
  for (const f of todo) { try { await api.keepChange({ cardId: chg.cardId, file: f.file }); } catch (e) { toast(cleanErr(e)); break; } }
  toast(todo.length ? `Kept ${todo.length} file${todo.length === 1 ? '' : 's'}.` : 'Nothing to keep.'); loadChanges();
};
api.onRunState(({ cardId, state }) => { if ((!state || state === 'idle') && cardId === openId) setTimeout(() => refreshChanges(cardById(openId)), 900); });

// ---------- repeating chats ----------
const DAYN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function schedLabel(s) { if (!s?.every) return ''; return s.every === 'hour' ? `hourly :${(s.time || '00:00').slice(3)}` : `${{ day: 'daily', weekday: 'weekdays', week: DAYN[+(s.day ?? 1)] }[s.every]} ${s.time || '09:00'}`; }
let schedCard = null;
function openSchedule(card) {
  schedCard = card; const s = card.schedule || {};
  $('#scEvery').value = s.every || 'day'; $('#scDay').value = String(s.day ?? 1); $('#scTime').value = s.time || '09:00';
  $('#scText').value = s.prompt || (card.sessionId ? '' : card.prompt || '');
  $$('#scFresh button').forEach((b) => b.classList.toggle('on', b.dataset.v === (s.fresh ? '1' : '0')));
  drawSched(); $('#schedDlg').showModal();
}
function drawSched() {
  const ev = $('#scEvery').value; $('#scDay').hidden = ev !== 'week'; $('#scTime').hidden = !ev;
  $('#scNext').textContent = ev ? (B.settings.menuBar === false ? 'Tip: keep the menu bar icon on so Claude Board keeps running when you close the window.' : 'Runs while Claude Board is running; closing the window keeps it in the menu bar.') : 'Repeating is off for this chat.';
}
$('#scEvery').onchange = drawSched;
$$('#scFresh button').forEach((b) => (b.onclick = () => $$('#scFresh button').forEach((x) => x.classList.toggle('on', x === b))));
$('#scCancel').onclick = () => $('#schedDlg').close();
$('#scSave').onclick = async () => {
  const ev = $('#scEvery').value, text = $('#scText').value.trim();
  if (ev && !text && !schedCard.prompt) { toast('Write the message Claude should get each time.'); return; }
  const sched = ev ? { every: ev, time: $('#scTime').value || '09:00', day: +$('#scDay').value, fresh: $('#scFresh .on')?.dataset.v === '1', prompt: text } : null;
  try {
    const r = await api.setSchedule({ cardId: schedCard.id, schedule: sched });
    schedCard.schedule = r; persist(); render(); $('#schedDlg').close();
    toast(r ? `Repeats ${schedLabel(r)}. Next run ${new Date(r.next).toLocaleString([], { weekday: 'long', hour: '2-digit', minute: '2-digit' })}.` : 'Stopped repeating.');
  } catch (e) { toast(cleanErr(e)); }
};

// ---------- planning tools: Plane, Linear, Jira, GitHub, GitLab ----------
var pl = { tools: [], tool: null, projects: [], issues: [], picked: new Set(), who: 'mine', open: null };
function ticketOf(c) { return c?.ticket || (c?.plane ? { provider: 'plane', project: { id: c.plane.projectId }, issueId: c.plane.issueId, ident: c.plane.ident, link: c.plane.link } : null); }
const TOOL_NAMES = { plane: 'Plane', linear: 'Linear', jira: 'Jira', github: 'GitHub', gitlab: 'GitLab' };
function toolName(id) { return pl?.tools?.find((t) => t.id === id)?.name || TOOL_NAMES[id] || 'the ticket'; }
// the tools' own marks, drawn as SVG so nothing is downloaded at runtime
const TOOL_LOGOS = {
  plane: '<svg viewBox="0 0 24 24"><path fill="#3f76ff" d="M3 3h9v9H3z"/><path fill="#3f76ff" opacity=".75" d="M7.5 7.5h9v9h-9z"/><path fill="#3f76ff" opacity=".5" d="M12 12h9v9h-9z"/></svg>',
  linear: '<svg viewBox="0 0 24 24"><path fill="#5e6ad2" d="M2.886 4.18A11.982 11.982 0 0 1 11.99 0C18.624 0 24 5.376 24 12.009c0 3.64-1.62 6.903-4.18 9.105L2.887 4.18ZM1.817 5.626l16.556 16.556c-.524.33-1.075.62-1.65.866L.951 7.277c.247-.575.537-1.126.866-1.65ZM.322 9.163l14.515 14.515c-.71.172-1.443.282-2.195.322L0 11.358a12 12 0 0 1 .322-2.195Zm-.17 4.862 9.823 9.824a12.02 12.02 0 0 1-9.824-9.824Z"/></svg>',
  jira: '<svg viewBox="0 0 24 24"><path fill="#0c66e4" d="M11.571 11.513H0a5.218 5.218 0 0 0 5.232 5.215h2.13v2.057A5.215 5.215 0 0 0 12.575 24V12.518a1.005 1.005 0 0 0-1.005-1.005zm5.723-5.756H5.736a5.215 5.215 0 0 0 5.215 5.214h2.129v2.058a5.218 5.218 0 0 0 5.215 5.214V6.758a1.001 1.001 0 0 0-1.001-1.001zM23.013 0H11.455a5.215 5.215 0 0 0 5.215 5.215h2.129v2.057A5.215 5.215 0 0 0 24 12.483V1.005A1.001 1.001 0 0 0 23.013 0Z"/></svg>',
  github: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>',
  gitlab: '<svg viewBox="0 0 24 24"><path fill="#e24329" d="m23.6 9.593-.034-.086L20.3.98a.851.851 0 0 0-.336-.405.875.875 0 0 0-1 .054.875.875 0 0 0-.29.44l-2.205 6.748H7.538L5.332 1.07a.857.857 0 0 0-.29-.441.875.875 0 0 0-1-.054.859.859 0 0 0-.336.405L.433 9.502l-.032.086a6.066 6.066 0 0 0 2.012 7.01l.011.009.03.021 4.976 3.727 2.462 1.863 1.5 1.132a1.009 1.009 0 0 0 1.22 0l1.499-1.132 2.462-1.863 5.006-3.749.012-.01a6.068 6.068 0 0 0 2.01-7.003z"/><path fill="#fc6d26" d="m23.6 9.593-.034-.086a11.04 11.04 0 0 0-4.4 1.978l-7.17 5.42 4.566 3.45 5.006-3.749.012-.01a6.068 6.068 0 0 0 2.02-7.003z"/><path fill="#fca326" d="m7.428 20.356 2.462 1.863 1.5 1.132a1.009 1.009 0 0 0 1.22 0l1.499-1.132 2.462-1.863s-2.13-1.608-4.567-3.45z"/><path fill="#fc6d26" d="M4.829 11.485a11.017 11.017 0 0 0-4.396-1.983l-.032.086a6.066 6.066 0 0 0 2.012 7.01l.011.009.03.021 4.976 3.727 4.567-3.45z"/></svg>',
};
const badge = (t) => TOOL_LOGOS[t.id] ? `<span class="tk-logo img" aria-hidden="true">${TOOL_LOGOS[t.id]}</span>` : `<span class="tk-logo" style="--c:${esc(t.color)}">${esc(t.short)}</span>`;
async function drawPlaneSettings() {
  pl.tools = await api.ticketProviders().catch(() => []);
  $('#planeBtn').hidden = !pl.tools.some((t) => t.connected);
  const box = $('#tkProviders'); if (!box) return;
  box.innerHTML = '';
  for (const t of pl.tools) {
    const el = document.createElement('div');
    el.className = 'tk-prov' + (t.connected ? ' on' : '') + (pl.open === t.id ? ' open' : '');
    el.innerHTML = `<div class="tk-prov-head">${badge(t)}<div class="tk-prov-name"><b>${esc(t.name)}</b><span class="note">${t.connected ? `Connected${t.who ? ' as ' + esc(t.who) : ''}` : 'Not connected'}</span></div>
      <button class="btn${t.connected || pl.open === t.id ? '' : ' accent'}" type="button" data-act="toggle">${pl.open === t.id ? 'Close' : t.connected ? 'Edit' : 'Connect'}</button></div>
      <div class="tk-form">
        <p class="note">${esc(t.help)}</p>
        ${t.fields.map((f) => `<label class="tk-field"><span>${esc(f.label)}${f.optional ? ' <i>optional</i>' : ''}</span><input data-k="${esc(f.key)}" value="${esc(t.cfg[f.key] || '')}" placeholder="${esc(f.placeholder || '')}" spellcheck="false"><small>${esc(f.hint || '')}</small></label>`).join('')}
        <label class="tk-field"><span>${esc(t.keyLabel)}</span><input data-k="__key" type="password" autocomplete="off" spellcheck="false" placeholder="${t.connected ? 'Saved. Leave empty to keep it.' : esc(t.keyPlaceholder)}"></label>
        <div class="tk-form-foot"><span class="note tk-state"></span><span class="spacer"></span>${t.connected ? '<button class="btn ghost danger-text" type="button" data-act="off">Disconnect</button>' : ''}<button class="btn accent" type="button" data-act="save">${t.connected ? 'Save' : 'Connect'}</button></div>
      </div>`;
    const state = el.querySelector('.tk-state');
    el.querySelector('[data-act=toggle]').onclick = () => { pl.open = pl.open === t.id ? null : t.id; drawPlaneSettings(); };
    el.querySelector('[data-act=save]').onclick = async (ev) => {
      const cfg = {}; let key = '';
      el.querySelectorAll('.tk-form input').forEach((i) => { if (i.dataset.k === '__key') key = i.value.trim(); else cfg[i.dataset.k] = i.value.trim(); });
      ev.target.disabled = true; state.textContent = `Checking with ${t.name}…`; state.classList.remove('err');
      try { const r = await api.ticketConnect({ id: t.id, cfg, key }); pl.open = null; await drawPlaneSettings(); toast(`${t.name} connected as ${r.name}.`); }
      catch (e) { state.textContent = cleanErr(e); state.classList.add('err'); ev.target.disabled = false; }
    };
    const off = el.querySelector('[data-act=off]');
    if (off) off.onclick = async () => { await api.ticketDisconnect({ id: t.id }); pl.open = null; await drawPlaneSettings(); toast(`${t.name} disconnected. The key was removed from this Mac.`); };
    box.append(el);
  }
}
$('#planeBtn').onclick = openPlane;
async function openPlane() {
  pl.picked.clear(); drawPicked();
  if (!pl.tools.length) pl.tools = await api.ticketProviders().catch(() => []);
  const on = pl.tools.filter((t) => t.connected);
  if (!on.length) { openSettings('plane'); return; }
  if (!on.some((t) => t.id === pl.tool)) pl.tool = on.some((t) => t.id === B.settings.ticketTool) ? B.settings.ticketTool : on[0].id;
  $('#tkTools').hidden = on.length < 2;
  $('#tkTools').innerHTML = on.map((t) => `<button type="button" data-id="${esc(t.id)}" class="${t.id === pl.tool ? 'on' : ''}">${badge(t)}${esc(t.name)}</button>`).join('');
  $$('#tkTools button').forEach((b) => (b.onclick = () => { if (b.dataset.id === pl.tool) return; pl.tool = b.dataset.id; pl.picked.clear(); drawPicked(); $$('#tkTools button').forEach((x) => x.classList.toggle('on', x === b)); loadProjects(); }));
  if (!$('#planeDlg').open) $('#planeDlg').showModal();
  loadProjects();
}
async function loadProjects() {
  const tool = pl.tool, t = pl.tools.find((x) => x.id === tool);
  B.settings.ticketTool = tool; persist();
  $('#tkSub').textContent = `Pick ${t.name} tickets to turn into chats on this board.`;
  $('#plProject').innerHTML = ''; $('#plProject').disabled = true;
  $('#plList').innerHTML = `<p class="tk-empty">Loading from ${esc(t.name)}…</p>`;
  try {
    const projects = await api.ticketProjects({ id: tool }); if (tool !== pl.tool) return;
    pl.projects = projects;
    if (!projects.length) { $('#plList').innerHTML = `<p class="tk-empty">No projects found in ${esc(t.name)}.</p>`; return; }
    $('#plProject').innerHTML = projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.ident && p.ident !== p.name ? ` (${esc(p.ident)})` : ''}</option>`).join('');
    $('#plProject').disabled = false;
    const last = (B.settings.ticketProject || {})[tool] ?? (tool === 'plane' ? B.settings.planeProject : null);
    if (last && projects.some((p) => p.id === last)) $('#plProject').value = last;
    loadPlaneIssues();
  } catch (e) { $('#plList').innerHTML = `<p class="tk-empty err">${esc(cleanErr(e))}</p>`; }
}
async function loadPlaneIssues() {
  const tool = pl.tool, p = pl.projects.find((x) => x.id === $('#plProject').value); if (!p) return;
  B.settings.ticketProject = { ...(B.settings.ticketProject || {}), [tool]: p.id }; persist();
  pl.picked.clear(); drawPicked();
  $('#plList').innerHTML = '<p class="tk-empty">Loading tickets…</p>';
  try { const issues = await api.ticketIssues({ id: tool, project: p }); if (tool !== pl.tool || $('#plProject').value !== p.id) return; pl.issues = issues; drawPlaneIssues(); }
  catch (e) { $('#plList').innerHTML = `<p class="tk-empty err">${esc(cleanErr(e))}</p>`; }
}
function drawPlaneIssues() {
  const q = $('#plFilter').value.trim().toLowerCase();
  const have = new Set(B.cards.map(ticketOf).filter((t) => t && t.provider === pl.tool).map((t) => t.issueId));
  const list = pl.issues.filter((i) => (pl.who === 'all' || i.mine) && (!q || `${i.ident} ${i.name}`.toLowerCase().includes(q)));
  const el = $('#plList');
  el.innerHTML = list.length ? '' : `<p class="tk-empty">${q ? 'No tickets match the filter.' : pl.who === 'mine' ? 'No open tickets assigned to you here. Try “All open”.' : 'No open tickets in this project.'}</p>`;
  for (const i of list) {
    const r = document.createElement('div'); const on = have.has(i.id);
    r.className = 'pl-item' + (pl.picked.has(i.id) ? ' on' : '') + (on ? ' done-already' : '');
    r.innerHTML = `<span class="pl-check"></span><span class="tx"><span class="pl-top"><span class="id">${esc(i.ident)}</span>${i.priority && i.priority !== 'none' ? `<span class="pl-prio p-${esc(i.priority)}">${esc(i.priority)}</span>` : ''}</span><b>${esc(i.name)}</b><small>${esc(i.state)}${on ? ' · already on the board' : ''}</small></span>`;
    r.onclick = () => { if (on) return; pl.picked.has(i.id) ? pl.picked.delete(i.id) : pl.picked.add(i.id); r.classList.toggle('on'); drawPicked(); };
    el.append(r);
  }
}
function drawPicked() { const n = pl.picked.size; $('#plPicked').textContent = n ? `${n} ticket${n === 1 ? '' : 's'} picked` : 'Pick one or more tickets'; $('#plImport').disabled = $('#plImportStart').disabled = !n; }
$('#plProject').onchange = loadPlaneIssues;
$('#plFilter').oninput = drawPlaneIssues;
$$('#plWho button').forEach((b) => (b.onclick = () => { pl.who = b.dataset.v; $$('#plWho button').forEach((x) => x.classList.toggle('on', x === b)); drawPlaneIssues(); }));
$('#plDlgClose').onclick = () => $('#planeDlg').close();
const PRIO = { urgent: 'urgent', high: 'high', medium: 'medium', low: 'low' };
function importPlane(start) {
  const p = P(), proj = pl.projects.find((x) => x.id === $('#plProject').value), name = toolName(pl.tool);
  const made = [];
  for (const i of pl.issues.filter((x) => pl.picked.has(x.id))) {
    const prompt = `${i.ident}: ${i.name}\n\n${i.description || `(no description in ${name})`}\n\n${name} ticket: ${i.link}`;
    const c = newCard({ title: `${i.ident} ${i.name}`, prompt, priority: PRIO[i.priority] || 'none', ticket: { provider: pl.tool, project: { id: proj.id, ident: proj.ident }, issueId: i.id, ident: i.ident, link: i.link } });
    B.cards.push(c); made.push(c);
  }
  persist(); render(); $('#planeDlg').close();
  toast(`Added ${made.length} ticket${made.length === 1 ? '' : 's'} to ${p.name}.${start ? ' Starting…' : ' Press Start on a card when you are ready.'}`, 5000);
  if (start) (async () => { for (const c of made) { await startCard(c); await new Promise((r) => setTimeout(r, 800)); } })();
}
$('#plImport').onclick = () => importPlane(false);
$('#plImportStart').onclick = () => importPlane(true);
let ppCard = null;
async function openPlanePost(card) {
  const t = ticketOf(card); if (!t) return;
  if (!pl.tools.length) pl.tools = await api.ticketProviders().catch(() => []);
  ppCard = card; const name = toolName(t.provider);
  $('#ppTitle').textContent = `Post to ${name}`;
  $('#ppTarget').textContent = `Adds a comment to ${t.ident} in ${name}. Edit it first if you like.`;
  $('#ppText').value = 'Writing a short summary of Claude’s result…'; $('#ppSend').disabled = true; $('#planePostDlg').showModal();
  try {
    const r = card.sessionId ? await api.summary({ sessionId: card.sessionId, title: card.title, lang: B.settings.dailyLang || 'en' }) : null;
    $('#ppText').value = r?.text ? `Update from Claude Code:\n\n${r.text.replace(/\*\*/g, '')}` : '';
  } catch (e) { $('#ppText').value = ''; toast(cleanErr(e)); }
  $('#ppSend').disabled = false; $('#ppText').focus();
}
$('#ppCancel').onclick = () => $('#planePostDlg').close();
$('#ppSend').onclick = async () => {
  const text = $('#ppText').value.trim(); if (!text) return;
  const t = ticketOf(ppCard);
  $('#ppSend').disabled = true;
  try { await api.ticketComment({ cardId: ppCard.id, text }); $('#planePostDlg').close(); toast(`Posted to ${t.ident} in ${toolName(t.provider)}.`); }
  catch (e) { toast(cleanErr(e)); } finally { $('#ppSend').disabled = false; }
};

// ---------- spoken replies + talk mode ----------
const talk = { on: false, speaking: false };
const SPEAK_ICON = '<svg viewBox="0 0 16 16"><path d="M2.5 6v4h2.5l3.5 3V3L5 6z"/><path d="M11 5.5a3.5 3.5 0 0 1 0 5"/></svg>';
function speakable(text) {
  return String(text).replace(/```[\s\S]*?```/g, ' (code left out) ').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'a link').replace(/^\s*\|.*\|\s*$/gm, '').replace(/[*_#>]+/g, '').replace(/^\s*[-•]\s+/gm, '').replace(/\n{2,}/g, '. ').replace(/\s+/g, ' ').trim();
}
const isGerman = (t) => (String(t).match(/\b(und|der|die|das|ist|nicht|ich|wir|mit|für|auf|ein|eine|du)\b/gi) || []).length > String(t).split(/\s+/).length * 0.06;
function voices() { return speechSynthesis.getVoices(); }
function speak(text, done) {
  speechSynthesis.cancel();
  const t = speakable(text); if (!t) { done?.(); return; }
  const u = new SpeechSynthesisUtterance(t), de = isGerman(t);
  const pickV = voices().find((v) => v.name === B.settings.voice && (!de || v.lang.startsWith('de'))) || voices().find((v) => v.lang.startsWith(de ? 'de' : 'en') && /Premium|Enhanced|Siri/i.test(v.name)) || voices().find((v) => v.lang.startsWith(de ? 'de' : 'en'));
  if (pickV) u.voice = pickV; u.lang = de ? 'de-DE' : 'en-US'; u.rate = +(B.settings.voiceRate || 1.05);
  talk.speaking = true; $('#talk').classList.add('speaking');
  u.onend = u.onerror = () => { talk.speaking = false; $('#talk').classList.remove('speaking'); $$('.say.on').forEach((b) => b.classList.remove('on')); done?.(); };
  speechSynthesis.speak(u);
}
function addSay(el) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'say'; b.title = 'Read aloud'; b.innerHTML = SPEAK_ICON;
  b.onclick = (e) => { e.stopPropagation(); if (b.classList.contains('on')) { speechSynthesis.cancel(); return; } $$('.say.on').forEach((x) => x.classList.remove('on')); b.classList.add('on'); speak(el.dataset.raw || el.innerText); };
  el.append(b);
}
function lastReplyText() {
  const all = [...$$('#messages > *')]; let i = all.length - 1;
  while (i >= 0 && !all[i].classList.contains('user')) i--;
  return all.slice(i + 1).filter((x) => x.classList.contains('assistant')).map((x) => x.dataset.raw || x.innerText).join('\n\n');
}
async function speakLastReply(card) {
  let text = lastReplyText(); if (!text.trim()) return;
  if (text.length > 1200 && card?.sessionId && B.settings.summary !== 'off') {
    $('#voiceNote').textContent = 'Long reply: summing it up to read aloud…';
    try {
      const r = await api.summary({ sessionId: card.sessionId, title: card.title, lang: isGerman(text) ? 'de' : 'en' });
      const parts = r.text.split(/\*\*[^*]+\*\*/).map((x) => x.trim()).filter(Boolean);
      text = parts.length >= 3 ? `${parts[0]} ${parts[parts.length - 1]}` : r.text;
    } catch {}
    $('#voiceNote').textContent = '';
  }
  speak(text, () => { if (talk.on && openId === card?.id && !runs[openId]) startRec(true); });
}
$('#talk').onclick = () => {
  talk.on = !talk.on; $('#talk').classList.toggle('on', talk.on);
  if (!talk.on) { speechSynthesis.cancel(); if (rec?.auto) cancelRec(); $('#voiceNote').textContent = ''; return; }
  $('#voiceNote').textContent = 'Talk mode on: replies are read aloud, then I listen for your answer.';
  if (!runs[openId]) startRec(true);
};
api.onRunState(({ cardId, state }) => { if ((!state || state === 'idle') && talk.on && cardId === openId) setTimeout(() => speakLastReply(cardById(cardId)), 700); });
function drawVoices() {
  const de = voices().filter((v) => /^(en|de)/.test(v.lang)).sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));
  $('#sVoice').innerHTML = '<option value="">Automatic (English or German)</option>' + de.map((v) => `<option value="${esc(v.name)}">${esc(v.name)} · ${esc(v.lang)}</option>`).join('');
  $('#sVoice').value = B.settings.voice || ''; $('#sRate').value = B.settings.voiceRate || 1.05;
  $('#sVoiceLang').value = B.settings.voiceLang || 'auto'; $('#sVoiceSend').value = B.settings.voiceSend || 'auto'; $('#sVoiceWords').value = B.settings.voiceWords || '';
}
speechSynthesis.onvoiceschanged = () => { if ($('#setDlg').open) drawVoices(); };
$('#sVoice').onchange = () => { B.settings.voice = $('#sVoice').value; persist(); };
$('#sRate').onchange = () => { B.settings.voiceRate = +$('#sRate').value; persist(); };
async function drawVoiceModel() {
  const s = await api.voiceStatus();
  $('#voiceState').textContent = !s.bin ? 'Voice needs whisper.cpp: run “brew install whisper-cpp” in Terminal.' : s.model ? 'Voice is ready. Press the mic in any chat, talk, and pause.' : 'Almost ready: download the speech model below.';
  $('#vModelNote').textContent = s.downloading ? 'Downloading the accurate model…'
    : s.best ? 'Whisper large-v3 turbo: the accurate one. Runs on this Mac.'
    : s.model ? `Using ${s.modelName.replace(/^ggml-|\.bin$/g, '')}, which mishears more often. Get the accurate model (about ${s.mb} MB, once).`
    : `The accurate model is about ${s.mb} MB and downloads once.`;
  $('#vModelGet').hidden = s.best || s.downloading; $('#vDl').hidden = !s.downloading;
}
$('#vModelGet').onclick = async () => {
  $('#vModelGet').hidden = true; $('#vDl').hidden = false; $('#vDlBar').style.width = '0%'; $('#vModelNote').textContent = 'Downloading the accurate model…';
  try { await api.voiceDownload(); toast('The accurate speech model is ready.'); } catch (e) { toast('Download failed: ' + cleanErr(e)); }
  drawVoiceModel();
};
api.onVoiceProgress(({ got, total, done }) => {
  $('#vDlBar').style.width = `${Math.round((got / total) * 100)}%`;
  if (!done) $('#vModelNote').textContent = `Downloading the accurate model… ${Math.round(got / 1e6)} of ${Math.round(total / 1e6)} MB`;
});
$('#sVoiceLang').onchange = () => { B.settings.voiceLang = $('#sVoiceLang').value; persist(); };
$('#sVoiceSend').onchange = () => { B.settings.voiceSend = $('#sVoiceSend').value; persist(); };
$('#sVoiceWords').onchange = () => { B.settings.voiceWords = $('#sVoiceWords').value.trim(); persist(); };
$('#sVoiceTest').onclick = () => speak('Hi! This is how Claude Board reads replies aloud. Hallo, so klingt es auf Deutsch.');
const _showPane = showPane;
showPane = function (pane) { _showPane(pane); if (pane === 'plane') drawPlaneSettings(); if (pane === 'voice') drawVoices(); };
const shellWait = setInterval(() => { if (!B) return; clearInterval(shellWait); drawPlaneSettings(); }, 150);

// ---------- support (donations) ----------
const SITE = 'https://claude-board.netlify.app';
$('#supportLink').onclick = () => api.openExternal(SITE + '/#donate');

// ---------- guided tour: shows the features the user picked, on the real board ----------
const coach = { steps: [], i: 0 };
function coachVis(f) { const v = $(`.feat[data-f="${f}"] .fv`); return v ? v.cloneNode(true) : null; }
function coachPicks() {
  const s = B.settings;
  return { summary: (s.summary || 'auto') !== 'off', autoMove: s.autoMove !== false, dailyReminder: s.dailyReminder !== false, browser: s.browser !== false,
    usageWarn: s.usageWarn !== false, autoModel: (s.model || 'auto') === 'auto', menuBar: s.menuBar !== false && s.notify !== false, phone: !!s.remote?.enabled };
}
function coachSteps(p) {
  const st = [
    { el: '#board', title: 'This is your board', text: 'Every card is one Claude Code chat. The columns show where each one stands: To Do, In Progress, Testing and Done. Drag a card to move it, click it to open the chat.', vis: 'auto' },
    { el: '#newChat', title: 'Start a chat', text: 'Opens a new chat right away. Tell Claude what to do; the card appears on the board and gets its name from Claude after the first reply.' },
    { el: '#toggleTray', title: 'Chats you already have', text: 'Chats you started in the terminal or the Claude app are listed here. Drag one onto the board to keep track of it. Nothing to migrate.' },
  ];
  if (p.autoMove) st.push({ el: '#board', title: 'Cards move themselves', text: 'When Claude starts working, the card jumps to In Progress; when it finishes, to Testing. A card that needs your answer or approval lights up so you see it straight away.', vis: 'auto' });
  if (p.summary) st.push({ title: '✦ Summary: long replies in plain words', text: 'Open any chat and press ✦ Summary at the top. We explain Claude\'s last reply in easy language: what it did, the key points and what you need to do. It only runs when you press it.', vis: 'summary' });
  if (p.autoModel) st.push({ title: 'Auto model', text: 'Each message gets the right model and effort: Sonnet for quick questions, Opus for big changes. You can see what was picked in the chat, and choose a fixed model per chat if you like.', vis: 'model' });
  if (p.usageWarn) {
    st.push({ el: '#acctBtn', title: 'Switch accounts', text: 'Add your personal and work accounts and switch here in one click. If one hits its limit in the middle of a chat, we offer to continue the same chat on another account, with the full history.', vis: 'usage' });
    st.push({ el: '#usageMini', title: 'Keep an eye on your limits', text: 'Your 5-hour and weekly usage for the account in use. We warn you before you run out and tell you which account still has room.' });
  }
  if (p.dailyReminder) st.push({ el: '#dailyBtn', title: 'Daily sync in one tap', text: 'Press this and we write your stand-up from yesterday\'s chats, commits and merge requests. On weekday mornings it lights up until you\'ve done it.', vis: 'daily' });
  if (p.browser) st.push({ el: '.tab[data-view="devices"]', title: 'Claude\'s browser and your devices', text: 'When Claude opens a web page, you watch it live here and can take over, for example to log in. Your iOS simulators and Android emulators show up here too.', vis: 'browser' });
  if (p.phone) st.push({ title: 'Your board on your phone', text: 'Open Settings → Phone access and scan the QR code. Away from home? Tailscale connects your phone safely, and "Keep this Mac awake" keeps the board running.', vis: 'phone' });
  if (p.menuBar) st.push({ title: 'Menu bar and notifications', text: 'The Claude Board icon in the menu bar shows what needs you, what\'s working and what finished. You also get a notification when Claude is done, even with the window closed.', vis: 'menubar' });
  st.push({ el: '#openSettings', title: 'Change anything, any time', text: 'Every feature can be turned on or off in Settings → Features, and you can replay this tour there too. Enjoy your board!', last: true });
  return st;
}
function startCoach(picks) {
  if (!B) return;
  if ($('#chat') && !$('#chat').hidden) closeChat?.();
  coach.steps = coachSteps(picks || coachPicks()); coach.i = 0;
  $('#coach').hidden = false; coachShow();
}
function endCoach(done) {
  $('#coach').classList.add('leaving');
  setTimeout(() => { $('#coach').hidden = true; $('#coach').classList.remove('leaving'); }, 260);
  if (!done) toast('You can take the tour again from Settings → Features.', 4000);
}
function coachShow() {
  const st = coach.steps[coach.i], n = coach.steps.length;
  const target = st.el && $(st.el), r = target && target.getBoundingClientRect();
  const hole = $('#coachHole'), card = $('#coachCard'), ok = r && r.width > 4 && r.height > 4;
  $('#coach').classList.toggle('noel', !ok);
  if (ok) {
    const pad = 6, top = Math.max(6, r.top - pad), left = Math.max(6, r.left - pad);
    Object.assign(hole.style, { top: top + 'px', left: left + 'px', width: Math.min(innerWidth - left - 6, r.width + pad * 2) + 'px', height: Math.min(innerHeight - top - 6, r.height + pad * 2) + 'px' });
  }
  $('#coachStep').textContent = `${coach.i + 1} of ${n}`;
  $('#coachTitle').textContent = st.title; $('#coachText').textContent = st.text;
  const vis = $('#coachVis'); vis.innerHTML = '';
  const v = st.vis && coachVis(st.vis); if (v) vis.append(v); vis.hidden = !v;
  $('#coachBack').hidden = coach.i === 0;
  $('#coachNext').textContent = st.last ? 'Finish' : 'Next';
  $('#coachSkip').hidden = !!st.last;
  // place the card next to the highlighted part, or in the middle
  card.style.visibility = 'hidden'; card.classList.remove('in');
  requestAnimationFrame(() => {
    const cw = card.offsetWidth, ch = card.offsetHeight, m = 14;
    let x = (innerWidth - cw) / 2, y = (innerHeight - ch) / 2;
    if (ok) {
      const below = r.bottom + m + ch < innerHeight, above = r.top - m - ch > 0, right = r.right + m + cw < innerWidth, left = r.left - m - cw > 0;
      if (r.height > innerHeight * 0.5 && right) { x = r.right + m; y = r.top + 40; }
      else if (r.height > innerHeight * 0.5) { x = r.left + 40; y = r.top + 60; }
      else if (below) { x = r.left + r.width / 2 - cw / 2; y = r.bottom + m; }
      else if (above) { x = r.left + r.width / 2 - cw / 2; y = r.top - m - ch; }
      else if (right) { x = r.right + m; y = r.top; }
      else if (left) { x = r.left - m - cw; y = r.top; }
    }
    card.style.left = Math.max(12, Math.min(innerWidth - cw - 12, x)) + 'px';
    card.style.top = Math.max(12, Math.min(innerHeight - ch - 12, y)) + 'px';
    card.style.visibility = ''; void card.offsetWidth; card.classList.add('in');
  });
}
$('#coachNext').onclick = () => { if (coach.i >= coach.steps.length - 1) { endCoach(true); toast('Have fun! Settings → Features has everything, any time.', 4000); } else { coach.i++; coachShow(); } };
$('#coachBack').onclick = () => { if (coach.i > 0) { coach.i--; coachShow(); } };
$('#coachSkip').onclick = () => endCoach(false);
addEventListener('keydown', (e) => {
  if ($('#coach').hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); endCoach(false); }
  if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); $('#coachNext').click(); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); $('#coachBack').click(); }
}, true);
addEventListener('resize', () => { if (!$('#coach').hidden) coachShow(); });
$('#sCoach').onclick = () => { $('#setDlg').close(); setTimeout(() => startCoach(), 150); };

// ---------- updates ----------
let upd = null;
const mb = (n) => (n / 1048576).toFixed(n > 104857600 ? 0 : 1) + ' MB';
function drawUpdate(u) {
  if (u) upd = { ...(upd || {}), ...u };
  if (!upd) return;
  $('#updateBtn').hidden = !upd.available;
  if (upd.available) $('#updateBtn').title = `Claude Board ${upd.latest} is ready to install`;
  $('#updVer').textContent = upd.current || '';
  $('#updState').textContent = upd.available ? `Version ${upd.latest} is ready to install.` : upd.checkedAt ? `You're up to date. Last checked ${ago(upd.checkedAt)}.` : 'Not checked yet.';
  $('#updOpen').hidden = !upd.available;
  $('#sAutoUpdate').checked = upd.auto !== false;
}
api.updateStatus().then(drawUpdate).catch(() => {});
api.onUpdate((u) => drawUpdate(u));
async function openUpdate(quiet) {
  let s; try { s = await api.updateStatus(); } catch { return; }
  drawUpdate(s);
  if (!s.available || s.busy) { if (quiet !== true) toast('You\'re on the latest version.'); return; }
  $('#udTitle').textContent = `Claude Board ${s.latest} is ready`;
  $('#udSub').textContent = `You have version ${s.current}. Your chats, cards and settings stay exactly as they are.`;
  $('#udNotes').innerHTML = s.notes ? md(s.notes) : '<p class="note">No release notes for this version.</p>';
  const w = s.working || 0;
  $('#udWarn').hidden = !w;
  $('#udWarn').textContent = w ? `${w} chat${w === 1 ? ' is' : 's are'} still working. Installing restarts Claude Board and stops ${w === 1 ? 'it' : 'them'}; you can continue afterwards. Maybe wait until ${w === 1 ? 'it finishes' : 'they finish'}.` : '';
  $('#udProg').hidden = true; $('#udInstall').disabled = false; $('#udLater').disabled = false;
  if (!$('#updDlg').open) $('#updDlg').showModal();
}
// asked by the app itself (at launch, or about twice a day): wait until no other window or tour is open
function promptUpdate() {
  if (document.querySelector('dialog[open]') || !$('#coach').hidden) { setTimeout(promptUpdate, 10000); return; }
  openUpdate(true);
}
$('#updateBtn').onclick = () => openUpdate();
$('#updOpen').onclick = () => { $('#setDlg').close(); openUpdate(); };
$('#updCheck').onclick = async () => {
  const b = $('#updCheck'); b.disabled = true; $('#updState').textContent = 'Checking…';
  try { const u = await api.checkUpdate(); drawUpdate({ ...u, checkedAt: Date.now() }); if (!u.available) toast('You\'re on the latest version.'); }
  catch (e) { $('#updState').textContent = cleanErr(e); }
  b.disabled = false;
};
$('#sAutoUpdate').onchange = (e) => { api.setAutoUpdate(e.target.checked); if (upd) upd.auto = e.target.checked; };
$('#updReleases').onclick = () => api.openExternal(`https://github.com/${upd?.repo || 'bouchinaseifeddine/claude-board'}/releases`);
$('#udPage').onclick = () => upd?.page && api.openExternal(upd.page);
$('#udLater').onclick = () => $('#updDlg').close();
$('#udInstall').onclick = async () => {
  $('#udInstall').disabled = true; $('#udLater').disabled = true; $('#udProg').hidden = false;
  $('#udBar').style.width = '0%'; $('#udProgText').textContent = 'Starting the download…';
  try { await api.installUpdate(); } catch (e) { $('#udProgText').textContent = cleanErr(e); $('#udInstall').disabled = false; $('#udLater').disabled = false; }
};
api.onUpdateProgress((p) => {
  if (p.phase === 'download') { const pct = p.size ? Math.round((p.got / p.size) * 100) : 0; $('#udBar').style.width = pct + '%'; $('#udProgText').textContent = `Downloading… ${mb(p.got || 0)}${p.size ? ' of ' + mb(p.size) : ''}`; }
  if (p.phase === 'unpack') { $('#udBar').style.width = '100%'; $('#udProgText').textContent = 'Checking the download…'; }
  if (p.phase === 'restart') { $('#udBar').style.width = '100%'; $('#udProgText').textContent = `Installing ${p.version} and restarting…`; }
  if (p.phase === 'error') { $('#udProgText').textContent = p.message; $('#udInstall').disabled = false; $('#udLater').disabled = false; }
});
}
