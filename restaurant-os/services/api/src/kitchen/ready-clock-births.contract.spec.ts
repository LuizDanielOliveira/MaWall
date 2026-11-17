import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';

// Le e mascara os ~1270 arquivos de producao (medido: ~0,5 s por passada).
jest.setTimeout(30_000);

/**
 * PRONTO PELO TEMPO: TODA COMANDA NASCE PELO RELOGIO (catraca de nascimentos,
 * onda C4).
 *
 * A trava 4 do plano: o prazo e congelado na comanda QUANDO ELA NASCE. Isso
 * so vale se todo caminho que abre comanda passar pelo relogio, e se nenhum
 * caminho mexer no prazo depois. Os testes com banco do nascimento
 * (`ready-clock-birth.integration.spec.ts`) andam os seis caminhos que
 * existem hoje; esta catraca garante que nao aparece um setimo calado (A26).
 *
 * O QUE ELA AFIRMA, lendo o codigo de producao de `src/` (fora de specs e de
 * `src/testing`):
 *  1. todo `kitchenTicket.create*`/`upsert` esta na lista fixa de seis, por
 *     arquivo e com a contagem exata; nenhum nasce aninhado
 *     (`kitchenTickets: { create }`) nem por SQL cru;
 *  2. os quatro que nao sao mesa espalham `...readyClockColumns(...)` no
 *     proprio create e chamam `readyClockForNewTickets` do contexto
 *     (`kitchen/ready-clock-context.ts`); a alteracao tambem herda
 *     (`inheritClock`);
 *  3. os dois da mesa nascem fora do relogio (D6): nenhuma coluna do relogio
 *     no create;
 *  4. nenhuma comanda nasce com o pronto dado ou adiada (`readyHow`,
 *     `readyById`, `readySnoozed*` fora dos creates);
 *  5. O PRAZO E CONGELADO: nenhuma escrita depois do nascimento grava
 *     `readyDeadlineAt`; o "deve estar pronta" (`readyDueAt`) e a memoria do
 *     +5 so mudam no +5 e no desfazer (`kitchen/order-ready.service.ts`); como
 *     e por quem o pronto foi dado (`readyHow`, `readyById`) so no nucleo da
 *     cozinha (`kitchen/kitchen.service.ts`).
 *
 * O leitor e o mesmo de `ready-writers.contract.spec.ts` (mascara de
 * comentario, texto, template e expressao regular; parenteses balanceados).
 * Ele nao enxerga escrita por modelo dinamico nem colunas espalhadas de um
 * objeto montado longe; isso fica declarado, e a prova com banco cobre os
 * caminhos de verdade.
 */
const SOURCE_ROOT = join(__dirname, '..');

type BirthEntry = {
  creates: number;
  /** `true` = o create espalha o relogio; `false` = mesa, fora do relogio. */
  relogio: boolean;
  /** Chamadas que o arquivo precisa fazer alem do contexto. */
  tambem?: readonly string[];
  motivo: string;
};

/** A LISTA FIXA dos nascimentos de comanda (plano, 0.3 item 1). */
const BIRTHS: Record<string, BirthEntry> = {
  'orders/direct-order.service.ts': {
    creates: 1,
    relogio: true,
    motivo:
      'pedido direto: balcao, retirada e entrega do painel, e a Loja online ' +
      '(o agendado passa scheduledDeadlineAt)',
  },
  'integrations/channel-item-station.ts': {
    creates: 1,
    relogio: true,
    motivo:
      'openTicketsByStation: os tres aceites do canal, o tique do agendado e ' +
      'o pedido encalhado reaberto',
  },
  'integrations/integration-sync.service.ts': {
    creates: 1,
    relogio: true,
    motivo:
      'writeChannelOrder: o pedido de canal que ja chega confirmado, com o ' +
      'agendado vindo do payload',
  },
  'orders/order-amend.service.ts': {
    creates: 1,
    relogio: true,
    tambem: ['inheritClock('],
    motivo:
      'writeTickets: acrescimo (plano de agora), substituicao (herda das ' +
      'vivas) e o aviso de remocao, que nasce cancelado e sem relogio',
  },
  'orders/orders.service.ts': {
    creates: 2,
    relogio: false,
    motivo:
      'mesa: send e createSentForSession nascem FORA do relogio (D6); o ' +
      'salao segue o anel do KDS',
  },
};

const CLOCK_CONTEXT = 'kitchen/ready-clock-context.ts';
const CLOCK_CONTEXT_IMPORT = '../kitchen/ready-clock-context';
const SNOOZE_WRITER = 'kitchen/order-ready.service.ts';
const READY_CORE = 'kitchen/kitchen.service.ts';

/** As colunas que so o nascimento grava, e quem pode mexer nelas depois. */
const AFTER_BIRTH_WRITERS: Record<string, readonly string[]> = {
  readyDeadlineAt: [],
  readyDueAt: [SNOOZE_WRITER],
  readySnoozedAt: [SNOOZE_WRITER],
  readySnoozedFromAt: [SNOOZE_WRITER],
  readyHow: [READY_CORE],
  readyById: [READY_CORE],
};

const BORN_WITHOUT = [
  'readyHow',
  'readyById',
  'readySnoozedAt',
  'readySnoozedFromAt',
];

describe('pronto pelo tempo: toda comanda nasce pelo relogio', () => {
  const files = productionFiles();

  it('todo kitchenTicket.create esta na lista fixa de seis, por arquivo', () => {
    const offenses = birthListOffenses(files, BIRTHS);
    if (offenses.length > 0) {
      throw new Error(
        `Nascimento de comanda fora da lista:\n${offenses.join('\n---\n')}`,
      );
    }
    expect(createCounts(files)).toEqual(
      Object.fromEntries(
        Object.entries(BIRTHS).map(([file, entry]) => [file, entry.creates]),
      ),
    );
    expect(
      Object.values(BIRTHS).reduce((sum, entry) => sum + entry.creates, 0),
    ).toBe(6);
  });

  it('os quatro que nao sao mesa espalham o relogio e chamam o contexto; a mesa nasce fora', () => {
    const offenses = clockOffenses(files, BIRTHS);
    if (offenses.length > 0) {
      throw new Error(
        `Comanda que nao passa pelo relogio:\n${offenses.join('\n---\n')}`,
      );
    }
    expect(Object.values(BIRTHS).filter((entry) => entry.relogio)).toHaveLength(
      4,
    );
    expect(offenses).toEqual([]);
  });

  it('o prazo e congelado no nascimento: so o +5 mexe no due e so o nucleo grava o como e o quem', () => {
    const writers = afterBirthWriters(files);
    const offenses = frozenOffenses(writers, AFTER_BIRTH_WRITERS);
    if (offenses.length > 0) {
      throw new Error(
        `Coluna do relogio escrita depois do nascimento:\n${offenses.join('\n---\n')}`,
      );
    }
    // Sem vacuidade: o nucleo da onda B grava o como e o quem.
    expect(writersOf(writers, 'readyHow')).toEqual([READY_CORE]);
    expect(writersOf(writers, 'readyById')).toEqual([READY_CORE]);
    expect(writersOf(writers, 'readyDeadlineAt')).toEqual([]);
    // O +5 (onda C1) e o unico que mexe no due depois do nascimento.
    expect(writersOf(writers, 'readyDueAt')).toEqual(
      existsSync(join(SOURCE_ROOT, ...SNOOZE_WRITER.split('/')))
        ? [SNOOZE_WRITER]
        : [],
    );
  });

  describe('a catraca enxerga o que diz enxergar (sem isto ela passaria por vacuidade)', () => {
    const real = () => files.map((file) => ({ ...file }));

    it('o setimo kitchenTicket.create reprova (A26)', () => {
      const offenses = birthListOffenses(
        [
          ...real(),
          {
            path: 'kitchen/ready-overdue-watch.service.ts',
            source: `
              await tx.kitchenTicket.create({
                data: { tenantId, branchId, orderId, kitchenStationId, status: KitchenTicketStatus.IN_PREPARATION },
              });
            `,
          },
        ],
        BIRTHS,
      ).filter((offense) => offense.includes('ready-overdue-watch'));
      expect(offenses).toHaveLength(1);
    });

    it('comanda aninhada no pedido e INSERT cru reprovam', () => {
      const offenses = birthListOffenses(
        [
          {
            path: 'orders/novo-caminho.ts',
            source: `
              await tx.order.create({ data: { id, kitchenTickets: { create: [{ kitchenStationId }] } } });
              await tx.$executeRaw\`INSERT INTO "KitchenTicket" ("id") VALUES (\${id})\`;
            `,
          },
        ],
        {},
      );
      expect(offenses).toHaveLength(2);
    });

    it('create que esquece o relogio, ou mesa com relogio, reprova', () => {
      const entries: Record<string, BirthEntry> = {
        'a/sem-relogio.ts': { creates: 1, relogio: true, motivo: 'teste' },
        'a/mesa.ts': { creates: 1, relogio: false, motivo: 'teste' },
      };
      const offenses = clockOffenses(
        [
          {
            path: 'a/sem-relogio.ts',
            source: `
              import { readyClockForNewTickets } from '../kitchen/ready-clock-context';
              const clocks = await readyClockForNewTickets(tx, scope, orderId, stations, startedAt);
              await tx.kitchenTicket.create({ data: { status: KitchenTicketStatus.IN_PREPARATION, startedAt } });
            `,
          },
          {
            path: 'a/mesa.ts',
            source: `
              await tx.kitchenTicket.create({
                data: { status: KitchenTicketStatus.IN_PREPARATION, readyDueAt: due, readyDeadlineAt: deadline },
              });
            `,
          },
        ],
        entries,
      );
      expect(offenses).toEqual([
        expect.stringContaining('a/mesa.ts'),
        expect.stringContaining('a/sem-relogio.ts'),
      ]);
    });

    it('create com o relogio mas sem chamar o contexto reprova; com o contexto passa', () => {
      const entries: Record<string, BirthEntry> = {
        'a/so-espalha.ts': { creates: 1, relogio: true, motivo: 'teste' },
      };
      const create = `await tx.kitchenTicket.create({ data: { startedAt, ...readyClockColumns(clocks.get(id)) } });`;
      expect(
        clockOffenses([{ path: 'a/so-espalha.ts', source: create }], entries),
      ).toEqual([expect.stringContaining('readyClockForNewTickets')]);
      expect(
        clockOffenses(
          [
            {
              path: 'a/so-espalha.ts',
              source: `
                import { readyClockColumns, readyClockForNewTickets } from '../kitchen/ready-clock-context';
                const clocks = await readyClockForNewTickets(tx, scope, orderId, stations, startedAt);
                ${create}
              `,
            },
          ],
          entries,
        ),
      ).toEqual([]);
    });

    it('comanda que nasce pronta ou adiada reprova', () => {
      const entries: Record<string, BirthEntry> = {
        'a/pronta.ts': { creates: 1, relogio: false, motivo: 'teste' },
      };
      expect(
        clockOffenses(
          [
            {
              path: 'a/pronta.ts',
              source: `await tx.kitchenTicket.create({ data: { status, readyHow: 'KITCHEN', readyById } });`,
            },
          ],
          entries,
        ),
      ).toEqual([expect.stringContaining('readyHow')]);
    });

    it('update que mexe no prazo, ou no due fora do +5, reprova; o +5 passa', () => {
      const writers = afterBirthWriters([
        {
          path: 'kitchen/ready-overdue-watch.service.ts',
          source: `await tx.kitchenTicket.updateMany({ where: { id }, data: { readyDeadlineAt: later } });`,
        },
        {
          path: 'orders/outro.ts',
          source: `await tx.kitchenTicket.updateMany({ where: { id, readyDueAt: { lt: now } }, data: { ...readyClockColumns(plan) } });`,
        },
        {
          path: 'orders/cru.ts',
          source: `await tx.$executeRaw\`UPDATE "KitchenTicket" SET "readyDueAt" = \${due} WHERE "id" = \${id}\`;`,
        },
        {
          path: SNOOZE_WRITER,
          source: `await tx.kitchenTicket.updateMany({ where: { id }, data: { readyDueAt: newDue, readySnoozedAt: now, readySnoozedFromAt: due } });`,
        },
      ]);
      const offenses = frozenOffenses(writers, AFTER_BIRTH_WRITERS);
      // O veredito sai ordenado pelo caminho.
      expect(offenses).toEqual([
        expect.stringContaining('kitchen/ready-overdue-watch.service.ts'),
        expect.stringContaining('orders/cru.ts'),
        expect.stringContaining('orders/outro.ts'),
        expect.stringContaining('orders/outro.ts'),
      ]);
      // O filtro do `where` nao conta como escrita.
      expect(writersOf(writers, 'readyDueAt')).toEqual([
        'kitchen/order-ready.service.ts',
        'orders/cru.ts',
        'orders/outro.ts',
      ]);
    });
  });
});

// ---------------------------------------------------------------------------
// Os vereditos
// ---------------------------------------------------------------------------

type SourceFile = { path: string; source: string; masked?: string };

/** A mascara de cada arquivo, calculada uma vez so (cada passada custa ~0,5 s). */
function maskedOf(file: SourceFile): string {
  return (file.masked ??= maskCode(file.source));
}

type CreateCall = { line: number; argument: string };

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
    .map((path) => ({
      path,
      source: readFileSync(join(SOURCE_ROOT, ...path.split('/')), 'utf8'),
    }));
}

const CREATE_CALL =
  /\.kitchenTicket\s*\.\s*(?:createManyAndReturn|createMany|create|upsert)\s*\(/g;
const NESTED_CREATE =
  /\bkitchenTickets\s*:\s*\{\s*(?:createMany|create|connectOrCreate|upsert)\b/g;
const RAW_INSERT = /INSERT\s+INTO\s+"KitchenTicket"/gi;

function createsOf(masked: string): CreateCall[] {
  return [...masked.matchAll(CREATE_CALL)].map((match) => {
    const open = match.index + match[0].length - 1;
    return {
      line: lineAt(masked, match.index),
      argument: masked.slice(open, closingOf(masked, open) + 1),
    };
  });
}

function createCounts(files: readonly SourceFile[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const file of files) {
    const creates = createsOf(maskedOf(file)).length;
    if (creates > 0) counts[file.path] = (counts[file.path] ?? 0) + creates;
  }
  return counts;
}

/** Fora da lista, contagem diferente, aninhado ou SQL cru. */
function birthListOffenses(
  files: readonly SourceFile[],
  list: Record<string, BirthEntry>,
): string[] {
  const offenses: string[] = [];
  const counts = createCounts(files);
  for (const path of new Set([...Object.keys(counts), ...Object.keys(list)])) {
    const got = counts[path] ?? 0;
    const want = list[path]?.creates ?? 0;
    if (got !== want) {
      offenses.push(
        `${path}: ${got} kitchenTicket.create medidos, a lista diz ${want}`,
      );
    }
  }
  for (const file of files) {
    const masked = maskedOf(file);
    for (const match of masked.matchAll(NESTED_CREATE)) {
      offenses.push(
        `${file.path}:${lineAt(masked, match.index)} comanda criada aninhada (${match[0]})`,
      );
    }
    for (const match of masked.matchAll(RAW_INSERT)) {
      offenses.push(
        `${file.path}:${lineAt(masked, match.index)} comanda criada por SQL cru`,
      );
    }
  }
  return offenses.sort();
}

const CLOCK_KEYS = /\b(?:readyDueAt|readyDeadlineAt|readyClockColumns)\b/;

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

/** O relogio em cada nascimento da lista (regras 2, 3 e 4 do cabecalho). */
function clockOffenses(
  files: readonly SourceFile[],
  list: Record<string, BirthEntry>,
): string[] {
  const offenses: string[] = [];
  for (const file of files) {
    const masked = maskedOf(file);
    const creates = createsOf(masked);
    const entry = list[file.path];
    for (const create of creates) {
      const keys = topLevelValues(create.argument, ['data', 'create']).flatMap(
        keysOfPayload,
      );
      const born = BORN_WITHOUT.filter((key) => keys.includes(key));
      if (born.length > 0) {
        offenses.push(
          `${file.path}:${create.line} a comanda nasce com ${born.join(', ')}: o pronto e o +5 nunca vem no nascimento`,
        );
      }
      if (!entry) continue;
      if (entry.relogio && !create.argument.includes('...readyClockColumns(')) {
        offenses.push(
          `${file.path}:${create.line} o create nao espalha ...readyClockColumns(...): a comanda nasceria fora do relogio`,
        );
      }
      if (!entry.relogio && CLOCK_KEYS.test(create.argument)) {
        offenses.push(
          `${file.path}:${create.line} comanda de mesa com coluna do relogio (D6: mesa nasce fora)`,
        );
      }
    }
    if (entry?.relogio) {
      const calls = occurrences(masked, 'readyClockForNewTickets(');
      const imported =
        file.source.includes(`from '${CLOCK_CONTEXT_IMPORT}'`) &&
        /\breadyClockForNewTickets\b/.test(
          masked.slice(0, masked.indexOf(`'${CLOCK_CONTEXT_IMPORT}'`)),
        );
      if (calls === 0 || !imported) {
        offenses.push(
          `${file.path}: nao chama readyClockForNewTickets de ${CLOCK_CONTEXT} (o relogio sai so do contexto)`,
        );
      }
      for (const call of entry.tambem ?? []) {
        if (occurrences(masked, call) === 0) {
          offenses.push(`${file.path}: falta ${call}...)`);
        }
      }
    }
    // O espalhamento do relogio so mora nos creates do relogio: espalhado num
    // update ele reescreveria o prazo de uma comanda viva.
    if (file.path !== CLOCK_CONTEXT) {
      const spreads = occurrences(masked, 'readyClockColumns(');
      const inCreates = creates.filter((create) =>
        create.argument.includes('readyClockColumns('),
      ).length;
      if (spreads !== inCreates) {
        offenses.push(
          `${file.path}: readyClockColumns( aparece ${spreads} vez(es), ${inCreates} dentro de kitchenTicket.create`,
        );
      }
    }
  }
  return offenses.sort();
}

type AfterBirthWrite = { file: string; line: number; column: string };

const CLOCK_COLUMNS = Object.keys(AFTER_BIRTH_WRITERS);
const UPDATE_CALL =
  /\.(?:kitchenTicket|orderItem|order|kitchenStation|branch)\s*\.\s*(updateManyAndReturn|updateMany|update|upsert)\s*\(/g;

/** Quem escreve cada coluna do relogio DEPOIS do nascimento. */
function afterBirthWriters(files: readonly SourceFile[]): AfterBirthWrite[] {
  const writes: AfterBirthWrite[] = [];
  for (const file of files) {
    const masked = maskedOf(file);
    for (const match of masked.matchAll(UPDATE_CALL)) {
      const open = match.index + match[0].length - 1;
      const argument = masked.slice(open, closingOf(masked, open) + 1);
      const payloads = topLevelValues(
        argument,
        match[1] === 'upsert' ? ['update'] : ['data'],
      ).map(blankWheres);
      const line = lineAt(masked, match.index);
      for (const payload of payloads) {
        const keys = keysOfPayload(payload);
        // Espalhar o relogio num update e escrever o due e o prazo.
        if (payload.includes('readyClockColumns(')) {
          keys.push('readyDueAt', 'readyDeadlineAt');
        }
        for (const column of new Set(keys)) {
          if (CLOCK_COLUMNS.includes(column)) {
            writes.push({ file: file.path, line, column });
          }
        }
      }
    }
    for (const match of masked.matchAll(/UPDATE\s+"KitchenTicket"/gi)) {
      const end = masked.indexOf('`', match.index);
      const statement = masked.slice(
        match.index,
        end === -1 ? match.index + 2_000 : end,
      );
      for (const column of CLOCK_COLUMNS) {
        if (new RegExp(`"${column}"\\s*=`).test(statement)) {
          writes.push({
            file: file.path,
            line: lineAt(masked, match.index),
            column,
          });
        }
      }
    }
  }
  return writes;
}

function writersOf(writes: readonly AfterBirthWrite[], column: string) {
  return [
    ...new Set(
      writes
        .filter((write) => write.column === column)
        .map((write) => write.file),
    ),
  ].sort();
}

function frozenOffenses(
  writes: readonly AfterBirthWrite[],
  allowed: Record<string, readonly string[]>,
): string[] {
  return writes
    .filter((write) => !(allowed[write.column] ?? []).includes(write.file))
    .map(
      (write) =>
        `${write.file}:${write.line} escreve ${write.column} depois do nascimento (permitido so em: ${
          (allowed[write.column] ?? []).join(', ') || 'ninguem'
        })`,
    )
    .sort();
}

// ---------------------------------------------------------------------------
// O leitor de codigo (o mesmo de `ready-writers.contract.spec.ts`)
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
 * dentro de texto, template e expressao regular apagados, no MESMO tamanho.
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

/**
 * Os valores das chaves pedidas no nivel de cima do primeiro objeto do
 * argumento (`(` seguido de `{`, ou o proprio `{`).
 */
function topLevelValues(text: string, keys: readonly string[]): string[] {
  const start = text.indexOf('{');
  if (start === -1) return [];
  const objectText = text.slice(start, closingOf(text, start) + 1);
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
    const valueStart = index + match[0].length;
    const end = valueEnd(objectText, valueStart);
    values.push(objectText.slice(valueStart, end));
    index = end - 1;
  }
  return values;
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

/** Toda chave escrita no payload, em qualquer profundidade (com a abreviada). */
function keysOfPayload(payload: string): string[] {
  const keys: string[] = [];
  const key = /[{,]\s*([A-Za-z_$][\w$]*)\s*(?=[:,}])/g;
  let match: RegExpExecArray | null;
  while ((match = key.exec(payload)) !== null) {
    keys.push(match[1]);
    key.lastIndex = match.index + match[0].length;
  }
  return keys;
}

function lineAt(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}
