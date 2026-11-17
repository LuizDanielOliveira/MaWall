import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * OS TEXTOS DO PRONTO PELO TEMPO NA TELA DE TUDO (15/11/2026), palavra por
 * palavra do prototipo aprovado e da secao 5 da especificacao.
 *
 * Duas partes: `tudo.ready` (em `parts/<idioma>.tudo.ts`, no chunk da secao:
 * so o que o cartao desenha sem toque) e `tudoReady` (em
 * `parts/<idioma>.tudoReady.ts`, so por `import()`: o que vem depois de um
 * toque). Aqui: as duas partes com as mesmas chaves e a mesma interpolacao
 * nos dois idiomas; todos os fluxos do modelo (`TudoReadyFlow`) com texto;
 * ate 80 caracteres (2 linhas a 360 px); a 99Food com o artigo dela e sem
 * "iFood", o iFood sem "99Food"; e a parte preguicosa nunca importada de
 * forma estatica.
 */
registerTsxHooks();

const LOCALES = ["pt-BR", "en-US"];
const PARTS = ["tudo", "tudoReady"];
const parts = {};
for (const part of PARTS) {
  parts[part] = {};
  for (const locale of LOCALES) {
    parts[part][locale] = (await import(`../i18n/locales/parts/${locale}.${part}.ts`)).default;
  }
}

// Arvore CRLF (checkout do Windows): o fonte e lido em LF.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

function leaves(node, prefix = "", out = new Map()) {
  for (const [key, value] of Object.entries(node)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === "object") leaves(value, path, out);
    else out.set(path, value);
  }
  return out;
}
const catalog = {};
for (const part of PARTS) {
  catalog[part] = {};
  for (const locale of LOCALES) catalog[part][locale] = leaves(parts[part][locale]);
}

/** Os textos desta frente: o ramo `tudo.ready`, os dois do Selecionar e a parte `tudoReady` inteira. */
const NEW_IN_SECTION = (path) =>
  path.startsWith("tudo.ready.") || path === "tudo.selection.confirmReady" || path === "tudo.selection.whyFire";
function newTexts(locale) {
  const out = [];
  for (const [path, text] of catalog.tudo[locale]) if (NEW_IN_SECTION(path)) out.push([path, text]);
  for (const [path, text] of catalog.tudoReady[locale]) out.push([path, text]);
  return out;
}

// Os fluxos sao os do MODELO (`TudoReadyFlow` em `tudo-model.ts`): o tipo que
// o cartao carrega e o catalogo nao podem divergir. A mesa fica fora do
// relogio (nunca pede confirmacao), entao nao tem texto de fluxo.
const LOCALE_SOURCE = read("../features/tudo/tudo-ready-locale.ts");
const MODEL_SOURCE = read("../features/tudo/tudo-model.ts");
const { isOwnDeliveryFlow } = await import("../features/tudo/tudo-model.ts");
function unionOf(source, name) {
  const body = new RegExp(`export type ${name} =([^;]+);`).exec(source)?.[1] ?? "";
  return [...body.matchAll(/"(\w+)"/g)].map((match) => match[1]);
}
const MODEL_FLOWS = unionOf(MODEL_SOURCE, "TudoReadyFlow");
const FLOWS = MODEL_FLOWS.filter((flow) => flow !== "table");
const DISPATCH_FLOWS = FLOWS.filter((flow) => isOwnDeliveryFlow(flow));
const sorted = (list) => [...list].sort();
const keysOf = (object) => sorted(Object.keys(object ?? {}));

const ready = (locale) => parts.tudo[locale].tudo.ready;
const lazy = (locale) => parts.tudoReady[locale].tudoReady;

test("as duas partes tem as mesmas chaves nos dois idiomas, todas com texto", () => {
  for (const part of PARTS) {
    assert.deepEqual(sorted(catalog[part]["en-US"].keys()), sorted(catalog[part]["pt-BR"].keys()), part);
    for (const locale of LOCALES) {
      for (const [path, text] of catalog[part][locale]) {
        assert.ok(typeof text === "string" && text.trim().length > 0, `${locale} ${path} sem texto`);
        // Plural do i18next: quem tem `_one` tem `_other`, e o contrario.
        const plural = /_(one|other)$/.exec(path);
        if (plural) {
          const twin = path.replace(/_(one|other)$/, plural[1] === "one" ? "_other" : "_one");
          assert.ok(catalog[part][locale].has(twin), `${locale} ${path} sem ${twin}`);
        }
      }
    }
  }
  // A varredura nao passa por estar olhando o vazio.
  assert.ok(newTexts("pt-BR").length > 150, `so ${newTexts("pt-BR").length} textos novos`);
});

test("cada parte mora na propria raiz: a da secao em `tudo`, a preguicosa em `tudoReady`", () => {
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(parts.tudo[locale]), ["tudo"], locale);
    assert.deepEqual(Object.keys(parts.tudoReady[locale]), ["tudoReady"], locale);
  }
  // O "Ao confirmar:" e as recusas so chegam com a parte preguicosa: na parte
  // da secao (que paga os dois idiomas na abertura) eles nao entram.
  for (const [locale, after] of [
    ["pt-BR", /^Ao confirmar:/],
    ["en-US", /^On confirm:/],
  ]) {
    for (const [path, text] of catalog.tudo[locale]) assert.doesNotMatch(text, after, `${locale} ${path}`);
  }
  assert.equal(ready("pt-BR").after, undefined);
  assert.equal(ready("pt-BR").refuse, undefined);
});

test("a mesma interpolacao e as mesmas marcas nos dois idiomas", () => {
  const marks = (text) =>
    sorted([...text.matchAll(/\{\{(\w+)\}\}|<(\/?\w+)>/g)].map((match) => match[1] ?? `<${match[2]}>`));
  for (const part of PARTS) {
    for (const [path, pt] of catalog[part]["pt-BR"]) {
      assert.deepEqual(marks(catalog[part]["en-US"].get(path)), marks(pt), `${part} ${path}`);
    }
  }
});

test("os fluxos do modelo: antes, na espera, retorno e Ao confirmar nos dois idiomas", () => {
  // 12 fluxos no modelo; a mesa (fora do relogio) nao tem texto.
  assert.equal(MODEL_FLOWS.length, 12, MODEL_FLOWS.join(", "));
  assert.ok(MODEL_FLOWS.includes("table"), MODEL_FLOWS.join(", "));
  assert.equal(new Set(FLOWS).size, 11);
  assert.equal(DISPATCH_FLOWS.length, 4, DISPATCH_FLOWS.join(", "));
  for (const locale of LOCALES) {
    // Entrega propria nao tem `before`: a linha e o "Despachar ..." dos motoboys.
    assert.deepEqual(keysOf(ready(locale).before), sorted(FLOWS.filter((flow) => !DISPATCH_FLOWS.includes(flow))), locale);
    assert.deepEqual(keysOf(ready(locale).wait), sorted([...FLOWS, "assigned"]), locale);
    assert.deepEqual(
      keysOf(ready(locale).ret),
      sorted([...FLOWS, "assigned", "held", "ifoodCourierFailed", "ifoodCourierManual"]),
      locale,
    );
    assert.deepEqual(keysOf(lazy(locale).after), sorted(FLOWS), locale);
    // As chaves de `seal` sao os estados do `TudoDue` do modelo (menos "off").
    for (const due of unionOf(MODEL_SOURCE, "TudoDue").filter((state) => state !== "off")) {
      assert.equal(typeof ready(locale).seal[due], "string", `${locale} seal.${due}`);
    }
    for (const key of ["dispatchFree", "dispatchFreeMany", "dispatchNoneFree", "assigned", "noRun"]) {
      assert.equal(typeof ready(locale).line[key], "string", `${locale} line.${key}`);
    }
  }
});

const SHEET_DISPATCH = "Ao confirmar: entra em Despachar. Ninguém sai antes de você escolher quem leva.";
const SHEET_PANEL = "Ao confirmar: vai para Prontos. Ninguém é avisado sozinho.";
/** Secao 5 da especificacao (e o prototipo aprovado): antes, na espera, retorno e Ao confirmar. */
const SPEC_FLOWS = {
  ifoodTakeaway: [
    "iFood chama o cliente",
    "O iFood vai chamar o cliente",
    "Pronto. O iFood avisa o cliente para buscar.",
    "Ao confirmar: o iFood chama o cliente para buscar. Esse aviso não tem volta.",
  ],
  ninetyNineTakeaway: [
    "99Food chama o cliente",
    "A 99Food vai chamar o cliente",
    "Pronto. A 99Food avisa o cliente para buscar.",
    "Ao confirmar: a 99Food chama o cliente para buscar. Esse aviso não tem volta.",
  ],
  linkTakeaway: [
    "Cliente pode vir buscar",
    "Cliente vai poder vir buscar",
    "Pronto. O cliente já vê 'Pronto para retirar'.",
    "Ao confirmar: o cliente vê 'Pronto para retirar'. Esse aviso não tem volta.",
  ],
  houseTakeaway: [
    "Entregar ao cliente",
    "Vai para Prontos",
    "Pronto. Entregue quando o cliente chegar.",
    SHEET_PANEL,
  ],
  counter: ["Chamar no balcão", "Vai para Prontos", "Pronto. Chame o cliente no balcão.", SHEET_PANEL],
  ifoodCourier: [
    "iFood chama o entregador",
    "O iFood vai chamar o entregador",
    "Pronto. Avisamos o iFood: o entregador vem buscar.",
    "Ao confirmar: o iFood chama o entregador. Esse aviso não tem volta.",
  ],
  ninetyNineCourier: [
    "Depois, avisar a 99Food",
    "Vai para Prontos",
    "Pronto. Toque em Avisar a 99Food para chamar o entregador.",
    "Ao confirmar: vai para Prontos. Depois você avisa a 99Food.",
  ],
  linkDelivery: [
    null,
    "Cliente vai ver 'Pronto'",
    "Pronto. O cliente já vê 'Pronto' no link. Despache.",
    "Ao confirmar: o cliente vê 'Pronto' no link e o pedido entra em Despachar.",
  ],
  houseDelivery: [null, "Vai para Despachar", "Pronto. Escolha o motoboy em Despachar.", SHEET_DISPATCH],
  ifoodOwn: [null, "Vai para Despachar", "Pronto. Despache: o iFood só é avisado na saída.", SHEET_DISPATCH],
  ninetyNineOwn: [
    null,
    "Vai para Despachar",
    "Pronto. Despache: a 99Food só é avisada na saída.",
    SHEET_DISPATCH,
  ],
};

test("pt-BR palavra por palavra: os fluxos da secao 5", () => {
  assert.deepEqual(sorted(Object.keys(SPEC_FLOWS)), sorted(FLOWS));
  const pt = ready("pt-BR");
  for (const [flow, [before, wait, ret, after]] of Object.entries(SPEC_FLOWS)) {
    assert.equal(pt.before[flow], before ?? undefined, `before.${flow}`);
    assert.equal(pt.wait[flow], wait, `wait.${flow}`);
    assert.equal(pt.ret[flow], ret, `ret.${flow}`);
    assert.equal(lazy("pt-BR").after[flow], after, `after.${flow}`);
  }
  assert.equal(pt.line.dispatchFree, "Despachar · {{name}} livre");
  assert.equal(pt.line.dispatchFreeMany, "Despachar · {{count}} livres");
  assert.equal(pt.line.dispatchNoneFree, "Despachar · ninguém livre");
  assert.equal(pt.line.assigned, "Sai com {{name}}");
  assert.equal(pt.wait.assigned, "{{name}} vai poder sair");
  assert.equal(pt.ret.assigned, "Pronto. {{name}} já pode sair.");
  assert.equal(pt.ret.ifoodCourierFailed, "Pronto, mas o iFood não respondeu. Toque em Avisar o iFood.");
  // "Se o dono disser nao" (pergunta 3): o servidor responde MANUAL.
  assert.equal(pt.ret.ifoodCourierManual, "Pronto. Toque em Avisar o iFood para chamar o entregador.");
  assert.equal(pt.line.noRun, "Crie a corrida em Entregas");
});

test("pt-BR palavra por palavra: cartao, botoes, grupo, recusas e o HELD", () => {
  const pt = ready("pt-BR");
  const more = lazy("pt-BR");
  const expected = [
    [pt.seal.due, "deve estar pronto"],
    [pt.seal.overdue, "passou {{minutes}} min do prazo"],
    [pt.seal.fire, "pronto em {{minutes}} min"],
    [pt.seal.near, "pronto em <b>{{minutes}}</b> min"],
    [pt.seal.recheck, "confere em {{minutes}} min"],
    [pt.line.until, "até {{time}}"],
    [pt.line.deadlineWas, "prazo era {{time}}"],
    [pt.line.kitchenPending, "A cozinha ainda não marcou"],
    [pt.line.noPermKitchen, "Quem cuida da cozinha confirma."],
    [pt.line.noPermBar, "Quem cuida do bar confirma a bebida."],
    [pt.line.offline, "Sem internet. Confirme quando voltar."],
    [pt.line.leftEarly, "O entregador já levou · confirme para fechar a cozinha"],
    [pt.btn.confirm, "Confirmar pronto"],
    [pt.btn.confirmShort, "Confirmar"],
    [pt.btn.confirmAria, "Confirmar que o pedido de {{name}} está pronto"],
    // "+5 min" inteiro tambem no cartao estreito (prototipo, estado 32; T-7).
    [pt.btn.snooze, "+5 min"],
    [pt.btn.snoozeAria, "Ainda não ficou: esperar mais 5 minutos"],
    [pt.btn.confirming, "Confirmando…"],
    [pt.btn.undo, "Desfazer ({{seconds}}s)"],
    [pt.btn.offline, "Sem internet"],
    [pt.feedback.undone, "Desfeito. Nada foi enviado."],
    [pt.feedback.snoozed, "Mais 5 min. Volta a pedir às {{time}}."],
    [pt.feedback.early, "Pronto {{minutes}} min antes do tempo."],
    [pt.feedback.kitchenEarly, "Ficou pronto {{minutes}} min antes do previsto."],
    [pt.feedback.discarded, "Sua confirmação das {{time}} não foi enviada. Confirme de novo."],
    [pt.sr.clock, "Deve estar pronto às {{due}}. Prazo da loja às {{deadline}}."],
    [pt.sr.waiting, "Confirmando. Envia em 5 segundos. Desfazer disponível."],
    [pt.sr.saved, "Pronto gravado."],
    [pt.group.due, "Deve estar pronto"],
    [pt.group.overdue, "Passou do prazo"],
    [pt.group.confirmAll, "Confirmar os {{count}}"],
    [pt.group.confirmAllShort, "Confirmar {{count}}"],
    [pt.group.confirming, "Confirmando {{count}}…"],
    [pt.group.undoAll, "Desfazer todos"],
    [pt.group.divider, "no fogo"],
    [pt.couriers.due, "Na loja · {{count}} a confirmar"],
    [pt.thumb.nothing, "Nada a confirmar agora"],
    [pt.ret.held, "Pronto. Há pedido de cancelamento: nada foi avisado."],
    [parts.tudo["pt-BR"].tudo.selection.confirmReady, "Confirmar pronto ({{count}})"],
    [parts.tudo["pt-BR"].tudo.selection.whyFire, "Só pedidos que já deram o tempo se confirmam juntos."],
    [more.sheet.timeFact, "Entrou na cozinha {{start}} · deve estar pronto {{due}} · prazo da loja {{deadline}}"],
    [more.sheet.byTime, "Confirmado por {{name}} às {{time}}, pelo tempo"],
    [more.sheet.byKitchen, "Marcado pela cozinha às {{time}}"],
    [more.sheet.markAll, "Marcar tudo pronto"],
    [more.outcome.ALREADY_READY, "Já estava pronto: nada mudou."],
    [more.outcome.ALREADY_SNOOZED, "Já adiado em outro aparelho: volta a pedir às {{time}}."],
    [more.refuse.ORDER_READY_CANCELLED, "Este pedido foi cancelado. Nada foi confirmado."],
    [more.refuse.ORDER_READY_TICKETS_CHANGED, "Este pedido mudou em outro aparelho. Confira de novo."],
    [more.refuse.ORDER_READY_OFF_CLOCK, "Este pedido não usa o tempo de preparo. Marque pronto por praça."],
    [more.refuse.ORDER_READY_SNOOZE_UNDO_EXPIRED, "Passou o tempo de desfazer."],
    [more.refuse.CHANNEL_READY_CANCEL_PENDING, "Há pedido de cancelamento: responda antes de avisar."],
    [more.refuse.CHANNEL_CANCELLATION_CODE_REQUIRED.IFOOD, "Escolha um motivo do iFood para continuar."],
    [more.refuse.CHANNEL_CANCELLATION_CODE_REQUIRED.NINETYNINE_FOOD, "Escolha um motivo da 99Food para continuar."],
    [more.cancel.what.partnerCancel.NINETYNINE_FOOD, "Sai da cozinha agora; a 99Food confirma o cancelamento depois."],
    [more.dispatch.waiting, "Falta confirmar o pronto ({{count}})"],
    [more.dispatch.nothing_other, "Nenhuma entrega pronta. {{count}} esperam confirmar o pronto."],
  ];
  for (const [actual, text] of expected) assert.equal(actual, text);
  // As recusas de "mudou em outro aparelho" dizem a mesma coisa.
  for (const code of ["ORDER_READY_CONCURRENT", "ORDER_READY_SNOOZE_UNDO_STALE"]) {
    assert.equal(more.refuse[code], more.refuse.ORDER_READY_TICKETS_CHANGED, code);
  }
});

test("ate 80 caracteres (no maximo 2 linhas a 360 px), com valores de verdade", () => {
  const SAMPLE = {
    minutes: "12",
    count: "3",
    fire: "4",
    seconds: "5",
    time: "19:40",
    due: "19:40",
    deadline: "20:00",
    start: "19:00",
    name: "Cliente Dois",
    label: "+ 3 a confirmar e 4 no fogo",
    total: "12",
    index: "2",
    origin: "Loja online",
    state: "deve estar pronto",
    station: "Cozinha",
    confirmed: "2 confirmados",
    failed: "1 não foi",
  };
  const render = (text) =>
    text.replace(/<\/?\w+>/g, "").replace(/\{\{(\w+)\}\}/g, (_, name) => {
      assert.ok(name in SAMPLE, `sem amostra para {{${name}}}`);
      return SAMPLE[name];
    });
  for (const locale of LOCALES) {
    for (const [path, text] of newTexts(locale)) {
      const shown = render(text);
      assert.ok(shown.length <= 80, `${locale} ${path}: ${shown.length} caracteres (${shown})`);
    }
  }
});

test("a 99Food com o artigo dela e sem iFood; o iFood sem 99Food", () => {
  const partnerOf = (path) => {
    // A folha (`NINETYNINE_FOOD`, `IFOOD`) ou o fluxo (`ninetyNineOwn`, `ifoodCourier`).
    const segments = path.split(".").map((segment) => segment.toLowerCase());
    if (segments.some((segment) => segment.startsWith("ninetynine"))) return "99Food";
    if (segments.some((segment) => segment.startsWith("ifood"))) return "iFood";
    return null;
  };
  const has = (locale, path) => catalog.tudo[locale].has(path) || catalog.tudoReady[locale].has(path);
  for (const locale of LOCALES) {
    for (const [path, text] of newTexts(locale)) {
      const partner = partnerOf(path);
      const leaf = path.split(".").at(-1);
      if (partner === "99Food") assert.doesNotMatch(text, /iFood/, `${locale} ${path}`);
      if (partner === "iFood") assert.doesNotMatch(text, /99Food/, `${locale} ${path}`);
      // O objeto por parceiro diz o nome dele, e tem sempre os dois lados.
      if (leaf === "NINETYNINE_FOOD") {
        assert.match(text, /99Food/, `${locale} ${path}`);
        assert.ok(has(locale, path.replace(/NINETYNINE_FOOD$/, "IFOOD")), `${locale} ${path} sem IFOOD`);
      }
      if (leaf === "IFOOD") {
        assert.match(text, /iFood/, `${locale} ${path}`);
        assert.ok(has(locale, path.replace(/IFOOD$/, "NINETYNINE_FOOD")), `${locale} ${path} sem NINETYNINE_FOOD`);
      }
    }
  }
  // Em pt-BR a 99Food e feminina ("a", "da", "a" com crase, "pela"): nunca "o 99Food".
  const pt = newTexts("pt-BR").map(([, text]) => text);
  for (const text of pt) assert.doesNotMatch(text, /\b(?:[oO]|[dD]o|[pP]elo|[aA]o|[nN]o)\s+99Food/, text);
  for (const article of [/\ba 99Food/, /\bA 99Food/, /\bda 99Food/, /à 99Food/, /\bpela 99Food/]) {
    assert.ok(pt.some((text) => article.test(text)), String(article));
  }
  assert.equal(ready("pt-BR").partner.notify.NINETYNINE_FOOD, "Avisar a 99Food");
  assert.equal(ready("pt-BR").partner.notifying.NINETYNINE_FOOD, "Avisando a 99Food…");
  assert.equal(ready("pt-BR").partner.courierComing.NINETYNINE_FOOD, "Entregador da 99Food vem buscar");
});

test("a Tela de Tudo nunca troca iFood por 99Food no texto (sem partnerTranslator)", () => {
  const dir = fileURLToPath(new URL("../features/tudo/", import.meta.url));
  const files = readdirSync(dir).filter((name) => /\.tsx?$/.test(name));
  assert.ok(files.length > 10, `so ${files.length} arquivos em features/tudo`);
  for (const name of files) {
    const source = read(`../features/tudo/${name}`);
    assert.doesNotMatch(
      source,
      /import\s*\{[^}]*\b(?:kds)?[pP]artnerTranslator\b|\b(?:kds)?[pP]artnerTranslator\s*\(/,
      `${name} usa o partnerTranslator ("Avisar o 99Food")`,
    );
  }
});

function productFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== "i18n" && entry !== "node_modules") productFiles(path, out);
    } else if (/\.(tsx?|jsx?|mjs)$/.test(entry) && !/\.(test|spec)\.\w+$/.test(entry) && !entry.endsWith(".d.ts")) {
      out.push(path);
    }
  }
  return out;
}

test("a parte tudoReady so chega por import(): nenhum import estatico dela", () => {
  for (const locale of LOCALES) {
    assert.match(
      LOCALE_SOURCE,
      new RegExp(`import\\("\\.\\./\\.\\./i18n/locales/parts/${locale}\\.tudoReady"\\)`),
      `tudo-ready-locale.ts sem o import() de ${locale}`,
    );
    assert.match(LOCALE_SOURCE, new RegExp(`addResourceBundle\\("${locale}", "translation"`), locale);
  }
  assert.match(LOCALE_SOURCE, /export function ensureTudoReadyLocale\(\): Promise<void>/);
  assert.doesNotMatch(read("../features/tudo/tudo-locale.ts"), /tudoReady/, "a parte da secao puxou a preguicosa");
  const STATIC = /^\s*(?:import|export)\s+(?:[^;]*?\s+from\s+)?["'][^"']*\.tudoReady(?:\.ts)?["']/m;
  const src = fileURLToPath(new URL("..", import.meta.url));
  const files = productFiles(src);
  assert.ok(files.length > 500, `so ${files.length} arquivos de produto`);
  for (const file of files) {
    const source = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    assert.doesNotMatch(source, STATIC, `${file.slice(src.length)} importa a parte tudoReady de forma estatica`);
  }
});
