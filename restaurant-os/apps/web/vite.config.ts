import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { precompressAssetsPlugin } from './build-precompress.mjs';
import { lazyBoundaryOwnershipPlugin } from './build-lazy-boundaries.mjs';
import { ownerDocumentPlugin } from './build-owner-document.mjs';
import { webWorkboxPolicy } from './pwa-policy.mjs';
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

/** `dono.html`, a segunda entrada (app do dono): ver build-owner-document.mjs. */
function isOwnerDocument(filename: string | undefined): boolean {
  return /[\\/]dono\.html$/.test(filename ?? '');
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
      // O app do dono tem i18n proprio e nunca baixa o catalogo do painel.
      if (isOwnerDocument(ctx.filename)) return html;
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
 * do login, entao fica fora do entry. Desde o #330 ele ENTRA no precache, como
 * todo o grafo de codigo do painel (`pwa-policy.mjs`): uma aba aberta continua
 * reconectando depois de um deploy. Ate o Vite 7 isto era uma funcao em
 * `manualChunks`; no Vite 8 o bundler e o Rolldown e o mecanismo e
 * `output.codeSplitting.groups`: o `test` sobre o id do modulo e o mesmo
 * criterio de antes (qualquer segmento `socket.io*`, `engine.io*` ou
 * `@socket.io/`), e o chunk continua a sair como `realtime-transport-<hash>.js`
 * (`realtime-loading-contract.test.mjs` prende o nome).
 */
const REALTIME_TRANSPORT_CHUNK = {
  name: 'realtime-transport',
  test: /[\\/](?:socket\.io|engine\.io|@socket\.io[\\/])/,
  priority: 10,
};

const MARKETING_OCR_CHUNK = {
  name: 'marketing-ocr-runtime',
  test: /[\\/]tesseract\.js[\\/]/,
  priority: 15,
  includeDependenciesRecursively: false,
};

// These helpers are already in the entry's static closure. Keep their shared
// code together when settings introduces additional lazy consumers: splitting
// tiny entry modules adds response headers to every route and loses compression.
// Dependencies remain separate; this group never captures an optional editor.
// Navigation, access and session helpers are also eager shell dependencies.
// Keep them together as new lazy workspaces share them, without pulling in the
// lazy section loaders or any recursive dependency.
// `circle-check` and `info` are the toast's icons (ToastProvider is mounted by
// the shell): without the barrel they would split into two one-icon chunks
// that every route downloads.
// The React Query runtime that the entry already downloads (QueryClient,
// caches, observers, `useQuery`, the provider and the suspense/error-boundary
// helpers) lives here too (01/12/2026). Lazy consumers kept carving it into
// small entry chunks: `QueryClientProvider-*` and `removable-*` before, and a
// `suspense-*` chunk (query, queryObserver and five helpers) once the new
// Cardapio's lazy pages started calling `useQueries`, one more response on
// every `/app` route (Settings and Deliveries went over the 400 KiB route
// budget). Every route already downloads all of it; grouped, it stops costing
// three responses. Only modules of the entry's static closure are listed:
// `useQueries`, `useInfiniteQuery` and `useMutation` stay lazy.
const ENTRY_UI_CHUNK = {
  name: 'entry-ui',
  test: /[\\/]src[\\/](?:ui[\\/](?:components[\\/](?:Button|Modal)|dialog-lifecycle|dialog-presence-context|press-origin|press-ember|use-surface-presence)|lib[\\/](?:retryable-lazy|client-error-telemetry|authorization-session|dashboard-route|section-access|viewport-gate)|realtime[\\/]operational-query-refresh|components[\\/]errors[\\/]SafeErrorBoundary)\.[jt]sx?$|[\\/]lucide-react[\\/]dist[\\/]esm[\\/](?:(?:createLucideIcon|Icon)|icons[\\/](?:check|x|loader-circle|circle-check|info))\.m?js$|[\\/]@tanstack[\\/](?:query-core[\\/]build[\\/]modern[\\/](?:query|queryObserver|infiniteQueryBehavior|timeoutManager|utils|environmentManager|subscribable|focusManager|notifyManager|onlineManager|retryer|removable|mutation|mutationCache|queryCache|queryClient)|react-query[\\/]build[\\/]modern[\\/](?:IsRestoringProvider|QueryErrorResetBoundary|errorBoundaryUtils|suspense|QueryClientProvider|useBaseQuery|useQuery))\.js$/,
  priority: 30,
  includeDependenciesRecursively: false,
};

/*
 * O KIT DE COMPONENTES QUE SAIU DA ENTRADA (12/11/2026).
 *
 * Ate esta data o shell importava ToastProvider e Modal do barril
 * `ui/components`, e o barril prendia na entrada estes componentes, que
 * nenhum modulo do shell usa (panel-entry-barrel-contract.test.mjs). Tirados
 * da entrada SEM este grupo, o Rolldown os espalhava em seis chunks (o barril
 * com o kit, ConfirmDialog, Toggle, operational-motion e dois icones do
 * toast): cada resposta custa 300 B em toda rota que a usa, e nessa tentativa
 * Entregas foi a 402,99 KiB, acima do teto de 400 (na main ela passava, com
 * 399,34).
 *
 * Juntos num chunk so, o kit desce com o shell das rotas `/app` e o login nao
 * o paga. Sozinho, esse chunk custava ~0,45 KiB a mais em cada rota `/app`
 * (uma resposta a mais e o contexto de compressao que o kit tinha na entrada).
 * Por isso ele leva junto tres modulos que ja desciam em chunk proprio, de uma
 * resposta cada, e que so o fecho do OperationalDashboard (TODA rota `/app`)
 * baixa: `use-operational-change-motion` (importa operational-motion),
 * `operational-shared` e `overview-source-state`. Nenhum importa folha nem
 * icone; so react e modulos da entrada. NAO ponha aqui modulo que pagina fora
 * de `/app` baixe sem usar o kit: o chunk inteiro iria junto (o icone
 * `refresh-cw` ja esteve aqui e fazia o garcom baixar o kit por ele).
 *
 * `PageHeader`, `DataTable`, `CurrencyInput` e `Tabs` hoje nao sao importados
 * por ninguem; ficam na lista de proposito. O barril os re-exporta, e com
 * `strictExecutionOrder` cada membro do barril vira um inicializador que vai
 * para o chunk do barril; e no dia em que alguem os usar, caem no kit, nunca
 * na entrada nem num chunk proprio.
 *
 * Medido em 13/11/2026 contra a main 93e36db1: entrada -3,09 KiB; cada rota
 * `/app` -0,31 a -0,38 KiB e duas respostas a menos; login, cadastro e garcom
 * -2,6 KiB; quiosque do KDS e contas da plataforma +1,8 KiB. As contas da
 * plataforma usam o kit pelo barril, que antes vinha de graca na entrada. O
 * quiosque so usa `operational-motion` (por `exit-presence` e `use-flip`) e
 * baixa o kit inteiro por ele: custo aceito, porque fora do grupo esse modulo
 * desce num chunk proprio (como na tentativa sem o grupo), uma resposta a mais
 * em toda rota `/app`.
 * Sem recursao: as dependencias (react, i18n, o Modal e o Button da entrada)
 * ficam onde estao.
 */
const SHELL_UI_KIT_CHUNK = {
  name: 'shell-ui-kit',
  test: /[\\/]src[\\/](?:ui[\\/](?:components[\\/](?:index|Badge|MetricCard|EmptyState|PageHeader|Input|CurrencyInput|Tabs|RealtimeStatus|Skeleton|DataTable|ConfirmDialog|Toggle)|use-tab-list|operational-motion|use-operational-change-motion)|pages[\\/]operational-shared|lib[\\/]overview-source-state)\.[jt]sx?$/,
  priority: 30,
  includeDependenciesRecursively: false,
};

/** The optional salon has stable runtime, scene and artwork domains. Use Three's
 * published source entry instead of its two prebundled monoliths, so those
 * domains can be cached independently without changing renderer or geometry.
 * Dependencies stay in their own groups: capturing React here would make the
 * public shell/waiter download 3D code before the user requests the salon. */
const STUDIO_RUNTIME_CHUNKS = [
  // The `import * as THREE` namespace lives in the barrel itself. Unnamed, it
  // lands in a generic `dist-*` chunk that the service worker would precache.
  { name: 'studio-three-namespace', test: /[\\/]three[\\/]src[\\/]Three\.js$/ },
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
  // react-use-measure is a Fiber-only dependency; the panel never imports it.
  { name: 'studio-fiber', test: /[\\/](?:@react-three[\\/]fiber|react-use-measure)[\\/]/ },
  { name: 'studio-scene-controls', test: /[\\/]@react-three[\\/]drei[\\/]/ },
  { name: 'studio-art-equipment', test: /[\\/]floor-map[\\/](?:StudioEquipment|StudioAccessories|studio-equipment-geometry|studio-accessory-geometry)\.tsx?$/ },
  { name: 'studio-art-seating', test: /[\\/]floor-map[\\/](?:SalonFurniture|StudioSeating|StudioSeatingBatch|StudioArcadeAvatar|studio-arcade-geometry|studio-seating-layout|studio-seating-batch)\.tsx?$/ },
  { name: 'studio-art-architecture', test: /[\\/]floor-map[\\/](?:SalonStudioFloor|StudioArchitecture|StudioStructure|StudioDecor|StudioFoliageGeometry|StudioSurfaceMaterial|StudioMaterialLighting|StudioSign|studio-surface-maps|studio-reflection-environment)\.tsx?$/ },
  { name: 'studio-art-staff', test: /[\\/]floor-map[\\/](?:StudioStaffAvatar|studio-staff-geometry)\.tsx?$/ },
  // What SalonStudioScene draws with (the scene, arcade and staff models,
  // overlays, materials and label font), shared by the operational bridge and
  // the editor. Unnamed, Rolldown called that chunk useSalonArcade-* and the
  // worker precached 158 KB of 3D-only code. minShareCount leaves modules that
  // only one 3D entry uses in that entry's chunk; the art groups above win ties.
  // The renderer factories keep their own chunks: studio-renderer is the
  // software-preview entry the bundle gate names, and the ~1 KB WebGL factory
  // and renderer-kind marker also serve that preview, not only the scene.
  { name: 'studio-scene', minShareCount: 2, test: /[\\/](?:floor-map[\\/](?!studio-(?:renderer|webgl-renderer|renderer-kind)\.ts$|studio-materials[\\/]renderer\.json$)(?:[Ss]tudio|SalonStudio|salon-studio-|salon-(?:staff|arcade)-model\.ts$|useSalonArcade\.ts$|subdivide-furniture-faces\.ts$)|three[\\/]examples[\\/]fonts[\\/])/ },
].map(group => ({ ...group, priority: 20, entriesAware: true, includeDependenciesRecursively: false }));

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
        registerType: 'prompt',
        // Injeta um registerSW.js EXTERNO (de 'self') — respeita a CSP e dispensa
        // o virtual:pwa-register (que puxaria workbox-window pro bundle).
        injectRegister: 'script',
        // `push-sw.js` entra aqui porque o importScripts o busca em runtime: se
        // ele não estiver publicado ao lado do sw.js, o worker inteiro falha ao
        // instalar — e o app perde o offline junto com o aviso.
        includeAssets: ['favicon.svg', 'icons/*.svg', 'push-sw.js'],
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
              src: '/favicon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'any',
            },
            {
              src: '/icons/app-icon-maskable.svg',
              sizes: 'any',
              type: 'image/svg+xml',
              purpose: 'maskable',
            },
          ],
        },
        workbox: webWorkboxPolicy,
        devOptions: { enabled: false },
      }),
      cspPlugin(csp),
      buildIdentityPlugin('restaurant-os-web', stamp),
      localeModulePreloadPlugin(),
      fontPreloadPlugin(),
      precompressAssetsPlugin(),
      lazyBoundaryOwnershipPlugin(fileURLToPath(new URL('.', import.meta.url))),
      // `dono.html` e a segunda entrada (app do dono, `src/dono/entry.tsx`).
      // Por ultimo: limpa e confere o documento ja escrito contra o
      // `index.html` (mesma CSP, mesmo carimbo, sem o JS do painel).
      ownerDocumentPlugin(),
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
        // Dois documentos, dois grafos: o painel (`index.html` -> main.tsx) e
        // o app do dono (`dono.html` -> src/dono/entry.tsx). O nome da chave
        // vira o nome do JS de entrada (`index-*`, `dono-*`), que os portoes
        // de bytes e o `build-owner-document.mjs` leem.
        input: {
          index: fileURLToPath(new URL('./index.html', import.meta.url)),
          dono: fileURLToPath(new URL('./dono.html', import.meta.url)),
        },
        output: {
          strictExecutionOrder: true,
          // Entry-aware groups use '~' in their names. Keep the same split
          // and content hashes with names accepted by the release manifest.
          //
          // Only the part before the first '~' (07/11/2026): Rolldown names a
          // shared chunk `module~ImporterA~ImporterB~...~<hash of the list>`,
          // and that long name was repeated in the import line of every chunk
          // that uses it (every icon, on every route). The importer list also
          // changed with each new lazy section, reshuffling those bytes. The
          // content hash alone keeps file names unique and cache-correct; the
          // 3D/PWA gates match by prefix (`check-salon-studio-bundle.mjs`).
          chunkFileNames: chunk => `assets/${chunk.name.split('~')[0]}-[hash].js`,
          // Ordered chunks name the shared application body "web". Its CSS
          // remains the public entry stylesheet, whose index-* name is part of
          // the offline manifest and the existing global-CSS budget contract.
          assetFileNames: asset => asset.names.includes('web.css')
            ? 'assets/index-[hash][extname]'
            : 'assets/[name]-[hash][extname]',
          codeSplitting: { groups: [ENTRY_UI_CHUNK, SHELL_UI_KIT_CHUNK, REALTIME_TRANSPORT_CHUNK, MARKETING_OCR_CHUNK, ...STUDIO_RUNTIME_CHUNKS] },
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
