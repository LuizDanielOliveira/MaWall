import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import {
  IMPORT_PLAN_TTL_MS,
  canImportCatalog,
  countHousePriceAdoptions,
  countImportedItems,
  countNameMatches,
  countPlannedGroups,
  countPlannedOptions,
  hasImportWork,
  importReviewRows,
  isImportPlanExpired,
  needsKitchenStation,
  needsPublishToClaim,
  providerSupportsCatalogImport,
} from "./catalog-import-ui.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * Gate da tela de importacao de cardapio.
 *
 * O gate nao tem sintoma visual quando quebra: o botao simplesmente aceita
 * antes da hora. Cada `false` aqui e um clique que nao deve acontecer.
 */

const FINGERPRINT = "a".repeat(64);

function item(overrides = {}) {
  return {
    action: "CREATE",
    partnerItemId: "if-item-1",
    partnerExternalCode: null,
    name: "Cerveja Brahma",
    description: null,
    imageUrl: null,
    matchedBy: null,
    localProductId: null,
    partnerPriceCents: 600,
    housePriceCents: 600,
    channelPriceCents: 600,
    partnerCategoryId: "cat-1",
    categoryName: "Bebidas",
    isAvailable: true,
    linkMapping: true,
    fills: [],
    groups: [],
    notes: [{ code: "HOUSE_PRICE_FROM_PARTNER", partnerCents: 600 }],
    ...overrides,
  };
}

/** Envelope do preview, com o plano ANINHADO como o servidor devolve. */
function preview(overrides = {}) {
  const items = overrides.items ?? [item()];
  return {
    connection: {
      publicId: "conn-1",
      provider: "ifood",
      displayName: "iFood",
      status: "ACTIVE",
      adapterVersion: 1,
    },
    catalogId: "cat-uuid",
    planFingerprint: FINGERPRINT,
    readAt: "2026-08-17T05:00:00.000Z",
    connectionBlockers: [],
    itemsOverCap: 0,
    importable: true,
    ...overrides,
    plan: {
      categories: [],
      items,
      localOnly: [],
      preview: {
        itemsToCreate: items.filter((i) => i.action === "CREATE").length,
        itemsToComplete: items.filter((i) => i.action === "COMPLETE").length,
        itemsToLink: items.filter((i) => i.action === "LINK").length,
        itemsUnchanged: items.filter((i) => i.action === "UNCHANGED").length,
        categoriesToCreate: 0,
        groupsToCreate: 0,
        optionsToCreate: 0,
        housePricesFromPartner: 0,
        channelPriceDivergences: 0,
        itemsPaused: 0,
        localOnly: 0,
      },
      blockers: [],
      ...(overrides.plan ?? {}),
    },
  };
}

/** Entrada de um gate JA satisfeito: cada teste derruba UMA condicao. */
function ready(overrides = {}) {
  return {
    plan: preview(),
    publicId: "conn-1",
    confirm: "conn-1",
    reason: "trazendo o cardapio do parceiro",
    houseAcknowledged: true,
    matchAcknowledged: true,
    kitchenStationId: "station-1",
    stationOptions: 2,
    pending: false,
    expired: false,
    locked: false,
    allowed: true,
    ...overrides,
  };
}

test("o gate satisfeito libera o botao", () => {
  assert.equal(canImportCatalog(ready()), true);
});

test("provider fora da lista nao oferece importacao", () => {
  assert.equal(providerSupportsCatalogImport("ifood"), true);
  // Heuristica aqui ofereceria uma leitura que o adapter nao implementa, e a
  // falha apareceria so depois do gate — no pior momento possivel.
  assert.equal(providerSupportsCatalogImport("csv-br-pos"), false);
  assert.equal(providerSupportsCatalogImport("qualquer-novo"), false);
});

test("sem permissao de cardapio o botao nunca libera", () => {
  // O servidor recusa com 403 de qualquer jeito; sem o gate aqui o operador
  // percorreria o ritual inteiro para descobrir a recusa no ultimo clique.
  assert.equal(canImportCatalog(ready({ allowed: false })), false);
});

test("conexao pausada, plano vencido ou envio em curso nunca liberam", () => {
  assert.equal(canImportCatalog(ready({ locked: true })), false);
  assert.equal(canImportCatalog(ready({ expired: true })), false);
  assert.equal(canImportCatalog(ready({ pending: true })), false);
});

test("assinatura ausente ou malformada nao libera — o servidor recusaria com 400", () => {
  assert.equal(
    canImportCatalog(ready({ plan: preview({ planFingerprint: "" }) })),
    false,
  );
  assert.equal(
    canImportCatalog(ready({ plan: preview({ planFingerprint: "nao-hex" }) })),
    false,
  );
});

test("o veredito do servidor e fail-closed: sua ausencia nunca vira permissao", () => {
  assert.equal(
    canImportCatalog(ready({ plan: preview({ importable: false }) })),
    false,
  );
  assert.equal(
    canImportCatalog(ready({ plan: preview({ importable: undefined }) })),
    false,
  );
});

test("plano sem trabalho nao libera", () => {
  const nada = preview({ items: [item({ action: "UNCHANGED" })] });
  assert.equal(canImportCatalog(ready({ plan: nada })), false);
});

test("confirmacao precisa bater exatamente com o publicId", () => {
  assert.equal(canImportCatalog(ready({ confirm: "" })), false);
  assert.equal(canImportCatalog(ready({ confirm: "conn-2" })), false);
  assert.equal(canImportCatalog(ready({ confirm: "conn-1 " })), false);
});

test("justificativa fora da faixa que o servidor exige nao libera", () => {
  assert.equal(canImportCatalog(ready({ reason: "curta" })), false);
  assert.equal(canImportCatalog(ready({ reason: "x".repeat(501) })), false);
  // Espaco nao conta como justificativa.
  assert.equal(canImportCatalog(ready({ reason: " ".repeat(20) })), false);
});

test("preco do parceiro virando preco da casa exige reconhecimento", () => {
  // O erro que cobra dinheiro do cliente final sem ninguem perceber.
  assert.equal(canImportCatalog(ready({ houseAcknowledged: false })), false);
});

test("casamento por nome exige reconhecimento — e so ele", () => {
  const porNome = preview({
    items: [item({ action: "LINK", matchedBy: "NAME", notes: [] })],
  });
  assert.equal(
    canImportCatalog(ready({ plan: porNome, matchAcknowledged: false })),
    false,
  );

  // `MAPPING` e `EXTERNAL_CODE` sao prova, nao inferencia: nao ha o que
  // reconhecer, e cobrar o aviso ali ensinaria o operador a marcar sem ler.
  const porVinculo = preview({
    items: [item({ action: "LINK", matchedBy: "MAPPING", notes: [] })],
  });
  assert.equal(
    canImportCatalog(ready({ plan: porVinculo, matchAcknowledged: false })),
    true,
  );
});

test("produto que NASCE exige praca de producao escolhida", () => {
  // Produto sem praca nao chega na cozinha: o pedido do canal entra e ninguem
  // prepara nada. Deixar passar aqui entrega um cardapio que aceita pedido do
  // iFood e nao produz comida.
  assert.equal(canImportCatalog(ready({ kitchenStationId: "" })), false);
});

test("sem praca cadastrada na filial o botao NAO trava", () => {
  // Travar ali seria um beco sem saida: nao ha o que escolher. O painel avisa
  // que os produtos nascem sem roteamento, e o operador decide.
  assert.equal(
    canImportCatalog(ready({ kitchenStationId: "", stationOptions: 0 })),
    true,
  );
});

test("importacao que so completa ou vincula nao pede praca", () => {
  // Completar e vincular nao criam produto, entao nao ha praca a definir —
  // e exigi-la faria o operador escolher uma coisa que nao sera usada.
  const semCriacao = preview({
    items: [item({ action: "COMPLETE", matchedBy: "MAPPING", notes: [] })],
  });
  assert.equal(
    canImportCatalog(ready({ plan: semCriacao, kitchenStationId: "" })),
    true,
  );
  assert.equal(
    needsKitchenStation({
      items: [{ action: "COMPLETE" }, { action: "LINK" }],
      stationOptions: 3,
    }),
    false,
  );
  assert.equal(
    needsKitchenStation({ items: [{ action: "CREATE" }], stationOptions: 3 }),
    true,
  );
  assert.equal(
    needsKitchenStation({ items: [{ action: "CREATE" }], stationOptions: 0 }),
    false,
  );
});

test("contagens dos avisos olham so o que o plano vai FAZER", () => {
  const items = [
    item(),
    item({ partnerItemId: "if-2", action: "UNCHANGED" }),
    item({ partnerItemId: "if-3", action: "LINK", matchedBy: "NAME", notes: [] }),
    item({
      partnerItemId: "if-4",
      action: "UNCHANGED",
      matchedBy: "NAME",
      notes: [],
    }),
  ];
  // O UNCHANGED nao sera reescrito; inflar o aviso com o cardapio inteiro
  // ensinaria o operador a ignora-lo.
  assert.equal(countHousePriceAdoptions(items), 1);
  assert.equal(countNameMatches(items), 1);
  assert.equal(hasImportWork(items), true);
  assert.equal(hasImportWork([item({ action: "UNCHANGED" })]), false);
  assert.equal(hasImportWork(undefined), false);
});

test("as linhas vem na ordem do trabalho: criar, completar, vincular", () => {
  const rows = importReviewRows([
    item({ partnerItemId: "if-1", action: "LINK", name: "Zebra" }),
    item({ partnerItemId: "if-2", action: "CREATE", name: "Melancia" }),
    item({ partnerItemId: "if-3", action: "COMPLETE", name: "Abacaxi" }),
    item({ partnerItemId: "if-4", action: "CREATE", name: "Abacate" }),
  ]);
  assert.deepEqual(
    rows.map((row) => row.item.name),
    ["Abacate", "Melancia", "Abacaxi", "Zebra"],
  );
});

test("linhas escondem UNCHANGED por padrao e revelam sob pedido", () => {
  const items = [item(), item({ partnerItemId: "if-2", action: "UNCHANGED" })];
  assert.equal(importReviewRows(items).length, 1);
  assert.equal(importReviewRows(items, { includeUnchanged: true }).length, 2);
});

test("a linha carrega o preco da casa que EXISTE hoje aqui", () => {
  // Sem isso a linha diria "R$ 6,00" sem dizer que aqui esta R$ 5,00 — que e o
  // numero que faz o operador olhar duas vezes.
  const [row] = importReviewRows([
    item({
      action: "COMPLETE",
      matchedBy: "NAME",
      notes: [
        { code: "HOUSE_PRICE_DIFFERS", localCents: 500, partnerCents: 600 },
      ],
    }),
  ]);
  assert.equal(row.localHouseCents, 500);
  assert.equal(row.channelDivergence, null);
});

test("a linha carrega a divergencia de preco de canal que NAO sera sobrescrita", () => {
  const [row] = importReviewRows([
    item({
      action: "COMPLETE",
      matchedBy: "NAME",
      notes: [
        {
          code: "CHANNEL_PRICE_DIVERGES",
          localCents: 550,
          partnerCents: 600,
        },
      ],
    }),
  ]);
  assert.deepEqual(row.channelDivergence, {
    code: "CHANNEL_PRICE_DIVERGES",
    localCents: 550,
    partnerCents: 600,
  });
  assert.equal(row.localHouseCents, null);
});

test("selo de complementos conta so o que a importacao vai criar ou vincular", () => {
  const comGrupos = item({
    groups: [
      {
        action: "CREATE",
        partnerGroupId: "g1",
        name: "Ponto",
        min: 1,
        max: 1,
        isRequired: true,
        localGroupId: null,
        linkToProduct: true,
        options: [
          {
            action: "CREATE",
            partnerOptionId: "o1",
            name: "Ao ponto",
            priceCents: 0,
            localModifierId: null,
          },
          {
            action: "REUSE",
            partnerOptionId: "o2",
            name: "Mal passado",
            priceCents: 0,
            localModifierId: "mod-1",
          },
        ],
      },
      {
        // Grupo que ja existe E ja esta vinculado: contar como trabalho faria o
        // selo prometer uma mudanca que nao acontece.
        action: "REUSE",
        partnerGroupId: "g2",
        name: "Bebida",
        min: 0,
        max: 1,
        isRequired: false,
        localGroupId: "grp-2",
        linkToProduct: false,
        options: [],
      },
    ],
  });
  assert.equal(countPlannedGroups(comGrupos), 1);
  assert.equal(countPlannedOptions(comGrupos), 1);
  assert.equal(countPlannedGroups(null), 0);
  assert.equal(countPlannedOptions(undefined), 0);
});

test("o plano vence com o tempo, e leitura ausente nunca conta como vencida", () => {
  const readAt = 1_000_000;
  assert.equal(isImportPlanExpired(readAt, readAt + 1_000), false);
  assert.equal(
    isImportPlanExpired(readAt, readAt + IMPORT_PLAN_TTL_MS + 1),
    true,
  );
  assert.equal(isImportPlanExpired(null, readAt), false);
  assert.equal(isImportPlanExpired(0, readAt), false);
});

test("o passo que falta (publicar para carimbar) e detectado do resultado", () => {
  assert.equal(needsPublishToClaim({ claimPending: 3 }), true);
  assert.equal(needsPublishToClaim({ claimPending: 0 }), false);
  assert.equal(needsPublishToClaim(null), false);
});

test("o total tocado soma o que mudou, nunca o que ja estava igual", () => {
  assert.equal(
    countImportedItems({
      created: 5,
      completed: 2,
      linked: 1,
      unchanged: 40,
      skipped: 3,
    }),
    8,
  );
  assert.equal(countImportedItems(null), 0);
});

test("o painel usa apenas classes que a folha de estilo define", () => {
  // Classe no JSX sem regra na folha = estilo padrao do navegador numa tela que
  // depende de cor para distinguir criar de vincular. O contrario (regra sem
  // classe) e CSS morto. Os dois ja aconteceram nesta base.
  const panel = readFileSync(
    new URL(
      "../components/integrations/CatalogImportPanel.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const css = readFileSync(
    new URL("../components/integrations/integrations.css", import.meta.url),
    "utf8",
  );
  const used = new Set(
    [...panel.matchAll(/catalog-import__[a-zA-Z-]+/g)].map(
      (match) => match[0],
    ),
  );
  assert.ok(used.size > 15, "o painel deveria usar as classes do bloco");
  for (const className of used) {
    assert.ok(
      css.includes(`.${className}`),
      `classe usada no painel sem regra na folha: ${className}`,
    );
  }
});

/**
 * Caminhos pontilhados declarados num bloco de catalogo, sem o prefixo.
 *
 * Confere o CAMINHO e nao o nome da folha, e a diferenca importa: `title`
 * aparece em cinco sub-blocos deste catalogo, entao um teste que so procurasse
 * a folha diria que `blockers.title` existe porque `result.title` existe.
 *
 * Leitura linha a linha com duas ancoras estritas — `chave: {` abre, e uma
 * linha que so tem `}` ou `},` fecha. Contar chaves e fechos por caractere
 * quebraria no primeiro `{{count}}` das proprias traducoes.
 */
function declaredKeyPaths(block) {
  const paths = new Set();
  const stack = [];
  for (const raw of block.split("\n")) {
    const line = raw.trim();
    if (/^\},?$/.test(line)) {
      stack.pop();
      continue;
    }
    const opens = /^([a-zA-Z_][\w]*):\s*\{$/.exec(line);
    if (opens) {
      stack.push(opens[1]);
      continue;
    }
    const leaf = /^([a-zA-Z_][\w]*):/.exec(line);
    if (!leaf) continue;
    // Plural do i18next: `foo_one`/`foo_other` sao a declaracao de `foo`, que
    // nunca existe sozinha no catalogo.
    const name = leaf[1].replace(/_(one|other|zero|many)$/, "");
    // O primeiro nivel da pilha e o proprio `import`, que nao entra no caminho.
    paths.add([...stack.slice(1), name].join("."));
  }
  return paths;
}

test("toda chave que o painel traduz existe nos DOIS catalogos", () => {
  // Chave que falta nao quebra build nem teste de tipo: o i18next devolve a
  // propria chave, e a tela mostra "integrations.center.import.items.colAction"
  // para o operador. Como o catalogo e escrito duas vezes, o modo comum de
  // falhar e traduzir num idioma e esquecer o outro.
  const panel = readFileSync(
    new URL(
      "../components/integrations/CatalogImportPanel.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const used = new Set(
    [
      ...panel.matchAll(/"integrations\.center\.import\.([a-zA-Z.]+)"/g),
    ].map((match) => match[1]),
  );
  assert.ok(used.size > 40, `esperava dezenas de chaves, achei ${used.size}`);

  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = readFileSync(
      new URL(`../i18n/locales/parts/${locale}.integrations.ts`, import.meta.url),
      "utf8",
    );
    // O bloco `import` vai ate o `publication` que vem logo depois; recortar
    // evita casar com uma chave homonima de outra secao do catalogo.
    const start = catalog.indexOf("\n      import: {");
    const end = catalog.indexOf("\n      publication: {", start);
    assert.ok(start >= 0 && end > start, `bloco import ausente em ${locale}`);
    const declared = declaredKeyPaths(catalog.slice(start, end));

    for (const path of used) {
      assert.ok(
        declared.has(path),
        `${locale} nao traduz integrations.center.import.${path}`,
      );
    }
  }
});

test("os modificadores de estado do resultado cobrem o vocabulario do servidor", () => {
  // Classe orfa cairia no trilho neutro e o resultado perderia a cor antes de
  // perder a palavra.
  const css = readFileSync(
    new URL("../components/integrations/integrations.css", import.meta.url),
    "utf8",
  );
  for (const outcome of ["created", "completed", "linked", "skipped"]) {
    assert.ok(
      css.includes(`.catalog-import__result li.is-${outcome}`),
      `desfecho sem cor propria: ${outcome}`,
    );
  }
  for (const action of ["create", "complete", "link", "unchanged"]) {
    assert.ok(
      css.includes(`.catalog-import__row.is-${action}`),
      `acao sem trilho proprio: ${action}`,
    );
  }
});
