/** Offline, synthetic-only comparison; never invokes an AI provider. */
import { PDFDocument } from 'pdf-lib';
import { createHash } from 'node:crypto';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { parseChatPdfPages } from '../chat/chat-pdf-budget';
import { pdfBudgetCorpus } from '../chat/test-support/pdf-budget-corpus';

async function main() {
  const corpus = await pdfBudgetCorpus();
  const samples: unknown[] = [];
  for (const fixture of corpus)
    for (const mode of ['in-process', 'bounded-worker'] as const) {
      const delay = monitorEventLoopDelay({ resolution: 10 });
      delay.enable();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const started = performance.now();
      const cpu = process.cpuUsage();
      const rssBefore = process.memoryUsage().rss;
      let sampledPeakRss = rssBefore;
      const sample = setInterval(() => {
        sampledPeakRss = Math.max(sampledPeakRss, process.memoryUsage().rss);
      }, 10);
      let pages: number | null = null;
      try {
        pages =
          mode === 'in-process'
            ? (
                await PDFDocument.load(fixture.bytes, {
                  ignoreEncryption: false,
                  updateMetadata: false,
                  throwOnInvalidObject: true,
                })
              ).getPageCount()
            : await parseChatPdfPages(fixture.bytes);
      } catch {
        /* malformed fixture must be refused */
      }
      const wallMs = performance.now() - started;
      const usedCpu = process.cpuUsage(cpu);
      await new Promise((resolve) => setTimeout(resolve, 20));
      clearInterval(sample);
      sampledPeakRss = Math.max(sampledPeakRss, process.memoryUsage().rss);
      delay.disable();
      samples.push({
        fixture: fixture.id,
        sha256: createHash('sha256').update(fixture.bytes).digest('hex'),
        mode,
        inputBytes: fixture.bytes.length,
        pages,
        expectedPages: fixture.pages,
        valid: pages === fixture.pages,
        wallMs,
        cpuMs: (usedCpu.user + usedCpu.system) / 1_000,
        rssBefore,
        sampledPeakProcessRss: sampledPeakRss,
        eventLoopMaxMs: delay.max / 1e6,
      });
      if (pages !== fixture.pages)
        throw new Error(`PDF corpus regression: ${fixture.id}/${mode}`);
    }
  const result = {
    schemaVersion: 1,
    observedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0]?.model,
    status: 'passed',
    samples,
    limits: [
      'One local sample per fixture/mode, no p95 or production claim.',
      'RSS is sampled whole-process memory, not a hard OS memory limit; JS heap capped per worker.',
      'PDF deadline includes worker startup; isolation trades latency for bounded CPU and cancellation.',
      'Benign corpus is not exhaustive coverage of adversarial PDF structures.',
    ],
  };
  const output = process.argv[process.argv.indexOf('--output') + 1];
  if (!process.argv.includes('--output') || !output)
    throw new Error('Use --output <path>');
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`);
}
void main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'PDF benchmark failed',
  );
  process.exitCode = 1;
});
