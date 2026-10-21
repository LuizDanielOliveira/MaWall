#!/usr/bin/env node
/**
 * TODA TRAVA DE PRODUCAO PRECISA NOMEAR UM BLOCKER QUE EXISTE.
 *
 * POR QUE ESTE PORTAO EXISTE. Em 03/09/2026 a auditoria confrontou os codigos
 * de `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` com `docs/program/blockers.md` e
 * achou TRES sem registro nenhum: `PUBLIC_LINK_NOT_REVALIDATED` (cupom e vale
 * na entrega), `SUP_01_NOT_CERTIFIED` (acesso de suporte) e
 * `SELF_SERVICE_ONBOARDING_NOT_CERTIFIED`. Quatro capacidades trancadas em
 * producao sem que nada no repositorio dissesse QUEM abre nem COM O QUE. O
 * unico registro delas era o comentario ao lado da propria trava — que afirma
 * o que falta, mas nao nomeia dono nem evidencia. O commit que as instalou
 * (`a4867302`, 20/08/2026) tem como mensagem inteira "fix(release): enforce
 * beta financial stop-ships".
 *
 * A consequencia pratica e a pior possivel para quem toca o negocio: o dono
 * pergunta "o que depende de mim e o que depende de terceiro?" e, para essas
 * quatro, o repositorio nao tem resposta. Nao por estarem bloqueadas — por
 * ninguem ter escrito o que as destrava.
 *
 * UMA TRAVA SEM REGISTRO NAO PRODUZ SINAL. `INT_01_NOT_CERTIFIED` e
 * `BLK-IFOOD-001` sao a mesma parede com dois nomes, e nenhuma checagem ligava
 * os dois — entao uma trava nova podia nascer orfa exatamente como aquelas
 * tres nasceram, e ninguem descobriria. O mapa abaixo e o elo explicito, e
 * este portao cobra que ele seja completo nas duas pontas: todo codigo mapeado,
 * todo blocker citado existindo de verdade no Program Truth.
 *
 * A REANALISE DO MESMO DIA ACHOU MAIS DUAS, EM OUTRO LUGAR. A primeira
 * varredura leu so o mapa condicional — e a trava do modo de IA
 * (`BETA_BLOCKED_AI_MODE_CODE`, no mesmo arquivo) e a recusa de credencial
 * externa (`AI_EXTERNAL_PROVIDER_*_NOT_CERTIFIED`, em
 * `production-deploy-preflight.ts`) sao mecanismos proprios, fora do mapa.
 * Sete codigos vivos em dois arquivos, nao cinco em um. Por isso este portao
 * le as TRES fontes, e um mecanismo novo de trava que nao passe por nenhuma
 * delas e trabalho de portao, nao de comentario.
 *
 * O QUE ESTE PORTAO NAO FAZ. Ele nao julga se a evidencia declarada no blocker
 * e suficiente, nem se o dono nomeado e o certo. Isso e decisao humana e esta
 * escrita la. Aqui a pergunta e mais estreita e mecanica: existe registro?
 *
 * USO
 *   node scripts/check-wall-blocker-registry.mjs
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const CAPABILITIES = "services/api/src/config/release-capabilities.ts";
const PREFLIGHT = "services/api/src/config/production-deploy-preflight.ts";
const BLOCKERS = "docs/program/blockers.md";

/**
 * Codigo da trava -> id do blocker que a registra.
 *
 * Os nomes divergem por historia, nao por desenho: os codigos nasceram no
 * catalogo de release e os ids no Program Truth, em momentos diferentes. Este
 * mapa e o unico lugar onde a correspondencia fica escrita — mexer numa ponta
 * sem a outra reprova aqui.
 */
const REGISTRO = Object.freeze({
  BLK_TEF_001_NOT_CERTIFIED: "BLK-TEF-001",
  TERMINAL_ORDERS_CERTIFICATION_REQUIRED: "BLK-TEF-001",
  TERMINAL_ORDERS_SOFTWARE_NOT_READY: "BLK-TEF-001",
  INT_01_NOT_CERTIFIED: "BLK-IFOOD-001",
  SELF_SERVICE_ONBOARDING_NOT_CERTIFIED: "BLK-SELF-SERVICE-001",
  SUP_01_NOT_CERTIFIED: "BLK-SUPPORT-ACCESS-001",
  // Teto de AI_MODE: shadow e autonomous. Mecanismo proprio, mesmo arquivo.
  AI_01_AI_02_NOT_CERTIFIED: "BLK-AI-MODES-001",
  // Claude em producao sem o aceite explicito do dono
  // (`AI_PRODUCTION_APPROVED_PROVIDER=anthropic`): o blocker dele e
  // exatamente esse aceite, com aviso LGPD, teto de custo e canary.
  AI_CLAUDE_PRODUCTION_NOT_APPROVED: "BLK-AI-CLAUDE-001",
  // Desde 09/10/2026 so a OpenAI (ou provider desconhecido) cai nestas duas:
  // provider e chave dela sao recusados ate a retirada fechar.
  AI_EXTERNAL_PROVIDER_NOT_CERTIFIED: "BLK-AI-RETIRE-001",
  AI_EXTERNAL_PROVIDER_KEY_NOT_CERTIFIED: "BLK-AI-RETIRE-001",
});

const fonte = await readFile(resolve(ROOT, CAPABILITIES), "utf8");
const bloco = fonte.match(
  /BETA_BLOCKED_CONDITIONAL_CAPABILITIES[^=]*=\s*\{([\s\S]*?)\n\} as const satisfies/u,
);
if (!bloco) {
  process.stderr.write(
    `${CAPABILITIES}: nao achei BETA_BLOCKED_CONDITIONAL_CAPABILITIES.\n` +
      "Se o mapa foi renomeado, atualize este portao — nao o remova.\n",
  );
  process.exit(1);
}

/** Capacidade -> codigo da trava, na ordem em que aparecem no catalogo. */
const paredes = [
  ...bloco[1].matchAll(/^\s*([A-Z_]+):\s*'([A-Z0-9_]+)'/gmu),
].map(([, capability, codigo]) => ({ capability, codigo }));
if (paredes.length === 0) {
  process.stderr.write(
    `${CAPABILITIES}: o mapa existe e esta vazio. Isso nunca foi verdade; ` +
      "trate como falha de leitura, nao como ausencia de travas.\n",
  );
  process.exit(1);
}

/*
 * Fonte 2: o teto de AI_MODE. Nao e uma capacidade, e um modo — mas e uma
 * trava de producao com codigo proprio, e cai na mesma exigencia.
 */
const modoIa = fonte.match(
  /BETA_BLOCKED_AI_MODE_CODE\s*=\s*"([A-Z0-9_]+)"|BETA_BLOCKED_AI_MODE_CODE\s*=\s*'([A-Z0-9_]+)'/u,
);
if (!modoIa) {
  process.stderr.write(
    `${CAPABILITIES}: nao achei BETA_BLOCKED_AI_MODE_CODE. ` +
      "Se o teto de AI_MODE mudou de nome, atualize este portao — nao o remova.\n",
  );
  process.exit(1);
}
paredes.push({ capability: "AI_MODE", codigo: modoIa[1] ?? modoIa[2] });

// Orders has separate software and external-certification barriers. They are
// conditional diagnostics rather than a permanently false capability map.
for (const [, codigo] of fonte.matchAll(
  /addIssue\(\s*issues,\s*'(TERMINAL_ORDERS_(?:CERTIFICATION_REQUIRED|SOFTWARE_NOT_READY))'/gu,
)) {
  paredes.push({ capability: "TERMINAL_ORDERS", codigo });
}

/*
 * Fonte 3: o preflight recusa provider e chave externa com codigos proprios,
 * sem passar por nenhum mapa. Sao lidos do `addIssue(issues, '<CODIGO>'`,
 * limitados a familia *_NOT_CERTIFIED / *_NOT_APPROVED / *_NOT_REVALIDATED
 * porque e essa a familia que significa "parede", e nao "config invalida".
 */
const preflight = await readFile(resolve(ROOT, PREFLIGHT), "utf8");
for (const [, codigo, literal, variavel] of preflight.matchAll(
  /addIssue\(\s*issues,\s*'([A-Z0-9_]+_(?:NOT_CERTIFIED|NOT_APPROVED|NOT_REVALIDATED))',\s*(?:'([A-Z][A-Z0-9_]+)'|([a-z][A-Za-z0-9_]*))?/gu,
)) {
  // O alvo pode ser literal ('AI_PROVIDER') ou a variavel de um laco (`name`,
  // que percorre as chaves externas). A variavel nao e nome de alvo: o rotulo
  // diz o que ela representa em vez de vazar o identificador do codigo-fonte.
  const capability =
    literal ?? (variavel ? "chave de provider externo" : codigo);
  paredes.push({ capability, codigo });
}

const markdown = await readFile(resolve(ROOT, BLOCKERS), "utf8");
const registrados = new Set(
  [...markdown.matchAll(/^### `(BLK-[A-Z0-9-]+)`/gmu)].map(([, id]) => id),
);

/*
 * Uma parede pode fechar mais de uma capacidade — `INT_01_NOT_CERTIFIED` fecha
 * duas (iFood e escritas de integracao); `PUBLIC_LINK_NOT_REVALIDATED` fechava
 * cupom e vale ate cair em 14/09/2026. O relato e POR PAREDE, nomeando as
 * capacidades que ela tranca:
 * reportar por capacidade repetiria a mesma linha, e portao que se repete
 * ensina a ler o relato na diagonal.
 */
const porCodigo = new Map();
for (const { capability, codigo } of paredes) {
  if (!porCodigo.has(codigo)) porCodigo.set(codigo, []);
  porCodigo.get(codigo).push(capability);
}

const problemas = [];

for (const [codigo, capacidades] of porCodigo) {
  const trancadas = capacidades.join(", ");
  const id = REGISTRO[codigo];
  if (!id) {
    problemas.push(
      `${codigo} (tranca ${trancadas}) nao esta no mapa deste portao. ` +
        "Registre a parede em docs/program/ e adicione o par aqui.",
    );
    continue;
  }
  if (!registrados.has(id)) {
    problemas.push(
      `${codigo} (tranca ${trancadas}) aponta para ${id}, que nao existe em ` +
        `${BLOCKERS}. Ou o id mudou, ou o registro nunca foi escrito.`,
    );
  }
}

for (const codigo of Object.keys(REGISTRO)) {
  if (!porCodigo.has(codigo)) {
    problemas.push(
      `${codigo} esta no mapa deste portao e nao e mais uma trava em ` +
        `${CAPABILITIES}. Se a parede caiu, remova o par — mapa com entrada ` +
        "morta ensina a confiar nele menos.",
    );
  }
}

if (problemas.length > 0) {
  process.stderr.write(
    `travas sem registro no Program Truth:\n${problemas.map((linha) => `  - ${linha}`).join("\n")}\n`,
  );
  process.exit(1);
}

process.stdout.write(
  `travas de producao: ${paredes.length} alvos sob ${porCodigo.size} paredes, em ` +
    `${CAPABILITIES} e ${PREFLIGHT}, todas com blocker registrado em ${BLOCKERS}\n`,
);
