#!/usr/bin/env node
/**
 * Impede que um segredo saia no artefato de qualquer frontend publicado.
 *
 * POR QUE ISTO EXISTE. `check-web-security-baseline.mjs` audita `apps/web`:
 * CSP, cabecalhos, source maps, script inline. Ninguem auditava `apps/menu`.
 * A loja publica e justamente a superficie com o maior alcance — visitante
 * anonimo, sem login, sem sessao — e a unica que embute uma credencial no
 * bundle em tempo de build (`VITE_MAPBOX_PUBLIC_TOKEN`).
 *
 * O caminho de exposicao e concreto: `AddressStep.tsx` monta a URL da Static
 * Images API com o token no `src` de um `<img>`. O valor aparece no bundle, no
 * DOM, na aba de rede e no `Referer` da requisicao. Um `sk.*` colado ali nao
 * vaza — ele e PUBLICADO, e continua valido ate alguem revogar.
 *
 * `vite.config.ts` ja recusa o build com token nao-`pk.`. Este gate e a segunda
 * barreira, e cobre o que a primeira nao ve: um token escrito direto no codigo,
 * herdado de um `.env` commitado, ou injetado por outra variavel que nao passe
 * pela validacao do config.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();

/**
 * Todo frontend que vira artefato servido ao navegador. `apps/web` entra
 * mesmo recebendo o token do Mapbox em runtime pela API: a garantia de hoje e
 * uma decisao de codigo (`routing-provider.publicMapboxToken` so devolve
 * `pk.`), nao uma propriedade do build. Se alguem passar a embutir a chave no
 * bundle do admin, o gate avisa no mesmo dia.
 */
const BUNDLES = [
  { id: "storefront", dir: join(root, "apps", "menu", "dist") },
  { id: "admin", dir: join(root, "apps", "web", "dist") },
];

/**
 * Tokens da Mapbox sao JWT: prefixo, payload base64url e assinatura. `sk.` e
 * segredo (escopos de conta) e `tk.` e temporario — nenhum dos dois pode ser
 * distribuido. `pk.` e o unico publicavel e por isso nao esta na lista.
 *
 * O padrao exige as tres partes para nao acusar prosa: uma palavra solta como
 * "sk.eyJ" nao casa sem o corpo e a assinatura.
 */
const CREDENTIALS = [
  {
    label: "token SECRETO da Mapbox (sk.*)",
    pattern: /\bsk\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  },
  {
    label: "token TEMPORARIO da Mapbox (tk.*)",
    pattern: /\btk\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  },
];

/**
 * Qualquer `access_token=` cujo valor nao seja `pk.` — cobre credencial de
 * provedor futuro sem precisar de um padrao por fornecedor.
 */
const ACCESS_TOKEN_PARAM = /access_token=([A-Za-z0-9_.%-]{8,})/g;

/** Texto legivel: os binarios de fonte e imagem nao carregam credencial. */
const TEXTUAL = /\.(js|mjs|cjs|css|html|json|txt|map|webmanifest|svg)$/i;

const failures = [];

for (const bundle of BUNDLES) {
  if (!existsSync(bundle.dir)) {
    fail(
      `Bundle "${bundle.id}" nao existe em ${relative(root, bundle.dir)}. ` +
        "Rode `pnpm build` antes deste gate — um gate que passa sem artefato nao prova nada.",
    );
    continue;
  }

  const files = walk(bundle.dir);
  if (files.length === 0) {
    fail(`Bundle "${bundle.id}" existe mas esta vazio.`);
    continue;
  }

  // Source map republica o codigo-fonte e qualquer literal nele. O gate do
  // admin ja barra isso; aqui a regra passa a valer para a loja tambem.
  for (const file of files.filter((name) => name.endsWith(".map"))) {
    fail(`Bundle "${bundle.id}" publica um source map: ${relative(root, file)}`);
  }

  for (const file of files.filter((name) => TEXTUAL.test(name))) {
    const content = readFileSync(file, "utf8");
    const where = relative(root, file);

    for (const credential of CREDENTIALS) {
      for (const match of content.matchAll(credential.pattern)) {
        fail(`${where} contem um ${credential.label}: ${redact(match[0])}`);
      }
    }

    for (const match of content.matchAll(ACCESS_TOKEN_PARAM)) {
      const value = decodeURIComponent(match[1]);
      // `${...}` sobrevive quando o token entra por interpolacao em runtime:
      // isso e o comportamento correto, nao uma credencial.
      if (value.startsWith("pk.") || value.includes("${")) continue;
      fail(
        `${where} traz um access_token que nao e publico (${redact(value)}). ` +
          "Só `pk.` pode ir ao navegador.",
      );
    }
  }
}

if (failures.length > 0) {
  for (const message of failures) console.error(`FAIL ${message}`);
  console.error(
    `\nFAIL frontend secret exposure: ${failures.length} problema(s). ` +
      "Um segredo num bundle ja publicado nao se corrige com deploy: revogue o token na origem primeiro.",
  );
  process.exit(1);
}

console.log(
  `PASS frontend secret exposure: ${BUNDLES.map((bundle) => bundle.id).join(" e ")} sem token secreto, ` +
    "sem token temporario, sem access_token nao-publico e sem source map.",
);

function walk(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const target = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(target));
    else if (statSync(target).isFile()) files.push(target);
  }
  return files;
}

/** Nunca imprime a credencial inteira: o log do CI e mais um lugar publico. */
function redact(value) {
  return `${value.slice(0, 6)}…(${value.length} chars)`;
}

function fail(message) {
  failures.push(message);
}
