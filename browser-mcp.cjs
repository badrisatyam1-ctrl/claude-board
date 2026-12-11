// A tiny MCP server (stdio, JSON-RPC per line) that gives Claude the board's browser.
// Claude Code starts it; every tool call is passed to Claude Board over a local-only, keyed connection.
const { CB_BROWSER_PORT: PORT, CB_BROWSER_KEY: KEY, CB_BROWSER_CARD: CARD } = process.env;

const S = (props, required = []) => ({ type: 'object', properties: props, required });
const TOOLS = [
  { name: 'browser_open', description: 'Open a web page in the browser that the user can watch live on Claude Board (desktop and phone). Returns the page text and its interactive elements, each with a number [ref]. Use this browser for any web task in this chat.', inputSchema: S({ url: { type: 'string', description: 'Address, e.g. https://example.com' } }, ['url']) },
  { name: 'browser_snapshot', description: 'Read the current page: URL, title, interactive elements with [ref] numbers, and visible text.', inputSchema: S({ text: { type: 'boolean', description: 'Include the visible text (default true)' } }) },
  { name: 'browser_click', description: 'Click the element with this [ref] number from the latest snapshot.', inputSchema: S({ ref: { type: 'number' } }, ['ref']) },
  { name: 'browser_type', description: 'Replace the text in a field ([ref]) and optionally press Enter. Never type passwords, one-time codes or payment details: use browser_ask_user for sign-ins.', inputSchema: S({ ref: { type: 'number' }, text: { type: 'string' }, submit: { type: 'boolean' } }, ['ref', 'text']) },
  { name: 'browser_press', description: 'Press a key: enter, tab, escape, delete, up, down, left, right, space, pagedown, pageup.', inputSchema: S({ key: { type: 'string' } }, ['key']) },
  { name: 'browser_scroll', description: 'Scroll the page up or down.', inputSchema: S({ direction: { type: 'string', enum: ['up', 'down'] } }, ['direction']) },
  { name: 'browser_back', description: 'Go back to the previous page.', inputSchema: S({}) },
  { name: 'browser_screenshot', description: 'See a screenshot of the page.', inputSchema: S({}) },
  { name: 'browser_ask_user', description: 'Hand the browser to the user and wait until they are done: for signing in, passwords, two-factor codes, CAPTCHAs, cookie or consent choices, payments, or anything only they should decide. Say exactly what they should do. The user sees the live page on the board or their phone and taps "I\'m done" when finished.', inputSchema: S({ message: { type: 'string', description: 'What the user should do, e.g. "Please sign in to GitLab, then tap I\'m done."' } }, ['message']) },
  { name: 'browser_close', description: 'Close the browser when the web task is finished.', inputSchema: S({}) },
];

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
async function call(tool, args) {
  const r = await fetch(`http://127.0.0.1:${PORT}/`, { method: 'POST', headers: { 'x-key': KEY, 'content-type': 'application/json' }, body: JSON.stringify({ card: CARD, tool, args }) });
  if (!r.ok) throw new Error('Claude Board did not accept the request (' + r.status + '). Is Claude Board still open?');
  return r.json();
}
async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return; // notification
  try {
    if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'claude-board-browser', version: '1.0.0' } } });
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (method === 'tools/call') return send({ jsonrpc: '2.0', id, result: await call(params.name, params.arguments || {}) });
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
  } catch (e) {
    send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(e?.message || e) }], isError: true } });
  }
}
let buf = '';
process.stdin.on('data', (c) => {
  buf += c; let i;
  while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) { try { handle(JSON.parse(line)); } catch {} } }
});
process.stdin.on('end', () => process.exit(0));
