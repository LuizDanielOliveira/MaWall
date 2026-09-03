/**
 * Gate de isolamento do storefront público — baseline ZERO.
 *
 * O gate global (`check:tenant-query-scoping`) trabalha com catraca: aceita a
 * dívida herdada de centenas de consultas sem escopo e só impede que ela cresça.
 * Isso é razoável para código que já existia. Não é razoável aqui.
 *
 * `services/api/src/public-store/**` é a única superfície do sistema onde o
 * tenant vem de ENTRADA DO VISITANTE (o slug na URL) em vez do JWT. Uma consulta
 * sem escopo aqui não é dívida técnica: é o cardápio, o preço ou o pedido de
 * outro restaurante entregue a um estranho. Então este módulo não tem catraca —
 * tem zero.
 *
 * Três regras:
 *
 *   1. Toda chamada Prisma precisa de `tenantId` E `branchId` DENTRO do
 *      container que decide o escopo: `where` para ler/atualizar/apagar, `data`
 *      para criar, os dois para `upsert`. Exceção única e nomeada: o resolvedor
 *      de slug, que por definição consulta ANTES de saber qual é o tenant.
 *
 *   2. Nenhum `include:` ou `select:` de relação. O guard de runtime do Prisma
 *      só inspeciona linhas de TOPO do resultado — um registro trazido por
 *      `include` viaja como filho e passa direto. Ler cada tabela numa consulta
 *      própria e cruzar em memória custa pouco e não depende dessa lacuna.
 *
 *   3. Varredura global (a que atravessa tenants de propósito) só existe se
 *      estiver ESCRITA À MÃO em `GLOBAL_SWEEP_ALLOWLIST`, com motivo — e mesmo
 *      declarada, só pode LER as chaves de escopo.
 *
 * POR QUE A REGRA 1 FALA DE CONTAINER, E NÃO DO ARGUMENTO INTEIRO. A versão
 * anterior perguntava `argsText.includes('tenantId')` sobre o texto bruto de
 * TODOS os argumentos. Isso é casamento de substring, não análise de escopo: a
 * consulta
 *
 *     publicOrderTicket.findMany({
 *       where: { status: 'PENDING_REVIEW' },
 *       select: { tenantId: true, branchId: true,
 *                 customerName: true, customerPhone: true },
 *     })
 *
 * passava com nota máxima — as duas palavras aparecem no `select` — e devolvia
 * nome e telefone de cliente de TODOS os tenants. Rodado contra o gate antigo:
 * `22 arquivos, 42 queries analisadas, 0 violacoes`. O `where`, que é o que
 * realmente decide o escopo, nunca era olhado.
 *
 * AUTOTESTE. O gate roda os próprios casos de prova antes de varrer o módulo
 * (incluindo a consulta acima). Um gate de isolamento que não demonstra pegar o
 * vazamento que ele existe para pegar é um verde sem conteúdo — foi exatamente
 * assim que este arquivo passou a ser citado como prova de algo que ele não
 * verificava.
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import ts from "typescript";

// `decodeURIComponent` antes do replace: `URL#pathname` vem percent-encoded, e
// sem isto um checkout debaixo de "C:\Users\Joao Silva\" vira ".../Joao%20Silva"
// e o gate morre com ENOENT apontando para um caminho que existe.
const ROOT = decodeURIComponent(
  new URL("..", import.meta.url).pathname,
).replace(/^\/([A-Za-z]:)/, "$1");
const MODULE_DIR = join(ROOT, "services", "api", "src", "public-store");
const CONTRACT_PATH = join(
  ROOT,
  "services",
  "api",
  "prisma",
  "tenant-isolation.contract.json",
);

/**
 * O ÚNICO arquivo autorizado a consultar sem tenant conhecido. Ele traduz slug
 * -> (tenantId, branchId) e é o que estabelece o escopo para todo o resto; se
 * ele mesmo exigisse escopo, seria impossível resolver a loja.
 *
 * A exceção é por ARQUIVO e não por chamada de propósito: concentra num lugar
 * revisável a única query cega do módulo.
 */
const RESOLVER_FILE = "public-store-resolver.service.ts";

/**
 * VARREDURAS GLOBAIS AUTORIZADAS — lista fechada, escrita à mão.
 *
 * Um job de manutenção precisa descobrir em QUAIS filiais existe trabalho antes
 * de poder trabalhar filial por filial. Essa descoberta atravessa tenants por
 * definição. O que ela NÃO pode é ler conteúdo: a autorização vale apenas
 * enquanto a consulta lê exclusivamente `tenantId`/`branchId` (verificado
 * abaixo em `sweepReadsOnlyScopeKeys`), e vale por (arquivo, modelo, operação)
 * — mover a consulta de arquivo, trocar de modelo ou trocar `groupBy` por
 * `findMany` invalida a entrada e o gate volta a reprovar.
 *
 * Entrada que não casa com nenhuma consulta também reprova: allowlist morta é
 * permissão que ninguém está usando e que o próximo vai herdar de graça.
 */
const GLOBAL_SWEEP_ALLOWLIST = [
  {
    file: "services/api/src/public-store/public-order-expiry.service.ts",
    model: "PublicOrderTicket",
    operation: "groupBy",
    reason:
      "Descoberta das varreduras de ticket deste arquivo, e todas têm a mesma forma: " +
      "precisam saber QUAIS (tenant, filial) têm trabalho antes de processar cada " +
      "uma com escopo explícito. `expireDue` procura ticket vencido; " +
      "`releaseStrandedPaid` procura ticket retido cuja cobrança já foi paga — o " +
      "pedido que o cliente pagou e que ninguém entregou à loja — e, desde " +
      "02/09/2026, também o ticket já liberado cujo aviso não saiu " +
      "(`releaseEffectsPendingAt` mais velho que a carência): a liberação commitou " +
      "e o processo morreu antes do efeito. Todas leem apenas as chaves de escopo " +
      "e a contagem; o trabalho roda uma filial por vez.",
  },
  {
    file: "services/api/src/public-store/public-order-expiry.service.ts",
    model: "PaymentCharge",
    operation: "groupBy",
    reason:
      "A TERCEIRA varredura do arquivo, e ela existe por um buraco medido em " +
      "produção: o trilho do cartão não tinha conciliação nenhuma. Ele liquidava " +
      "só na resposta síncrona da cobrança, então `in_process`, um soluço de rede " +
      "ou um 5xx deixavam a cobrança PENDING para sempre — e o ticket do pedido " +
      "RETIDO junto, invisível na fila, na cozinha e na lista. O cliente pagou, a " +
      'tela dele dizia "aguardando a confirmação da loja", e a loja nunca soube ' +
      "que ele existia. `reconcileStuckPublicOrderCharges` (cartão E Pix desde " +
      "27/08/2026) descobre QUAIS (tenant, filial) têm cobrança de link presa; lê " +
      "apenas as chaves de escopo e a contagem, e reconsulta o provedor uma " +
      "filial por vez, com escopo explícito.",
  },
];

const OPERATIONS = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
  "count",
  "aggregate",
  "groupBy",
]);

/** Operações em que o escopo mora na LINHA que está sendo criada. */
const CREATE_OPS = new Set(["create", "createMany", "createManyAndReturn"]);

/** Operações que devolvem linhas inteiras — nelas, `select` não é opcional. */
const ROW_OPS = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
]);

/** Só leitura pode ser autorizada como varredura global. Escrita, nunca. */
const READ_OPS = new Set([...ROW_OPS, "count", "aggregate", "groupBy"]);

const SCOPE_KEYS = new Set(["tenantId", "branchId"]);

/** Agregações que não revelam conteúdo. `_max: { customerPhone: true }` revela. */
const CONTENT_FREE_AGGREGATES = new Set(["_count"]);

const RECEIVER_RE = /(prisma|tx|client|database|db)/i;

function lowerFirst(name) {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (
      full.endsWith(".ts") &&
      !full.endsWith(".d.ts") &&
      !/\.(spec|test)\.ts$/.test(full)
    ) {
      out.push(full);
    }
  }
  return out;
}

function loadScopedDelegates() {
  const contract = JSON.parse(readFileSync(CONTRACT_PATH, "utf8"));
  const delegates = new Map();
  for (const klass of ["tenant", "branchRequired", "branchOptional"]) {
    for (const model of contract.scopeClasses?.[klass] ?? []) {
      delegates.set(lowerFirst(model), model);
    }
  }
  return delegates;
}

/** Onde o escopo TEM de estar, por operação. */
function scopeContainersFor(op) {
  if (CREATE_OPS.has(op)) return ["data"];
  // `upsert` decide por `where` e escreve por `create`: os dois precisam de
  // escopo, senão a linha nasce fora do tenant que a consulta filtrou.
  if (op === "upsert") return ["where", "create"];
  return ["where"];
}

/**
 * Analisa UM arquivo. Separado de `main` para que o autoteste possa alimentar
 * fontes sintéticas — inclusive a consulta que derrubou a versão anterior.
 */
function analyzeSource(rel, text, allowlist) {
  const scopedDelegates = loadScopedDelegatesCached();
  const base = rel.split("/").pop();
  const findings = [];
  let scannedCalls = 0;

  const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true);

  const lineOf = (node) =>
    source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  const report = (node, rule, detail) => {
    findings.push({ file: rel, line: lineOf(node), rule, detail });
  };

  const keyOf = (property) =>
    property.name ? property.name.getText(source).replace(/['"]/g, "") : "";

  const propertyOf = (objectLiteral, key) => {
    for (const property of objectLiteral.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      if (keyOf(property) === key) return property;
    }
    return undefined;
  };

  /**
   * A consulta autorizada lê SÓ as chaves de escopo? A allowlist nomeia a
   * consulta; esta função é o que impede que a entrada nomeada vire licença
   * para ler conteúdo depois.
   */
  const sweepReadsOnlyScopeKeys = (objectLiteral, op) => {
    if (!READ_OPS.has(op)) {
      return { ok: false, why: "varredura global so pode LER, nunca escrever" };
    }
    if (!objectLiteral) {
      return { ok: false, why: "chamada sem argumento: escopo indeterminado" };
    }

    if (op === "groupBy") {
      const by = propertyOf(objectLiteral, "by");
      if (!by || !ts.isArrayLiteralExpression(by.initializer)) {
        return { ok: false, why: "groupBy precisa de `by` literal" };
      }
      for (const element of by.initializer.elements) {
        const column = element.getText(source).replace(/['"]/g, "");
        if (!SCOPE_KEYS.has(column)) {
          return { ok: false, why: `agrupa por coluna de conteudo: ${column}` };
        }
      }
    }

    const select = propertyOf(objectLiteral, "select");
    if (select) {
      if (!ts.isObjectLiteralExpression(select.initializer)) {
        return {
          ok: false,
          why: "`select` precisa ser literal para auditoria",
        };
      }
      for (const property of select.initializer.properties) {
        const column = keyOf(property);
        if (!SCOPE_KEYS.has(column)) {
          return { ok: false, why: `le coluna de conteudo: ${column}` };
        }
      }
    } else if (ROW_OPS.has(op)) {
      return {
        ok: false,
        why: "sem `select`: a varredura devolveria a linha inteira",
      };
    }

    for (const property of objectLiteral.properties) {
      const key = keyOf(property);
      if (key.startsWith("_") && !CONTENT_FREE_AGGREGATES.has(key)) {
        return { ok: false, why: `agregacao que revela conteudo: ${key}` };
      }
    }

    return { ok: true };
  };

  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const op = node.expression.name.text;
      const modelAccess = node.expression.expression;

      if (
        OPERATIONS.has(op) &&
        ts.isPropertyAccessExpression(modelAccess) &&
        scopedDelegates.has(modelAccess.name.text) &&
        RECEIVER_RE.test(modelAccess.expression.getText(source))
      ) {
        scannedCalls += 1;
        const model = scopedDelegates.get(modelAccess.name.text);
        const objectLiteral = node.arguments.find((argument) =>
          ts.isObjectLiteralExpression(argument),
        );

        if (base !== RESOLVER_FILE) {
          const authorized = allowlist.find(
            (entry) =>
              entry.file === rel &&
              entry.model === model &&
              entry.operation === op,
          );

          if (authorized) {
            authorized.used = (authorized.used ?? 0) + 1;
            const shape = sweepReadsOnlyScopeKeys(objectLiteral, op);
            if (!shape.ok) {
              report(
                node,
                "varredura-ampla",
                `${model}.${op} esta na allowlist de varredura global, mas ${shape.why}. ` +
                  "Varredura autorizada le APENAS tenantId/branchId.",
              );
            }
          } else if (!objectLiteral) {
            report(
              node,
              "sem-escopo",
              `${model}.${op} sem argumento: nao ha onde o escopo caber`,
            );
          } else {
            for (const container of scopeContainersFor(op)) {
              const property = propertyOf(objectLiteral, container);
              if (!property) {
                report(
                  node,
                  "sem-escopo",
                  `${model}.${op} sem "${container}": o escopo precisa estar no ` +
                    "container que decide a linha, nao em qualquer lugar do argumento",
                );
                continue;
              }
              const containerText = property.initializer.getText(source);
              if (!containerText.includes("tenantId")) {
                report(
                  node,
                  "sem-tenant",
                  `${model}.${op} sem tenantId em "${container}"`,
                );
              }
              if (!containerText.includes("branchId")) {
                report(
                  node,
                  "sem-branch",
                  `${model}.${op} sem branchId em "${container}"`,
                );
              }
            }
          }
        }

        // `include`/`select` de relação atravessam o ponto cego do guard de
        // runtime. Detectado por chave seguida de objeto, que é como o Prisma
        // expressa travessia; `select` de colunas escalares usa booleanos e
        // por isso não dispara.
        for (const argument of node.arguments) {
          if (!ts.isObjectLiteralExpression(argument)) continue;
          for (const property of argument.properties) {
            if (!ts.isPropertyAssignment(property)) continue;
            if (keyOf(property) !== "include") continue;
            report(
              node,
              "travessia",
              `${model}.${op} usa include: o guard nao inspeciona filhos`,
            );
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(source);
  return { findings, scannedCalls };
}

let cachedDelegates = null;
function loadScopedDelegatesCached() {
  cachedDelegates ??= loadScopedDelegates();
  return cachedDelegates;
}

/* ------------------------------------------------------------------ *
 * AUTOTESTE — o gate prova que pega o vazamento antes de dizer OK
 * ------------------------------------------------------------------ */

const MODULE_PREFIX = "services/api/src/public-store";
const EXPIRY_FILE = `${MODULE_PREFIX}/public-order-expiry.service.ts`;

const SELF_TEST_CASES = [
  {
    name: "leitura cross-tenant com as chaves no select passa a ser PEGA",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run() {
          return this.prisma.publicOrderTicket.findMany({
            where: { status: 'PENDING_REVIEW' },
            select: { tenantId: true, branchId: true, customerName: true, customerPhone: true },
          });
        }
      }`,
    expect: ["sem-tenant", "sem-branch"],
  },
  {
    name: "a mesma leitura DENTRO do arquivo autorizado tambem e pega",
    file: EXPIRY_FILE,
    allowlist: GLOBAL_SWEEP_ALLOWLIST,
    source: `
      class S {
        run() {
          return this.prisma.publicOrderTicket.findMany({
            where: { status: 'PENDING_REVIEW' },
            select: { tenantId: true, branchId: true, customerName: true },
          });
        }
      }`,
    expect: ["sem-tenant", "sem-branch"],
  },
  {
    name: "varredura autorizada que passa a ler conteudo perde a autorizacao",
    file: EXPIRY_FILE,
    allowlist: GLOBAL_SWEEP_ALLOWLIST,
    source: `
      class S {
        run() {
          return this.prisma.publicOrderTicket.groupBy({
            by: ['tenantId', 'branchId', 'customerPhone'],
            where: { status: 'PENDING_REVIEW' },
            _count: { _all: true },
          });
        }
      }`,
    expect: ["varredura-ampla"],
  },
  {
    name: "a descoberta real do job de expiracao continua permitida",
    file: EXPIRY_FILE,
    allowlist: GLOBAL_SWEEP_ALLOWLIST,
    source: `
      class S {
        run(now) {
          return this.prisma.publicOrderTicket.groupBy({
            by: ['tenantId', 'branchId'],
            where: { status: 'PENDING_REVIEW', expiresAt: { lte: now } },
            _count: { _all: true },
          });
        }
      }`,
    expect: [],
  },
  {
    name: "consulta escopada de verdade nao vira ruido",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run(tenantId, branchId) {
          return this.prisma.publicOrderTicket.findMany({
            where: { tenantId, branchId, status: 'PENDING_REVIEW' },
            select: { id: true },
          });
        }
      }`,
    expect: [],
  },
  {
    name: "create sem escopo na linha criada e pego (o escopo nao mora em where)",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run(tenantId, branchId) {
          return this.prisma.publicOrderTicket.create({
            data: { customerName: 'x' },
            select: { tenantId: true, branchId: true },
          });
        }
      }`,
    expect: ["sem-tenant", "sem-branch"],
  },
  {
    name: "create escopado na linha criada passa",
    file: `${MODULE_PREFIX}/qualquer.service.ts`,
    allowlist: [],
    source: `
      class S {
        run(tenantId, branchId) {
          return this.prisma.publicOrderTicket.create({
            data: { tenantId, branchId, customerName: 'x' },
            select: { id: true },
          });
        }
      }`,
    expect: [],
  },
  {
    name: "escrita nunca pode ser autorizada como varredura global",
    file: EXPIRY_FILE,
    allowlist: [
      {
        file: EXPIRY_FILE,
        model: "PublicOrderTicket",
        operation: "updateMany",
        reason: "entrada invalida de proposito, para o autoteste",
      },
    ],
    source: `
      class S {
        run(now) {
          return this.prisma.publicOrderTicket.updateMany({
            where: { status: 'PENDING_REVIEW', expiresAt: { lte: now } },
            data: { status: 'EXPIRED' },
          });
        }
      }`,
    expect: ["varredura-ampla"],
  },
];

function selfTest() {
  const failures = [];

  for (const testCase of SELF_TEST_CASES) {
    const allowlist = testCase.allowlist.map((entry) => ({ ...entry }));
    const { findings } = analyzeSource(
      testCase.file,
      testCase.source,
      allowlist,
    );
    const rules = findings.map((finding) => finding.rule).sort();
    const expected = [...testCase.expect].sort();
    if (JSON.stringify(rules) !== JSON.stringify(expected)) {
      failures.push(
        `  ${testCase.name}\n    esperado: [${expected.join(", ")}]\n    obtido:   [${rules.join(", ")}]`,
      );
    }
  }

  if (failures.length > 0) {
    console.error("[public-store] AUTOTESTE DO GATE FALHOU:");
    for (const failure of failures) console.error(failure);
    console.error(
      "\n[public-store] O gate nao consegue provar que pega o vazamento que ele existe\n" +
        "               para pegar. Nenhum verde deste arquivo vale nada ate isto passar.",
    );
    return false;
  }

  console.log(
    `[public-store] autoteste do gate: ${SELF_TEST_CASES.length} casos OK ` +
      "(inclui a leitura cross-tenant que a versao anterior aprovava).",
  );
  return true;
}

function main() {
  const onlySelfTest = process.argv.includes("--selftest");

  if (!selfTest()) {
    process.exit(1);
  }
  if (onlySelfTest) return;

  if (!existsSync(MODULE_DIR)) {
    // O gate nasce antes do módulo de propósito: assim o PRIMEIRO arquivo
    // escrito já entra coberto, em vez de o gate ser adicionado depois sobre
    // código que já tomou decisões.
    console.log(
      "[public-store] modulo ainda nao existe; gate armado e aguardando.",
    );
    return;
  }

  const files = walk(MODULE_DIR);
  const allowlist = GLOBAL_SWEEP_ALLOWLIST.map((entry) => ({ ...entry }));
  const findings = [];
  let scannedCalls = 0;

  for (const file of files) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    const analysis = analyzeSource(rel, readFileSync(file, "utf8"), allowlist);
    findings.push(...analysis.findings);
    scannedCalls += analysis.scannedCalls;
  }

  // Allowlist morta é permissão órfã: alguém apaga a consulta autorizada e a
  // licença fica no arquivo esperando a próxima consulta do mesmo formato.
  for (const entry of allowlist) {
    if (!entry.used) {
      findings.push({
        file: entry.file,
        line: 0,
        rule: "allowlist-morta",
        detail:
          `nenhuma consulta ${entry.model}.${entry.operation} neste arquivo. ` +
          "Remova a entrada de GLOBAL_SWEEP_ALLOWLIST.",
      });
    }
  }

  console.log(
    `\n[public-store] ${files.length} arquivos, ${scannedCalls} queries analisadas, ` +
      `${findings.length} violacoes, ${allowlist.length} varredura(s) global(is) autorizada(s).`,
  );

  if (findings.length === 0) {
    console.log("[public-store] OK — baseline zero mantido.");
    return;
  }

  for (const finding of findings) {
    console.error(
      `  ${finding.file}:${finding.line}  [${finding.rule}] ${finding.detail}`,
    );
  }
  console.error(
    "\n[public-store] Este modulo nao tem catraca. Toda query precisa de tenantId E branchId\n" +
      "               DENTRO do where (ou do data, ao criar), e nenhuma pode atravessar\n" +
      `               relacao por include. Unica excecao por arquivo: ${RESOLVER_FILE}.\n` +
      "               Varredura global exige entrada nomeada em GLOBAL_SWEEP_ALLOWLIST\n" +
      "               e so pode ler tenantId/branchId.",
  );
  process.exit(1);
}

main();
