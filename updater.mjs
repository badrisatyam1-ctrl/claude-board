// In-app updates from the project's GitHub releases.
// check(): is there a newer release with a Mac zip?  install(): download it,
// unpack it, and swap the app bundle after Claude Board quits, then reopen it.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const REPO = 'bouchinaseifeddine/claude-board';
const API = process.env.CB_UPDATE_URL || `https://api.github.com/repos/${REPO}/releases/latest`;
const ASSET = /-mac-arm64\.zip$/i;
const dbg = (...a) => { if (process.env.CB_DEBUG) console.error('[update]', ...a); };

const parse = (v) => String(v || '').replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
export function newer(a, b) { // is version a newer than b?
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

export async function check(current) {
  const r = await fetch(API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Claude-Board-updater' }, signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return { current, latest: current, available: false };
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const rel = await r.json();
  const latest = String(rel.tag_name || '').replace(/^v/i, '');
  const asset = (rel.assets || []).find((a) => ASSET.test(a.name));
  return {
    current, latest, available: !!asset && newer(latest, current),
    notes: String(rel.body || '').slice(0, 4000), page: rel.html_url || `https://github.com/${REPO}/releases/latest`,
    url: asset?.browser_download_url || null, size: asset?.size || 0, name: asset?.name || null, published: rel.published_at || null,
  };
}

// Where the running app lives: …/Claude Board.app
export function bundlePath() {
  if (process.env.CB_UPDATE_URL && process.env.CB_UPDATE_TARGET) return process.env.CB_UPDATE_TARGET; // tests only
  const p = process.execPath.split(path.sep);
  const i = p.findIndex((s) => s.endsWith('.app'));
  return i < 0 ? null : p.slice(0, i + 1).join(path.sep);
}

async function download(url, file, total, onProgress) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Claude-Board-updater' }, redirect: 'follow' });
  if (!r.ok || !r.body) throw new Error(`Download failed (${r.status})`);
  const size = +r.headers.get('content-length') || total || 0;
  const out = fs.createWriteStream(file);
  out.on('error', () => {});
  let got = 0, last = 0;
  dbg('download start', size);
  // read until we have every byte (don't wait for the server to close the stream), give up if it stalls
  const reader = r.body.getReader();
  for (;;) {
    let timer;
    const stall = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('The download stopped. Check your connection and try again.')), 60000); });
    let chunk;
    try { chunk = await Promise.race([reader.read(), stall]); } finally { clearTimeout(timer); }
    if (chunk.done) break;
    got += chunk.value.length;
    if (!out.write(chunk.value)) { dbg('wait drain', got); await new Promise((res) => out.once('drain', res)); }
    if (Date.now() - last > 250) { last = Date.now(); onProgress?.({ got, size }); }
    if (size && got >= size) { dbg('all bytes', got); break; }
  }
  reader.cancel().catch(() => {});
  dbg('loop done', got);
  await new Promise((res, rej) => { out.once('error', rej); out.end(res); });
  dbg('file closed');
  onProgress?.({ got, size });
  if (size && got !== size) throw new Error('The download was incomplete. Please try again.');
}

// Download + unpack + verify, then hand over to a small script that swaps the
// app once this process has quit and opens the new one.
export async function install(info, { workDir, onProgress, relaunchArgs = [] }) {
  const target = bundlePath();
  if (!target) throw new Error('Updates only work in the installed app.');
  if (!info?.url) throw new Error('This release has no Mac download.');
  try { fs.accessSync(path.dirname(target), fs.constants.W_OK); }
  catch { throw new Error(`Claude Board can't write to ${path.dirname(target)}. Download the new version from GitHub instead.`); }

  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });
  const zip = path.join(workDir, 'update.zip'), out = path.join(workDir, 'unpacked');
  onProgress?.({ phase: 'download', got: 0, size: info.size });
  await download(info.url, zip, info.size, (p) => onProgress?.({ phase: 'download', ...p }));

  onProgress?.({ phase: 'unpack' });
  fs.mkdirSync(out);
  dbg('unpack');
  await run('/usr/bin/ditto', ['-x', '-k', zip, out]);
  dbg('unpacked');
  const app = fs.readdirSync(out).find((n) => n.endsWith('.app'));
  if (!app) throw new Error('The download did not contain the app.');
  const fresh = path.join(out, app);
  const { stdout } = await run('/usr/bin/defaults', ['read', path.join(fresh, 'Contents', 'Info.plist'), 'CFBundleShortVersionString']);
  const ver = stdout.trim();
  if (info.latest && ver !== info.latest) throw new Error(`The download is version ${ver}, expected ${info.latest}.`);
  await run('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', fresh]).catch(() => {});
  dbg('verify', ver);
  await run('/usr/bin/codesign', ['--verify', '--deep', fresh]).catch(() => { throw new Error('The downloaded app failed its signature check.'); });

  // swap script: waits for us to quit, keeps the old app until the new one is in place
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const script = path.join(workDir, 'swap.sh');
  fs.writeFileSync(script, `#!/bin/bash
while kill -0 ${process.pid} 2>/dev/null; do sleep 0.5; done
sleep 0.5
OLD=${q(target)}; NEW=${q(fresh)}; BAK="$OLD.previous"
rm -rf "$BAK"
if mv "$OLD" "$BAK" && /usr/bin/ditto "$NEW" "$OLD"; then rm -rf "$BAK"; else rm -rf "$OLD"; mv "$BAK" "$OLD"; fi
unset CB_SHOT CB_EVAL CB_WAIT CB_UPDATE_URL CB_UPDATE_TARGET CB_FAKE_VERSION
/usr/bin/open -n "$OLD"${relaunchArgs.length ? ' --args ' + relaunchArgs.map(q).join(' ') : ''}
rm -rf ${q(workDir)}
`, { mode: 0o755 });
  const child = spawn('/bin/bash', [script], { detached: true, stdio: 'ignore' });
  child.unref();
  onProgress?.({ phase: 'restart', version: ver });
  return { version: ver };
}
