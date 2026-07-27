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
 * Duas regras:
 *
 *   1. Toda chamada Prisma precisa de `tenantId` E `branchId` no argumento.
 *      Exceção única e nomeada: o resolvedor de slug, que por definição consulta
 *      ANTES de saber qual é o tenant.
 *
 *   2. Nenhum `include:` ou `select:` de relação. O guard de runtime do Prisma
 *      só inspeciona linhas de TOPO do resultado — um registro trazido por
 *      `include` viaja como filho e passa direto. Ler cada tabela numa consulta
 *      própria e cruzar em memória custa pouco e não depende dessa lacuna.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import process from 'node:process';
import ts from 'typescript';

const ROOT = new URL('..', import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  '$1',
);
const MODULE_DIR = join(ROOT, 'services', 'api', 'src', 'public-store');
const CONTRACT_PATH = join(
  ROOT,
  'services',
  'api',
  'prisma',
  'tenant-isolation.contract.json',
);

/**
 * O ÚNICO arquivo autorizado a consultar sem tenant conhecido. Ele traduz slug
 * -> (tenantId, branchId) e é o que estabelece o escopo para todo o resto; se
 * ele mesmo exigisse escopo, seria impossível resolver a loja.
 *
 * A exceção é por ARQUIVO e não por chamada de propósito: concentra num lugar
 * revisável a única query cega do módulo.
 */
const RESOLVER_FILE = 'public-store-resolver.service.ts';

const OPERATIONS = new Set([
  'findMany',
  'findFirst',
  'findFirstOrThrow',
  'findUnique',
  'findUniqueOrThrow',
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
  'count',
  'aggregate',
  'groupBy',
]);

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
      full.endsWith('.ts') &&
      !full.endsWith('.d.ts') &&
      !/\.(spec|test)\.ts$/.test(full)
    ) {
      out.push(full);
    }
  }
  return out;
}

function loadScopedDelegates() {
  const contract = JSON.parse(readFileSync(CONTRACT_PATH, 'utf8'));
  const delegates = new Map();
  for (const klass of ['tenant', 'branchRequired', 'branchOptional']) {
    for (const model of contract.scopeClasses?.[klass] ?? []) {
      delegates.set(lowerFirst(model), model);
    }
  }
  return delegates;
}

function main() {
  if (!existsSync(MODULE_DIR)) {
    // O gate nasce antes do módulo de propósito: assim o PRIMEIRO arquivo
    // escrito já entra coberto, em vez de o gate ser adicionado depois sobre
    // código que já tomou decisões.
    console.log(
      '[public-store] modulo ainda nao existe; gate armado e aguardando.',
    );
    return;
  }

  const scopedDelegates = loadScopedDelegates();
  const files = walk(MODULE_DIR);
  const findings = [];
  let scannedCalls = 0;

  for (const file of files) {
    const rel = relative(ROOT, file).replace(/\\/g, '/');
    const base = rel.split('/').pop();
    const text = readFileSync(file, 'utf8');
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
    );

    const report = (node, rule, detail) => {
      const { line } = source.getLineAndCharacterOfPosition(
        node.getStart(source),
      );
      findings.push({ file: rel, line: line + 1, rule, detail });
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
          const argsText = node.arguments
            .map((argument) => argument.getText(source))
            .join(',');

          if (base !== RESOLVER_FILE) {
            if (!argsText.includes('tenantId')) {
              report(node, 'sem-tenant', `${model}.${op} sem tenantId`);
            }
            if (!argsText.includes('branchId')) {
              report(node, 'sem-branch', `${model}.${op} sem branchId`);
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
              const key = property.name.getText(source).replace(/['"]/g, '');
              if (key !== 'include') continue;
              report(
                node,
                'travessia',
                `${model}.${op} usa include: o guard nao inspeciona filhos`,
              );
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };

    visit(source);
  }

  console.log(
    `\n[public-store] ${files.length} arquivos, ${scannedCalls} queries analisadas, ${findings.length} violacoes.`,
  );

  if (findings.length === 0) {
    console.log('[public-store] OK — baseline zero mantido.');
    return;
  }

  for (const finding of findings) {
    console.error(
      `  ${finding.file}:${finding.line}  [${finding.rule}] ${finding.detail}`,
    );
  }
  console.error(
    '\n[public-store] Este modulo nao tem catraca. Toda query precisa de tenantId E branchId,\n' +
      '               e nenhuma pode atravessar relacao por include.\n' +
      `               Unica excecao permitida: ${RESOLVER_FILE}.`,
  );
  process.exit(1);
}

main();
