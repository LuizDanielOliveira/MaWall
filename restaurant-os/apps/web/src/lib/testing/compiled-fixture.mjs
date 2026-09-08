import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');
const helperPath = fileURLToPath(import.meta.url);
const activeOverrides = new Map();

/** Compiled mock modules obtain functions by reference, never by source evaluation. */
export function readCompiledFixtureOverride(fixtureId, specifier) {
  const overrides = activeOverrides.get(fixtureId);
  if (!overrides || !Object.hasOwn(overrides, specifier)) {
    throw new Error('Compiled fixture override is unavailable');
  }
  return overrides[specifier];
}

/**
 * Build the real source into a temporary CommonJS file and load it through
 * Node's ordinary module loader. Only explicitly named dependencies are mocked.
 * The optional source supports geometry instrumentation in existing assertions.
 * Each fixture removes its output, module-cache entry and mock references even
 * when compilation or module initialization fails.
 */
export async function loadCompiledFixture(sourceUrl, {
  source = readFileSync(sourceUrl, 'utf8'), overrides = {},
} = {}) {
  const sourcePath = fileURLToPath(sourceUrl);
  const sourceRequire = createRequire(sourceUrl);
  const directory = mkdtempSync(join(tmpdir(), 'mawall-compiled-fixture-'));
  const outfile = join(directory, 'fixture.cjs');
  const fixtureId = randomUUID();
  activeOverrides.set(fixtureId, overrides);
  try {
    await esbuild.build({
      stdin: {
        contents: source, sourcefile: sourcePath,
        resolveDir: dirname(sourcePath),
        loader: extname(sourcePath) === '.tsx' ? 'tsx' : 'ts',
      },
      outfile, bundle: true, platform: 'node', target: 'node22',
      format: 'cjs', jsx: 'automatic', logLevel: 'silent',
      plugins: [{
        name: 'explicit-test-fixtures',
        setup(build) {
          build.onResolve({ filter: /.*/ }, (args) => {
            if (Object.hasOwn(overrides, args.path)) {
              return { path: args.path, namespace: 'fixture-override' };
            }
            if (args.path === helperPath) return { path: helperPath, external: true };
            if (args.path.endsWith('.css')) return { path: args.path, namespace: 'fixture-style' };
            // Lazy imports stay lazy and cannot pull a preview renderer into an
            // operational component test that never invokes that import.
            if (args.kind === 'dynamic-import' && args.path.startsWith('.')) {
              return { path: join(args.resolveDir, args.path), external: true };
            }
            if (!args.path.startsWith('.') && !isAbsolute(args.path)) {
              return { path: sourceRequire.resolve(args.path), external: true };
            }
          });
          build.onLoad({ filter: /.*/, namespace: 'fixture-override' }, (args) => ({
            contents: `module.exports = require(${JSON.stringify(helperPath)}).readCompiledFixtureOverride(${JSON.stringify(fixtureId)}, ${JSON.stringify(args.path)});`,
            loader: 'js',
          }));
          build.onLoad({ filter: /.*/, namespace: 'fixture-style' }, () => ({
            contents: 'module.exports = {};', loader: 'js',
          }));
        },
      }],
    });
    return require(outfile);
  } finally {
    delete require.cache[outfile];
    activeOverrides.delete(fixtureId);
    rmSync(directory, { recursive: true, force: true });
  }
}
