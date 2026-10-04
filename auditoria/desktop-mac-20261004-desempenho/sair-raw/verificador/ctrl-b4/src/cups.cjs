'use strict';

// Impressão RAW no Mac: os bytes ESC/POS vão para a fila do CUPS pelo `lp` do sistema, sem
// shell e sem filtro (`-o raw`). É o par do raw-print.ps1 do Windows e segue a mesma regra:
// a aceitação pela fila NÃO prova papel, e qualquer resultado que não seja "a fila aceitou o
// trabalho" vira "incerto" — nunca "não saiu". Quem decide repetir é o operador, depois de
// conferir em Dispositivos; nada aqui tenta de novo.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Caminho fixo, como o powershell.exe do Windows: nunca procurar `lp` no PATH do usuário.
const LP_PATH = '/usr/bin/lp';
const TIMEOUT_MS = 20_000;
const MAX_OUTPUT = 2048;
const MAX_BYTES = 256 * 1024;
const ATTEMPT_ID = /^[a-f0-9-]{36}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
// Ambiente mínimo e fixo: LC_ALL=C deixa a resposta do lp em inglês ("request id is …") e,
// sem HOME, o ~/.cups/lpoptions do usuário não muda cópias ou opções de um envio RAW.
const LP_ENV = Object.freeze({ PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C', LC_ALL: 'C' });

/**
 * Regra do próprio CUPS para nome de fila (até 127 caracteres, sem espaço, "/", "\", "#",
 * aspas ou "?"), mais uma nossa: nunca começar com "-". O nome já viaja como argumento
 * separado, sem shell; a regra existe para que nenhuma fila pareça uma opção do lp.
 */
function isCupsQueueName(name) {
  return typeof name === 'string' && /^(?!-)[^\s/\\#'"?\x00-\x1f\x7f]{1,127}$/u.test(name);
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * O lp aceitou o trabalho quando sai com 0 e informa o id "<fila>-<número>". Procurar o id,
 * e não a frase, vale também se o CUPS responder traduzido ("o id da requisição é …").
 */
function acceptedJob(stdout, queue) {
  return new RegExp(`(?:^|\\s)${escapeRegExp(queue)}-\\d+(?:\\s|$)`, 'm').test(stdout);
}

function decodeBytes(base64) {
  if (typeof base64 !== 'string' || !base64 || base64.length > Math.ceil(MAX_BYTES / 3) * 4 || !BASE64.test(base64)) return null;
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > MAX_BYTES || bytes.toString('base64') !== base64) return null;
  return bytes;
}

function createCupsSubmitter({ lpPath = LP_PATH, spawnProcess = spawn, fileSystem = fs, tempRoot = os.tmpdir(),
  timeoutMs = TIMEOUT_MS } = {}) {
  return ({ printerName, base64, attemptId }) => new Promise((resolve) => {
    let child;
    let settled = false;
    let stdout = '';
    let timer;
    let directory = null;
    // O arquivo temporário existe só enquanto o lp o lê; ele é apagado em qualquer desfecho.
    const cleanup = () => {
      if (!directory) return;
      const target = directory;
      directory = null;
      try { fileSystem.rmSync(target, { recursive: true, force: true }); } catch { /* A pasta temporária do sistema é limpa depois. */ }
    };
    const finish = (status) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ status });
    };
    const bytes = decodeBytes(base64);
    // Entrada inválida não chega ao lp. O resultado é "incerto", como no script do Windows:
    // o PrintService já gravou a tentativa, e só o operador a libera.
    if (!isCupsQueueName(printerName) || typeof attemptId !== 'string' || !ATTEMPT_ID.test(attemptId) || !bytes) {
      finish('uncertain');
      return;
    }
    try {
      // mkdtemp cria a pasta só para este usuário (0700); o arquivo nasce 0600 e nunca é reaproveitado.
      directory = fileSystem.mkdtempSync(path.join(tempRoot, 'mawall-print-'));
      const file = path.join(directory, 'job.bin');
      fileSystem.writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' });
      // Comando e opções fixos; a fila e o título (o id da tentativa, como no Windows) são
      // argumentos separados. O caminho é absoluto, então nunca é lido como opção.
      child = spawnProcess(lpPath, ['-d', printerName, '-t', `MaWall ${attemptId}`, '-o', 'raw', file], {
        shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: { ...LP_ENV },
      });
      timer = setTimeout(() => { finish('uncertain'); child.kill(); }, timeoutMs);
      child.on('error', () => finish('uncertain'));
      child.stderr.on('data', () => {}); // Nunca registrar o erro do lp: ele pode citar a fila ou o arquivo.
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
        if (stdout.length > MAX_OUTPUT) { finish('uncertain'); child.kill(); }
      });
      child.on('close', (code) => finish(code === 0 && acceptedJob(stdout, printerName) ? 'submitted' : 'uncertain'));
    } catch { finish('uncertain'); }
  });
}

module.exports = { LP_PATH, LP_ENV, TIMEOUT_MS, isCupsQueueName, acceptedJob, createCupsSubmitter };
