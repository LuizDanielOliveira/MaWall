'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { decodeEscPos, validateRole, validatePrinterName } = require('./security.cjs');
const { updateReadiness } = require('./update-readiness.cjs');
const DUPLICATE_WINDOW_MS = 30_000;

class PrintService {
  // `systemName` só muda o nome do sistema na mensagem ("no Mac"); o padrão mantém o texto do Windows.
  constructor({ store, listPrinters, submitRaw, now = Date.now, duplicateWindowMs = DUPLICATE_WINDOW_MS, systemName = 'Windows' }) {
    this.store = store;
    this.systemName = systemName;
    this.readPrinters = listPrinters;
    this.submitRaw = submitRaw;
    this.now = now;
    this.duplicateWindowMs = duplicateWindowMs;
    this.inflight = new Map();
    this.updatePending = false;
  }

  prepareUpdate() {
    const readiness = updateReadiness({ journal: this.store.getJournal(), inflight: this.inflight.size });
    if (readiness.ready) this.updatePending = true;
    return readiness;
  }

  cancelUpdate() { this.updatePending = false; }

  async listPrinters() {
    const printers = await this.readPrinters();
    return printers.flatMap((printer) => {
      try { validatePrinterName(printer.name); } catch { return []; }
      return [{ name: printer.name, displayName: String(printer.displayName || printer.name).slice(0, 256),
        isDefault: printer.isDefault === true, status: Number.isFinite(printer.status) ? printer.status : 0 }];
    });
  }

  getRoutes() { return this.store.getRoutes(); }

  async setRoute(role, printerName) {
    validateRole(role);
    if (this.inflight.size) throw new Error('Aguarde o envio em andamento antes de alterar impressoras.');
    if (printerName !== null) {
      validatePrinterName(printerName);
      if (!(await this.listPrinters()).some((printer) => printer.name === printerName)) {
        throw new Error(`A impressora selecionada não está instalada no ${this.systemName}.`);
      }
    }
    if (this.inflight.size) throw new Error('Aguarde o envio em andamento antes de alterar impressoras.');
    return this.store.setRoute(role, printerName);
  }

  printEscPos(base64, role) {
    const bytes = decodeEscPos(base64, role);
    return this.enqueue(bytes, role, 'receipt');
  }

  printEscPosTo(base64, role, expectedPrinterName) {
    const bytes = decodeEscPos(base64, role);
    validatePrinterName(expectedPrinterName);
    // No await between checking and enqueueing: another Settings window cannot
    // change the route after the server reserved a particular physical queue.
    if (this.getRoutes()[role] !== expectedPrinterName) throw new Error('O destino da impressão mudou. Confira a comanda e a impressora antes de reenviar.');
    return this.enqueue(bytes, role, 'receipt');
  }

  printTest(base64, role) {
    return this.enqueue(decodeEscPos(base64, role), role, 'printer-test');
  }

  openDrawer(expectedPrinterName) {
    validatePrinterName(expectedPrinterName);
    if (this.getRoutes().cashier !== expectedPrinterName) throw new Error('O destino de caixa mudou. Confira e confirme novamente.');
    // Only the local, confirmed IPC handler reaches this fixed hardware operation.
    return this.enqueue(Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]), 'cashier', 'drawer');
  }

  enqueue(bytes, role, kind) {
    if (this.updatePending) throw new Error('Aguarde ou cancele a atualização antes de imprimir.');
    const printerName = this.getRoutes()[role];
    if (!printerName) throw new Error('Selecione a impressora desta função em Dispositivos.');
    const fingerprint = createHash('sha256').update(kind).update('\0').update(role).update('\0').update(printerName).update('\0').update(bytes).digest('hex');
    const active = this.inflight.get(fingerprint);
    if (active) return active.then((result) => ({ ...result, duplicate: true }));
    if (this.inflight.size >= 4) throw new Error('Há envios em andamento. Aguarde antes de enviar outro documento.');
    const operation = this.run({ base64: bytes.toString('base64'), role, kind, printerName, fingerprint }).finally(() => this.inflight.delete(fingerprint));
    this.inflight.set(fingerprint, operation);
    return operation;
  }

  async run({ base64, role, kind, printerName, fingerprint }) {
    if (!(await this.listPrinters()).some((printer) => printer.name === printerName)) {
      throw new Error('A impressora configurada não está instalada. Confira Dispositivos.');
    }
    const now = this.now();
    const journal = this.store.getJournal().reverse();
    // Server-generated issue timestamps can change the bytes of the same receipt.
    // Until document IDs are authenticated end to end, unresolved receipts block the
    // whole selected queue. Drawer uncertainty is independent and survives route changes.
    const pending = journal.find((attempt) => ['uncertain', 'submitting'].includes(attempt.status) &&
      ((kind === 'receipt' && attempt.kind === 'receipt' && attempt.printerName === printerName) ||
       (kind === 'drawer' && attempt.kind === 'drawer')));
    if (pending) return { attemptId: pending.attemptId,
      status: pending.fingerprint === fingerprint ? 'uncertain' : 'blocked', duplicate: true };
    const previous = journal.find((attempt) => attempt.fingerprint === fingerprint &&
      (attempt.status === 'uncertain' || attempt.status === 'submitting' ||
       (attempt.status === 'submitted' && now - attempt.updatedAt < this.duplicateWindowMs)));
    if (previous) return { attemptId: previous.attemptId,
      status: previous.status === 'submitted' ? 'submitted' : 'uncertain', duplicate: true };
    const attemptId = randomUUID();
    // Durable write must succeed BEFORE touching a printer. A crash can never cause replay.
    this.store.append({ attemptId, fingerprint, role, kind, printerName, status: 'submitting', createdAt: now, updatedAt: now });
    let status = 'uncertain';
    try {
      const result = await this.submitRaw({ base64, printerName, attemptId });
      if (result?.status === 'submitted') status = 'submitted';
    } catch {
      // Once a child process starts, a failure does not prove that no bytes reached the spooler.
    }
    try { this.store.update(attemptId, status); }
    catch { status = 'uncertain'; } // The persisted submitting record recovers as uncertain.
    return { attemptId, status, duplicate: false };
  }

  getJournal() {
    return this.store.getJournal().reverse().map(({ fingerprint, ...metadata }) => metadata);
  }

  acknowledge(attemptId) {
    if (typeof attemptId !== 'string' || !/^[a-f0-9-]{36}$/.test(attemptId)) throw new Error('Tentativa inválida.');
    if (this.inflight.size) throw new Error('Aguarde os envios em andamento.');
    const attempt = this.store.getJournal().find((entry) => entry.attemptId === attemptId);
    if (!attempt || !['uncertain', 'submitting'].includes(attempt.status)) throw new Error('Tentativa não está pendente de conferência.');
    this.store.update(attemptId, 'acknowledged');
  }
}

module.exports = { PrintService, DUPLICATE_WINDOW_MS };
