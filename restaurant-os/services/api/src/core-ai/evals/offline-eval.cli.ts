import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  parseSinapseEvalDataset,
  runSinapseOfflineEvals,
} from './offline-eval';

function argumentValue(name: string): string | undefined {
  const prefix = `${name}=`;
  return process.argv
    .find((value) => value.startsWith(prefix))
    ?.slice(prefix.length);
}

const datasetPath = resolve(
  process.cwd(),
  argumentValue('--dataset') ?? 'evals/sinapse.v1.json',
);
const jsonOutput = process.argv.includes('--json');

async function main(): Promise<void> {
  const raw = await readFile(datasetPath, 'utf8');
  const dataset = parseSinapseEvalDataset(JSON.parse(raw) as unknown);
  const report = runSinapseOfflineEvals(dataset);

  if (jsonOutput) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(
      [
        `Sinapse eval ${report.datasetVersion}`,
        `  prompt=${report.promptVersion} policy=${report.policyVersion}`,
        `  cases=${report.passedCases}/${report.total} passRate=${(
          report.passRate * 100
        ).toFixed(1)}%`,
        `  securityFailures=${report.securityFailures}`,
        `  p95LatencyMs=${report.p95LatencyMs.toFixed(3)}`,
        `  totalCostCents=${report.totalCostCents}`,
        `  status=${report.passed ? 'PASS' : 'FAIL'}`,
      ].join('\n') + '\n',
    );
    for (const result of report.results.filter((item) => !item.passed)) {
      process.stderr.write(
        `  FAIL ${result.id}: ${result.failures.join('; ')}\n`,
      );
    }
  }

  if (!report.passed) process.exitCode = 1;
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Sinapse eval não executado: ${message}\n`);
  process.exitCode = 1;
});
