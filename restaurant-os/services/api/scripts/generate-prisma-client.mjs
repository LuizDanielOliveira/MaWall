import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHermeticPrismaGenerateEnvironment } from '../../../scripts/lib/hermetic-prisma-generate.mjs';

// Generate from this checkout before compiling. This phase needs neither a
// running database nor its credentials; the API keeps its original environment.
// Invoking Node directly also avoids shell quoting and .cmd shims on Windows.
const require = createRequire(import.meta.url);
const result = spawnSync(
  process.execPath,
  [require.resolve('prisma/build/index.js'), 'generate', ...process.argv.slice(2)],
  {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: createHermeticPrismaGenerateEnvironment(process.env),
    stdio: 'inherit',
    shell: false,
  },
);

if (result.error) console.error(`Falha ao gerar o Prisma Client: ${result.error.message}`);
process.exitCode = result.status ?? 1;
