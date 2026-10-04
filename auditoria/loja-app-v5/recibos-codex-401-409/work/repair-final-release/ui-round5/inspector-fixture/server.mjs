import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const web = 'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/web';
const req = createRequire(web + '/package.json');
const { createServer } = await import(pathToFileURL(req.resolve('vite')).href);
const react = (await import(pathToFileURL(req.resolve('@vitejs/plugin-react')).href)).default;
const substitutions = new Map([
  ['/lib/api', 'mock-api.ts'],
  ['/auth/use-auth', 'mock-context.ts'],
  ['/menu/menu.utils', 'mock-utils.ts'],
  ['/menu/ProductRecipePanel', 'mock-recipe.tsx'],
]);
const plugin = {
  name: 'local-inspector-fixture-only', enforce: 'pre',
  resolveId(source, importer) {
    if (!source.startsWith('.') || !importer) return;
    const target = resolve(dirname(importer), source).replaceAll('\\', '/').replace(/\.[tj]sx?$/, '');
    for (const [suffix, file] of substitutions) if (target.endsWith(suffix)) return resolve(here, file);
  },
  configureServer(server) {
    server.middlewares.use((_request, response, next) => {
      response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:3093; font-src 'self' data:; frame-src 'none'");
      next();
    });
  },
};
const server = await createServer({
  root: here, publicDir: false, configFile: false, plugins: [plugin, react()],
  resolve: { alias: { '@source': web + '/src', '@restaurant-os/money-core': resolve(web, '../../packages/money-core/src/index.ts') } },
  server: { host: '127.0.0.1', port: 3093, strictPort: true, fs: { allow: [here, web, resolve(web, '../..')] } },
  optimizeDeps: { include: ['react', 'react-dom/client', '@tanstack/react-query', 'react-i18next', 'lucide-react', 'i18next'] },
});
await server.listen();
console.log('INSPECTOR_LOCAL_FIXTURE_READY http://127.0.0.1:3093/');
