'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const TIMEOUT_MS = 20_000;

function createRawSubmitter({ scriptPath, powershellPath, spawnProcess = spawn, timeoutMs = TIMEOUT_MS }) {
  return ({ printerName, base64, attemptId }) => new Promise((resolve) => {
    let child;
    let settled = false;
    let stdout = '';
    let timer;
    const finish = (status) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status });
    };
    try {
      // The command and script are fixed. Device names and receipt bytes travel only over stdin.
      child = spawnProcess(powershellPath, ['-NoLogo', '-NoProfile', '-NonInteractive',
        '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
        shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      });
      timer = setTimeout(() => { finish('uncertain'); child.kill(); }, timeoutMs);
      child.on('error', () => finish('uncertain'));
      child.stdin.on('error', () => finish('uncertain'));
      child.stderr.on('data', () => {}); // Never log a script error that might contain request data.
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
        if (stdout.length > 2048) { finish('uncertain'); child.kill(); }
      });
      child.on('close', (code) => {
        let message;
        try { message = JSON.parse(stdout.trim()); } catch {}
        finish(code === 0 && message?.status === 'submitted' ? 'submitted' : 'uncertain');
      });
      child.stdin.end(JSON.stringify({ printerName, base64, attemptId }));
    } catch { finish('uncertain'); }
  });
}

function unpackedScriptPath(directory) {
  return path.join(directory, 'raw-print.ps1').replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');
}

module.exports = { createRawSubmitter, unpackedScriptPath, TIMEOUT_MS };
