import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Origens permitidas para fetch/WebSocket. `https:`/`wss:` cobrem qualquer
 * deploy em produção (ex.: Railway). As origens de VITE_API_URL/REALTIME são
 * adicionadas explicitamente (com variantes ws/wss) para também funcionar em
 * ambientes http locais.
 */
function connectSources(env: Record<string, string>): string[] {
  const out = new Set<string>(["'self'", 'https:', 'wss:']);
  for (const key of ['VITE_API_URL', 'VITE_REALTIME_URL', 'VITE_SOCKET_URL']) {
    const raw = env[key];
    if (!raw) continue;
    try {
      const url = new URL(raw);
      out.add(url.origin);
      out.add(`ws://${url.host}`);
      out.add(`wss://${url.host}`);
    } catch {
      /* valor inválido — ignora */
    }
  }
  return [...out];
}

function buildCsp(env: Record<string, string>): string {
  return [
    "default-src 'self'",
    // Sem inline/eval: principal barreira contra execução de XSS.
    "script-src 'self'",
    // React/bibliotecas aplicam estilos inline; CSS de fontes do Google.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    // imageUrl de produtos pode apontar para qualquer host https.
    "img-src 'self' data: blob: https:",
    `connect-src ${connectSources(env).join(' ')}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/**
 * Injeta a CSP via <meta> apenas no build de produção. No dev o HMR do Vite usa
 * scripts inline/eval, que uma CSP estrita quebraria.
 */
function cspPlugin(csp: string): Plugin {
  return {
    name: 'html-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '</title>',
        `</title>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        // Injeta um registerSW.js EXTERNO (de 'self') — respeita a CSP e dispensa
        // o virtual:pwa-register (que puxaria workbox-window pro bundle).
        injectRegister: 'script',
        includeAssets: ['icons/*.svg'],
        manifest: {
          name: 'MaWall Garçom',
          short_name: 'MaWall',
          description: 'Operação de salão para garçons — MaWall',
          start_url: '/waiter',
          scope: '/',
          display: 'standalone',
          orientation: 'portrait',
          theme_color: '#5b6ee0',
          background_color: '#f5f6f8',
          icons: [
            { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
            { src: '/icons/maskable.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
          ],
        },
        workbox: {
          // Precache só de assets estáticos do build.
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
          // SPA: navegações caem no index.html — exceto API e realtime.
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api/, /^\/realtime/, /^\/socket\.io/],
          // Não cacheia API: sem runtimeCaching = NetworkOnly para /api.
          runtimeCaching: [],
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
        },
        devOptions: { enabled: false },
      }),
      cspPlugin(buildCsp(env)),
    ],
    // Remove o polyfill inline de modulepreload para manter script-src 'self'.
    build: { modulePreload: { polyfill: false } },
    server: {
      port: 5173,
      strictPort: true,
    },
  };
});
