import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const AtomicJestReporter = require('./atomic-jest-reporter.cjs');
const { normalizeSummary } = AtomicJestReporter;
const { readJsonIfExists, writeJsonAtomic } = require('./atomic-json.cjs');

test('atomic JSON never exposes partial content and replaces the prior value', () => {
  withTemporaryDirectory((directory) => {
    const target = path.join(directory, 'evidence.json');
    writeJsonAtomic(target, { phase: 'one' });
    assert.deepEqual(readJsonIfExists(target), { phase: 'one' });
    writeJsonAtomic(target, { phase: 'two', complete: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), {
      phase: 'two',
      complete: true,
    });
    assert.deepEqual(fs.readdirSync(directory), ['evidence.json']);
  });
});

test('reporter persists each failed suite before the Jest run completes', () => {
  withTemporaryDirectory((directory) => {
    const target = path.join(directory, 'evidence.json');
    writeJsonAtomic(target, {
      complete: true,
      suites: [{ testFilePath: 'stale.spec.ts' }],
    });
    const reporter = new AtomicJestReporter(
      {},
      { outputPath: target, rootDir: 'C:\\repo\\src' },
    );
    reporter.onRunStart({ startTime: Date.now() - 10 });
    assert.deepEqual(readJsonIfExists(target).suites, []);
    reporter.onTestResult(
      { path: 'C:\\repo\\src\\mail\\mail.spec.ts' },
      {
        testFilePath: 'C:\\repo\\src\\mail\\mail.spec.ts',
        numPassingTests: 0,
        numFailingTests: 1,
        numPendingTests: 0,
        numTodoTests: 0,
        failureMessage: 'expected one but received zero',
        perfStats: { runtime: 42 },
        testResults: [
          {
            title: 'fails closed',
            fullName: 'mail fails closed',
            ancestorTitles: ['mail'],
            status: 'failed',
            duration: 40,
            failureMessages: ['stack and assertion'],
          },
        ],
      },
      {
        success: false,
        numTotalTestSuites: 2,
        numPassedTestSuites: 0,
        numFailedTestSuites: 1,
        numTotalTests: 1,
        numPassedTests: 0,
        numFailedTests: 1,
        numPendingTests: 0,
        numTodoTests: 0,
      },
    );

    const partial = readJsonIfExists(target);
    assert.equal(partial.complete, false);
    assert.equal(partial.suites.length, 1);
    assert.equal(partial.suites[0].status, 'failed');
    assert.equal(
      partial.suites[0].failureMessage,
      'expected one but received zero',
    );
    assert.deepEqual(partial.suites[0].assertions[0].failureMessages, [
      'stack and assertion',
    ]);

    reporter.onRunComplete(new Set(), {
      success: false,
      numTotalTestSuites: 2,
      numPassedTestSuites: 0,
      numFailedTestSuites: 1,
      numTotalTests: 1,
      numPassedTests: 0,
      numFailedTests: 1,
      numPendingTests: 0,
      numTodoTests: 0,
      openHandles: [Object.assign(new Error('timer leak'), { code: 'TIMER' })],
    });
    const complete = readJsonIfExists(target);
    assert.equal(complete.complete, true);
    assert.equal(complete.openHandles[0].message, 'timer leak');
  });
});

test('reporter derives success from completed counters before Jest finalizes its boolean', () => {
  const summary = normalizeSummary({
    // Jest 30.4 ainda entrega false aqui; ele atualiza o campo depois do
    // callback dos reporters.
    success: false,
    numTotalTestSuites: 12,
    numPassedTestSuites: 12,
    numFailedTestSuites: 0,
    numPendingTestSuites: 0,
    numRuntimeErrorTestSuites: 0,
    numTotalTests: 71,
    numPassedTests: 71,
    numFailedTests: 0,
    numPendingTests: 0,
    numTodoTests: 0,
    snapshot: { failure: false },
    wasInterrupted: false,
  });

  assert.equal(summary.success, true);
  assert.equal(summary.jestSuccessAtReporterCallback, false);
});

test('reporter never derives success from incomplete or failed observable state', () => {
  const base = {
    success: false,
    numTotalTestSuites: 1,
    numPassedTestSuites: 1,
    numFailedTestSuites: 0,
    numPendingTestSuites: 0,
    numRuntimeErrorTestSuites: 0,
    numTotalTests: 1,
    numPassedTests: 1,
    numFailedTests: 0,
    numPendingTests: 0,
    numTodoTests: 0,
    snapshot: { failure: false },
  };

  assert.equal(normalizeSummary({ ...base, numFailedTests: 1 }).success, false);
  assert.equal(
    normalizeSummary({ ...base, numPendingTests: 1 }).success,
    false,
  );
  assert.equal(normalizeSummary({ ...base, numTodoTests: 1 }).success, false);
  assert.equal(normalizeSummary({ ...base, runExecError: {} }).success, false);
  assert.equal(
    normalizeSummary({ ...base, wasInterrupted: true }).success,
    false,
  );
  assert.equal(
    normalizeSummary({ ...base, snapshot: { failure: true } }).success,
    false,
  );
  assert.equal(normalizeSummary({ ...base, numTotalTests: 0 }).success, false);
});

test('reporter refuses incomplete passed counters even when failures are zero', () => {
  const base = {
    success: false,
    numTotalTestSuites: 2,
    numPassedTestSuites: 1,
    numFailedTestSuites: 0,
    numPendingTestSuites: 0,
    numRuntimeErrorTestSuites: 0,
    numTotalTests: 2,
    numPassedTests: 2,
    numFailedTests: 0,
    numPendingTests: 0,
    numTodoTests: 0,
    snapshot: { failure: false },
  };

  assert.equal(normalizeSummary(base).success, false);
  assert.equal(
    normalizeSummary({
      ...base,
      numPassedTestSuites: 2,
      numPassedTests: 1,
    }).success,
    false,
  );
});

function withTemporaryDirectory(operation) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'db-reporter-'));
  try {
    return operation(directory);
  } finally {
    // No Windows o antivirus segura o arquivo recem-renomeado por um instante
    // e o rmdir falha com ENOTEMPTY; mesmas tentativas dos testes do desktop.
    fs.rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
}
