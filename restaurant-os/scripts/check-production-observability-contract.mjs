import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PRODUCTION_OBSERVABILITY_TEMPLATE,
  ProductionObservabilityContractError,
  validateProductionObservabilityTemplate,
} from "./lib/production-observability.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

try {
  const template = await readFile(
    resolve(root, PRODUCTION_OBSERVABILITY_TEMPLATE),
    "utf8",
  );
  validateProductionObservabilityTemplate(template);
  console.log(
    "Production observability contract passed: active v1 template is fail-closed",
  );
} catch (error) {
  const code =
    error instanceof ProductionObservabilityContractError
      ? error.code
      : "PRODUCTION_OBSERVABILITY_CONTRACT_FAILED";
  console.error(`Production observability contract failed: ${code}`);
  process.exitCode = 1;
}
