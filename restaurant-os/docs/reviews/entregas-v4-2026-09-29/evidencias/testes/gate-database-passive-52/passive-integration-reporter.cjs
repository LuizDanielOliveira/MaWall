const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { performance, PerformanceObserver } = require('node:perf_hooks');

// Diagnostic instrumentation only: no forced GC, forceExit, handle detector,
// test selection, timeout, worker or assertion changes. Does not certify gate52.
module.exports = class PassiveIntegrationReporter {
  constructor() {
    this.output = process.env.V4_PASSIVE_REPORT_PATH;
    if (!this.output || !path.isAbsolute(this.output))
      throw new Error('V4_PASSIVE_REPORT_PATH must be an explicit absolute file');
    this.gc = { count: 0, durationMs: 0 };
    this.observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        this.gc.count++;
        this.gc.durationMs += entry.duration;
      }
    });
    this.observer.observe({ entryTypes: ['gc'] });
    this.data = {
      mode: 'passive-diagnostic-not-original-gate',
      pid: process.pid,
      node: process.version,
      timezone: process.env.TZ,
      startedAt: new Date().toISOString(),
      complete: false,
      suites: [],
    };
    this.timer = setInterval(() => this.save(), 15000);
    this.timer.unref();
    this.save();
  }
  onTestStart(test) {
    this.activeStarted = performance.now();
    this.data.activeSuite = this.relative(test.path);
    this.data.activeStartedAt = new Date().toISOString();
    this.save();
  }
  onTestResult(test, result, aggregate) {
    this.data.suites.push({
      path: this.relative(test.path),
      startedAt: this.data.activeStartedAt,
      completedAt: new Date().toISOString(),
      elapsedMs: performance.now() - this.activeStarted,
      jestRuntimeMs: result.perfStats?.runtime,
      status: result.testExecError || result.numFailingTests ? 'failed' : 'passed',
      passed: result.numPassingTests,
      failed: result.numFailingTests,
      pending: result.numPendingTests,
      memory: process.memoryUsage(),
      gc: { ...this.gc },
      cpu: process.cpuUsage(),
    });
    delete this.data.activeSuite;
    this.data.summary = this.summary(aggregate);
    this.save();
  }
  onRunComplete(_contexts, aggregate) {
    clearInterval(this.timer);
    this.observer.disconnect();
    this.data.complete = true;
    this.data.finishedAt = new Date().toISOString();
    this.data.summary = this.summary(aggregate);
    this.save();
  }
  summary(value) {
    return {
      totalSuites: value.numTotalTestSuites,
      passedSuites: value.numPassedTestSuites,
      failedSuites: value.numFailedTestSuites,
      totalTests: value.numTotalTests,
      passedTests: value.numPassedTests,
      failedTests: value.numFailedTests,
      pendingTests: value.numPendingTests,
    };
  }
  relative(value) {
    return path.relative(process.cwd(), value).split(path.sep).join('/');
  }
  save() {
    Object.assign(this.data, {
      updatedAt: new Date().toISOString(),
      memory: process.memoryUsage(),
      freePhysicalMemory: os.freemem(),
      totalPhysicalMemory: os.totalmem(),
      cpu: process.cpuUsage(),
      gc: { ...this.gc },
    });
    fs.mkdirSync(path.dirname(this.output), { recursive: true });
    const temporary = this.output + '.writing';
    fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2) + '\n');
    fs.renameSync(temporary, this.output);
  }
};
