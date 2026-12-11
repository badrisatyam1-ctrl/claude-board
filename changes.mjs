import os from 'node:os';
// The files Claude changed in one chat, with their diff against the last commit. Keep = stage, Undo = restore.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const git = (cwd, args, max = 8 * 1024 * 1024) => new Promise((res, rej) => execFile('git', args, { cwd, maxBuffer: max, timeout: 15000 }, (e, out, err) => e && e.code !== 1 ? rej(new Error(String(err || e.message).trim())) : res(String(out))));
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const MAX_DIFF = 200000;

export function touchedFiles(messages, cwd) {
  const out = new Set();
  for (const m of messages) if (m.type === 'assistant') for (const b of m.message?.content || [])
    if (b.type === 'tool_use' && EDIT_TOOLS.has(b.name)) { const f = b.input?.file_path || b.input?.notebook_path; if (f) out.add(path.resolve(cwd || '/', f)); }
  return [...out];
}
const roots = new Map();
async function rootOf(file) {
  let dir = path.dirname(file);
  while (!fs.existsSync(dir) && dir !== path.dirname(dir)) dir = path.dirname(dir);
  if (roots.has(dir)) return roots.get(dir);
  const r = await git(dir, ['rev-parse', '--show-toplevel']).then((s) => s.trim()).catch(() => null);
  roots.set(dir, r); return r;
}
export async function changes(messages, cwd) {
  const list = [];
  for (const file of touchedFiles(messages, cwd)) {
    const root = await rootOf(file), exists = fs.existsSync(file);
    if (!root) { if (exists) list.push({ file, rel: file.replace(os.homedir(), '~'), root: null, status: 'outside', kept: false, adds: 0, dels: 0, diff: '' }); continue; } // temp files that are gone: nothing to review
    const rel = path.relative(root, file);
    const st = (await git(root, ['status', '--porcelain', '--', rel]).catch(() => '')).slice(0, 2);
    let diff = '', status;
    if (st === '??') {
      status = 'added';
      const txt = exists ? fs.readFileSync(file, 'utf8').slice(0, MAX_DIFF) : '';
      diff = `--- /dev/null\n+++ b/${rel}\n` + txt.replace(/\n$/, '').split('\n').map((l) => '+' + l).join('\n');
    } else if (!st.trim() && !exists) continue; // undone new file: nothing left to show
    else if (!st.trim()) status = 'committed';
    else {
      status = st.includes('D') ? 'deleted' : st.includes('A') ? 'added' : 'modified';
      diff = (await git(root, ['diff', 'HEAD', '--no-color', '--', rel]).catch(() => '')).slice(0, MAX_DIFF);
    }
    const lines = diff.split('\n');
    const adds = lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).length, dels = lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).length;
    // kept = everything is staged (nothing left in the working tree that isn't)
    const kept = status !== 'committed' && st[0] !== ' ' && st[0] !== '?' && st[1] === ' ';
    list.push({ file, rel, root, status, kept, adds, dels, diff });
  }
  return list;
}
export async function keep(file) {
  const root = await rootOf(file); if (!root) throw new Error('This file is not in a git repository.');
  await git(root, ['add', '--', path.relative(root, file)]);
}
// Undo: tracked files go back to the last commit; new files go to the Trash (recoverable)
export async function undo(file, trash) {
  const root = await rootOf(file); if (!root) throw new Error('This file is not in a git repository, so it cannot be undone safely.');
  const rel = path.relative(root, file);
  const st = (await git(root, ['status', '--porcelain', '--', rel])).slice(0, 2);
  if (st === '??' || st[0] === 'A') { if (st[0] === 'A') await git(root, ['rm', '--cached', '--quiet', '--', rel]); if (fs.existsSync(file)) await trash(file); return 'trashed'; }
  await git(root, ['restore', '--source=HEAD', '--staged', '--worktree', '--', rel]);
  return 'restored';
}
