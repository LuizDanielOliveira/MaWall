import { readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ZodError } from 'zod';
import { reconcileAiCosts } from '../common/cost-reconciliation';

async function main() {
  const args = process.argv.slice(2);
  if (
    args.length !== 2 ||
    !args[0].startsWith('--input=') ||
    !args[1].startsWith('--output=')
  )
    throw new Error('AI_COST_USE_INPUT_AND_OUTPUT');
  const input = resolve(args[0].slice(8)),
    output = resolve(args[1].slice(9));
  if (input === output) throw new Error('AI_COST_OUTPUT_MUST_DIFFER');
  if ((await stat(input)).size > 32 * 1024 * 1024)
    throw new Error('AI_COST_INPUT_TOO_LARGE');
  const report = reconcileAiCosts(
    JSON.parse(await readFile(input, 'utf8')) as unknown,
  );
  await writeFile(output, JSON.stringify(report, null, 2) + '\n', {
    flag: 'wx',
  });
  process.stdout.write(
    `Conciliação local gravada: ${report.groups.length} grupos; sem chamadas ao provider.\n`,
  );
}
void main().catch((error: unknown) => {
  // Never echo untrusted JSON/Zod values or provider/tenant data on failure.
  const code =
    error instanceof ZodError || error instanceof SyntaxError
      ? 'AI_COST_INPUT_INVALID'
      : error instanceof Error &&
          /^(AI_COST_|COST_)[A-Z_]+$/.test(error.message)
        ? error.message
        : 'AI_COST_FILE_OR_INPUT_ERROR';
  process.stderr.write(`${code}\n`);
  process.exitCode = 1;
});
