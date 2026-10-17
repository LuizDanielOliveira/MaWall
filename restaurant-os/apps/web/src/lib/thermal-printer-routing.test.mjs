import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  PRINTER_ROLES,
  PRINTER_ROUTES_STORAGE_KEY,
  forgetPrinterRoute,
  formatPrinterIdentity,
  matchPortForRoute,
  portsMatchingIdentity,
  printEscPosBase64,
  printerRoleForDocument,
  readPrinterRoutes,
  rememberPrinterRoute,
} from "./thermal-printer.ts";

/**
 * A impressao termica mandava TODO documento para `granted[0]` — a primeira
 * porta que este navegador ja tinha autorizado, sem nocao de qual documento
 * era nem de que praca ele pertence. A conta do cliente saia na impressora da
 * cozinha e a comanda do bar no caixa, conforme a ordem (nao especificada) em
 * que `navigator.serial.getPorts()` devolvesse as portas.
 */

function localStorageFake(inicial = {}) {
  const store = new Map(Object.entries(inicial));
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

function instalarStorage(inicial) {
  const fake = localStorageFake(inicial);
  Object.defineProperty(globalThis, "localStorage", {
    value: fake,
    configurable: true,
  });
  return fake;
}

/** Uma porta serial de mentira que registra o que recebeu. */
function portaFalsa(nome, info) {
  const escrito = [];
  return {
    nome,
    escrito,
    getInfo: () => ({ ...info }),
    open: () => Promise.resolve(),
    close: () => Promise.resolve(),
    writable: {
      getWriter: () => ({
        write: (bytes) => {
          escrito.push(bytes);
          return Promise.resolve();
        },
        releaseLock: () => undefined,
      }),
    },
  };
}

/**
 * WebSerial de mentira. `autorizadas` e a lista que `getPorts()` devolve — a
 * mesma REFERENCIA de objeto a cada chamada, como o navegador faz de verdade
 * dentro de um documento; e disso que depende distinguir duas termicas iguais.
 */
function instalarSerial(autorizadas, escolha) {
  const pedidos = [];
  const serial = {
    getPorts: () => Promise.resolve([...autorizadas]),
    requestPort: () => {
      const porta = escolha(pedidos.length);
      pedidos.push(porta);
      if (!autorizadas.includes(porta)) autorizadas.push(porta);
      return Promise.resolve(porta);
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    value: { serial },
    configurable: true,
  });
  return pedidos;
}

test("cada documento declara seu papel a partir do proprio caminho", () => {
  assert.equal(printerRoleForDocument("kitchen-ticket/abc"), "kitchen");
  assert.equal(printerRoleForDocument("bar-ticket/abc"), "bar");
  assert.equal(printerRoleForDocument("order-receipt/abc"), "cashier");
  assert.equal(printerRoleForDocument("bills/abc/pre-bill"), "cashier");
  assert.equal(printerRoleForDocument("bills/abc/final-bill"), "cashier");
  assert.equal(printerRoleForDocument("payments/abc/receipt"), "cashier");
  assert.equal(printerRoleForDocument("cash-registers/abc/summary"), "cashier");
  assert.equal(printerRoleForDocument("purchase-orders/abc"), "cashier");
  assert.equal(printerRoleForDocument("/kitchen-ticket/abc"), "kitchen");
});

test("cozinha e bar NUNCA compartilham papel: era o cerne do defeito", () => {
  assert.notEqual(
    printerRoleForDocument("kitchen-ticket/1"),
    printerRoleForDocument("bar-ticket/1"),
  );
  assert.notEqual(
    printerRoleForDocument("kitchen-ticket/1"),
    printerRoleForDocument("bills/1/final-bill"),
  );
});

test("caminho nao classificado devolve null — pergunta, nao herda", () => {
  for (const desconhecido of [
    "algo-novo/1",
    "bills/1/qualquer-outra-coisa",
    "",
    null,
    undefined,
    42,
  ]) {
    assert.equal(
      printerRoleForDocument(desconhecido),
      null,
      String(desconhecido),
    );
  }
});

test("a porta do papel e reencontrada pela identidade USB, nao pela ordem", () => {
  const cozinha = { getInfo: () => ({ usbVendorId: 1, usbProductId: 10 }) };
  const caixa = { getInfo: () => ({ usbVendorId: 2, usbProductId: 20 }) };
  // A ordem de getPorts() nao e especificada: a mesma busca precisa achar a
  // mesma impressora nas duas ordens.
  for (const portas of [
    [cozinha, caixa],
    [caixa, cozinha],
  ]) {
    assert.equal(
      matchPortForRoute(portas, { usbVendorId: 2, usbProductId: 20 }),
      caixa,
    );
  }
});

test("sem pareamento ou sem porta correspondente, nao ha porta 'quase certa'", () => {
  const porta = { getInfo: () => ({ usbVendorId: 1, usbProductId: 10 }) };
  assert.equal(matchPortForRoute([porta], undefined), null);
  assert.equal(
    matchPortForRoute([porta], { usbVendorId: 1, usbProductId: 99 }),
    null,
    "mesmo fabricante nao autoriza chutar o modelo",
  );
  assert.equal(
    matchPortForRoute([{}], { usbVendorId: 1, usbProductId: 10 }),
    null,
  );
});

test("mapa adulterado no storage e ignorado (fail-closed), papel a papel", () => {
  instalarStorage({
    [PRINTER_ROUTES_STORAGE_KEY]: JSON.stringify({
      kitchen: { usbVendorId: 1, usbProductId: 10 },
      bar: { usbVendorId: "1", usbProductId: 11 },
      cashier: { usbVendorId: 2 },
      caixa: { usbVendorId: 3, usbProductId: 30 },
    }),
  });
  assert.deepEqual(readPrinterRoutes(), {
    kitchen: { usbVendorId: 1, usbProductId: 10 },
  });

  instalarStorage({ [PRINTER_ROUTES_STORAGE_KEY]: "{nao e json" });
  assert.deepEqual(readPrinterRoutes(), {});
  instalarStorage({ [PRINTER_ROUTES_STORAGE_KEY]: "[1,2,3]" });
  assert.deepEqual(readPrinterRoutes(), {});
});

test("esquecer um papel nao derruba os outros pareamentos", () => {
  instalarStorage({
    [PRINTER_ROUTES_STORAGE_KEY]: JSON.stringify({
      kitchen: { usbVendorId: 1, usbProductId: 10 },
      bar: { usbVendorId: 2, usbProductId: 20 },
    }),
  });
  forgetPrinterRoute("bar");
  assert.deepEqual(readPrinterRoutes(), {
    kitchen: { usbVendorId: 1, usbProductId: 10 },
  });
});

/**
 * DUAS TERMICAS DO MESMO MODELO — a configuracao NORMAL de uma casa.
 *
 * `SerialPort.getInfo()` so expoe identidade de MODELO
 * (`usbVendorId`/`usbProductId`); nao ha numero de serie. Duas impressoras
 * iguais, uma na cozinha e uma no bar, carregam identidade IDENTICA. Ate
 * 03/09/2026 `matchPortForRoute` devolvia a PRIMEIRA porta que casasse: os
 * dois papeis colapsavam na mesma impressora e QUAL delas ganhava dependia da
 * ordem nao especificada de `getPorts()` — exatamente a dependencia que o
 * docblock deste arquivo diz ter eliminado. O teste antigo so exercitava
 * identidades DISTINTAS, por isso ficava verde.
 */
test("duas portas com a mesma identidade: ambiguidade PERGUNTA, nao chuta", () => {
  const cozinha = portaFalsa("cozinha", { usbVendorId: 1, usbProductId: 10 });
  const bar = portaFalsa("bar", { usbVendorId: 1, usbProductId: 10 });
  for (const portas of [
    [cozinha, bar],
    [bar, cozinha],
  ]) {
    assert.equal(
      matchPortForRoute(portas, { usbVendorId: 1, usbProductId: 10 }),
      null,
      "com duas portas iguais nao existe 'a certa' pela identidade",
    );
  }
  assert.equal(
    portsMatchingIdentity([cozinha, bar], {
      usbVendorId: 1,
      usbProductId: 10,
    }).length,
    2,
  );
});

test("uma porta so continua sendo reencontrada pela identidade", () => {
  const unica = portaFalsa("unica", { usbVendorId: 4, usbProductId: 40 });
  const outra = portaFalsa("outra", { usbVendorId: 5, usbProductId: 50 });
  assert.equal(
    matchPortForRoute([outra, unica], { usbVendorId: 4, usbProductId: 40 }),
    unica,
  );
});

/**
 * O DEFEITO INTEIRO, PELO CAMINHO REAL DA IMPRESSAO.
 *
 * Com uma termica na cozinha e outra IGUAL no bar, a rota da cozinha casava
 * com a porta do bar (mesma identidade de modelo, primeira da lista vence) e
 * a comanda saia na impressora errada — em silencio, que e o pior modo de
 * errar: ninguem descobre ate a bebida chegar sem o prato.
 *
 * Agora o transporte distingue as duas pela unica coisa que o WebSerial
 * oferece: a REFERENCIA da porta escolhida pelo operador, estavel dentro do
 * documento. Enquanto o terminal estiver aberto, cada papel continua na SUA
 * impressora sem perguntar de novo. Quando a identidade nao distingue e nao
 * ha vinculo vivo, o sistema DIZ isso (`onRouteNotice`) e abre o seletor.
 */
test("duas termicas iguais: a comanda nao sai na impressora do outro papel", async () => {
  instalarStorage({
    [PRINTER_ROUTES_STORAGE_KEY]: JSON.stringify({
      kitchen: { usbVendorId: 1, usbProductId: 10 },
      bar: { usbVendorId: 1, usbProductId: 10 },
    }),
  });
  const cozinha = portaFalsa("cozinha", { usbVendorId: 1, usbProductId: 10 });
  const bar = portaFalsa("bar", { usbVendorId: 1, usbProductId: 10 });
  // A ordem de getPorts() nao e especificada: o bar vem primeiro de proposito.
  const escolhas = [cozinha, bar];
  const avisos = [];
  const pedidos = instalarSerial([bar, cozinha], (n) => escolhas[n]);

  await printEscPosBase64("QQ==", "kitchen", {
    onRouteNotice: (aviso) => avisos.push(aviso),
  });
  await printEscPosBase64("Qg==", "bar", {
    onRouteNotice: (aviso) => avisos.push(aviso),
  });

  // Cada papel na SUA impressora — e nao na primeira que casou a identidade.
  assert.equal(
    cozinha.escrito.length,
    1,
    "a comanda de cozinha saiu na cozinha",
  );
  assert.equal(bar.escrito.length, 1, "a do bar saiu no bar");
  // E o operador foi AVISADO das duas vezes, com o papel e quantas candidatas.
  assert.deepEqual(
    avisos,
    [
      { role: "kitchen", matches: 2 },
      { role: "bar", matches: 2 },
    ],
    "ambiguidade se conta ao operador; nao se resolve no chute",
  );
  assert.equal(pedidos.length, 2, "cada papel foi perguntado uma vez");
});

test("escolhida uma vez, a termica do papel serve o resto da sessao", async () => {
  instalarStorage({});
  const cozinha = portaFalsa("cozinha", { usbVendorId: 1, usbProductId: 10 });
  const bar = portaFalsa("bar", { usbVendorId: 1, usbProductId: 10 });
  const pedidos = instalarSerial([cozinha, bar], () => cozinha);

  await printEscPosBase64("QQ==", "kitchen");
  await printEscPosBase64("Qg==", "kitchen");
  await printEscPosBase64("Qw==", "kitchen");

  assert.equal(
    pedidos.length,
    1,
    "perguntar a cada impressao seria trocar um defeito por outro",
  );
  assert.equal(cozinha.escrito.length, 3);
  assert.equal(bar.escrito.length, 0);
});

/**
 * ESQUECER A ROTA PRECISA VALER AGORA, NAO SO DEPOIS DE RECARREGAR.
 *
 * O vinculo vivo da sessao e o que mantem o papel na mesma porta; se
 * `forgetPrinterRoute` derrubasse so o mapa do storage, o operador clicaria
 * em "trocar impressora" e continuaria imprimindo na mesma errada ate fechar
 * a aba — a versao ruim de uma saida.
 */
test("esquecer o papel derruba tambem o vinculo vivo da sessao", async () => {
  instalarStorage({});
  const cozinha = portaFalsa("cozinha", { usbVendorId: 1, usbProductId: 10 });
  const bar = portaFalsa("bar", { usbVendorId: 1, usbProductId: 10 });
  const escolhas = [cozinha, bar];
  const pedidos = instalarSerial([cozinha, bar], (n) => escolhas[n]);

  await printEscPosBase64("QQ==", "kitchen");
  forgetPrinterRoute("kitchen");
  await printEscPosBase64("Qg==", "kitchen");

  assert.equal(pedidos.length, 2, "depois de esquecer, pergunta de novo");
  assert.equal(cozinha.escrito.length, 1);
  assert.equal(bar.escrito.length, 1, "a nova escolha e a que passa a valer");
});

test("identidade unica reencontra a porta sem perguntar e sem aviso", async () => {
  instalarStorage({
    [PRINTER_ROUTES_STORAGE_KEY]: JSON.stringify({
      cashier: { usbVendorId: 7, usbProductId: 70 },
    }),
  });
  const caixa = portaFalsa("caixa", { usbVendorId: 7, usbProductId: 70 });
  const cozinha = portaFalsa("cozinha", { usbVendorId: 1, usbProductId: 10 });
  const avisos = [];
  const pedidos = instalarSerial([cozinha, caixa], () => cozinha);

  await printEscPosBase64("QQ==", "cashier", {
    onRouteNotice: (aviso) => avisos.push(aviso),
  });

  assert.equal(pedidos.length, 0, "pareamento que distingue nao pergunta");
  assert.deepEqual(avisos, []);
  assert.equal(caixa.escrito.length, 1);
});

test("pareamento so e gravado quando a identidade DISTINGUE a porta", () => {
  instalarStorage({});
  const cozinha = portaFalsa("cozinha", { usbVendorId: 1, usbProductId: 10 });
  const caixa = portaFalsa("caixa", { usbVendorId: 1, usbProductId: 10 });

  // Duas autorizadas com a mesma identidade: gravar aqui seria gravar um par
  // que a proxima sessao nao consegue reencontrar — e que, se uma das duas for
  // desligada, resolveria SOZINHO para a que sobrou, que pode ser a errada.
  assert.equal(
    rememberPrinterRoute("kitchen", cozinha, [cozinha, caixa]),
    "ambiguous",
  );
  assert.deepEqual(readPrinterRoutes(), {});

  // Uma so: da para reencontrar, entao grava.
  assert.equal(rememberPrinterRoute("kitchen", cozinha, [cozinha]), "stored");
  assert.deepEqual(readPrinterRoutes(), {
    kitchen: { usbVendorId: 1, usbProductId: 10 },
  });

  // A MESMA impressora servindo dois papeis (casa com uma termica so) e
  // legitima: identidade unica entre as autorizadas, papel gravado.
  assert.equal(rememberPrinterRoute("cashier", cozinha, [cozinha]), "stored");
  assert.deepEqual(readPrinterRoutes(), {
    kitchen: { usbVendorId: 1, usbProductId: 10 },
    cashier: { usbVendorId: 1, usbProductId: 10 },
  });
});

test("porta sem identidade USB legivel nunca vira pareamento", () => {
  instalarStorage({});
  assert.equal(
    rememberPrinterRoute("bar", { getInfo: () => ({}) }, []),
    "unreadable",
  );
  assert.equal(rememberPrinterRoute("bar", {}, []), "unreadable");
  assert.deepEqual(readPrinterRoutes(), {});
});

/**
 * PAREAMENTO ERRADO NAO PODE SER DEFINITIVO.
 *
 * `forgetPrinterRoute` estava exportada e testada e NAO TINHA UM CHAMADOR de
 * tela em `apps/web/src`. Como uma porta pareada-mas-errada sempre casa, quem
 * escolhesse errado uma vez nunca mais era perguntado — a unica recuperacao
 * era desplugar a impressora. Este contrato prende a funcao a um gesto.
 */
/**
 * PAREAMENTO ERRADO NAO PODE SER DEFINITIVO.
 *
 * `forgetPrinterRoute` estava exportada, testada e SEM NENHUM CHAMADOR de tela
 * em `apps/web/src`. Como uma porta pareada-mas-errada sempre casa com a
 * identidade guardada, quem escolhesse errado uma vez nunca mais era
 * perguntado: a unica recuperacao era desplugar a impressora. Um teste que so
 * chama a funcao provaria que ela funciona e nada sobre o operador conseguir
 * usa-la — por isso o contrato aqui e sobre os CHAMADORES.
 */
test("forgetPrinterRoute tem chamador de TELA, nao so de teste", async () => {
  const printButton = await readFile(
    new URL("../components/documents/PrintButton.tsx", import.meta.url),
    "utf8",
  );
  assert.match(printButton, /forgetPrinterRoute\(/);
  assert.match(printButton, /onForgetPrinter/);

  const modal = await readFile(
    new URL(
      "../components/documents/DocumentPreviewModal.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  // O gancho fica junto do "Nao saiu": e o momento em que o operador acabou
  // de descobrir que a folha foi para a impressora errada.
  assert.match(modal, /onForgetPrinter/);
  assert.match(modal, /documents\.preview\.forgetPrinter/);
});

/**
 * ONDE O OPERADOR VE E GERENCIA OS VINCULOS.
 *
 * "Trocar impressora" na previa e uma saida de EMERGENCIA: exige que exista um
 * documento aberto e que o operador tenha acabado de imprimir errado. Quem
 * monta o terminal antes do servico — ou quem trocou a termica da cozinha —
 * precisa de um lugar para OLHAR os pareamentos e desfaze-los sem imprimir
 * nada. Esse lugar e Configurações → Impressão, ao lado das chaves que dizem
 * QUAIS documentos a filial imprime.
 */
test("existe uma tela onde os vinculos sao vistos e desfeitos", async () => {
  const painel = await readFile(
    new URL("../components/settings/PrinterRoutesPanel.tsx", import.meta.url),
    "utf8",
  );
  assert.match(painel, /forgetPrinterRoute\(/, "o painel desfaz o vinculo");
  // Os tres papeis aparecem, pareados ou nao: um papel invisivel e um papel
  // que ninguem descobre que esta errado.
  assert.match(painel, /PRINTER_ROLES/);
  // O que acontece ao esquecer tem de estar ESCRITO, nao subentendido.
  assert.match(painel, /settings\.printers\.forgetHint/);
  assert.match(painel, /settings\.printers\.forget\b/);
  assert.match(painel, /settings\.printers\.unpaired/);
  // Duas termicas iguais: o painel diz que nao da para distinguir.
  assert.match(painel, /settings\.printers\.ambiguous/);

  const settingsCenter = await readFile(
    new URL("../components/settings/SettingsCenter.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    settingsCenter,
    /<PrinterRoutesPanel/,
    "o painel esta montado numa rota real das configuracoes",
  );
  assert.match(settingsCenter, /"print"/);

  // O namespace `settings` mora numa PARTE lazy do catalogo (`parts/*.settings`),
  // carregada junto com a rota de Configuracoes.
  for (const relativo of [
    "../i18n/locales/parts/pt-BR.settings.ts",
    "../i18n/locales/parts/en-US.settings.ts",
  ]) {
    const catalogo = await readFile(new URL(relativo, import.meta.url), "utf8");
    for (const chave of [
      "title",
      "description",
      "unpaired",
      "forget",
      "forgetHint",
      "ambiguous_other",
      "unsupported",
      "roleKitchen",
      "roleBar",
      "roleCashier",
    ]) {
      assert.match(
        catalogo,
        new RegExp(`\\n      ${chave}:`),
        `${relativo}: settings.printers.${chave}`,
      );
    }
  }
});

test("os tres papeis da casa sao os que o painel lista", () => {
  assert.deepEqual([...PRINTER_ROLES], ["kitchen", "bar", "cashier"]);
  assert.equal(
    formatPrinterIdentity({ usbVendorId: 0x04b8, usbProductId: 0x0202 }),
    "04b8:0202",
  );
  assert.equal(formatPrinterIdentity(undefined), null);
  assert.equal(formatPrinterIdentity({ usbVendorId: 1 }), null);
});
