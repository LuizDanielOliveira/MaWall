import { readFile, writeFile } from "node:fs/promises";

import { summarizeSemgrepSarif } from "./lib/semgrep-registry-summary.mjs";

const {
  SEMGREP_SARIF_PATH,
  SEMGREP_SUMMARY_PATH,
  SEMGREP_SCAN_STATUS,
  REGISTRY_SOURCE_SHA,
} = process.env;
if (
  !SEMGREP_SARIF_PATH ||
  !SEMGREP_SUMMARY_PATH ||
  !/^[01]$/u.test(SEMGREP_SCAN_STATUS ?? "")
) {
  throw new Error("SEMGREP_SUMMARY_INPUT_INVALID");
}
const summary = summarizeSemgrepSarif(
  JSON.parse(await readFile(SEMGREP_SARIF_PATH, "utf8")),
  {
    candidateSha: REGISTRY_SOURCE_SHA,
    scanExitStatus: Number(SEMGREP_SCAN_STATUS),
  },
);
await writeFile(
  SEMGREP_SUMMARY_PATH,
  JSON.stringify(summary, null, 2) + "\n",
  "utf8",
);
console.log(
  `[semgrep-registry] ${summary.findingCount} achados; severidades SARIF ${JSON.stringify(summary.findingsBySeverity)}; triagem necessaria=${summary.triageRequired}; NAO substitui CodeQL para promocao`,
);
