import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadComponent } from "./test-support/component-harness.mjs";

const { formatPlatformUtcDateTime } = loadComponent(
  "components/platform/platform-date-time.ts",
);

const INVITE_EXPIRY = "2026-11-30T11:49:17.665Z";

test("o recibo do convite formata a validade em UTC, sem lançar", () => {
  assert.equal(formatPlatformUtcDateTime(INVITE_EXPIRY, "pt-BR"), "30/11/2026, 11:49 UTC");
  assert.match(formatPlatformUtcDateTime(INVITE_EXPIRY, "en-US"), /11\/30\/2026.*11:49.*UTC/);
});

test("com segundos, para a fila de tarefas que falharam", () => {
  assert.match(formatPlatformUtcDateTime(INVITE_EXPIRY, "pt-BR", { seconds: true }), /11:49:17 UTC$/);
});

test("instante sem fuso continua recusado", () => {
  assert.throws(() => formatPlatformUtcDateTime("2026-11-30T11:49:17", "pt-BR"), RangeError);
});

/*
 * A regressão de 23/11/2026: `{ dateStyle, timeStyle, timeZoneName }` faz o
 * `Intl.DateTimeFormat` lançar TypeError e derrubava a tela da plataforma
 * depois de criar um cliente. Nenhum objeto de opções do painel pode misturar
 * os estilos prontos com componentes avulsos.
 */
test("nenhum formato de data do painel mistura dateStyle/timeStyle com componentes", () => {
  const src = fileURLToPath(new URL("..", import.meta.url));
  const components = /\b(timeZoneName|weekday|era|year|month|day|dayPeriod|hour|minute|second|fractionalSecondDigits)\s*:/;
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name) && !name.includes(".test.")) {
        const text = readFileSync(path, "utf8");
        for (const match of text.matchAll(/\{[^{}]*\b(?:dateStyle|timeStyle)\s*:[^{}]*\}/g)) {
          if (components.test(match[0].replace(/\b(?:dateStyle|timeStyle)\s*:/g, ""))) {
            offenders.push(`${path.slice(src.length)}: ${match[0].replace(/\s+/g, " ")}`);
          }
        }
      }
    }
  };
  walk(src);
  assert.deepEqual(offenders, []);
});
