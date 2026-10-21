import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * Contrato do bloco "Quem manda em que" — a matriz de autoridade da conexao.
 *
 * Esta e a decisao que governa se o pedido do marketplace vira venda de
 * verdade aqui: se materializa, se baixa estoque, se abre comanda, se emite
 * nota. Ate agora ela so existia como LEITURA no backend (tres `findUnique`,
 * zero `create`/`update`/`upsert`, nenhuma rota, nenhuma tela, nenhum seed) —
 * ou seja, instalacao nova espelhava para sempre e a unica forma de mudar era
 * SQL a mao no banco de producao.
 *
 * O que este arquivo prende — cada item ja e um jeito conhecido de quebrar a
 * loja de verdade, nao hipotese:
 *  1. as DUAS rotas, letra por letra: rota errada e 404 silencioso, porque o
 *     guard fail-closed responde igual para rota inexistente e para proibida;
 *  2. a permissao assimetrica: LER e `settings.view` (descobrir por que o
 *     pedido nao abriu comanda nao pode exigir a permissao de reconfigurar
 *     integracoes), GRAVAR e `settings.manage`;
 *  3. a combinacao incoerente e barrada no CLIENTE e no SERVIDOR, com a mesma
 *     regra — uma linha aceita e negada depois em silencio e o pior dos dois
 *     mundos: a tela mostra "baixar estoque" ligado e o inventario nunca mexe;
 *  4. o DEFAULT aparece como default, nao como escolha do dono. A ausencia de
 *     linha e o estado de toda instalacao nova e o mais caro de confundir;
 *  5. campo ausente do PUT nao apaga nada sem intencao explicita;
 *  6. o resumo de efeitos vem do SERVIDOR (mesma funcao do processamento) —
 *     um resumo derivado na tela discordaria dele no primeiro caso torto;
 *  7. toda string existe nos DOIS catalogos.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const entry = read("../components/integrations/IntegrationCenter.tsx");
const center = read(
  "../components/integrations/IntegrationManagementCenter.tsx",
);
// O painel vive em modulo proprio desde 26/09/2026 (chunk separado da
// central): as assercoes sobre o INTERIOR da matriz leem daqui; `center` fica
// so para a MONTAGEM na central.
const panel = read("../components/integrations/IntegrationAuthorityPanel.tsx");
const css = read("../components/integrations/integrations.css");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

const API = "../../../../services/api/src/integrations/";
const authorityModule = read(`${API}integration-authority.ts`);
const policyService = read(`${API}integration-authority-policy.service.ts`);
const controller = read(`${API}integration-authority.controller.ts`);
const module = read(`${API}integrations.module.ts`);

test("api.ts declares the two authority routes exactly as the backend serves them", () => {
  const path = String.raw`\/integrations\/connections\/\$\{encodeURIComponent\(publicId\)\}\/authority`;

  assert.match(
    apiSource,
    /fetchIntegrationAuthority\(token: string, publicId: string\)/,
  );
  assert.match(apiSource, new RegExp(path + "`"));
  assert.match(
    apiSource,
    /saveIntegrationAuthority\(\s*token: string,\s*publicId: string,\s*body: SaveIntegrationAuthorityBody,\s*\)/,
  );
  assert.match(apiSource, /\{ method: "PUT", token, body \}/);

  // E o servidor serve EXATAMENTE essas duas.
  assert.match(controller, /@Controller\('integrations'\)/);
  assert.match(controller, /@Get\('connections\/:publicId\/authority'\)/);
  assert.match(controller, /@Put\('connections\/:publicId\/authority'\)/);
  // Registrado no modulo: sem isso a rota simplesmente nao existe.
  assert.match(module, /IntegrationAuthorityController,/);
  assert.match(module, /IntegrationAuthorityPolicyService,/);
});

test("reading is settings.view and writing is settings.manage", () => {
  // A leitura NAO pode exigir settings.manage: quem opera o turno precisa
  // descobrir por que o pedido do iFood nao abriu comanda sem ganhar junto o
  // poder de reconfigurar integracoes.
  assert.match(
    controller,
    /@Get\('connections\/:publicId\/authority'\)\r?\n\s*@RequirePermissions\('settings\.view'\)/,
  );
  assert.match(
    controller,
    /@Put\('connections\/:publicId\/authority'\)\r?\n\s*@HttpCode\(200\)\r?\n\s*@RequirePermissions\('settings\.manage'\)/,
  );
  assert.match(
    controller,
    /@UseGuards\(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard\)/,
  );
  assert.match(
    controller,
    /@RequireReleaseCapability\('IFOOD_CONNECTION_MANAGEMENT'\)/,
  );
});

test("the incoherent combination is refused on BOTH sides, by the SAME rule", () => {
  // Servidor: a regra e uma funcao so, e a gravacao passa por ela.
  assert.match(
    authorityModule,
    /export function authorityEffectsWithoutOrderOwnership\(/,
  );
  assert.match(
    authorityModule,
    /if \(authorityEffectsWithoutOrderOwnership\(policy\)\.length > 0\) \{/,
    "resolveAuthority precisa DECIDIR pela mesma funcao — duas copias divergem",
  );
  assert.match(
    policyService,
    /const orphans = authorityEffectsWithoutOrderOwnership\(policy\);/,
  );
  assert.match(policyService, /assertAuthorityCoherent\(next\);/);
  assert.match(policyService, /INTEGRATION_AUTHORITY_INCOHERENT/);
  // A validacao acontece sobre o resultado da MESCLAGEM (`next`), nao sobre o
  // corpo: um PUT que so desliga "abrir o pedido aqui" e inocente sozinho e
  // deixa os outros quatro orfaos.
  assert.match(
    policyService,
    /const next: AuthorityPolicyInput = \{[\s\S]*?\};\r?\n\r?\n\s*assertAuthorityCoherent\(next\);/,
  );

  // Cliente: a mesma lista de efeitos, o mesmo predicado, e o botao TRAVA.
  assert.match(
    panel,
    /const AUTHORITY_EFFECT_FIELDS = \[\r?\n\s*"ownsStockEffects",\r?\n\s*"ownsKitchenTickets",\r?\n\s*"ownsBilling",\r?\n\s*"ownsFiscal",\r?\n\] as const;/,
  );
  assert.match(panel, /function authorityOrphanEffects\(/);
  assert.match(panel, /if \(draft\.ownsOrderLifecycle\) return \[\];/);
  assert.match(panel, /const blocked = orphans\.length > 0;/);
  assert.match(panel, /authority\.incoherent/);

  // Os quatro efeitos do servidor sao os quatro da tela — nem mais, nem menos.
  const serverFlags = authorityModule
    .match(/export const AUTHORITY_EFFECT_FLAGS = \[([\s\S]*?)\] as const;/)[1]
    .match(/"[a-zA-Z]+"|'[a-zA-Z]+'/g)
    .map((entry) => entry.slice(1, -1));
  const clientFlags = panel
    .match(/const AUTHORITY_EFFECT_FIELDS = \[([\s\S]*?)\] as const;/)[1]
    .match(/"[a-zA-Z]+"/g)
    .map((entry) => entry.slice(1, -1));
  assert.deepEqual(clientFlags, serverFlags);
});

test("the save button is locked while the combination is invalid", () => {
  // Descobrir a recusa so no servidor faria o dono perder o motivo que acabou
  // de escrever — e o motivo e obrigatorio.
  assert.match(
    panel,
    /disabled=\{\r?\n\s*save\.isPending \|\|\r?\n\s*blocked \|\|\r?\n\s*stale \|\|\r?\n\s*!hasDecision \|\|\r?\n\s*reasonTooShort\r?\n\s*\}/,
  );
  assert.match(panel, /const AUTHORITY_REASON_MIN = 8;/);
  assert.match(policyService, /const REASON_MIN_LENGTH = 8;/);
  assert.match(controller, /@MinLength\(8\)/);
});

test("the DEFAULT shows up as the default, never as somebody's choice", () => {
  // O servidor devolve a marca...
  assert.match(policyService, /isDefault: row === null,/);
  assert.match(policyService, /reason: row\?\.reason \?\? null,/);
  // ...e o default vem do MESMO dado que o runtime usa quando nao ha linha.
  assert.match(authorityModule, /export const DEFAULT_AUTHORITY_POLICY:/);
  assert.match(policyService, /DEFAULT_AUTHORITY_POLICY/);

  // ...e a tela diz, com todas as letras, que nada acontece ate ligar.
  assert.match(apiSource, /isDefault: boolean;/);
  assert.match(panel, /policy\.data\.isDefault \? \(/);
  assert.match(panel, /authority\.default\.badge/);
  assert.match(panel, /authority\.default\.body/);

  for (const [name, source] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const block = authorityBlock(source);
    assert.match(
      block.get("default.badge") ?? "",
      /(espelh|mirror)/i,
      `${name}: o selo do default precisa nomear o modo espelho`,
    );
    assert.match(
      block.get("default.body") ?? "",
      /(Nada acontece até|Nothing happens until)/,
      `${name}: o aviso "nada acontece ate ligar" e a frase que faltava no sistema`,
    );
  }
});

test("an absent field is never wiped without an explicit intent", () => {
  // Mesclagem sobre o ATUAL por padrao; o default so vira base com `reset`.
  assert.match(
    policyService,
    /input\.omitted === 'reset' \|\| !current\r?\n\s*\? \{ \.\.\.DEFAULT_AUTHORITY_POLICY \}/,
  );
  assert.match(
    policyService,
    /ownsStockEffects: input\.ownsStockEffects \?\? base\.ownsStockEffects,/,
  );
  // Todos os interruptores sao OPCIONAIS no DTO — obrigatorio e so o motivo.
  for (const field of [
    "ownsOrderLifecycle",
    "ownsStockEffects",
    "ownsKitchenTickets",
    "ownsBilling",
    "ownsFiscal",
    "authorityMode",
  ]) {
    assert.match(
      controller,
      new RegExp(`@IsOptional\\(\\)[\\s\\S]{0,80}?${field}\\?:`),
      `${field} precisa ser opcional para a mesclagem existir`,
    );
  }
  assert.match(controller, /reason!: string;/);
  assert.match(apiSource, /omitted\?: "keep" \| "reset";/);
});

test("every write leaves an audit trail with who, when and from-what-to-what", () => {
  assert.match(policyService, /action: 'integration_authority\.updated',/);
  assert.match(policyService, /entity: 'IntegrationAuthorityPolicy',/);
  assert.match(policyService, /before: auditSnapshot\(before\),/);
  assert.match(policyService, /after: auditSnapshot\(after\),/);
  assert.match(policyService, /userId: user\.sub,/);
  assert.match(policyService, /decidedBy: user\.sub, decidedAt/);
  // O "antes" da PRIMEIRA decisao e o default marcado: sem ele a trilha comeca
  // do nada e ninguem prova que a conexao espelhava por omissao.
  assert.match(
    policyService,
    /isDefault: true,\r?\n\s*\.\.\.DEFAULT_AUTHORITY_POLICY,/,
  );
});

test("the effects summary comes from the SERVER, never re-derived on screen", () => {
  // Reimplementar resolveAuthority no cliente e o caminho para a tela afirmar
  // o contrario do que o pedido vai encontrar (flags ligados com o modo ainda
  // em espelho, por exemplo).
  assert.match(policyService, /const decision = resolveAuthority\(row\);/);
  assert.match(apiSource, /export type IntegrationAuthorityEffects = \{/);
  assert.match(panel, /policy\.data\.effects\[key\]/);
  for (const source of [panel, center]) {
    assert.doesNotMatch(
      source,
      /function resolveAuthority/,
      "a decisao mora no servidor; uma segunda copia aqui diverge",
    );
  }
  // E o resumo se declara DESATUALIZADO enquanto ha rascunho por salvar.
  assert.match(panel, /authority\.effects\.pending/);
});

test("a decision taken elsewhere is not silently overwritten", () => {
  assert.match(apiSource, /expectedUpdatedAt\?: string \| null;/);
  assert.match(
    panel,
    /expectedUpdatedAt: baseline \? baseline\.updatedAt : null,/,
  );
  assert.match(panel, /value\.status === 409/);
  assert.match(panel, /setStale\(true\)/);
  assert.match(policyService, /INTEGRATION_AUTHORITY_STALE/);
  // E a gravacao e serializada no banco: sem o lock, duas abas fazem
  // leitura-modificacao-escrita sobre o mesmo passado.
  assert.match(policyService, /pg_advisory_xact_lock/);
});

test("the panel is mounted for every connection, keyed per connection", () => {
  assert.match(center, /<IntegrationAuthorityPanel/);
  assert.match(center, /key=\{`authority-\$\{selected\.publicId\}`\}/);
  // Nao e exclusivo do iFood: a matriz e lida no caminho GENERICO de pedidos.
  assert.doesNotMatch(
    center,
    /selected\.provider === "ifood" && \(\r?\n\s*<IntegrationAuthorityPanel/,
  );
});

test("the authority panel ships in its own chunk, apart from the central", () => {
  // O passo a passo do piloto monta o painel pelo slot `authorityPanel`. Com
  // um so carregador ele baixava a central inteira (40 KiB brotli) para
  // mostrar um painel de poucos KiB. A regressao seria SILENCIOSA: o chunk do
  // painel continuaria existindo, so que arrastando a central atras dele —
  // nenhum gate de orcamento olha o que um import() puxa.
  assert.match(entry, /import\("\.\/IntegrationAuthorityPanel"\)/);
  assert.match(entry, /import\("\.\/IntegrationManagementCenter"\)/);
  assert.doesNotMatch(
    entry,
    /loadManagementCenter\(\)\.then\(\(\{ IntegrationAuthorityPanel \}\)/,
    "o painel nao pode ser resolvido do chunk da central",
  );
  assert.doesNotMatch(
    panel,
    /from "\.\/Integration(Management)?Center"/,
    "qualquer import da central arrasta o chunk dela para o do painel",
  );
  assert.match(panel, /export function IntegrationAuthorityPanel\(/);
  // E a central monta o painel do modulo novo, nao de uma copia local.
  assert.match(center, /from "\.\/IntegrationAuthorityPanel"/);
  assert.doesNotMatch(center, /function IntegrationAuthorityPanel\(/);
});

test("the panel styles use semantic tokens only — it must survive dark mode", () => {
  const block = css.slice(css.indexOf(".integration-authority"));
  assert.ok(block.length > 500, "o bloco de estilo da autoridade sumiu");
  assert.doesNotMatch(
    block,
    /#[0-9a-fA-F]{3,8}/,
    "cor literal aqui apaga o bloco mais importante da tela no tema escuro",
  );
  for (const selector of [
    ".integration-authority-default",
    ".integration-authority-mode",
    ".integration-authority-cap",
    ".integration-authority-blocked",
    ".integration-authority-effects",
  ]) {
    assert.ok(block.includes(selector), `falta estilo para ${selector}`);
  }
});

/** Folhas de `integrations.center.authority` de um catalogo, achatadas. */
function authorityBlock(source) {
  const lines = source.split(/\r?\n/);
  const root = lines.findIndex((line) => /^ {2}integrations: \{$/.test(line));
  assert.ok(root >= 0, "raiz integrations ausente");
  const start = lines.findIndex(
    (line, index) => index > root && /^ {6}authority: \{$/.test(line),
  );
  assert.ok(start >= 0, "bloco authority ausente em integrations.center");

  const leaves = new Map();
  const stack = [];
  let pending = null;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^ {6}\},?$/.test(line)) break;
    const open = line.match(/^\s+([a-zA-Z0-9_]+): \{$/);
    if (open) {
      stack.push(open[1]);
      pending = null;
      continue;
    }
    if (/^\s+\},?$/.test(line)) {
      stack.pop();
      pending = null;
      continue;
    }
    // Valor na MESMA linha da chave, ou quebrado na linha seguinte pelo
    // prettier — os dois formatos convivem no catalogo.
    const inline = line.match(/^\s+([a-zA-Z0-9_]+): (".*")/);
    if (inline) {
      leaves.set([...stack, inline[1]].join("."), inline[2]);
      pending = null;
      continue;
    }
    const wrapped = line.match(/^\s+([a-zA-Z0-9_]+):$/);
    if (wrapped) {
      pending = [...stack, wrapped[1]].join(".");
      continue;
    }
    if (pending) {
      leaves.set(pending, line.trim());
      pending = null;
    }
  }
  return leaves;
}

test("every authority string exists in BOTH catalogs", () => {
  const used = new Set();
  for (const match of panel.matchAll(
    /"integrations\.center\.authority\.([a-zA-Z0-9_.]+)"/g,
  )) {
    used.add(match[1]);
  }
  assert.ok(
    used.size > 25,
    `o painel deveria usar dezenas de strings, achou ${used.size}`,
  );
  // As chaves que carregam o SIGNIFICADO do bloco precisam estar entre elas.
  for (const key of [
    "default.badge",
    "default.body",
    "incoherent",
    "capabilities.order.title",
    "capabilities.stock.title",
    "capabilities.kitchen.title",
    "capabilities.fiscal.title",
    "effects.pending",
    "reason.tooShort",
    "stale",
  ]) {
    assert.ok(used.has(key), `a tela precisa usar authority.${key}`);
  }

  for (const [name, source] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const leaves = authorityBlock(source);
    for (const key of used) {
      assert.ok(
        leaves.has(key),
        `${name}: falta integrations.center.authority.${key}`,
      );
    }
    // As interpolacoes precisam existir, senao a frase perde o sujeito.
    assert.match(leaves.get("incoherent") ?? "", /\{\{fields\}\}/, `${name}`);
    assert.match(leaves.get("incoherent") ?? "", /\{\{gate\}\}/, `${name}`);
    assert.match(leaves.get("decidedBy") ?? "", /\{\{who\}\}/, `${name}`);
    assert.match(leaves.get("decidedBy") ?? "", /\{\{when\}\}/, `${name}`);
    assert.match(leaves.get("inertInMode") ?? "", /\{\{mode\}\}/, `${name}`);
  }
});

test("the owner-facing wording never leaks the internal field names", () => {
  // "ownsStockEffects" nao e portugues nem ingles de dono de restaurante. A
  // tela inteira fala de comanda, estoque, caixa e nota.
  for (const [name, source] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const leaves = authorityBlock(source);
    for (const [key, value] of leaves) {
      assert.doesNotMatch(
        value,
        /owns[A-Z]|authorityMode|CONTROL_PLANE_READ|RESTAURANT_OS_SOR/,
        `${name}: authority.${key} vazou nome de campo interno`,
      );
    }
  }
});
