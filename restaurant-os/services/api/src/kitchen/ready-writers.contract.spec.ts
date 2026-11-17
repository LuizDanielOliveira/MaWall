import { readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';

// Le e mascara os ~1270 arquivos de producao (medido: ~1 s por passada).
jest.setTimeout(30_000);

/**
 * PRONTO PELO TEMPO: QUEM ESCREVE "PRONTO" (catraca de escritores, onda C4).
 *
 * A trava 1 do plano e uma alegacao sobre o REPOSITORIO INTEIRO: o relogio
 * nunca grava pronto. Nenhum arquivo novo escreve `status` de pedido, comanda
 * ou item; o pronto so nasce no nucleo da cozinha, por toque de pessoa. Teste
 * de comportamento nenhum prova isso, porque cada um anda o caminho que
 * conhece, e o defeito e justamente o caminho que ninguem lembrou (o molde e
 * `bills/bill-close-single-writer.spec.ts`).
 *
 * O QUE ESTA CATRACA ENXERGA. Toda chamada de escrita do Prisma em `order`,
 * `orderItem` e `kitchenTicket` (`create*`, `update*`, `upsert`) no codigo de
 * producao de `src/` (fora de specs e de `src/testing`), e todo
 * `UPDATE "Order"|"OrderItem"|"KitchenTicket"` em SQL cru. Dentro do `data`
 * (ou do `create`/`update` do upsert), com os `where` aninhados apagados, cada
 * chave `status` e classificada:
 *  - READY_LITERAL: o valor nomeia `XStatus.READY` ou `'READY'`, mesmo dentro
 *    de um ternario;
 *  - VARIABLE: o valor e uma expressao que pode valer READY (`nextStatus`,
 *    `item.status`, a chave abreviada `{ status }`);
 *  - OPAQUE: o `data` inteiro e uma variavel (nao da para ler a chave);
 *  - RAW: SQL cru que atualiza uma das tres tabelas.
 * Valor que so pode ser outro literal (CANCELLED, DELIVERED, um ternario de
 * literais sem READY) nao conta.
 *
 * O QUE ELA NAO ENXERGA, declarado: a escrita por modelo dinamico
 * (`tx[modelo].update`), o espalhamento de um objeto montado longe
 * (`data: { ...patch }`) e o status calculado fora do `data` e passado por um
 * objeto inteiro ja contado como OPAQUE. A prova forte da trava 1 continua
 * sendo o proxy que lanca em escrita (C1, C2) e a foto do banco (G1); esta e a
 * rede de malha larga que pega o caso comum na hora.
 *
 * A LISTA E FECHADA E CONTADA. Cada arquivo que escreve status de pronto
 * aparece com o numero exato de escritas de cada tipo e o motivo escrito.
 * Arquivo novo reprova; escrita nova num arquivo da lista reprova; escrita que
 * sumiu reprova tambem (a lista nao pode envelhecer mentindo).
 */
const SOURCE_ROOT = join(__dirname, '..');

type WriteKind = 'READY_LITERAL' | 'VARIABLE' | 'OPAQUE' | 'RAW';

type WriterEntry = {
  counts: Partial<Record<WriteKind, number>>;
  motivo: string;
};

/**
 * A LISTA FECHADA, medida no codigo da onda B (15/11/2026). Mudar um numero
 * aqui exige o motivo aprovado pelo coordenador, no mesmo PR.
 */
const WRITERS: Record<string, WriterEntry> = {
  'kitchen/kitchen.service.ts': {
    counts: { READY_LITERAL: 4, VARIABLE: 1 },
    motivo:
      'o nucleo unico do pronto: readyTicketsWithin (comanda e itens), o ' +
      'pronto por item (readyItem: item e comanda quando o ultimo fica ' +
      'pronto) e recalculateOrderStatus, que deriva o pedido das comandas. ' +
      'So roda por toque de pessoa (KDS, passe, confirmar).',
  },
  'delivery/physical-completion.ts': {
    counts: { READY_LITERAL: 3 },
    motivo:
      'desfazer a entrega fisica devolve comanda, item e pedido de DELIVERED ' +
      'para READY: o pronto ja tinha sido dado antes da entrega.',
  },
  'orders/order-amend.service.ts': {
    counts: { VARIABLE: 2 },
    motivo:
      'nextStatus recalcula o pedido pelos itens que ficam depois da ' +
      'alteracao; so da READY quando todos ja estavam READY ou DELIVERED.',
  },
  'integrations/channel-order-review.service.ts': {
    counts: { VARIABLE: 3 },
    motivo:
      'reabrir o pedido de canal cujo cancelamento o parceiro recusou ' +
      'restaura o status guardado de pedido, itens e comandas.',
  },
  'integrations/integration-sync.service.ts': {
    counts: { VARIABLE: 2 },
    motivo:
      'o pedido de canal ja confirmado nasce com o status do plano do ' +
      'materializador, que nunca e READY (provado abaixo).',
  },
  'tenants/tenant-lifecycle.service.ts': {
    counts: { OPAQUE: 1 },
    motivo:
      'a anonimizacao da conta encerrada grava REDACT_ORDER, que nao tem ' +
      'status (provado abaixo).',
  },
};

/**
 * Os arquivos do proprio pronto pelo tempo. Neles a regra e mais dura que a
 * lista: nenhum status, nenhum SQL cru nas tres tabelas, nenhuma escrita em
 * pedido nem item. So o `order-ready.service.ts` (o +5 e o desfazer) escreve
 * comanda, e so as tres colunas do adiamento.
 */
const OWN_FILE = /(?:^|\/)(?:ready-[^/]*|order-ready\.[^/]*)$/;
const SNOOZE_WRITER = 'kitchen/order-ready.service.ts';
const SNOOZE_KEYS = new Set([
  'readyDueAt',
  'readySnoozedAt',
  'readySnoozedFromAt',
]);

describe('pronto pelo tempo: catraca de quem escreve status de pronto', () => {
  const files = productionFiles();
  let measured: StatusWrite[] | null = null;
  /** As escritas do codigo real, lidas uma vez so para todos os casos. */
  const realWrites = () => (measured ??= files.flatMap(statusWritesOfFile));

  it('a lista fechada e exatamente quem escreve status de pronto, com a contagem de cada tipo', () => {
    const writes = realWrites();
    const offenders = listOffenders(writes, WRITERS);
    // A falha carrega o TRECHO: quem quebrou precisa ver o que escreveu, nao
    // so que "a catraca caiu".
    if (offenders.length > 0) {
      throw new Error(
        `Escrita de status de pronto fora da lista fechada:\n${offenders.join(
          '\n---\n',
        )}`,
      );
    }
    expect(countsByFile(writes)).toEqual(
      Object.fromEntries(
        Object.entries(WRITERS).map(([file, entry]) => [file, entry.counts]),
      ),
    );
  });

  it('cada linha da lista tem motivo escrito', () => {
    for (const [file, entry] of Object.entries(WRITERS)) {
      expect({ file, motivo: entry.motivo.trim().length > 40 }).toEqual({
        file,
        motivo: true,
      });
    }
  });

  it('os arquivos do pronto pelo tempo nunca escrevem status, pedido nem item', () => {
    const own = files.filter((file) => OWN_FILE.test(file.path));
    // A varredura nao pode passar por vacuidade: o relogio puro e o contexto
    // da onda A/B ja moram aqui.
    expect(own.map((file) => file.path)).toEqual(
      expect.arrayContaining([
        'kitchen/ready-clock.ts',
        'kitchen/ready-clock-context.ts',
      ]),
    );
    const offenses = own.flatMap(ownFileOffenses);
    if (offenses.length > 0) {
      throw new Error(
        `Arquivo do pronto pelo tempo escrevendo o que nao pode:\n${offenses.join(
          '\n---\n',
        )}`,
      );
    }
    expect(offenses).toEqual([]);
  });

  it('o materializador do canal nunca planeja pedido nem item READY', () => {
    // Prova do motivo de `integration-sync.service.ts`: o `status` do pedido
    // e do item que nasce de canal vem do plano, e o plano so conhece SENT,
    // DRAFT, DELIVERED e CANCELLED. O READY do parceiro vira SENT.
    const source = maskCode(
      readSource(join('integrations', 'channel-order-materializer.ts')),
    );
    expect(source).toMatch(/\bREADY\s*:\s*OrderStatus\.SENT\b/);
    expect(source).not.toMatch(
      /\b(?:OrderStatus|OrderItemStatus|KitchenTicketStatus)\s*\.\s*READY\b/,
    );
  });

  it('REDACT_ORDER da anonimizacao nao leva status', () => {
    const source = maskCode(
      readSource(join('tenants', 'tenant-lifecycle.service.ts')),
    );
    const start = source.indexOf('const REDACT_ORDER = {');
    expect(start).toBeGreaterThan(-1);
    const open = source.indexOf('{', start);
    const literal = source.slice(open, closingOf(source, open) + 1);
    expect(topLevelKeys(literal)).not.toContain('status');
    expect(topLevelKeys(literal)).toEqual(
      expect.arrayContaining(['customerName', 'customerPhone']),
    );
  });

  describe('a catraca enxerga o que diz enxergar (sem isto ela passaria por vacuidade)', () => {
    const kindsOf = (source: string) =>
      statusWrites(source).map((write) => write.kind);

    it('READY literal no data reprova; READY no where nao conta', () => {
      expect(
        kindsOf(`
          await tx.kitchenTicket.updateMany({
            where: { id, status: KitchenTicketStatus.READY },
            data: { status: KitchenTicketStatus.DELIVERED },
          });
          await tx.kitchenTicket.updateMany({
            where: { id },
            data: { status: KitchenTicketStatus.READY, readyAt: now },
          });
        `),
      ).toEqual(['READY_LITERAL']);
    });

    it("'READY' em texto, em ternario e em escrita aninhada reprova", () => {
      expect(
        kindsOf(`
          await this.prisma.order.update({ where: { id }, data: { status: 'READY' as const } });
          await tx.orderItem.updateMany({ where: { id }, data: { status: done ? OrderItemStatus.READY : OrderItemStatus.IN_PREPARATION } });
          await tx.order.update({
            where: { id },
            data: {
              items: {
                updateMany: {
                  where: { status: OrderItemStatus.READY },
                  data: { status: OrderItemStatus.READY },
                },
              },
            },
          });
        `),
      ).toEqual(['READY_LITERAL', 'READY_LITERAL', 'READY_LITERAL']);
    });

    it('status por variavel, abreviado, data opaco, upsert e SQL cru contam', () => {
      expect(
        kindsOf(`
          await tx.order.updateMany({ where: { id }, data: { status: nextStatus } });
          await tx.order.updateMany({ where: { id }, data: { totalCents, status } });
          await tx.orderItem.updateMany({ where: { id }, data: patch });
          await tx.kitchenTicket.upsert({ where: { id }, create: { status: KitchenTicketStatus.READY }, update: {} });
          await tx.$executeRaw\`UPDATE "KitchenTicket" SET "status" = 'READY' WHERE "id" = \${id}\`;
        `),
      ).toEqual(['VARIABLE', 'VARIABLE', 'OPAQUE', 'READY_LITERAL', 'RAW']);
    });

    it('literal sem READY, leitura, comentario e texto com chaves nao contam', () => {
      expect(
        kindsOf(`
          // await tx.order.update({ where: { id }, data: { status: OrderStatus.READY } });
          /* tx.kitchenTicket.updateMany({ data: { status: 'READY' } }) */
          const lidos = await tx.kitchenTicket.findMany({ where: { status: KitchenTicketStatus.READY } });
          await tx.kitchenTicket.create({
            data: {
              status: notice ? KitchenTicketStatus.CANCELLED : KitchenTicketStatus.IN_PREPARATION,
              note: 'abre { e ( sem fechar',
              label: \`pedido \${code ? \`#\${code}\` : '{'} pronto\`,
            },
          });
          await tx.order.updateMany({ where: { id, status: OrderStatus.READY }, data: { status: OrderStatus.DELIVERED } });
          await tx.order.updateMany({ where: { id }, data: { channelLink: { update: { externalStatus: 'READY' } } } });
          const texto = 'tx.order.update({ data: { status: OrderStatus.READY } })';
          await tx.$executeRaw\`UPDATE "KitchenTicket" SET "readyDueAt" = \${due} WHERE "id" = \${id}\`;
        `),
      ).toEqual([]);
    });

    it('expressao regular com parentese aberto nao esconde a escrita', () => {
      expect(
        kindsOf(`
          await tx.order.updateMany({
            where: { id, code: { in: codes.filter((c) => /[(]/.test(c)) } },
            data: { status: OrderStatus.READY },
          });
        `),
      ).toEqual(['READY_LITERAL']);
    });

    it('o texto com chaves desbalanceadas nao engole a escrita seguinte', () => {
      expect(
        kindsOf(`
          await tx.order.updateMany({ where: { id }, data: { cancelReason: 'abre { ( [', status: OrderStatus.CANCELLED } });
          await tx.order.updateMany({ where: { id }, data: { status: OrderStatus.READY } });
        `),
      ).toEqual(['READY_LITERAL']);
    });

    it('arquivo novo com escrita de READY reprova a lista fechada (G7)', () => {
      const real = realWrites();
      const novo = statusWritesOfFile({
        path: 'kitchen/ready-overdue-watch.service.ts',
        source: `
          await tx.kitchenTicket.updateMany({
            where: { id, tenantId, branchId },
            data: { status: KitchenTicketStatus.READY },
          });
        `,
      });
      // So o arquivo novo interessa aqui: a lista real ja e o primeiro teste.
      const offenders = listOffenders([...real, ...novo], WRITERS).filter(
        (offender) =>
          offender.startsWith('kitchen/ready-overdue-watch.service.ts'),
      );
      expect(offenders).toHaveLength(1);
      expect(offenders[0]).toContain('KitchenTicketStatus.READY');
    });

    it('escrita a mais num arquivo da lista tambem reprova', () => {
      const real = realWrites();
      const extra = statusWritesOfFile({
        path: 'delivery/physical-completion.ts',
        source: `await tx.order.updateMany({ where: { id }, data: { status: OrderStatus.READY } });`,
      });
      const offenders = listOffenders([...real, ...extra], WRITERS).filter(
        (offender) => offender.startsWith('delivery/physical-completion.ts'),
      );
      expect(offenders).toHaveLength(1);
      expect(offenders[0]).toContain('"READY_LITERAL":4');
    });

    it('o +5 que escreve status no order-ready.service reprova a regra dos arquivos proprios', () => {
      expect(
        ownFileOffenses({
          path: SNOOZE_WRITER,
          source: `
            await tx.kitchenTicket.updateMany({
              where: { id, tenantId, branchId },
              data: { readyDueAt: newDue, readySnoozedAt: now, readySnoozedFromAt: due },
            });
          `,
        }),
      ).toEqual([]);
      expect(
        ownFileOffenses({
          path: SNOOZE_WRITER,
          source: `
            await tx.kitchenTicket.updateMany({
              where: { id, tenantId, branchId },
              data: { readyDueAt: newDue, status: KitchenTicketStatus.READY },
            });
          `,
        }),
      ).toHaveLength(2);
      expect(
        ownFileOffenses({
          path: 'kitchen/ready-overdue-watch.service.ts',
          source: `await tx.order.updateMany({ where: { id }, data: { updatedAt: now } });`,
        }),
      ).toHaveLength(1);
      expect(
        ownFileOffenses({
          path: 'kitchen/ready-overdue-watch.service.ts',
          source: `await tx.operationalAlert.updateMany({ where: { id }, data: { status: 'RESOLVED' } });`,
        }),
      ).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------
// A lista e o veredito
// ---------------------------------------------------------------------------

type SourceFile = { path: string; source: string };

type StatusWrite = {
  file: string;
  line: number;
  kind: WriteKind;
  snippet: string;
};

/** Todo `.ts` de producao sob `src/`: specs e `src/testing` sao o observador. */
function productionFiles(): SourceFile[] {
  return readdirSync(SOURCE_ROOT, { recursive: true, encoding: 'utf8' })
    .map((entry) => entry.split(sep).join('/'))
    .filter(
      (entry) =>
        entry.endsWith('.ts') &&
        !entry.endsWith('.spec.ts') &&
        !entry.endsWith('.d.ts') &&
        !entry.startsWith('testing/'),
    )
    .sort()
    .map((path) => ({ path, source: readSource(path) }));
}

function readSource(path: string): string {
  return readFileSync(join(SOURCE_ROOT, path.split('/').join(sep)), 'utf8');
}

function statusWritesOfFile(file: SourceFile): StatusWrite[] {
  return statusWrites(file.source).map((write) => ({
    ...write,
    file: file.path,
  }));
}

function countsByFile(
  writes: readonly StatusWrite[],
): Record<string, Partial<Record<WriteKind, number>>> {
  const counts: Record<string, Partial<Record<WriteKind, number>>> = {};
  for (const write of writes) {
    const entry = (counts[write.file] ??= {});
    entry[write.kind] = (entry[write.kind] ?? 0) + 1;
  }
  return counts;
}

/** O que esta fora da lista (ou com outra contagem), com o trecho. */
function listOffenders(
  writes: readonly StatusWrite[],
  list: Record<string, WriterEntry>,
): string[] {
  const actual = countsByFile(writes);
  const files = new Set([...Object.keys(actual), ...Object.keys(list)]);
  const offenders: string[] = [];
  for (const file of [...files].sort()) {
    const got = actual[file] ?? {};
    const want = list[file]?.counts ?? {};
    const kinds = new Set([
      ...(Object.keys(got) as WriteKind[]),
      ...(Object.keys(want) as WriteKind[]),
    ]);
    const differs = [...kinds].some(
      (kind) => (got[kind] ?? 0) !== (want[kind] ?? 0),
    );
    if (!differs) continue;
    const where = writes
      .filter((write) => write.file === file)
      .map((write) => `  ${write.line} ${write.kind}: ${write.snippet}`)
      .join('\n');
    offenders.push(
      `${file}\n  lista: ${JSON.stringify(want)}\n  medido: ${JSON.stringify(
        got,
      )}\n${where}`,
    );
  }
  return offenders;
}

/** A regra dura dos arquivos do proprio pronto pelo tempo. */
function ownFileOffenses(file: SourceFile): string[] {
  const offenses: string[] = [];
  for (const write of statusWritesOfFile(file)) {
    offenses.push(
      `${file.path}:${write.line} ${write.kind}: ${write.snippet} (status)`,
    );
  }
  for (const call of writeCalls(file.source)) {
    const snoozeWrite =
      file.path === SNOOZE_WRITER &&
      call.model === 'kitchenTicket' &&
      (call.op === 'update' || call.op === 'updateMany');
    if (snoozeWrite) {
      const keys =
        call.payloads === null
          ? ['<argumento opaco>']
          : call.payloads.flatMap(topLevelKeys);
      const stray = keys.filter((key) => !SNOOZE_KEYS.has(key));
      if (stray.length === 0) continue;
      offenses.push(
        `${file.path}:${call.line} kitchenTicket.${call.op} escreve ${stray.join(
          ', ',
        )} (o +5 e o desfazer so escrevem readyDueAt, readySnoozedAt e readySnoozedFromAt)`,
      );
      continue;
    }
    offenses.push(
      `${file.path}:${call.line} ${call.model}.${call.op} (arquivo do pronto pelo tempo nao escreve pedido, item nem comanda)`,
    );
  }
  return offenses;
}

// ---------------------------------------------------------------------------
// O leitor de codigo (sem compilador: mascara, parenteses e chaves)
// ---------------------------------------------------------------------------

type Frame = { mode: 'code'; braces: number } | { mode: 'template' };

const BRACKETS = new Set(['(', ')', '{', '}', '[', ']']);
const REGEX_AFTER = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const REGEX_AFTER_WORDS = new Set([
  'return',
  'typeof',
  'case',
  'in',
  'of',
  'void',
  'delete',
  'throw',
  'yield',
  'await',
]);

/** A barra em `index` abre uma expressao regular (e nao uma divisao)? */
function regexAllowed(source: string, index: number): boolean {
  let before = index - 1;
  while (before >= 0 && /\s/.test(source[before])) before -= 1;
  if (before < 0) return true;
  if (REGEX_AFTER.has(source[before])) return true;
  const word = /([A-Za-z_$]+)$/.exec(
    source.slice(Math.max(0, before - 10), before + 1),
  );
  return word !== null && REGEX_AFTER_WORDS.has(word[1]);
}

/**
 * O codigo com os comentarios apagados e os parenteses, chaves e colchetes de
 * dentro de texto, template e expressao regular apagados, no MESMO tamanho (as
 * linhas batem). O conteudo do texto fica: e nele que mora `'READY'` e o SQL
 * cru. Medido em 15/11/2026: os 1272 arquivos de producao saem balanceados e
 * as 74 escritas nas tres tabelas sao as mesmas com e sem a mascara (a unica
 * diferenca era um comentario).
 */
function maskCode(source: string): string {
  const out = source.split('');
  const n = source.length;
  const blank = (index: number) => {
    if (index < n && source[index] !== '\n' && source[index] !== '\r') {
      out[index] = ' ';
    }
  };
  const stack: Frame[] = [{ mode: 'code', braces: 0 }];
  let i = 0;
  while (i < n) {
    const frame = stack[stack.length - 1];
    const c = source[i];
    const next = source[i + 1];
    if (frame.mode === 'template') {
      if (c === '\\') {
        blank(i);
        blank(i + 1);
        i += 2;
      } else if (c === '`') {
        stack.pop();
        i += 1;
      } else if (c === '$' && next === '{') {
        blank(i + 1);
        stack.push({ mode: 'code', braces: 0 });
        i += 2;
      } else {
        if (BRACKETS.has(c)) blank(i);
        i += 1;
      }
      continue;
    }
    if (c === '/' && next === '/') {
      while (i < n && source[i] !== '\n') {
        blank(i);
        i += 1;
      }
      continue;
    }
    if (c === '/' && next === '*') {
      blank(i);
      blank(i + 1);
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        blank(i);
        i += 1;
      }
      blank(i);
      blank(i + 1);
      i += 2;
      continue;
    }
    if (c === '/' && regexAllowed(source, i)) {
      i += 1;
      let inClass = false;
      while (i < n && source[i] !== '\n') {
        const r = source[i];
        if (r === '\\') {
          blank(i);
          blank(i + 1);
          i += 2;
          continue;
        }
        if (inClass) {
          if (r === ']') inClass = false;
        } else if (r === '[') {
          inClass = true;
        } else if (r === '/') {
          break;
        }
        if (BRACKETS.has(r)) blank(i);
        i += 1;
      }
      i += 1;
      continue;
    }
    if (c === "'" || c === '"') {
      i += 1;
      while (i < n && source[i] !== c && source[i] !== '\n') {
        if (source[i] === '\\') {
          blank(i);
          blank(i + 1);
          i += 2;
          continue;
        }
        if (BRACKETS.has(source[i])) blank(i);
        i += 1;
      }
      i += 1;
      continue;
    }
    if (c === '`') {
      stack.push({ mode: 'template' });
      i += 1;
      continue;
    }
    if (stack.length > 1) {
      // Codigo dentro de `${...}`: as chaves contam so para achar o fim, e
      // nada dali muda a profundidade de quem esta fora do template.
      if (c === '{') frame.braces += 1;
      if (c === '}') {
        if (frame.braces === 0) {
          blank(i);
          stack.pop();
          i += 1;
          continue;
        }
        frame.braces -= 1;
      }
      if (BRACKETS.has(c)) blank(i);
    }
    i += 1;
  }
  return out.join('');
}

function isOpen(c: string) {
  return c === '(' || c === '{' || c === '[';
}

function isClose(c: string) {
  return c === ')' || c === '}' || c === ']';
}

/** O fechamento do parentese/chave aberto em `open` (texto ja mascarado). */
function closingOf(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (isOpen(text[index])) depth += 1;
    else if (isClose(text[index])) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return text.length - 1;
}

/** Onde termina o valor que comeca em `from`: virgula ou fechamento de fora. */
function valueEnd(text: string, from: number): number {
  let depth = 0;
  for (let index = from; index < text.length; index += 1) {
    const c = text[index];
    if (isOpen(c)) depth += 1;
    else if (isClose(c)) {
      if (depth === 0) return index;
      depth -= 1;
    } else if (c === ',' && depth === 0) return index;
  }
  return text.length;
}

/** Os valores das chaves pedidas no nivel de cima de um objeto `{...}`. */
function topLevelValues(objectText: string, keys: readonly string[]) {
  const values: string[] = [];
  const key = new RegExp(`^(?:${keys.join('|')})\\s*:`);
  let depth = 0;
  for (let index = 0; index < objectText.length; index += 1) {
    const c = objectText[index];
    if (isOpen(c)) {
      depth += 1;
      continue;
    }
    if (isClose(c)) {
      depth -= 1;
      continue;
    }
    if (depth !== 1) continue;
    if (index > 0 && /[\w$.]/.test(objectText[index - 1])) continue;
    const match = key.exec(objectText.slice(index, index + 64));
    if (!match) continue;
    const start = index + match[0].length;
    const end = valueEnd(objectText, start);
    values.push(objectText.slice(start, end));
    index = end - 1;
  }
  return values;
}

/** As chaves do nivel de cima de um objeto (`...` para espalhamento). */
function topLevelKeys(objectText: string): string[] {
  const text = objectText.trim();
  if (!text.startsWith('{')) return ['...'];
  const keys: string[] = [];
  let depth = 0;
  let expectingKey = false;
  for (let index = 0; index < text.length; index += 1) {
    const c = text[index];
    if (isOpen(c)) {
      depth += 1;
      if (depth === 1) expectingKey = true;
      continue;
    }
    if (isClose(c)) {
      depth -= 1;
      continue;
    }
    if (depth !== 1) continue;
    if (c === ',') {
      expectingKey = true;
      continue;
    }
    if (!expectingKey || /\s/.test(c)) continue;
    expectingKey = false;
    if (text.startsWith('...', index)) {
      keys.push('...');
      continue;
    }
    const match = /^[\w$]+/.exec(text.slice(index));
    if (match) keys.push(match[0]);
  }
  return keys;
}

/** Os `where` aninhados viram espaco: filtro nao e escrita. */
function blankWheres(payload: string): string {
  let text = payload;
  const where = /\bwhere\s*:/g;
  let match: RegExpExecArray | null;
  while ((match = where.exec(text)) !== null) {
    const start = match.index + match[0].length;
    const end = valueEnd(text, start);
    text =
      text.slice(0, match.index) +
      ' '.repeat(end - match.index) +
      text.slice(end);
    where.lastIndex = end;
  }
  return text;
}

type WriteCall = {
  model: string;
  op: string;
  line: number;
  /** O `data` (ou `create`/`update` do upsert); `null` = argumento opaco. */
  payloads: string[] | null;
};

const WRITE_CALL =
  /\.(kitchenTicket|orderItem|order)\s*\.\s*(createManyAndReturn|createMany|create|updateManyAndReturn|updateMany|update|upsert)\s*\(/g;

function lineAt(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

/** Toda escrita do Prisma nas tres tabelas do pronto, com o `data` lido. */
function writeCalls(source: string): WriteCall[] {
  const masked = maskCode(source);
  const calls: WriteCall[] = [];
  for (const match of masked.matchAll(WRITE_CALL)) {
    const open = match.index + match[0].length - 1;
    const argument = masked.slice(open + 1, closingOf(masked, open)).trim();
    const op = match[2];
    const payloads = argument.startsWith('{')
      ? topLevelValues(
          argument,
          op === 'upsert' ? ['create', 'update'] : ['data'],
        )
      : null;
    calls.push({
      model: match[1],
      op,
      line: lineAt(masked, match.index),
      payloads: payloads?.map(blankWheres) ?? null,
    });
  }
  return calls;
}

const READY_VALUE =
  /\b(?:KitchenTicketStatus|OrderItemStatus|OrderStatus)\s*\.\s*READY\b|['"]READY['"]/;
const LITERAL = String.raw`(?:\w+Status\s*\.\s*[A-Z_]+|['"][A-Z_]+['"])(?:\s+as\s+[\w.]+)?`;
const PURE_LITERAL = new RegExp(
  String.raw`^(?:${LITERAL}|[\w.!?&|()=<> ]+?\?\s*${LITERAL}\s*:\s*${LITERAL})$`,
);

function classify(raw: string): WriteKind | null {
  const value = raw.replace(/\s+/g, ' ').trim();
  if (READY_VALUE.test(value)) return 'READY_LITERAL';
  if (PURE_LITERAL.test(value)) return null;
  return 'VARIABLE';
}

/** Cada chave `status` do payload: o valor, ou o nome abreviado. */
function statusValuesOf(payload: string): string[] {
  const values: string[] = [];
  const key = /([{,]\s*)status\s*([:,}])/g;
  let match: RegExpExecArray | null;
  while ((match = key.exec(payload)) !== null) {
    if (match[2] === ':') {
      const start = match.index + match[0].length;
      values.push(payload.slice(start, valueEnd(payload, start)));
    } else {
      values.push('status');
      key.lastIndex = match.index + match[0].length - 1;
    }
  }
  return values;
}

function statusWrites(source: string): Omit<StatusWrite, 'file'>[] {
  const writes: Omit<StatusWrite, 'file'>[] = [];
  for (const call of writeCalls(source)) {
    if (call.payloads === null) {
      writes.push({
        line: call.line,
        kind: 'OPAQUE',
        snippet: `${call.model}.${call.op}(<argumento opaco>)`,
      });
      continue;
    }
    for (const payload of call.payloads) {
      if (!payload.includes('{')) {
        writes.push({
          line: call.line,
          kind: 'OPAQUE',
          snippet: `${call.model}.${call.op}({ data: ${payload.trim()} })`,
        });
        continue;
      }
      for (const value of statusValuesOf(payload)) {
        const kind = classify(value);
        if (!kind) continue;
        writes.push({
          line: call.line,
          kind,
          snippet: `${call.model}.${call.op}({ status: ${value
            .replace(/\s+/g, ' ')
            .trim()} })`,
        });
      }
    }
  }
  // SQL cru: so o UPDATE que mexe no "status" de uma das tres tabelas. O
  // comando vai ate o fim do template (o backtick que o fecha).
  const masked = maskCode(source);
  for (const match of masked.matchAll(
    /UPDATE\s+"(?:KitchenTicket|OrderItem|Order)"/gi,
  )) {
    const end = masked.indexOf('`', match.index);
    const statement = masked.slice(
      match.index,
      end === -1 ? match.index + 2_000 : end,
    );
    if (!/"status"\s*=/.test(statement)) continue;
    writes.push({
      line: lineAt(masked, match.index),
      kind: 'RAW',
      snippet: statement.slice(0, 120).replace(/\s+/g, ' '),
    });
  }
  return writes.sort((a, b) => a.line - b.line);
}
