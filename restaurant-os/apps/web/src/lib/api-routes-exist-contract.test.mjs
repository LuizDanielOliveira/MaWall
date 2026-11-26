import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/*
 * TODA CHAMADA DO CLIENTE PRECISA DE UMA ROTA QUE EXISTA.
 *
 * Em 17/08/2026 remover um item do rascunho respondia
 * "Cannot DELETE /api/orders/<id>/items/<id>" e o item ficava na comanda. A
 * causa nao era regra de negocio: `api.removeOrderItem` chamava
 * `DELETE /orders/:id/items/:itemId`, e o `orders.controller` nunca teve esse
 * verbo — so `PATCH :id/items/:itemId` e `PATCH :id/items/:itemId/cancel`.
 *
 * POR QUE NADA VIA. O cliente declara o metodo como STRING (`method: "DELETE"`)
 * e o servidor declara a rota por DECORATOR (`@Delete(...)`). Os dois lados
 * descrevem a mesma coisa em linguagens diferentes e nunca se encontram: o
 * TypeScript nao confere um contra o outro, e nenhum teste exercitava a
 * chamada. So quem clicasse no botao descobria — e foi assim que o dono
 * descobriu, em producao.
 *
 * Este contrato le os dois lados como TEXTO e cruza. Ele nao entende REST: so
 * afirma que, para cada caminho que o cliente escreve, existe um decorator
 * daquele verbo com caminho compativel.
 */

const raizServidor = fileURLToPath(
  new URL("../../../../services/api/src", import.meta.url),
);
const clienteUrl = new URL("./api.ts", import.meta.url);
/*
 * Clientes FORA de `api.ts` por causa do teto de bytes da entrada: as chamadas
 * deles entram na mesma varredura, para nenhuma rota morrer sem aviso.
 */
const clientesExtras = [
  new URL("./order-amend-client.ts", import.meta.url),
  // Tela de Tudo (07/11/2026): tirar com motivo e sair com o fundo de troco.
  new URL("../features/tudo/tudo-client.ts", import.meta.url),
  // Novo pedido (08/11/2026): as chamadas com chave fixa por rascunho.
  new URL("../features/novo-pedido/api/novo-pedido-client.ts", import.meta.url),
  // Pronto pelo tempo (15/11/2026): a hora do servidor e o modo da filial que
  // a tela da cozinha le.
  new URL("../kds/kds-api.ts", import.meta.url),
  // Cardapio novo (19/11/2026): o lote de produtos (pausar, voltar, tirar).
  new URL("../features/cardapio/api/cardapio-client.ts", import.meta.url),
];

/** Todos os `@Get/@Post/@Patch/@Put/@Delete` de todos os controllers. */
async function rotasDoServidor(dir) {
  const rotas = [];
  for (const entrada of await readdir(dir, { withFileTypes: true })) {
    const alvo = join(dir, entrada.name);
    if (entrada.isDirectory()) {
      rotas.push(...(await rotasDoServidor(alvo)));
      continue;
    }
    if (!entrada.name.endsWith(".controller.ts")) continue;
    const fonte = await readFile(alvo, "utf8");

    /*
     * Um arquivo pode declarar VARIOS controllers — `procurement.controller.ts`
     * tem `suppliers` e `purchase-orders`. Cada rota pertence ao `@Controller`
     * mais proximo ACIMA dela; pegar o primeiro do arquivo inventava caminhos
     * que ninguem escreveu, e o contrato acusava rota boa.
     */
    const bases = [
      ...fonte.matchAll(/@Controller\(\s*['"`]([^'"`]*)['"`]/g),
    ].map((achado) => ({ indice: achado.index ?? 0, base: achado[1] }));
    const baseDe = (indice) => {
      let atual = "";
      for (const candidata of bases) {
        if (candidata.indice > indice) break;
        atual = candidata.base;
      }
      return atual;
    };

    for (const achado of fonte.matchAll(
      /@(Get|Post|Patch|Put|Delete)\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/g,
    )) {
      const verbo = achado[1].toUpperCase();
      const caminho = [baseDe(achado.index ?? 0), achado[2] ?? ""]
        .filter(Boolean)
        .join("/");
      rotas.push({ verbo, caminho });
    }
  }
  return rotas;
}

/**
 * Reduz um caminho ao ESQUELETO: todo segmento dinamico — `${x}` no cliente,
 * `:x` no servidor — vira `*`. E o unico jeito de comparar
 * `/orders/${orderId}/items/${itemId}` com `orders/:id/items/:itemId`.
 *
 * A substituicao e por SEGMENTO, e nao por texto: uma interpolacao pode conter
 * ternario com aspas e barras (`${ativo ? "a/b" : "c"}`), e trocar so o
 * `${...}` deixaria o resto do segmento para tras.
 */
function esqueleto(caminho) {
  return caminho
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .map((segmento) => (/\$\{|^:/.test(segmento) ? "*" : segmento))
    .join("/");
}

/** Extrai o caminho e o verbo de cada `apiFetch`, respeitando aninhamento. */
function chamadasDoCliente(fonte) {
  const chamadas = [];
  const abertura = /apiFetch<[^>]*>\(\s*`/g;
  let achado;
  while ((achado = abertura.exec(fonte)) !== null) {
    // 1) O caminho: do backtick de abertura ate o de fechamento, pulando
    //    interpolacoes (que podem conter backticks aninhados nao, mas podem
    //    conter chaves).
    let i = achado.index + achado[0].length;
    let caminho = "";
    let profundidade = 0;
    while (i < fonte.length) {
      const c = fonte[i];
      if (c === "$" && fonte[i + 1] === "{") profundidade += 1;
      else if (c === "}" && profundidade > 0) profundidade -= 1;
      else if (c === "`" && profundidade === 0) break;
      caminho += c;
      i += 1;
    }

    /*
     * 2) O verbo, procurado SO dentro do objeto de opcoes desta chamada.
     *
     * Uma janela de tamanho fixo nao serve: `/cash-registers/${id}` e um GET
     * (so passa `{ token }`), e uma janela de 400 caracteres alcancava o
     * `method: "POST"` da FUNCAO SEGUINTE — o contrato acusava rota boa e
     * perdia a confianca. O objeto termina onde as chaves fecham, e e ate la
     * que vale procurar.
     */
    const inicioOpcoes = fonte.indexOf("{", i);
    let janela = "";
    if (inicioOpcoes !== -1 && inicioOpcoes - i < 20) {
      let j = inicioOpcoes + 1;
      let chaves = 1;
      while (j < fonte.length && chaves > 0) {
        if (fonte[j] === "{") chaves += 1;
        else if (fonte[j] === "}") chaves -= 1;
        if (chaves > 0) janela += fonte[j];
        j += 1;
      }
    }
    const verbo =
      /method:\s*"(GET|POST|PATCH|PUT|DELETE)"/.exec(janela)?.[1] ?? "GET";
    chamadas.push({ caminho, verbo });
  }
  return chamadas;
}

test("every apiFetch call targets a route the server actually declares", async () => {
  const cliente = [
    await readFile(clienteUrl, "utf8"),
    ...(await Promise.all(clientesExtras.map((url) => readFile(url, "utf8")))),
  ].join(String.fromCharCode(10));
  const rotas = new Set(
    (await rotasDoServidor(raizServidor)).map(
      (rota) => `${rota.verbo} ${esqueleto(rota.caminho)}`,
    ),
  );

  // Guardas anti-teste-vazio: se uma das varreduras quebrar, ela devolve
  // pouco e o contrato passaria por nao ter o que comparar.
  assert.ok(
    rotas.size > 150,
    `a varredura do servidor achou so ${rotas.size} rotas — provavelmente quebrou`,
  );

  const chamadas = chamadasDoCliente(cliente);
  assert.ok(
    chamadas.length > 150,
    `a varredura do cliente achou so ${chamadas.length} chamadas — provavelmente quebrou`,
  );

  /*
   * DUAS CHAMADAS NAO SAO ANALISAVEIS ESTATICAMENTE, E ESTAO AQUI COM O MOTIVO.
   *
   * Nao sao excecoes de conveniencia: em nenhuma delas o texto do cliente
   * chega a descrever um caminho completo, entao nao ha o que cruzar.
   *
   * - `GET /documents/${path}/escpos`: `path` e montado em runtime e CONTEM
   *   barras (`kitchen-ticket/<id>`, `bills/<id>/pre-bill`). Um segmento que
   *   vira varios so se resolve executando.
   * - `PATCH /users/${id}/${active ? "activate" : "deactivate"}`: o ultimo
   *   segmento e um ternario. As DUAS rotas existem no servidor
   *   (`@Patch(':id/activate')` e `@Patch(':id/deactivate')`) — conferido a
   *   mao em 17/08/2026.
   *
   * Tudo o mais que aparecer aqui e defeito. Foi assim que
   * `DELETE /orders/:id/items/:itemId` apareceu, e mais tres rotas mortas
   * (`tables/:id/status-history`, `floor-maps/:id/activate`,
   * `floor-objects/:id`) que sairam do cliente por nao existirem no servidor.
   */
  const inanalisaveis = new Set(["GET documents/*/escpos", "PATCH users/*/*"]);
  // `kind` is the closed ProductionPrintDocument union. Check every concrete
  // destination for every dispatch action instead of skipping the dynamic path.
  const dispatchAlternatives = new Map(
    ["claim", "result", "reprint", "confirm"].map((action) => [
      `POST documents/*/*/dispatch/${action}`,
      ["kitchen-ticket", "bar-ticket", "order-receipt"].map(
        (kind) => `POST documents/${kind}/*/dispatch/${action}`,
      ),
    ]),
  );

  const orfas = new Set();
  for (const chamada of chamadas) {
    const semQuery = chamada.caminho.split("?")[0];
    const chave = `${chamada.verbo} ${esqueleto(semQuery)}`;
    if (inanalisaveis.has(chave)) continue;
    const alternatives = dispatchAlternatives.get(chave);
    if (alternatives) {
      for (const route of alternatives) if (!rotas.has(route)) orfas.add(route);
      continue;
    }
    if (!rotas.has(chave)) orfas.add(chave);
  }

  assert.deepEqual(
    [...orfas].sort(),
    [],
    `o cliente chama rotas que o servidor nao declara:\n  ${[...orfas].sort().join("\n  ")}`,
  );
});

/*
 * OS CLIENTES SOB DEMANDA DA CENTRAL (Entregas V3 4.8). O recibo (6.3), o
 * replanejamento (5.6) e as ocorrencias (4.8) chamam o servidor por modulos
 * que viajam so com o chunk que os usa — fora de `api.ts`, e portanto fora
 * da varredura acima. O mesmo cruzamento vale para eles.
 */
test("os clientes sob demanda da Central tambem so chamam rotas que o servidor declara", async () => {
  const rotas = new Set(
    (await rotasDoServidor(raizServidor)).map(
      (rota) => `${rota.verbo} ${esqueleto(rota.caminho)}`,
    ),
  );
  const clientes = [
    "./bill-receipt-api.ts",
    "./card-machine-api.ts",
    "../components/delivery/incident-api.ts",
    "../components/delivery/run-replan-api.ts",
    "../components/delivery/run-receipt/run-receipt-api.ts",
    // "Renovar todas desta conta": so o console da plataforma chama a rota.
    "../components/platform/PlatformTenantIfoodOrdersPanel.tsx",
    // A Loja publica: inclui fechar e reabrir o iFood da marca.
    "./storefront-admin-api.ts",
  ];
  /*
   * UMA CHAMADA NAO E ANALISAVEL, com o motivo: o recibo le `${base(source)}
   * /:runId/receipt`, e `base` e `/delivery/runs` (a doca) ou
   * `/delivery/finance/runs` (o caixa). As duas rotas existem
   * (`@Get('runs/:runId/receipt')` e `@Get('finance/runs/:runId/receipt')`
   * em `delivery.controller.ts`) — e sao conferidas aqui pelo esqueleto.
   */
  const inanalisaveis = new Map([
    [
      "GET */*/receipt",
      ["GET delivery/runs/*/receipt", "GET delivery/finance/runs/*/receipt"],
    ],
  ]);
  const orfas = new Set();
  let total = 0;
  for (const caminho of clientes) {
    const fonte = await readFile(new URL(caminho, import.meta.url), "utf8");
    const chamadas = chamadasDoCliente(fonte);
    assert.ok(chamadas.length > 0, `${caminho}: nenhuma chamada achada`);
    total += chamadas.length;
    for (const chamada of chamadas) {
      const chave = `${chamada.verbo} ${esqueleto(chamada.caminho.split("?")[0])}`;
      const alternativas = inanalisaveis.get(chave);
      if (alternativas) {
        for (const rota of alternativas)
          if (!rotas.has(rota)) orfas.add(`${caminho}: ${rota}`);
        continue;
      }
      if (!rotas.has(chave)) orfas.add(`${caminho}: ${chave}`);
    }
  }
  // As cinco rotas das ocorrencias (lista, detalhe, ciencia, instrucao e
  // resolucao) e a correcao do destino (4.6) estao entre elas.
  assert.ok(total >= 6, `so ${total} chamadas nos clientes sob demanda`);
  assert.deepEqual([...orfas].sort(), []);
});

/*
 * FECHAR E REABRIR O IFOOD DA MARCA: o painel chama rotas proprias, depois do
 * PATCH. Nomeadas para que sumir uma do cliente (e nao so do servidor) reprove:
 * sem a chamada, a marca desliga e o iFood dela continua vendendo, sem erro.
 */
test("fechar e reabrir o iFood da marca chamam rotas que o servidor declara", async () => {
  const rotas = new Set(
    (await rotasDoServidor(raizServidor)).map(
      (rota) => `${rota.verbo} ${esqueleto(rota.caminho)}`,
    ),
  );
  const chamadas = new Set(
    chamadasDoCliente(
      await readFile(
        new URL("./storefront-admin-api.ts", import.meta.url),
        "utf8",
      ),
    ).map(
      (chamada) =>
        `${chamada.verbo} ${esqueleto(chamada.caminho.split("?")[0])}`,
    ),
  );
  for (const rota of [
    "PATCH v1/storefront/brands/*",
    "POST v1/storefront/brands/*/partner-stores/close",
    "POST v1/storefront/brands/*/partner-stores/reopen",
    "GET v1/storefront/brands/*/separation",
    "POST v1/storefront/brands/*/separation",
    "POST v1/storefront/brands/*/pause",
    "GET v1/storefront/stores/overview",
    "GET v1/storefront/stores/reviews-summary",
    "GET v1/storefront/stores/finance-summary",
    "POST v1/storefront/stores/pause",
  ]) {
    assert.ok(rotas.has(rota), `o servidor nao declara ${rota}`);
    assert.ok(chamadas.has(rota), `o cliente nao chama ${rota}`);
  }
});

/*
 * A CAIXA DE ENTRADA DA POINT MINI (PK-30): as cinco rotas que a tela chama
 * existem no servidor com o verbo certo. O cruzamento geral acima ja pegaria
 * uma rota morta; este caso nomeia as cinco para que sumir uma do cliente
 * (e nao so do servidor) tambem reprove.
 */
test("a caixa de entrada da Point Mini chama rotas que o servidor declara", async () => {
  const rotas = new Set(
    (await rotasDoServidor(raizServidor)).map(
      (rota) => `${rota.verbo} ${esqueleto(rota.caminho)}`,
    ),
  );
  // As chamadas da Mini moram em `card-machine-api.ts` (chunk da tela de
  // pagamento, fora do fecho estatico do painel).
  const chamadas = new Set(
    chamadasDoCliente(
      await readFile(new URL("./card-machine-api.ts", import.meta.url), "utf8"),
    ).map(
      (chamada) =>
        `${chamada.verbo} ${esqueleto(chamada.caminho.split("?")[0])}`,
    ),
  );
  for (const rota of [
    "GET payments/card-machine/inbox",
    "POST payments/card-machine/inbox/*/attach",
    "POST payments/card-machine/inbox/*/dismiss",
    "POST payments/card-machine/inbox/*/restore",
    "POST payments/card-machine/inbox/*/stop-auto",
  ]) {
    assert.ok(rotas.has(rota), `o servidor nao declara ${rota}`);
    assert.ok(chamadas.has(rota), `o cliente nao chama ${rota}`);
  }
});

/*
 * O CADASTRO FISCAL (nota fiscal, passo F1): o cliente sob demanda da aba
 * "Nota fiscal" e do painel fiscal do produto mora fora de `api.ts`
 * (`fiscal-api.ts`, chunk lazy), e portanto fora da varredura geral. Cada
 * chamada dele cruza com o decorator do servidor, e as onze rotas sao
 * nomeadas: sumir uma do cliente (e nao so do servidor) tambem reprova.
 */
test("o cadastro fiscal so chama rotas que o servidor declara", async () => {
  const rotas = new Set(
    (await rotasDoServidor(raizServidor)).map(
      (rota) => `${rota.verbo} ${esqueleto(rota.caminho)}`,
    ),
  );
  const fonte = await readFile(new URL("./fiscal-api.ts", import.meta.url), "utf8");
  const chamadas = chamadasDoCliente(fonte).map(
    (chamada) => `${chamada.verbo} ${esqueleto(chamada.caminho.split("?")[0])}`,
  );
  const orfas = chamadas.filter((chave) => !rotas.has(chave));
  assert.deepEqual(orfas, [], `rotas fiscais que o servidor nao declara: ${orfas.join(", ")}`);
  for (const rota of [
    "GET fiscal/profile",
    "PUT fiscal/profile",
    "GET fiscal/postal-codes/*",
    "GET fiscal/readiness",
    "GET fiscal/codes",
    "GET fiscal/products/*/codes",
    "PUT fiscal/categories/*/codes",
    "PUT fiscal/products/*/codes",
    "DELETE fiscal/products/*/codes",
    "POST fiscal/codes/import/preview",
    "POST fiscal/codes/import",
  ]) {
    assert.ok(rotas.has(rota), `o servidor nao declara ${rota}`);
    assert.ok(chamadas.includes(rota), `o cliente fiscal nao chama ${rota}`);
  }
});

/*
 * O MODO DO PRONTO NA TELA DA COZINHA (pronto pelo tempo, 15/11/2026): o KDS
 * le a hora do servidor e o modo da filial por `kds-api.ts`, fora de `api.ts`.
 * Nomeada para que sumir a chamada do cliente (e nao so a rota do servidor)
 * tambem reprove: sem ela, a faixa "Ja deu o tempo" nunca aparece, sem erro.
 */
test("a tela da cozinha le o modo do pronto por uma rota que o servidor declara", async () => {
  const rotas = new Set(
    (await rotasDoServidor(raizServidor)).map(
      (rota) => `${rota.verbo} ${esqueleto(rota.caminho)}`,
    ),
  );
  const chamadas = chamadasDoCliente(
    await readFile(new URL("../kds/kds-api.ts", import.meta.url), "utf8"),
  ).map(
    (chamada) => `${chamada.verbo} ${esqueleto(chamada.caminho.split("?")[0])}`,
  );
  assert.ok(rotas.has("GET kitchen/ready-clock"), "o servidor nao declara GET kitchen/ready-clock");
  assert.ok(chamadas.includes("GET kitchen/ready-clock"), "o KDS nao chama GET kitchen/ready-clock");
});

test("Sinapse streaming, memory and document readers target declared routes", async () => {
  const routes = new Set(
    (await rotasDoServidor(raizServidor)).map(
      (route) => `${route.verbo} ${esqueleto(route.caminho)}`,
    ),
  );
  for (const route of [
    "POST assistant/chat/stream",
    "GET assistant/memory",
    "POST assistant/memory",
    "DELETE assistant/memory/*",
    "GET assistant/chat/conversations/*/summary",
    "GET assistant/chat/conversations/*/attachments/*",
  ])
    assert.ok(routes.has(route), `missing Sinapse route: ${route}`);
});
