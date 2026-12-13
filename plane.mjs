// Minimal Plane API client (self-hosted or plane.so). Key header: X-API-Key.
export function planeClient({ url, slug, key }) {
  const base = String(url || 'https://api.plane.so').replace(/\/+$/, '').replace(/\/api(\/v1)?$/, '');
  const h = { 'X-API-Key': key, 'Content-Type': 'application/json', Accept: 'application/json' };
  const req = async (method, p, body) => {
    const r = await fetch(`${base}/api/v1/${p}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    if (!r.ok) { const t = await r.text().catch(() => ''); const e = new Error(r.status === 401 || r.status === 403 ? 'Plane refused the API key (check it in Settings → Plane).' : `Plane answered ${r.status}${t ? ': ' + t.replace(/<[^>]+>/g, ' ').slice(0, 160) : ''}`); e.status = r.status; throw e; }
    return r.status === 204 ? null : r.json();
  };
  const ws = `workspaces/${encodeURIComponent(slug)}`;
  // newer Plane calls issues "work-items"; older servers only know "issues"
  const items = async (pid, suffix = '', method = 'GET', body) => {
    try { return await req(method, `${ws}/projects/${pid}/work-items/${suffix}`, body); }
    catch (e) { if (e.status !== 404) throw e; return req(method, `${ws}/projects/${pid}/issues/${suffix}`, body); }
  };
  return {
    base,
    me: () => req('GET', 'users/me/'),
    projects: async () => { const r = await req('GET', `${ws}/projects/`); return r.results || r; },
    states: async (pid) => { const r = await req('GET', `${ws}/projects/${pid}/states/`); return r.results || r; },
    issues: async (pid) => { const r = await items(pid, '?per_page=100&order_by=-updated_at'); return r.results || r; },
    comment: (pid, iid, html) => items(pid, `${iid}/comments/`, 'POST', { comment_html: html }),
    issue: (pid, iid) => items(pid, `${iid}/`),
    update: (pid, iid, body) => items(pid, `${iid}/`, 'PATCH', body),
    link: (projectIdent, seq) => `${base.replace('://api.', '://app.')}/${slug}/browse/${projectIdent}-${seq}/`,
  };
}
export const htmlToText = (h) => String(h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|h\d|div)>/gi, '\n').replace(/<li[^>]*>/gi, '• ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, '\n\n').trim();
