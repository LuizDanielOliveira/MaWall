import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dist = join(process.cwd(), "apps", "web", "dist");
const html = readFileSync(join(dist, "index.html"), "utf8");
const cspTag = html.match(/<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*>/i)?.[0];
const csp = cspTag?.match(/\bcontent="([^"]+)"/i)?.[1];
if (!csp) fail("Production index has no Content-Security-Policy meta tag.");
const required = [
  "default-src 'self'",
  "script-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
];
for (const directive of required) {
  if (!csp.includes(directive)) fail(`CSP is missing: ${directive}`);
}
if (/script-src[^;]*(?:'unsafe-inline'|'unsafe-eval'|\*)/.test(csp)) {
  fail("script-src permits inline/eval/wildcard execution.");
}

const maps = walk(dist).filter((file) => file.endsWith(".map"));
if (maps.length > 0) fail(`Production source maps found: ${maps.join(", ")}`);

const indexScripts = [...html.matchAll(/<script\b[^>]*>/gi)].map((match) => match[0]);
if (indexScripts.some((tag) => !/\bsrc=/.test(tag))) {
  fail("Production index contains an inline script.");
}

console.log("PASS web security baseline: strict script CSP, navigation directives, no inline JS and no source maps.");

function walk(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const target = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(target));
    else if (existsSync(target)) files.push(target);
  }
  return files;
}

function fail(message) {
  console.error(`FAIL ${message}`);
  process.exit(1);
}
