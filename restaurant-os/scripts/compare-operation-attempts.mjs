import { readFile, writeFile } from "node:fs/promises";
import { compareAttempts } from "./lib/operation-lab.mjs";

const flags = Object.fromEntries(
  process.argv.slice(2).map((v) => {
    const [key, ...value] = v.replace(/^--/, "").split("=");
    return [key, value.join("=")];
  }),
);
if (!flags.baseline || !flags.change || !flags.output)
  throw new Error(
    "Use --baseline=attempt.json --change=attempt.json --output=pair.json",
  );
const baseline = JSON.parse(await readFile(flags.baseline, "utf8"));
const change = JSON.parse(await readFile(flags.change, "utf8"));
await writeFile(
  flags.output,
  `${JSON.stringify(compareAttempts(baseline, change), null, 2)}\n`,
  { flag: "wx" },
);
console.log(
  "Explicit anonymous pair saved; this is not a statistical efficacy conclusion.",
);
