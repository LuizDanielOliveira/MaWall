import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  EMPTY_STATE_CONTRACT,
  I18N_NAMESPACES,
  JOURNEY_ANCHORS,
  JOURNEY_STEP_CONTRACT,
  detectForeignLabels,
  detectRawI18nKeys,
  foreignMarkersFor,
  moneyCents,
  moneyDigits,
} from "../../../../scripts/lib/journey-smoke-contract.mjs";

/**
 * O smoke de jornada (scripts/check-web-journey-smoke.mjs) só executa com
 * Chromium e um `apps/web/dist` construído. Este arquivo cobre a parte dele que
 * NÃO depende de navegador, e por isso roda no `pnpm test` de sempre:
 *
 *  - o roteiro obrigatório continua sendo dirigido pelo script (se alguém
 *    apagar o passo do pagamento, o teste vê);
 *  - as âncoras de idioma existem nos dois catálogos, com o MESMO conjunto de
 *    chaves, e cada uma difere entre pt-BR e en-US;
 *  - o detector de chave crua acha chave e não acha dinheiro, versão nem host.
 *
 * Sem isto, a única prova do gate seria "ele passou naquela máquina".
 */

const smokeSource = await readFile(
  new URL("../../../../scripts/check-web-journey-smoke.mjs", import.meta.url),
  "utf8",
);

test("o script dirige todos os passos obrigatórios da jornada", () => {
  for (const requiredStep of JOURNEY_STEP_CONTRACT) {
    assert.match(
      smokeSource,
      new RegExp(`"[0-9]{2}-${requiredStep.id}"`),
      `o passo "${requiredStep.id}" (${requiredStep.label}) sumiu do roteiro do smoke`,
    );
  }
});

test("o script cobre todos os estados vazios exigidos", () => {
  for (const emptyState of EMPTY_STATE_CONTRACT) {
    assert.match(
      smokeSource,
      new RegExp(`"empty-[0-9]{2}-${emptyState.id}"`),
      `o estado vazio "${emptyState.id}" (${emptyState.label}) sumiu do smoke`,
    );
  }
});

test("a jornada roda nos dois idiomas por padrão", () => {
  assert.match(smokeSource, /\["pt-BR", "en-US"\]/);
});

test("cada âncora existe nos dois idiomas", () => {
  const ptKeys = Object.keys(JOURNEY_ANCHORS["pt-BR"]).sort();
  const enKeys = Object.keys(JOURNEY_ANCHORS["en-US"]).sort();
  assert.deepEqual(
    ptKeys,
    enKeys,
    "pt-BR e en-US precisam declarar exatamente as mesmas âncoras",
  );
  assert.ok(ptKeys.length >= 15, "conjunto de âncoras pequeno demais");
});

test("nenhuma âncora é igual entre os dois idiomas", () => {
  // Esta é a afirmação que pega o modo de falha real: a parte `waiter` do
  // catálogo en-US não chegar e a tela seguir em português, sem erro nenhum.
  for (const [key, ptValue] of Object.entries(JOURNEY_ANCHORS["pt-BR"])) {
    const enValue = JOURNEY_ANCHORS["en-US"][key];
    assert.notEqual(
      ptValue,
      enValue,
      `a âncora "${key}" tem o mesmo texto nos dois idiomas — ela não serve para provar troca de idioma`,
    );
  }
});

test("as âncoras batem com o catálogo publicado", async () => {
  const catalogs = Object.fromEntries(
    await Promise.all(
      ["pt-BR", "en-US"].map(async (locale) => [
        locale,
        (
          await Promise.all(
            [
              `../i18n/locales/parts/${locale}.waiter.ts`,
              `../i18n/locales/parts/${locale}.billing.ts`,
              `../i18n/locales/${locale}.ts`,
            ].map((path) => readFile(new URL(path, import.meta.url), "utf8")),
          )
        ).join("\n"),
      ]),
    ),
  );
  for (const [locale, anchors] of Object.entries(JOURNEY_ANCHORS)) {
    for (const [key, value] of Object.entries(anchors)) {
      // Uma eventual âncora com dinheiro compara dígitos mascarados;
      // para conferir o catálogo basta seu prefixo literal.
      const literal = value.replace(" #", "");
      assert.ok(
        catalogs[locale].includes(JSON.stringify(literal).slice(1, -1)),
        `a âncora ${locale}/${key} ("${literal}") não existe mais no catálogo — atualize scripts/lib/journey-smoke-contract.mjs junto com a cópia da tela`,
      );
    }
  }
});

test("detecta chave crua de i18n vazando na tela", () => {
  assert.deepEqual(detectRawI18nKeys("help.drawerTitle"), ["help.drawerTitle"]);
  assert.deepEqual(detectRawI18nKeys("waiter.detail.openTable"), [
    "waiter.detail.openTable",
  ]);
  assert.deepEqual(
    detectRawI18nKeys("Mesa 01 waiter.tables.action.open agora"),
    ["waiter.tables.action.open"],
  );
  assert.deepEqual(detectRawI18nKeys("checkout.register waiter.order.send"), [
    "waiter.order.send",
  ]);
});

test("não acusa dinheiro, versão, host nem frase legítima", () => {
  for (const innocent of [
    "R$ 1.234,56",
    "R$1,234.56",
    "v2.1.0 publicado",
    "suporte@example.invalid",
    "restaurant-os.up.railway.app",
    "Abrir mesa. Receber. Fechar conta.",
    "Mesa 01 · 3 pessoas · há 12 min",
  ]) {
    assert.deepEqual(
      detectRawI18nKeys(innocent),
      [],
      `"${innocent}" não é chave crua`,
    );
  }
});

test("dois segmentos não bastam para acusar chave crua", () => {
  // `waiter.tables` sozinho é ambíguo demais; as chaves reais têm três ou mais.
  assert.deepEqual(detectRawI18nKeys("waiter.tables"), []);
});

test("os espaços de nome cobrem o catálogo publicado", async () => {
  const catalog = await readFile(
    new URL("../i18n/locales/pt-BR.ts", import.meta.url),
    "utf8",
  );
  const declared = [
    ...catalog.matchAll(/^ {2}([A-Za-z][A-Za-z0-9_]*): \{/gm),
  ].map((match) => match[1]);
  assert.ok(declared.length > 20, "catálogo lido de forma inesperada");
  const missing = declared.filter(
    (namespace) => !I18N_NAMESPACES.includes(namespace),
  );
  assert.deepEqual(
    missing,
    [],
    `espaços de nome do catálogo fora do detector: ${missing.join(", ")} — uma chave crua desses ramos passaria despercebida`,
  );
});

test("dinheiro comparado por dígitos atravessa o separador do idioma", () => {
  assert.equal(moneyDigits("R$ 48,90"), "4890");
  assert.equal(moneyDigits("R$48.90"), "4890");
  assert.equal(moneyDigits("Total R$ 48,90 · Pago R$ 0,00"), "4890000");
  assert.equal(moneyDigits(null), "");
});

test("centavos ignoram o zero à esquerda que os dígitos carregam", () => {
  // "R$ 0,00" tem dígitos "000": comparar a string diria que zero é diferente
  // de zero. É por isso que a asserção de dinheiro usa centavos, não dígitos.
  assert.equal(moneyCents("R$ 0,00"), 0);
  assert.equal(moneyCents("R$0.00"), 0);
  assert.equal(moneyCents("R$ 48,90"), 4890);
  assert.equal(moneyCents("R$ 1.234,56"), 123456);
  assert.ok(Number.isNaN(moneyCents("sem valor")));
});

test("rótulo do outro idioma é detectado por palavra inteira", () => {
  assert.deepEqual(detectForeignLabels("Abrir mesa · Receber", "pt-BR"), []);
  assert.deepEqual(detectForeignLabels("Open table", "pt-BR"), ["Open table"]);
  assert.deepEqual(
    detectForeignLabels("AGORA Minhas mesas Todas", "en-US").sort(),
    ["Todas"],
  );
});

test("o detector de idioma não acusa substring nem dado do cenário", () => {
  // "Mesa 01" é NOME de mesa (dado do cenário), não rótulo traduzível: ele
  // aparece igual nos dois idiomas e não pode reprovar a execução em inglês.
  assert.deepEqual(detectForeignLabels("Mesa 01 · Mesa 02", "en-US"), []);
  // "All" só conta como palavra inteira: "Allocation" não é o chip de filtro.
  assert.deepEqual(detectForeignLabels("Allocation report", "pt-BR"), []);
});

test("os marcadores de um idioma nunca incluem texto idêntico ao outro", () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const own = new Set(Object.values(JOURNEY_ANCHORS[locale]));
    for (const marker of foreignMarkersFor(locale)) {
      assert.ok(
        !own.has(marker),
        `"${marker}" existe nos dois catálogos e acusaria falso positivo em ${locale}`,
      );
      assert.ok(
        !marker.includes("#"),
        `"${marker}" tem interpolação mascarada e não serve como marcador`,
      );
    }
  }
});

test("o cabeçalho separa o que é real do que é dublê", () => {
  for (const promise of [
    "O QUE É REAL E O QUE É DUBLÊ",
    "Chromium headless de verdade",
    "NÃO é e2e",
    "máquina de estado",
  ]) {
    assert.ok(
      smokeSource.includes(promise),
      `o cabeçalho perdeu a declaração de honestidade: "${promise}"`,
    );
  }
});

test("a jornada separa ator garçom e caixa sem permissão financeira no garçom", () => {
  const waiterSeed = smokeSource.slice(
    smokeSource.indexOf('id: "journey-waiter"'),
    smokeSource.indexOf(
      "isSuperAdmin: false",
      smokeSource.indexOf('id: "journey-waiter"'),
    ),
  );
  assert.doesNotMatch(waiterSeed, /bill\.payment\.register|bill\.close/);
  assert.match(
    smokeSource,
    /switchJourneyActor\(context, "cashier", "\/app\/billing"\)/,
  );
  assert.match(smokeSource, /entry.actor === "cashier"/);
  assert.match(
    smokeSource,
    /"garçom não escreveu pagamento, fechamento financeiro ou divisão"/,
  );
  assert.match(smokeSource, /"fechar conta não libera a mesa silenciosamente"/);
});
