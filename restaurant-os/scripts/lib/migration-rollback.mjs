/**
 * PLANEJADOR DE ROLLBACK DE MIGRATION — porque o Prisma nao tem `down`.
 *
 * O FATO. `prisma migrate` e forward-only: cada pasta em
 * `services/api/prisma/migrations/` tem um `migration.sql` e mais nada. Nao
 * existe arquivo de volta, nao existe `prisma migrate down`, e a unica
 * orientacao que o repositorio dava era a frase do runbook de deploy —
 * "migration ja aplicada nao e desfeita automaticamente: corrija com uma
 * migration forward". Isso e verdade e e insuficiente: quando a migration
 * ruim ja esta em producao as 21h de um sabado, alguem precisa saber, em
 * segundos e sem improvisar SQL, se a volta e possivel e qual e o comando.
 *
 * O QUE ESTE MODULO FAZ. Le o SQL de uma migration, classifica cada comando e
 * responde uma de tres coisas:
 *
 *   REVERSIVEL       — existe o comando inverso exato; ele e emitido.
 *   REVERSIVEL_COM_PERDA — a FORMA volta, o DADO escrito depois do deploy nao.
 *                      Derrubar uma coluna nova apaga o que foi gravado nela.
 *   IRREVERSIVEL     — nao existe volta por SQL. `DROP COLUMN`, `DELETE`,
 *                      `ALTER TYPE ... ADD VALUE` (o PostgreSQL nao remove
 *                      valor de enum). Aqui a unica volta e RESTORE de backup,
 *                      e o plano diz isso com todas as letras em vez de emitir
 *                      um SQL que parece funcionar.
 *
 * POR QUE ISTO E MAIS HONESTO QUE UM `down.sql` ESCRITO A MAO. Um down escrito
 * a mao no dia da migration nunca e testado e envelhece junto com o forward.
 * Este plano e derivado do SQL REAL que foi aplicado, entao ele nao pode ficar
 * dessincronizado — e quando ele nao consegue derivar nada, ele reprova em vez
 * de inventar.
 *
 * UMA ACAO POR VEZ — o defeito corrigido em 08/08/2026. O Prisma emite
 * rotineiramente um UNICO comando com varias acoes:
 *
 *   ALTER TABLE "DeliveryOrder" ADD COLUMN "a" TEXT, ADD COLUMN "b" INTEGER, ...
 *
 * Ate esta data as regras casavam so a PRIMEIRA acao do comando: a migration
 * saia classificada REVERSIVEL, o `.down.sql` derrubava uma coluna de doze e
 * ainda apagava a linha de `_prisma_migrations`. O operador via "revertido", o
 * `migrate deploy` seguinte reaplicava o forward e estourava em
 * `column already exists` (42701) na segunda coluna — banco em estado de
 * migration falha com todo mundo achando que voltou. Foram 13 migrations reais
 * do historico nessa condicao, uma delas carregando `unitCostSnapshotCents`.
 *
 * Agora o corpo do `ALTER TABLE` e quebrado em UMA acao por entrada (split na
 * virgula de topo, respeitando parenteses e aspas) antes de classificar, e
 * `classifyStatement` recusa em voz alta qualquer `ALTER TABLE` multi-acao que
 * chegue nele SEM ter passado por essa quebra: derivar so metade do inverso e
 * pior que nao derivar nenhum.
 */

const IRREVERSIBLE = "IRREVERSIVEL";
const REVERSIBLE = "REVERSIVEL";
const REVERSIBLE_WITH_LOSS = "REVERSIVEL_COM_PERDA";
const NOOP = "SEM_EFEITO";

/**
 * Divide o arquivo em comandos. Precisa entender string literal, identificador
 * entre aspas, comentario de linha, comentario de bloco e corpo `$$ ... $$`,
 * porque um `;` dentro de qualquer um deles NAO termina comando — e o repo tem
 * migrations com funcao em plpgsql e com delimitador literal contendo bytes
 * exoticos (o guard de tenant e uma delas).
 */
export function splitSqlStatements(sql) {
  const statements = [];
  let current = "";
  let index = 0;
  let inSingle = false;
  let inDouble = false;
  let dollarTag = null;

  while (index < sql.length) {
    const char = sql[index];
    const next = sql[index + 1];

    if (dollarTag) {
      if (sql.startsWith(dollarTag, index)) {
        current += dollarTag;
        index += dollarTag.length;
        dollarTag = null;
        continue;
      }
      current += char;
      index += 1;
      continue;
    }

    if (inSingle) {
      current += char;
      index += 1;
      if (char === "'") {
        if (next === "'") {
          current += next;
          index += 1;
        } else {
          inSingle = false;
        }
      }
      continue;
    }

    if (inDouble) {
      current += char;
      index += 1;
      if (char === '"') inDouble = false;
      continue;
    }

    if (char === "-" && next === "-") {
      const end = sql.indexOf("\n", index);
      const stop = end === -1 ? sql.length : end;
      current += sql.slice(index, stop);
      index = stop;
      continue;
    }

    if (char === "/" && next === "*") {
      const end = sql.indexOf("*/", index + 2);
      const stop = end === -1 ? sql.length : end + 2;
      current += sql.slice(index, stop);
      index = stop;
      continue;
    }

    if (char === "$") {
      const tag = sql.slice(index).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/u);
      if (tag) {
        dollarTag = tag[0];
        current += dollarTag;
        index += dollarTag.length;
        continue;
      }
    }

    if (char === "'") {
      inSingle = true;
      current += char;
      index += 1;
      continue;
    }

    if (char === '"') {
      inDouble = true;
      current += char;
      index += 1;
      continue;
    }

    if (char === ";") {
      statements.push(current.trim());
      current = "";
      index += 1;
      continue;
    }

    current += char;
    index += 1;
  }

  if (current.trim()) statements.push(current.trim());
  return statements.filter((statement) => stripComments(statement).length > 0);
}

function stripComments(statement) {
  return statement
    .replace(/\/\*[\s\S]*?\*\//gu, " ")
    .replace(/--[^\n]*/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function identifier(raw) {
  const value = raw.trim();
  if (value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1);
  return value;
}

function quote(name) {
  return `"${String(name).replaceAll('"', '""')}"`;
}

function qualified(raw) {
  // "public"."Bill" ou "Bill" -> devolve o texto ja pronto para reuso.
  return raw.trim();
}

const ALTER_TABLE_HEAD =
  /^ALTER\s+TABLE\s+(ONLY\s+)?((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)\s+([\s\S]+)$/iu;

/**
 * Quebra o corpo de um `ALTER TABLE` na virgula de TOPO. Parenteses e aspas
 * seguram a virgula que nao separa acao: `PRIMARY KEY ("a", "b")`,
 * `numeric(10,2)` e `DEFAULT 'a,b'` continuam sendo uma acao so.
 */
function splitTopLevelCommas(body) {
  const parts = [];
  let current = "";
  let depth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];

    if (inSingle) {
      current += char;
      if (char === "'") {
        if (body[index + 1] === "'") {
          current += "'";
          index += 1;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (inDouble) {
      current += char;
      if (char === '"') inDouble = false;
      continue;
    }
    if (char === "'") {
      inSingle = true;
      current += char;
      continue;
    }
    if (char === '"') {
      inDouble = true;
      current += char;
      continue;
    }
    if (char === "(") {
      depth += 1;
      current += char;
      continue;
    }
    if (char === ")") {
      depth = Math.max(0, depth - 1);
      current += char;
      continue;
    }
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }

  if (current.trim()) parts.push(current.trim());
  return parts.filter(Boolean);
}

/**
 * Devolve UM comando por acao de um `ALTER TABLE`, ou `null` quando o comando
 * nao e `ALTER TABLE`. `ALTER TABLE "X" ADD COLUMN "a" ..., ADD COLUMN "b" ...`
 * vira dois comandos independentes, cada um classificado e invertido por conta
 * propria — e a ordem e preservada, para que a inversao global do plano
 * continue derrubando o que nasceu por ultimo primeiro.
 */
export function alterTableActions(statement) {
  const normalized = stripComments(statement);
  const head = normalized.match(ALTER_TABLE_HEAD);
  if (!head) return null;
  const actions = splitTopLevelCommas(head[3]);
  if (actions.length === 0) return null;
  const prefix = `ALTER TABLE ${head[1] ? "ONLY " : ""}${head[2]}`;
  return actions.map((action) => `${prefix} ${action}`);
}

const RULES = [
  // CONTROLE DE TRANSACAO E DE SESSAO. Sao 109 dos 1.468 comandos do
  // historico: `BEGIN`, `COMMIT`, `SET LOCAL lock_timeout`, `LOCK TABLE`. Nao
  // mudam schema nem dado, entao classifica-los como irreversiveis reprovaria
  // TODA migration escrita no padrao seguro do repositorio — o planejador
  // estaria punindo exatamente a boa pratica que ele quer ver.
  {
    id: "transaction-control",
    match: /^(?:BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION|END)\b/iu,
    plan: () => ({
      verdict: NOOP,
      inverse: null,
      note: "Controle de transacao. O arquivo de rollback abre a propria.",
    }),
  },
  {
    id: "session-setting",
    // `RESET` e o par do `SET` sem `LOCAL`: a migration fora de transacao
    // (CREATE INDEX CONCURRENTLY) devolve os timeouts ao padrao no fim para
    // que a pasta seguinte no mesmo `migrate deploy` nao herde os dela.
    match: /^(?:SET\s+(?:LOCAL\s+)?|RESET\s+)[A-Za-z_]/iu,
    plan: () => ({
      verdict: NOOP,
      inverse: null,
      note: "Ajuste de sessao (timeout, lock). Morre com a conexao.",
    }),
  },
  {
    id: "lock-table",
    match: /^LOCK\s+TABLE\b/iu,
    plan: () => ({
      verdict: NOOP,
      inverse: null,
      note: "Lock transacional. Solto no COMMIT.",
    }),
  },
  {
    id: "temp-table",
    match: /^CREATE\s+(?:TEMPORARY|TEMP)\s+TABLE\b/iu,
    plan: () => ({
      verdict: NOOP,
      inverse: null,
      note: "Tabela temporaria: some com a sessao, nao existe para reverter.",
    }),
  },
  {
    id: "drop-default",
    match:
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?[^\s]+\s+ALTER\s+COLUMN\s+[^\s]+\s+DROP\s+DEFAULT/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "O default REMOVIDO nao esta escrito neste arquivo. Leia column_default em information_schema.columns antes de reverter.",
    }),
  },
  {
    id: "drop-routine",
    match: /^DROP\s+(?:FUNCTION|PROCEDURE|TRIGGER)\b/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "O corpo da rotina removida nao esta neste arquivo.",
    }),
  },
  {
    id: "enable-rls",
    match:
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/iu,
    plan: (groups) => ({
      verdict: REVERSIBLE,
      inverse: `ALTER TABLE ${qualified(groups[1])} DISABLE ROW LEVEL SECURITY;`,
      note: "RLS e regra, nao dado.",
    }),
  },
  {
    id: "create-policy",
    match:
      /^CREATE\s+POLICY\s+((?:"[^"]+"|\w+))\s+ON\s+((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)/iu,
    plan: (groups) => ({
      verdict: REVERSIBLE,
      inverse: `DROP POLICY IF EXISTS ${quote(identifier(groups[1]))} ON ${qualified(groups[2])};`,
      note: "A policy nasceu aqui.",
    }),
  },
  {
    id: "grant-revoke",
    match: /^(?:GRANT|REVOKE)\b/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "O conjunto de privilegios anterior nao esta neste arquivo.",
    }),
  },
  {
    id: "comment-on",
    match: /^COMMENT\s+ON\b/iu,
    plan: () => ({
      verdict: NOOP,
      inverse: null,
      note: "Comentario de catalogo nao afeta schema nem dado.",
    }),
  },
  {
    id: "create-table",
    match:
      /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)/iu,
    plan: (groups) => ({
      verdict: REVERSIBLE,
      inverse: `DROP TABLE IF EXISTS ${qualified(groups[1])} CASCADE;`,
      note: "A tabela nasceu nesta migration; derrubar restaura o schema anterior.",
    }),
  },
  {
    id: "create-index",
    match:
      /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|\w+))\s+ON/iu,
    plan: (groups) => ({
      verdict: REVERSIBLE,
      inverse: `DROP INDEX IF EXISTS ${quote(identifier(groups[1]))};`,
      note: "Indice e estrutura pura: some e volta sem tocar em linha.",
    }),
  },
  {
    id: "create-type",
    match: /^CREATE\s+TYPE\s+((?:"[^"]+"|\w+))\s+AS/iu,
    plan: (groups) => ({
      verdict: REVERSIBLE,
      inverse: `DROP TYPE IF EXISTS ${quote(identifier(groups[1]))};`,
      note: "O tipo nasceu aqui; nenhuma coluna anterior depende dele.",
    }),
  },
  {
    id: "alter-type-add-value",
    match: /^ALTER\s+TYPE\s+((?:"[^"]+"|\w+))\s+ADD\s+VALUE/iu,
    plan: (groups) => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: `O PostgreSQL nao remove valor de enum. Voltar ${identifier(groups[1])} exige recriar o tipo e reescrever toda coluna que o usa: e restore, nao rollback.`,
    }),
  },
  {
    id: "add-column",
    match:
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|\w+))/iu,
    plan: (groups) => ({
      verdict: REVERSIBLE_WITH_LOSS,
      inverse: `ALTER TABLE ${qualified(groups[1])} DROP COLUMN IF EXISTS ${quote(identifier(groups[2]))};`,
      note: "A forma volta. O que a aplicacao gravou nesta coluna depois do deploy morre junto — se ja houve escrita, prefira restore.",
    }),
  },
  {
    id: "drop-column",
    match: /^ALTER\s+TABLE\s+(?:ONLY\s+)?[^\s]+\s+DROP\s+COLUMN/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "A coluna levou os dados embora. Recriar a coluna nao recria o conteudo: a volta e restore do backup.",
    }),
  },
  {
    id: "add-constraint",
    match:
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)\s+ADD\s+CONSTRAINT\s+((?:"[^"]+"|\w+))/iu,
    plan: (groups) => ({
      verdict: REVERSIBLE,
      inverse: `ALTER TABLE ${qualified(groups[1])} DROP CONSTRAINT IF EXISTS ${quote(identifier(groups[2]))};`,
      note: "Constraint e regra, nao dado.",
    }),
  },
  {
    id: "validate-constraint",
    match: /^ALTER\s+TABLE\s+(?:ONLY\s+)?[^\s]+\s+VALIDATE\s+CONSTRAINT/iu,
    plan: () => ({
      verdict: NOOP,
      inverse: null,
      note: "Validar so confirma o que ja valia. O DROP CONSTRAINT do par ADD desta mesma migration desfaz os dois.",
    }),
  },
  {
    id: "drop-constraint",
    match:
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?[^\s]+\s+DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?((?:"[^"]+"|\w+))/iu,
    plan: (groups) => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: `Recriar ${identifier(groups[1])} exige a definicao original, que nao esta neste arquivo. Escreva o ADD CONSTRAINT a mao antes de usar este plano.`,
    }),
  },
  {
    id: "set-not-null",
    match:
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)\s+ALTER\s+COLUMN\s+((?:"[^"]+"|\w+))\s+SET\s+NOT\s+NULL/iu,
    plan: (groups) => ({
      verdict: REVERSIBLE,
      inverse: `ALTER TABLE ${qualified(groups[1])} ALTER COLUMN ${quote(identifier(groups[2]))} DROP NOT NULL;`,
      note: "Afrouxar sempre funciona.",
    }),
  },
  {
    id: "drop-not-null",
    match:
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)\s+ALTER\s+COLUMN\s+((?:"[^"]+"|\w+))\s+DROP\s+NOT\s+NULL/iu,
    plan: (groups) => ({
      verdict: REVERSIBLE_WITH_LOSS,
      inverse: `ALTER TABLE ${qualified(groups[1])} ALTER COLUMN ${quote(identifier(groups[2]))} SET NOT NULL;`,
      note: "Reapertar falha se a aplicacao ja gravou NULL na coluna depois do deploy. Rode o SELECT de contagem de NULL antes.",
    }),
  },
  {
    id: "set-default",
    match:
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?[^\s]+\s+ALTER\s+COLUMN\s+[^\s]+\s+SET\s+DEFAULT/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "O default ANTERIOR nao esta escrito neste arquivo. Consulte information_schema.columns no banco alvo antes de reverter.",
    }),
  },
  {
    id: "alter-column-type",
    match:
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?[^\s]+\s+ALTER\s+COLUMN\s+[^\s]+\s+(?:SET\s+DATA\s+)?TYPE/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "Troca de tipo pode ter truncado valor. O tipo anterior nao esta neste arquivo e a conversao de volta nao e garantida.",
    }),
  },
  {
    id: "rename",
    match: /^ALTER\s+(?:TABLE|INDEX|TYPE)\s+[^\s]+\s+RENAME/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "Renomear e reversivel em teoria, mas o inverso depende de qual metade do RENAME e origem. Escreva o par a mao e reclassifique.",
    }),
  },
  {
    id: "drop-table",
    match: /^DROP\s+TABLE/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "A tabela levou os dados. Volta so por restore.",
    }),
  },
  {
    id: "drop-index",
    match: /^DROP\s+INDEX/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "A definicao do indice removido nao esta neste arquivo.",
    }),
  },
  {
    id: "data-write",
    match: /^(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/iu,
    plan: (groups, statement) => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: `Comando de DADO (${statement.split(/\s+/u)[0].toUpperCase()}). Nenhum SQL derivado desfaz uma escrita: a volta e restore do backup imediatamente anterior.`,
    }),
  },
  {
    id: "create-constraint-trigger",
    // Somente CREATE novo: substituir uma definicao anterior nao tem inverso
    // derivavel. Nao remover a funcao nem dependencias por CASCADE. Outros
    // comandos da migration continuam podendo exigir restore do plano inteiro.
    match:
      /^CREATE\s+CONSTRAINT\s+TRIGGER\s+("[^"]+"|\w+)\s+AFTER\s+(?:INSERT|UPDATE|DELETE)(?:\s+OR\s+(?:INSERT|UPDATE|DELETE))*\s+ON\s+((?:"[^"]+"|\w+)(?:\.(?:"[^"]+"|\w+))?)(?=\s|$)/iu,
    plan: (groups) => ({
      verdict: REVERSIBLE,
      inverse: `DROP TRIGGER IF EXISTS ${qualified(groups[1])} ON ${qualified(groups[2])} RESTRICT;`,
      note: "O constraint trigger nasceu aqui. Remove apenas sua definicao; preserva a funcao e RESTRICT recusa dependencias adicionais. Efeitos de dado nao sao desfeitos por este DROP.",
    }),
  },
  {
    id: "function-or-procedure",
    match:
      /^(?:CREATE|REPLACE)\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE|TRIGGER)/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "CREATE OR REPLACE sobrescreveu a versao anterior, que nao esta neste arquivo.",
    }),
  },
  {
    id: "do-block",
    match: /^DO\b/iu,
    plan: () => ({
      verdict: IRREVERSIBLE,
      inverse: null,
      note: "Bloco procedural: o efeito nao e derivavel do texto. Classifique a mao.",
    }),
  },
];

export function classifyStatement(statement) {
  const normalized = stripComments(statement);

  // A RECUSA QUE SUBSTITUI O INVERSO PELA METADE. Se um `ALTER TABLE` com mais
  // de uma acao chegar aqui inteiro, nenhuma regra abaixo veria alem da
  // primeira acao — e o resultado seria um DROP COLUMN unico apresentado como o
  // inverso de doze ADD COLUMN. `planMigrationRollback` quebra o comando antes
  // de classificar; quem chamar `classifyStatement` direto recebe a resposta
  // segura em vez de meio inverso.
  const actions = alterTableActions(normalized);
  if (actions && actions.length > 1) {
    return {
      rule: "alter-table-multi-acao",
      statement: normalized,
      verdict: IRREVERSIBLE,
      inverse: null,
      note: `Comando com ${actions.length} acoes num unico ALTER TABLE. Derivar o inverso de uma delas e apresenta-lo como a volta do comando inteiro deixaria o schema pela metade com a migration marcada como desfeita. Classifique acao por acao (planMigrationRollback ja faz isso).`,
    };
  }

  for (const rule of RULES) {
    const groups = normalized.match(rule.match);
    if (groups) {
      const plan = rule.plan(groups, normalized);
      return { rule: rule.id, statement: normalized, ...plan };
    }
  }
  return {
    rule: "desconhecido",
    statement: normalized,
    verdict: IRREVERSIBLE,
    inverse: null,
    note: "Comando nao reconhecido pelo planejador. Trate como irreversivel ate alguem classificar.",
  };
}

/**
 * O plano de UMA migration. `downSql` sai na ordem INVERSA dos comandos: quem
 * foi criado por ultimo cai primeiro, senao um DROP TABLE tropeca na constraint
 * que a migration criou depois dela.
 *
 * A ultima linha do down apaga a linha de `_prisma_migrations`. Sem isso o
 * banco continuaria afirmando que a migration esta aplicada enquanto o schema
 * dela ja nao existe — e o proximo `migrate deploy` nao a reaplicaria.
 *
 * VEREDITO IRREVERSIVEL NAO PRODUZ SQL. Ate 08/08/2026 o arquivo era montado do
 * mesmo jeito nos dois vereditos: uma migration IRREVERSIVEL gravava um
 * `.down.sql` com os inversos PARCIAIS que deram para derivar, o `DELETE FROM
 * "_prisma_migrations"` no fim e um comentario dizendo `Veredito: IRREVERSIVEL`
 * no topo. `executable: false` protegia o `migration execute`, e nao protegia
 * nada contra alguem rodar o arquivo a mao as 21h de sabado — que e a hora em
 * que esse arquivo e aberto. Agora o arquivo de uma migration irreversivel nao
 * tem uma linha executavel: so o motivo e o caminho de restore.
 */
export function planMigrationRollback({ name, sql }) {
  // UMA ACAO POR ENTRADA. `ALTER TABLE ... ADD COLUMN "a" ..., ADD COLUMN "b"`
  // e um comando so para o PostgreSQL e DOZE fatos de schema para o rollback.
  // A quebra acontece aqui, antes da classificacao, para que cada acao gere o
  // seu proprio inverso — e a ordem preservada garante que a inversao global
  // continue derrubando o que nasceu por ultimo primeiro.
  const statements = splitSqlStatements(sql)
    .flatMap((statement) => alterTableActions(statement) ?? [statement])
    .map(classifyStatement);
  const blockers = statements.filter((entry) => entry.verdict === IRREVERSIBLE);
  const lossy = statements.filter(
    (entry) => entry.verdict === REVERSIBLE_WITH_LOSS,
  );
  const inverses = statements
    .filter((entry) => entry.inverse)
    .map((entry) => entry.inverse)
    .reverse();

  const verdict = blockers.length > 0 ? IRREVERSIBLE : REVERSIBLE;
  const header = [
    `-- Rollback derivado de ${name}`,
    `-- Gerado por scripts/lib/migration-rollback.mjs. NAO e um down escrito a mao:`,
    `-- cada acao do forward foi classificada e invertida separadamente.`,
    `-- Veredito: ${verdict}${lossy.length > 0 ? " (com perda de dado escrito apos o deploy)" : ""}`,
    "",
  ];

  const downSql =
    verdict === IRREVERSIBLE
      ? [
          ...header,
          `-- NAO HA SQL DE VOLTA. ${blockers.length} comando(s) desta migration nao tem`,
          "-- inverso derivavel, e emitir os inversos parciais aqui produziria um arquivo",
          "-- que roda, parece desfazer e deixa o schema pela metade com a migration",
          "-- marcada como nao aplicada. A volta desta migration e RESTORE do backup",
          "-- imediatamente anterior (docs/recuperacao-rpo-rto.md).",
          "",
          ...blockers.flatMap((entry) => [
            `-- [${entry.rule}] ${entry.note}`,
            `--   ${entry.statement.slice(0, 200)}`,
          ]),
          "",
        ].join("\n")
      : [
          ...header,
          "BEGIN;",
          ...inverses.map((line) => `  ${line}`),
          `  DELETE FROM "_prisma_migrations" WHERE migration_name = '${name.replaceAll("'", "''")}';`,
          "COMMIT;",
          "",
        ].join("\n");

  return {
    name,
    verdict,
    // O texto BRUTO do forward acompanha o plano para que um teste possa
    // comparar o que a migration criou com o que o down derruba sem passar
    // pelo classificador — contar pelo classificador seria ele concordando
    // consigo mesmo, que foi exatamente como o down incompleto passou verde.
    forwardSql: sql,
    statementCount: statements.length,
    reversibleCount: statements.filter((entry) => entry.verdict === REVERSIBLE)
      .length,
    lossyCount: lossy.length,
    blockerCount: blockers.length,
    statements,
    blockers,
    downSql,
    // Sem inverso nenhum o arquivo seria BEGIN/DELETE/COMMIT, que "passa" e nao
    // desfaz nada. Melhor dizer que nao ha plano.
    executable: verdict === REVERSIBLE && inverses.length > 0,
  };
}

export const MIGRATION_ROLLBACK_VERDICTS = Object.freeze({
  IRREVERSIBLE,
  REVERSIBLE,
  REVERSIBLE_WITH_LOSS,
  NOOP,
});
