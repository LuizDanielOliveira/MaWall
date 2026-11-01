import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
// @ts-expect-error -- modulo .mjs sem tipos: as regras do <head> vivem fora
// do config para poderem ser testadas (ver head-hints.test.mjs).
import { COURIER_FONT_FAMILIES, injectHeadHints } from './html-head-hints.mjs';
import react from '@vitejs/plugin-react';
import {
  MENU_PUBLIC_CONFIG_KEYS,
  publicConfigFingerprint,
  publicConfigInputs,
} from './public-config-fingerprint.mjs';
import { minifyPublicScript } from './public-scripts.mjs';
import { planDictionaryKeys } from './dictionary-keys.mjs';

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

/** Mesma fronteira hermetica do admin, aplicada ao artefato publico separado. */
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
    applications?: { menu?: Partial<HermeticPublicProfile> };
  };
  if (document?.schemaVersion !== 1 || document.profileId !== 'rel00-beta-v1') {
    throw new Error('HERMETIC_VITE_PROFILE_IDENTITY_INVALID');
  }
  const application = document.applications?.menu;
  if (
    !application ||
    !application.publicEnv ||
    typeof application.publicEnv !== 'object'
  ) {
    throw new Error('HERMETIC_VITE_MENU_PROFILE_INVALID');
  }
  const actualKeys = Object.keys(application.publicEnv).sort();
  const expectedKeys = [...MENU_PUBLIC_CONFIG_KEYS].sort();
  if (actualKeys.join(',') !== expectedKeys.join(',')) {
    throw new Error('HERMETIC_VITE_MENU_PUBLIC_KEYS_INVALID');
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
    throw new Error('HERMETIC_VITE_MENU_VALUES_INVALID');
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
// [freeze:vite:connect-sources:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs — connect-src da CSP da loja
function connectSources(env: Record<string, string>): string[] {
  // As DUAS origens do provedor de pagamento entram aqui além do `script-src`.
  // O CDN porque a biblioteca busca recursos próprios; a API porque é ela quem
  // resolve a bandeira e emite o token do cartão — sem ela, o formulário monta,
  // o cliente digita tudo e o toque em "Pagar" morre no navegador sem um byte
  // na rede. Ver o comentário de `CARD_SDK_ORIGIN`.
  // As QUATRO: o CDN serve a biblioteca, a API emite o token, e as duas de
  // `CARD_FRAME_ORIGINS` respondem ao preflight dos iframes dos campos.
  const out = new Set<string>([
    "'self'",
    CARD_SDK_ORIGIN,
    CARD_API_ORIGIN,
    ...CARD_FRAME_ORIGINS,
    CARD_DEVICE_ORIGIN,
  ]);
  if (env.VITE_API_URL) {
    try {
      out.add(new URL(env.VITE_API_URL).origin);
    } catch {
      /* valor relativo ou inválido — 'self' cobre */
    }
  }
  return [...out];
}
// [freeze:vite:connect-sources:end]

/**
 * Recusa publicar a loja com um token Mapbox que nao seja publico.
 *
 * O `AddressStep` monta a URL da Static Images API com o token embutido no
 * `src` de um `<img>`. Isso significa que `VITE_MAPBOX_PUBLIC_TOKEN` nao fica
 * apenas no bundle: ele aparece no DOM, na aba de rede e no `Referer` de todo
 * visitante anonimo do cardapio. Um `sk.*` colado aqui por engano — a variavel
 * de servidor e a do navegador tem nomes parecidos e vivem no mesmo painel da
 * Railway — seria um segredo publicado, nao um segredo vazado.
 *
 * O erro precisa ser de BUILD e nao de runtime. Em runtime o mapa so cairia
 * para o fallback de texto, silenciosamente, com o segredo ja distribuido; o
 * unico momento em que a troca ainda e reversivel e antes do artefato existir.
 *
 * `''` passa de proposito: sem token a loja mostra o endereco em texto, que e
 * degradacao prevista. O gate e contra o token ERRADO, nao contra a ausencia.
 */
function assertPublicMapboxToken(env: Record<string, string>): void {
  const token = env.VITE_MAPBOX_PUBLIC_TOKEN ?? '';
  if (token === '' || token.startsWith('pk.')) return;
  throw new Error(
    `VITE_MAPBOX_PUBLIC_TOKEN precisa comecar com "pk." — recebido "${token.slice(0, 3)}...". ` +
      'Este token vai para o navegador de todo visitante anonimo (o mapa e um <img> da Static ' +
      'Images API), entao ele tem de ser publico. O token de servidor da API e outro: MAPBOX_TOKEN, ' +
      'que compra Directions/Isochrone/Geocoding e nunca deve sair do backend.',
  );
}

/**
 * Identidade do ARTEFATO da loja (F10-04), gemea da do `apps/web`. O
 * healthcheck deste servico e `/` — que responde 200 para QUALQUER build,
 * inclusive um antigo. O carimbo (meta tags + dist/version.json) e o que
 * permite a sonda de deploy afirmar qual commit esta publicado; o serve.mjs
 * entrega /version.json com no-store para o stamp nunca congelar em cache.
 *
 * Duplicada de proposito, nao importada: os dois apps nao compartilham
 * dependencia por decisao registrada no topo deste arquivo, e um pacote de
 * workspace so para 30 linhas custaria mais que a duplicacao.
 *
 * `configFingerprint` (07/08/2026) e a terceira coordenada, e nesta loja ela
 * pesa mais que no admin: aqui nao ha sessao nem login, e o unico endereco que
 * o cliente anonimo alcanca e o que foi COMPILADO dentro do bundle. Trocar
 * `VITE_API_URL` ou o token publico do Mapbox no painel sem rebuild deixa a
 * loja no ar chamando o endereco antigo, com o mesmo commit no `/version.json`
 * — e o cliente ve "falha de rede", sem explicacao. Ver
 * ./public-config-fingerprint.mjs.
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

/**
 * PRECONNECT DA API E PRELOAD DAS DUAS FONTES LATIN (PERF-004/PERF-010).
 *
 * As regras moram em `./html-head-hints.mjs` — modulo proprio porque cada uma
 * tem caso de borda (asset renomeado, API relativa, injecao duplicada) que
 * merece teste, e `vite.config.ts` nao e testavel por si. Ver o cabecalho de la
 * para o porque de cada dica.
 *
 * `apply: 'build'` como os irmaos: no dev o Vite serve fonte da mesma origem e
 * o `<head>` nao passa por aqui.
 */
function headHintsPlugin(apiUrl: string, document: MenuDocument): Plugin {
  return {
    name: 'menu-head-hints',
    apply: 'build',
    transformIndexHtml(html, ctx) {
      return injectHeadHints(html, {
        bundleFileNames: Object.keys(ctx.bundle ?? {}),
        apiUrl,
        // O portal (Portal v2) tem uma familia so: a Figtree.
        families: document === 'courier' ? COURIER_FONT_FAMILIES : undefined,
      });
    },
  };
}

/**
 * OS SCRIPTS DE `public/` VAO MINIFICADOS PARA O `dist` (hoje, so `3ds.js`).
 *
 * O Vite copia `public/` no `renderStart` e grava o bundle depois; o asset
 * emitido aqui, com o MESMO nome, e o que fica no disco. Os dois builds (loja
 * e portal) copiam `public/` para o mesmo `dist`, entao os dois emitem — senao
 * o do portal, que roda por ultimo, devolveria a copia crua. O porque, e a
 * prova de que o script minificado se comporta igual, estao em
 * `./public-scripts.mjs` e em `3ds-challenge-origin.test.mjs`.
 */
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));

function publicScriptsPlugin(): Plugin {
  return {
    name: 'menu-public-scripts',
    apply: 'build',
    generateBundle() {
      for (const name of readdirSync(PUBLIC_DIR)) {
        if (!name.endsWith('.js')) continue;
        this.emitFile({
          type: 'asset',
          fileName: name,
          source: minifyPublicScript(
            name,
            readFileSync(`${PUBLIC_DIR}${name}`, 'utf8'),
          ),
        });
      }
    },
  };
}

/**
 * AS CHAVES DOS DICIONARIOS DE TEXTO, CURTAS NO BUNDLE (28/09/2026).
 *
 * Os fontes de `t` e `ct` sao entregues ao bundler com cada chave trocada por
 * um nome curto — pelos locais que o verificador de tipos liga ao SIMBOLO da
 * chave, nunca por texto, e so em objeto cujas chaves nao sao dado (ver
 * `dictionary-keys.mjs`, que recusa o build se o programa renomeado tiver
 * qualquer diagnostico). So no build: o dev, os testes e o `tsc -b` leem os
 * fontes como estao.
 */
function dictionaryKeysPlugin(): Plugin {
  let texts: Map<string, string> | null = null;
  return {
    name: 'menu-dictionary-keys',
    apply: 'build',
    enforce: 'pre',
    buildStart() {
      texts = planDictionaryKeys().texts;
    },
    load(id) {
      return texts?.get(resolve(id.split('?')[0] ?? id)) ?? null;
    },
  };
}

/**
 * CHAMADAS DIRETAS AO REACT NO BUNDLE DA LOJA (onda R4, 03/10/2026).
 *
 * O React e o runtime do JSX sao CommonJS, e cada uso deles num modulo ESM
 * sai como `(0,X.jsx)(...)`/`(0,X.useState)(...)` — ~3.300 chamadas na loja.
 * Este plugin troca, SO para os fontes de `src/`, o `react` e o
 * `react/jsx-runtime` por dois modulos ESM finos (`react-direct.mjs` e
 * `react-jsx-runtime-direct.mjs`) que reexportam as MESMAS funcoes como
 * `const`; o bundler passa a escrever a chamada direta. Medido: ~-1,2 KB
 * Brotli no total da loja, sem mudar uma linha de comportamento (as funcoes
 * sao as do pacote e nenhuma usa `this`). O `react-dom`, o proprio React e os
 * modulos-ponte continuam lendo o pacote original; dev e testes nao passam por
 * aqui (`apply: 'build'`). O portal do motoboy nao usa React: nada muda la.
 */
const REACT_DIRECT: Readonly<Record<string, string>> = {
  react: fileURLToPath(new URL('./react-direct.mjs', import.meta.url)),
  'react/jsx-runtime': fileURLToPath(
    new URL('./react-jsx-runtime-direct.mjs', import.meta.url),
  ),
};
const MENU_SOURCE_DIR = fileURLToPath(new URL('./src/', import.meta.url))
  .replace(/\\/g, '/');

function reactDirectCallsPlugin(): Plugin {
  return {
    name: 'menu-react-direct',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer) {
      const bridge = REACT_DIRECT[source];
      if (!bridge || !importer) return null;
      const from = importer.split('?')[0]!.replace(/\\/g, '/');
      return from.startsWith(MENU_SOURCE_DIR) ? bridge : null;
    },
  };
}

function buildIdentityPlugin(
  service: string,
  stamp: ReturnType<typeof buildIdentityStamp>,
  { emitManifest = true }: { emitManifest?: boolean } = {},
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
      if (!emitManifest) return;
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
 * AS DUAS ORIGENS DO PROVEDOR DE PAGAMENTO — as únicas externas desta loja.
 *
 * Elas existem por uma razão de conformidade, não de conveniência: o cartão é
 * TOKENIZADO no navegador pelo SDK do provedor, dentro de iframes hospedados
 * por ele. Empacotar a biblioteca aqui significaria assumir a integridade do
 * código que toca o número do cartão — e, com Secure Fields, significaria
 * servir da NOSSA origem o documento dos campos, que é desmontar exatamente o
 * isolamento que os torna melhores que os inputs do trilho anterior.
 *
 * SÃO DUAS PORQUE O TRILHO MUDOU. O SDK do PagBank cifrava localmente e uma
 * origem cobria tudo. O do Mercado Pago faz CHAMADAS DE REDE para resolver a
 * bandeira (`getPaymentMethods`) e emitir o token (`createCardToken`), e essas
 * chamadas saem para `api.mercadopago.com` — um host diferente do que serve o
 * script. Uma CSP com só o CDN produz o pior defeito possível: a tela carrega,
 * os campos aparecem, o cliente digita tudo e o toque em "Pagar" é barrado pelo
 * navegador antes de qualquer byte sair.
 *
 * Onde cada uma entra, e por quê (e são QUATRO desde 27/08/2026 — as duas
 * linhas abaixo já disseram "o CDN" onde o certo era outro host, e a loja
 * publicada pagou por isso; ver `CARD_FIELDS_ORIGIN`):
 *   `script-src`   o CDN — a biblioteca em si;
 *   `connect-src`  o CDN, a API e as duas origens dos campos — os recursos da
 *                  lib, a tokenização e o preflight dos iframes;
 *   `frame-src`    o CDN e as duas origens dos campos — os três iframes dos
 *                  Secure Fields NÃO nascem do CDN, ao contrário do que esta
 *                  linha afirmou até a primeira medição.
 *
 * O DESAFIO 3-D SECURE JÁ NÃO PASSA POR AQUI, e esta é a segunda frase deste
 * bloco que deixou de ser verdade. Ele abre num iframe do BANCO EMISSOR, num
 * domínio que só se conhece na resposta da cobrança — não há host para listar
 * numa política estática. A saída não foi afrouxar esta CSP e sim tirar o
 * desafio de dentro dela: ele abre em `public/3ds.html`, um documento separado
 * com CSP PRÓPRIA (`default-src 'none'`), e a política da loja continua exatamente
 * tão fechada quanto era.
 *
 * Os valores têm de bater, byte a byte, com as quatro constantes `CARD_*_ORIGIN`
 * em `src/state/card-tokenization.ts` e com o espelho hermético em
 * `scripts/lib/hermetic-vite-build.mjs` — um teste de contrato compara os três,
 * porque divergir aqui produz uma tela que aceita os dados e falha no último
 * toque, ou, no candidato, um build que morre em HERMETIC_VITE_MENU_CSP_MISMATCH.
 *
 * ISTO NÃO LIGA NADA POR SI. O formulário de cartão só aparece quando a filial
 * publica a política, o que depende da capability `PUBLIC_CARD_ONLINE` mais o
 * vínculo da conta que recebe. BLK-CARD-001 saiu em 26/08/2026 — a capability
 * segue a env e nasce `false` por ausência, então a permissão fica pronta e a
 * porta continua trancada até alguém decidir abrir.
 */
// [freeze:vite:csp:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.test.mjs — as origens do provedor e buildCsp()
const CARD_SDK_ORIGIN = 'https://sdk.mercadopago.com';
const CARD_API_ORIGIN = 'https://api.mercadopago.com';
/** SDK do PagBank que cifra o cartao no navegador (filial que recebe pelo PagBank). */
const PAGBANK_SDK_ORIGIN = 'https://assets.pagseguro.com.br';

/*
 * AS DUAS ORIGENS DOS CAMPOS — descobertas medindo, e não lendo.
 *
 * O parágrafo acima diz "SÃO DUAS PORQUE O TRILHO MUDOU". Eram duas porque
 * ninguém tinha aberto esta loja num navegador de verdade. Quando abriu, o
 * formulário de cartão apareceu e NÃO ACEITAVA UMA TECLA — e não havia erro de
 * pagamento nenhum, porque nada chegou perto de pagar.
 *
 * O SDK não serve o documento dos campos seguros a partir do CDN. Antes de
 * criar cada iframe ele faz um preflight por `fetch` e aponta o `src` para a
 * URL que respondeu — em produção, `secure-fields.mercadopago.com` com
 * `api-static.mercadopago.com/secure-fields` como reserva. Sem as duas em
 * `connect-src` o preflight morre; sem as duas em `frame-src` o iframe não
 * carrega o que o preflight achou. Ver `CARD_FIELDS_ORIGIN` em
 * `src/state/card-tokenization.ts`, que traz a leitura do bundle.
 *
 * A RESERVA ENTRA NA POLÍTICA junto com a principal, e de propósito: ela só é
 * usada quando a primeira falha — o momento em que ninguém está olhando e em
 * que uma diretiva faltando vira "o cartão parou de funcionar sozinho".
 */
const CARD_FIELDS_ORIGIN = 'https://secure-fields.mercadopago.com';
const CARD_ASSETS_ORIGIN = 'https://api-static.mercadopago.com';

/*
 * Numa linha só, e a formatação é funcional: o teste de contrato em
 * `src/state/card-tokenization.test.ts` lê estes arquivos como TEXTO — ele não
 * interpreta JavaScript, e uma lista quebrada em várias linhas o cega.
 */
const CARD_FRAME_ORIGINS = [CARD_FIELDS_ORIGIN, CARD_ASSETS_ORIGIN];

/*
 * A ORIGEM DO ANTIFRAUDE — e ela nao tem "mercadopago" no nome.
 *
 * O `security.js` subiu, rodou, e foi barrado por esta politica antes de
 * coletar nada. Dois erros no console de producao, o mesmo host nos dois:
 * XHR em `/jms/lgz/background/etid` (connect-src) e iframe em
 * `/jms/lgz/background?dps=armor` (frame-src).
 *
 * O carregador so cita `api.mercadopago.com`; os hosts de verdade estao no
 * WIDGET que ele baixa por `POST /v1/device_sessions/web_device` e executa
 * inline. Ler so o carregador e parar antes do fim da cadeia — foi o que eu
 * fiz, e custou um deploy e uma recusa real. Ver `CARD_DEVICE_ORIGIN` em
 * `src/state/card-tokenization.ts`.
 */
const CARD_DEVICE_ORIGIN = 'https://www.mercadolibre.com';

function buildCsp(env: Record<string, string>): string {
  return [
    "default-src 'self'",
    // Sem 'unsafe-inline' em script: o app não injeta script inline. A única
    // Origens exatas do pagamento e do desafio antirobo, carregado sob demanda.
    // O SDK do PagBank vem DEPOIS do Cloudflare: `serve.mjs` costura o nonce
    // trocando o prefixo exato `script-src 'self' <sdk do MP>`.
    `script-src 'self' ${CARD_SDK_ORIGIN} https://challenges.cloudflare.com ${PAGBANK_SDK_ORIGIN}`,
    // O estilo inline é usado para a cor de acento da filial, aplicada como
    // variável CSS no elemento raiz.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    // Direct product clips use native video, loaded only after explicit play.
    "media-src 'self' https:",
    // `data:` porque o Vite embute em base64 todo asset abaixo de
    // `assetsInlineLimit`, e um dos subsets de fonte cai nessa faixa. Sem isso
    // o navegador bloqueia a fonte e a loja abre com a tipografia de fallback
    // do sistema — o admin ja liberava `data:` aqui pelo mesmo motivo. Fonte
    // nao executa script; o risco que `data:` carrega em `script-src` nao
    // existe nesta diretiva.
    "font-src 'self' data:",
    `connect-src ${connectSources(env).join(' ')}`,
    // Os tres campos seguros (numero, validade, codigo) sao iframes do
    // provedor. Sem esta diretiva eles nao nascem, e o formulario abre com tres
    // retangulos vazios que nao respondem ao toque — que foi exatamente o que
    // aconteceu em producao enquanto so o CDN estava listado aqui: o documento
    // dos campos NAO vem dele. Ver `CARD_FIELDS_ORIGIN`.
    `frame-src ${[CARD_SDK_ORIGIN, ...CARD_FRAME_ORIGINS, CARD_DEVICE_ORIGIN].join(' ')} https://challenges.cloudflare.com`,
    // `frame-ancestors` NAO entra aqui: a especificacao manda o navegador IGNORAR
    // essa diretiva quando ela chega por <meta>, e o console avisa isso. A
    // protecao real contra enquadramento vem de `serve.mjs`, por cabecalho HTTP,
    // junto com `X-Frame-Options: DENY`.
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ');
}
// [freeze:vite:csp:end]

/**
 * A CSP DO PORTAL DO MOTOBOY — mais fechada que a da loja, e separada dela.
 *
 * `courier.html` e outro documento (`/pedir/e/<token>`), com outro bundle e
 * outra superficie de ataque: a URL carrega a credencial do entregador, e a
 * pagina renderiza nome e endereco de cliente. Nada do que a loja precisa
 * liberar existe aqui — nao ha provedor de pagamento, nao ha iframe, nao ha
 * estilo inline (a cor de accent da filial nao entra no portal), nao ha
 * acesso ao provedor de pagamento. O mapa da viagem permite somente imagens
 * da API Mapbox; o elemento envia apenas a origem como Referer, sem o token
 * do entregador no caminho. Entao `default-src 'none'` abre so o que o
 * portal usa: o proprio bundle, a propria folha, as fontes self-hosted (com
 * `data:` pelo mesmo motivo da loja: o Vite embute o subset pequeno) e a API,
 * pela MESMA resolucao de origem de `connectSources` — a variavel e uma so,
 * entao a permissao nao tem como divergir do destino.
 *
 * `serve.mjs` reconhece a politica da loja pelo `script-src` dela para costurar
 * o nonce do antifraude; esta nao casa com aquele texto, e por isso o portal
 * sai sem a tag do provedor — que e o certo: nao ha cartao aqui.
 */
function buildCourierCsp(env: Record<string, string>): string {
  const api = new Set<string>(["'self'"]);
  if (env.VITE_API_URL) {
    try {
      api.add(new URL(env.VITE_API_URL).origin);
    } catch {
      /* valor relativo ou invalido — 'self' cobre */
    }
  }
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: https://api.mapbox.com",
    "font-src 'self' data:",
    `connect-src ${[...api].join(' ')}`,
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "frame-src 'none'",
  ].join('; ');
}

/** O documento do portal do motoboy, ao lado do `index.html` da loja. */
const COURIER_DOCUMENT = 'courier.html';

/** A rota do portal, a mesma que `serve.mjs` e `src/courier/main.ts` leem. */
const COURIER_ROUTE = /^\/pedir\/e\/[A-Za-z0-9_-]{16,128}\/?(?:[?#]|$)/;

function courierDevRoutePlugin(): Plugin {
  return {
    name: 'menu-courier-dev-route',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.url && COURIER_ROUTE.test(request.url)) {
          request.url = `/${COURIER_DOCUMENT}`;
        }
        next();
      });
    },
  };
}

/**
 * O CARIMBO DO PORTAL E O DA LOJA. O build do portal roda depois do da loja,
 * no mesmo `dist`; se `version.json` ja esta la com a mesma impressao de
 * configuracao, o `courier.html` recebe o MESMO `builtAt` e o mesmo commit —
 * um artefato, uma identidade. Sem manifesto (build do portal sozinho) o
 * carimbo nasce aqui, como o da loja nasceria.
 */
function reuseIdentityStamp(
  configFingerprint: string,
): ReturnType<typeof buildIdentityStamp> {
  const manifestPath = fileURLToPath(
    new URL('./dist/version.json', import.meta.url),
  );
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        service?: unknown;
        commit?: unknown;
        builtAt?: unknown;
        configFingerprint?: unknown;
      };
      if (
        manifest.service === 'restaurant-os-menu' &&
        manifest.configFingerprint === configFingerprint &&
        typeof manifest.builtAt === 'string' &&
        (manifest.commit === null || typeof manifest.commit === 'string')
      ) {
        return {
          commit: manifest.commit as string | null,
          builtAt: manifest.builtAt,
          configFingerprint,
        };
      }
    } catch {
      /* manifesto ilegivel: carimbo novo, como num build isolado */
    }
  }
  return buildIdentityStamp(configFingerprint);
}

/** Qual documento este build produz: a loja ou o Portal do Motoboy. */
export type MenuDocument = 'store' | 'courier';

/**
 * A fabrica das duas configuracoes. `vite.config.ts` (este arquivo) exporta a
 * da loja; `vite.courier.config.ts` pede a do portal. Tudo o que decide
 * comportamento publico (perfil hermetico, CSP, carimbo, dicas do <head>) e
 * UM codigo para as duas, e so o documento de entrada e a politica mudam.
 */
export function menuViteConfig(document: MenuDocument) {
  return defineConfig(({ command, mode }) => {
  const hermetic = loadHermeticPublicProfile();
  // Fora do candidato, o prefixo vazio mantem o comportamento de dev/Railway.
  // No candidato, o perfil explicito e a unica fonte publica.
  const env = hermetic?.publicEnv ?? loadEnv(mode, process.cwd(), '');
  // Antes do CSP porque um token errado invalida o artefato inteiro: nao ha
  // build parcialmente correto para salvar.
  assertPublicMapboxToken(env);
  const csp = buildCsp(env);
  const courierCsp = buildCourierCsp(env);
  const configFingerprint = publicConfigFingerprint(
    publicConfigInputs(env, MENU_PUBLIC_CONFIG_KEYS, csp),
  );
  if (hermetic) {
    if (csp !== hermetic.contentSecurityPolicy) {
      throw new Error('HERMETIC_VITE_MENU_CSP_MISMATCH');
    }
    if (configFingerprint !== hermetic.expectedFingerprint) {
      throw new Error('HERMETIC_VITE_MENU_FINGERPRINT_MISMATCH');
    }
  }
  const stamp =
    document === 'courier'
      ? reuseIdentityStamp(configFingerprint)
      : buildIdentityStamp(configFingerprint);
  const explicitPublicDefines = hermetic
    ? Object.fromEntries(
        MENU_PUBLIC_CONFIG_KEYS.map((key) => [
          `import.meta.env.${key}`,
          JSON.stringify(env[key] ?? ''),
        ]),
      )
    : {};

  return {
    /*
     * O MONEY-CORE ENTRA PELA FONTE ESM NO BUILD (integracao R1/R2, 02/10/2026).
     *
     * O pacote publica `dist/` em CommonJS (a API e o painel o leem assim). No
     * bundle da loja, CommonJS nao tem "tree-shaking": o modulo inteiro viajava
     * (fusos suportados, faixa de datas da filial, escala por bps, invariantes)
     * para a loja usar cinco funcoes. A fonte `src/index.ts` e o MESMO codigo,
     * so que em `export` ESM — o Rolldown descarta o que ninguem importa.
     * Nenhum import da loja muda (os blocos congelados continuam importando de
     * `@restaurant-os/money-core`); muda so de onde o bundler le os bytes.
     * Apenas no build: o dev segue no `optimizeDeps.include` abaixo.
     */
    resolve:
      command === 'build'
        ? {
            alias: [
              {
                find: /^@restaurant-os\/money-core$/,
                replacement: fileURLToPath(
                  new URL('../../packages/money-core/src/index.ts', import.meta.url),
                ),
              },
            ],
          }
        : undefined,
    envDir: hermetic ? HERMETIC_VITE_ENV_DIRECTORY : undefined,
    envPrefix: hermetic ? HERMETIC_VITE_DISABLED_ENV_PREFIX : 'VITE_',
    define: {
      ...explicitPublicDefines,
      'import.meta.env.VITE_APP_COMMIT': JSON.stringify(stamp.commit ?? ''),
      'import.meta.env.VITE_APP_BUILT_AT': JSON.stringify(stamp.builtAt),
    },
    plugins: [
      react(),
      {
        name: 'menu-csp',
        transformIndexHtml(html, context) {
          // Dois documentos, duas politicas: a loja e o portal do motoboy
          // (ver `buildCourierCsp`). O nome do arquivo decide qual entra.
          const policy = context.filename.endsWith(COURIER_DOCUMENT)
            ? courierCsp
            : csp;
          return html.replace(
            '<!--CSP-->',
            `<meta http-equiv="Content-Security-Policy" content="${policy}" />`,
          );
        },
      },
      // O manifesto `version.json` e da LOJA: o portal repete o carimbo nas
      // metas do proprio HTML e nao reescreve o arquivo.
      buildIdentityPlugin('restaurant-os-menu', stamp, {
        emitManifest: document === 'store',
      }),
      headHintsPlugin(env.VITE_API_URL ?? '', document),
      publicScriptsPlugin(),
      dictionaryKeysPlugin(),
      reactDirectCallsPlugin(),
      // No `vite dev`, `/pedir/e/<token>` cai no fallback de SPA e abre a
      // loja; em producao quem serve `courier.html` nessa rota e `serve.mjs`.
      // Este middleware faz o dev se comportar como a producao.
      courierDevRoutePlugin(),
    ],
    build: {
      target: 'es2022',
      /*
       * A loja usa o Terser nativo do Vite (peer 5.48.0 ja fixado no lock),
       * seguido da minificacao Oxc do Rolldown configurada abaixo. Os dois
       * estagios fazem parte do build, antes dos hashes finais dos chunks.
       * Nenhuma propriedade de contrato/DOM e renomeada, nenhuma opcao unsafe
       * e usada e nenhum texto funcional e removido. O teto TOTAL segue no gate.
       * O script classico 3DS continua com o minificador proprio dele.
       *
       * INTEGRACAO R1/R2 (02/10/2026): o portal do motoboy passou a usar o
       * MESMO Terser, com as mesmas opcoes seguras (-204 B Brotli no portal,
       * que entra no teto TOTAL da loja), e as passadas de compressao subiram
       * de 2 para 3 (-46 B). Nada de `unsafe`, nada de propriedade renomeada;
       * os percursos do portal sao provados por `check-courier-browser-quality`.
       */
      minify: 'terser',
      terserOptions: {
        ecma: 2022,
        // O piso versionado em browsers-minimos.md e Safari/iOS 16.4.
        safari10: false,
        compress: { passes: 3, unsafe: false },
        mangle: { properties: false },
        format: { comments: 'some' },
        maxWorkers: 1,
      },
      /*
       * O PORTAL DO MOTOBOY E OUTRO BUILD (18/09/2026). `courier.html` nao
       * entra como segunda entrada deste: com duas entradas o Rolldown extrai
       * o que elas compartilham (polyfill de modulepreload, `http-contract`,
       * tokens e fontes) para chunks comuns, e o `index.html` da loja passa a
       * pre-carregar um JS a mais e a ligar duas folhas em vez de uma — o
       * caminho critico do cardapio muda por causa de uma pagina que o cliente
       * nunca abre. O portal e construido DEPOIS, pelo `vite.courier.config.ts`
       * (esta mesma fabrica, com `document: 'courier'`), no mesmo `dist`, sem
       * apagar nada: o artefato da loja sai byte a byte igual ao de antes.
       */
      emptyOutDir: document === 'store',
      ...(document === 'courier'
        ? {
            /*
             * SEM O POLYFILL DE `modulepreload` NO PORTAL (Entregas V3 5.7 e
             * folga do menu de 28/09/2026 — os dois ramos chegaram aqui).
             *
             * O Vite injeta na entrada um script que, em navegador sem
             * `modulepreload` (Firefox < 115, Safari < 17), busca por `fetch`
             * cada `<link rel="modulepreload">` do documento e observa o DOM
             * inteiro esperando os que o `__vitePreload` insere antes de um
             * `import()`. O portal nao tem nenhum dos dois: `courier.html`
             * nao pre-carrega nada (o portal e um pedaco so) e o codigo dele
             * nao tem `import()`. O polyfill nunca achava o que buscar — so
             * pesava 216 B brotli e, nesses navegadores, deixava um
             * `MutationObserver` olhando cada troca de tela. A loja continua
             * com ele: la o `index.html` pre-carrega dois pedacos e as telas
             * sob demanda passam pelo `__vitePreload`.
             *
             * Se o portal ganhar um `import()`, `courier-bundle.test.mjs`
             * falha e a decisao volta a mesa. Este ramo vem ANTES de
             * `rolldownOptions` porque aquele teste le o primeiro ramo
             * `...(document === 'courier'` da fabrica e exige o flag nele.
             */
            modulePreload: { polyfill: false },
          }
        : {}),
      rolldownOptions: {
        /*
         * CONSTANTE IMPORTADA VAI INLINE ONDE E USADA (28/09/2026).
         *
         * O padrao do Rolldown (`smart`) so troca a referencia pelo valor em
         * condicao de `if`, ternario e `&&`/`||`/`??`. Com `all`, toda
         * `export const X = <literal>` importada vira o literal no uso, e a
         * declaracao some quando nao sobra ninguem lendo. Medido: loja
         * -143 B brotli (entrada -111), portal sem diferenca. Nao muda
         * comportamento: so literais primitivos entram, e `const` nao troca de
         * valor.
         */
        optimization: { inlineConst: { mode: 'all' } },
        // Agrupa modulos que a Home ja baixa; reduz o custo de varios chunks
        // sem puxar telas ou SDKs para a entrada nem mudar os limites.
        //
        // 02/10/2026 (reparo do orcamento da Home, achado m16): as regras do
        // FECHAMENTO que o App importa estaticamente — e que por isso nao podem
        // virar `import()`: `checkout-rules`/`checkout-failure` sao arquivos
        // congelados do trilho de pagamento, com a origem do import conferida —
        // e a captura da mesa no boot (`table-tab-proof`/`table-context`/
        // `table-navigation`) saem da entrada para este pedaco ja pre-carregado,
        // junto da cotacao e do cupom (`quote-session`, `coupon*`,
        // `public-capabilities`). O que so a mesa usa depois do boot
        // (`table-lifecycle`) virou `import()` de verdade no App.
        ...(document === 'store' ? { output: { minify: true, codeSplitting: { groups: [
          // 17/10/2026: textos e ajudantes puros das mesmas familias lazy
          // compartilham o historico Brotli e os imports. Nenhuma chamada de
          // API e disparada no import. As telas e o formulario de cartao
          // continuam separados; Home importa somente core/runtime.
          // Medida normalizada: loja 212.009 -> 209.568 B, entrada
          // 92.213 -> 91.689 B. Os limites versionados permanecem iguais.
          { name: 'store-secondary-text', includeDependenciesRecursively: false, test: /[\\/]src[\\/]strings-(?:order|account|checkout|coupons|orders|table|fiscal)\.ts$/ },
          { name: 'store-core', test: /[\\/]src[\\/](?:api(?:-customer)?|strings(?:-app)?|format|public-response-schemas)\.ts$|[\\/]state[\\/](?:customer-context|table-order|table-tab-proof|table-context|table-navigation|public-order-transaction|checkout-rules|checkout-failure|quote-session|coupon|coupon-reason|public-capabilities|turnstile|online-payment)\.ts$|[\\/]node_modules[\\/]react[\\/]|[\\/]menu[\\/]react-(?:jsx-runtime-)?direct\.mjs$/ },
          /*
           * PEDACOS-AJUDANTE JUNTOS (onda R4, 03/10/2026). O Rolldown extrai
           * cada modulo que duas telas lazy dividem num pedaco proprio, e cada
           * pedaco paga o mesmo pedagio: cabecalho Brotli sem historico, a
           * linha de `import`/`export` entre pedacos e uma entrada a mais no
           * `__vite__mapDeps` de quem o pre-carrega. Os tres grupos abaixo
           * juntam ajudantes que as MESMAS telas carregam juntos (cabecalho e
           * frescor do pedido: Pix, acompanhamento e avaliacao; dicionario e
           * rascunho do catalogo: produto, montador, sacola e conta; perfil e
           * sessao do dispositivo e a copia de texto). Medido: -467 B no total.
           *
           * `includeDependenciesRecursively: false` E A REGRA, nao detalhe:
           * com o padrao (`true`) o grupo arrasta as DEPENDENCIAS dos modulos
           * capturados — inclusive o que a entrada usa — e a Home passa a
           * importar estaticamente o grupo (medido na R4: o `CardPaymentForm`
           * sumia dentro de um grupo e a entrada pre-carregava a carteira).
           * Assim so os modulos nomeados mudam de pedaco; nenhum deles roda
           * codigo no carregamento, entao a ordem de execucao nao muda. O
           * `performance-budget.test.mjs` continua exigindo cada TELA no seu
           * pedaco proprio, e a entrada so importa `store-core` e o runtime.
           */
          { name: 'OrderHeader', includeDependenciesRecursively: false, test: /[\\/]src[\\/](?:components[\\/](?:OrderHeader|OrderFreshness|OrderFiscalReceipt)\.tsx|state[\\/](?:order-presentation|review-draft)\.ts|api-(?:review|fiscal)\.ts)$/ },
          { name: 'catalog-shared', includeDependenciesRecursively: false, test: /[\\/]src[\\/](?:strings-catalog|state[\\/]catalog-draft)\.ts$|[\\/]src[\\/]components[\\/](?:OrderPanel|CouponRefusalNotice)\.tsx$|[\\/]src[\\/]api-catalog\.ts$|[\\/]src[\\/]state[\\/](?:catalog-footer|public-coupons)\.ts$/ },
          { name: 'device-shared', includeDependenciesRecursively: false, test: /[\\/]src[\\/](?:state[\\/](?:device-profile|device-session|copy-text)|api-wallet)\.ts$/ },
          /*
           * A MESA DEPOIS DO BOOT, num pedaco so (correcoes da R4, 03/10/2026):
           * `api-order-context` (resolver a mesa, cotar e enviar o pedido dela)
           * e `table-lifecycle` (recibo e nova tentativa) so carregam no
           * caminho da mesa, sempre por `import()` do App, e o segundo importa
           * o primeiro. Dois pedacos pagavam dois pedagios; juntos, um so. A
           * entrada continua sem import estatico de nenhum dos dois (teste
           * "a entrada importa estaticamente so o store-core e o runtime").
           */
          { name: 'table-lifecycle', includeDependenciesRecursively: false, test: /[\\/]src[\\/](?:api-order-context|state[\\/]table-lifecycle)\.ts$/ },
        ] } } } : {}),
        ...(document === 'courier'
          ? {
              input: {
                courier: fileURLToPath(
                  new URL(`./${COURIER_DOCUMENT}`, import.meta.url),
                ),
              },
              /*
               * A MESMA SEGUNDA PASSADA DA LOJA (10/10/2026): o Terser e
               * depois a minificacao Oxc do Rolldown, como no ramo `store`
               * acima. O portal so tinha o Terser. Medido no build hermetico:
               * -230 B Brotli no portal (que entra no teto TOTAL da loja),
               * sem opcao unsafe e sem propriedade renomeada; os percursos
               * do portal seguem provados por `check-courier-browser-quality`.
               */
              output: { minify: true },
            }
          : {}),
      },
      /*
       * CSS DIVIDIDO POR CHUNK (PERF-003, auditoria de 02/09/2026).
       *
       * `false` juntava TODA folha num arquivo unico e render-blocking. Hoje o
       * efeito imediato e nenhum — as oito folhas da loja sao importadas pelo
       * `main.tsx`, entao todas pertencem ao grafo da ENTRADA e saem no mesmo
       * arquivo de qualquer jeito. O que muda e o futuro: com `false`, uma
       * folha importada de dentro de uma tela lazy (checkout, endereco,
       * confirmacao) voltava calada para o caminho critico do primeiro
       * render; com `true`, ela viaja com o chunk dela.
       *
       * O passo que de fato tira ~40 KB do caminho critico — mover
       * `shop-checkout.css` para dentro do `CheckoutScreen` — depende de a
       * cascata das folhas da loja deixar de ser por ORDEM DE IMPORT (hoje
       * `shop-paridade.css` vence `shop-checkout.css` so por vir depois no
       * `main.tsx`) e passar a ser explicita por `@layer`. Enquanto for por
       * ordem, carregar a folha tarde inverte quem vence — e inverter cascata
       * sem `@layer` e trocar 40 KB por regressao visual no checkout.
       */
      cssCodeSplit: true,
      // Ate o Vite 7, `commonjsOptions.include` precisava citar o pacote do
      // workspace (`packages/money-core`, CommonJS, link fora de node_modules)
      // para o plugin do Rollup
      // visita-lo; no Vite 8 o Rolldown converte CommonJS em qualquer caminho
      // e `build.commonjsOptions` virou no-op — por isso saiu daqui. O dev
      // continua a depender do `optimizeDeps.include` abaixo.
      //
      // Chunks: a entrada, uma parte por tela lazy (endereco, checkout,
      // cartao, confirmacao) e, desde o Vite 8, o `jsx-runtime` que a entrada
      // e as telas compartilham (14 kB, 5 kB gzip, pre-carregado por
      // `modulepreload` no HTML). `codeSplitting: false` devolveria um chunk
      // so, mas embutindo as telas lazy na entrada — pior para quem so quer
      // ver o preco. O portao de navegador da loja mede o LCP desta forma.
    },
    // So para o DEV (o bundle ja resolve o CommonJS): o vite serve dependencia
    // linkada como fonte, sem interop de CJS — sem este include, todo import
    // nomeado do money-core morre no navegador com "does not provide an
    // export" antes do primeiro render.
    optimizeDeps: {
      include: ['@restaurant-os/money-core'],
    },
    server: {
      port: 5176,
      proxy: {
        '/api': { target: 'http://127.0.0.1:3333', changeOrigin: true },
      },
    },
  };
  });
}

export default menuViteConfig('store');
