const path = require('node:path');
const { writeJsonAtomic } = require('./atomic-json.cjs');

class AtomicJestReporter {
  constructor(_globalConfig, options = {}) {
    this.outputPath =
      options.outputPath || process.env.DB_SUITE_DIAGNOSTIC_OUTPUT;
    if (!this.outputPath) {
      throw new Error('DB_SUITE_DIAGNOSTIC_OUTPUT is required');
    }
    this.rootDir = options.rootDir || process.env.DB_SUITE_ROOT_DIR || '';
    this.lastError = null;
    // Cada invocacao do Jest deve substituir qualquer evidencia anterior.
    // O runner mantem seu proprio tombstone em outro arquivo, portanto nao ha
    // estado valido para mesclar aqui.
    this.snapshot = {
      schemaVersion: 1,
      mode: 'diagnostic',
      runId: process.env.DB_SUITE_RUN_ID || null,
      suiteConfig: process.env.DB_SUITE_CONFIG || null,
      databaseName: process.env.DB_SUITE_DATABASE_NAME || null,
      complete: false,
      suites: [],
    };
  }

  onRunStart(aggregatedResults) {
    this.snapshot.phase = 'jest-running';
    this.snapshot.jestStartedAt = toIso(aggregatedResults.startTime);
    this.snapshot.complete = false;
    this.persist();
  }

  onTestResult(test, testResult, aggregatedResults) {
    const suite = normalizeSuiteResult(
      test?.path || testResult.testFilePath,
      testResult,
      this.rootDir,
    );
    const existing = this.snapshot.suites.findIndex(
      (entry) => entry.testFilePath === suite.testFilePath,
    );
    if (existing >= 0) this.snapshot.suites[existing] = suite;
    else this.snapshot.suites.push(suite);
    this.snapshot.summary = normalizeSummary(aggregatedResults);
    this.snapshot.lastCompletedSuite = suite.testFilePath;
    this.snapshot.updatedAt = new Date().toISOString();
    this.persist();
  }

  onRunComplete(_contexts, aggregatedResults) {
    this.snapshot.phase = 'jest-complete';
    this.snapshot.complete = true;
    this.snapshot.jestCompletedAt = new Date().toISOString();
    this.snapshot.summary = normalizeSummary(aggregatedResults);
    this.snapshot.openHandles = (aggregatedResults.openHandles || []).map(
      serializeError,
    );
    this.snapshot.updatedAt = this.snapshot.jestCompletedAt;
    this.persist();
  }

  getLastError() {
    return this.lastError;
  }

  persist() {
    try {
      writeJsonAtomic(this.outputPath, this.snapshot);
      this.lastError = null;
    } catch (error) {
      this.lastError =
        error instanceof Error ? error : new Error(String(error));
      throw this.lastError;
    }
  }
}

function normalizeSuiteResult(testFilePath, result, rootDir) {
  const normalizedPath = rootDir
    ? path
        .relative(rootDir, testFilePath)
        .replaceAll('\\', '/')
        .replaceAll('\\\\', '/')
    : testFilePath;
  const runtimeMs =
    result.perfStats?.runtime ??
    Math.max(0, (result.perfStats?.end || 0) - (result.perfStats?.start || 0));
  return {
    testFilePath: normalizedPath,
    status:
      result.testExecError || result.numFailingTests > 0 ? 'failed' : 'passed',
    runtimeMs,
    memoryUsageBytes: result.memoryUsage ?? null,
    numPassingTests: result.numPassingTests ?? 0,
    numFailingTests: result.numFailingTests ?? 0,
    numPendingTests: result.numPendingTests ?? 0,
    numTodoTests: result.numTodoTests ?? 0,
    failureMessage: result.failureMessage || null,
    testExecError: serializeError(result.testExecError),
    assertions: (result.testResults || []).map((assertion) => ({
      title: assertion.title,
      fullName: assertion.fullName,
      ancestorTitles: assertion.ancestorTitles || [],
      status: assertion.status,
      durationMs: assertion.duration ?? null,
      location: assertion.location || null,
      failureMessages: assertion.failureMessages || [],
    })),
    completedAt: new Date().toISOString(),
  };
}

function normalizeSummary(results) {
  return {
    // Jest 30.4 chama `onRunComplete` antes de finalizar
    // `aggregatedResults.success` (a atribuicao acontece depois que todos os
    // reporters retornam). Persistir esse boolean diretamente tornava toda
    // evidencia verde semanticamente falsa, embora o processo saisse com 0.
    // Derivamos a verdade que ja esta completa no callback; o runner tombstone
    // continua sendo a segunda prova independente do exit code.
    success: observableRunSuccess(results),
    jestSuccessAtReporterCallback: Boolean(results.success),
    numTotalTestSuites: results.numTotalTestSuites ?? 0,
    numPassedTestSuites: results.numPassedTestSuites ?? 0,
    numFailedTestSuites: results.numFailedTestSuites ?? 0,
    numPendingTestSuites: results.numPendingTestSuites ?? 0,
    numRuntimeErrorTestSuites: results.numRuntimeErrorTestSuites ?? 0,
    numTotalTests: results.numTotalTests ?? 0,
    numPassedTests: results.numPassedTests ?? 0,
    numFailedTests: results.numFailedTests ?? 0,
    numPendingTests: results.numPendingTests ?? 0,
    numTodoTests: results.numTodoTests ?? 0,
  };
}

function observableRunSuccess(results) {
  const totalSuites = results.numTotalTestSuites ?? 0;
  const passedSuites = results.numPassedTestSuites ?? 0;
  const totalTests = results.numTotalTests ?? 0;
  const passedTests = results.numPassedTests ?? 0;
  return (
    totalSuites > 0 &&
    passedSuites === totalSuites &&
    totalTests > 0 &&
    passedTests === totalTests &&
    (results.numFailedTestSuites ?? 0) === 0 &&
    (results.numPendingTestSuites ?? 0) === 0 &&
    (results.numRuntimeErrorTestSuites ?? 0) === 0 &&
    (results.numFailedTests ?? 0) === 0 &&
    (results.numPendingTests ?? 0) === 0 &&
    (results.numTodoTests ?? 0) === 0 &&
    !results.runExecError &&
    !results.wasInterrupted &&
    !results.snapshot?.failure
  );
}

function serializeError(error) {
  if (!error) return null;
  return {
    name: error.name || 'Error',
    message: error.message || String(error),
    stack: error.stack || null,
    code: error.code || null,
  };
}

function toIso(value) {
  const timestamp = typeof value === 'number' ? value : Date.now();
  return new Date(timestamp).toISOString();
}

module.exports = AtomicJestReporter;
module.exports.normalizeSuiteResult = normalizeSuiteResult;
module.exports.normalizeSummary = normalizeSummary;
module.exports.observableRunSuccess = observableRunSuccess;
