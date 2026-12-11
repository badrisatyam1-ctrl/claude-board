// Usage: your plan limits (5-hour and weekly windows, per account) and which chats used the most.
import fs from 'node:fs';
import path from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';

// ---------- plan limits, asked from Claude Code itself (sends no message, costs nothing) ----------
const limitCache = new Map(); // accountId -> { at, value }
export async function planLimits(acc, { env, claude, cwd }, maxAge = 60000) {
  const hit = limitCache.get(acc.id);
  if (hit && Date.now() - hit.at < maxAge) return hit.value;
  let close; const idle = new Promise((r) => (close = r));
  const q = query({ prompt: (async function* () { await idle; })(), options: { cwd, env, persistSession: false, settingSources: [], strictMcpConfig: true, mcpServers: {}, ...(claude ? { pathToClaudeCodeExecutable: claude } : {}) } });
  const drain = (async () => { try { for await (const _ of q) {} } catch {} })();
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('Claude Code did not answer in time.')), 30000));
  let value;
  try {
    const [u, info] = await Promise.race([Promise.all([q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), q.accountInfo().catch(() => ({}))]), timeout]);
    const r = u.rate_limits || {}, win = (w, label) => w && (w.utilization != null) ? { label, pct: w.utilization_precise ?? w.utilization, resetsAt: w.resets_at } : null;
    value = {
      ok: true, available: !!u.rate_limits_available, plan: u.subscription_type || info.subscriptionType || null, email: info.email || null,
      windows: [win(r.five_hour, 'Current 5-hour session'), win(r.seven_day, 'This week · all models'), win(r.seven_day_opus, 'This week · Opus'), win(r.seven_day_sonnet, 'This week · Sonnet'),
        ...(r.model_scoped || []).map((m) => win(m, `This week · ${m.display_name}`))].filter(Boolean),
      extra: r.extra_usage?.is_enabled ? { used: r.extra_usage.used_credits, limit: r.extra_usage.monthly_limit, pct: r.extra_usage.utilization, currency: r.extra_usage.currency || 'USD' } : null,
    };
  } catch (e) {
    value = { ok: false, error: String(e?.message || e) };
  } finally {
    close(); try { q.close?.(); } catch {} drain.catch(() => {});
  }
  limitCache.set(acc.id, { at: Date.now(), value });
  return value;
}

// ---------- tokens per chat and per day, read from the chat files ----------
const fileCache = new Map(); // file -> { mtime, size, days: { 'YYYY-MM-DD': { tokens, byModel } } }
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

async function scanFile(file) {
  const st = await fs.promises.stat(file), hit = fileCache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.days;
  const days = {}, seen = new Set();
  const text = await fs.promises.readFile(file, 'utf8');
  await new Promise((r) => setImmediate(r)); // let the app breathe between files
  for (const l of text.split('\n')) {
    if (!l.includes('"usage"') || !l.includes('"assistant"')) continue;
    let e; try { e = JSON.parse(l); } catch { continue; }
    const m = e.message, u = m?.usage; if (e.type !== 'assistant' || !u) continue;
    const id = m.id || e.uuid; if (seen.has(id)) continue; seen.add(id); // one reply streams as several lines
    const k = dayKey(Date.parse(e.timestamp) || st.mtimeMs);
    // the tokens that count toward limits: new input, writes to the cache, and output (cache reads are cheap)
    const t = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
    const d = (days[k] ||= { tokens: 0, cacheRead: 0, byModel: {} });
    d.tokens += t; d.cacheRead += u.cache_read_input_tokens || 0;
    const model = (m.model || 'other').replace(/^claude-/, '').replace(/-\d{8}$/, '');
    if (model !== '<synthetic>') d.byModel[model] = (d.byModel[model] || 0) + t;
  }
  fileCache.set(file, { mtime: st.mtimeMs, size: st.size, days });
  return days;
}

let running = null;
export function tokenUsage(projectsDir, days = 7) { return (running ||= scanAll(projectsDir, days).finally(() => (running = null))); }
async function scanAll(projectsDir, days) {
  const since = Date.now() - days * 86400000, today = dayKey(Date.now());
  const byDay = {}, bySession = {}, byModel = {};
  for (const d of fs.readdirSync(projectsDir)) {
    const dir = path.join(projectsDir, d);
    let files; try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) {
      const full = path.join(dir, f);
      try { if (fs.statSync(full).mtimeMs < since) continue; } catch { continue; }
      let per; try { per = await scanFile(full); } catch { continue; }
      const sid = f.slice(0, -6);
      for (const [k, v] of Object.entries(per)) {
        if (Date.parse(k + 'T23:59:59') < since) continue;
        byDay[k] = (byDay[k] || 0) + v.tokens;
        const s = (bySession[sid] ||= { today: 0, week: 0, cwd: d });
        s.week += v.tokens; if (k === today) s.today += v.tokens;
        for (const [mm, n] of Object.entries(v.byModel)) byModel[mm] = (byModel[mm] || 0) + n;
      }
    }
  }
  const dayList = [];
  for (let i = days - 1; i >= 0; i--) { const k = dayKey(Date.now() - i * 86400000); dayList.push({ day: k, tokens: byDay[k] || 0 }); }
  return { today: byDay[today] || 0, week: dayList.reduce((a, b) => a + b.tokens, 0), days: dayList, bySession, byModel };
}
