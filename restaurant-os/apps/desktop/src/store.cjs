'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validateRoutes, validateRole, validatePrinterName } = require('./security.cjs');
const MAX_HISTORY = 100;
const STATES = new Set(['submitting', 'submitted', 'uncertain', 'acknowledged']);

function validateAttempt(value) {
  if (!value || typeof value !== 'object' || !/^[a-f0-9-]{36}$/.test(value.attemptId) ||
      !/^[a-f0-9]{64}$/.test(value.fingerprint) || !STATES.has(value.status) ||
      !Number.isSafeInteger(value.createdAt) || !Number.isSafeInteger(value.updatedAt) ||
      value.createdAt < 0 || value.updatedAt < value.createdAt) throw new Error('Histórico de impressão inválido.');
  const kind = value.kind ?? 'receipt';
  if (!['receipt', 'printer-test', 'drawer'].includes(kind)) throw new Error('Tipo de tentativa inválido.');
  return {
    attemptId: value.attemptId, fingerprint: value.fingerprint,
    role: validateRole(value.role), kind, printerName: validatePrinterName(value.printerName),
    status: value.status, createdAt: value.createdAt, updatedAt: value.updatedAt,
  };
}

class DesktopStore {
  constructor(directory, { now = Date.now, onChange = null } = {}) {
    this.directory = directory;
    this.file = path.join(directory, 'devices-v1.json');
    this.now = now;
    this.onChange = onChange;
    fs.mkdirSync(directory, { recursive: true });
    this.state = { version: 1, routes: {}, journal: [] };
    if (fs.existsSync(this.file)) {
      if (fs.statSync(this.file).size > 256 * 1024) throw new Error('Arquivo local de dispositivos inválido.');
      const value = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (value.version !== 1 || !Array.isArray(value.journal) || value.journal.length > MAX_HISTORY) {
        throw new Error('Arquivo local de dispositivos inválido.');
      }
      this.state = { version: 1, routes: validateRoutes(value.routes), journal: value.journal.map(validateAttempt) };
      let recovered = false;
      for (const attempt of this.state.journal) {
        if (attempt.status === 'submitting') {
          attempt.status = 'uncertain';
          attempt.updatedAt = Math.max(this.now(), attempt.createdAt);
          recovered = true;
        }
      }
      if (recovered) this.persist(this.state);
    }
  }

  persist(next) {
    const temporary = `${this.file}.tmp`;
    const fd = fs.openSync(temporary, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(next), 'utf8');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, this.file);
    this.state = next;
    // Display only (title bar counts). A display failure never affects the durable write.
    try { this.onChange?.(); } catch { /* ignored */ }
  }

  getRoutes() { return { ...this.state.routes }; }
  setRoute(role, printerName) {
    validateRole(role);
    const routes = this.getRoutes();
    if (printerName === null) delete routes[role];
    else routes[role] = validatePrinterName(printerName);
    this.persist({ ...this.state, routes });
    return this.getRoutes();
  }

  getJournal() { return this.state.journal.map((attempt) => ({ ...attempt })); }
  append(attempt) {
    // Preserve unresolved attempts: once full, ask for review instead of silently losing evidence.
    const journal = this.getJournal();
    if (journal.length >= MAX_HISTORY) {
      const removable = journal.findIndex((entry) => entry.status === 'submitted' || entry.status === 'acknowledged');
      if (removable < 0) throw new Error('Revise as tentativas incertas em Dispositivos antes de imprimir.');
      journal.splice(removable, 1);
    }
    journal.push(validateAttempt(attempt));
    this.persist({ ...this.state, journal });
  }

  update(attemptId, status) {
    if (!STATES.has(status)) throw new Error('Estado de impressão inválido.');
    const journal = this.getJournal();
    const attempt = journal.find((entry) => entry.attemptId === attemptId);
    if (!attempt) throw new Error('Tentativa de impressão não encontrada.');
    attempt.status = status;
    attempt.updatedAt = Math.max(this.now(), attempt.createdAt);
    this.persist({ ...this.state, journal });
  }
}

module.exports = { DesktopStore, MAX_HISTORY, validateAttempt };
