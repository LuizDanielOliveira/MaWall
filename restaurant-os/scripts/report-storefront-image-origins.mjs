#!/usr/bin/env node
/**
 * RELATORIO UNICO — imagens da loja gravadas FORA da origem da plataforma
 * (Loja App v5, onda 1b/B1, plano §2 / S-12).
 *
 * O QUE MUDOU. `Branch.publicStoreLogoUrl` e `publicStoreCoverUrl` eram
 * gravadas VERBATIM (`@IsString @MaxLength(500)`); a partir desta onda toda
 * imagem da loja — logo, capa, banner, story, complemento — so grava se for
 * `https:` na MESMA origem de `MEDIA_PUBLIC_BASE_URL` (o nosso armazenamento).
 * A regra vale na ESCRITA; as linhas antigas continuam no banco e continuam
 * sendo servidas. Este script diz QUAIS sao, para o dono decidir o que fazer
 * (reenviar pelo uploader, ou limpar) — ele NAO altera nada.
 *
 * Roda com a `DATABASE_URL` do ambiente (localmente via `railway run`, que abre
 * o proxy TCP para o banco — ver a memoria `prod-access-and-probes`). Imprime
 * tenant/filial/coluna e a ORIGEM da URL, nunca a URL inteira: a URL pode
 * carregar um caminho que identifica a loja, e o relatorio vai para um chat.
 *
 * Uso:
 *   node scripts/report-storefront-image-origins.mjs
 *   MEDIA_PUBLIC_BASE_URL=https://media.exemplo node scripts/report-storefront-image-origins.mjs
 *
 * Sem `MEDIA_PUBLIC_BASE_URL`, TODA imagem gravada e reportada (nao ha origem
 * autorizada nesta instalacao — e a consequencia documentada do plano §7).
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import process from "node:process";

const here = dirname(fileURLToPath(import.meta.url));
// `pg` e dependencia de services/api, nao da raiz: resolve a partir de la.
const require = createRequire(join(here, "..", "services", "api", "package.json"));
const { Client } = require("pg");

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("[imagens] DATABASE_URL ausente.");
  process.exit(2);
}

const allowedOrigin = (() => {
  const base = process.env.MEDIA_PUBLIC_BASE_URL?.trim();
  if (!base) return null;
  try {
    return new URL(base).origin;
  } catch {
    console.error("[imagens] MEDIA_PUBLIC_BASE_URL invalida.");
    process.exit(2);
  }
})();

/** As colunas de imagem da loja, tabela a tabela, com o escopo de cada uma. */
const COLUMNS = [
  { table: "Branch", column: "publicStoreLogoUrl", scope: ["tenantId", "id"] },
  { table: "Branch", column: "publicStoreCoverUrl", scope: ["tenantId", "id"] },
  { table: "StorefrontBanner", column: "imageUrl", scope: ["tenantId", "branchId"] },
  { table: "StorefrontStory", column: "imageUrl", scope: ["tenantId", "branchId"] },
  { table: "Modifier", column: "imageUrl", scope: ["tenantId", "branchId"] },
];

function originOf(value) {
  try {
    const parsed = new URL(value);
    return { origin: parsed.origin, protocol: parsed.protocol };
  } catch {
    return { origin: "(URL invalida)", protocol: "" };
  }
}

const client = new Client({ connectionString: databaseUrl });
await client.connect();
try {
  let violations = 0;
  let scanned = 0;
  const byOrigin = new Map();

  for (const { table, column, scope } of COLUMNS) {
    const sql = `SELECT ${scope.map((c) => `"${c}"`).join(", ")}, "${column}" AS url FROM "${table}" WHERE "${column}" IS NOT NULL AND "${column}" <> ''`;
    const { rows } = await client.query(sql);
    for (const row of rows) {
      scanned += 1;
      const { origin, protocol } = originOf(String(row.url));
      const ok = allowedOrigin !== null && protocol === "https:" && origin === allowedOrigin;
      if (ok) continue;
      violations += 1;
      byOrigin.set(origin, (byOrigin.get(origin) ?? 0) + 1);
      console.log(
        `${table}.${column}\ttenant=${row.tenantId}\t${scope[1]}=${row[scope[1]]}\torigem=${origin}`,
      );
    }
  }

  console.log("");
  console.log(
    `[imagens] ${scanned} imagem(ns) gravada(s); ${violations} fora da origem autorizada` +
      (allowedOrigin ? ` (${allowedOrigin}).` : " (nenhuma origem autorizada: MEDIA_PUBLIC_BASE_URL ausente)."),
  );
  for (const [origin, count] of [...byOrigin.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${count}\t${origin}`);
  }
  console.log(
    "[imagens] Nada foi alterado. Para regularizar: reenviar pelo uploader da aba Loja publica ou limpar o campo.",
  );
  process.exitCode = violations > 0 ? 1 : 0;
} finally {
  await client.end();
}
