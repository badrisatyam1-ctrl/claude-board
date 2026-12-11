// Daily sync: gather what happened in a time window (Claude chats, your commits, merge requests)
// and let Claude turn it into a short stand-up update.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const sh = (bin, args, cwd, timeout = 20000) => new Promise((resolve) =>
  execFile(bin, args, { cwd, timeout, maxBuffer: 32e6 }, (err, out) => resolve(err ? '' : String(out).trim())));

// the last workday (Mon → Fri) or today, as local-time [from, to)
export function windowFor(which, now = new Date()) {
  const d = new Date(now); d.setHours(0, 0, 0, 0);
  if (which === 'today') return { from: d.getTime(), to: now.getTime(), label: 'Today' };
  do d.setDate(d.getDate() - 1); while (d.getDay() === 0 || d.getDay() === 6);
  const to = new Date(d); to.setDate(to.getDate() + 1);
  return { from: d.getTime(), to: to.getTime(), label: d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' }) };
}

const NOISE = /^\s*<(system-reminder|command-|local-command|bash-|task-notification|user-prompt|desktop-app|side-sessions|ci-monitor)/;
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

// what happened in one chat inside the window
function chatActivity(file, from, to) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const asked = [], recaps = [], tools = new Set(); let lastText = '', any = false;
  for (const l of lines) {
    if (!l.includes('"timestamp"')) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    const t = Date.parse(e.timestamp); if (!(t >= from && t < to) || e.isSidechain) continue;
    const c = e.message?.content;
    if (e.type === 'user' && !e.toolUseResult) {
      const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : '';
      if (text.trim() && !NOISE.test(text) && !text.startsWith('Caveat:')) { asked.push(clip(text, 220)); any = true; }
    } else if (e.type === 'assistant' && Array.isArray(c)) {
      any = true;
      for (const b of c) {
        if (b.type === 'text' && b.text?.trim()) lastText = b.text;
        if (b.type === 'tool_use') {
          if (/wrap_up$/.test(b.name) && b.input?.recap) recaps.push(clip(b.input.recap, 400));
          else if (/^(Edit|Write|MultiEdit)$/.test(b.name)) tools.add('edited code');
          else if (b.name === 'Bash' && /git (commit|push)|glab mr|gh pr/.test(b.input?.command || '')) tools.add('git/MR work');
        }
      }
    }
  }
  if (!any) return null;
  return { asked: asked.slice(0, 6), recaps: recaps.slice(-3), result: clip(lastText, 700), did: [...tools] };
}

export async function gather({ projectsDir, sessions, board, from, to, scope }) {
  const proj = board.projects.find((p) => p.id === board.activeProject) || board.projects[0];
  const inProject = (cwd) => !!cwd && ((proj.root && cwd.startsWith(proj.root)) || proj.repos.some((r) => cwd === r.path || cwd.startsWith(r.path + '/') || path.basename(cwd).startsWith(r.name + '-')));
  const repoName = (cwd) => { for (const p of board.projects) for (const r of p.repos) if (cwd === r.path || cwd?.startsWith(r.path + '/') || path.basename(cwd || '').startsWith(r.name + '-')) return r.name; return path.basename(cwd || '') || 'home'; };
  const cardOf = (id) => board.cards.find((c) => c.sessionId === id);

  // 1) Claude chats touched in the window
  const chats = [];
  for (const s of sessions) {
    if ((s.lastModified || 0) < from) continue;
    if (scope === 'project' && !inProject(s.cwd)) continue;
    let file = null;
    for (const d of fs.readdirSync(projectsDir)) { const f = path.join(projectsDir, d, s.sessionId + '.jsonl'); if (fs.existsSync(f)) { file = f; break; } }
    if (!file) continue;
    const a = chatActivity(file, from, to); if (!a) continue;
    const card = cardOf(s.sessionId);
    chats.push({ title: card?.title || s.customTitle || s.summary || clip(s.firstPrompt, 80), ticket: card?.key || null, status: card ? proj.columns.find((c) => c.id === card.col)?.name || null : null, repo: repoName(s.cwd), branch: s.branch && s.branch !== 'HEAD' ? s.branch : null, ...a });
  }

  // 2) your commits and merge requests in the project's repositories
  const repos = scope === 'project' ? proj.repos : board.projects.flatMap((p) => p.repos);
  const since = new Date(from).toISOString(), until = new Date(to).toISOString();
  const commits = [], mrs = [];
  await Promise.all(repos.map(async (r) => {
    if (!fs.existsSync(r.path)) return;
    const email = await sh('git', ['config', 'user.email'], r.path), name = await sh('git', ['config', 'user.name'], r.path);
    const who = [email, name].filter(Boolean).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    if (who) {
      const log = await sh('git', ['log', '--all', '--no-merges', `--since=${since}`, `--until=${until}`, `--author=${who}`, '--perl-regexp', '--pretty=%s%x09%D'], r.path);
      for (const l of log.split('\n').filter(Boolean).slice(0, 25)) commits.push({ repo: r.name, message: clip(l.split('\t')[0], 140) });
    }
    const remote = await sh('git', ['remote', 'get-url', 'origin'], r.path);
    if (/gitlab/i.test(remote)) {
      try {
        for (const m of JSON.parse((await sh('glab', ['mr', 'list', '--author=@me', '--all', '-F', 'json', '-P', '30'], r.path)) || '[]')) {
          const ts = [m.updated_at, m.merged_at, m.created_at].map((x) => Date.parse(x || 0));
          if (ts.some((t) => t >= from && t < to)) mrs.push({ repo: r.name, id: '!' + m.iid, title: clip(m.title, 120), state: m.state, merged: !!(m.merged_at && Date.parse(m.merged_at) >= from && Date.parse(m.merged_at) < to), created: Date.parse(m.created_at) >= from });
        }
      } catch {}
    } else if (/github/i.test(remote)) {
      try {
        for (const m of JSON.parse((await sh('gh', ['pr', 'list', '--author', '@me', '--state', 'all', '--json', 'number,title,state,updatedAt,mergedAt,createdAt', '-L', '30'], r.path)) || '[]')) {
          if ([m.updatedAt, m.mergedAt, m.createdAt].some((x) => { const t = Date.parse(x || 0); return t >= from && t < to; }))
            mrs.push({ repo: r.name, id: '#' + m.number, title: clip(m.title, 120), state: m.state.toLowerCase(), merged: !!(m.mergedAt && Date.parse(m.mergedAt) >= from), created: Date.parse(m.createdAt) >= from });
        }
      } catch {}
    }
  }));

  // 3) what is on the board right now (for "today" plans and blockers)
  const board_now = board.cards.filter((c) => scope !== 'project' || c.projectId === proj.id)
    .map((c) => ({ ticket: c.key, title: c.title, status: (board.projects.find((p) => p.id === c.projectId) || proj).columns.find((x) => x.id === c.col)?.name }));
  return { chats, commits, mrs, board: board_now };
}

export function prompt(data, { label, lang, which }) {
  const language = lang === 'de' ? 'German' : 'English', today = which === 'today';
  const h1 = today ? (lang === 'de' ? 'Heute erledigt' : 'Done today') : (lang === 'de' ? 'Gestern' : 'Yesterday');
  const h2 = today ? (lang === 'de' ? 'Als Nächstes' : 'Next') : (lang === 'de' ? 'Heute' : 'Today');
  return `You write my daily stand-up (daily sync) update from my work log below. Period: ${label}${which === 'today' ? ' (today so far)' : ''}.

Write it in ${language}, short and plain, the way a developer says it in a stand-up. Use exactly these three sections with these headings, each a few bullets:
**${h1}** – what I got done (outcomes, not steps). Group related chats into one bullet. Put the ticket id (like ABC-123) or MR number first when there is one. Mention merged / opened MRs.
**${h2}** – what comes next, based on open work, unanswered questions and cards still in progress or testing.
**${lang === 'de' ? 'Blocker' : 'Blockers'}** – only real blockers or things I'm waiting on; write "${lang === 'de' ? 'Keine' : 'None'}" if there are none.

Rules: at most 6 bullets per section, one line each, no filler, no invented facts, skip chats that were only small questions or tests of tools. Do not mention Claude or AI; write as me ("I fixed…", "Fixed…"). Output only the update.

WORK LOG (JSON):
${JSON.stringify(data).slice(0, 60000)}`;
}
