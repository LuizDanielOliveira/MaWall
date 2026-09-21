import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import {
  WEB_PUBLIC_CONFIG_KEYS,
  publicConfigFingerprint,
  publicConfigInputs,
} from './src/lib/public-config-fingerprint.mjs';

const HERMETIC_VITE_PROFILE_ENV = 'MAWALL_HERMETIC_VITE_PROFILE_JSON';
const HERMETIC_VITE_DISABLED_ENV_PREFIX = 'MAWALL_VITE_AUTOMATIC_ENV_DISABLED_';
const HERMETIC_VITE_ENV_DIRECTORY = fileURLToPath(
  new URL('../../scripts/lib/hermetic-vite-env/', import.meta.url),
);

type HermeticPublicProfile = {
  publicEnv: Record<string, string>;
  contentSecurityPolicy: string;
  expectedFingerprint: string;
};

/**
 * O modo hermetico existe somente para o candidato REL-00. Fora dele, dev e
 * previews continuam usando o loadEnv normal. Dentro dele, o perfil versionado
 * e a unica fonte publica: VITE_* herdado e arquivo local sao erros, nao
 * precedencias silenciosas.
 */
function loadHermeticPublicProfile(): HermeticPublicProfile | null {
  const serialized = process.env[HERMETIC_VITE_PROFILE_ENV];
  if (!serialized) return null;
  if (process.env.RELEASE_CANDIDATE !== 'true') {
    throw new Error('HERMETIC_VITE_PROFILE_REQUIRES_RELEASE_CANDIDATE');
  }
  const inheritedViteKeys = Object.keys(process.env).filter((name) =>
    name.toUpperCase().startsWith('VITE_'),
  );
  if (inheritedViteKeys.length > 0) {
    throw new Error(
      `HERMETIC_VITE_INHERITED_ENV:${inheritedViteKeys.sort().join(',')}`,
    );
  }

  let profile: unknown;
  try {
    profile = JSON.parse(serialized);
  } catch {
    throw new Error('HERMETIC_VITE_PROFILE_JSON_INVALID');
  }
  const document = profile as {
    schemaVersion?: unknown;
    profileId?: unknown;
    applications?: { web?: Partial<HermeticPublicProfile> };
  };
  if (document?.schemaVersion !== 1 || document.profileId !== 'rel00-beta-v1') {
    throw new Error('HERMETIC_VITE_PROFILE_IDENTITY_INVALID');
  }
  const application = document.applications?.web;
  if (
    !application ||
    !application.publicEnv ||
    typeof application.publicEnv !== 'object'
  ) {
    throw new Error('HERMETIC_VITE_WEB_PROFILE_INVALID');
  }
  const actualKeys = Object.keys(application.publicEnv).sort();
  const expectedKeys = [...WEB_PUBLIC_CONFIG_KEYS].sort();
  if (actualKeys.join(',') !== expectedKeys.join(',')) {
    throw new Error('HERMETIC_VITE_WEB_PUBLIC_KEYS_INVALID');
  }
  if (
    expectedKeys.some(
      (key) =>
        typeof (application.publicEnv as Record<string, unknown>)[key] !==
        'string',
    ) ||
    typeof application.contentSecurityPolicy !== 'string' ||
    !/^sha256:[0-9a-f]{16}$/.test(application.expectedFingerprint ?? '')
  ) {
    throw new Error('HERMETIC_VITE_WEB_VALUES_INVALID');
  }
  const forbiddenFiles = readdirSync(HERMETIC_VITE_ENV_DIRECTORY).filter(
    (name) => /^\.env(?:\.|$)/.test(name),
  );
  if (forbiddenFiles.length > 0) {
    throw new Error(
      `HERMETIC_VITE_ENV_DIRECTORY_DIRTY:${forbiddenFiles.sort().join(',')}`,
    );
  }
  return application as HermeticPublicProfile;
}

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
    // Sem inline/eval: principal barreira contra execução de XSS. A única
    // exceção é o mapbox-gl carregado do CDN oficial (motor da Central de
    // Rotas); tiles/estilo/telemetria já passam por connect-src https: e o
    // worker do GL nasce de blob: (worker-src).
    //
    // `'wasm-unsafe-eval'` NÃO é o `'unsafe-eval'`: ele libera apenas compilar
    // WebAssembly, e continua proibindo eval()/new Function() sobre string —
    // ou seja, o vetor de XSS segue fechado. É obrigatório porque o GL JS v3
    // (Standard style) decodifica os modelos 3D via WASM em
    // `WebAssembly.instantiateStreaming`; sem isto o navegador bloqueia a
    // compilação e a Central de Rotas cospe erro a cada tile com modelo.
    "script-src 'self' 'wasm-unsafe-eval' https://api.mapbox.com",
    // React/bibliotecas aplicam estilos inline; o CSS do mapbox-gl vem por
    // <link> do mesmo CDN.
    "style-src 'self' 'unsafe-inline' https://api.mapbox.com",
    "font-src 'self' data:",
    // imageUrl de produtos pode apontar para qualquer host https.
    "img-src 'self' data: blob: https:",
    "media-src 'self' https:",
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

/**
 * Identidade do ARTEFATO web (F10-04). O healthcheck do servico web aponta para
 * a API (proxy /api/health/ready), entao "o site esta no ar" nunca provou QUAL
 * bundle esta servido. Este plugin carimba o build em dois lugares verificaveis
 * sem executar JS: meta tags no index.html e um dist/version.json que a sonda
 * de deploy busca por HTTP (servido com no-store pelo Caddyfile e pelos
 * serve.mjs — um stamp imutavel em cache mentiria para sempre).
 *
 * O commit vem do ambiente do BUILD: a Railway injeta RAILWAY_GIT_COMMIT_SHA
 * tambem na fase de build, e APP_GIT_SHA cobre builds fora dela (precedencia
 * explicita, como na API). Build local nao candidato pode declarar null para
 * desenvolvimento; RELEASE_CANDIDATE=true exige SHA completo e inequívoco.
 *
 * O COMMIT SOZINHO NAO BASTA, e foi o achado de 07/08/2026: este app nao le
 * configuracao em runtime. `VITE_API_URL`, `VITE_REALTIME_URL` e a CSP derivada
 * delas sao resolvidas AQUI, no build, e congelam dentro do bundle. Trocar
 * qualquer uma no painel da Railway sem disparar rebuild deixa o artefato velho
 * no ar com a config velha — e o `/version.json` responde o mesmo commit,
 * porque o commit de fato nao mudou. `configFingerprint` e a terceira
 * coordenada que torna esse estado visivel: mesmo commit com fingerprint
 * diferente = alguem rebuildou com outra config; config trocada no painel com
 * fingerprint igual = o rebuild nao aconteceu. Ver
 * src/lib/public-config-fingerprint.mjs.
 */
function buildIdentityStamp(configFingerprint: string): {
  commit: string | null;
  builtAt: string;
  configFingerprint: string;
} {
  const explicit = (process.env.APP_GIT_SHA ?? '').trim().toLowerCase();
  const platform = (process.env.RAILWAY_GIT_COMMIT_SHA ?? '')
    .trim()
    .toLowerCase();
  const fullSha = /^[0-9a-f]{40}$/;
  for (const [name, value] of [
    ['APP_GIT_SHA', explicit],
    ['RAILWAY_GIT_COMMIT_SHA', platform],
  ] as const) {
    if (value && !fullSha.test(value))
      throw new Error(`${name} deve ser SHA completo`);
  }
  if (explicit && platform && explicit !== platform) {
    throw new Error('APP_GIT_SHA diverge de RAILWAY_GIT_COMMIT_SHA');
  }
  const commit = explicit || platform || null;
  if (!commit && process.env.RELEASE_CANDIDATE === 'true') {
    throw new Error('release candidate sem procedencia de commit');
  }
  return { commit, builtAt: new Date().toISOString(), configFingerprint };
}

function buildIdentityPlugin(
  service: string,
  stamp: ReturnType<typeof buildIdentityStamp>,
): Plugin {
  return {
    name: 'build-identity',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '</title>',
        `</title>\n    <meta name="app-commit" content="${stamp.commit ?? ''}" />` +
          `\n    <meta name="app-built-at" content="${stamp.builtAt}" />` +
          `\n    <meta name="app-config-fingerprint" content="${stamp.configFingerprint}" />`,
      );
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: `${JSON.stringify(
          {
            service,
            commit: stamp.commit,
            builtAt: stamp.builtAt,
            configFingerprint: stamp.configFingerprint,
          },
          null,
          2,
        )}\n`,
      });
    },
  };
}

/**
 * Preload do catalogo base pt-BR. main.tsx aguarda initI18n() antes do
 * primeiro render, entao o chunk do catalogo (~197kB) esta no caminho critico
 * do boot — mas o navegador so o descobre depois de baixar e EXECUTAR o entry.
 * Declarar o <link rel="modulepreload"> no HTML poe as duas descidas (entry +
 * catalogo) em paralelo. `crossorigin` e obrigatorio: scripts de modulo sao
 * buscados no modo CORS com credenciais, e um preload sem o atributo nao casa
 * com a busca real — o navegador ignora o preload e baixa o arquivo DUAS vezes.
 *
 * O realtime-transport fica de fora de proposito: ele so carrega depois do
 * token (ver realtime-loading-contract.test.mjs) e nao ajuda o primeiro render.
 */
function localeModulePreloadPlugin(): Plugin {
  return {
    name: 'html-locale-modulepreload',
    apply: 'build',
    transformIndexHtml(html, ctx) {
      const catalog = Object.keys(ctx.bundle ?? {}).find((fileName) =>
        /^assets\/pt-BR-[^/]+\.js$/.test(fileName),
      );
      // Falha ALTA: se o nome do chunk mudar, um preload silenciosamente
      // ausente viraria regressao de boot que nenhum gate mede.
      if (!catalog) throw new Error('LOCALE_PRELOAD_CHUNK_NOT_FOUND');
      return html.replace(
        '</title>',
        `</title>\n    <link rel="modulepreload" crossorigin href="/${catalog}" />`,
      );
    },
  };
}

/**
 * Preload SO da fonte do corpo (Hanken Grotesk, subset latin) — a massa do
 * primeiro texto: inputs, labels e copy. Sem o preload o navegador so a
 * descobre depois de baixar e PARSEAR o CSS do entry — tarde demais para o
 * primeiro texto. Os demais subsets (latin-ext, vietnamese) continuam sob
 * demanda via unicode-range.
 *
 * Space Grotesk (display, so o h1) fica de FORA por medida do gate de
 * navegador: fonte em <link rel="preload"> entra com initiatorType "link" e
 * conta no orcamento de stylesheetTransferBytes (160 kB) de TODAS as rotas.
 * Com as duas fontes (57.6 kB) o teto estourava em 5 rotas /app (pior caso
 * /app/reports/impact: 179554 > 163840); so a Hanken (35 kB) cabe com folga
 * >= 6.8 kB. Via CSS a Space chega igual, apenas descoberta um passo depois.
 *
 * `crossorigin` mesmo same-origin e regra de preload de fonte: fontes sao
 * sempre buscadas em modo CORS anonimo, e sem o atributo o preload nao casa
 * com a busca real (download duplo).
 */
function fontPreloadPlugin(): Plugin {
  return {
    name: 'html-font-preload',
    apply: 'build',
    transformIndexHtml(html, ctx) {
      const fonts = Object.keys(ctx.bundle ?? {})
        .filter((fileName) =>
          /^assets\/hanken-grotesk-latin-wght-normal-[^/]+\.woff2$/.test(
            fileName,
          ),
        )
        .sort();
      // Mesma razao do catalogo: renomear o asset nao pode apagar o preload
      // em silencio (ex.: troca de versao do @fontsource muda o padrao).
      if (fonts.length !== 1) {
        throw new Error(`FONT_PRELOAD_ASSETS_NOT_FOUND:${fonts.join(',')}`);
      }
      return html.replace(
        '</title>',
        `</title>${fonts
          .map(
            (fileName) =>
              `\n    <link rel="preload" as="font" type="font/woff2" crossorigin href="/${fileName}" />`,
          )
          .join('')}`,
      );
    },
  };
}

/*
 * O TRANSPORTE DO REALTIME NUM CHUNK PROPRIO.
 *
 * `socket.io-client` (com `engine.io` e `@socket.io/*`) so e necessario depois
 * do login e nunca entra no precache do service worker (ver
 * `criticalOfflineManifest`). Ate o Vite 7 isto era uma funcao em
 * `manualChunks`; no Vite 8 o bundler e o Rolldown e o mecanismo e
 * `output.codeSplitting.groups`: o `test` sobre o id do modulo e o mesmo
 * criterio de antes (qualquer segmento `socket.io*`, `engine.io*` ou
 * `@socket.io/`), e o chunk continua a sair como `realtime-transport-<hash>.js`
 * (`realtime-loading-contract.test.mjs` prende o nome e a exclusao do precache).
 */
const REALTIME_TRANSPORT_CHUNK = {
  name: 'realtime-transport',
  test: /[\\/](?:socket\.io|engine\.io|@socket\.io[\\/])/,
  priority: 10,
};

/** The optional salon has stable runtime and artwork domains. Use Three's
 * published source entry instead of its two prebundled monoliths, so those
 * domains can be cached independently without changing renderer or geometry.
 * Dependencies stay in their own groups: capturing React here would make the
 * public shell/waiter download 3D code before the user requests the salon. */
const STUDIO_RUNTIME_CHUNKS = [
  { name: 'studio-three-math', test: /[\\/]three[\\/]src[\\/](?:math[\\/]|constants\.js|utils\.js)/ },
  { name: 'studio-three-core', test: /[\\/]three[\\/]src[\\/]core[\\/]/ },
  { name: 'studio-three-geometry', test: /[\\/]three[\\/]src[\\/](?:geometries|extras)[\\/]/ },
  { name: 'studio-three-materials', test: /[\\/]three[\\/]src[\\/](?:materials|textures)[\\/]/ },
  { name: 'studio-three-world', test: /[\\/]three[\\/]src[\\/](?:objects|scenes|cameras|lights|animation|audio|helpers)[\\/]/ },
  { name: 'studio-three-shaders', test: /[\\/]three[\\/]src[\\/]renderers[\\/]shaders[\\/]/ },
  { name: 'studio-three-gpu', test: /[\\/]three[\\/]src[\\/]renderers[\\/](?!shaders[\\/])/ },
  { name: 'studio-three-loaders', test: /[\\/]three[\\/]src[\\/](?:loaders|renderers[\\/]common)[\\/]/ },
  { name: 'studio-three-addons', test: /[\\/](?:three[\\/]examples[\\/]jsm|three-stdlib)[\\/]/ },
  { name: 'studio-react-reconciler', test: /[\\/]react-reconciler[\\/]/ },
  { name: 'react-dom-runtime', test: /[\\/]react-dom[\\/]/ },
  { name: 'studio-fiber', test: /[\\/]@react-three[\\/]fiber[\\/]/ },
  { name: 'studio-scene-controls', test: /[\\/]@react-three[\\/]drei[\\/]/ },
  { name: 'studio-art-equipment', test: /[\\/]floor-map[\\/](?:StudioEquipment|StudioAccessories|studio-equipment-geometry|studio-accessory-geometry)\.tsx?$/ },
  { name: 'studio-art-seating', test: /[\\/]floor-map[\\/](?:SalonFurniture|StudioSeating|StudioSeatingBatch|StudioArcadeAvatar|studio-arcade-geometry|studio-seating-layout|studio-seating-batch)\.tsx?$/ },
  { name: 'studio-art-architecture', test: /[\\/]floor-map[\\/](?:SalonStudioFloor|StudioArchitecture|StudioStructure|StudioDecor|StudioFoliageGeometry|StudioSurfaceMaterial|StudioMaterialLighting|StudioSign|studio-surface-maps|studio-reflection-environment)\.tsx?$/ },
  { name: 'studio-art-staff', test: /[\\/]floor-map[\\/](?:StudioStaffAvatar|studio-staff-geometry)\.tsx?$/ },
].map(group => ({ ...group, priority: 20, entriesAware: true, includeDependenciesRecursively: false }));

type WorkboxManifestEntry = {
  url: string;
  revision?: string | null;
  integrity?: string;
  size: number;
};

/**
 * Mantem no precache apenas o shell publico e o grafo estatico do garcom.
 * Assim, uma instalacao nova ainda abre `/waiter` sem rede, enquanto as telas
 * administrativas continuam sendo baixadas e cacheadas somente quando usadas.
 *
 * O catalogo pt-BR e nucleo + partes por rota. As DUAS entradas que o garcom
 * precisa (o nucleo e a parte `waiter`) tem de estar listadas explicitamente: o
 * caminhador abaixo so segue import RELATIVO ESTATICO lido do texto do bundle,
 * e as partes entram por import() dinamico. Esquecer a parte deixa o app do
 * garcom abrir offline mostrando chave crua — e nenhum gate acusa isso.
 *
 * `motion-features` entra pela mesma razao: o LazyMotion do provider raiz o
 * busca por import() dinamico (para tirar o pacote de animacoes do entry), e o
 * caminhador NAO segue import dinamico — por design, senao ele arrastaria as
 * areas administrativas inteiras para o precache. Sem esta entrada, uma
 * instalacao nova offline abre o garcom com as animacoes mortas para sempre.
 */
function criticalOfflineManifest(manifest: WorkboxManifestEntry[]) {
  const entries = new Map(manifest.map((entry) => [entry.url, entry]));
  const selected = new Set<string>();
  const pending = manifest
    .map((entry) => entry.url)
    .filter((url) =>
      /^(?:index\.html|registerSW\.js|theme-boot\.js|assets\/index-[^/]+\.(?:js|css)|assets\/pt-BR-[^/]+\.js|assets\/pt-BR\.waiter-[^/]+\.js|assets\/motion-features-[^/]+\.js|assets\/WaiterApp-[^/]+\.(?:js|css))$/.test(
        url,
      ),
    );

  while (pending.length > 0) {
    const url = pending.pop();
    if (!url || selected.has(url) || !entries.has(url)) continue;
    selected.add(url);
    if (!url.endsWith('.js')) continue;

    const source = readFileSync(resolve(process.cwd(), 'dist', url), 'utf8');
    const imports = source.matchAll(
      /(?:\bfrom\s*|\bimport\s*)["'](\.[^"']+)["']/g,
    );
    for (const match of imports) {
      const dependency = new URL(
        match[1],
        `https://pwa.local/${url}`,
      ).pathname.slice(1);
      if (entries.has(dependency) && !selected.has(dependency)) {
        pending.push(dependency);
      }
    }
  }

  return {
    manifest: manifest.filter((entry) => selected.has(entry.url)),
    warnings: [],
  };
}

export default defineConfig(({ mode }) => {
  const hermetic = loadHermeticPublicProfile();
  const env = hermetic?.publicEnv ?? loadEnv(mode, process.cwd(), 'VITE_');
  // A CSP resolvida entra no fingerprint junto das variáveis: ela é DERIVADA
  // delas, mas também muda quando o código de `buildCsp` muda — e uma política
  // diferente servida com o mesmo commit é exatamente o que o carimbo existe
  // para tornar perguntável.
  const csp = buildCsp(env);
  const configFingerprint = publicConfigFingerprint(
    publicConfigInputs(env, WEB_PUBLIC_CONFIG_KEYS, csp),
  );
  if (hermetic) {
    if (csp !== hermetic.contentSecurityPolicy) {
      throw new Error('HERMETIC_VITE_WEB_CSP_MISMATCH');
    }
    if (configFingerprint !== hermetic.expectedFingerprint) {
      throw new Error('HERMETIC_VITE_WEB_FINGERPRINT_MISMATCH');
    }
  }
  const stamp = buildIdentityStamp(configFingerprint);
  const explicitPublicDefines = hermetic
    ? Object.fromEntries(
        WEB_PUBLIC_CONFIG_KEYS.map((key) => [
          `import.meta.env.${key}`,
          JSON.stringify(env[key] ?? ''),
        ]),
      )
    : {};
  return {
    resolve: {
      alias: [{ find: /^three$/, replacement: createRequire(import.meta.url).resolve('three/src/Three.js') }],
    },
    // Vite normalmente carrega .env/.env.local por conta propria, alem do
    // loadEnv acima. No candidato apontamos para o diretorio versionado vazio e
    // usamos um prefixo que nenhum VITE_* satisfaz; so os defines allowlisted
    // abaixo chegam ao bundle.
    envDir: hermetic ? HERMETIC_VITE_ENV_DIRECTORY : undefined,
    envPrefix: hermetic ? HERMETIC_VITE_DISABLED_ENV_PREFIX : 'VITE_',
    // Exposto ao codigo da aplicacao sem tocar em process.env no navegador;
    // hoje serve a telas de suporte/diagnostico que queiram exibir o build.
    define: {
      ...explicitPublicDefines,
      'import.meta.env.VITE_APP_COMMIT': JSON.stringify(stamp.commit ?? ''),
      'import.meta.env.VITE_APP_BUILT_AT': JSON.stringify(stamp.builtAt),
    },
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        // Injeta um registerSW.js EXTERNO (de 'self') — respeita a CSP e dispensa
        // o virtual:pwa-register (que puxaria workbox-window pro bundle).
        injectRegister: 'script',
        // `push-sw.js` entra aqui porque o importScripts o busca em runtime: se
        // ele não estiver publicado ao lado do sw.js, o worker inteiro falha ao
        // instalar — e o app perde o offline junto com o aviso.
        includeAssets: ['icons/*.svg', 'push-sw.js'],
        manifest: {
          name: 'MaWall Garçom',
          short_name: 'MaWall',
          description: 'Operação de salão para garçons — MaWall',
          start_url: '/waiter',
          scope: '/',
          display: 'standalone',
          orientation: 'portrait',
          theme_color: '#211b1c',
          background_color: '#171719',
          icons: [
            {
              src: '/icons/icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any',
            },
            {
              src: '/icons/maskable.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // O handler de Push mora fora daqui porque este service worker é
          // GERADO, e arquivo gerado não aceita código escrito à mão. O
          // importScripts o traz para dentro do MESMO worker — que é o que o
          // Push exige: a inscrição pertence ao registro, não à aba.
          importScripts: ['/push-sw.js'],
          // O install baixa apenas o shell e o grafo estático do garçom.
          // Outras áreas autenticadas entram no cache quando forem usadas.
          globPatterns: [
            'index.html',
            'registerSW.js',
            'theme-boot.js',
            'assets/*.{js,css}',
          ],
          manifestTransforms: [criticalOfflineManifest],
          // SPA: navegações caem no index.html — exceto API e realtime.
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api/, /^\/realtime/, /^\/socket\.io/],
          // Assets possuem hash no nome: CacheFirst evita downloads repetidos e
          // mantém as demais áreas disponíveis depois do primeiro uso online.
          // API/realtime não casam com /assets/ e permanecem sempre na rede.
          runtimeCaching: [
            {
              urlPattern: /\/assets\/.*\.(?:js|css)$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'restaurant-os-runtime-code-v1',
                cacheableResponse: { statuses: [200] },
                expiration: {
                  maxEntries: 128,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                  purgeOnQuotaError: true,
                },
              },
            },
            {
              urlPattern: /\/assets\/.*\.(?:woff2?|ttf|otf)$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'restaurant-os-runtime-fonts-v1',
                cacheableResponse: { statuses: [200] },
                expiration: {
                  maxEntries: 16,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                  purgeOnQuotaError: true,
                },
              },
            },
          ],
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
        },
        devOptions: { enabled: false },
      }),
      cspPlugin(csp),
      buildIdentityPlugin('restaurant-os-web', stamp),
      localeModulePreloadPlugin(),
      fontPreloadPlugin(),
    ],
    // Remove o polyfill inline de modulepreload para manter script-src 'self'.
    build: {
      modulePreload: { polyfill: false },
      /*
       * CSS POR ROTA, DECLARADO — nao herdado.
       *
       * `cssCodeSplit` e `true` por padrao no Vite, e e por isso que hoje
       * `/app/floor` baixa `FloorSection-*.css` so quando abre o salao. Mas
       * "vale porque ninguem desligou" nao e garantia: `apps/menu` desligou
       * (`cssCodeSplit: false`, medido em 02/09/2026) e o resultado la foi
       * 292 KB de folha unica bloqueando a primeira pintura de quem so queria
       * ver o preco de uma pizza. Declarar aqui torna a decisao visivel na
       * revisao, e `panel-entry-css-contract.test.mjs` reprova quem a inverter.
       *
       * O que o split NAO resolve sozinho: a folha do entry carrega o que o
       * GRAFO ESTATICO do `main.tsx` alcanca. Por isso o contrato ao lado
       * congela a lista das 16 folhas que podem chegar la, com o motivo de
       * cada uma — uma folha de rota que entre por `import` estatico volta a
       * pesar em TODA rota, e nenhum orcamento por rota acusaria isso.
       */
      cssCodeSplit: true,
      // Ate o Vite 7, `commonjsOptions.include` precisava citar o pacote do
      // workspace (`packages/money-core`, CommonJS, link fora de node_modules)
      // para o plugin do Rollup
      // visita-lo; no Vite 8 o Rolldown converte CommonJS em qualquer caminho
      // e `build.commonjsOptions` virou no-op — por isso saiu daqui. O dev
      // continua a depender do `optimizeDeps.include` abaixo.
      rolldownOptions: {
        // Three has real core/material/geometry cycles across these domains.
        // Without ordered initialization the emitted engine throws "Class
        // extends value undefined" before creating a canvas. Keep Rolldown's
        // initialization wrappers; chunk size alone cannot prove a working build.
        preserveEntrySignatures: 'allow-extension',
        output: {
          strictExecutionOrder: true,
          // Entry-aware groups use '~' in their names. Keep the same split
          // and content hashes with names accepted by the release manifest.
          chunkFileNames: chunk => `assets/${chunk.name.replace(/~/g, '-')}-[hash].js`,
          // Ordered chunks name the shared application body "web". Its CSS
          // remains the public entry stylesheet, whose index-* name is part of
          // the offline manifest and the existing global-CSS budget contract.
          assetFileNames: asset => asset.names.includes('web.css')
            ? 'assets/index-[hash][extname]'
            : 'assets/[name]-[hash][extname]',
          codeSplitting: { groups: [REALTIME_TRANSPORT_CHUNK, ...STUDIO_RUNTIME_CHUNKS] },
        },
      },
    },
    /*
     * O MESMO PACOTE COMMONJS DO BUILD, AGORA TAMBEM NO DEV.
     *
     * O bundler (Rolldown, Vite 8) resolve os named exports de `money-core` no
     * BUNDLE sozinho. O servidor de desenvolvimento nao passa por ali: serve
     * o arquivo como ESM e, por ser link de workspace, o otimizador de
     * dependencias o ignora por padrao. O sintoma e "does not provide an
     * export named MAX_MONEY_INPUT_CENTS" com a tela parada em "Preparando
     * sua operacao".
     *
     * O defeito e INTERMITENTE, que e o pior tipo: enquanto
     * `node_modules/.vite` guarda um pre-empacotamento antigo tudo funciona,
     * e ele reaparece quando alguem limpa o cache, troca de branch ou
     * reconstroi o pacote — sem nada na mensagem apontando para o cache.
     *
     * Declarar os dois pacotes aqui e dev-only: `optimizeDeps` nao participa
     * do build de producao, entao o bundle continua identico.
     */
    optimizeDeps: {
      include: ['@restaurant-os/money-core', '@restaurant-os/offline-sync'],
    },
    server: {
      port: 5173,
      strictPort: true,
    },
  };
});
