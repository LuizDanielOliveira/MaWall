import { createHash } from 'node:crypto';

const WINDOW_MS = 30_000;

// Deliberately closed: new jobs and scope owners remain visible until reviewed.
const JOBS = new Set([
  'projection.catch-up',
  'deadline.scan',
  'operational-load.capture',
  'operational-alerts.scan',
  'public-order.expire',
  'payment.reconcile',
  'sinapse.outcome.evaluate',
  'sinapse.pattern.refresh',
  'sinapse.consolidation.run',
  'sinapse.initiative.scan',
  'outbox.relay',
  'webhook.delivery',
  'integration.sync',
]);

const fingerprint = (value) => createHash('sha256').update(value).digest('hex');

const COORDINATION_NAME = fingerprint('background-job-coordination');
const COORDINATION_OWNER = fingerprint(
  'BackgroundJobLeaseService.databaseBoundary',
);
const EXECUTION_NAME = fingerprint('background-job-execution');
const EXECUTION_OWNER = fingerprint('BackgroundJobProcessor.process');
const EXECUTION_REASONS = new Set(
  [...JOBS].map((job) => `Executar job global allowlisted ${job}`),
);

function classify(record) {
  if (record.level !== 'info') return null;
  if (
    record.event === 'background_job_completed' &&
    record.context === 'BackgroundJobsService' &&
    JOBS.has(record.job) &&
    typeof record.executed === 'boolean' &&
    record.attempts === 1
  ) {
    return record.executed ? 'executed' : 'skipped';
  }
  if (
    record.event === 'system_scope_entered' &&
    record.context === 'TenantSystemScope'
  ) {
    if (
      record.nameFingerprint === COORDINATION_NAME &&
      record.ownerFingerprint === COORDINATION_OWNER &&
      record.reason ===
        'Coordenar exclusivamente o journal global de leases duraveis'
    ) {
      return 'scope';
    }
    if (
      record.nameFingerprint === EXECUTION_NAME &&
      record.ownerFingerprint === EXECUTION_OWNER &&
      EXECUTION_REASONS.has(record.reason)
    ) {
      return 'scope';
    }
  }
  if (
    record.event === 'api.ready' &&
    Number.isInteger(record.port) &&
    record.port >= 1 &&
    record.port <= 65_535
  ) {
    return 'ready';
  }
  return null;
}

/**
 * Presentation only: the API's JSON audit stream is never changed. Each line
 * replaced here must first be accepted by the local archive. A failed
 * archive falls back to the untouched line; stderr is always untouched.
 *
 * No timer or per-request collection: three counters and one window timestamp
 * remain bounded regardless of the number of jobs, traces or audit entries.
 */
export function createDevConsole({ write, archive, now = Date.now }) {
  let executed = 0;
  let skipped = 0;
  let scopes = 0;
  let windowStart = null;
  let announced = false;

  function flush() {
    if (executed + skipped + scopes === 0) return;
    write(
      `[dev] Tarefas recorrentes: ${executed + skipped} jobs concluídos ` +
        `(${executed} executados, ${skipped} sem execução); ` +
        `${scopes} entradas de escopo. Detalhes no arquivo de log.`,
      'stdout',
    );
    executed = 0;
    skipped = 0;
    scopes = 0;
    windowStart = null;
  }

  function accept(line, channel = 'stdout') {
    const currentTime = now();
    if (windowStart !== null && currentTime - windowStart >= WINDOW_MS) {
      flush();
    }

    let record;
    if (channel === 'stdout') {
      try {
        record = JSON.parse(line);
      } catch {
        // Compiler output, prompts and non-JSON dependencies stay verbatim.
      }
    }
    const kind =
      record && typeof record === 'object' && !Array.isArray(record)
        ? classify(record)
        : null;
    if (!kind) {
      write(line, channel);
      return;
    }

    let archived = false;
    try {
      archived = archive(line) === true;
    } catch {
      // A broken disk/archive must never cause a lost audit or hide a log.
    }
    if (!archived) {
      write(line, channel);
      return;
    }

    if (kind === 'ready') {
      write(
        `API iniciada em http://localhost:${record.port}/api — mantenha este terminal aberto.`,
        'stdout',
      );
      return;
    }
    if (!announced) {
      write(
        '[dev] Tarefas recorrentes terão resumo a cada 30 s; detalhes preservados no arquivo de log.',
        'stdout',
      );
      announced = true;
    }
    if (windowStart === null) windowStart = currentTime;
    if (kind === 'executed') executed += 1;
    if (kind === 'skipped') skipped += 1;
    if (kind === 'scope') scopes += 1;
  }

  return { accept, flush };
}
