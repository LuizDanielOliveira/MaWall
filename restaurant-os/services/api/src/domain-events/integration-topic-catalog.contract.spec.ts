import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { INTEGRATION_TOPIC_CATALOG } from './event-topics';

/**
 * O AVISO PUBLICADO NUM CANAL QUE NAO EXISTE.
 *
 * O QUE ACONTECEU. `refund-intent.service.ts` cravava
 * `const REFUND_TOPIC = 'restaurant.payments.v1'` e escrevia esse nome direto na
 * linha do Outbox. O nome nao estava em NENHUMA das tres listas que decidem se
 * um destino existe: nao e um valor de `contextTopicMap` (`event-topics.ts`),
 * nao e um dos nove topicos que o entrypoint do broker cria — e a criacao
 * automatica esta desligada — e nao entra na allowlist `KAFKA_CONSUMER_TOPICS`.
 *
 * Entre 27 e 29/08/2026 isso produziu 16 avisos e entregou ZERO. Oito morreram
 * em dead-letter depois de 10 tentativas; os outros oito nunca chegaram a ser
 * tentados, porque o claim do Outbox recusa candidato que tenha predecessor
 * nao-PUBLICADO na mesma `partitionKey` (`outbox.service.ts:389-397`) — cada
 * morto trava para sempre o proximo aviso do mesmo estorno. Nao e que quebrou:
 * nunca funcionou uma vez.
 *
 * POR QUE NINGUEM RECLAMOU EM TRES DIAS. Tres specs tocavam exatamente aquela
 * linha do Outbox (`refund-intent.service.spec.ts:148`, `:423`, `:491`) e as
 * tres olhavam so para o `eventType`. NENHUMA olhava para onde o aviso ia. O
 * destino era o unico campo que ninguem conferia, e foi o unico que estava
 * errado — a familia "prova que nao prova".
 *
 * O QUE ESTE ARQUIVO AFIRMA, e por que sao duas varreduras e nao uma:
 *
 *   1. LITERAL — todo nome de topico escrito a mao no codigo de producao existe
 *      no catalogo. Pega o erro de digitacao no minuto em que ele e escrito.
 *
 *   2. ESTRUTURAL — quem escreve direto no `OutboxEvent`, fora do
 *      `DomainEventsService`, tem de derivar o endereco de `topicForEvent`.
 *      Existe porque a varredura literal e cega a
 *      `topic: algumaVariavel`: bastaria montar a string por concatenacao para
 *      o defeito voltar por baixo do gate. A regra estrutural nao depende da
 *      forma da string, so de onde o endereco veio.
 *
 * As duas varreduras se PROVAM antes de acusar: cada uma roda primeiro sobre um
 * fragmento sintetico que reproduz o defeito de 27/08, e o teste falha se a
 * varredura nao acusar esse fragmento. Sem isso, uma expressao regular quebrada
 * passaria a varrer zero arquivos e o gate ficaria verde para sempre — que e
 * como este defeito sobreviveria a propria cura.
 */

const SOURCE_ROOT = resolve(__dirname, '..');

/** O unico lugar autorizado a montar a linha do Outbox sem passar pelo mapa. */
const CATALOG_OWNERS = new Set([
  'domain-events/domain-events.service.ts',
  'domain-events/event-topics.ts',
]);

/**
 * COMENTARIO NAO E CODIGO — e a primeira coisa que este arquivo aprendeu.
 *
 * A varredura acusou, na primeira execucao, o proprio texto que documenta o
 * defeito em `refund-intent.service.ts`: uma nota historica citando
 * `restaurant.payments.v1` entre aspas. Foi prova barata de que a expressao
 * enxerga o padrao — e prova de que uma varredura que le comentario proibiria
 * o repositorio de explicar os proprios erros, que e exatamente a memoria que
 * evita a reincidencia. O scanner abaixo caminha caractere a caractere com
 * estado, em vez de tentar um regex "quase certo": strings e templates
 * sobrevivem, comentarios de linha e de bloco viram espaco.
 */
function codeOnly(source: string): string {
  let output = '';
  let index = 0;
  while (index < source.length) {
    const two = source.slice(index, index + 2);
    if (two === '//') {
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (two === '/*') {
      index += 2;
      while (index < source.length && source.slice(index, index + 2) !== '*/') {
        index += 1;
      }
      index += 2;
      continue;
    }
    const character = source[index];
    if (character === "'" || character === '"' || character === '`') {
      const quote = character;
      output += character;
      index += 1;
      while (index < source.length && source[index] !== quote) {
        if (source[index] === '\\') {
          output += source.slice(index, index + 2);
          index += 2;
          continue;
        }
        output += source[index];
        index += 1;
      }
      output += quote;
      index += 1;
      continue;
    }
    output += character;
    index += 1;
  }
  return output;
}

/**
 * `topic: 'literal'` na construcao de um evento, e `const ALGO_TOPIC = '...'`
 * na declaracao de uma constante de destino. As duas formas que o repositorio
 * ja usou.
 */
const INLINE_TOPIC = /\btopic\s*:\s*'([^'\n]+)'/g;
const TOPIC_CONSTANT = /\bconst\s+\w*TOPIC\w*\s*(?::[^=\n]+)?=\s*'([^'\n]+)'/g;

function topicLiteralsIn(source: string): string[] {
  const code = codeOnly(source);
  const found = new Set<string>();
  for (const pattern of [INLINE_TOPIC, TOPIC_CONSTANT]) {
    pattern.lastIndex = 0;
    for (const match of code.matchAll(pattern)) found.add(match[1]);
  }
  return [...found];
}

/**
 * Escreve no Outbox por fora do `DomainEventsService` — o unico caso em que o
 * autor precisa escolher um destino, e portanto o unico em que ele pode errar.
 */
function writesOutboxDirectly(source: string): boolean {
  return /\.outboxEvent\.create(Many)?\s*\(/.test(codeOnly(source));
}

function derivesTopicFromCatalog(source: string): boolean {
  return /\btopicForEvent\s*\(/.test(codeOnly(source));
}

/**
 * O reparo administrativo precisa reconhecer o destino historico invalido.
 * A excecao permite exatamente uma comparacao e um filtro findMany; nenhum
 * uso como destino de escrita, alias ou nova referencia e autorizado.
 */
function isHistoricalReadOnlyTopic(
  path: string,
  source: string,
  topic: string,
) {
  if (
    path !== 'domain-events/outbox-notification-disposition.service.ts' ||
    topic !== 'restaurant.payments.v1'
  )
    return false;
  const code = codeOnly(source);
  const tree = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
  let literals = 0;
  let declarations = 0;
  let comparisons = 0;
  let queries = 0;
  let forbidden = false;
  const visit = (node: ts.Node) => {
    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      node.text === topic
    )
      literals++;
    if (ts.isIdentifier(node) && node.text === 'LEGACY_TOPIC') {
      const parent = node.parent;
      if (
        ts.isVariableDeclaration(parent) &&
        parent.name === node &&
        parent.initializer &&
        ts.isStringLiteral(parent.initializer) &&
        parent.initializer.text === topic
      ) {
        declarations++;
      } else if (
        ts.isBinaryExpression(parent) &&
        parent.right === node &&
        parent.operatorToken.kind ===
          ts.SyntaxKind.ExclamationEqualsEqualsToken &&
        ts.isPropertyAccessExpression(parent.left) &&
        parent.left.name.text === 'topic'
      ) {
        comparisons++;
      } else if (
        ts.isPropertyAssignment(parent) &&
        parent.initializer === node &&
        parent.name.getText(tree) === 'topic'
      ) {
        const where = parent.parent.parent;
        const call = where.parent.parent;
        if (
          ts.isPropertyAssignment(where) &&
          where.name.getText(tree) === 'where' &&
          ts.isCallExpression(call) &&
          call.arguments[0] === where.parent &&
          ts.isPropertyAccessExpression(call.expression) &&
          call.expression.name.text === 'findMany' &&
          ts.isPropertyAccessExpression(call.expression.expression) &&
          call.expression.expression.name.text === 'outboxEvent'
        ) {
          queries++;
        } else forbidden = true;
      } else forbidden = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return (
    !forbidden &&
    literals === 1 &&
    declarations === 1 &&
    comparisons === 1 &&
    queries === 1
  );
}

function productionSources(): Array<{ path: string; source: string }> {
  const files: Array<{ path: string; source: string }> = [];
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory)) {
      const absolute = join(directory, entry);
      if (statSync(absolute).isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!entry.endsWith('.ts') || entry.endsWith('.d.ts')) continue;
      // Specs e fixtures descrevem cenarios; producao declara contratos.
      if (/\.spec\.ts$/.test(entry)) continue;
      files.push({
        path: relative(SOURCE_ROOT, absolute).split('\\').join('/'),
        source: readFileSync(absolute, 'utf8'),
      });
    }
  };
  walk(SOURCE_ROOT);
  return files;
}

/** O fragmento exato que rodou tres dias em producao sem uma voz discordante. */
const DEFEITO_DE_27_08 = [
  "const REFUND_TOPIC = 'restaurant.payments.v1';",
  'await tx.outboxEvent.create({',
  '  data: { topic: REFUND_TOPIC, partitionKey: chave },',
  '});',
].join('\n');

describe('contrato: todo destino publicado existe no catalogo de topicos', () => {
  it('o catalogo tem exatamente os oito contextos provisionados no broker', () => {
    expect([...INTEGRATION_TOPIC_CATALOG].sort()).toEqual([
      'billing.v1',
      'cash.v1',
      'inventory.v1',
      'orders.v1',
      'platform.v1',
      'production.v1',
      'realtime.v1',
      'table-sessions.v1',
    ]);
  });

  it('a varredura literal acusa o defeito de 27/08 antes de acusar o repositorio', () => {
    const literais = topicLiteralsIn(DEFEITO_DE_27_08);
    expect(literais).toContain('restaurant.payments.v1');
    expect(
      literais.filter((topico) => !INTEGRATION_TOPIC_CATALOG.includes(topico)),
    ).toEqual(['restaurant.payments.v1']);
  });

  it('ignorar comentario nao vira buraco: o mesmo nome em codigo continua sendo acusado', () => {
    // A nota historica que documenta o defeito nao pode reprovar o repositorio.
    expect(
      topicLiteralsIn("// const REFUND_TOPIC = 'restaurant.payments.v1';"),
    ).toEqual([]);
    expect(topicLiteralsIn("/* topic: 'restaurant.payments.v1' */")).toEqual(
      [],
    );
    // E a linha de codigo ao lado dela tem de continuar sendo acusada.
    expect(
      topicLiteralsIn(
        [
          "/* Aqui morava `const REFUND_TOPIC = 'restaurant.payments.v1'`. */",
          "const REFUND_TOPIC = 'restaurant.pagamentos.v1';",
        ].join('\n'),
      ),
    ).toEqual(['restaurant.pagamentos.v1']);
  });

  it('nenhum topico escrito a mao no codigo de producao esta fora do catalogo', () => {
    const forasteiros = productionSources().flatMap(({ path, source }) =>
      topicLiteralsIn(source)
        .filter(
          (topico) =>
            !INTEGRATION_TOPIC_CATALOG.includes(topico) &&
            !isHistoricalReadOnlyTopic(path, source, topico),
        )
        .map((topico) => `${path}: ${topico}`),
    );
    expect(forasteiros).toEqual([]);
  });

  it('o destino historico so pode ser lido pelo reparo, nunca republicado ou alterado', () => {
    const path = 'domain-events/outbox-notification-disposition.service.ts';
    const topic = 'restaurant.payments.v1';
    const source = productionSources().find(
      (entry) => entry.path === path,
    )!.source;
    expect(isHistoricalReadOnlyTopic(path, source, topic)).toBe(true);
    expect(
      isHistoricalReadOnlyTopic(
        'payments/refund-intent.service.ts',
        source,
        topic,
      ),
    ).toBe(false);
    for (const mutation of [
      'tx.outboxEvent.create({ data: { topic: LEGACY_TOPIC } });',
      'tx.outboxEvent.updateMany({ data: { topic: LEGACY_TOPIC } });',
      'const alias = LEGACY_TOPIC;',
      "tx.outboxEvent.create({ data: { topic: 'restaurant.payments.v1' } });",
      'tx.outboxEvent.updateMany({ data: { topic: "restaurant.payments.v1" } });',
      'tx.outboxEvent.updateMany({ data: { topic: `restaurant.payments.v1` } });',
    ]) {
      expect(isHistoricalReadOnlyTopic(path, source + mutation, topic)).toBe(
        false,
      );
    }
    expect(
      isHistoricalReadOnlyTopic(
        path,
        source.replace('topic: LEGACY_TOPIC', 'topic: other'),
        topic,
      ),
    ).toBe(false);
  });

  it('a varredura estrutural acusa quem escreve no Outbox sem consultar o catalogo', () => {
    expect(writesOutboxDirectly(DEFEITO_DE_27_08)).toBe(true);
    expect(derivesTopicFromCatalog(DEFEITO_DE_27_08)).toBe(false);
  });

  it('toda escrita direta no Outbox deriva o destino de topicForEvent', () => {
    const escritores = productionSources().filter(
      ({ path, source }) =>
        !CATALOG_OWNERS.has(path) && writesOutboxDirectly(source),
    );

    // Nao-vazio de proposito: se um refactor mover a ultima escrita direta, o
    // teste passa a exigir que alguem reveja esta lista em vez de ficar verde
    // varrendo o conjunto vazio.
    expect(escritores.map(({ path }) => path)).toEqual([
      'payments/refund-intent.service.ts',
    ]);
    for (const { path, source } of escritores) {
      expect(
        `${path} deriva o topico: ${derivesTopicFromCatalog(source)}`,
      ).toBe(`${path} deriva o topico: true`);
    }
  });
});
