#!/usr/bin/env node
/**
 * SUBIDA DA CONTA DE TESTE DO PRONTO PELO TEMPO (15/11/2026).
 *
 * Um supervisor so, em primeiro plano, que sobe e segura:
 *   - os parceiros falsos (`fake-parceiros.cjs`): iFood na 3999, 99Food na 3998;
 *   - a API compilada (`dist/main.js`) na 3433, com `NODE_ENV=production`
 *     (molde de `test/fresh-account-process-proof.mjs`, por volta da linha
 *     1285) e o `preload-parceiros.cjs` que troca, no fio, os hosts reais dos
 *     parceiros pelos falsos;
 *   - o painel ESTATICO (`apps/web/dist`) na 5273, com fallback de SPA e
 *     proxy de `/api` e `/socket.io` (inclusive o upgrade do WebSocket) para a
 *     API. O build de producao do painel, sem `VITE_API_URL`, chama
 *     `${window.location.origin}/api` (`apps/web/src/lib/config.ts`), entao o
 *     proxy basta; um build com `VITE_API_URL=http://localhost:3433/api`
 *     tambem funciona (a API libera o CORS da 5273);
 *   - um controle local na 3434: `GET /estado`, `POST /api/reiniciar` (o caso
 *     K4 reinicia a API no meio da espera) e `POST /parar`.
 *
 * Nunca usa as portas 3333 e 5173 (o ambiente do dono), nunca cria nem le
 * `services/api/.env` (e recusa subir se ele existir) e nunca toca a
 * producao. Os segredos vem do `conta.json` gerado pelo `reset.mjs`.
 *
 * Uso: node test/ready-clock/subir.mjs [--sem-painel] [--manter-redis]
 *      node test/ready-clock/subir.mjs --parar     (pede ao supervisor vivo)
 *      node test/ready-clock/subir.mjs --estado
 */

import { spawn } from 'node:child_process';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  statSync,
} from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Redis from 'ioredis';
import {
  CAMINHO_CONTA,
  PASTA_CONTA,
  ambienteBase,
  conferirNode,
  gravarJson,
  lerConta,
  portaAberta,
} from './reset.mjs';

const ROTULO = '[ready-clock:subir]';
const AQUI = fileURLToPath(new URL('./', import.meta.url));
const API_DIR = fileURLToPath(new URL('../../', import.meta.url));
const WEB_DIST = resolve(API_DIR, '..', '..', 'apps', 'web', 'dist');
const MAIN = join(API_DIR, 'dist', 'main.js');
const PRELOAD = join(AQUI, 'preload-parceiros.cjs');
const FAKE = join(AQUI, 'fake-parceiros.cjs');

export const PORTAS = Object.freeze({
  api: 3433,
  painel: 5273,
  ifood: 3999,
  noventaENove: 3998,
  controle: 3434,
});
const PORTAS_DO_DONO = new Set([3333, 5173]);
for (const porta of Object.values(PORTAS)) {
  if (PORTAS_DO_DONO.has(porta))
    throw new Error(`porta ${porta} e do ambiente do dono`);
}

const ARGS = new Set(process.argv.slice(2));
const estado = {
  api: null,
  fake: null,
  painel: null,
  controle: null,
  reinicios: 0,
  parando: false,
  logs: {},
};

// So roda quando chamado direto (os outros roteiros podem importar PORTAS).
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch(async (erro) => {
    console.error(
      `${ROTULO} REPROVADO: ${erro instanceof Error ? erro.message : String(erro)}`,
    );
    await parar(1);
  });
}

async function main() {
  if (ARGS.has('--parar') || ARGS.has('--estado')) {
    const rota = ARGS.has('--parar') ? '/parar' : '/estado';
    const resposta = await fetch(`http://127.0.0.1:${PORTAS.controle}${rota}`, {
      method: ARGS.has('--parar') ? 'POST' : 'GET',
      signal: AbortSignal.timeout(20_000),
    }).catch((erro) => ({
      ok: false,
      status: 0,
      text: async () => String(erro.message),
    }));
    console.log(
      `${ROTULO} ${rota}: ${resposta.status} ${await resposta.text()}`,
    );
    return;
  }

  conferirNode();
  const conta = lerConta();
  if (!conta.segredos || !conta.banco?.url || !conta.redis?.url) {
    throw new Error(`${CAMINHO_CONTA} incompleto: rode reset.mjs`);
  }
  if (existsSync(join(API_DIR, '.env'))) {
    throw new Error(
      'services/api/.env existe: a conta de teste nunca le nem deixa .env (mova-o para fora antes)',
    );
  }
  if (!existsSync(MAIN))
    throw new Error(`falta ${MAIN}: rode o build da API (nest build) antes`);
  const comPainel = !ARGS.has('--sem-painel');
  if (comPainel && !existsSync(join(WEB_DIST, 'index.html'))) {
    throw new Error(
      `falta ${join(WEB_DIST, 'index.html')}: rode o vite build do painel (ou use --sem-painel)`,
    );
  }
  for (const [nome, porta] of Object.entries(PORTAS)) {
    if (!comPainel && nome === 'painel') continue;
    if (await portaAberta(porta))
      throw new Error(`porta ${porta} (${nome}) ja esta ocupada`);
  }

  const pastaLogs = join(
    PASTA_CONTA,
    'logs',
    new Date().toISOString().replace(/[:.]/g, '-'),
  );
  mkdirSync(pastaLogs, { recursive: true });
  estado.logs = {
    pasta: pastaLogs,
    api: join(pastaLogs, 'api.log'),
    fake: join(pastaLogs, 'fake-parceiros.log'),
    painel: join(pastaLogs, 'painel.log'),
  };

  estado.fake = iniciar(
    'fake',
    process.execPath,
    [FAKE],
    ambienteDoFake(conta),
    estado.logs.fake,
  );
  await esperarHttp(
    `http://127.0.0.1:${PORTAS.ifood}/_sim/saude`,
    estado.fake,
    15_000,
    'iFood falso',
  );
  await esperarHttp(
    `http://127.0.0.1:${PORTAS.noventaENove}/_sim/saude`,
    estado.fake,
    15_000,
    '99Food falsa',
  );
  console.log(`${ROTULO} parceiros falsos no ar.`);

  await iniciarApi(conta);

  if (comPainel) {
    estado.painel = servidorDoPainel();
    await new Promise((ok) =>
      estado.painel.listen(PORTAS.painel, '127.0.0.1', ok),
    );
    console.log(
      `${ROTULO} painel estatico em http://localhost:${PORTAS.painel} (proxy /api e /socket.io -> ${PORTAS.api}).`,
    );
  }

  estado.controle = servidorDeControle();
  await new Promise((ok) =>
    estado.controle.listen(PORTAS.controle, '127.0.0.1', ok),
  );

  const atual = lerConta();
  atual.apiUrl = `http://127.0.0.1:${PORTAS.api}/api`;
  atual.painelUrl = `http://localhost:${PORTAS.painel}`;
  atual.controleUrl = `http://127.0.0.1:${PORTAS.controle}`;
  atual.parceiros = {
    ...(atual.parceiros || {}),
    ifood: {
      ...(atual.parceiros?.ifood || {}),
      url: `http://127.0.0.1:${PORTAS.ifood}`,
    },
    noventaENove: {
      ...(atual.parceiros?.noventaENove || {}),
      url: `http://127.0.0.1:${PORTAS.noventaENove}`,
    },
  };
  atual.logs = estado.logs;
  atual.subida = {
    em: new Date().toISOString(),
    pidSupervisor: process.pid,
    painel: comPainel,
  };
  gravarJson(CAMINHO_CONTA, atual);

  console.log(
    `${ROTULO} NO AR. API ${atual.apiUrl} | painel ${atual.painelUrl} | controle ${atual.controleUrl}`,
  );
  console.log(
    `${ROTULO} logs em ${pastaLogs}. Ctrl+C (ou subir.mjs --parar) derruba tudo.`,
  );

  process.on('SIGINT', () => void parar(0));
  process.on('SIGTERM', () => void parar(0));
}

/* ------------------------------------------------------------------------ */
/* Ambiente                                                                 */
/* ------------------------------------------------------------------------ */

function ambienteDoFake(conta) {
  const s = conta.segredos;
  return ambienteBase({
    FAKE_HOST: '127.0.0.1',
    FAKE_IFOOD_PORT: String(PORTAS.ifood),
    FAKE_99FOOD_PORT: String(PORTAS.noventaENove),
    FAKE_IFOOD_CLIENT_ID: s.IFOOD_PLATFORM_CLIENT_ID,
    FAKE_IFOOD_CLIENT_SECRET: s.IFOOD_PLATFORM_CLIENT_SECRET,
    FAKE_IFOOD_MERCHANT_IDS: conta.parceiros?.ifood?.merchantIdMarcaA || '',
    FAKE_99FOOD_APP_ID: s.NINETYNINE_FOOD_APP_ID,
    FAKE_99FOOD_APP_SECRET: s.NINETYNINE_FOOD_APP_SECRET,
    FAKE_99FOOD_WEBHOOK_URL: `http://127.0.0.1:${PORTAS.api}/api/webhooks/providers/99food`,
  });
}

/**
 * O ambiente da API: producao de verdade (NODE_ENV=production) com as chaves
 * que o pronto pelo tempo exercita. As escolhas que DESVIAM do plano estao
 * comentadas; o README lista todas.
 */
export function ambienteDaApi(conta) {
  const s = conta.segredos;
  const redis = new URL(conta.redis.url);
  const painel = `http://localhost:${PORTAS.painel}`;
  const extra = lerExtra();
  return ambienteBase({
    NODE_ENV: 'production',
    PORT: String(PORTAS.api),
    LISTEN_HOST: '127.0.0.1',
    TENANT_GUARD_MODE: 'enforce',
    DATABASE_URL: conta.banco.url,
    DATABASE_POOL_SIZE: '10',
    REDIS_URL: redis.toString(),
    REDIS_HOST: redis.hostname,
    REDIS_PORT: redis.port || '6379',
    // Um processo so faz API e worker: fila de verdade, topologia legada
    // (uma fila), concorrencia minima de 3 exigida pelo schema.
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'all',
    BACKGROUND_JOBS_TOPOLOGY: 'legacy',
    BACKGROUND_JOBS_CONCURRENCY: '4',
    BACKGROUND_JOBS_QUEUE_PREFIX: conta.redis.prefixo || 'mawall-pronto',
    KAFKA_ENABLED: 'false',
    // Integracoes. INTEGRATION_WRITES_ENABLED e IFOOD_ENABLED ficam desligados
    // em producao pela parede INT-01 (release-capabilities.ts) mesmo com true;
    // o que abre o iFood em producao e IFOOD_ORDERS_ENABLED + o grant.
    INTEGRATION_SYNC_ENABLED: 'true',
    INTEGRATION_SYNC_INTERVAL_MS: '1000',
    INTEGRATION_WRITES_ENABLED: 'true',
    IFOOD_ENABLED: 'true',
    IFOOD_ORDERS_ENABLED: 'true',
    // Gestao do iFood (catalogo, avaliacoes) fica DESLIGADA: o grant da conta
    // e so de ORDERS e cada leitura de gestao viraria recusa no log.
    IFOOD_MANAGEMENT_ENABLED: 'false',
    IFOOD_PRODUCTION_GRANT_KEY: s.IFOOD_PRODUCTION_GRANT_KEY,
    IFOOD_PLATFORM_CLIENT_ID: s.IFOOD_PLATFORM_CLIENT_ID,
    IFOOD_PLATFORM_CLIENT_SECRET: s.IFOOD_PLATFORM_CLIENT_SECRET,
    IFOOD_WEBHOOK_ENABLED: 'false',
    NINETYNINE_FOOD_ENABLED: 'true',
    NINETYNINE_FOOD_PRODUCTION_ENABLED: 'true',
    NINETYNINE_FOOD_WEBHOOK_ENABLED: 'true',
    NINETYNINE_FOOD_ORDER_SALE_ENABLED: 'true',
    NINETYNINE_FOOD_APP_ID: s.NINETYNINE_FOOD_APP_ID,
    NINETYNINE_FOOD_APP_SECRET: s.NINETYNINE_FOOD_APP_SECRET,
    // Loja online e entregas.
    DELIVERY_ENABLED: 'true',
    PUBLIC_STORE_ENABLED: 'true',
    PUBLIC_STOREFRONT: 'true',
    PUBLIC_PICKUP: 'true',
    PUBLIC_DELIVERY: 'true',
    // A cotacao de entrega da Loja so aceita o pino com o mapa ligado; o CEP
    // vai ao falso pelo preload (F10).
    PUBLIC_ADDRESS_MAP: 'true',
    PUBLIC_STORE_TOKEN_SECRET: s.PUBLIC_STORE_TOKEN_SECRET,
    PUBLIC_STORE_IP_HASH_SALT: s.PUBLIC_STORE_IP_HASH_SALT,
    TRUST_PROXY: '127.0.0.1/32',
    // Vigias. O vigia do pronto roda no PISO do schema: 10 s
    // (`READY_OVERDUE_SCAN_INTERVAL_MS` tem .min(10_000); o plano pedia 5 s,
    // que reprovaria o boot).
    READY_OVERDUE_SCAN_ENABLED: 'true',
    READY_OVERDUE_SCAN_INTERVAL_MS: '10000',
    ALERTS_ENGINE_ENABLED: 'true',
    ALERTS_ENGINE_INTERVAL_MS: '10000',
    DEADLINE_MONITOR_ENABLED: 'true',
    PROJECTIONS_SCHEDULER_ENABLED: 'true',
    PUBLIC_ORDER_EXPIRY_ENABLED: 'true',
    OUTBOX_RELAY_ENABLED: 'false',
    WEBHOOKS_ENABLED: 'false',
    REALTIME_REDIS_ADAPTER_ENABLED: 'true',
    REALTIME_REDIS_EMITTER_ENABLED: 'true',
    // Sinapse e analise fora: nao entram no pronto e pesam na maquina.
    LOAD_MONITOR_ENABLED: 'false',
    PATTERN_MONITOR_ENABLED: 'false',
    OUTCOME_MONITOR_ENABLED: 'false',
    CONSOLIDATION_MONITOR_ENABLED: 'false',
    INITIATIVE_MONITOR_ENABLED: 'false',
    INITIATIVE_ROLLOUT_ENABLED: 'false',
    AI_MODE: 'off',
    AUTOPILOT_ENABLED: 'false',
    OTEL_ENABLED: 'false',
    METRICS_ENABLED: 'false',
    HTTP_ACCESS_LOG_ENABLED: 'false',
    MAIL_ENABLED: 'false',
    ANTHROPIC_API_KEY: '',
    OPENAI_API_KEY: '',
    MAPBOX_TOKEN: '',
    // Segredos aleatorios desta rodada (conta.json).
    JWT_ACCESS_SECRET: s.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: s.JWT_REFRESH_SECRET,
    // O roteiro roda por ~30 min; o token de 15 min so traria relogin no meio.
    JWT_ACCESS_EXPIRES_IN: '8h',
    MFA_ENCRYPTION_KEY: s.MFA_ENCRYPTION_KEY,
    MFA_ENCRYPTION_KEY_VERSION: '1',
    // Teto do schema (900 s): menos passos de segundo fator na montagem.
    MFA_STEP_UP_TTL_SECONDS: '900',
    SECRETS_MASTER_KEY: s.SECRETS_MASTER_KEY,
    CORS_ORIGIN: `${painel},http://127.0.0.1:${PORTAS.painel}`,
    FRONTEND_URL: painel,
    SUPER_ADMIN_EMAILS: 'admin@demo.com',
    MAWALL_FAKE_IFOOD_URL: `http://127.0.0.1:${PORTAS.ifood}`,
    MAWALL_FAKE_99FOOD_URL: `http://127.0.0.1:${PORTAS.noventaENove}`,
    ...extra,
  });
}

/** `MAWALL_PRONTO_ENV_EXTRA='{"CHAVE":"valor"}'` sobrescreve para depurar. */
function lerExtra() {
  const texto = process.env.MAWALL_PRONTO_ENV_EXTRA;
  if (!texto) return {};
  const valor = JSON.parse(texto);
  for (const chave of Object.keys(valor)) {
    if (['DATABASE_URL', 'REDIS_URL', 'PORT', 'NODE_ENV'].includes(chave)) {
      throw new Error(`MAWALL_PRONTO_ENV_EXTRA nao pode trocar ${chave}`);
    }
  }
  return Object.fromEntries(
    Object.entries(valor).map(([k, v]) => [k, String(v)]),
  );
}

/* ------------------------------------------------------------------------ */
/* Processos                                                                */
/* ------------------------------------------------------------------------ */

async function iniciarApi(conta) {
  const inicio = Date.now();
  estado.api = iniciar(
    'api',
    process.execPath,
    ['--max-old-space-size=1024', '--require', PRELOAD, MAIN],
    ambienteDaApi(conta),
    estado.logs.api,
  );
  await esperarHttp(
    `http://127.0.0.1:${PORTAS.api}/api/health/live`,
    estado.api,
    120_000,
    'API',
  );
  console.log(
    `${ROTULO} API no ar em ${Date.now() - inicio} ms (pid ${estado.api.filho.pid}).`,
  );
}

function iniciar(nome, comando, args, ambiente, arquivoLog) {
  const filho = spawn(comando, args, {
    cwd: API_DIR,
    env: ambiente,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const saida = createWriteStream(arquivoLog, { flags: 'a' });
  filho.stdout.pipe(saida, { end: false });
  filho.stderr.pipe(saida, { end: false });
  const registro = { nome, filho, saida, saiu: null };
  filho.on('exit', (codigo, sinal) => {
    registro.saiu = { codigo, sinal, em: new Date().toISOString() };
    if (!estado.parando)
      console.error(
        `${ROTULO} ${nome} saiu (${codigo ?? sinal}). Log: ${arquivoLog}`,
      );
  });
  return registro;
}

async function esperarHttp(url, registro, prazoMs, rotulo) {
  const limite = Date.now() + prazoMs;
  let ultimo = 'sem resposta';
  while (Date.now() < limite) {
    if (registro?.saiu)
      throw new Error(
        `${rotulo} saiu antes de ficar no ar (${JSON.stringify(registro.saiu)})`,
      );
    try {
      const resposta = await fetch(url, { signal: AbortSignal.timeout(1_500) });
      if (resposta.ok) return;
      ultimo = `HTTP ${resposta.status}`;
    } catch (erro) {
      ultimo = erro instanceof Error ? erro.message : String(erro);
    }
    await esperar(250);
  }
  throw new Error(`${rotulo} nao ficou no ar em ${prazoMs} ms (${ultimo})`);
}

async function derrubar(registro, prazoMs = 8_000) {
  if (!registro || registro.saiu) return;
  const saiu = new Promise((ok) => registro.filho.once('exit', ok));
  registro.filho.kill('SIGTERM');
  const venceu = await Promise.race([
    saiu.then(() => false),
    esperar(prazoMs).then(() => true),
  ]);
  if (venceu && !registro.saiu) {
    registro.filho.kill('SIGKILL');
    await Promise.race([saiu, esperar(3_000)]);
  }
}

async function parar(codigo) {
  if (estado.parando) return;
  estado.parando = true;
  await derrubar(estado.api);
  await derrubar(estado.fake);
  for (const servidor of [estado.painel, estado.controle]) {
    if (servidor) await new Promise((ok) => servidor.close(() => ok()));
  }
  if (!ARGS.has('--manter-redis')) {
    try {
      const conta = lerConta();
      const cliente = new Redis(conta.redis.url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        retryStrategy: () => null,
        enableOfflineQueue: false,
      });
      await cliente.connect();
      const info = String(await cliente.client('INFO'));
      if (new RegExp(`\\bdb=${conta.redis.indice}\\b`).test(info)) {
        const chaves = await cliente.dbsize();
        await cliente.flushdb();
        console.log(
          `${ROTULO} Redis indice ${conta.redis.indice} limpo no fim (${chaves} chave(s)).`,
        );
      }
      cliente.disconnect();
    } catch (erro) {
      console.error(
        `${ROTULO} limpeza do Redis falhou: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
    }
  }
  console.log(`${ROTULO} tudo parado.`);
  process.exit(codigo);
}

/* ------------------------------------------------------------------------ */
/* Painel estatico + proxy                                                  */
/* ------------------------------------------------------------------------ */

const TIPOS = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.wasm', 'application/wasm'],
  ['.mp4', 'video/mp4'],
  ['.riv', 'application/octet-stream'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
]);

function ehDaApi(caminho) {
  return (
    caminho === '/api' ||
    caminho.startsWith('/api/') ||
    caminho.startsWith('/socket.io/')
  );
}

function servidorDoPainel() {
  const servidor = createServer((req, res) => {
    const caminho = (req.url || '/').split('?')[0];
    if (ehDaApi(caminho)) return proxyHttp(req, res);
    return servirEstatico(caminho, res);
  });
  servidor.on('upgrade', (req, socket, cabeca) => {
    const caminho = (req.url || '/').split('?')[0];
    if (!ehDaApi(caminho)) {
      socket.destroy();
      return;
    }
    const destino = connect(PORTAS.api, '127.0.0.1', () => {
      const linhas = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2)
        linhas.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      destino.write(`${linhas.join('\r\n')}\r\n\r\n`);
      if (cabeca && cabeca.length) destino.write(cabeca);
      socket.pipe(destino).pipe(socket);
    });
    destino.on('error', () => socket.destroy());
    socket.on('error', () => destino.destroy());
  });
  return servidor;
}

function proxyHttp(req, res) {
  const saida = httpRequest(
    {
      host: '127.0.0.1',
      port: PORTAS.api,
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    (resposta) => {
      res.writeHead(resposta.statusCode || 502, resposta.headers);
      resposta.pipe(res);
    },
  );
  saida.on('error', (erro) => {
    if (!res.headersSent)
      res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ erro: 'API fora do ar', detalhe: erro.message }));
  });
  req.pipe(saida);
}

function servirEstatico(caminho, res) {
  let decodificado;
  try {
    decodificado = decodeURIComponent(caminho);
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }
  const alvo = normalize(join(WEB_DIST, decodificado));
  if (alvo !== WEB_DIST && !alvo.startsWith(WEB_DIST + sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  let arquivo = alvo;
  let ehArquivo = false;
  try {
    ehArquivo = statSync(arquivo).isFile();
  } catch {
    ehArquivo = false;
  }
  // Fallback de SPA: rota sem extensao vai para o index.html.
  if (!ehArquivo) {
    if (extname(decodificado)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('nao encontrado');
      return;
    }
    arquivo = join(WEB_DIST, 'index.html');
  }
  const tipo =
    TIPOS.get(extname(arquivo).toLowerCase()) || 'application/octet-stream';
  const ehIndex = arquivo.endsWith(`${sep}index.html`);
  res.writeHead(200, {
    'content-type': tipo,
    'cache-control': ehIndex ? 'no-store' : 'public, max-age=300',
    'x-content-type-options': 'nosniff',
  });
  createReadStream(arquivo).pipe(res);
}

/* ------------------------------------------------------------------------ */
/* Controle local (3434)                                                    */
/* ------------------------------------------------------------------------ */

function servidorDeControle() {
  return createServer(async (req, res) => {
    const responder = (status, corpo) => {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
      });
      res.end(JSON.stringify(corpo));
    };
    try {
      if (req.method === 'GET' && req.url === '/estado') {
        return responder(200, {
          api: {
            pid: estado.api?.filho.pid ?? null,
            saiu: estado.api?.saiu ?? null,
            reinicios: estado.reinicios,
          },
          fake: {
            pid: estado.fake?.filho.pid ?? null,
            saiu: estado.fake?.saiu ?? null,
          },
          painel: Boolean(estado.painel),
          logs: estado.logs,
        });
      }
      if (req.method === 'POST' && req.url === '/api/reiniciar') {
        const inicio = Date.now();
        await derrubar(estado.api);
        await iniciarApi(lerConta());
        estado.reinicios += 1;
        return responder(200, {
          ok: true,
          duracaoMs: Date.now() - inicio,
          pid: estado.api.filho.pid,
        });
      }
      if (req.method === 'POST' && req.url === '/parar') {
        responder(200, { ok: true });
        setTimeout(() => void parar(0), 100);
        return undefined;
      }
      return responder(404, { erro: 'rota desconhecida' });
    } catch (erro) {
      return responder(500, {
        erro: erro instanceof Error ? erro.message : String(erro),
      });
    }
  });
}
