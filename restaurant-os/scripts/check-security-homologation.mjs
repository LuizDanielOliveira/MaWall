#!/usr/bin/env node
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { assessSecurityEvidence, evidenceTemplate } from './lib/security-homologation.mjs';

try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--template') console.log(JSON.stringify(evidenceTemplate(), null, 2));
  else {
    if (args.length !== 2 || args[0] !== '--evidence') throw new Error('USAGE_TEMPLATE_OR_EVIDENCE');
    const file = path.resolve(args[1]);
    const info = await stat(file);
    if (!info.isFile() || info.size > 64 * 1024) throw new Error('INVALID_BUNDLE_SIZE');
    const bundle = JSON.parse(await readFile(file, 'utf8'));
    const result = await assessSecurityEvidence(bundle, { directory: path.dirname(file) });
    console.log(JSON.stringify(result, null, 2));
    if (!result.evidenceComplete) process.exitCode = 1;
  }
} catch (error) {
  // Only module-defined codes escape. Parser/OS diagnostics may contain private input.
  const reason = /^[A-Z_]+(?::[a-z-]+)?$/.test(error.message) ? error.message : 'INVALID_OR_UNREADABLE_EVIDENCE';
  console.error(JSON.stringify({ status: 'blocked', reason, providerContacted: false, independentlyHomologated: false }));
  process.exitCode = 1;
}
