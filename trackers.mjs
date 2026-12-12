// Planning tools: tickets in, results out.
// Every provider gives the same small surface:
//   verify() → { name }      projects() → [{ id, name, ident }]
//   issues(project) → [{ id, ident, name, state, mine, priority, description, link }]   (open ones only)
//   comment(project, issueId, text) → posts plain text as a comment
import { planeClient, htmlToText } from './plane.mjs';

const TIMEOUT = 20000;
const trim = (u) => String(u || '').trim().replace(/\/+$/, '');
const PRIO = { urgent: 'urgent', highest: 'urgent', critical: 'urgent', blocker: 'urgent', high: 'high', major: 'high', medium: 'medium', normal: 'medium', low: 'low', lowest: 'low', minor: 'low', trivial: 'low' };
const prio = (v) => PRIO[String(v || '').toLowerCase()] || 'none';

async function http(name, url, { method = 'GET', headers = {}, body, auth } = {}) {
  const r = await fetch(url, { method, headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(TIMEOUT) });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    const e = new Error(r.status === 401 || r.status === 403 ? `${name} refused the ${auth || 'token'}. Check it in Settings → Planning tools.` : `${name} answered ${r.status}${t ? ': ' + t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160) : ''}`);
    e.status = r.status; throw e;
  }
  return r.status === 204 ? null : r.json();
}

// Atlassian document format → plain text
function adfText(n) {
  if (!n) return '';
  if (typeof n === 'string') return n;
  if (n.type === 'text') return n.text || '';
  if (n.type === 'hardBreak') return '\n';
  const inner = (n.content || []).map(adfText).join('');
  if (n.type === 'listItem') return '• ' + inner.trim() + '\n';
  if (['paragraph', 'heading', 'codeBlock', 'blockquote'].includes(n.type)) return inner + '\n\n';
  return inner;
}

const providers = {
  plane: {
    name: 'Plane', color: '#3f76ff', short: 'P',
    help: 'In Plane, open Profile settings → Personal access tokens and create one.',
    fields: [
      { key: 'url', label: 'Plane address', hint: 'Leave empty for plane.so, or enter your own server.', placeholder: 'https://api.plane.so', optional: true },
      { key: 'slug', label: 'Workspace', hint: 'The part after the address in your Plane links.', placeholder: 'my-workspace' },
    ],
    keyLabel: 'API key', keyPlaceholder: 'plane_api_…',
    client(cfg, key) {
      const c = planeClient({ ...cfg, key });
      return {
        async verify() { const me = await c.me(); await c.projects(); return { name: me.display_name || me.first_name || me.email || 'you' }; },
        async projects() { return (await c.projects()).map((p) => ({ id: p.id, name: p.name, ident: p.identifier })); },
        async issues(p) {
          const [me, states, list] = await Promise.all([c.me(), c.states(p.id).catch(() => []), c.issues(p.id)]);
          const st = Object.fromEntries(states.map((x) => [x.id, x]));
          return list.map((i) => {
            const s = typeof i.state === 'object' ? i.state : st[i.state] || {};
            const assignees = (i.assignees || []).map((a) => (typeof a === 'object' ? a.id : a));
            return { id: i.id, ident: `${p.ident}-${i.sequence_id}`, name: i.name, state: s.name || '', done: ['completed', 'cancelled'].includes(s.group), mine: assignees.includes(me.id), priority: prio(i.priority),
              description: htmlToText(i.description_html || i.description_stripped || ''), link: c.link(p.ident, i.sequence_id) };
          }).filter((i) => !i.done);
        },
        comment(p, id, text) {
          const html = String(text).split(/\n{2,}/).map((x) => `<p>${x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>`).join('');
          return c.comment(p.id, id, html);
        },
      };
    },
  },

  linear: {
    name: 'Linear', color: '#5e6ad2', short: 'L',
    help: 'In Linear, open Settings → Security & access → Personal API keys and create one.',
    fields: [],
    keyLabel: 'API key', keyPlaceholder: 'lin_api_…',
    client(cfg, key) {
      const url = process.env.CB_LINEAR_URL || 'https://api.linear.app/graphql';
      const gql = async (query, variables) => {
        const r = await http('Linear', url, { method: 'POST', headers: { Authorization: key }, body: { query, variables }, auth: 'API key' });
        if (r.errors?.length) throw new Error('Linear: ' + r.errors[0].message);
        return r.data;
      };
      const PR = ['none', 'urgent', 'high', 'medium', 'low'];
      return {
        async verify() { const d = await gql('{ viewer { id name } }'); return { name: d.viewer.name }; },
        async projects() { const d = await gql('{ teams(first: 100) { nodes { id name key } } }'); return d.teams.nodes.map((t) => ({ id: t.id, name: t.name, ident: t.key })); },
        async issues(p) {
          const d = await gql(`query($team: ID!) { viewer { id } issues(first: 100, orderBy: updatedAt, filter: { team: { id: { eq: $team } }, state: { type: { nin: ["completed", "canceled"] } } }) {
            nodes { id identifier title description url priority state { name } assignee { id } } } }`, { team: p.id });
          return d.issues.nodes.map((i) => ({ id: i.id, ident: i.identifier, name: i.title, state: i.state?.name || '', mine: i.assignee?.id === d.viewer.id, priority: PR[i.priority] || 'none', description: i.description || '', link: i.url }));
        },
        async comment(p, id, text) { const d = await gql('mutation($id: String!, $body: String!) { commentCreate(input: { issueId: $id, body: $body }) { success } }', { id, body: text }); if (!d.commentCreate.success) throw new Error('Linear did not save the comment.'); },
      };
    },
  },

  jira: {
    name: 'Jira', color: '#2684ff', short: 'J',
    help: 'Jira Cloud: create an API token at id.atlassian.com → Security → API tokens, and enter your Atlassian email. Jira Server or Data Center: leave the email empty and paste a personal access token.',
    fields: [
      { key: 'url', label: 'Jira address', hint: 'For example https://your-team.atlassian.net', placeholder: 'https://your-team.atlassian.net' },
      { key: 'email', label: 'Email', hint: 'Your Atlassian login. Leave empty for Jira Server.', placeholder: 'you@example.com', optional: true },
    ],
    keyLabel: 'API token', keyPlaceholder: 'Paste the token',
    client(cfg, key) {
      const base = trim(cfg.url); if (!/^https?:\/\//.test(base)) throw new Error('Enter your Jira address, for example https://your-team.atlassian.net.');
      const cloud = !!cfg.email;
      const headers = { Authorization: cloud ? 'Basic ' + Buffer.from(`${cfg.email}:${key}`).toString('base64') : `Bearer ${key}` };
      const v = cloud ? 3 : 2;
      const get = (p) => http('Jira', `${base}/rest/api/${v}/${p}`, { headers, auth: 'API token' });
      let meP;
      const me = () => (meP ||= get('myself'));
      return {
        async verify() { const m = await me(); return { name: m.displayName || m.name || m.emailAddress || 'you' }; },
        async projects() {
          const r = cloud ? await get('project/search?maxResults=100&orderBy=-lastIssueUpdatedTime') : await get('project');
          return (r.values || r).map((p) => ({ id: p.id, name: p.name, ident: p.key }));
        },
        async issues(p) {
          const jql = encodeURIComponent(`project = "${p.ident}" AND statusCategory != Done ORDER BY updated DESC`);
          const fields = 'summary,status,assignee,priority,description';
          const [m, r] = await Promise.all([me(), get(cloud ? `search/jql?jql=${jql}&maxResults=100&fields=${fields}` : `search?jql=${jql}&maxResults=100&fields=${fields}`)]);
          return (r.issues || []).map((i) => {
            const f = i.fields || {}, a = f.assignee;
            return { id: i.key, ident: i.key, name: f.summary || '', state: f.status?.name || '', priority: prio(f.priority?.name),
              mine: !!a && (cloud ? a.accountId === m.accountId : a.name === m.name || a.key === m.key),
              description: (typeof f.description === 'string' ? f.description : adfText(f.description)).replace(/\n{3,}/g, '\n\n').trim(), link: `${base}/browse/${i.key}` };
          });
        },
        // v2 takes plain text on both Cloud and Server
        comment: (p, id, text) => http('Jira', `${base}/rest/api/2/issue/${encodeURIComponent(id)}/comment`, { method: 'POST', headers, body: { body: text }, auth: 'API token' }),
      };
    },
  },

  github: {
    name: 'GitHub Issues', color: '#8b5cf6', short: 'GH',
    help: 'On GitHub, open Settings → Developer settings → Personal access tokens and create one that can read and write issues.',
    fields: [{ key: 'url', label: 'GitHub address', hint: 'Leave empty for github.com. For GitHub Enterprise use https://github.example.com/api/v3', placeholder: 'https://api.github.com', optional: true }],
    keyLabel: 'Access token', keyPlaceholder: 'github_pat_… or ghp_…',
    client(cfg, key) {
      const base = trim(cfg.url) || 'https://api.github.com';
      const headers = { Authorization: `Bearer ${key}`, 'X-GitHub-Api-Version': '2022-11-28' };
      const get = (p) => http('GitHub', `${base}/${p}`, { headers, auth: 'access token' });
      let meP; const me = () => (meP ||= get('user'));
      return {
        async verify() { const m = await me(); return { name: m.name || m.login }; },
        async projects() {
          const r = await get('user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member');
          return r.filter((x) => x.has_issues !== false).map((x) => ({ id: x.full_name, name: x.full_name, ident: x.name }));
        },
        async issues(p) {
          const [m, r] = await Promise.all([me(), get(`repos/${p.id}/issues?state=open&per_page=100&sort=updated`)]);
          return r.filter((i) => !i.pull_request).map((i) => {
            const label = (i.labels || []).map((l) => (typeof l === 'string' ? l : l.name)).find((l) => /prio|urgent|critical/i.test(l)) || '';
            return { id: String(i.number), ident: `${p.ident}#${i.number}`, name: i.title, state: (i.labels || []).map((l) => (typeof l === 'string' ? l : l.name)).slice(0, 2).join(', ') || 'Open',
              mine: (i.assignees || []).some((a) => a.login === m.login), priority: prio(label.replace(/.*[:\s/-]/, '')), description: i.body || '', link: i.html_url };
          });
        },
        comment: (p, id, text) => http('GitHub', `${base}/repos/${p.id}/issues/${id}/comments`, { method: 'POST', headers, body: { body: text }, auth: 'access token' }),
      };
    },
  },

  gitlab: {
    name: 'GitLab Issues', color: '#fc6d26', short: 'GL',
    help: 'In GitLab, open Preferences → Access tokens and create a personal access token with the "api" scope.',
    fields: [{ key: 'url', label: 'GitLab address', hint: 'Leave empty for gitlab.com, or enter your own server.', placeholder: 'https://gitlab.com', optional: true }],
    keyLabel: 'Access token', keyPlaceholder: 'glpat-…',
    client(cfg, key) {
      const base = (trim(cfg.url) || 'https://gitlab.com').replace(/\/api\/v4$/, '') + '/api/v4';
      const headers = { 'PRIVATE-TOKEN': key };
      const get = (p) => http('GitLab', `${base}/${p}`, { headers, auth: 'access token' });
      let meP; const me = () => (meP ||= get('user'));
      return {
        async verify() { const m = await me(); return { name: m.name || m.username }; },
        async projects() {
          const r = await get('projects?membership=true&simple=true&per_page=100&order_by=last_activity_at&with_issues_enabled=true');
          return r.map((x) => ({ id: String(x.id), name: x.path_with_namespace, ident: x.path }));
        },
        async issues(p) {
          const [m, r] = await Promise.all([me(), get(`projects/${p.id}/issues?state=opened&per_page=100&order_by=updated_at`)]);
          return r.map((i) => {
            const label = (i.labels || []).find((l) => /prio|urgent|critical/i.test(l)) || '';
            return { id: String(i.iid), ident: `${p.ident}#${i.iid}`, name: i.title, state: (i.labels || []).slice(0, 2).join(', ') || 'Open',
              mine: (i.assignees || []).some((a) => a.id === m.id) || i.assignee?.id === m.id, priority: prio(label.replace(/.*[:\s/-]/, '')), description: i.description || '', link: i.web_url };
          });
        },
        comment: (p, id, text) => http('GitLab', `${base}/projects/${p.id}/issues/${id}/notes`, { method: 'POST', headers, body: { body: text }, auth: 'access token' }),
      };
    },
  },
};

export const TRACKERS = providers;
export const trackerList = () => Object.entries(providers).map(([id, p]) => ({ id, name: p.name, color: p.color, short: p.short, help: p.help, fields: p.fields, keyLabel: p.keyLabel, keyPlaceholder: p.keyPlaceholder }));
export function trackerClient(id, cfg, key) {
  const p = providers[id]; if (!p) throw new Error(`Unknown planning tool: ${id}`);
  for (const f of p.fields) if (!f.optional && !String(cfg[f.key] || '').trim()) throw new Error(`Fill in “${f.label}” for ${p.name}.`);
  return p.client(cfg, key);
}
