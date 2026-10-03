#!/usr/bin/env node
/**
 * Servidor estatico do STOREFRONT PUBLICO em producao.
 *
 * Mesmo desenho do servidor do admin (apps/web/serve.mjs), pelo mesmo motivo e
 * com uma diferenca importante.
 *
 * O MOTIVO: "frame-ancestors" NAO funciona em <meta> por especificacao. A CSP
 * injetada no build (vite.config.ts) declara a diretiva e o navegador a IGNORA
 * — o proprio console avisa isso em voz alta. Sem cabecalho HTTP, esta pagina
 * podia ser embutida num iframe de terceiro e sobreposta para induzir o cliente
 * a confirmar um pedido que ele nao montou.
 *
 * Os recursos publicos usam "Cross-Origin-Resource-Policy: cross-origin";
 * a sessao do cliente usa apenas as rotas de autenticacao first-party.
 * A pagina PRECISA ser
 * referenciavel de fora, porque o link circula em WhatsApp e Instagram, que
 * buscam a previa. E "Referrer-Policy" e "origin-when-cross-origin": o caminho
 * completo do pedido — que carrega slug e, no acompanhamento, o token — nunca
 * vaza para terceiros; so a origem sai.
 *
 * ESTE BLOCO DIZIA OUTRA COISA ATE 29/08/2026, e a frase era falsa em dois
 * niveis. Ela justificava o afrouxamento (o admin usa "no-referrer") dizendo
 * que "o restaurante consegue ver que o trafego veio do Instagram" — e (1)
 * ninguem nunca leu origem nenhuma: nao havia leitura de `Referer` em lugar
 * algum do sistema, nem coluna para guardar, nem linha na tela do dono; e (2)
 * o cabecalho nao entregaria isso nem se alguem lesse, porque
 * "Referrer-Policy" governa o referer que ESTA pagina manda para FORA, e nao o
 * "Referer" que o Instagram manda para CA.
 *
 * A promessa foi cumprida em outro lugar, que e o unico onde ela cabe: o
 * navegador do cliente le o proprio `document.referrer`, classifica em UMA de
 * seis palavras (`src/telemetry.ts`, `trafficOriginOf`) e manda so a palavra
 * junto com a leitura do cabecalho da loja — a mesma requisicao em que o
 * servidor ja conta a visita. A URL de referencia, que pode carregar o termo
 * buscado ou o id do post, nunca sai do aparelho.
 *
 * O valor deste cabecalho fica como esta: ele continua sendo a metade de
 * PRIVACIDADE da decisao, que e verdadeira e util por si — e agora e a unica
 * coisa que ele afirma.
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { createAssetEncoder } from './serve-assets.mjs';
import { createCustomerSessionProxy } from './customer-session-proxy.mjs';

const DIST = resolve(process.cwd(), process.env.SPA_DIR ?? 'dist');
const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';
const VERSION_MANIFEST_PATH = '/version.json';
const VERSION_ALIAS_PATH = '/version';
const EXPECTED_SERVICE = 'restaurant-os-menu';
const VERSION_MANIFEST_KEYS = [
  'builtAt',
  'commit',
  'configFingerprint',
  'service',
];
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{16}$/;

/**
 * IDENTIDADE DE COMPARTILHAMENTO, INJETADA POR SLUG.
 *
 * O `index.html` era o mesmo byte a byte para toda loja: `<title>Peça
 * online</title>`, `theme-color` fixo, nenhum `og:image`, nenhum favicon. O
 * link e feito para circular no WhatsApp e no Instagram — e circulava como um
 * card branco sem nome de restaurante. O titulo so era corrigido depois que o
 * JS rodava, o que nenhum robo de previa espera.
 *
 * ISTO NAO E SSR. O app continua sendo o mesmo bundle estatico; o que muda sao
 * as meta tags do `<head>` e uma ficha JSON-LD para o buscador. Nada do
 * cardapio, do preco ou do estado da loja entra no HTML: essas coisas mudam
 * durante o servico e um HTML cacheado com elas mentiria.
 *
 * SEM `STOREFRONT_API_URL` a injecao nao acontece e a pagina fica como era —
 * que e o caso do `vite preview` e de qualquer ambiente sem API ao lado.
 */
const STOREFRONT_API = (
  process.env.STOREFRONT_API_URL ??
  process.env.VITE_API_URL ??
  ''
)
  .trim()
  .replace(/\/+$/, '');

/**
 * Origem publica desta loja, para `og:url`, `canonical` e o JSON-LD.
 *
 * SO POR VARIAVEL: derivar do cabecalho `Host` deixaria um terceiro escolher a
 * URL canonica que aparece na previa do link.
 *
 * E VALIDADA NO BOOT, nao no primeiro compartilhamento. Um valor torto
 * (`pedir.mawall.com.br` sem esquema, `https://pedir.mawall.com.br/pedir` com
 * caminho, um `http://` que o navegador marca como inseguro) nao quebra nada
 * visivel: a pagina abre, o cliente pede, e o unico prejudicado e o card do
 * link — que ninguem confere a partir do proprio celular. Falhar no boot segue
 * o criterio que este servidor ja aplica no `/healthz`, que responde 503 quando
 * o manifesto e ilegivel em vez de fingir: o container morre, o healthcheck
 * barra a troca e o deploy anterior continua no ar com a origem que funcionava.
 */
export const PUBLIC_ORIGIN_VARIABLE = 'STOREFRONT_PUBLIC_ORIGIN';

/**
 * @param {string | null | undefined} raw
 * @returns {string} a origem normalizada, ou `''` quando nao foi declarada.
 * @throws {Error} `STOREFRONT_PUBLIC_ORIGIN_INVALID:<motivo>`
 */
export function resolvePublicOrigin(raw) {
  const declared = String(raw ?? '')
    .trim()
    .replace(/\/+$/, '');
  // Ausente continua sendo um estado LEGITIMO — `vite preview` e qualquer
  // ambiente sem dominio proprio servem canonical relativo, como sempre.
  if (!declared) return '';

  const invalid = (reason) =>
    new Error(`${PUBLIC_ORIGIN_VARIABLE}_INVALID:${reason}`);

  let url;
  try {
    url = new URL(declared);
  } catch {
    throw invalid('not_a_url');
  }

  // `http://localhost` existe para o desenvolvimento. Qualquer outro `http://`
  // publica como oficial uma URL que o navegador marca como nao segura e que a
  // propria loja nao atende — o servico so responde por TLS.
  const isLoopback =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback)) {
    throw invalid('scheme_must_be_https');
  }
  if (url.username || url.password) throw invalid('credentials_not_allowed');
  // Caminho, consulta e fragmento aqui sairiam concatenados no canonical
  // (`https://host/loja/pedir/<slug>`): uma URL que nao existe, declarada como
  // a versao oficial da pagina. E o tipo de erro que o buscador obedece.
  if (url.pathname !== '/') throw invalid('path_not_allowed');
  if (url.search) throw invalid('query_not_allowed');
  if (url.hash) throw invalid('fragment_not_allowed');

  // `url.origin` normaliza o que o dono digitou: maiuscula no host e porta
  // padrao explicita produziriam uma origem diferente da real em cada tag.
  return url.origin;
}

function bootPublicOrigin() {
  try {
    return resolvePublicOrigin(process.env[PUBLIC_ORIGIN_VARIABLE]);
  } catch (error) {
    // O valor NAO e ecoado de proposito: ele pode ter chegado com credencial
    // embutida, e o log de deploy e legivel por quem tem acesso ao projeto.
    console.error(
      JSON.stringify({
        event: 'spa.config.invalid',
        variable: PUBLIC_ORIGIN_VARIABLE,
        reason: String(error.message).split(':').pop(),
        expected: 'https://<host> — sem caminho, sem consulta, sem fragmento',
      }),
    );
    throw error;
  }
}

const PUBLIC_ORIGIN = bootPublicOrigin();

/** Mesmo formato de slug que o app e o servidor reconhecem. */
const STORE_PATH = /^\/pedir\/([a-z0-9][a-z0-9-]{1,48}[a-z0-9])(?:\/|$)/;
const TRACKING_PATH =
  /^\/pedir\/([a-z0-9][a-z0-9-]{1,48}[a-z0-9])\/p\/[^/]+\/?$/;

/**
 * O PORTAL DO MOTOBOY — `/pedir/e/<token>`, outro documento no mesmo servidor.
 *
 * O caminho nao colide com loja nenhuma: um slug tem no minimo tres
 * caracteres (`STORE_PATH`, e a mesma regra em `src/state/steps.ts`), entao
 * `e` nunca e uma loja. O token e opaco, `[A-Za-z0-9_-]` de 16 a 128 — o
 * mesmo formato do token de acompanhamento — e preserva a caixa: e a
 * credencial do entregador, e ela viaja SO no caminho.
 *
 * O documento e `courier.html`, construido por `vite.courier.config.ts` ao
 * lado do `index.html` da loja. Ele NAO e alcancavel pelo proprio nome: um
 * `GET /courier.html` responde 404, porque a unica URL do portal e a que
 * carrega o token, e um documento solto com o titulo do portal nao tem nada
 * a mostrar nem motivo para existir num indice.
 */
export const COURIER_PATH = /^\/pedir\/e\/([A-Za-z0-9_-]{16,128})\/?$/;
const COURIER_DOCUMENT = 'courier.html';

/**
 * Os cabecalhos do portal — os mesmos do comprovante com token, mais o que a
 * rota exige por carregar credencial E dado de cliente:
 *
 *   Cache-Control: no-store ...... o HTML nao fica em cache nenhum (ja e a
 *                                  regra de todo `.html`, repetida aqui para
 *                                  a rota nao depender da extensao do arquivo);
 *   X-Robots-Tag: noindex ........ o mesmo que a meta do documento diz;
 *   Referrer-Policy: no-referrer . o caminho com o token nunca sai daqui;
 *   Permissions-Policy ........... geolocalizacao liberada na propria origem
 *                                  — e o "Compartilhar minha posicao" do
 *                                  entregador. A origem inteira ja a libera
 *                                  (`SECURITY_HEADERS`: o cliente marca o
 *                                  pino da entrega com ela); a rota declara
 *                                  a sua explicitamente para nao herdar por
 *                                  acidente uma mudanca da politica da loja.
 *
 * Sem `Link: canonical`: nao ha pagina publica equivalente para apontar, e um
 * canonical para a loja diria ao robo que o portal e uma copia do cardapio.
 */
export function courierHeaders(pathname) {
  if (!COURIER_PATH.test(pathname)) return {};
  return {
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy':
      'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)',
  };
}

/**
 * A URL canonica de uma loja, num lugar so.
 *
 * TRES caminhos a produzem — a injecao de identidade, o endurecimento do
 * comprovante e o cabecalho `Link` — e os tres precisam concordar byte a byte:
 * dois canonicals diferentes para a mesma pagina devolvem ao robo a escolha que
 * o canonical existe para tirar dele.
 *
 * O prefixo `/pedir/` e literal e permanece: ele esta impresso em QR code.
 */
export function storeCanonicalUrl(slug, publicOrigin = PUBLIC_ORIGIN) {
  return `${publicOrigin}/pedir/${slug}`;
}

/**
 * Cache CURTO da consulta por slug.
 *
 * Sem ele, cada abertura da loja viraria uma chamada a API — e a rota publica
 * tem teto de 120/min POR IP, sendo que aqui o IP e um so para todos os
 * visitantes. Um minuto e o suficiente para uma rajada de compartilhamento e
 * curto o bastante para o dono ver a troca de logo no mesmo expediente.
 *
 * A ausencia tambem e cacheada, por menos tempo: sem isso, uma varredura de
 * slugs inventados geraria uma chamada por requisicao.
 */
const META_TTL_MS = 60_000;
const MISS_TTL_MS = 15_000;
const META_MAX_ENTRIES = 200;
const metaCache = new Map();

/**
 * Quando a API responde 429, a injecao PARA por um tempo.
 *
 * O teto e por IP e este processo e um IP so: insistir durante um pico
 * transformaria "a previa do link ficou generica" em "a API recusa tambem o
 * cardapio". A pagina sem meta tag abre igual; a pagina sem cardapio nao.
 */
let injectionPausedUntil = 0;

function cacheStore(slug, value, ttl) {
  // Politica de despejo simples de proposito: sao dezenas de lojas, nao
  // milhoes de chaves. Um LRU aqui seria mais codigo do que memoria economizada.
  if (metaCache.size >= META_MAX_ENTRIES) metaCache.clear();
  metaCache.set(slug, { value, until: Date.now() + ttl });
  return value;
}

/**
 * Le o cabecalho publico da loja. Devolve `null` para QUALQUER desfecho que nao
 * seja um 200 com corpo utilizavel — slug inexistente, loja despublicada, API
 * fora do ar ou lenta demais. Um so caminho de saida de proposito: e o que
 * impede este servidor de virar um oraculo de existencia de slug.
 */
export async function fetchStorefront(slug, fetcher = fetch) {
  if (!STOREFRONT_API) return null;
  const cached = metaCache.get(slug);
  if (cached && cached.until > Date.now()) return cached.value;
  if (Date.now() < injectionPausedUntil) return null;

  try {
    const response = await fetcher(
      `${STOREFRONT_API}/public/v1/s/${encodeURIComponent(slug)}`,
      {
        headers: { accept: 'application/json' },
        // Teto curto: a previa do link nao vale segurar a pagina de quem esta com
        // fome. Estourou, serve o HTML padrao.
        signal: AbortSignal.timeout(1_200),
      },
    );
    if (response.status === 429) {
      injectionPausedUntil = Date.now() + 60_000;
      return null;
    }
    if (!response.ok) return cacheStore(slug, null, MISS_TTL_MS);
    const body = await response.json();
    if (!body || typeof body !== 'object' || typeof body.name !== 'string') {
      return cacheStore(slug, null, MISS_TTL_MS);
    }
    return cacheStore(slug, body, META_TTL_MS);
  } catch {
    // Nao cacheia falha de rede: a API pode voltar em segundos, e congelar a
    // loja sem identidade por um minuto por causa de um soluco seria pior.
    return null;
  }
}

/**
 * O CARDAPIO PARA O BUSCADOR — a segunda leitura por slug, e a unica que existe
 * so para o robo.
 *
 * O PROBLEMA MEDIDO: o cardapio nao existia no HTML. Quem procura "marguerita
 * em Sorocaba" nunca encontrava a loja, porque o unico lugar onde os pratos
 * aparecem e depois de o JS rodar e buscar `/menu` — e o robo que indexa a
 * pagina de um restaurante pequeno raramente espera por isso. A ficha JSON-LD
 * ja publicava nome, telefone e endereco; faltava a comida, que e a coisa pela
 * qual a pessoa procura.
 *
 * FALHA ABERTA, SEMPRE. Qualquer desfecho que nao seja 200 com corpo utilizavel
 * devolve `null`, e `null` significa "ficha sem cardapio" — nunca uma pagina
 * quebrada e nunca uma espera. O cardapio e um ENFEITE de indexacao: derrubar a
 * loja de quem esta com fome para enriquecer um dado de busca seria a troca mais
 * cara possivel.
 *
 * Cache proprio com o MESMO TTL do cabecalho: as duas leituras envelhecem
 * juntas, e um cardapio de um minuto atras ao lado de um nome de agora seria
 * duas verdades com idades diferentes na mesma ficha. O 429 tambem para esta
 * leitura pelo `injectionPausedUntil` compartilhado — o teto e por IP e este
 * processo e um IP so para todos os visitantes.
 */
const menuCache = new Map();

function cacheMenu(slug, value, ttl) {
  if (menuCache.size >= META_MAX_ENTRIES) menuCache.clear();
  menuCache.set(slug, { value, until: Date.now() + ttl });
  return value;
}

export async function fetchStoreMenu(slug, fetcher = fetch) {
  if (!STOREFRONT_API) return null;
  const cached = menuCache.get(slug);
  if (cached && cached.until > Date.now()) return cached.value;
  if (Date.now() < injectionPausedUntil) return null;

  try {
    const response = await fetcher(
      `${STOREFRONT_API}/public/v1/s/${encodeURIComponent(slug)}/menu`,
      {
        headers: { accept: 'application/json' },
        // O MESMO teto curto do cabecalho: a ficha do buscador nao vale segurar
        // a pagina de quem esta com fome. Estourou, a ficha sai sem cardapio.
        signal: AbortSignal.timeout(1_200),
      },
    );
    if (response.status === 429) {
      injectionPausedUntil = Date.now() + 60_000;
      return null;
    }
    if (!response.ok) return cacheMenu(slug, null, MISS_TTL_MS);
    const body = await response.json();
    if (!body || !Array.isArray(body.categories)) {
      return cacheMenu(slug, null, MISS_TTL_MS);
    }
    return cacheMenu(slug, body, META_TTL_MS);
  } catch {
    // Nao cacheia falha de rede, pelo mesmo motivo do cabecalho.
    return null;
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Só `https:` e `data:` viajam para o `<head>`: a CSP da página já é essa. */
function safeUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048)
    return null;
  return /^https:\/\/[^\s"'<>]+$/.test(value) ? value : null;
}

function initialsOf(name) {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

/**
 * Favicon derivado do que a loja JA tem.
 *
 * Nao existe upload em lugar nenhum do sistema, entao um campo de icone seria
 * um campo que ninguem consegue preencher. As iniciais sobre o accent da filial
 * dao um icone estavel e distinto na aba do navegador — o mesmo fallback que a
 * propria loja usa quando nao ha logo. `data:` ja e permitido em `img-src`.
 */
function faviconFor(store) {
  const accent = /^#[0-9a-fA-F]{6}$/.test(store.accentColor ?? '')
    ? store.accentColor
    : '#c63817';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">` +
    `<rect width="64" height="64" rx="14" fill="${accent}"/>` +
    `<text x="32" y="43" font-family="system-ui,sans-serif" font-size="30" font-weight="700" ` +
    `text-anchor="middle" fill="#ffffff">${escapeHtml(initialsOf(store.name))}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Texto do dono que viaja para fora: sem espaço morto e com teto de tamanho. */
function trimmedText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? text.slice(0, max) : null;
}

/**
 * JSON dentro de `<script>` é TEXTO CRU, não markup: o navegador não decodifica
 * entidade nenhuma aqui, então `escapeHtml` corromperia o documento em vez de
 * protegê-lo. O que encerra o elemento é a sequência `</script` no fluxo de
 * bytes — e o nome do restaurante é texto que o dono digita.
 *
 * Trocar `<` pelo escape unicode do JSON (válido em qualquer parser, e que volta
 * a ser `<` na leitura) torna essa saída impossível: não existe nome de loja que
 * consiga fechar o elemento e abrir outro. `>` e `&` vão junto pelo mesmo preço.
 */
const JSON_LD_ESCAPES = Object.freeze({
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
});

export function jsonLdScript(payload) {
  const json = JSON.stringify(payload).replace(
    /[<>&]/g,
    (character) => JSON_LD_ESCAPES[character],
  );
  return `<script type="application/ld+json">${json}</script>`;
}

/**
 * DADO ESTRUTURADO DA LOJA — o mesmo que já está no `<head>`, em forma de ficha.
 *
 * O card do WhatsApp lê `og:*`; o buscador lê isto. Sem a ficha, o restaurante
 * aparece na busca como "uma página", e não como um restaurante com telefone,
 * endereço e link para pedir — que é a diferença entre ser encontrado por nome e
 * ser encontrado por "pizzaria perto de mim".
 *
 * SÓ CAMPOS QUE A API JÁ DEVOLVE. Nada é inferido: sem `servesCuisine`, sem
 * `priceRange`, sem `openingHours` — os dois primeiros não existem no payload e
 * o terceiro muda durante o serviço, e este HTML fica cacheado por 60s. Dado
 * estruturado que mente é pior que dado estruturado ausente: o buscador exibe a
 * mentira com a cara do restaurante.
 *
 * Vai no MESMO `tags` da injeção de identidade, e não num segundo caminho: o
 * contrato deste servidor é que slug desconhecido devolva o HTML byte a byte
 * igual ao de fábrica. Um bloco que aparecesse por outra porta transformaria a
 * página em oráculo de existência de slug.
 *
 * `<script type="application/ld+json">` é DATA BLOCK, não script executável: o
 * HTML abandona a preparação do elemento ao ver um `type` que não é JavaScript,
 * antes de a CSP ser consultada. Por isso ele convive com o `script-src 'self'`
 * do build (`vite.config.ts`) sem `'unsafe-inline'` e sem violação no console.
 */
/**
 * Tetos do cardapio que viaja no `<head>`.
 *
 * A ficha e HTML servido a cada visita, e um cardapio de trezentos itens viraria
 * dezenas de KB antes de o primeiro byte da pagina sair. Os tetos escolhem o
 * COMECO de cada lista de proposito: a ordem do payload ja e a da vitrine (as
 * secoes em destaque primeiro), entao cortar o fim corta o que a propria loja
 * considera menos importante.
 */
const JSON_LD_MAX_SECTIONS = 20;
const JSON_LD_MAX_ITEMS_PER_SECTION = 40;
const JSON_LD_MAX_ITEMS_TOTAL = 150;
const JSON_LD_ITEM_NAME_MAX = 120;
const JSON_LD_ITEM_DESCRIPTION_MAX = 300;

/**
 * O CARDAPIO COMO FICHA — `hasMenu` / `hasMenuSection` / `hasMenuItem`.
 *
 * POR QUE ELE ENTRA, depois de o cabecalho deste arquivo ter dito que nada do
 * cardapio entraria: aquela frase protegia contra dado que MUDA durante o
 * servico, e ela continua valendo inteira. O que muda durante o servico e o
 * PRECO e a DISPONIBILIDADE — e nenhum dos dois viaja aqui. O que viaja e a
 * estrutura: quais secoes a loja tem e quais pratos moram nelas, que e
 * exatamente o que faz "marguerita" encontrar a pizzaria e nao muda entre o
 * almoco e o jantar.
 *
 * O QUE FICA DE FORA, E POR QUE — a regra e a mesma de `openingHours`:
 *
 *   - PRECO (`offers`/`price`). Este HTML fica cacheado por 60s e o buscador o
 *     guarda por muito mais. Preco em dado estruturado aparece no resultado da
 *     busca, e preco errado anunciado como se fosse da casa e problema de CDC,
 *     nao de SEO. O cliente ve o preco de verdade no cardapio, que e buscado
 *     fresco a cada abertura;
 *   - DISPONIBILIDADE. "Esgotado" e o estado mais volatil que existe aqui:
 *     publica-lo seria a mentira mais rapida da ficha. O item continua listado
 *     porque a loja continua servindo aquele prato — a pergunta que o robo faz
 *     e "este restaurante tem marguerita?", nao "tem agora?";
 *   - IDS internos, popularidade e complementos: nada disso ajuda quem procura,
 *     e a posicao no ranking entregaria a concorrente o que mais sai da loja.
 *
 * `null` quando nao ha nada honesto a dizer — cardapio ausente, vazio, ou sem
 * um unico item nomeado. O modo de falhar deste arquivo continua sendo "some".
 */
export function menuJsonLd(menu) {
  if (!menu || !Array.isArray(menu.categories)) return null;

  const sections = [];
  let total = 0;
  for (const category of menu.categories) {
    if (sections.length >= JSON_LD_MAX_SECTIONS) break;
    if (total >= JSON_LD_MAX_ITEMS_TOTAL) break;
    if (!category || typeof category.name !== 'string') continue;
    const name = trimmedText(category.name, JSON_LD_ITEM_NAME_MAX);
    if (!name || !Array.isArray(category.items)) continue;

    const items = [];
    for (const item of category.items) {
      if (items.length >= JSON_LD_MAX_ITEMS_PER_SECTION) break;
      if (total >= JSON_LD_MAX_ITEMS_TOTAL) break;
      if (!item || typeof item.name !== 'string') continue;
      const itemName = trimmedText(item.name, JSON_LD_ITEM_NAME_MAX);
      if (!itemName) continue;
      /** @type {Record<string, unknown>} */
      const entry = { '@type': 'MenuItem', name: itemName };
      const itemDescription = trimmedText(
        item.description,
        JSON_LD_ITEM_DESCRIPTION_MAX,
      );
      // Campo ausente e OMITIDO, nunca `null` — a mesma regra do cabecalho da
      // loja: `"description": null` afirma que o prato nao tem descricao.
      if (itemDescription) entry.description = itemDescription;
      items.push(entry);
      total += 1;
    }

    // Secao vazia nao entra: uma `hasMenuSection` sem `hasMenuItem` diz ao robo
    // que a loja tem uma secao sem comida nenhuma.
    if (items.length > 0) {
      sections.push({
        '@type': 'MenuSection',
        name,
        hasMenuItem: items,
      });
    }
  }

  if (sections.length === 0) return null;
  return { '@type': 'Menu', hasMenuSection: sections };
}

export function storefrontJsonLd(
  store,
  { description, image, canonicalUrl, menu = null },
) {
  if (!store || typeof store.name !== 'string') return null;

  const phone = trimmedText(store.contactPhone, 40);
  const address = trimmedText(store.addressLabel, 200);
  const currency = trimmedText(store.currency, 8);

  /** @type {Record<string, unknown>} */
  const payload = {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name: store.name,
  };
  // Campo ausente é OMITIDO, nunca `null`: um `"telephone": null` na ficha é
  // uma afirmação de que a loja não tem telefone, e não um silêncio.
  if (description) payload.description = description;
  if (canonicalUrl) payload.url = canonicalUrl;
  if (image) payload.image = image;
  if (phone) payload.telephone = phone;
  if (address) {
    // `addressLabel` é uma linha só, escrita à mão pelo dono. Ela entra como
    // `streetAddress` — que é o que ela é — e os campos que não temos ficam de
    // fora, em vez de serem adivinhados a partir da string.
    payload.address = { '@type': 'PostalAddress', streetAddress: address };
  }
  if (/^[A-Za-z]{3}$/.test(currency ?? '')) {
    payload.currenciesAccepted = currency.toUpperCase();
  }
  // O cardapio POR ULTIMO: e o bloco mais longo da ficha, e nenhum campo acima
  // depende dele. Ausente e o caso normal quando a leitura do menu falhou —
  // a ficha continua valida sem ele, so menos encontravel.
  const cardapio = menuJsonLd(menu);
  if (cardapio) payload.hasMenu = cardapio;

  return jsonLdScript(payload);
}

/**
 * Troca a marca de injeção e o `<title>` pela identidade da loja.
 *
 * Pura e exportada: é a única parte disto que tem regra de verdade (escape,
 * campos ausentes, ordem do `theme-color`), e regra sem teste dentro de um
 * handler de HTTP é regra que ninguém mede.
 *
 * `coverUrl` e `description` são LIDOS quando existem e ignorados quando não —
 * o payload público os ganhou numa frente paralela, e uma API mais antiga no ar
 * não pode deixar a loja sem identidade nenhuma.
 */
export function injectStorefrontMeta(
  html,
  store,
  canonicalUrl = null,
  menu = null,
) {
  if (!store || typeof store.name !== 'string') return html;

  const title = `${store.name} · Peça online`;
  const image = safeUrl(store.coverUrl) ?? safeUrl(store.logoUrl);
  const description =
    typeof store.description === 'string' && store.description.trim()
      ? store.description.trim().slice(0, 200)
      : `Peça online no ${store.name}.`;
  const accent = /^#[0-9a-fA-F]{6}$/.test(store.accentColor ?? '')
    ? store.accentColor
    : null;

  const tags = [
    `<meta property="og:type" content="restaurant.menu" />`,
    `<meta property="og:site_name" content="${escapeHtml(store.name)}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    `<link rel="icon" href="${escapeHtml(faviconFor(store))}" />`,
  ];
  if (image) {
    tags.push(`<meta property="og:image" content="${escapeHtml(image)}" />`);
    // `summary_large_image` só quando HÁ imagem: sem ela o card fica com um
    // retângulo vazio, que é pior que o card compacto de texto.
    tags.push(`<meta name="twitter:card" content="summary_large_image" />`);
  } else {
    tags.push(`<meta name="twitter:card" content="summary" />`);
  }
  if (canonicalUrl) {
    tags.push(
      `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`,
      `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
    );
  }
  if (accent) {
    // Sem `media`: casa nos dois esquemas e, por vir ANTES dos dois padrão,
    // vence os dois. A barra do navegador passa a ser a cor do restaurante.
    tags.push(`<meta name="theme-color" content="${escapeHtml(accent)}" />`);
  }
  // Por último: a ficha do buscador é o bloco mais longo e nenhuma outra tag
  // depende da posição dela. As meta tags continuam no topo do `<head>`, que é
  // até onde vários robôs de prévia leem antes de desistir.
  const ficha = storefrontJsonLd(store, {
    description,
    image,
    canonicalUrl,
    menu,
  });
  // A guarda é a mesma que abre esta função, então hoje `ficha` nunca é nula.
  // Ela existe para que uma condição NOVA lá dentro não escreva `null` no
  // `<head>` — o modo de falhar deste arquivo é sempre "some", nunca "mente".
  if (ficha) tags.push(ficha);

  return (
    html
      .replace('<!--STOREFRONT-META-->', tags.join('\n    '))
      // Um segundo `<title>` é ignorado pelo navegador — o primeiro vence. Por
      // isso o título é SUBSTITUÍDO em vez de acrescentado junto das meta tags.
      .replace(
        /<title>[\s\S]*?<\/title>/,
        `<title>${escapeHtml(title)}</title>`,
      )
  );
}

/**
 * O HTML que sai para este caminho.
 *
 * Slug desconhecido devolve o HTML PADRÃO, e não um erro: a rota pública da API
 * responde 404 uniforme para slug inexistente e para loja despublicada, e este
 * servidor não pode ser o lugar onde a diferença vaza. Quem abre um link morto
 * vê a mesma página de sempre, que diz "Este link não existe mais" depois de o
 * app perguntar ao servidor — exatamente como antes desta injeção existir.
 */
async function storefrontHtml(html, pathname) {
  const slug = STORE_PATH.exec(pathname.toLowerCase())?.[1];
  if (!slug) return html;
  /*
   * AS DUAS LEITURAS EM PARALELO, e nao em sequencia.
   *
   * Encadea-las somaria os dois tetos de 1,2s no caminho de quem esta com fome,
   * para enriquecer um dado que so o robo le. Em paralelo o pior caso continua
   * sendo 1,2s — o mesmo de antes de o cardapio entrar na ficha.
   *
   * O cardapio de um slug INEXISTENTE tambem e pedido, e isso e de proposito: a
   * alternativa (perguntar o menu so depois de saber que a loja existe) e a
   * versao sequencial. A ausencia e cacheada dos dois lados, entao uma varredura
   * de slugs inventados nao vira uma chamada por requisicao.
   */
  const [store, menu] = await Promise.all([
    fetchStorefront(slug),
    fetchStoreMenu(slug),
  ]);
  // A guarda continua sendo do CABECALHO, e so dele: sem loja o HTML sai byte a
  // byte igual ao de fabrica, com ou sem cardapio em maos. E o que impede este
  // servidor de virar um oraculo de existencia de slug.
  if (!store) return html;
  return injectStorefrontMeta(html, store, storeCanonicalUrl(slug), menu);
}

/**
 * O PERFIL DE DISPOSITIVO DO PROVEDOR — e como consegui-lo sem `'unsafe-inline'`.
 *
 * O PROBLEMA, MEDIDO AO VIVO. A primeira cobranca real desta loja voltou
 * `cc_rejected_high_risk`: o antifraude do Mercado Pago recusando, e nao o
 * banco emissor. Uma das entradas que mais pesam naquela decisao e o PERFIL DE
 * DISPOSITIVO — e a nossa cobranca nao mandava nenhum.
 *
 * POR QUE NAO BASTAVA LIGAR O QUE O SDK JA TEM. `MercadoPago.js` coleta o
 * perfil sozinho quando `advancedFraudPrevention` esta ligado, e nos o
 * DESLIGAMOS de proposito (ver `createCardSdk`): aquele caminho busca um widget
 * e o executa como `<script>` INLINE no `<head>` da loja. Permitir isso custaria
 * `'unsafe-inline'` em `script-src`, na tela que recebe cartao, e o conteudo e
 * dinamico — nem hash resolve.
 *
 * O QUE MUDA AQUI. O `security.js` e script EXTERNO e, lido do bundle servido
 * em producao, ele faz uma coisa decisiva:
 *
 *     a = document.currentScript && document.currentScript.nonce || ""
 *     "" != a && d.setAttribute("nonce", a)
 *
 * Ele PROPAGA o nonce da propria tag para o widget que injeta. Com um nonce por
 * requisicao, a loja recebe o mesmo dado antifraude e a politica continua sem
 * `'unsafe-inline'` — nenhum script injetado por terceiro executa, porque
 * nenhum terceiro sabe o nonce deste carregamento.
 *
 * NONCE POR REQUISICAO, E ISSO E O PONTO INTEIRO. Um valor fixo no HTML
 * construido seria `'unsafe-inline'` com cerimonia: qualquer injecao leria o
 * nonce do proprio DOM e o carimbaria em si mesma. So um valor novo, aleatorio
 * e imprevisivel a cada resposta separa "script que a loja mandou" de "script
 * que alguem enfiou".
 *
 * POR QUE AQUI E NAO NO BUILD. `index.html` e artefato estatico e igual para
 * todo mundo; nonce e propriedade da RESPOSTA. Este servidor ja reescreve o
 * HTML por requisicao (identidade da loja, endurecimento de tracking) antes de
 * comprimir — a maquina existe, e esta funcao entra na mesma esteira.
 *
 * SEM ESTE SERVIDOR, NADA DISSO ACONTECE, e o desfecho e o certo: o artefato
 * estatico continua sem a tag e sem nonce nenhum, entao um host que sirva
 * `dist/` cru entrega uma loja sem perfil de dispositivo — pior nota de risco,
 * nenhuma brecha.
 */
const DEVICE_PROFILE_ORIGIN = 'https://www.mercadopago.com';
// O script em si (`/v2/security.js` desta origem) e pedido pelo app: ver
// `DEVICE_SESSION_SCRIPT` em `src/state/device-session.ts`.

/** O `script-src` que o build grava, e que esta funcao substitui. */
const BUILT_SCRIPT_SRC = "script-src 'self' https://sdk.mercadopago.com";

/**
 * Costura o nonce na politica — e SO na politica, desde 02/10/2026.
 *
 * ATE 02/10 ESTA FUNCAO TAMBEM POS A TAG NO `<head>` DE TODA PAGINA, e o
 * `security.js` do provedor rodava na Home de quem so olhava o cardapio
 * (achado m5 da analise de 01/10): um script de terceiro, com o widget que ele
 * baixa, disputando a primeira tela com a foto do prato — para coletar um
 * perfil que so serve a quem paga com CARTAO. O provedor documenta a tag "no
 * seu checkout" (`view="checkout"` e o proprio nome do atributo); nada na
 * documentacao exige a coleta no site inteiro, e o SDK do cartao le o perfil na
 * hora de selar (`card-tokenization.ts`, `perfilDeDispositivo`), com a
 * ausencia tratada como legitima.
 *
 * AGORA a tag nasce no NAVEGADOR, quando o fechamento abre numa loja que
 * oferece cartao online (`src/state/device-session.ts`): o app le o nonce
 * DESTA resposta na propria politica (`'nonce-...'` do `script-src`) e cria o
 * `<script>` com ele — o `security.js` continua propagando o nonce para o
 * widget, e a politica e exatamente a mesma de antes, byte a byte. Nada de
 * `'unsafe-inline'`, nenhuma origem nova: so mudou QUANDO a tag aparece. Os
 * atributos da tag (abaixo) sao os mesmos, escritos agora pelo app.
 *
 * Devolve o HTML INTOCADO quando nao encontra o `script-src` esperado. Um build
 * cuja politica mudou de forma nao pode ganhar um nonce que nao planejou: sem
 * o nonce na politica o app simplesmente nao carrega o `security.js`, que e o
 * desfecho que nao piora nada (cobranca sem perfil, como sem este servidor).
 */
export function withDeviceProfile(html, nonce) {
  if (!html.includes(BUILT_SCRIPT_SRC)) return html;
  if (!/<\/head>/iu.test(html)) return html;
  /*
   * OS ATRIBUTOS, E O QUE CADA UM REALMENTE FAZ — a versao anterior deste
   * comentario errava nos dois, e o erro merece ficar escrito.
   *
   * Estava aqui que `output="deviceId"` "e o que faz ele publicar
   * `window.MP_DEVICE_SESSION_ID`". Nao e. Lendo o script servido, a publicacao
   * e INCONDICIONAL e acontece antes de `output` ser sequer consultado:
   *
   *   function se(e){ if(!e) return;
   *     window.MP_DEVICE_SESSION_ID = e;                 // <- sempre
   *     const t = document.getElementById("deviceId");
   *     t !== null && (t.value = e),
   *     "" !== z && (X.A.build(z,e), X.A.defineGetterMeliSessionId(z)) }
   *
   * `output` (o `z`) nomeia uma variavel EXTRA, alem da global padrao. E, do
   * jeito que esta, ela nem chega a ser criada: `defineGetterMeliSessionId`
   * delega para `recursiveDefineGetter`, que comeca com `if (1 !== t.length)` —
   * um nome sem ponto cai fora de todos os ramos e a funcao nao faz nada. Um
   * nome pontilhado (`loja.deviceId`) funcionaria; `deviceId` sozinho e no-op.
   *
   * ENTAO POR QUE O ATRIBUTO FICA? Porque `document.getElementById("deviceId")`
   * na linha do meio e o contrato de quem usa um `<input type="hidden">` para
   * receber o valor, e manter o par `output`/`id` alinhado deixa essa porta
   * aberta sem custo. O que NAO se pode e voltar a acreditar que a leitura
   * depende dele: ela nao depende, e foi essa crenca que fez ninguem
   * desconfiar quando o valor nunca chegava.
   *
   * `view="checkout"` esse sim e lido e usado — vai no corpo do
   * `POST /v1/device_sessions/web_device` e diz ao provedor em que tela a
   * coleta aconteceu.
   *
   * `async` porque nada na primeira pintura depende dele. O exemplo oficial
   * omite o atributo; manter e uma escolha nossa, e ela custa: a coleta termina
   * DEPOIS, e um cliente que toca em "Pagar" muito rapido sela o cartao antes
   * de o perfil existir. Por isso a leitura acontece na hora de selar, e a
   * ausencia e tratada como legitima em vez de erro.
   */
  return html.replace(
    BUILT_SCRIPT_SRC,
    `script-src 'nonce-${nonce}' 'self' https://sdk.mercadopago.com ${DEVICE_PROFILE_ORIGIN}`,
  );
}

/** Nonce de uso unico. 128 bits: adivinhar nao e um caminho de ataque. */
export function cspNonce() {
  return randomBytes(16).toString('base64');
}

const CONTENT_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
]);

/**
 * Cabeçalhos de segurança da ORIGEM. A CSP continua vindo do `<meta>` do build
 * (ela precisa refletir as origens de API resolvidas em tempo de build);
 * `frame-ancestors` vem daqui porque meta tag não a suporta.
 */
export const SECURITY_HEADERS = Object.freeze({
  // Enquadramento é a lacuna que os cookies SameSite=None tornam explorável.
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  // `origin-when-cross-origin`: o caminho completo do pedido — slug, e o token
  // no acompanhamento — nunca vaza para terceiros; so a origem sai. Este
  // cabecalho NAO diz de onde o cliente veio (ele governa o referer de SAIDA);
  // quem responde isso e `src/telemetry.ts`. Ver o cabecalho do modulo.
  'Referrer-Policy': 'origin-when-cross-origin',
  // A API já declara HSTS; a origem do frontend não declarava nenhuma.
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  // Geolocalizacao LIBERADA na propria origem: e como o cliente marca o ponto
  // exato da entrega. Camera, microfone e USB nao tem uso nesta pagina.
  'Permissions-Policy':
    'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
  // A pagina publica PRECISA ser referenciavel de fora: o link circula em
  // WhatsApp e Instagram, que buscam a previa.
  'Cross-Origin-Resource-Policy': 'cross-origin',
});

/**
 * O COMPROVANTE NAO ENTRA EM INDICE — tambem pela META, nao so pelo header.
 *
 * O `index.html` declara `robots: index, follow` de fabrica (a loja E para ser
 * indexavel), e a rota de tracking so era protegida pelo `X-Robots-Tag`. Um
 * cache ou proxy que descarte headers, ou um robo que so leia o corpo, veria o
 * HTML mandando indexar uma URL que carrega bearer. Aqui a meta do documento
 * passa a dizer o mesmo que o header — e o canonical do corpo aponta para a
 * LOJA, nunca para o caminho com token, igual ao `Link` de `trackingHeaders`.
 *
 * Pura e exportada pelo mesmo motivo de `injectStorefrontMeta`: regra sem
 * teste dentro de um handler de HTTP e regra que ninguem mede.
 */
export function hardenTrackingHtml(
  html,
  pathname,
  publicOrigin = PUBLIC_ORIGIN,
) {
  const match = TRACKING_PATH.exec(pathname.toLowerCase());
  if (!match) return html;

  const robots =
    '<meta name="robots" content="noindex, nofollow, noarchive" />';
  // Troca a PRIMEIRA meta robots e apaga qualquer outra: duas metas em
  // conflito deixam o robo escolher, e a escolha errada indexa o bearer.
  let replaced = false;
  let out = html.replace(/<meta\s+name="robots"[^>]*>/gi, () => {
    if (replaced) return '';
    replaced = true;
    return robots;
  });
  if (!replaced) out = out.replace(/<head>/i, (head) => `${head}\n    ${robots}`);

  // Canonical so quando a injecao de identidade nao o colocou: dois canonicals
  // tambem viram escolha do robo. Os dois caminhos produzem a MESMA URL — a da
  // loja, sem token.
  if (!/rel="canonical"/i.test(out)) {
    const canonical = storeCanonicalUrl(match[1], publicOrigin);
    out = out.replace(
      '</head>',
      `  <link rel="canonical" href="${escapeHtml(canonical)}" />\n  </head>`,
    );
  }
  return out;
}

/** Privacidade adicional apenas no comprovante que carrega bearer na URL. */
export function trackingHeaders(pathname) {
  const match = TRACKING_PATH.exec(pathname.toLowerCase());
  if (!match) return {};
  const canonical = storeCanonicalUrl(match[1]);
  return {
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Referrer-Policy': 'no-referrer',
    Link: `<${canonical}>; rel="canonical"`,
  };
}

/**
 * Resolve o caminho pedido dentro do diretório servido.
 * Devolve `null` quando a requisição tenta escapar — o gate de qualidade afirma
 * que `/%2e%2e%2fpackage.json` responde 400.
 */
export function resolveRequestPath(pathname, distribution = DIST) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;

  const requestPath =
    decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const file = resolve(distribution, requestPath);
  const fromDistribution = relative(distribution, file);
  if (
    fromDistribution === '..' ||
    fromDistribution.startsWith(`..${sep}`) ||
    isAbsolute(fromDistribution)
  ) {
    return null;
  }
  return file;
}

/** Arquivo com hash no nome pode ser imutável; o HTML de entrada nunca. */
export function cacheControlFor(extension, pathname) {
  if (extension === '.html') return 'no-store';
  // O carimbo de release (emitido pelo vite.config.ts a cada build) NAO tem
  // hash no nome: cacheado como imutavel, ele responderia o commit antigo para
  // sempre e a sonda de deploy aprovaria promocoes com base em mentira.
  if (pathname === VERSION_MANIFEST_PATH || pathname === VERSION_ALIAS_PATH)
    return 'no-store';
  return 'public, max-age=31536000, immutable';
}

async function readVersionManifest(distribution) {
  const raw = await readFile(resolve(distribution, 'version.json'), 'utf8');
  const manifest = JSON.parse(raw);
  if (!isReadableVersionManifest(manifest)) {
    throw new Error('version manifest is malformed');
  }
  return manifest;
}

function isReadableVersionManifest(manifest) {
  if (
    manifest === null ||
    typeof manifest !== 'object' ||
    Array.isArray(manifest)
  )
    return false;
  if (
    Object.keys(manifest).sort().join(',') !== VERSION_MANIFEST_KEYS.join(',')
  )
    return false;
  if (manifest.service !== EXPECTED_SERVICE) return false;
  if (
    typeof manifest.commit !== 'string' ||
    !COMMIT_PATTERN.test(manifest.commit)
  )
    return false;
  if (
    typeof manifest.builtAt !== 'string' ||
    Number.isNaN(Date.parse(manifest.builtAt)) ||
    new Date(manifest.builtAt).toISOString() !== manifest.builtAt
  ) {
    return false;
  }
  return (
    typeof manifest.configFingerprint === 'string' &&
    FINGERPRINT_PATTERN.test(manifest.configFingerprint)
  );
}

function respondJson(request, response, statusCode, payload) {
  const body = Buffer.from(`${JSON.stringify(payload)}\n`, 'utf8');
  response.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.byteLength,
  });
  if (request.method === 'HEAD') response.end();
  else response.end(body);
}

/**
 * O CACHE DE COMPRESSAO DO PROCESSO (PERF-002, 02/09/2026).
 *
 * Um por servidor: cada `createSpaServer` recebe o seu, para um teste que sobe
 * dois servidores nao medir o aquecimento do outro. Ver `serve-assets.mjs`.
 */
export function createSpaServer(distribution = DIST) {
  const encoder = createAssetEncoder();
  const customerSessionProxy = createCustomerSessionProxy({ upstream: STOREFRONT_API, publicOrigin: PUBLIC_ORIGIN });
  const server = createServer(async (request, response) => {
    if (await customerSessionProxy(request, response)) return;
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response
        .writeHead(405, { Allow: 'GET, HEAD', ...SECURITY_HEADERS })
        .end();
      return;
    }

    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    const responseSecurityHeaders = {
      ...SECURITY_HEADERS,
      ...trackingHeaders(pathname),
      ...courierHeaders(pathname),
    };
    const courierRoute = COURIER_PATH.test(pathname);

    // O healthcheck do storefront prova o artefato DESTE servico. Consultar a
    // home aprovava qualquer HTML generico; consultar a API acoplaria o deploy
    // do frontend a outro processo. O manifesto valida dist, SHA/fingerprint e
    // continua nao expondo configuracao secreta.
    if (pathname === '/healthz') {
      try {
        respondJson(
          request,
          response,
          200,
          await readVersionManifest(distribution),
        );
      } catch {
        respondJson(request, response, 503, {
          status: 'unavailable',
          reason: 'version_manifest_unreadable',
        });
      }
      return;
    }

    // O documento do portal so existe na rota com token (ver `COURIER_PATH`).
    if (pathname === `/${COURIER_DOCUMENT}`) {
      response.writeHead(404, responseSecurityHeaders).end();
      return;
    }

    const servedPathname =
      pathname === VERSION_ALIAS_PATH
        ? VERSION_MANIFEST_PATH
        : courierRoute
          ? `/${COURIER_DOCUMENT}`
          : pathname;
    const requested = resolveRequestPath(servedPathname, distribution);
    if (!requested) {
      response.writeHead(400, responseSecurityHeaders).end();
      return;
    }

    try {
      let file = requested;
      const metadata = await stat(file).catch(() => null);
      // Fallback do SPA: qualquer rota desconhecida entrega o index e deixa o
      // roteamento no cliente. Assets ausentes NÃO caem aqui — devolver HTML
      // com content-type de JS quebraria o carregamento de chunk em silêncio.
      // O portal do motoboy tambem nao: um `dist` construido sem
      // `courier.html` responde 404 na rota dele em vez de abrir a loja com o
      // token do entregador na barra de endereco.
      if (!metadata?.isFile()) {
        if (extname(servedPathname) || courierRoute) {
          response.writeHead(404, responseSecurityHeaders).end();
          return;
        }
        file = resolve(distribution, 'index.html');
      }

      const extension = extname(file).toLowerCase();
      /*
       * A CHAVE DO CACHE DE COMPRESSAO — nula para HTML, de proposito.
       *
       * O HTML e reescrito por resposta (identidade do slug pedido, nonce de
       * CSP novo): memoiza-lo por caminho serviria o nonce de um visitante a
       * outro, que e falha de seguranca e nao economia. Os demais assets tem
       * hash no nome e a chave reusa o `stat` que a busca do arquivo ja fez —
       * sem uma segunda ida ao disco por requisicao.
       */
      const cacheKey =
        extension === '.html' || !metadata?.isFile()
          ? null
          : `${file}:${Math.trunc(metadata.mtimeMs)}:${metadata.size}`;
      // Asset ja aquecido nao volta ao disco: o cru fica ao lado do comprimido.
      let raw = (cacheKey && encoder.rawOf(cacheKey)) || (await readFile(file));
      // A identidade da loja entra ANTES da compressão e do `Content-Length`:
      // injetar depois entregaria um corpo com tamanho declarado errado. O
      // endurecimento do tracking vem DEPOIS da identidade, para valer também
      // sobre o canonical que ela injeta.
      // O portal do motoboy NAO passa pela esteira da loja: nao ha identidade
      // de slug a injetar, nao ha canonical a endurecer e a politica dele nao
      // tem o provedor de pagamento (as tres funcoes devolveriam o HTML
      // intocado — pular e dizer isso em vez de contar com a coincidencia).
      if (extension === '.html' && !courierRoute) {
        // O perfil de dispositivo entra POR ULTIMO: ele reescreve o
        // `script-src` da politica, e fazer isso antes da identidade da loja
        // deixaria a injecao de meta tags operando sobre um HTML que ja mudou
        // de forma.
        raw = Buffer.from(
          withDeviceProfile(
            hardenTrackingHtml(
              await storefrontHtml(raw.toString('utf8'), pathname),
              pathname,
            ),
            cspNonce(),
          ),
          'utf8',
        );
      }
      const { body, encoding } = await encoder.encode({
        // HTML NUNCA entra no cache: ele carrega a identidade do slug pedido e
        // um nonce de CSP proprio de cada resposta. Memoizar por caminho
        // serviria o nonce de outro visitante.
        key: cacheKey,
        raw,
        extension,
        acceptEncoding: request.headers['accept-encoding'] ?? '',
      });

      response.writeHead(200, {
        ...responseSecurityHeaders,
        'Cache-Control': cacheControlFor(extension, pathname),
        'Content-Type':
          CONTENT_TYPES.get(extension) ?? 'application/octet-stream',
        'Content-Length': body.byteLength,
        Vary: 'Accept-Encoding',
        ...(encoding ? { 'Content-Encoding': encoding } : {}),
      });
      if (request.method === 'HEAD') response.end();
      else response.end(body);
    } catch {
      // Nunca serializa caminho nem stack para o cliente.
      response
        .writeHead(500, {
          ...responseSecurityHeaders,
          'Content-Type': 'text/plain; charset=utf-8',
        })
        .end('internal error');
    }
  });
  /**
   * Aquece o cache com o `dist` inteiro. Exposto no servidor (e nao chamado
   * aqui dentro) porque aquecer e decisao de QUEM SOBE o processo: o entrypoint
   * aquece depois de comecar a escutar; um teste que mede compressao a frio
   * simplesmente nao chama.
   */
  server.warmAssets = () => encoder.warm(distribution);
  return server;
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url ===
    new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href;

if (isEntrypoint) {
  const server = createSpaServer();
  server.listen(PORT, HOST, () => {
    console.info(
      JSON.stringify({
        event: 'spa.listening',
        port: PORT,
        host: HOST,
        dir: DIST,
      }),
    );
    /*
     * AQUECIMENTO DEPOIS DE ESCUTAR, e nao antes: comprimir o `dist` inteiro
     * na qualidade maxima leva alguns segundos, e prender a prontidao do
     * processo nisso derrubaria o healthcheck do deploy por causa de uma
     * melhoria de resposta. Enquanto aquece, quem chegar recebe a compressao
     * rapida — ninguem espera.
     */
    server
      .warmAssets()
      .then((warmed) => {
        console.info(
          JSON.stringify({ event: 'spa.assets.warmed', assets: warmed.length }),
        );
      })
      .catch((error) => {
        console.warn(
          JSON.stringify({
            event: 'spa.assets.warm_failed',
            reason: error instanceof Error ? error.message : 'unknown',
          }),
        );
      });
  });
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => server.close(() => process.exit(0)));
  }
}
