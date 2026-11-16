#!/usr/bin/env node
/**
 * RESET DA CONTA DE TESTE DO PRONTO PELO TEMPO (15/11/2026).
 *
 * Deixa o banco `mawall_pronto` e o indice 7 do Redis como novos:
 *   1. DROP/CREATE do banco pelo `docker exec <container> psql` (a senha vem do
 *      ambiente e entra no container por `-e PGPASSWORD`, nunca na linha de
 *      comando);
 *   2. `prisma migrate deploy` (prova as migracoes do ramo, inclusive as duas
 *      do pronto pelo tempo; nunca `prisma format`);
 *   3. `onda3-schema-preflight strict` quando o `dist/` existe (a barreira que
 *      os workers de producao esperam);
 *   4. seed com `NODE_ENV=test`: a conta demo vizinha e o super-admin
 *      `admin@demo.com` (molde de `test/fresh-account-process-proof.mjs`);
 *   5. FLUSHDB no indice 7 do Redis local (so nele);
 *   6. `conta.json` NOVO em `%LOCALAPPDATA%/mawall-pronto/` (o anterior vira
 *      `conta.anterior.json`), com as URLs, a senha do banco e os segredos
 *      aleatorios desta rodada. Nada disso entra no repositorio.
 *
 * TRAVAS: host do banco e do Redis locais; nome do banco comecando com
 * `mawall_pronto`; indice do Redis 7 (ou o de `MAWALL_PRONTO_REDIS_INDICE`,
 * nunca 0); a API da conta (porta 3433) precisa estar DESLIGADA.
 *
 * Variaveis: MAWALL_PRONTO_PG_SENHA (ou a senha de TEST_DATABASE_URL),
 * MAWALL_PRONTO_PG_USUARIO, MAWALL_PRONTO_PG_HOST, MAWALL_PRONTO_PG_PORTA,
 * MAWALL_PRONTO_BANCO, MAWALL_PRONTO_CONTAINER, MAWALL_PRONTO_REDIS_URL,
 * MAWALL_PRONTO_REDIS_INDICE, MAWALL_PRONTO_DIR. Ver README.md.
 *
 * Uso: node test/ready-clock/reset.mjs [--so-redis] [--sem-seed]
 */

import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Redis from 'ioredis';

const ROTULO = '[ready-clock:reset]';
const API_DIR = fileURLToPath(new URL('../../', import.meta.url));
const NODE_ESPERADO = 'v22.23.4';
const HOSTS_LOCAIS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const ARGS = new Set(process.argv.slice(2));

export const PASTA_CONTA =
  process.env.MAWALL_PRONTO_DIR ||
  join(
    process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'),
    'mawall-pronto',
  );
export const CAMINHO_CONTA = join(PASTA_CONTA, 'conta.json');

const BANCO = process.env.MAWALL_PRONTO_BANCO || 'mawall_pronto';
const CONTAINER =
  process.env.MAWALL_PRONTO_CONTAINER || 'restaurant_os_postgres';
const REDIS_INDICE = Number(process.env.MAWALL_PRONTO_REDIS_INDICE || 7);
const PREFIXO_FILA = 'mawall-pronto';

// So roda quando chamado direto: subir.mjs, montar-conta.mjs e
// cenarios-http.mjs importam daqui o caminho e a leitura do conta.json.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((erro) => {
    console.error(
      `${ROTULO} REPROVADO: ${erro instanceof Error ? erro.message : String(erro)}`,
    );
    process.exitCode = 1;
  });
}

async function main() {
  conferirNode();
  const pg = credenciaisDoBanco();
  const redisUrl = urlDoRedis();

  if (await portaAberta(3433)) {
    throw new Error(
      'a API da conta de teste (porta 3433) esta no ar: pare o subir.mjs antes do reset',
    );
  }

  if (!ARGS.has('--so-redis')) {
    await recriarBanco(pg);
    const databaseUrl = urlDoBanco(pg);
    const ambiente = ambienteBase({ DATABASE_URL: databaseUrl });
    await rodar(
      process.execPath,
      [resolverCli('prisma/build/index.js'), 'migrate', 'deploy'],
      ambiente,
      'prisma migrate deploy',
    );
    console.log(`${ROTULO} migracoes aplicadas em ${BANCO}.`);

    const preflight = join(
      API_DIR,
      'dist',
      'database',
      'onda3-schema-preflight.cli.js',
    );
    if (existsSync(preflight)) {
      await rodar(
        process.execPath,
        [preflight, 'strict'],
        ambiente,
        'onda3-schema-preflight strict',
      );
      console.log(`${ROTULO} barreira onda3 strict passou.`);
    } else {
      console.warn(
        `${ROTULO} AVISO: sem dist/ — a barreira onda3 strict nao rodou (rode o build antes para provar).`,
      );
    }

    if (!ARGS.has('--sem-seed')) {
      await rodar(
        process.execPath,
        [resolverCli('tsx/dist/cli.mjs'), 'prisma/seed.ts', '--execute'],
        { ...ambiente, NODE_ENV: 'test' },
        'seed (conta demo vizinha + admin@demo.com)',
      );
      console.log(`${ROTULO} seed aplicado.`);
    }
  }

  const removidas = await limparRedis(redisUrl);
  console.log(
    `${ROTULO} Redis indice ${REDIS_INDICE} limpo (${removidas} chave(s)).`,
  );

  if (!ARGS.has('--so-redis')) {
    gravarContaNova(pg, redisUrl);
    console.log(`${ROTULO} conta.json novo em ${CAMINHO_CONTA}.`);
  }
  console.log(`${ROTULO} OK.`);
}

export function conferirNode() {
  if (process.version !== NODE_ESPERADO) {
    throw new Error(
      `Node ${process.version}; a conta de teste exige ${NODE_ESPERADO} (export PATH=/c/Users/Luiz/.mawall-toolchain/node-v22.23.4-win-x64:$PATH)`,
    );
  }
}

/** Usuario, senha, host e porta do Postgres local, vindos do ambiente. */
function credenciaisDoBanco() {
  let base = null;
  if (process.env.TEST_DATABASE_URL) {
    try {
      base = new URL(process.env.TEST_DATABASE_URL);
    } catch {
      base = null;
    }
  }
  const host =
    process.env.MAWALL_PRONTO_PG_HOST || base?.hostname || '127.0.0.1';
  const porta = process.env.MAWALL_PRONTO_PG_PORTA || base?.port || '5432';
  const usuario =
    process.env.MAWALL_PRONTO_PG_USUARIO ||
    decodeURIComponent(base?.username || '') ||
    'restaurant';
  const senha =
    process.env.MAWALL_PRONTO_PG_SENHA ??
    decodeURIComponent(base?.password || '');
  if (!senha) {
    throw new Error(
      'defina MAWALL_PRONTO_PG_SENHA (ou TEST_DATABASE_URL com a senha do Postgres local)',
    );
  }
  if (!HOSTS_LOCAIS.has(host))
    throw new Error(`o banco precisa ser local (host ${host})`);
  if (!/^mawall_pronto[a-z0-9_]*$/.test(BANCO)) {
    throw new Error(
      `nome de banco recusado: ${BANCO} (precisa comecar com mawall_pronto)`,
    );
  }
  return { host, porta, usuario, senha };
}

function urlDoBanco(pg) {
  const url = new URL(`postgresql://${pg.host}:${pg.porta}/${BANCO}`);
  url.username = pg.usuario;
  url.password = pg.senha;
  url.searchParams.set('schema', 'public');
  return url.toString();
}

function urlDoRedis() {
  const url = new URL(
    process.env.MAWALL_PRONTO_REDIS_URL ||
      `redis://127.0.0.1:6379/${REDIS_INDICE}`,
  );
  if (!HOSTS_LOCAIS.has(url.hostname))
    throw new Error(`o Redis precisa ser local (host ${url.hostname})`);
  if (
    !Number.isSafeInteger(REDIS_INDICE) ||
    REDIS_INDICE <= 0 ||
    REDIS_INDICE > 15
  ) {
    throw new Error(
      `indice de Redis recusado: ${REDIS_INDICE} (nunca o 0, que e o do ambiente do dono)`,
    );
  }
  url.pathname = `/${REDIS_INDICE}`;
  return url;
}

async function recriarBanco(pg) {
  const comandos = [
    `DROP DATABASE IF EXISTS "${BANCO}" WITH (FORCE)`,
    `CREATE DATABASE "${BANCO}"`,
  ];
  const args = [
    'exec',
    '-e',
    'PGPASSWORD',
    CONTAINER,
    'psql',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    pg.usuario,
    '-d',
    'postgres',
  ];
  for (const sql of comandos) args.push('-c', sql);
  await rodar(
    'docker',
    args,
    { ...ambienteBase(), PGPASSWORD: pg.senha },
    `docker exec ${CONTAINER} psql (DROP/CREATE ${BANCO})`,
  );
  console.log(`${ROTULO} banco ${BANCO} recriado no container ${CONTAINER}.`);
}

async function limparRedis(url) {
  const cliente = new Redis(url.toString(), {
    connectTimeout: 2_000,
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  try {
    await cliente.connect();
    const info = await cliente.client('INFO');
    if (!new RegExp(`\\bdb=${REDIS_INDICE}\\b`).test(String(info))) {
      throw new Error(
        `a conexao nao esta no indice ${REDIS_INDICE}: ${String(info).slice(0, 120)}`,
      );
    }
    const antes = await cliente.dbsize();
    await cliente.flushdb();
    return antes;
  } finally {
    cliente.disconnect();
  }
}

/** Segredos aleatorios desta rodada. Ficam so no conta.json. */
function segredosNovos() {
  const hex = () => randomBytes(32).toString('hex');
  return {
    JWT_ACCESS_SECRET: hex(),
    JWT_REFRESH_SECRET: hex(),
    MFA_ENCRYPTION_KEY: hex(),
    SECRETS_MASTER_KEY: hex(),
    PUBLIC_STORE_TOKEN_SECRET: hex(),
    PUBLIC_STORE_IP_HASH_SALT: hex(),
    // 32 bytes em base64 (`/^[A-Za-z0-9+/]{43}=$/`, production-deploy-preflight).
    IFOOD_PRODUCTION_GRANT_KEY: randomBytes(32).toString('base64'),
    IFOOD_PLATFORM_CLIENT_ID: `cliente-falso-${randomBytes(6).toString('hex')}`,
    IFOOD_PLATFORM_CLIENT_SECRET: randomBytes(24).toString('base64url'),
    NINETYNINE_FOOD_APP_ID: String(
      5_000_000_000 + Math.floor(Math.random() * 1_000_000_000),
    ),
    NINETYNINE_FOOD_APP_SECRET: randomBytes(24).toString('base64url'),
  };
}

function gravarContaNova(pg, redisUrl) {
  mkdirSync(PASTA_CONTA, { recursive: true });
  if (existsSync(CAMINHO_CONTA)) {
    renameSync(CAMINHO_CONTA, join(PASTA_CONTA, 'conta.anterior.json'));
  }
  const conta = {
    versao: 1,
    criadoEm: new Date().toISOString(),
    banco: { nome: BANCO, url: urlDoBanco(pg), container: CONTAINER },
    redis: {
      url: redisUrl.toString(),
      indice: REDIS_INDICE,
      prefixo: PREFIXO_FILA,
    },
    segredos: segredosNovos(),
    parceiros: {
      ifood: { url: 'http://127.0.0.1:3999', merchantIdMarcaA: randomUUID() },
      noventaENove: { url: 'http://127.0.0.1:3998' },
    },
    apiUrl: 'http://127.0.0.1:3433/api',
    painelUrl: 'http://localhost:5273',
    controleUrl: 'http://127.0.0.1:3434',
    atalhos: [],
  };
  gravarJson(CAMINHO_CONTA, conta);
}

export function gravarJson(caminho, valor) {
  const temporario = `${caminho}.${process.pid}.tmp`;
  writeFileSync(temporario, `${JSON.stringify(valor, null, 2)}\n`, 'utf8');
  renameSync(temporario, caminho);
}

export function lerConta() {
  if (!existsSync(CAMINHO_CONTA)) {
    throw new Error(`${CAMINHO_CONTA} nao existe: rode reset.mjs primeiro`);
  }
  return JSON.parse(readFileSync(CAMINHO_CONTA, 'utf8'));
}

function resolverCli(relativo) {
  const caminho = join(API_DIR, 'node_modules', ...relativo.split('/'));
  if (!existsSync(caminho))
    throw new Error(`nao achei ${caminho} (instalacao do worktree?)`);
  return caminho;
}

/** Ambiente minimo do Windows + o que o passo pede (nada herdado a esmo). */
export function ambienteBase(extra = {}) {
  const manter = [
    'PATH',
    'Path',
    'SystemRoot',
    'SYSTEMROOT',
    'windir',
    'TEMP',
    'TMP',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'HOMEDRIVE',
    'HOMEPATH',
    'ComSpec',
    'PATHEXT',
    'ProgramData',
    'ProgramFiles',
    'DOCKER_HOST',
  ];
  const base = {};
  for (const chave of manter)
    if (process.env[chave] !== undefined) base[chave] = process.env[chave];
  return { ...base, ...extra };
}

function rodar(comando, args, ambiente, rotulo) {
  return new Promise((resolve, reject) => {
    const filho = spawn(comando, args, {
      cwd: API_DIR,
      env: ambiente,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saida = '';
    const juntar = (parte) => {
      saida += parte.toString('utf8');
      if (saida.length > 64 * 1024) saida = saida.slice(-64 * 1024);
    };
    filho.stdout.on('data', juntar);
    filho.stderr.on('data', juntar);
    filho.on('error', (erro) =>
      reject(new Error(`${rotulo}: ${erro.message}`)),
    );
    filho.on('exit', (codigo) => {
      if (codigo === 0) resolve(saida);
      else
        reject(
          new Error(
            `${rotulo} saiu com ${codigo}\n${ocultarSenhas(saida).slice(-4_000)}`,
          ),
        );
    });
  });
}

export function ocultarSenhas(texto) {
  return texto.replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/g, '$1***@');
}

export function portaAberta(porta) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port: porta });
    socket.setTimeout(500);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
  });
}
