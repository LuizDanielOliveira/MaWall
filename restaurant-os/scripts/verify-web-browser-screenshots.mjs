#!/usr/bin/env node
import { readScreenshotEvidence } from "./lib/web-browser-quality-evidence.mjs";

const args = process.argv.slice(2);
const names = ["--evidence-dir", "--run-id", "--source-sha"];
if (
  args.length !== names.length ||
  args.some((arg) => !names.some((name) => arg.startsWith(`${name}=`)))
) {
  throw new Error("Usage: --evidence-dir=PATH --run-id=ID --source-sha=SHA");
}
const values = Object.fromEntries(
  names.map((name) => {
    const matches = args.filter((arg) => arg.startsWith(`${name}=`));
    if (matches.length !== 1 || !matches[0].slice(name.length + 1))
      throw new Error(`Invalid ${name}`);
    return [name, matches[0].slice(name.length + 1)];
  }),
);
const result = await readScreenshotEvidence({
  evidenceDir: values["--evidence-dir"],
  runId: values["--run-id"],
  sourceSha: values["--source-sha"],
});
console.log(
  JSON.stringify(
    {
      kind: "web-browser-quality-visual-integrity",
      runId: result.runId,
      sourceSha: result.sourceSha,
      cases: result.manifests.length,
      screenshots: result.screenshots.length,
      // Image integrity does not change a failed browser case into a passed case.
      failedCases: result.manifests.filter(
        (manifest) => manifest.status !== "passed",
      ).length,
    },
    null,
    2,
  ),
);
