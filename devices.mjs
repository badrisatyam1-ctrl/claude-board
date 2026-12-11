// Live screens and input for iOS simulators (simctl + idb) and Android emulators/phones (adb).
import { execFile } from 'node:child_process';
import { nativeImage } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const first = (...ps) => ps.find((p) => p && fs.existsSync(p)) || null;
const run = (bin, args, opts = {}) => new Promise((resolve, reject) =>
  execFile(bin, args, { timeout: 15000, maxBuffer: 64 * 1024 * 1024, encoding: opts.encoding ?? 'utf8', ...opts }, (err, out, errOut) => (err ? reject(new Error(String(errOut || err.message).trim())) : resolve(out))));

const tools = () => ({
  xcrun: first('/usr/bin/xcrun'),
  idb: first(path.join(HOME, '.local/bin/idb'), '/opt/homebrew/bin/idb', '/usr/local/bin/idb'),
  adb: first(process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'platform-tools/adb'), path.join(HOME, 'Library/Android/sdk/platform-tools/adb'), '/opt/homebrew/bin/adb', '/usr/local/bin/adb'),
});

const sizes = new Map(); // id -> { w, h (pixels), pw, ph (points) }

export async function listDevices() {
  const t = tools(), out = [];
  if (t.xcrun) {
    try {
      const j = JSON.parse(await run(t.xcrun, ['simctl', 'list', 'devices', 'booted', '-j']));
      for (const [rt, devs] of Object.entries(j.devices || {})) for (const d of devs) if (d.state === 'Booted') {
        out.push({ id: 'ios:' + d.udid, kind: 'ios', name: d.name, os: rt.replace(/.*SimRuntime\./, '').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/-(\d+)$/, ' $1'), canControl: !!t.idb });
      }
    } catch {}
  }
  if (t.adb) {
    try {
      const lines = (await run(t.adb, ['devices', '-l'])).split('\n').slice(1).filter((l) => /\sdevice\s/.test(l));
      for (const l of lines) {
        const serial = l.split(/\s+/)[0], model = (l.match(/model:(\S+)/) || [])[1] || serial;
        out.push({ id: 'android:' + serial, kind: 'android', name: model.replace(/_/g, ' '), os: serial.startsWith('emulator-') ? 'Android emulator' : 'Android device', canControl: true });
      }
    } catch {}
  }
  return { devices: out, tools: { ios: !!t.xcrun, iosControl: !!t.idb, android: !!t.adb } };
}

async function iosSize(udid) {
  const t = tools();
  if (!t.idb) return null;
  const d = JSON.parse(await run(t.idb, ['describe', '--udid', udid, '--json'], { timeout: 20000 }));
  return d.screen_dimensions ? { pw: d.screen_dimensions.width_points, ph: d.screen_dimensions.height_points } : null;
}

// One screen frame, scaled down for speed. Returns { mime, data (base64), w, h }.
export async function frame(id, maxW = 540) {
  const [kind, sid] = splitId(id), t = tools();
  let buf;
  if (kind === 'ios') {
    const f = path.join(os.tmpdir(), `cb-frame-${sid}.png`);
    await run(t.xcrun, ['simctl', 'io', sid, 'screenshot', '--type=png', f]);
    buf = fs.readFileSync(f); fs.rmSync(f, { force: true });
  } else {
    buf = await run(t.adb, ['-s', sid, 'exec-out', 'screencap', '-p'], { encoding: 'buffer' });
  }
  let img = nativeImage.createFromBuffer(buf);
  const { width, height } = img.getSize();
  const s = sizes.get(id) || {};
  s.w = width; s.h = height; sizes.set(id, s);
  if (kind === 'ios' && !s.pw) iosSize(sid).then((p) => p && Object.assign(s, p)).catch(() => {});
  if (width > maxW) img = img.resize({ width: maxW, quality: 'good' });
  const sz = img.getSize();
  return { mime: 'image/jpeg', data: img.toJPEG(72).toString('base64'), w: sz.width, h: sz.height };
}

// Input. x, y are fractions of the screen (0..1), so the caller never needs to know the device size.
export async function input(id, a) {
  const [kind, sid] = splitId(id), t = tools();
  const s = sizes.get(id) || {};
  if (kind === 'ios') {
    if (!t.idb) throw new Error('Controlling iPhone simulators needs idb.');
    if (!s.pw) Object.assign(s, (await iosSize(sid)) || {}), sizes.set(id, s);
    const px = (f) => String(Math.round(f * s.pw)), py = (f) => String(Math.round(f * s.ph));
    const idb = (...args) => run(t.idb, ['ui', ...args, '--udid', sid], { timeout: 20000 });
    if (a.type === 'tap') return idb('tap', px(a.x), py(a.y), ...(a.long ? ['--duration', '0.8'] : []));
    if (a.type === 'swipe') return idb('swipe', px(a.x), py(a.y), px(a.x2), py(a.y2), '--duration', String(Math.max(0.1, (a.ms || 300) / 1000)));
    if (a.type === 'text') return idb('text', a.text);
    if (a.type === 'key') return a.key === 'enter' ? idb('key', '40') : a.key === 'delete' ? idb('key', '42') : null;
    if (a.type === 'button') return idb('button', { home: 'HOME', lock: 'LOCK', siri: 'SIRI' }[a.button] || 'HOME');
  } else {
    if (!s.w) await frame(id);
    const px = (f) => String(Math.round(f * sizes.get(id).w)), py = (f) => String(Math.round(f * sizes.get(id).h));
    const sh = (...args) => run(t.adb, ['-s', sid, 'shell', 'input', ...args]);
    if (a.type === 'tap') return a.long ? sh('swipe', px(a.x), py(a.y), px(a.x), py(a.y), '800') : sh('tap', px(a.x), py(a.y));
    if (a.type === 'swipe') return sh('swipe', px(a.x), py(a.y), px(a.x2), py(a.y2), String(a.ms || 300));
    if (a.type === 'text') return sh('text', a.text.replace(/([\\'"`$&|;<>()* ])/g, (m) => (m === ' ' ? '%s' : '\\' + m)));
    if (a.type === 'key') return sh('keyevent', a.key === 'enter' ? '66' : a.key === 'delete' ? '67' : '66');
    if (a.type === 'button') return sh('keyevent', { home: '3', back: '4', recents: '187', lock: '26' }[a.button] || '3');
  }
  throw new Error('Unknown action');
}

export async function openSimulatorApp() { return run('/usr/bin/open', ['-a', 'Simulator']); }

function splitId(id) {
  const i = String(id).indexOf(':');
  if (i < 0) throw new Error('Bad device id');
  const kind = id.slice(0, i), sid = id.slice(i + 1);
  if (!['ios', 'android'].includes(kind) || !/^[\w.:-]+$/.test(sid)) throw new Error('Bad device id');
  return [kind, sid];
}
