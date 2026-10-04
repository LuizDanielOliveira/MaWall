import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const web = 'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/web';
const req = createRequire(web + '/package.json');
const { createServer } = await import(pathToFileURL(req.resolve('vite')).href);
const react = (await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default;
let state = JSON.parse(await readFile(resolve(here, 'seed.json'), 'utf8'));
const apiAlias = new Map([
  ['/lib/api', 'mock-api.ts'], ['/lib/storefront-admin-api', 'mock-api.ts'],
  ['/auth/use-auth', 'mock-context.ts'], ['/app/use-branch-settings-context', 'mock-context.ts'],
  ['/ui/components', 'mock-context.ts'], ['/lib/storefront-origin', 'mock-context.ts'],
  ['/lib/image-probe', 'mock-context.ts'], ['/lib/store-media-upload', 'mock-media.ts'],
]);
const fixturePlugin = {
  name: 'local-settings-fixture-only', enforce: 'pre',
  resolveId(source, importer) {
    if (!source.startsWith('.') || !importer) return;
    const target = resolve(dirname(importer), source).replaceAll('\\', '/').replace(/\.[tj]sx?$/, '');
    for (const [suffix, file] of apiAlias) if (target.endsWith(suffix)) return resolve(here, file);
  },
  configureServer(server) {
    server.middlewares.use(async (request, response, next) => {
      if (request.url?.startsWith('/fixture-state')) {
        response.setHeader('Content-Type', 'application/json'); response.setHeader('Cache-Control', 'no-store');
        if (request.method === 'POST') {
          let body = ''; for await (const chunk of request) body += chunk;
          if (body.length > 500000) { response.statusCode = 413; response.end('{}'); return; }
          state = JSON.parse(body); await writeFile(resolve(here, 'last-local-state.json'), JSON.stringify(state, null, 2));
        }
        response.end(JSON.stringify(state)); return;
      }
      if (request.url === '/fixture-reset' && request.method === 'POST') { state = JSON.parse(await readFile(resolve(here, 'seed.json'), 'utf8')); response.end('{}'); return; }
      if (request.url === '/test-image.svg') {
        response.setHeader('Content-Type', 'image/svg+xml'); response.end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" rx="80" fill="#1c624f"/><circle cx="200" cy="175" r="95" fill="#ffcf83"/><text x="200" y="300" text-anchor="middle" fill="white" font-size="40">Clube local</text></svg>'); return;
      }
      response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:3091; font-src 'self' data:; frame-src 'none'");
      next();
    });
  },
};
const server = await createServer({
  root: here, publicDir: web + '/public', configFile: false, plugins: [fixturePlugin, react()],
  resolve: { alias: { '@source': web + '/src', '@restaurant-os/money-core': resolve(web, '../../packages/money-core/src/index.ts') } },
  server: { host: '127.0.0.1', port: 3091, strictPort: true, fs: { allow: [here, web, resolve(web, '../..')] } },
  optimizeDeps: { include: ['react', 'react-dom/client', '@tanstack/react-query', 'react-i18next', 'lucide-react', 'i18next', 'qrcode-generator'] },
});
await server.listen();
console.log('SETTINGS_LOCAL_FIXTURE_READY http://127.0.0.1:3091/app/settings/storefront');
