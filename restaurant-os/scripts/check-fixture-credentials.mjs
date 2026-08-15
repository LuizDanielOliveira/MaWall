#!/usr/bin/env node
/**
 * Gate: nenhuma URL de banco versionada carrega senha.
 *
 * POR QUE EXISTE: o secret scan do CI (trufflehog, --results=verified,unknown)
 * nao distingue senha CENOGRAFICA de vazamento real — e esta certo em nao
 * distinguir; quem le o repo tambem nao distingue. Em 07/08/2026 esta classe
 * reprovou o pipeline TRES vezes, cada uma custando um deploy SKIPPED, porque
 * specs novos nasciam com usuario e senha na URL de fixture.
 *
 * A REGRA: fixture julga HOST, porta e banco — nunca credencial. Entao a forma
 * canonica traz so o usuario antes do arroba. Onde a senha for mesmo necessaria
 * (conexao real de teste), ela vem de variavel de ambiente, nao do fonte.
 *
 * ISENCOES: .env.example (documenta o formato com PLACEHOLDER em maiusculas) e
 * os workflows/compose de CI, onde a credencial e do servico efemero declarado
 * ali mesmo e nao ha o que vazar. Este proprio arquivo tambem se isenta: ele
 * PRECISA escrever a forma proibida para reconhece-la.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// `decodeURIComponent` antes do replace: `URL#pathname` vem percent-encoded, e
// sem isto um checkout debaixo de "C:\Users\Joao Silva\" vira ".../Joao%20Silva"
// e o gate morre com ENOENT apontando para um caminho que existe.
const ROOT = decodeURIComponent(
  new URL('..', import.meta.url).pathname,
).replace(/^\/([A-Za-z]:)/, '$1');

/** Esquema, usuario, DOIS-PONTOS, qualquer coisa, arroba — o segredo do meio. */
const CREDENTIALED_URL =
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[A-Za-z0-9._%-]+:[^@\s'"`]+@/;

/** Placeholders obvios de documentacao: PASSWORD, <senha>, ${VAR}, ***. */
const DOCUMENTED_PLACEHOLDER =
  /:(?:[A-Z_]{4,}|<[^>]+>|\$\{[^}]+\}|\*{3,}|__[^_]+__)@/;

const EXEMPT = [
  // O proprio gate: precisa escrever a forma proibida para reconhece-la.
  /(^|\/)scripts\/check-fixture-credentials\.mjs$/,
  /(^|\/)\.env\.example$/,
  /(^|\/)\.github\//,
  /(^|\/)deploy\/observability\/.*compose\.ya?ml$/,
  /(^|\/)docker-compose[^/]*\.ya?ml$/,
  /(^|\/)docs\//,
  /(^|\/)node_modules\//,
  /(^|\/)dist\//,
];

/**
 * Rastreados MAIS nao-rastreados que nao estao no .gitignore.
 *
 * Incluir os nao-rastreados e o que faz o gate morder ANTES do commit: se ele
 * olhasse so `git ls-files`, um spec recem-criado com senha passaria batido na
 * maquina de quem escreveu e so estouraria no CI depois do push — que e
 * exatamente o ciclo caro que este gate existe para encurtar.
 */
function candidateFiles() {
  const run = (args) =>
    execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
      .split('\0')
      .filter(Boolean);

  return [
    ...run(['ls-files', '-z']),
    ...run(['ls-files', '-z', '--others', '--exclude-standard']),
  ];
}

const offenders = [];
for (const relative of candidateFiles()) {
  if (EXEMPT.some((rule) => rule.test(relative))) continue;
  let content;
  try {
    content = readFileSync(`${ROOT}/${relative}`, 'utf8');
  } catch {
    continue; // binario ou link quebrado: nao e alvo deste gate
  }
  if (!CREDENTIALED_URL.test(content)) continue;

  content.split('\n').forEach((line, index) => {
    if (!CREDENTIALED_URL.test(line)) return;
    if (DOCUMENTED_PLACEHOLDER.test(line)) return;
    offenders.push({
      file: relative,
      line: index + 1,
      text: line.trim().slice(0, 120),
    });
  });
}

if (offenders.length > 0) {
  console.error(
    '[fixture-credentials] URL de banco COM SENHA em arquivo versionado:',
  );
  for (const hit of offenders) {
    console.error(`  ${hit.file}:${hit.line}  ${hit.text}`);
  }
  console.error('');
  console.error('Corrija removendo a senha: postgresql://app@host:5432/db');
  console.error(
    'Fixture julga host/porta/banco; credencial real vem de variavel de ambiente.',
  );
  process.exit(1);
}

console.log(
  '[fixture-credentials] OK — nenhuma URL de banco versionada carrega senha.',
);
