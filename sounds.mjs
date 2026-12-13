// Soft notification chimes, made here as small WAV files (no audio assets to ship) and played with afplay.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const RATE = 44100;
// [frequency Hz, start s, length s, loudness]. Low, slow, overlapping notes so each sound is a soft swell, not a ping.
const SOUNDS = {
  // needs your approval: two soft notes gently rising (C5 → F5)
  permission: [[523.25, 0, 1.6, 1], [698.46, 0.22, 1.9, 0.85]],
  // has a question: three soft notes rising slowly (A4 → C#5 → E5)
  question: [[440, 0, 1.5, 0.9], [554.37, 0.2, 1.6, 0.85], [659.25, 0.4, 2, 0.8]],
  // finished: a warm chord that settles down to the root (E5 → C5 → G4)
  done: [[659.25, 0, 1.7, 0.7], [523.25, 0.24, 1.9, 0.85], [392, 0.48, 2.4, 1]],
};
const VERSION = 2; // bump when the sounds change so the cached files are rebuilt

function render(notes) {
  const total = Math.max(...notes.map(([, s, l]) => s + l)) + 0.6;
  const buf = new Float32Array(Math.ceil(total * RATE));
  for (const [f, start, len, amp] of notes) {
    const s0 = Math.floor(start * RATE), n = Math.floor(len * RATE);
    for (let i = 0; i < n && s0 + i < buf.length; i++) {
      const t = i / RATE;
      const attack = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, t / 0.06)); // 60 ms smooth swell in, no edge at all
      const decay = Math.exp(-t * 2.2);                      // slow, soft fade
      const tail = Math.min(1, (n - i) / (0.3 * RATE));      // long fade to silence at the end
      // pure sine plus a slightly detuned twin for warmth (a gentle shimmer, no bright overtones)
      const tone = Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * 1.003 * t) + 0.06 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t * 6);
      buf[s0 + i] += tone * attack * decay * tail * amp;
    }
  }
  // soft room: three quiet echoes blend the notes together
  for (const [d, g] of [[0.11, 0.22], [0.23, 0.13], [0.37, 0.07]]) {
    const off = Math.floor(d * RATE);
    for (let i = buf.length - 1; i >= off; i--) buf[i] += buf[i - off] * g;
  }
  let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v));
  const gain = 0.22 / (peak || 1); // quieter than before
  const pcm = Buffer.alloc(44 + buf.length * 2);
  pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + buf.length * 2, 4); pcm.write('WAVE', 8);
  pcm.write('fmt ', 12); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(RATE, 24); pcm.writeUInt32LE(RATE * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34);
  pcm.write('data', 36); pcm.writeUInt32LE(buf.length * 2, 40);
  for (let i = 0; i < buf.length; i++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i] * gain)) * 32767), 44 + i * 2);
  return pcm;
}

// Tones you can pick per event in Settings → Notifications: our own soft chimes, plus a few gentle macOS sounds.
export const TONES = [
  { id: 'permission', name: 'Soft rise' },
  { id: 'question', name: 'Gentle question' },
  { id: 'done', name: 'Warm settle' },
  ...['Glass', 'Purr', 'Tink', 'Pop', 'Bottle', 'Hero'].map((n) => ({ id: `sys:${n}`, name: `macOS ${n}` })),
];

let dir = null, last = 0;
export function initSounds(userData) { dir = path.join(userData, 'sounds'); }
function file(tone) {
  if (tone.startsWith('sys:')) { const f = `/System/Library/Sounds/${tone.slice(4)}.aiff`; return fs.existsSync(f) ? f : null; }
  if (!SOUNDS[tone]) return null;
  const f = path.join(dir, `${tone}-v${VERSION}.wav`);
  if (!fs.existsSync(f)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, render(SOUNDS[tone])); }
  return f;
}
// tone: an id from TONES. volume 0–1. force skips the "not twice in a row" guard (used by the Settings preview).
export function playSound(tone, { volume = 0.7, force = false } = {}) {
  if (!dir || process.platform !== 'darwin') return;
  const now = Date.now();
  if (!force && now - last < 1500) return; // several chats at once → one chime, not a pile-up
  try {
    const f = file(String(tone || '')); if (!f) return;
    last = now;
    const v = Math.max(0, Math.min(1, Number(volume) || 0)); if (!v) return;
    spawn('afplay', ['-v', String(v), f], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
}
