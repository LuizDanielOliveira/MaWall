/**
 * AS CHAVES DOS DICIONARIOS DE TEXTO, CURTAS NO BUNDLE (28/09/2026).
 *
 * `t` (loja, `src/strings.ts`) e `ct` (portal, `src/courier/strings.ts`) sao
 * objetos de frases lidos como `t.menu.closedBannerHint`. O minificador encurta
 * variaveis, nunca nomes de propriedade: cada nome desses viaja inteiro no JS
 * que o cliente baixa. Este modulo troca, NO BUILD e so nele, o nome de cada
 * chave por um curto (`t.b.q`) — os fontes, os testes e o texto na tela nao
 * mudam.
 *
 * NAO E TROCA DE TEXTO. Um renomeador por texto teria de provar que cada nome
 * e exclusivo do dicionario no bundle inteiro (`title` e do dicionario e do
 * `document`; `payment` e do dicionario e do JSON da API). Aqui quem decide e
 * o VERIFICADOR DE TIPOS do TypeScript, sobre o mesmo programa do `tsc -b`
 * (`tsconfig.json`, sem os testes):
 *
 *   1. SIMBOLO, NAO NOME. Cada chave e renomeada pelos locais que o servico de
 *      linguagem liga AO SIMBOLO DELA (`findRenameLocations`) — `ct.stop.payment`
 *      muda, `stop.payment` (o JSON da parada) nao, porque sao simbolos
 *      diferentes com o mesmo nome.
 *   2. OBJETO COM CHAVE-DADO FICA INTEIRO. Um objeto so tem as chaves trocadas
 *      se TODA referencia a ele for `objeto.chave` estatica. Acesso por
 *      colchete (`ct.pay.modes[valor]`), `Object.keys(...)`, `typeof`,
 *      espalhamento, argumento, desestruturacao — qualquer uso que nao seja
 *      `.chave` — marca as chaves dele como DADO (codigos do servidor, como
 *      `CASH_ON_DELIVERY`), e elas ficam como estao.
 *   3. O PROGRAMA RENOMEADO TEM DE COMPILAR SEM NENHUM DIAGNOSTICO. Uma
 *      referencia esquecida a uma chave renomeada e erro de tipo ("a
 *      propriedade nao existe"), porque os dicionarios sao objetos literais
 *      de tipo exato. Qualquer diagnostico aborta o build — nunca sai um
 *      bundle meio renomeado.
 *
 * `dictionary-keys.test.mjs` prova as tres coisas nos fontes reais, prova que
 * o plano recusa um renomeio incompleto e compara a tela do portal desenhada
 * pelos fontes renomeados com a dos originais, byte a byte.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/*
 * A pasta do menu, calculada na hora do plano e nao na carga do modulo: o
 * `vite.config.ts` importa este arquivo, e o contrato de identidade da web
 * (`public-config-fingerprint.test.mjs`) executa esse config compilado para
 * CommonJS, onde `import.meta.url` nao existe. Carregar o modulo nao pode
 * depender dele; so o build chama `planDictionaryKeys`.
 */
const here = () => dirname(fileURLToPath(import.meta.url));

/** Os dicionarios: o arquivo e o nome da constante exportada. */
export const DICTIONARIES = Object.freeze([
  Object.freeze({ file: "src/strings.ts", name: "t" }),
  Object.freeze({ file: "src/courier/strings.ts", name: "ct" }),
  /*
   * LOJA APP v5 (onda 0, 29/09/2026): tres dicionarios novos, um por familia
   * de tela — casca do app (`ta`), catalogo (`tp`) e pessoa (`tu`). Nascem
   * VAZIOS e registrados antes da primeira frase, para que nenhuma chave da
   * v5 viaje inteira no bundle nem por uma PR.
   */
  Object.freeze({ file: "src/strings-app.ts", name: "ta" }),
  Object.freeze({ file: "src/strings-catalog.ts", name: "tp" }),
  Object.freeze({ file: "src/strings-home.ts", name: "tv" }),
  Object.freeze({ file: "src/strings-pizza.ts", name: "tz" }),
  Object.freeze({ file: "src/strings-party.ts", name: "tq" }),
  Object.freeze({ file: "src/strings-account.ts", name: "tu" }),
  Object.freeze({ file: "src/strings-order.ts", name: "to" }),
  Object.freeze({ file: "src/strings-checkout.ts", name: "tx" }),
  Object.freeze({ file: "src/strings-coupons.ts", name: "tco" }),
  Object.freeze({ file: "src/strings-orders.ts", name: "th" }),
  Object.freeze({ file: "src/strings-table.ts", name: "tt" }),
  Object.freeze({ file: "src/strings-captcha.ts", name: "tcap" }),
  Object.freeze({ file: "src/strings-stories.ts", name: "tsr" }),
  Object.freeze({ file: "src/strings-fiscal.ts", name: "tf" }),
]);

/**
 * Nomes que um objeto herda de `Object.prototype` (ou que o motor trata a
 * parte): nenhum nome curto gerado pode ser um deles.
 */
const RESERVED = new Set([
  "constructor",
  "prototype",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "__proto__",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
  "then",
]);

/** a, b, …, z, A, …, Z, aa, ab, … — sem os reservados. */
export function shortName(index) {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (let n = index, skipped = 0; ; skipped++) {
    let value = "";
    let rest = n + skipped;
    do {
      value = alphabet[rest % alphabet.length] + value;
      rest = Math.floor(rest / alphabet.length) - 1;
    } while (rest >= 0);
    if (!RESERVED.has(value)) return value;
  }
}

function readProgram(root) {
  const configPath = join(root, "tsconfig.json");
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  // A raiz do projeto, e nao o diretorio de quem chama: e dela que saem os
  // `@types` e os modulos, como no `tsc -b`.
  return { ...parsed, root: resolve(root) };
}

function languageService(parsed, overrides = new Map()) {
  const files = new Map(parsed.fileNames.map((name) => [resolve(name), 0]));
  const host = {
    getScriptFileNames: () => [...files.keys()],
    getScriptVersion: (name) => String(files.get(resolve(name)) ?? 0),
    getScriptSnapshot: (name) => {
      const full = resolve(name);
      const text = overrides.has(full)
        ? overrides.get(full)
        : ts.sys.fileExists(full)
          ? ts.sys.readFile(full)
          : undefined;
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => parsed.root,
    getCompilationSettings: () => parsed.options,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: (name) => overrides.has(resolve(name)) || ts.sys.fileExists(name),
    readFile: (name) =>
      overrides.has(resolve(name)) ? overrides.get(resolve(name)) : ts.sys.readFile(name),
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  };
  return ts.createLanguageService(host, ts.createDocumentRegistry());
}

/** O no de menor extensao que cobre exatamente `[start, end)`. */
function nodeAt(sourceFile, start, end) {
  let found = null;
  const visit = (node) => {
    if (node.getStart(sourceFile) <= start && node.getEnd() >= end) {
      if (node.getStart(sourceFile) === start && node.getEnd() === end) found = node;
      ts.forEachChild(node, visit);
    }
  };
  visit(sourceFile);
  return found;
}

/** Tira `as const`, `satisfies`, parenteses e `as T` do inicializador. */
function unwrap(node) {
  while (
    node &&
    (ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isParenthesizedExpression(node) ||
      ts.isTypeAssertionExpression(node))
  )
    node = node.expression;
  return node;
}

/**
 * A arvore de objetos do dicionario: cada objeto literal, o identificador que
 * o SEGURA (a constante, ou a chave no objeto de cima) e as chaves dele.
 */
function dictionaryObjects(sourceFile, name) {
  let declaration = null;
  ts.forEachChild(sourceFile, (node) => {
    if (!ts.isVariableStatement(node)) return;
    for (const item of node.declarationList.declarations)
      if (ts.isIdentifier(item.name) && item.name.text === name) declaration = item;
  });
  if (!declaration) throw new Error(`DICTIONARY_NOT_FOUND:${name}`);
  const objects = [];
  const walk = (literal, holder, path) => {
    const keys = [];
    for (const property of literal.properties) {
      if (
        !(
          ts.isPropertyAssignment(property) ||
          ts.isMethodDeclaration(property) ||
          // `{ nextLine }`: a chave e renomeada com o valor ao lado
          // (`{ a: nextLine }`), pelo prefixo/sufixo que o servico da.
          ts.isShorthandPropertyAssignment(property)
        ) ||
        !ts.isIdentifier(property.name)
      ) {
        // Chave computada, string, espalhamento ou atalho: o objeto nao e
        // um dicionario simples, e nada nele muda.
        keys.length = 0;
        objects.push({ holder, path, keys: [], opaque: true });
        return;
      }
      keys.push(property.name);
    }
    objects.push({ holder, path, keys, opaque: false });
    for (const property of literal.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const inner = unwrap(property.initializer);
      if (inner && ts.isObjectLiteralExpression(inner))
        walk(inner, property.name, `${path}.${property.name.text}`);
    }
  };
  const literal = unwrap(declaration.initializer);
  if (!literal || !ts.isObjectLiteralExpression(literal))
    throw new Error(`DICTIONARY_NOT_OBJECT:${name}`);
  walk(literal, declaration.name, name);
  return objects;
}

/**
 * TODA referencia ao objeto e `objeto.chave` estatica? A referencia e o
 * identificador que o segura: a constante (`t` em `t.menu`) ou a chave de cima
 * (`menu` em `t.menu.x`). Ela tem de ser a ponta de uma cadeia de propriedade
 * que CONTINUA com `.chave` — qualquer outro pai (colchete, chamada,
 * `typeof`, atribuicao, espalhamento) e uso do objeto como dado.
 */
function staticOnly(service, program, holderFile, holder, declarationSpan) {
  const refs =
    service.findReferences(holderFile, holder.getStart()) ?? [];
  const misuse = [];
  for (const group of refs)
    for (const ref of group.references) {
      const sf = program.getSourceFile(ref.fileName);
      if (!sf) continue;
      const start = ref.textSpan.start;
      const end = start + ref.textSpan.length;
      // O servico normaliza as referencias para `/`, enquanto `resolve()`
      // usa `\` no Windows. Os dois caminhos ja foram resolvidos pelo mesmo
      // Program: compare o SourceFile, para nao tratar a propria declaracao
      // como um uso dinamico e preservar o dicionario inteiro por engano.
      if (sf === holder.getSourceFile() && start === declarationSpan) continue;
      const id = nodeAt(sf, start, end);
      if (!id || !ts.isIdentifier(id)) {
        misuse.push(`${ref.fileName}:${start}`);
        continue;
      }
      const parent = id.parent;
      // Import/export do nome da constante: nao e uso.
      if (
        ts.isImportSpecifier(parent) ||
        ts.isExportSpecifier(parent) ||
        ts.isImportClause(parent)
      )
        continue;
      // `x.<id>` (chave de cima) ou `<id>` sozinho (a constante): a expressao
      // que termina no objeto. Em posicao de TIPO (`typeof ct.stop.door`) a
      // cadeia e um nome qualificado: vale a mesma regra, e quem termina num
      // `typeof`/`keyof` sem continuar com `.chave` e uso como dado.
      const tip =
        (ts.isPropertyAccessExpression(parent) && parent.name === id) ||
        (ts.isQualifiedName(parent) && parent.right === id)
          ? parent
          : id;
      const outer = tip.parent;
      if (
        outer &&
        ((ts.isPropertyAccessExpression(outer) && outer.expression === tip) ||
          (ts.isQualifiedName(outer) && outer.left === tip))
      )
        continue;
      misuse.push(`${ref.fileName}:${sf.getLineAndCharacterOfPosition(start).line + 1}`);
    }
  return misuse;
}

/**
 * O PLANO: para cada arquivo do programa, o texto com as chaves renomeadas,
 * mais o relatorio (o que mudou, o que ficou e por que). Lanca se o programa
 * renomeado tiver qualquer diagnostico.
 */
export function planDictionaryKeys(options = {}) {
  const root = options.root ?? here();
  const parsed = readProgram(root);
  const service = languageService(parsed);
  const program = service.getProgram();
  const edits = new Map();
  const report = [];
  for (const dictionary of options.dictionaries ?? DICTIONARIES) {
    const file = resolve(root, dictionary.file);
    const sourceFile = program.getSourceFile(file);
    if (!sourceFile) throw new Error(`DICTIONARY_FILE_NOT_IN_PROGRAM:${dictionary.file}`);
    // Os objetos vem de cima para baixo: o de dentro de um objeto usado como
    // dado (serializado, passado adiante, lido por colchete) e alcancavel por
    // esse uso, e herda a decisao — as chaves dele tambem ficam.
    const keptPaths = [];
    for (const object of dictionaryObjects(sourceFile, dictionary.name)) {
      if (keptPaths.some((path) => object.path.startsWith(`${path}.`))) {
        report.push({ path: object.path, renamed: 0, kept: "inherited" });
        continue;
      }
      if (object.opaque) {
        keptPaths.push(object.path);
        report.push({ path: object.path, renamed: 0, kept: "opaque" });
        continue;
      }
      const misuse = staticOnly(
        service,
        program,
        file,
        object.holder,
        object.holder.getStart(),
      );
      if (misuse.length > 0) {
        keptPaths.push(object.path);
        report.push({ path: object.path, renamed: 0, kept: "dynamic", misuse });
        continue;
      }
      const planned = object.keys.map((key) => ({
        key,
        locations:
          service.findRenameLocations(file, key.getStart(), false, false, {
            providePrefixAndSuffixTextForRename: true,
          }) ?? [],
      }));
      // O mais citado ganha o nome mais curto.
      planned.sort(
        (a, b) =>
          b.locations.length - a.locations.length ||
          a.key.text.localeCompare(b.key.text),
      );
      planned.forEach((entry, index) => {
        const next = shortName(index);
        for (const location of entry.locations) {
          const list = edits.get(location.fileName) ?? [];
          list.push({
            start: location.textSpan.start,
            end: location.textSpan.start + location.textSpan.length,
            text: `${location.prefixText ?? ""}${next}${location.suffixText ?? ""}`,
          });
          edits.set(location.fileName, list);
        }
      });
      report.push({
        path: object.path,
        renamed: planned.length,
        names: Object.fromEntries(
          planned.map((entry, index) => [entry.key.text, shortName(index)]),
        ),
      });
    }
  }
  const texts = new Map();
  for (const [fileName, list] of edits) {
    let text = readFileSync(fileName, "utf8");
    const seen = new Set();
    for (const edit of list.sort((a, b) => b.start - a.start)) {
      const tag = `${edit.start}:${edit.end}`;
      if (seen.has(tag)) continue;
      seen.add(tag);
      text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
    }
    texts.set(resolve(fileName), text);
  }
  const diagnostics = options.skipVerify ? [] : verify(parsed, texts);
  if (diagnostics.length > 0) {
    throw new Error(
      `DICTIONARY_KEYS_RENAME_BROKEN: ${diagnostics.length} diagnostico(s)\n${diagnostics.slice(0, 10).join("\n")}`,
    );
  }
  return { texts, report };
}

/** Os diagnosticos do programa com os textos renomeados (vazio = consistente). */
export function verify(parsed, texts) {
  const program = languageService(parsed, texts).getProgram();
  return [
    ...program.getSyntacticDiagnostics(),
    ...program.getSemanticDiagnostics(),
    ...program.getGlobalDiagnostics(),
  ].map((diagnostic) => {
    const where = diagnostic.file
      ? `${diagnostic.file.fileName}:${diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1}`
      : "";
    return `${where} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`;
  });
}

export { readProgram };
