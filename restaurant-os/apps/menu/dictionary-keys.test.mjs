import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  planDictionaryKeys,
  readProgram,
  shortName,
  verify,
} from "./dictionary-keys.mjs";

/*
 * AS CHAVES CURTAS DOS DICIONARIOS NO BUNDLE (`dictionary-keys.mjs`): a prova.
 *
 * O renomeio so entra no build se (1) cada chave for trocada pelos locais que
 * o verificador de tipos liga ao simbolo dela, (2) objeto cujas chaves sao
 * dado ficar intacto, e (3) o programa renomeado compilar sem nenhum
 * diagnostico. Estes testes provam as tres nos fontes reais, provam que o
 * plano RECUSA um renomeio incompleto, e comparam o que a tela mostra com os
 * fontes originais e com os renomeados.
 */

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const SRC = join(ROOT, "src");
let memo = null;
/** O plano dos fontes reais, uma vez so (o verificador leva segundos). */
const plan = () => (memo ??= planDictionaryKeys());

/** Os objetos cujas chaves sao DADO — codigos do servidor ou lidos por colchete. */
const KEPT = [
  "ct.back.why",
  "ct.fin.earned",
  "ct.fin.state",
  "ct.inc.done",
  "ct.inc.kinds",
  "ct.inc.stage",
  "ct.pay.modes",
  "ct.pay.reasons",
  "ct.stop.door",
  "tf.states",
  // `t.checkout.privacyNotice` saiu em 02/10/2026: o aviso 2026-10-02 mora em
  // `src/privacy-notice-text.ts`, fora dos dicionarios e do pacote da Home.
  "th.states",
  "to.rate.tagsLabels",
  "tt.payments",
];

test("os fontes reais: o programa renomeado compila, e so os objetos com chave-dado ficam inteiros", () => {
  const { report, texts } = plan();
  assert.deepEqual(
    report
      .filter((entry) => entry.kept)
      .map((entry) => entry.path)
      .sort(),
    KEPT,
  );
  // Cada objeto renomeado: nomes unicos, curtos, nunca de Object.prototype.
  for (const entry of report.filter((item) => !item.kept)) {
    const names = Object.values(entry.names);
    assert.equal(new Set(names).size, names.length, entry.path);
    for (const name of names) {
      assert.match(name, /^[A-Za-z]{1,2}$/, `${entry.path}: ${name}`);
      assert.equal(name in {}, false, `${entry.path}: ${name}`);
    }
  }
  const renamed = report.reduce((sum, entry) => sum + entry.renamed, 0);
  assert.ok(renamed > 600, `renomeadas ${renamed}`);
  // So fontes do build mudam: nenhum teste, nada fora de src/.
  for (const file of texts.keys()) {
    assert.ok(file.startsWith(SRC), file);
    assert.doesNotMatch(file, /\.test\.tsx?$/);
  }
});

/*
 * LOJA APP v5 (onda 0, 29/09/2026): os tres dicionarios das telas novas —
 * casca (`ta`), catalogo (`tp`) e pessoa (`tu`) — entram no plano VAZIOS.
 * O que este teste prova e que um dicionario vazio e um dicionario valido
 * para o planejador: ele aparece no relatorio como renomeado (zero chaves,
 * nada mantido como dado), o arquivo dele esta no programa do `tsc -b`, e
 * nada disso muda o que acontece com `t` e `ct`. Sem esta prova, a primeira
 * frase da onda 2a descobriria que o registro estava quebrado no build.
 */
test("os dicionarios da casca, catalogo e perfil renomeiam suas frases reais", () => {
  const { report } = plan();
  for (const name of ["tp", "tu", "to", "tx", "tco", "th", "tt", "tcap", "tsr", "tf", "tv", "tz", "tq"]) {
    const entry = report.find((item) => item.path === name);
    assert.ok(entry, `${name} nao esta no plano — registre em DICTIONARIES`);
    assert.equal(entry.kept, undefined, `${name}: frases nao podem viajar como objeto-dado`);
    assert.ok(entry.renamed > 0, `${name}: as telas precisam de frases reais renomeadas`);
    assert.ok(Object.keys(entry.names).length > 0);
  }
  const app = report.find((item) => item.path === "ta");
  assert.ok(app?.renamed > 0, "ta precisa renomear as frases reais da casca");
  assert.equal(app.kept, undefined, "ta não pode viajar como objeto-dado");
  const renamedDictionaries = report
    .filter((entry) => entry.renamed > 0)
    .map((entry) => entry.path.split(".")[0]);
  assert.deepEqual([...new Set(renamedDictionaries)].sort(), ["ct", "t", "ta", "tcap", "tco", "tf", "th", "to", "tp", "tq", "tsr", "tt", "tu", "tv", "tx", "tz"]);
});

test("um renomeio incompleto e recusado: a referencia que ficou com o nome velho e erro de tipo", () => {
  const { report, texts } = plan();
  const names = (path) => report.find((entry) => entry.path === path)?.names;
  const pay = names("ct").pay;
  const fix = names("ct.pay").fix;
  const file = resolve(SRC, "courier/render.ts");
  const renamed = texts.get(file);
  const access = `ct.${pay}.${fix}`;
  assert.ok(renamed.includes(access), "o acesso renomeado existe");
  // Tudo renomeado, menos UMA referencia.
  const broken = new Map(texts);
  broken.set(file, renamed.replace(access, `ct.${pay}.fix`));
  const diagnostics = verify(readProgram(ROOT), broken);
  assert.ok(
    diagnostics.some((line) => line.includes("render.ts") && /fix/.test(line)),
    diagnostics.join("\n"),
  );
  // E o plano inteiro, sem a mutilacao, nao tem nenhum.
  assert.deepEqual(verify(readProgram(ROOT), texts), []);
});

test("o analisador: todo uso que nao e `.chave` estatica deixa as chaves do objeto como estao", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dictionary-keys-"));
  try {
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "bundler",
          strict: true,
          noEmit: true,
          allowImportingTsExtensions: true,
          verbatimModuleSyntax: true,
          types: [],
        },
        include: ["src"],
      }),
    );
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    mkdirSync(join(dir, "src"));
    writeFileSync(
      join(dir, "src/dict.ts"),
      [
        "const shared = (n: number) => `n=${n}`;",
        "export const d = {",
        '  a: { hello: "oi", greet: (name: string) => `oi, ${name}`, shared },',
        '  byCode: { CASH: "Dinheiro" } as Record<string, string>,',
        '  listed: { one: "1", two: "2" },',
        // O de dentro de um objeto serializado e alcancado pela serializacao.
        '  serialized: { deep: "x", inner: { zed: "z" } },',
        '  spread: { part: "p" },',
        '  typed: { only: "t" },',
        '  bound: { held: "h" },',
        "} as const;",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "src/use.ts"),
      [
        'import { d } from "./dict.ts";',
        "type Only = keyof typeof d.typed;",
        'const only: Only = "only";',
        "const held = d.bound;",
        "export const out = [",
        "  d.a.hello,",
        '  d.a.greet("Ana"),',
        "  d.a.shared(2),",
        '  d.byCode["CASH"],',
        "  Object.keys(d.listed).join(),",
        "  JSON.stringify(d.serialized),",
        "  { ...d.spread }.part,",
        "  only,",
        "  held.held,",
        "];",
      ].join("\n"),
    );
    const before = await import(pathToFileURL(join(dir, "src/use.ts")).href);
    const { report, texts } = planDictionaryKeys({
      root: dir,
      dictionaries: [{ file: "src/dict.ts", name: "d" }],
    });
    const kept = Object.fromEntries(
      report.map((entry) => [entry.path, entry.kept ?? "renamed"]),
    );
    assert.deepEqual(kept, {
      d: "renamed",
      "d.a": "renamed",
      "d.byCode": "dynamic",
      "d.listed": "dynamic",
      "d.serialized": "dynamic",
      "d.serialized.inner": "inherited",
      "d.spread": "dynamic",
      "d.typed": "dynamic",
      "d.bound": "dynamic",
    });
    // Os fontes renomeados, executados: a mesma saida.
    const copy = join(dir, "renamed");
    mkdirSync(join(copy, "src"), { recursive: true });
    writeFileSync(join(copy, "package.json"), '{"type":"module"}');
    for (const name of ["dict.ts", "use.ts"]) {
      const file = join(dir, "src", name);
      writeFileSync(
        join(copy, "src", name),
        texts.get(file) ?? readFileSync(file, "utf8"),
      );
    }
    assert.doesNotMatch(texts.get(join(dir, "src/dict.ts")), /\bhello\b|\bgreet\b/);
    const after = await import(pathToFileURL(join(copy, "src/use.ts")).href);
    assert.deepEqual(after.out, before.out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("shortName: a, b, …, Z, aa, … — e nunca um nome de Object.prototype", () => {
  assert.equal(shortName(0), "a");
  assert.equal(shortName(51), "Z");
  assert.equal(shortName(52), "aa");
  for (let index = 0; index < 3000; index += 1)
    assert.equal(shortName(index) in {}, false);
});

/**
 * Uma copia de `src/` com os textos do plano por cima — o que o bundler recebe.
 */
function renamedCopy(texts) {
  const dir = mkdtempSync(join(tmpdir(), "dictionary-keys-src-"));
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  cpSync(SRC, join(dir, "src"), { recursive: true });
  for (const [file, text] of texts)
    writeFileSync(join(dir, "src", relative(SRC, file)), text);
  return dir;
}

test("a tela do portal desenhada pelos fontes renomeados e a mesma, byte a byte", async () => {
  const { texts } = plan();
  const dir = renamedCopy(texts);
  try {
    const load = (root) =>
      Promise.all(
        ["api.ts", "state.ts", "render.ts"].map(
          (name) => import(pathToFileURL(join(root, "courier", name)).href),
        ),
      );
    const original = await load(SRC);
    const renamed = await load(join(dir, "src"));
    const fixture = JSON.parse(
      readFileSync(join(SRC, "courier/fixtures/run.json"), "utf8"),
    );
    const RUN = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
    const variants = {
      base: (raw) => raw,
      v3: (raw) => {
        raw.sync = { revision: 3, channel: null };
        raw.capabilities = { doorPaymentV2: true, incidents: true };
        raw.run.id = RUN;
        for (const stop of raw.run.stops) {
          stop.attempt = { runId: RUN, no: 1 };
          stop.incidents = [];
        }
        const active = raw.run.stops[1];
        active.payment = {
          ...active.payment,
          method: "CASH_ON_DELIVERY",
          totalCents: 7000,
          state: "DUE",
          allowedMethods: ["CASH", "PIX_EXTERNAL", "DEBIT_MACHINE"],
          basis: { dueCents: 7000, state: "DUE", declarationRevision: null },
        };
        active.incidents = [
          {
            id: "i1",
            intentId: null,
            kind: "CUSTOMER_ABSENT",
            stage: "SEEN",
            instruction: { text: "Toque 2", seq: 1, acked: false, ackedAt: null },
            resolution: null,
          },
        ];
        raw.run.goodsToReturn = [{ code: "#D-1", reason: "RETURN_AUTHORIZED" }];
        raw.run.settlement = {
          reason: "CASH_REGISTER_CLOSED",
          pending: [{ code: "#D-2", kind: "PAYMENT_PARTIAL", openCents: 100 }],
        };
        raw.run.canReturn = true;
        return raw;
      },
      codigo: (raw) => {
        raw.run.stops[1].requiresCode = true;
        return raw;
      },
      voltou: (raw) => {
        for (const stop of raw.run.stops) {
          stop.courierReportedDeliveredAt ??= raw.serverNow;
          stop.canArrive = false;
          stop.canDeliver = false;
        }
        raw.run.courierReportedReturnAt = raw.serverNow;
        return raw;
      },
      vazia: (raw) => {
        raw.run.stops = [];
        return raw;
      },
    };
    let compared = 0;
    for (const [name, mutate] of Object.entries(variants)) {
      for (const tab of ["agora", "hoje", "posicao"]) {
        const draw = ([api, state, render]) => {
          const view = api.parseRunView(mutate(structuredClone(fixture)));
          let app = state.reduce(state.initialState({ tab }), {
            type: "snapshot",
            view,
            receivedAt: 1000,
            generation: 0,
            startedEpoch: 0,
          });
          app = state.reduce(app, {
            type: "pay",
            stopId: "del-1042",
            field: "mode",
            value: "split",
          });
          app = state.reduce(app, {
            type: "inc",
            stopId: "del-1042",
            field: "kind",
            value: "ORDER_PROBLEM",
          });
          return [
            render.renderApp(app, { nowPerf: 1000, timeZone: "America/Sao_Paulo" }),
            render.renderApp(
              { ...app, phase: "gone", goneBranch: { name: "Loja", phone: "11 3815-2040" } },
              { nowPerf: 1000 },
            ),
            state.failureMessage("conflict", { code: "COURIER_PAYMENT_BASIS_CHANGED" }),
          ];
        };
        assert.deepEqual(draw(renamed), draw(original), `${name}/${tab}`);
        compared += 1;
      }
    }
    assert.equal(compared, 15);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("o dicionario da loja renomeado guarda os MESMOS valores, chave a chave", async () => {
  const { texts, report } = plan();
  const dir = renamedCopy(texts);
  try {
    const original = (await import(pathToFileURL(join(SRC, "strings.ts")).href)).t;
    const renamed = (await import(pathToFileURL(join(dir, "src/strings.ts")).href)).t;
    const names = new Map(report.map((entry) => [entry.path, entry.names ?? null]));
    const args = [3, 7, "sexta", "19:00", "R$ 1,00"];
    let values = 0;
    const walk = (path, before, after) => {
      const map = names.get(path);
      for (const [key, value] of Object.entries(before)) {
        const next = map ? map[key] : key;
        assert.ok(next !== undefined, `${path}.${key} sem nome`);
        const other = after[next];
        if (value !== null && typeof value === "object" && !Array.isArray(value)) {
          walk(`${path}.${key}`, value, other);
        } else if (typeof value === "function") {
          let expected;
          let actual;
          try {
            expected = value(...args);
          } catch (error) {
            expected = `throws ${error?.name}`;
          }
          try {
            actual = other(...args);
          } catch (error) {
            actual = `throws ${error?.name}`;
          }
          assert.deepEqual(actual, expected, `${path}.${key}`);
          values += 1;
        } else {
          assert.deepEqual(other, value, `${path}.${key}`);
          values += 1;
        }
      }
      assert.equal(
        Object.keys(after).length,
        Object.keys(before).length,
        `${path}: chaves a mais ou a menos`,
      );
    };
    walk("t", original, renamed);
    // O piso so prova que a caminhada de fato comparou o dicionario inteiro (e
    // nao um objeto vazio). Era `> 400`; em 02/10/2026 a correcao da R1+R2
    // tirou 54 chaves que so o render antigo do DoneScreen lia (C1/C2 do plano
    // da R3), e o `t` ficou com 400 valores. Cada chave que sobrou continua
    // comparada uma a uma — o piso desce com o dicionario, nao a prova.
    assert.ok(values > 350, `valores comparados: ${values}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no artefato: as chaves longas sairam do JS, e as chaves-dado continuam", (context) => {
  const dist = join(ROOT, "dist/assets");
  if (!existsSync(dist)) {
    assert.notEqual(process.env.MENU_ARTIFACT_REQUIRED, "1", "dist obrigatorio ausente");
    context.skip("dist ausente; o gate de build mede o artefato gerado");
    return;
  }
  const js = readdirSync(dist).filter((name) => name.endsWith(".js"));
  const read = (prefix) =>
    js
      .filter((name) => name.startsWith(prefix))
      .map((name) => readFileSync(join(dist, name), "utf8"))
      .join("\n");
  const courier = read("courier-");
  const store = read("index-");
  // Chaves de frase: nomes que so o dicionario tinha.
  for (const key of ["restaurantConfirms", "awaitingConfirmation", "lockedNoPhone"])
    assert.doesNotMatch(courier, new RegExp(`\\b${key}\\b`), key);
  for (const key of ["closedBySchedule", "platformCredit", "statusChecking"])
    assert.doesNotMatch(store, new RegExp(`\\b${key}\\b`), key);
  // R3 (03/10/2026): `screenPending`/`couponsPending` sairam com o espaco
  // reservado da onda 0 (C6) e `tablePending` ja nao existia — a afirmacao
  // passava sem medir nada. Agora sao chaves VIVAS de `ta` que a entrada le
  // (HomeContent e App, os dois na entrada).
  for (const key of ["tableClosed", "proofRequired", "addressSaveFailed", "geoError"])
    assert.doesNotMatch(store, new RegExp(`\\b${key}\\b`), `ta.${key}`);
  // As chaves-dado (codigos do servidor) seguem inteiras.
  for (const key of ["CUSTOMER_ABSENT", "CUSTOMER_CLAIMS_PAID_ONLINE", "ONLINE_PENDING"])
    assert.match(courier, new RegExp(`\\b${key}\\b`), key);
});
