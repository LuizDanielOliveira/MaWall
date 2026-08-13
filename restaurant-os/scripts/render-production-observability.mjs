import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ProductionObservabilityContractError,
  renderProductionObservabilityFile,
} from "./lib/production-observability.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputPath = parseOutput(process.argv.slice(2));

try {
  await renderProductionObservabilityFile({
    root,
    outputPath,
    env: process.env,
  });
  console.log("PRODUCTION_OBSERVABILITY_RENDERED");
} catch (error) {
  const code =
    error instanceof ProductionObservabilityContractError
      ? error.code
      : "PRODUCTION_OBSERVABILITY_RENDER_FAILED";
  console.error(`PRODUCTION_OBSERVABILITY_RENDER_FAILED:${code}`);
  process.exitCode = 1;
}

function parseOutput(args) {
  const normalized = args[0] === "--" ? args.slice(1) : args;
  if (normalized.length !== 2 || normalized[0] !== "--output") return "";
  return normalized[1];
}
