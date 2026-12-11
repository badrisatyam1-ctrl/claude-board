// Plain-language summary of one Claude chat: what it's about, what got done, where it stands, what Claude needs from you.
import fs from 'node:fs';
import path from 'node:path';

const MAX_CHARS = 60000;

// Turn the chat into a compact transcript: your words, Claude's words, and one line per tool it used.
export function transcript(messages) {
  const lines = [];
  for (const m of messages) {
    const c = m.message?.content;
    if (m.type === 'user') {
      if (typeof c === 'string') { if (!c.startsWith('<')) lines.push(`ME: ${c}`); continue; }
      for (const b of c || []) if (b.type === 'text' && !b.text.startsWith('<')) lines.push(`ME: ${b.text}`);
    } else if (m.type === 'assistant') {
      for (const b of c || []) {
        if (b.type === 'text' && b.text.trim()) lines.push(`CLAUDE: ${b.text}`);
        else if (b.type === 'tool_use') {
          const i = b.input || {};
          const what = i.file_path || i.command || i.url || i.pattern || i.description || '';
          lines.push(`  (Claude used ${b.name}${what ? ': ' + String(what).slice(0, 120) : ''})`);
        }
      }
    }
  }
  let text = lines.join('\n');
  // too long: keep how it started and, mostly, where it is now
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS * 0.25) + '\n\n[… middle of the chat left out …]\n\n' + text.slice(-MAX_CHARS * 0.75);
  return { text, count: messages.length };
}

export function summaryPrompt(title, text, lang = 'en') {
  const de = lang === 'de';
  return `${de ? 'Antworte auf Deutsch.' : 'Answer in English.'}
Below is a chat between me and Claude Code${title ? ` called "${title}"` : ''}. It is long and I want to catch up fast.
Explain it in plain, easy language, as if to a busy teammate. No jargon unless needed, short sentences, no preamble.
Use exactly these four short sections with these headings:
**${de ? 'Worum es geht' : 'What this is about'}** – 1–2 sentences.
**${de ? 'Was erledigt ist' : 'What got done'}** – up to 5 short bullets, most important first.
**${de ? 'Wo es gerade steht' : 'Where it stands now'}** – 1–2 sentences.
**${de ? 'Was Claude von mir braucht' : 'What Claude needs from me'}** – one sentence, or "${de ? 'Nichts gerade.' : 'Nothing right now.'}"
Only describe what is in the chat. Do not continue the work.

<chat>
${text}
</chat>`;
}

// cache: one file per chat, valid while the chat hasn't grown
export function cached(dir, sessionId, count) {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(dir, sessionId + '.json'), 'utf8'));
    return c.count === count ? c : { ...c, stale: true };
  } catch { return null; }
}
export function store(dir, sessionId, data) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, sessionId + '.json'), JSON.stringify(data));
}

// Just Claude's last reply: everything it wrote after your last message, plus that message for context.
const realPrompt = (m) => {
  if (m.type !== 'user') return null;
  const c = m.message?.content;
  if (typeof c === 'string') return c.startsWith('<') ? null : c;
  const t = (c || []).filter((b) => b.type === 'text' && !b.text.startsWith('<')).map((b) => b.text).join('\n');
  return t && !(c || []).some((b) => b.type === 'tool_result') ? t : null;
};
export function lastReply(messages) {
  // walk back prompt by prompt until we find one Claude has answered with text
  let end = messages.length, earlier = false;
  for (;;) {
    let i = end - 1;
    while (i >= 0 && realPrompt(messages[i]) == null) i--;
    const parts = [];
    for (const m of messages.slice(i + 1, end)) if (m.type === 'assistant') for (const b of m.message?.content || []) if (b.type === 'text' && b.text.trim()) parts.push(b.text);
    if (parts.length || i < 0) {
      let reply = parts.join('\n\n');
      if (reply.length > MAX_CHARS) reply = reply.slice(-MAX_CHARS);
      return { ask: String(i >= 0 ? realPrompt(messages[i]) : '').slice(0, 4000), reply, count: messages.length, earlier };
    }
    end = i; earlier = true;
  }
}
export function replyPrompt(ask, reply, lang = 'en') {
  const de = lang === 'de';
  return `${de ? 'Antworte auf Deutsch.' : 'Answer in English.'}
Below is my last message to Claude Code and Claude's reply. The reply is long or technical; explain it to me in plain, easy language.
Short sentences, no jargon unless needed, no preamble. Use these short sections:
**${de ? 'Kurz gesagt' : 'In short'}** – 1–2 sentences: what Claude did or found.
**${de ? 'Die wichtigsten Punkte' : 'Key points'}** – up to 4 short bullets.
**${de ? 'Was du jetzt tun musst' : 'What you need to do'}** – one sentence (a decision, a question to answer, something to check), or "${de ? 'Nichts.' : 'Nothing.'}"
Only describe what is in the reply.

<my_message>
${ask}
</my_message>

<claude_reply>
${reply}
</claude_reply>`;
}
