// Importable client for the Rive editor's local MCP server (http://127.0.0.1:9791/mcp).
// The editor must be running with the mascot file open. Every build-*.mjs script goes through here.
const URL_ = process.env.RIVE_MCP_URL ?? 'http://127.0.0.1:9791/mcp';
let sessionId = null;
let nextId = 1;
let ready = null;

async function rpc(method, params, isNotification = false) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (sessionId) headers['mcp-session-id'] = sessionId;
  const body = { jsonrpc: '2.0', method };
  if (params !== undefined) body.params = params;
  if (!isNotification) body.id = nextId++;
  const res = await fetch(URL_, { method: 'POST', headers, body: JSON.stringify(body) });
  const sid = res.headers.get('mcp-session-id');
  if (sid) sessionId = sid;
  if (isNotification) return null;
  const text = await res.text();
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const lines = text.split(/\r?\n/).filter((l) => l.startsWith('data:'));
    return JSON.parse(lines[lines.length - 1].slice(5));
  }
  return JSON.parse(text);
}

function init() {
  ready ??= (async () => {
    await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'sinapse-mascot-build', version: '1.0' } });
    await rpc('notifications/initialized', undefined, true);
  })();
  return ready;
}

/** Calls a tool and returns its parsed JSON payload. Throws on protocol errors and on isError results. */
export async function call(tool, args = {}, { raw = false, allowError = false } = {}) {
  await init();
  const r = await rpc('tools/call', { name: tool, arguments: args });
  if (r.error) throw new Error(`${tool}: ${JSON.stringify(r.error)}`);
  if (raw) return r.result;
  const text = (r.result.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (r.result.isError && !allowError) throw new Error(`${tool} failed: ${text}`);
  try { return JSON.parse(text); } catch { return { text, isError: !!r.result.isError }; }
}

/** command-style tools: call('animation_editor', {command, data:{[command]: payload}}) */
export const cmd = (tool, command, payload = {}, opts) => call(tool, { command, data: { [command]: payload } }, opts);

/** Renders an artboard to a PNG file and returns the path. */
export async function capture(path, { longEdge = 768, backgroundColor, artboardId } = {}) {
  const { writeFileSync } = await import('node:fs');
  const res = await call('capture_artboard', { longEdge, ...(backgroundColor ? { backgroundColor } : {}), ...(artboardId ? { artboardId } : {}) }, { raw: true });
  const img = (res.content ?? []).find((c) => c.type === 'image');
  if (!img) throw new Error('capture_artboard returned no image: ' + JSON.stringify(res.content).slice(0, 300));
  writeFileSync(path, Buffer.from(img.data, 'base64'));
  return path;
}

// CLI: node rive-client.mjs <tool> '<json>'  |  node rive-client.mjs <tool> @args.json
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const [tool, arg] = process.argv.slice(2);
  const { readFileSync } = await import('node:fs');
  const args = !arg ? {} : arg.startsWith('@') ? JSON.parse(readFileSync(arg.slice(1), 'utf8')) : JSON.parse(arg);
  console.log(JSON.stringify(await call(tool, args, { allowError: true })));
}
