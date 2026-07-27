import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * App SEPARADO do `apps/web`, e não uma rota dentro dele. Três razões
 * técnicas, nenhuma estética:
 *
 * 1. O service worker do admin usa `navigateFallback: '/index.html'` com
 *    denylist apenas de `/api`, `/realtime` e `/socket.io`. Qualquer navegador
 *    que já tenha aberto o sistema SEQUESTRARIA a URL pública, servindo o
 *    shell do ERP para um cliente que só quer pedir comida.
 *
 * 2. O boot do admin aguarda `initI18n()` antes do primeiro render, e o
 *    catálogo pt-BR sozinho passa de 60 KiB comprimido. Alguém com fome, em
 *    rede móvel, pagaria o carregamento de um sistema de gestão inteiro para
 *    ver um cardápio.
 *
 * 3. Mesma origem significa que um XSS na página anônima poderia chamar
 *    `/auth/refresh` com `credentials: 'include'` e o `CsrfOriginGuard`
 *    aprovaria, porque a origem confere. O raio de explosão passaria a incluir
 *    a conta do gerente.
 *
 * Sem PWA, sem router, sem i18next, sem Mapbox, sem Three.js. O peso desta
 * página é o produto.
 */
const CSP = [
  "default-src 'self'",
  // Sem 'unsafe-inline' em script: o app não injeta script inline.
  "script-src 'self'",
  // O estilo inline é usado para a cor de acento da filial, aplicada como
  // variável CSS no elemento raiz.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self'",
  "connect-src 'self'",
  // `frame-ancestors` NAO entra aqui: a especificacao manda o navegador IGNORAR
  // essa diretiva quando ela chega por <meta>, e o console avisa isso. A
  // protecao real contra enquadramento vem de `serve.mjs`, por cabecalho HTTP,
  // junto com `X-Frame-Options: DENY`.
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'menu-csp',
      transformIndexHtml(html) {
        return html.replace(
          '<!--CSP-->',
          `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
        );
      },
    },
  ],
  build: {
    target: 'es2022',
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        // Um único chunk de aplicação: nesta escala, dividir custa mais em
        // ida-e-volta de rede do que economiza em bytes.
        manualChunks: undefined,
      },
    },
  },
  server: {
    port: 5176,
    proxy: {
      '/api': { target: 'http://127.0.0.1:3333', changeOrigin: true },
    },
  },
});
