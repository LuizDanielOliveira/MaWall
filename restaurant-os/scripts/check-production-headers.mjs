/**
 * Mede os cabecalhos de seguranca da ORIGEM PUBLICADA — nao do repo.
 *
 * POR QUE ISTO EXISTE. `check-web-security-baseline.mjs` valida o contrato: le
 * `apps/web/serve.mjs` e `deploy/railway/web/railway.json` e confirma que o
 * projeto PROMETE emitir os cabecalhos. Em 01/08/2026 esse gate estava verde e
 * a producao respondia com um unico cabecalho de seguranca (`nosniff`):
 *
 *   - o servico `MaWall` no Railway estava com `railwayConfigFile: null`;
 *   - sem isso o `startCommand` do manifesto era ignorado;
 *   - o Railpack subia a imagem estatica com Caddy e o `serve.mjs` — que e onde
 *     os cabecalhos vivem — nunca era executado.
 *
 * Arquivo nao prova deploy. Este script fecha essa distancia: ele faz uma
 * requisicao real e reprova pelo que a origem RESPONDE.
 *
 * Uso:
 *   pnpm check:prod:headers
 *   PROD_WEB_URL=https://outra-origem.exemplo pnpm check:prod:headers
 *
 * NAO ENTRA no `check:web:quality`, e isso e decisao de desenho, nao pendencia.
 * CI prova a MUDANCA; esta sonda prova o DEPLOY. Sao coisas diferentes:
 *
 *   - o contrato (o `Caddyfile` declara os cabecalhos) e enforced no CI por
 *     `check-web-security-baseline.mjs`, que reprova se alguem apagar um
 *     cabecalho — provado por teste negativo;
 *   - amarrar o CI a uma requisicao para a producao deixaria um PR vermelho
 *     porque a producao piscou, e um PR verde nao provaria nada sobre o deploy
 *     que ainda nem aconteceu.
 *
 * Use depois de publicar, ou quando desconfiar da origem. Em 02/08/2026, com o
 * Caddyfile no ar, os 6 cabecalhos passam.
 */
const target = process.env.PROD_WEB_URL ?? "https://restaurant-os.up.railway.app";

/** [nome, aceita?, porque importa] */
const required = [
  [
    "x-frame-options",
    (value) => /^deny$/i.test(value.trim()),
    "sem isto a origem pode ser enquadrada; com cookies SameSite=None o navegador OS ENVIA dentro do iframe (UI redress)",
  ],
  [
    "content-security-policy",
    (value) => /frame-ancestors\s+'none'/i.test(value),
    "a CSP em <meta> nao consegue emitir frame-ancestors; ela precisa vir por cabecalho",
  ],
  [
    "x-content-type-options",
    (value) => /^nosniff$/i.test(value.trim()),
    "impede o navegador de adivinhar tipo de conteudo",
  ],
  [
    "strict-transport-security",
    (value) => /max-age=(\d+)/i.test(value) && Number(/max-age=(\d+)/i.exec(value)[1]) >= 31536000,
    "sem HSTS a primeira visita continua rebaixavel para HTTP",
  ],
  [
    "referrer-policy",
    (value) => /^(no-referrer|strict-origin|strict-origin-when-cross-origin|same-origin)$/i.test(value.trim()),
    "evita vazar o CAMINHO da pagina para terceiros",
  ],
  [
    "permissions-policy",
    (value) => /camera=\(\)/i.test(value),
    "desliga APIs sensiveis que a aplicacao nao usa",
  ],
];

// `process.exit()` com a conexao do fetch ainda viva aborta o Node no Windows
// ("Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)") e devolve um codigo
// de saida lixo — um gate que nao consegue reprovar direito nao e gate. Por isso
// aqui se usa `process.exitCode` e o corpo da resposta e sempre drenado.
let response;
try {
  response = await fetch(target, { redirect: "follow" });
} catch (error) {
  console.error(`FAIL nao consegui alcancar ${target}: ${error.message}`);
  process.exitCode = 1;
}

if (response) {
  await response.text();
}

if (!response || !response.ok) {
  if (response) console.error(`FAIL ${target} respondeu HTTP ${response.status}.`);
  process.exitCode = 1;
}

const failures = [];
console.log(`Cabecalhos de seguranca da origem publicada — ${target}`);
for (const [header, accepts, why] of response ? required : []) {
  const value = response.headers.get(header);
  if (value === null) {
    failures.push(`${header}: AUSENTE — ${why}`);
    console.log(`  FAIL ${header}: ausente`);
    continue;
  }
  if (!accepts(value)) {
    failures.push(`${header}: "${value}" nao satisfaz a politica — ${why}`);
    console.log(`  FAIL ${header}: "${value}"`);
    continue;
  }
  console.log(`  PASS ${header}: ${value}`);
}

// Assinatura do servidor errado: o Caddy do Railpack devolve `etag` e
// `last-modified`; o serve.mjs nao emite nenhum dos dois. Serve como
// diagnostico, nao como reprovacao por si so.
const servedByStaticServer = Boolean(
  response && response.headers.has("etag") && response.headers.has("last-modified"),
);

if (failures.length > 0) {
  console.error("\nFAIL cabecalhos de seguranca da producao:");
  for (const failure of failures) console.error(`  ${failure}`);
  if (servedByStaticServer) {
    console.error(
      "\nDIAGNOSTICO: a resposta tem assinatura de servidor estatico (etag + last-modified), nao do serve.mjs. " +
        "Quase certamente o servico web esta sem `railwayConfigFile` apontando para " +
        "deploy/railway/web/railway.json, entao o startCommand do manifesto nao e aplicado.",
    );
  }
  process.exitCode = 1;
} else if (response) {
  console.log("\nPASS a origem publicada emite todos os cabecalhos de seguranca exigidos.");
}
