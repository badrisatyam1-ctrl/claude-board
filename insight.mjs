// What each card needs at a glance: Claude's open question (from the chat file) and where its branch stands (git + MR).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const sh = (bin, args, cwd, timeout = 20000) => new Promise((resolve) =>
  execFile(bin, args, { cwd, timeout, maxBuffer: 16e6 }, (err, out) => resolve(err ? null : String(out).trim())));

// ---------- Claude's latest question ----------
const fileCache = new Map(), qCache = new Map();
function sessionFile(projectsDir, id) {
  if (fileCache.has(id) && fs.existsSync(fileCache.get(id))) return fileCache.get(id);
  for (const d of fs.readdirSync(projectsDir)) {
    const f = path.join(projectsDir, d, id + '.jsonl');
    if (fs.existsSync(f)) { fileCache.set(id, f); return f; }
  }
  return null;
}
const NOISE = /^\s*<(system-reminder|command-|local-command|bash-|task-notification|user-prompt|desktop-app|side-sessions)/;
const ACTION_LABEL = { commit: 'Commit', create_pr: 'Open a pull request', merge: 'Merge', fix_ci: 'Fix CI', address_comments: 'Address comments', resolve_conflicts: 'Resolve conflicts', verify: 'Verify it' };

export function question(projectsDir, id) {
  const f = sessionFile(projectsDir, id); if (!f) return null;
  const st = fs.statSync(f);
  const hit = qCache.get(id); if (hit && hit.mtime === st.mtimeMs) return hit.value;
  const size = Math.min(st.size, 600000), fd = fs.openSync(f, 'r'), buf = Buffer.alloc(size);
  fs.readSync(fd, buf, 0, size, st.size - size); fs.closeSync(fd);
  const lines = buf.toString('utf8').split('\n');
  let wrap = null, ask = null, finalText = null, answeredTools = new Set();
  for (let i = lines.length - 1; i >= 0; i--) {
    let e; try { e = JSON.parse(lines[i]); } catch { continue; }
    if (e.isSidechain || e.isMeta || (e.type !== 'user' && e.type !== 'assistant')) continue;
    const c = e.message?.content;
    if (e.type === 'user') {
      const blocks = Array.isArray(c) ? c : [{ type: 'text', text: c }];
      blocks.filter((b) => b.type === 'tool_result').forEach((b) => answeredTools.add(b.tool_use_id));
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text || '').join('\n');
      if (text.trim() && !NOISE.test(text) && !text.startsWith('Caveat:') && !e.toolUseResult) break; // the user already replied
      continue;
    }
    for (const b of [...(Array.isArray(c) ? c : [])].reverse()) {
      if (b.type === 'tool_use' && /wrap_up$/.test(b.name) && !wrap) wrap = b.input;
      if (b.type === 'tool_use' && b.name === 'AskUserQuestion' && !ask && !answeredTools.has(b.id)) ask = b.input;
      if (b.type === 'text' && b.text?.trim() && finalText === null) finalText = b.text.trim();
    }
  }
  let value = null;
  if (ask?.questions?.length) value = { text: ask.questions[0].question, options: (ask.questions[0].options || []).map((o) => o.label), kind: 'ask' };
  else if (wrap?.ask) value = { text: wrap.ask, options: (wrap.actions || []).map((a) => a.label || ACTION_LABEL[a.action] || a.action).filter(Boolean), kind: 'wrap', recap: wrap.recap || '' };
  else if (finalText) {
    const paras = finalText.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean), last = paras[paras.length - 1] || '';
    const flat = last.replace(/\s+/g, ' ').replace(/[*_]+$/, '').trim();
    const qs = flat.endsWith('?') && flat.match(/[^.!?]*\?/g);
    if (qs) value = { text: qs[qs.length - 1].trim().replace(/^[*_]+/, ''), options: [], kind: 'text' };
  }
  if (value && wrap?.recap && !value.recap) value.recap = wrap.recap;
  qCache.set(id, { mtime: st.mtimeMs, value });
  return value;
}

// ---------- branch and merge request status ----------
const gitCache = new Map();
let active = 0; const queue = [];
const limit = (fn) => new Promise((res) => { const go = async () => { active++; try { res(await fn()); } finally { active--; queue.shift()?.(); } }; active < 3 ? go() : queue.push(go); });

export function gitStatus({ cwd, branch }, maxAge = 90000) {
  const key = cwd + '|' + (branch || '');
  const hit = gitCache.get(key);
  if (hit && Date.now() - hit.at < maxAge) return Promise.resolve(hit.value);
  const p = limit(() => compute(cwd, branch)).then((value) => { gitCache.set(key, { at: Date.now(), value }); return value; });
  gitCache.set(key, { at: Date.now(), value: p });
  return p;
}
async function compute(cwd, branch) {
  if (!cwd || !fs.existsSync(cwd)) return null;
  const top = await sh('git', ['rev-parse', '--show-toplevel'], cwd); if (!top) return null;
  const current = await sh('git', ['branch', '--show-current'], cwd);
  branch = branch && branch !== 'HEAD' ? branch : current;
  if (!branch) return null;
  const out = { branch, mr: null };
  if (current === branch) {
    const st = await sh('git', ['status', '--porcelain'], cwd);
    out.uncommitted = st ? st.split('\n').filter(Boolean).length : 0;
    const up = await sh('git', ['rev-parse', '--abbrev-ref', '@{u}'], cwd);
    out.upstream = !!up;
    if (up) out.ahead = Number(await sh('git', ['rev-list', '--count', '@{u}..HEAD'], cwd)) || 0;
  }
  const remote = (await sh('git', ['remote', 'get-url', 'origin'], cwd)) || '';
  if (/gitlab/i.test(remote)) {
    const list = await sh('glab', ['mr', 'list', '--source-branch', branch, '--all', '-F', 'json', '-P', '5'], cwd);
    try {
      const m = JSON.parse(list || '[]').sort((a, b) => b.iid - a.iid)[0];
      if (m) {
        out.mr = { id: '!' + m.iid, state: m.state === 'opened' ? 'open' : m.state, draft: !!(m.draft || m.work_in_progress), url: m.web_url };
        if (m.state === 'opened') { try { out.mr.pipeline = JSON.parse(await sh('glab', ['mr', 'view', String(m.iid), '-F', 'json'], cwd) || '{}').head_pipeline?.status || null; } catch {} }
      }
    } catch {}
  } else if (/github/i.test(remote)) {
    const list = await sh('gh', ['pr', 'list', '--head', branch, '--state', 'all', '--json', 'number,state,isDraft,url,statusCheckRollup', '-L', '5'], cwd);
    try {
      const m = JSON.parse(list || '[]').sort((a, b) => b.number - a.number)[0];
      if (m) {
        const checks = m.statusCheckRollup || [];
        const pipeline = !checks.length ? null : checks.some((c) => /FAIL|ERROR/.test(c.conclusion || c.state)) ? 'failed' : checks.some((c) => !c.conclusion && c.status !== 'COMPLETED') ? 'running' : 'success';
        out.mr = { id: '#' + m.number, state: m.state.toLowerCase() === 'open' ? 'open' : m.state.toLowerCase(), draft: m.isDraft, url: m.url, pipeline };
      }
    } catch {}
  }
  return out;
}
