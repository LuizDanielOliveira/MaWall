import { defineConfig, loadEnv } from 'vite';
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
/**
 * Origens que o `fetch` desta página pode alcançar.
 *
 * `'self'` sozinho bastava enquanto o storefront era servido pela mesma origem
 * da API. Em produção ele tem domínio próprio, e a política mais estrita passa
 * a ser a que QUEBRA a loja: o navegador barra a chamada antes de ela sair, e
 * o cliente vê apenas uma falha de rede sem explicação.
 *
 * A origem vem de `VITE_API_URL` — a mesma variável que o `src/api.ts` usa para
 * montar a URL — então a permissão não tem como ficar fora de sincronia com o
 * destino. Um valor relativo (o padrão do `vite dev`) faz o `new URL` lançar e
 * cai no `catch`: nesse caso `'self'` já é a resposta certa.
 *
 * Mapbox NÃO entra aqui: o mapa de confirmação do pino é uma imagem estática
 * da API de Static Images, coberta por `img-src https:`.
 */
function connectSources(env: Record<string, string>): string[] {
  const out = new Set<string>(["'self'"]);
  if (env.VITE_API_URL) {
    try {
      out.add(new URL(env.VITE_API_URL).origin);
    } catch {
      /* valor relativo ou inválido — 'self' cobre */
    }
  }
  return [...out];
}

function buildCsp(env: Record<string, string>): string {
  return [
    "default-src 'self'",
    // Sem 'unsafe-inline' em script: o app não injeta script inline.
    "script-src 'self'",
    // O estilo inline é usado para a cor de acento da filial, aplicada como
    // variável CSS no elemento raiz.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    // `data:` porque o Vite embute em base64 todo asset abaixo de
    // `assetsInlineLimit`, e um dos subsets de fonte cai nessa faixa. Sem isso
    // o navegador bloqueia a fonte e a loja abre com a tipografia de fallback
    // do sistema — o admin ja liberava `data:` aqui pelo mesmo motivo. Fonte
    // nao executa script; o risco que `data:` carrega em `script-src` nao
    // existe nesta diretiva.
    "font-src 'self' data:",
    `connect-src ${connectSources(env).join(' ')}`,
    // `frame-ancestors` NAO entra aqui: a especificacao manda o navegador IGNORAR
    // essa diretiva quando ela chega por <meta>, e o console avisa isso. A
    // protecao real contra enquadramento vem de `serve.mjs`, por cabecalho HTTP,
    // junto com `X-Frame-Options: DENY`.
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
}

export default defineConfig(({ mode }) => {
  // Prefixo vazio: `loadEnv` precisa enxergar VITE_API_URL tanto do arquivo
  // `.env` quanto do ambiente do build (é assim que a Railway a entrega).
  const env = loadEnv(mode, process.cwd(), '');
  const csp = buildCsp(env);

  return {
    plugins: [
      react(),
      {
        name: 'menu-csp',
        transformIndexHtml(html) {
          return html.replace(
            '<!--CSP-->',
            `<meta http-equiv="Content-Security-Policy" content="${csp}" />`,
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
  };
});
