import http from 'node:http';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const dist = resolve(repo, 'restaurant-os/apps/web/dist');
const { authenticatedQualityFixtureScript } = await import(pathToFileURL(resolve(repo, 'restaurant-os/scripts/check-web-browser-quality.mjs')));
// Reuse only the previous fixture definitions. No browser or automation helpers run.
const earlier = await readFile(resolve(here, '../wave4-admin-browser.mjs'), 'utf8');
const start = earlier.indexOf('const config={');
const end = earlier.indexOf('let preview,browser,ownedDebuggingPort;', start);
if (start < 0 || end < start) throw Error('Prior fixture definitions not found');
const adminFixture = vm.runInNewContext(earlier.slice(start, end) + '\nfixture', {}, { timeout: 1000 });
const guard = `(() => {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.origin !== location.origin) return Promise.reject(new Error('External request blocked in local fixture preview'));
    return nativeFetch(input, options);
  };
  sessionStorage.setItem('ros-quality-audit', 'realtime-off');
  localStorage.setItem('ros-theme', new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light');
})();`;
const hoursFixture = `(() => {
  const previous = window.fetch;
  let hours = { windows: [{weekday:5, opensAt:'11:00', closesAt:'23:00'}], exceptions:[], pause:null, timezone:'America/Sao_Paulo' };
  window.fetch = (input, options = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    const path = url.pathname;
    if (path.startsWith('/api/v1/storefront/config/opening-') || path === '/api/v1/storefront/config/pause') {
      const body = options.body ? JSON.parse(options.body) : {};
      if (options.method === 'PUT' && path.endsWith('/opening-hours')) hours = {...hours, windows: body.windows};
      if (options.method === 'PUT' && path.endsWith('/opening-exceptions')) hours = {...hours, exceptions: [...hours.exceptions.filter(row => row.date !== body.date), body]};
      if (options.method === 'DELETE') hours = {...hours, exceptions: hours.exceptions.filter(row => row.date !== path.split('/').pop())};
      if (options.method === 'PUT' && path.endsWith('/pause')) hours = {...hours, pause: body.minutes ? {until:new Date(Date.now() + body.minutes * 60000).toISOString(), reason:body.reason ?? null} : null};
      return Promise.resolve(new Response(JSON.stringify(hours), {status:200, headers:{'Content-Type':'application/json', 'Cache-Control':'no-store'}}));
    }
    return previous(input, options);
  };
})();`;
const localLoginFixture = `(() => {
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.pathname === '/api/auth/login' && options.method === 'POST') {
      const body = JSON.parse(options.body || '{}');
      if (body.email !== 'design@example.invalid' || body.password !== 'Fixture-Local-Only!23') return new Response(JSON.stringify({message:'Use as credenciais fictícias locais.'}), {status:401,headers:{'Content-Type':'application/json'}});
      const me = await previous('/api/auth/me', {method:'GET'});
      return new Response(JSON.stringify({mfaRequired:false,user:await me.json()}), {status:200,headers:{'Content-Type':'application/json'}});
    }
    return previous(input, options);
  };
})();`;
const fixture = `${guard}\n${authenticatedQualityFixtureScript()}\n${adminFixture}\n${hoursFixture}\n${localLoginFixture}\n`;
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = http.createServer(async (req, res) => {
  try {
    const route = new URL(req.url, 'http://127.0.0.1').pathname;
    if (route === '/__preview-fixture.js') return res.writeHead(200, { 'Content-Type': mime['.js'], 'Cache-Control': 'no-store' }).end(fixture);
    if (route === '/__preview-status') return res.writeHead(200, { 'Content-Type': mime['.json'] }).end(JSON.stringify({ preview: 'admin-setup-repair', fixtures: true, productionAccess: false, pid: process.pid }));
    if (route.startsWith('/api/')) return res.writeHead(503, { 'Content-Type': mime['.json'] }).end(JSON.stringify({ message: 'No local fixture for this request. Production is never contacted.' }));
    let file = resolve(dist, '.' + decodeURIComponent(route));
    const local = relative(dist, file);
    if (local.startsWith('..') || isAbsolute(local)) return res.writeHead(403).end();
    if (!(await stat(file).catch(() => null))?.isFile()) file = resolve(dist, 'index.html');
    let body = await readFile(file);
    if (extname(file) === '.html') body = Buffer.from(body.toString().replace(/<script id="vite-plugin-pwa:register-sw"[^>]*><\/script>/, '').replace('<script type="module"', '<script src="/__preview-fixture.js"></script>\n<script type="module"'));
    res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Security-Policy': "connect-src 'self'; frame-src 'self'; form-action 'self'" }).end(body);
  } catch (error) { res.writeHead(500).end('Local fixture preview error'); }
});
server.listen(3075, '127.0.0.1', async () => {
  await writeFile(resolve(here, 'server-state.json'), JSON.stringify({ pid: process.pid, url: 'http://127.0.0.1:3075/app/settings/storefront', fixture: true }, null, 2));
  process.stdout.write(`ADMIN_FIXTURE_PREVIEW http://127.0.0.1:3075/app/settings/storefront PID=${process.pid}\n`);
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
