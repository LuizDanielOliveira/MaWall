import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createDevConsole } from './dev-console.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const job = (extra = {}) => ({
  timestamp: '2026-09-08T20:43:54.000Z',
  level: 'info',
  context: 'BackgroundJobsService',
  event: 'background_job_completed',
  queue: 'background-v1',
  job: 'integration.sync',
  attempts: 1,
  executed: true,
  ...extra,
});
const scope = (extra = {}) => ({
  level: 'info',
  context: 'TenantSystemScope',
  event: 'system_scope_entered',
  nameFingerprint: hash('background-job-coordination'),
  ownerFingerprint: hash('BackgroundJobLeaseService.databaseBoundary'),
  reason: 'Coordenar exclusivamente o journal global de leases duraveis',
  ...extra,
});

function harness(options = {}) {
  let time = 0;
  const writes = [];
  const archived = [];
  const output = createDevConsole({
    write: (line, channel) => writes.push({ line, channel }),
    archive: (line) => {
      archived.push(line);
      return true;
    },
    now: () => time,
    ...options,
  });
  return {
    ...output,
    writes,
    archived,
    setTime: (next) => {
      time = next;
    },
  };
}

test('1000 recurring records retain every exact audit line and use one summary', () => {
  const output = harness();
  const lines = Array.from({ length: 1000 }, (_, index) =>
    JSON.stringify(
      index < 500
        ? scope({ requestId: `request-${index}`, traceId: `trace-${index}` })
        : job({ executed: index < 900, executionRefFingerprint: `${index}` }),
    ),
  );
  for (const line of lines) output.accept(line);
  assert.deepEqual(output.archived, lines);
  assert.equal(output.writes.length, 1);
  assert.match(output.writes[0].line, /resumo a cada 30 s/);
  output.flush();
  assert.equal(output.writes.length, 2);
  assert.match(output.writes[1].line, /500 jobs concluídos/);
  assert.match(output.writes[1].line, /400 executados, 100 sem execução/);
  assert.match(output.writes[1].line, /500 entradas de escopo/);
  output.flush();
  assert.equal(output.writes.length, 2);
});

test('only the reviewed execution scope and exact reason are grouped', () => {
  const output = harness();
  const reviewed = scope({
    nameFingerprint: hash('background-job-execution'),
    ownerFingerprint: hash('BackgroundJobProcessor.process'),
    reason: 'Executar job global allowlisted projection.catch-up',
  });
  output.accept(JSON.stringify(reviewed));
  output.flush();
  assert.equal(output.archived.length, 1);
  assert.match(output.writes.at(-1).line, /1 entradas de escopo/);
});

test('unknown, platform and mismatched scopes, errors, retries and failures remain verbatim', () => {
  const output = harness();
  const records = [
    scope({ nameFingerprint: hash('platform-administration') }),
    scope({ ownerFingerprint: hash('UnknownOwner') }),
    scope({ reason: 'Outro motivo operacional permitido' }),
    scope({ context: 'AnotherLogger' }),
    scope({ level: 'warn' }),
    scope({ level: 'error' }),
    scope({
      nameFingerprint: hash('background-job-execution'),
      ownerFingerprint: hash('BackgroundJobProcessor.process'),
      reason: 'Executar job global allowlisted unreviewed.job',
    }),
    job({ job: 'new.unknown-job' }),
    job({ attempts: 2 }),
    job({ attempts: 0 }),
    job({ attempts: '1' }),
    job({ executed: 'true' }),
    job({ event: 'background_job_failed' }),
    job({ context: 'UnknownLogger' }),
    job({ level: 'error' }),
    job({ level: 'fatal' }),
  ];
  const lines = [
    ...records.map((record) => JSON.stringify(record)),
    'Starting compilation in watch mode...',
    '{invalid JSON',
    'null',
    '[]',
    '',
  ];
  for (const line of lines) output.accept(line);
  output.flush();
  assert.deepEqual(
    output.writes,
    lines.map((line) => ({ line, channel: 'stdout' })),
  );
  assert.deepEqual(output.archived, []);
});

test('stderr is untouched even if it contains an otherwise recurring record', () => {
  const output = harness();
  const lines = [
    JSON.stringify(job()),
    JSON.stringify(scope()),
    'Error: connection closed',
  ];
  for (const line of lines) output.accept(line, 'stderr');
  output.flush();
  assert.deepEqual(
    output.writes,
    lines.map((line) => ({ line, channel: 'stderr' })),
  );
  assert.deepEqual(output.archived, []);
});

test('failed or throwing archive falls back to the exact original without counting it', () => {
  for (const archive of [
    () => false,
    () => {
      throw new Error('disk full');
    },
  ]) {
    const output = harness({ archive });
    const lines = [
      JSON.stringify(job()),
      JSON.stringify(scope()),
      JSON.stringify({ level: 'info', event: 'api.ready', port: 3333 }),
    ];
    for (const line of lines) output.accept(line);
    output.flush();
    assert.deepEqual(
      output.writes,
      lines.map((line) => ({ line, channel: 'stdout' })),
    );
  }
});

test('archive interruption shows originals and recovery resumes without double counting', () => {
  const archived = [];
  let available = true;
  const output = harness({
    archive: (line) => {
      if (!available) return false;
      archived.push(line);
      return true;
    },
  });
  const first = JSON.stringify(job({ executionRefFingerprint: 'first' }));
  const fallback = JSON.stringify(job({ executionRefFingerprint: 'fallback' }));
  const last = JSON.stringify(job({ executionRefFingerprint: 'last' }));
  output.accept(first);
  available = false;
  output.accept(fallback);
  available = true;
  output.accept(last);
  output.flush();
  assert.deepEqual(archived, [first, last]);
  assert.equal(output.writes[1].line, fallback);
  assert.match(output.writes[2].line, /2 jobs concluídos/);
  assert.equal(output.writes.length, 3);
});

test('a window flushes on the next line after 30 seconds and a final flush keeps the tail', () => {
  const output = harness();
  output.accept(JSON.stringify(job()));
  output.setTime(29_999);
  output.accept(JSON.stringify(job()));
  assert.equal(output.writes.length, 1);
  output.setTime(30_000);
  output.accept('compiler status');
  assert.match(output.writes[1].line, /2 jobs concluídos/);
  assert.equal(output.writes[2].line, 'compiler status');
  output.accept(JSON.stringify(scope()));
  output.setTime(31_000);
  output.accept(JSON.stringify(job({ executed: false })));
  assert.equal(output.writes.length, 3);
  output.flush();
  assert.match(
    output.writes[3].line,
    /1 jobs concluídos \(0 executados, 1 sem execução\); 1 entradas/,
  );
  output.flush();
  assert.equal(output.writes.length, 4);
});

test('archive succeeds before any log is replaced or condensed', () => {
  const events = [];
  const output = createDevConsole({
    write: (line) => events.push(['write', line]),
    archive: (line) => {
      events.push(['archive', line]);
      return true;
    },
    now: () => 0,
  });
  const line = JSON.stringify(scope());
  output.accept(line);
  assert.deepEqual(events[0], ['archive', line]);
  assert.equal(events[1][0], 'write');
});

test('ready shows the listening URL only for an archived, valid info record on stdout', () => {
  const output = harness();
  const line = JSON.stringify({
    level: 'info',
    event: 'api.ready',
    port: 3333,
  });
  output.accept(line);
  assert.deepEqual(output.archived, [line]);
  assert.deepEqual(output.writes, [
    {
      line: 'API iniciada em http://localhost:3333/api — mantenha este terminal aberto.',
      channel: 'stdout',
    },
  ]);
  const malformed = [0, -1, 65_536, '3333', 3333.5, undefined].map((port) =>
    JSON.stringify({ level: 'info', event: 'api.ready', port }),
  );
  malformed.push(
    JSON.stringify({ level: 'error', event: 'api.ready', port: 3333 }),
  );
  for (const raw of malformed) output.accept(raw);
  output.accept(line, 'stderr');
  output.flush();
  assert.deepEqual(output.archived, [line]);
  assert.deepEqual(output.writes.slice(1), [
    ...malformed.map((raw) => ({ line: raw, channel: 'stdout' })),
    { line, channel: 'stderr' },
  ]);
});
