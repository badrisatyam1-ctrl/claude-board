// Planning tools: tickets in, results out.
// Every provider gives the same small surface:
//   verify() → { name }      projects() → [{ id, name, ident }]
//   issues(project) → [{ id, ident, name, state, mine, priority, description, link }]   (open ones only)
//   comment(project, issueId, text) → posts plain text as a comment
//   move(project, issueId, step) → moves the ticket to the state that fits the card's column; returns the new state's name, or null if it was already there
//     step: 'todo' | 'started' | 'review' | 'done'
//   status(project, issueId) → { name, type } with type 'backlog' | 'todo' | 'started' | 'done' | 'cancel'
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

// Pick the ticket state that fits a step, from states normalised to { id, name, type }
// with type 'backlog' | 'todo' | 'started' | 'done' | 'cancel' (listed in the tool's own order).
// Returns null when the ticket already fits, so a card move never undoes finer states someone set by hand.
const HINT = { todo: /^(to ?do|open|ready|selected|next)/i, started: /progress|doing|started|active|develop|working/i, review: /review|test|qa|verif/i, done: /^(done|complete|closed|resolved|finished|shipped|released)/i };
const CANCEL = /won.?t|cancel|reject|duplicate|invalid|declin|obsolete/i;
export function pickState(states, current, step) {
  const isReview = (s) => HINT.review.test(s.name);
  const pool = states.filter((s) => s.type === (step === 'review' ? 'started' : step) && !CANCEL.test(s.name));
  if (!pool.length) return null;
  if (step === 'todo' && ['backlog', 'todo'].includes(current?.type)) return null;
  if (step === 'started' && current?.type === 'started' && !isReview(current)) return null;
  if (step === 'done' && ['done', 'cancel'].includes(current?.type)) return null; // a cancelled ticket is finished too: never turn it into Done
  let pick;
  if (step === 'review') {
    pick = pool.find(isReview);
    if (!pick) { if (current?.type === 'started') return null; pick = pool.find((s) => !isReview(s)) || pool[0]; } // no review state: at least started
  } else if (step === 'started') pick = pool.find((s) => HINT.started.test(s.name) && !isReview(s)) || pool.find((s) => !isReview(s)) || pool[0];
  else pick = pool.find((s) => HINT[step].test(s.name)) || pool[0];
  return current && pick.id === current.id ? null : pick;
}
// Is a ticket already where a step wants it? (when no transition to the target is open)
const STEP_NAME = { todo: 'To Do', started: 'In Progress', review: 'In Review', done: 'Done' };
function fitsStep(cur, step) {
  if (!cur) return false;
  if (step === 'todo') return ['backlog', 'todo'].includes(cur.type);
  if (step === 'done') return ['done', 'cancel'].includes(cur.type);
  return cur.type === 'started' && (step === 'review' || !HINT.review.test(cur.name)); // review: started is the closest a workflow without a review state gets
}
// One step on the way to a state that isn't directly reachable: the open state that gets
// closer (To Do → In Progress → Done), preferring In Progress over review states.
function stepToward(states, cur, step) {
  const rank = { backlog: 0, todo: 0, started: 1, done: 2, cancel: 2 }, want = { todo: 0, started: 1, review: 1, done: 2 }[step], from = rank[cur?.type] ?? 0;
  const open = states.filter((s) => !CANCEL.test(s.name) && s.type !== 'cancel'), gap = (s) => Math.abs(want - rank[s.type]);
  const closer = open.filter((s) => gap(s) < Math.abs(want - from));
  if (closer.length) return closer.find((s) => s.type === 'started' && !HINT.review.test(s.name)) || closer.find((s) => s.type === 'started') || closer[0];
  // nothing closer: a sideways step inside "in progress" (In Progress → Code Review on the way to Done)
  if (step === 'done' && cur?.type === 'started') return open.find((s) => s.type === 'started' && HINT.review.test(s.name)) || open.find((s) => s.type === 'started') || null;
  // reopening: many workflows only lead from Done back to To Do (Done → To Do → In Progress)
  if (['done', 'cancel'].includes(cur?.type) && step !== 'done') return open.find((s) => s.type === 'todo') || null;
  return null;
}
const GROUP = { backlog: 'backlog', triage: 'backlog', unstarted: 'todo', started: 'started', completed: 'done', cancelled: 'cancel', canceled: 'cancel' };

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
        async move(p, id, step) {
          const [states, issue] = await Promise.all([c.states(p.id), c.issue(p.id, id)]);
          const list = [...states].sort((a, b) => (a.sequence || 0) - (b.sequence || 0)).map((x) => ({ id: x.id, name: x.name, type: GROUP[x.group] || x.group }));
          const cur = typeof issue.state === 'object' ? issue.state?.id : issue.state;
          const to = pickState(list, list.find((x) => x.id === cur), step); if (!to) return null;
          await c.update(p.id, id, { state: to.id }); return to.name;
        },
        async status(p, id) {
          const [states, issue] = await Promise.all([c.states(p.id), c.issue(p.id, id)]);
          const cur = typeof issue.state === 'object' ? issue.state?.id : issue.state, s = states.find((x) => x.id === cur) || {};
          return { name: s.name || '', type: GROUP[s.group] || s.group || 'todo' };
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
        async move(p, id, step) {
          const d = await gql('query($id: String!) { issue(id: $id) { state { id name type } team { states { nodes { id name type position } } } } }', { id });
          const norm = (x) => ({ id: x.id, name: x.name, type: GROUP[x.type] || x.type });
          const list = [...d.issue.team.states.nodes].sort((a, b) => a.position - b.position).map(norm);
          const to = pickState(list, d.issue.state && norm(d.issue.state), step); if (!to) return null;
          const r = await gql('mutation($id: String!, $s: String!) { issueUpdate(id: $id, input: { stateId: $s }) { success } }', { id, s: to.id });
          if (!r.issueUpdate.success) throw new Error('Linear did not change the state.');
          return to.name;
        },
        async status(p, id) {
          const d = await gql('query($id: String!) { issue(id: $id) { state { name type } } }', { id });
          return { name: d.issue.state?.name || '', type: GROUP[d.issue.state?.type] || 'todo' };
        },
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
        // Jira only moves along its workflow: pick among the transitions open from the current status.
        // When the target isn't one step away (To Do → Done with no direct transition), walk there
        // through the states in between, In Progress first, at most 3 steps.
        async move(p, id, step) {
          const k = encodeURIComponent(id), v2 = (x) => http('Jira', `${base}/rest/api/2/${x}`, { headers, auth: 'API token' });
          const CAT = { new: 'todo', indeterminate: 'started', done: 'done' };
          const seen = new Set(); let moved = null;
          for (let hop = 0; hop < 3; hop++) {
            const [issue, tr] = await Promise.all([v2(`issue/${k}?fields=status`), v2(`issue/${k}/transitions`)]);
            const st = issue.fields?.status || {}, cur = { id: st.id, name: st.name || '', type: CAT[st.statusCategory?.key] || 'todo' };
            seen.add(cur.id);
            const list = (tr.transitions || []).filter((t) => t.to).map((t) => ({ id: t.to.id, name: t.to.name, type: CAT[t.to.statusCategory?.key] || 'todo', tid: t.id }));
            const go = (to) => http('Jira', `${base}/rest/api/2/issue/${k}/transitions`, { method: 'POST', headers, body: { transition: { id: to.tid } }, auth: 'API token' });
            const to = pickState(list, cur, step);
            if (to) {
              await go(to);
              if (step === 'review' && !HINT.review.test(to.name) && hop < 2) { moved = to.name; continue; } // got to In Progress: one more step to a review state, if the workflow has one
              return to.name;
            }
            if (fitsStep(cur, step)) return moved;
            const via = stepToward(list.filter((x) => !seen.has(x.id)), cur, step);
            if (!via) throw new Error(`Jira has no way to move ${id} from “${cur.name}” to ${STEP_NAME[step]}. Move it by hand in Jira.`);
            await go(via); moved = via.name;
          }
          return moved;
        },
        async status(p, id) {
          const st = (await http('Jira', `${base}/rest/api/2/issue/${encodeURIComponent(id)}?fields=status,resolution`, { headers, auth: 'API token' })).fields || {};
          const cat = { new: 'todo', indeterminate: 'started', done: 'done' }[st.status?.statusCategory?.key] || 'todo';
          return { name: st.status?.name || '', type: cat === 'done' && CANCEL.test(`${st.status?.name} ${st.resolution?.name || ''}`) ? 'cancel' : cat };
        },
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
        // GitHub issues are only open or closed
        async move(p, id, step) {
          const want = step === 'done' ? 'closed' : 'open';
          if ((await get(`repos/${p.id}/issues/${id}`)).state === want) return null;
          await http('GitHub', `${base}/repos/${p.id}/issues/${id}`, { method: 'PATCH', headers, body: want === 'closed' ? { state: 'closed', state_reason: 'completed' } : { state: 'open' }, auth: 'access token' });
          return want === 'closed' ? 'Closed' : 'Open';
        },
        async status(p, id) {
          const i = await get(`repos/${p.id}/issues/${id}`);
          return i.state === 'closed' ? { name: 'Closed', type: i.state_reason === 'not_planned' ? 'cancel' : 'done' } : { name: 'Open', type: 'todo' };
        },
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
        async move(p, id, step) {
          const want = step === 'done' ? 'closed' : 'opened';
          if ((await get(`projects/${p.id}/issues/${id}`)).state === want) return null;
          await http('GitLab', `${base}/projects/${p.id}/issues/${id}`, { method: 'PUT', headers, body: { state_event: want === 'closed' ? 'close' : 'reopen' }, auth: 'access token' });
          return want === 'closed' ? 'Closed' : 'Open';
        },
        async status(p, id) {
          const i = await get(`projects/${p.id}/issues/${id}`);
          return i.state === 'closed' ? { name: 'Closed', type: 'done' } : { name: 'Open', type: 'todo' };
        },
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
