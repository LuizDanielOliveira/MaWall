'use strict';
/**
 * PRELOAD DOS PARCEIROS FALSOS (conta de teste do pronto pelo tempo).
 *
 * Carregado com `node --require <este arquivo> dist/main.js` pelo `subir.mjs`.
 *
 * POR QUE PRELOAD E NAO VARIAVEL DE AMBIENTE: as URLs base dos dois parceiros
 * sao CONSTANTES no codigo, nao configuracao:
 *   - `IFOOD_BASE_URL = 'https://merchant-api.ifood.com.br'`
 *     (`src/integrations/adapters/ifood.adapter.ts`);
 *   - `NINETYNINE_FOOD_BASE_URL = 'https://openapi.didi-food.com'`
 *     (`src/integrations/adapters/ninetynine-food.adapter.ts`).
 * E em producao a politica do iFood confere a ORIGEM da requisicao
 * (`assertIfoodOrdersRequest`/`ifoodRequestModule` recusam qualquer origem
 * diferente de `https://merchant-api.ifood.com.br`). Por isso a troca e feita
 * DEPOIS dessa conferencia, no fio: o `fetch` global (que o
 * `FetchHttpTransport` usa) e os `http(s).request` recebem a URL real e
 * mandam para o falso local. O codigo da API nao muda nada.
 *
 * TRAVA: o destino tem de ser loopback. Um preload que mandasse o trafego do
 * iFood para outro host seria exatamente o vazamento que este arquivo existe
 * para evitar.
 *
 * Variaveis: MAWALL_FAKE_IFOOD_URL (http://127.0.0.1:3999) e
 * MAWALL_FAKE_99FOOD_URL (http://127.0.0.1:3998).
 */

const http = require('node:http');
const https = require('node:https');

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function destino(variavel, padrao) {
  const url = new URL(process.env[variavel] || padrao);
  if (url.protocol !== 'http:' || !LOOPBACK.has(url.hostname)) {
    throw new Error(
      `preload-parceiros: ${variavel} precisa ser http em loopback`,
    );
  }
  return url;
}

const ALVOS = [
  {
    host: 'merchant-api.ifood.com.br',
    para: destino('MAWALL_FAKE_IFOOD_URL', 'http://127.0.0.1:3999'),
  },
  {
    host: 'openapi.didi-food.com',
    para: destino('MAWALL_FAKE_99FOOD_URL', 'http://127.0.0.1:3998'),
  },
  // As bases de CEP da cotacao de entrega da Loja (public-store/
  // brazilian-address.ts: ViaCEP e BrasilAPI) tambem vao ao falso: a conta de
  // teste nunca sai da maquina (caso F10).
  {
    host: 'viacep.com.br',
    para: destino('MAWALL_FAKE_IFOOD_URL', 'http://127.0.0.1:3999'),
  },
  {
    host: 'brasilapi.com.br',
    para: destino('MAWALL_FAKE_IFOOD_URL', 'http://127.0.0.1:3999'),
  },
];

function alvoDe(hostname) {
  const nome = String(hostname || '')
    .toLowerCase()
    .replace(/\.$/, '');
  return ALVOS.find((alvo) => alvo.host === nome) || null;
}

/** URL real -> URL do falso (mesmo caminho e consulta), ou null. */
function redirecionar(texto) {
  let url;
  try {
    url = new URL(texto);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  const alvo = alvoDe(url.hostname);
  if (!alvo) return null;
  return `${alvo.para.origin}${url.pathname}${url.search}`;
}

/* --------------------------------- fetch -------------------------------- */

const fetchOriginal = globalThis.fetch;
if (typeof fetchOriginal === 'function') {
  globalThis.fetch = function fetchParaOsFalsos(entrada, opcoes) {
    if (typeof entrada === 'string' || entrada instanceof URL) {
      const novo = redirecionar(String(entrada));
      if (novo) return fetchOriginal.call(this, novo, opcoes);
    } else if (entrada && typeof entrada.url === 'string') {
      const novo = redirecionar(entrada.url);
      if (novo) {
        const copia = new Request(novo, entrada);
        return fetchOriginal.call(this, copia, opcoes);
      }
    }
    return fetchOriginal.call(this, entrada, opcoes);
  };
}

/* ------------------------------ http/https ------------------------------ */

const httpRequestOriginal = http.request;

/**
 * Normaliza (url | opcoes, [opcoes], [callback]) e, quando o destino e um dos
 * parceiros, devolve os argumentos de um `http.request` para o falso local.
 */
function argumentosParaOFalso(args) {
  let url = null;
  let opcoes = {};
  let callback;
  const [a, b, c] = args;
  if (typeof a === 'string' || a instanceof URL) {
    url = new URL(String(a));
    if (typeof b === 'function') callback = b;
    else {
      opcoes = b || {};
      callback = c;
    }
  } else {
    opcoes = a || {};
    callback = typeof b === 'function' ? b : undefined;
  }
  const hostname = url
    ? url.hostname
    : opcoes.hostname || String(opcoes.host || '').split(':')[0];
  const alvo = alvoDe(hostname);
  if (!alvo) return null;
  const caminho = url ? `${url.pathname}${url.search}` : opcoes.path || '/';
  const cabecalhos = { ...(opcoes.headers || {}), host: alvo.para.host };
  const novas = {
    ...opcoes,
    protocol: 'http:',
    hostname: alvo.para.hostname,
    host: undefined,
    port: Number(alvo.para.port || 80),
    path: caminho,
    headers: cabecalhos,
    agent: undefined,
  };
  delete novas.servername;
  delete novas.ca;
  return callback ? [novas, callback] : [novas];
}

function remendar(modulo) {
  const requestOriginal = modulo.request;
  modulo.request = function requestParaOsFalsos(...args) {
    const trocados = argumentosParaOFalso(args);
    return trocados
      ? httpRequestOriginal(...trocados)
      : requestOriginal.apply(this, args);
  };
  modulo.get = function getParaOsFalsos(...args) {
    const req = modulo.request(...args);
    req.end();
    return req;
  };
}

remendar(https);
remendar(http);

process.stdout.write(
  `[preload-parceiros] ativo: iFood -> ${ALVOS[0].para.origin}, 99Food -> ${ALVOS[1].para.origin}\n`,
);
