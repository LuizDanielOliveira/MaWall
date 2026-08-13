#!/usr/bin/env node

import { readSyntheticConfig } from "./config.mjs";
import { executeSyntheticMonitor } from "./core.mjs";
import { asSyntheticError } from "./errors.mjs";
import { createProcessAdapter } from "./process-adapter.mjs";

process.umask(0o077);

try {
  const config = readSyntheticConfig(process.env);
  const result = await executeSyntheticMonitor({
    config,
    adapter: config.enabled ? createProcessAdapter(config) : null,
  });
  process.stdout.write(
    `${JSON.stringify({ event: "synthetic_monitor_completed", ...result })}\n`,
  );
} catch (error) {
  const safe = asSyntheticError(error);
  process.stderr.write(
    `${JSON.stringify({ event: "synthetic_monitor_failed", code: safe.code })}\n`,
  );
  process.exitCode = 1;
}
