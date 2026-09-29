#!/usr/bin/env node
/**
 * CAPTURAS DO PORTAL DO ENTREGADOR (V3, 27/09/2026).
 *
 * O build de producao do portal (`apps/menu/dist/courier.html`), servido por
 * um servidor estatico deste script na mesma origem de um duble da API
 * publica (`/api/public/v1/run/<token>`), num Chromium headless real com
 * metricas de celular. Cada caso e uma variacao DECLARADA da fixture do
 * repositorio (`apps/menu/src/courier/fixtures/run.json`, dados sinteticos):
 * o duble responde a leitura e, quando o caso pede, os comandos. Os estados
 * que dependem de um gesto (o envio que falha) sao alcancados por clique.
 *
 * Desde a 4.7/6.6 (28/09/2026) um caso tambem pode responder as leituras com
 * sufixo (`get(sufixo)`: o recibo da corrida e "Suas corridas"), abrir numa
 * aba (`hash`) e nomear o bloco que mostra (`focus`, lido para o indice).
 *
 * Saida: `<out>/<nn>-<caso>-<tema>-<largura>.jpg` e `indice.md`.
 * Flags: --only=a,b --out=<dir> (padrao: evidencias da V3, pasta `portal-antes`).
 *
 * O QUE NAO PROVA: aparelho real, teclado virtual, GPS, Maps/Waze, rede
 * oscilando de verdade nem o servidor real (o duble nao muda depois de um
 * comando, salvo onde o caso diz).
 */
import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import {
  basename,
  extname,
  isAbsolute,
  join,
  normalize,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import {
  clickSelector,
  delay,
  evaluate,
  launchChromium,
  resolveChromium,
  stopBrowser,
  requireCount as waitCount,
  waitForDocument,
  withTimeout,
} from "./bench-delivery-dock.mjs";
import {
  CdpClient,
  availablePort,
  captureOutput,
  waitForBrowserJson,
} from "./check-web-browser-quality.mjs";
import {
  environmentInfo,
  environmentLines,
  parseFlags,
  parseList,
} from "./lib/bench-report.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DIST = resolve(root, "apps/menu/dist");
const FIXTURE = resolve(root, "apps/menu/src/courier/fixtures/run.json");
const DEFAULT_OUT =
  "docs/reviews/entregas-v3-2026-09-27/evidencias/portal-antes";
const PHONE = { width: 390, height: 844, scale: 2 };
// A primeira dobra que o V3-UX01 cobra: 360x800.
const SMALL = { width: 360, height: 800, scale: 2 };
// O celular mais estreito que o V3-UX10 cobra: 320 px (iPhone SE de 1a geracao).
const NARROW = { width: 320, height: 640, scale: 2 };
/**
 * O REFINAMENTO DO INCREMENTO 7 (28/09/2026): `--widths=320,360,390` troca as
 * larguras de cada caso por estas, `--themes=light,dark` roda os dois temas em
 * toda largura, e `--text=1,1.3` repete cada captura com o texto do aparelho
 * ampliado (o tamanho padrao da fonte do navegador, `Page.setFontSizes`: o
 * portal mede tudo em rem, entao e o mesmo efeito do ajuste de fonte do
 * celular).
 */
const VIEWPORTS = {
  320: NARROW,
  360: SMALL,
  390: PHONE,
  430: { width: 430, height: 932, scale: 2 },
  landscape: { width: 844, height: 390, scale: 2 },
};

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

/** Token sintetico por caso: mesmo formato que o portal aceita (16+). */
const tokenOf = (id) =>
  `captura_${id}`.replace(/[^A-Za-z0-9_-]/g, "_").padEnd(16, "0");

const stop = (view, id) =>
  view.run.stops.find((item) => item.deliveryId === id);

/**
 * Os casos. `view(base)` devolve a leitura que o duble responde (ou `null`
 * para 404, o link vencido); `post` responde os comandos; `run` e o gesto.
 */
const CASES = [
  {
    id: "ajustes-v4",
    title: "Ajustes: navegação, posição consentida e contato com a loja",
    view: v3,
    hash: "#posicao",
    focus: '[data-key="main:posicao"]',
  },
  {
    id: "codigo-v4",
    title:
      "Código e declaração na mesma tarefa: R$70, nota de R$100 e R$30 de troco",
    view: (base) => {
      atTheDoor(v3(base));
      const current = stop(base, "del-1042");
      current.requiresCode = true;
      current.payment.totalCents = 7000;
      current.payment.changeForCents = 10000;
      current.payment.method = "CASH_ON_DELIVERY";
      current.payment.state = "DUE";
      current.payment.expected = "CASH_ON_DELIVERY";
      current.payment.allowedMethods = [
        "CASH",
        "DEBIT_MACHINE",
        "PIX_EXTERNAL",
      ];
      current.payment.proven = { paidCents: 0, online: "NONE" };
      current.payment.declaration = null;
      current.payment.dueCents = 7000;
      current.payment.basis = {
        dueCents: 7000,
        state: "DUE",
        declarationRevision: null,
      };
      return base;
    },
    focus: '[data-stop="del-1042"]',
  },
  {
    id: "retorno-v4-localizado",
    title: "Retorno à filial com endereço e navegação, após todas as entregas",
    view: (base) => {
      v3(base);
      base.branch.address = "Rua dos Pinheiros, 870 · Pinheiros";
      base.branch.lat = -23.5664;
      base.branch.lng = -46.6853;
      for (const item of base.run.stops) {
        item.arrivedAt ??= base.serverNow;
        item.courierReportedDeliveredAt ??= base.serverNow;
        item.canArrive = false;
        item.canDeliver = false;
      }
      base.run.canReturn = true;
      base.run.returnDueAt = new Date(
        Date.parse(base.serverNow) + 12 * 60_000,
      ).toISOString();
      return base;
    },
  },
  {
    id: "em-rota",
    title:
      "Corrida com tres paradas: uma relatada, a atual em dinheiro, a seguinte com codigo",
    view: (base) => base,
    widths: [PHONE, SMALL],
  },
  {
    id: "na-porta",
    title: "Cheguei registrado na parada atual (dinheiro com troco)",
    view: (base) => {
      stop(base, "del-1042").arrivedAt = base.serverNow;
      stop(base, "del-1042").canArrive = false;
      return base;
    },
  },
  {
    id: "codigo",
    title:
      "Parada que exige o codigo do cliente e declaracao de cartao na porta",
    view: (base) => {
      const current = stop(base, "del-1042");
      current.courierReportedDeliveredAt = base.serverNow;
      current.canArrive = false;
      current.canDeliver = false;
      const next = stop(base, "del-1045");
      next.arrivedAt = base.serverNow;
      next.canDeliver = true;
      return base;
    },
    widths: [PHONE, SMALL],
  },
  {
    id: "retorno",
    title: "Todas as paradas relatadas: voltar para a loja",
    view: (base) => {
      for (const item of base.run.stops) {
        item.arrivedAt ??= base.serverNow;
        item.courierReportedDeliveredAt ??= base.serverNow;
        item.canArrive = false;
        item.canDeliver = false;
      }
      base.run.canReturn = true;
      base.run.returnDueAt = new Date(
        Date.parse(base.serverNow) + 12 * 60_000,
      ).toISOString();
      return base;
    },
  },
  {
    id: "sem-corrida",
    title: "Entregador sem corrida no momento",
    view: (base) => {
      base.run.stops = [];
      base.run.canReturn = false;
      base.run.returnDueAt = null;
      return base;
    },
  },
  {
    id: "link-vencido",
    title: "Link vencido ou revogado (404 uniforme)",
    view: () => null,
  },
  {
    id: "servidor-fora",
    title: "Entreguei enviado e o servidor respondeu 503",
    view: atTheDoor,
    post: { status: 503 },
    run: tapDelivered,
  },
  {
    id: "envio-caiu",
    // Ate a 3.3 o portal afirmava "Nao foi registrado" aqui, sem saber; a
    // captura `portal-antes/17-envio-caiu` guarda essa tela.
    title:
      "Entreguei enviado e a conexao caiu sem resposta: o desfecho e incerto e o cartao oferece conferir o envio (V3-CMD01)",
    view: atTheDoor,
    post: { drop: true },
    run: tapDelivered,
  },
  // A ROTA ATUALIZADA PELA LOJA (Entregas V3 5.7), capturada no 5.8.
  {
    id: "rota-atualizada",
    title:
      "Rota atualizada pela loja: o banner, a parada cancelada com a sacola a bordo e 'Entendi' (5.7)",
    view: routeUpdated,
    widths: [PHONE, SMALL],
  },
  {
    id: "parada-cancelada",
    title:
      "Parada cancelada na rua ANTES de a loja replanejar: 'nao va ate la', sem banner de rota nem 'Entendi'",
    view: (base) => {
      base.run.id = CAPTURE_RUN;
      base.run.removedStops = [removedStop()];
      return base;
    },
  },
  {
    id: "reserva-proxima-saida",
    title:
      "Proxima saida ja atribuida (3.4): o bloco da reserva, fora da corrida atual",
    view: (base) => {
      base.reservation = {
        stops: [
          {
            deliveryId: "del-1050",
            code: "#D-1050",
            neighborhood: "Pinheiros",
            items: [
              { name: "Pizza grande", quantity: 1 },
              { name: "Refrigerante 2 L", quantity: 2 },
            ],
          },
        ],
      };
      return base;
    },
    // O bloco vem depois das paradas: a captura rola ate ele.
    run: async (page) => {
      await evaluate(
        page,
        `document.querySelector('[data-key="rsv"]')?.scrollIntoView({ block: "center" })`,
      );
      await delay(400);
    },
  },
  /*
   * ENTREGAS V3 4.7, 6.6 E 6.7 (28/09/2026): as telas do portal que leem as
   * ocorrencias (4.5), a correcao da declaracao (4.3), o recibo da corrida
   * (6.6) e o ganho pela entrega (6.7). A leitura e de uma API 4.5+
   * (`v3()`); o recibo e "Suas corridas" respondem pelo `get` do caso.
   */
  {
    id: "ocorrencia-relato",
    title:
      "4.7 / V3-INC01: 'Tive um problema' aberto na parada atual — motivo escolhido e observacao digitada, antes do envio",
    view: v3,
    focus: '[data-stop="del-1042"]',
    run: async (page) => {
      await clickSelector(
        page,
        'details[data-detail="inc:del-1042"] > summary',
      );
      await delay(300);
      await clickSelector(
        page,
        '[data-action="inc"][data-id="del-1042"][data-method="kind:CUSTOMER_ABSENT"]',
      );
      await delay(300);
      await typeInto(
        page,
        'input[data-action="inc-note"][data-id="del-1042"]',
        "Interfone não atende",
      );
      await scrollTo(page, 'details[data-detail="inc:del-1042"]', "start");
    },
    widths: [PHONE, SMALL],
  },
  {
    id: "ocorrencia-instrucao",
    title:
      "4.7 / V3-INC04: o acompanhamento no cartao (em analise pela loja) e a instrucao da loja com 'Entendi'",
    view: (base) => {
      v3(base);
      stop(base, "del-1042").incidents = [
        incident({
          status: "IN_REVIEW",
          stage: "SEEN",
          notifiedAt: minutesAgo(base, 4),
          seenAt: minutesAgo(base, 3),
          instruction: {
            text: "Toque o interfone 2 e aguarde na portaria",
            seq: 1,
            at: minutesAgo(base, 1),
            acked: false,
            ackedAt: null,
          },
        }),
      ];
      return base;
    },
    focus: '[data-stop="del-1042"]',
    run: (page) => scrollTo(page, '[data-stop="del-1042"]', "start"),
    widths: [PHONE, SMALL],
  },
  {
    id: "ocorrencia-incerta",
    title:
      "4.7 / V3-INC05: o relato enviado e a conexao caiu — incerto no cartao, painel travado no que foi enviado, 'Conferir envio'",
    view: v3,
    post: { drop: true },
    focus: '[data-stop="del-1042"]',
    run: async (page) => {
      await clickSelector(
        page,
        'details[data-detail="inc:del-1042"] > summary',
      );
      await delay(300);
      await clickSelector(
        page,
        '[data-action="inc"][data-id="del-1042"][data-method="kind:WRONG_ADDRESS"]',
      );
      await delay(300);
      await clickSelector(page, '[data-action="report"][data-id="del-1042"]');
      await delay(2_500);
      await scrollTo(page, 'details[data-detail="inc:del-1042"]', "center");
    },
  },
  {
    id: "corrida-problema",
    title:
      "4.7 / V3-INC01: 'Tive um problema na corrida' (nivel corrida, sem parada) aberto no resumo da rota",
    view: v3,
    focus: 'details[data-detail="inc:run"]',
    run: async (page) => {
      await clickSelector(page, 'details[data-detail="inc:run"] > summary');
      await delay(300);
      await clickSelector(
        page,
        '[data-action="inc"][data-id="run"][data-method="kind:COURIER_UNABLE"]',
      );
      await delay(300);
      await scrollTo(page, 'details[data-detail="inc:run"]', "center");
    },
  },
  {
    id: "volta-mercadoria",
    title:
      "4.7 / V3-INC03 + 6.6 / V3-FIN06: a volta autorizada vira 'Voltar com a mercadoria'; o cartao da volta lista a mercadoria e o dinheiro da loja pelo recibo do servidor",
    view: (base) => {
      v3(base);
      const back = stop(base, "del-1042");
      back.returningGoods = true;
      back.attemptEndedAt = minutesAgo(base, 2);
      back.canArrive = false;
      back.incidents = [
        incident({
          status: "RESOLVED",
          stage: "RESOLVED",
          resolution: { code: "RETURN_TO_STORE", at: minutesAgo(base, 2) },
          goodsCustody: "WITH_COURIER",
        }),
      ];
      const last = stop(base, "del-1045");
      last.courierReportedDeliveredAt = minutesAgo(base, 1);
      last.canDeliver = false;
      base.run.canReturn = true;
      base.run.returnDueAt = new Date(
        Date.parse(base.serverNow) + 12 * 60_000,
      ).toISOString();
      base.run.goodsToReturn = [
        {
          deliveryId: "del-1042",
          code: "#D-1042",
          reason: "RETURN_AUTHORIZED",
          incidentId: "inc-1",
        },
      ];
      return base;
    },
    get: (suffix) =>
      suffix === `/runs/${V3_RUN}/receipt`
        ? courierReceipt({
            custody: {
              expectedCashCents: 3_000,
              cashSalesCents: 0,
              changeFundCents: 3_000,
            },
          })
        : null,
    focus: ".crun-ret",
    run: (page) => scrollTo(page, ".crun-ret", "start"),
    widths: [PHONE, SMALL],
  },
  {
    id: "correcao-declaracao",
    title:
      "4.7 / D2: a parada relatada diz o que foi informado; 'Corrigir pagamento' aberto com Pix escolhido",
    view: declaredStop,
    focus: '[data-stop="del-1041"]',
    run: async (page) => {
      await clickSelector(
        page,
        'details[data-detail="fix:del-1041"] > summary',
      );
      await delay(300);
      // O Pix mora em "Pagou de outra forma": abre antes de escolher.
      await clickSelector(
        page,
        'details[data-detail="pay:del-1041"] > summary',
      );
      await delay(300);
      await clickSelector(
        page,
        '[data-action="pay"][data-id="del-1041"][data-method="method:PIX_EXTERNAL"]',
      );
      await delay(300);
      await scrollTo(page, '[data-stop="del-1041"]', "start");
    },
    widths: [PHONE, SMALL],
  },
  {
    id: "acerto-pendente",
    title:
      "4.7 / V3-INC07 + 6.6 / V3-FIN05-06: recolhida com acerto pendente — retorno confirmado, o que a conta deve e o dinheiro contado pela loja, sem 'encerrada' nem 'pago'",
    view: (base) => {
      v3(base);
      // Sem saida na tela o servidor nao manda o id da corrida (`runIdentityView`).
      base.run.id = null;
      base.run.stops = [];
      base.run.canReturn = false;
      base.run.returnedAt = minutesAgo(base, 6);
      base.run.settlement = {
        runId: V3_RUN,
        collectedAt: minutesAgo(base, 6),
        reason: "STOP_NOT_RECEIVED",
        pending: [
          {
            deliveryId: "del-1042",
            code: "#D-1042",
            kind: "PAYMENT_NOT_RECEIVED",
            incidentId: "inc-7",
            openCents: 8_490,
          },
        ],
      };
      return base;
    },
    get: (suffix) =>
      suffix === `/runs/${V3_RUN}/receipt`
        ? courierReceipt({
            financial: "PENDING_NOT_RECEIVED",
            source: "REVISION",
            custody: {
              expectedCashCents: 3_000,
              cashSalesCents: 0,
              changeFundCents: 3_000,
              count: { countedCashCents: 2_000, differenceCents: -1_000 },
            },
            notReceived: [{ stopCode: "#D-1042", remainingCents: 8_490 }],
          })
        : null,
    focus: '[data-key="stl"]',
    run: (page) => scrollTo(page, '[data-key="stl"]', "start"),
    widths: [PHONE, SMALL],
  },
  {
    id: "hoje-ganhos",
    title:
      "6.7 / V3-FIN07: 'Hoje' conta a entrega feita — a linha ainda sem volta diz 'estimado', a legenda conta as estimadas, a relatada espera so o acerto",
    view: (base) => {
      v3(base);
      base.today = {
        delivered: 3,
        reported: 1,
        estimated: 1,
        km: 10.5,
        pay: {
          model: "FIXED_PER_DELIVERY",
          estado: "completo",
          cents: 2_100,
          calculadas: 3,
          pendentes: 0,
          motivos: [],
        },
      };
      base.history = [
        historyRow(base, "#D-1041", 2.1, "ESTIMATED", 7),
        historyRow(base, "#D-1038", 4.2, "CALCULATED", 40),
        historyRow(base, "#D-1035", 3.6, "CALCULATED", 75),
      ];
      return base;
    },
    hash: "#hoje",
    focus: ".crun-stats",
    widths: [PHONE, SMALL],
  },
  {
    id: "corridas-recibo",
    title:
      "6.6 / V3-FIN06 + 6.7 / V3-FIN07: 'Suas corridas' aberta, o detalhe de uma corrida — dinheiro da loja e ganho dele em blocos separados, falta e ganho lado a lado",
    view: v3,
    hash: "#hoje",
    get: (suffix) => {
      if (suffix === "/runs")
        return {
          items: [
            {
              runId: V3_RUN,
              code: "9B8A71",
              dispatchedAt: "2026-09-18T22:30:00.000Z",
              financialState: "PENDING_NOT_RECEIVED",
            },
            {
              runId: "run-captura-anterior",
              code: "4C2E10",
              dispatchedAt: "2026-09-17T21:10:00.000Z",
              financialState: "SETTLED",
            },
          ],
          nextCursor: "cursor-2",
        };
      if (suffix === `/runs/${V3_RUN}/receipt`)
        return courierReceipt({
          financial: "PENDING_NOT_RECEIVED",
          source: "REVISION",
          custody: {
            expectedCashCents: 11_490,
            cashSalesCents: 8_490,
            changeFundCents: 3_000,
            count: { countedCashCents: 10_490, differenceCents: -1_000 },
          },
          earn: { state: "CALCULATED", cents: 1_200 },
        });
      return null;
    },
    focus: '[data-key="runs"]',
    run: async (page) => {
      await scrollTo(page, '[data-key="runs"]', "start");
      await clickSelector(page, '[data-action="runs"]');
      await delay(800);
      await clickSelector(page, `[data-action="run"][data-id="${V3_RUN}"]`);
      await delay(800);
      await scrollTo(page, '[data-key="runs"]', "start");
    },
    widths: [PHONE, SMALL],
  },
  /*
   * O REFINAMENTO DO INCREMENTO 7 (28/09/2026): textos longos (V3-UX02), a
   * correcao do destino pela loja no cartao (V3-INC02) e a conclusao de A com
   * movimento LIGADO (V3-UX05), com B na vez logo depois da resposta.
   */
  {
    id: "primeira-dobra-v3",
    title:
      "V3-UX01: a primeira dobra com a API de hoje (4.5+: porta v2 e 'Tive um problema'), parada a caminho",
    view: v3,
    widths: [SMALL],
  },
  {
    id: "na-porta-v3",
    title:
      "V3-UX01: a primeira dobra com a API de hoje, depois do 'Cheguei' — o bloco de pagamento e o 'Concluir'",
    view: (base) => atTheDoor(v3(base)),
    widths: [SMALL],
  },
  {
    id: "textos-longos",
    title:
      "V3-UX02: nome, endereco, bairro e recado longos na parada atual; nome longo na relatada",
    view: longTexts,
    focus: '[data-stop="del-1042"]',
    widths: [PHONE, SMALL],
  },
  {
    id: "endereco-corrigido",
    title:
      "V3-INC02: a loja corrigiu o endereco da parada atual pela ocorrencia — o cartao diz, junto do endereco novo",
    view: (base) => {
      v3(base);
      const current = stop(base, "del-1042");
      current.address = "Rua Corrigida, 99 · casa 3";
      current.neighborhood = "Vila Nova";
      current.incidents = [
        incident({
          kind: "WRONG_ADDRESS",
          status: "RESOLVED",
          stage: "RESOLVED",
          notifiedAt: minutesAgo(base, 6),
          seenAt: minutesAgo(base, 5),
          resolution: { code: "ADDRESS_CORRECTED", at: minutesAgo(base, 1) },
        }),
      ];
      return base;
    },
    focus: '[data-stop="del-1042"]',
    widths: [PHONE, SMALL],
  },
  {
    id: "concluir-a-com-movimento",
    title:
      "V3-UX05: 'Entreguei' em A com movimento LIGADO — a resposta chega e B ja e a parada da vez, com o foco nela",
    view: atTheDoor,
    postView: (base) => {
      const done = stop(base, "del-1042");
      done.arrivedAt = base.serverNow;
      done.courierReportedDeliveredAt = base.serverNow;
      done.canArrive = false;
      done.canDeliver = false;
      const next = stop(base, "del-1045");
      next.canArrive = true;
      return base;
    },
    motion: true,
    run: tapDelivered,
    widths: [SMALL],
  },
  {
    id: "concluir-a-movimento-reduzido",
    title:
      "V4: a mesma conclusão de A com movimento reduzido — B vira a parada da vez após a resposta",
    view: atTheDoor,
    postView: (base) => {
      const done = stop(base, "del-1042");
      done.arrivedAt = base.serverNow;
      done.courierReportedDeliveredAt = base.serverNow;
      done.canArrive = false;
      done.canDeliver = false;
      const next = stop(base, "del-1045");
      next.canArrive = true;
      return base;
    },
    motion: false,
    run: tapDelivered,
    widths: [SMALL],
  },
];

/**
 * V3-UX02: os textos longos que um cadastro de verdade traz. Nada aqui e
 * dado real; sao os comprimentos que cortavam ou espremiam o cartao.
 */
function longTexts(base) {
  stop(base, "del-1041").customerName =
    "Maria Aparecida dos Santos Albuquerque de Oliveira";
  const current = stop(base, "del-1042");
  current.customerName = "Rafael Guimarães de Albuquerque Cavalcanti Monteiro";
  current.address =
    "Rua Doutor Oswaldo Cruz de Albuquerque Maranhão, 1234 · Bloco C, apartamento 1502, Condomínio Residencial Jardim das Palmeiras";
  current.neighborhood = "Jardim Paulista Alto da Boa Vista";
  current.note =
    "Portão azul ao lado da padaria. Interfone quebrado: ligue ao chegar. Cachorro bravo no quintal, não entre sem o cliente.";
  return base;
}

/** A corrida das capturas do 4.7/6.6/6.7: so o id, sintetico. */
const V3_RUN = "run-captura-4-7";

const minutesAgo = (base, minutes) =>
  new Date(Date.parse(base.serverNow) - minutes * 60_000).toISOString();

/**
 * A leitura de uma API 4.5+ (como `ocorrencias.test.ts`): revisao, tentativa
 * e as capacidades anunciadas, sem ocorrencia nenhuma ainda.
 */
function v3(base) {
  base.sync = { revision: 10, channel: null };
  base.capabilities = { doorPaymentV2: true, incidents: true };
  base.run.id = V3_RUN;
  base.run.dispatchedAt = minutesAgo(base, 28);
  base.run.legacy = false;
  base.run.incidents = [];
  base.run.goodsToReturn = [];
  base.run.settlement = null;
  for (const item of base.run.stops) {
    item.attempt = { runId: V3_RUN, no: 1 };
    item.incidents = [];
    item.returningGoods = false;
    item.attemptEndedAt = null;
  }
  return base;
}

/** A ocorrencia como a vista do servidor a manda (`courierIncidentView`). */
function incident(fields = {}) {
  return {
    id: "inc-1",
    intentId: "0".repeat(32),
    kind: "CUSTOMER_ABSENT",
    status: "OPEN",
    stage: "SENT",
    notifiedAt: null,
    seenAt: null,
    instruction: null,
    resolution: null,
    goodsCustody: null,
    version: 1,
    ...fields,
  };
}

/** A primeira parada, relatada em dinheiro, com a declaracao corrigivel (D2). */
function declaredStop(base) {
  v3(base);
  const door = stop(base, "del-1041");
  door.payment = {
    method: "CASH_ON_DELIVERY",
    changeForCents: null,
    totalCents: 7_000,
    declared: null,
    needsDeclaration: false,
    state: "DUE",
    dueCents: 7_000,
    expected: "CASH_ON_DELIVERY",
    allowedMethods: ["CASH", "DEBIT_MACHINE", "PIX_EXTERNAL"],
    basis: { dueCents: 7_000, state: "DUE", declarationRevision: 1 },
    proven: { paidCents: 0, online: "NONE" },
    declaration: {
      id: "decl-1",
      revision: 1,
      outcome: "RECEIVED",
      reasonCode: null,
      parts: [{ method: "CASH", amountCents: 7_000, tenderedCents: 10_000 }],
      receivedCents: 7_000,
      changeCents: 3_000,
      at: door.courierReportedDeliveredAt,
      correctable: true,
    },
  };
  return base;
}

/** Uma linha de "Hoje" como o servidor do 6.7 a manda (`payState`). */
function historyRow(base, code, km, payState, minutes) {
  return {
    deliveryId: `del-${code.slice(3)}`,
    code,
    neighborhood: "Pinheiros",
    dispatchedAt: minutesAgo(base, minutes + 20),
    deliveredAt: minutesAgo(base, minutes),
    km,
    kmIncludesReturn: payState === "CALCULATED",
    payCents: 700,
    payReason: null,
    payState,
  };
}

/** O recibo da corrida na visao do entregador (`toCourierView`), sintetico. */
function courierReceipt({
  financial = "NOT_COLLECTED",
  source = "LIVE",
  custody = {},
  notReceived = [],
  earn = {},
} = {}) {
  return {
    schema: 2,
    scope: "COURIER",
    legacy: false,
    run: {
      id: V3_RUN,
      code: "9B8A71",
      dispatchedAt: "2026-09-18T22:30:00.000Z",
      dispatchedBy: { kind: "USER" },
      phase: "RETURNING",
      stopCount: 3,
      version: 3,
    },
    state: { financial, settlement: null, pendingReason: null },
    current: {
      source,
      custody: {
        expectedCashCents: null,
        cashSalesCents: null,
        changeFundCents: null,
        changeFundReturnedCents: null,
        count: null,
        ...custody,
      },
      electronic: [
        {
          deliveryId: "del-1045",
          stopCode: "#D-1045",
          method: "CREDIT_MACHINE",
          cents: 12_990,
          source: "COURIER_DECLARED",
          settled: false,
        },
      ],
      prepaid: [],
      notReceived,
      unknown: [],
      stops: [],
    },
    revisions: [],
    remuneration: {
      state: "ESTIMATED",
      cents: 2_100,
      calculatedCents: null,
      model: "FIXED_PER_DELIVERY",
      perStop: [],
      reasons: [],
      paid: "NOT_TRACKED",
      ...earn,
    },
  };
}

async function scrollTo(page, selector, block) {
  await evaluate(
    page,
    `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: ${JSON.stringify(block)} })`,
  );
  await delay(400);
}

/** Digita como o teclado: valor e o evento `input` que a tela escuta. */
async function typeInto(page, selector, value) {
  await evaluate(
    page,
    `(() => { const field = document.querySelector(${JSON.stringify(selector)}); field.focus(); field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event("input", { bubbles: true })); return "ok"; })()`,
  );
  await delay(300);
}

/** A corrida da captura da rota atualizada (5.7): so o id, sintetico. */
const CAPTURE_RUN = "run-captura-5-7";

/** A parada que a loja tirou na rua: so codigo e bairro, como o servidor. */
function removedStop(goodsOnBoard = true) {
  return {
    deliveryId: "del-1043",
    code: "#D-1043",
    neighborhood: "Pinheiros",
    status: "CANCELLED",
    removedByStore: true,
    visited: false,
    goodsOnBoard,
  };
}

/**
 * A revisao 2 publicada ha dois minutos, ainda sem carimbo: a tela manda o
 * "recebido" sozinho (o duble responde 200) e o anunciador diz a frase.
 */
function routeUpdated(base) {
  base.run.id = CAPTURE_RUN;
  base.run.removedStops = [removedStop()];
  base.planUpdate = {
    runId: CAPTURE_RUN,
    revision: 2,
    appliedAt: new Date(Date.parse(base.serverNow) - 2 * 60_000).toISOString(),
    reason: "STOP_CANCELLED",
    ackRequired: true,
    receivedAt: null,
    acknowledgedAt: null,
  };
  return base;
}

function atTheDoor(base) {
  stop(base, "del-1042").arrivedAt = base.serverNow;
  stop(base, "del-1042").canArrive = false;
  return base;
}

async function tapDelivered(page) {
  await clickSelector(page, '[data-action="deliver"][data-id="del-1042"]');
  await delay(1_000);
  // Dinheiro pode pedir a declaracao do valor recebido antes do envio.
  const pending = await evaluate(
    page,
    `String(Boolean(document.querySelector('[data-action="declare"]')))`,
  );
  if (pending === "true") {
    await clickSelector(page, '[data-action="declare"]');
    await delay(400);
    await clickSelector(
      page,
      '[data-action="deliver"][data-id="del-1042"]',
    ).catch(() => {});
  }
  await delay(2_500);
}

/**
 * A ARVORE DE ACESSIBILIDADE (incremento 7, V3-UX07): o que o Chromium entrega
 * ao leitor de tela, e nao o DOM. Ela diz tres coisas:
 * - as raizes de regiao viva, com papel e nome (o que e dito sem foco);
 * - os controles sem nome;
 * - a ordem de leitura da parada da vez, do cabecalho ate "Tive um problema".
 * Nao substitui o leitor de tela real, que continua bloqueado neste ambiente.
 */
async function readAccessibilityTree(page) {
  await page.send("Accessibility.enable");
  const { nodes } = await page.send("Accessibility.getFullAXTree");
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const property = (node, name) =>
    node?.properties?.find((entry) => entry.name === name)?.value?.value;
  const live = (node) =>
    ["polite", "assertive"].includes(property(node, "live"));
  const name = (node) =>
    String(node.name?.value ?? "")
      .replace(/\s+/g, " ")
      .trim();
  const roleOf = (node) => node.role?.value ?? "";
  const liveRoots = nodes
    .filter((node) => !node.ignored && live(node))
    .filter((node) => !live(byId.get(node.parentId)))
    .map(
      (node) =>
        `${roleOf(node)}/${property(node, "live")}${name(node) ? ` '${name(node).slice(0, 48)}'` : ""}`,
    );
  const unnamed = nodes
    .filter((node) => !node.ignored)
    .filter((node) =>
      ["button", "link", "textbox", "checkbox", "radio", "tab"].includes(
        roleOf(node),
      ),
    )
    .filter((node) => !name(node)).length;
  // A parada da vez: o no do DOM vira o no da arvore pelo backendNodeId.
  const { root } = await page.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await page.send("DOM.querySelector", {
    nodeId: root.nodeId,
    selector:
      '.crun-stop[data-state="active"], .crun-stop[data-state="arrived"]',
  });
  let order = [];
  if (nodeId) {
    const { node } = await page.send("DOM.describeNode", { nodeId });
    const stop = nodes.find(
      (entry) => entry.backendDOMNodeId === node.backendNodeId,
    );
    const visit = (entry) => {
      if (!entry) return;
      const role = roleOf(entry);
      if (!entry.ignored && name(entry) && role !== "InlineTextBox") {
        const text = name(entry).slice(0, 32);
        const label = role === "StaticText" ? text : `${role} '${text}'`;
        if (order.at(-1) !== label) order.push(label);
        // O nome de um controle ja inclui o texto dos filhos.
        if (["button", "link", "heading"].includes(role)) return;
      }
      for (const id of entry.childIds ?? []) visit(byId.get(id));
    };
    visit(stop);
    order = order.slice(0, 18);
  }
  return { liveRoots, unnamed, order };
}

function serve(port, responders, apiPrefix, fixtureDist = DIST) {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const api = url.pathname.startsWith(`${apiPrefix}/`)
      ? /^\/run\/([A-Za-z0-9_-]+)(\/.*)?$/.exec(
          url.pathname.slice(apiPrefix.length),
        )
      : null;
    if (api) {
      const answer = responders.get(api[1]);
      const isRead = request.method === "GET" && !api[2];
      // As leituras com sufixo (6.6): o recibo da corrida e "Suas corridas".
      const payload = !answer
        ? null
        : isRead
          ? await answer.read()
          : request.method === "GET"
            ? await answer.get(api[2], url.searchParams)
            : await answer.post(api[2] ?? "");
      if (payload?.drop) {
        request.socket.destroy();
        return;
      }
      if (!payload || payload.status === 404) {
        response.writeHead(404, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ message: "Not Found", statusCode: 404 }));
        return;
      }
      response.writeHead(payload.status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      response.end(JSON.stringify(payload.body ?? {}));
      return;
    }
    const file = /^\/pedir\/e\/[A-Za-z0-9_-]{16,128}\/?$/.test(url.pathname)
      ? join(fixtureDist, "courier.html")
      : normalize(join(fixtureDist, decodeURIComponent(url.pathname)));
    if (!file.startsWith(fixtureDist + sep) || !existsSync(file)) {
      response.writeHead(404);
      response.end();
      return;
    }
    const body = await readFile(file);
    response.writeHead(200, {
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    });
    response.end(body);
  });
  return new Promise((resolvePromise) =>
    server.listen(port, "127.0.0.1", () => resolvePromise(server)),
  );
}

async function capture(
  context,
  testCase,
  theme,
  viewport,
  outDir,
  index,
  textScale = 1,
) {
  const { browserCdp, port, origin } = context;
  const { targetId } = await browserCdp.send("Target.createTarget", {
    url: "about:blank",
  });
  const page = await CdpClient.connect(
    `ws://127.0.0.1:${port}/devtools/page/${targetId}`,
  );
  try {
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.scale,
      mobile: true,
    });
    await page.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 5,
    });
    await page.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-color-scheme", value: theme },
        // `motion: true` (V3-UX05): o caso roda com movimento LIGADO.
        {
          name: "prefers-reduced-motion",
          value: testCase.motion ? "no-preference" : "reduce",
        },
        // `--forced-colors` (V3-UX09): o alto contraste do sistema, em que o
        // navegador troca as cores de fundo e so borda e texto distinguem.
        {
          name: "forced-colors",
          value: context.forcedColors ? "active" : "none",
        },
      ],
    });
    if (textScale !== 1) {
      // O texto do aparelho ampliado: o padrao de 16 px do navegador cresce.
      await page.send("Page.setFontSizes", {
        fontSizes: {
          standard: Math.round(16 * textScale),
          fixed: Math.round(13 * textScale),
        },
      });
    }
    await page.send("Storage.clearDataForOrigin", {
      origin,
      storageTypes: "all",
    });
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `globalThis.__capturaErros = []; addEventListener("error", (e) => globalThis.__capturaErros.push(String(e.message)));`,
    });
    await page.send("Page.navigate", {
      url: `${origin}/pedir/e/${tokenOf(testCase.id)}${testCase.hash ?? ""}`,
    });
    await waitForDocument(page);
    await waitCount(page, "#root > *", (n) => n > 0, 10_000);
    await delay(1_500);
    // A loaded document is not proof that a valid synthetic portal opened.
    // This catches an incorrect build API root instead of recording an expired
    // link as every state in the visual matrix.
    if (testCase.id !== "link-vencido")
      await waitCount(
        page,
        '[data-phase="ready"] .crun-main',
        (n) => n > 0,
        10_000,
      );
    if (testCase.run) await testCase.run(page);
    if (context.zoom !== 1) {
      // Visual/pinch zoom, distinct from desktop Ctrl+ and browser text size.
      await page.send("Emulation.setPageScaleFactor", {
        pageScaleFactor: context.zoom,
      });
    }
    const facts = JSON.parse(
      await evaluate(
        page,
        `JSON.stringify({
          theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
          visualViewport: { scale: visualViewport?.scale ?? 1, width: visualViewport?.width ?? innerWidth, height: visualViewport?.height ?? innerHeight, offsetLeft: visualViewport?.offsetLeft ?? 0, offsetTop: visualViewport?.offsetTop ?? 0 },
          stops: document.querySelectorAll("[data-stop], .crun-stop").length,
          actions: [...document.querySelectorAll("button[data-action]")].filter((b) => !b.disabled).map((b) => b.dataset.action).slice(0, 8),
          notice: (document.querySelector("[role=alert], [role=status]")?.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 140),
          // A rota atualizada (5.7): o banner e o anunciador.
          plan: (document.querySelector(".crun-plan")?.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 200),
          announce: (document.querySelector('[data-key="announce"]')?.textContent ?? "").trim(),
          // O bloco que o caso mostra (4.7/6.6/6.7), como a pagina o escreveu.
          detail: ${JSON.stringify(testCase.focus ?? "")} ? (document.querySelector(${JSON.stringify(testCase.focus ?? "body")})?.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 320) : "",
          horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
          documentHeightPx: document.documentElement.scrollHeight,
          errors: globalThis.__capturaErros.length,
          // O INCREMENTO 7 (28/09/2026). A primeira dobra (V3-UX01): onde, a
          // partir do topo da pagina, termina o endereco, o primeiro botao de
          // navegacao e a acao util da parada ativa, contra a altura da janela.
          fold: (() => {
            const active = document.querySelector('.crun-stop[data-state="active"], .crun-stop[data-state="arrived"]');
            if (!active) return null;
            const bottom = (selector) => {
              const node = active.querySelector(selector);
              if (!node) return null;
              return Math.round(node.getBoundingClientRect().bottom + scrollY);
            };
            const size = (selector) => {
              const node = active.querySelector(selector);
              return node ? parseFloat(getComputedStyle(node).fontSize) : null;
            };
            return {
              viewport: innerHeight,
              address: bottom(".crun-stop__addr"),
              navigate: bottom(".crun-navigate summary, .crun-navigate a"),
              action: bottom('[data-action="arrive"], [data-action="deliver"], [data-action="code-go"], .crun-code__field'),
              // O "Entreguei"/"Concluir" (ou o "Conferir" do codigo) em si.
              deliver: bottom('[data-action="deliver"], [data-action="code-go"]'),
              // A hierarquia (V3-UX01/UX02): o endereco nao fica menor que o nome.
              nameFontPx: size(".crun-stop__name"),
              addressFontPx: size(".crun-stop__addr"),
            };
          })(),
          // Texto microscopico (V3-UX02/UX09): a menor fonte com texto visivel.
          rootFontPx: parseFloat(getComputedStyle(document.documentElement).fontSize),
          minFontPx: Math.min(...[...document.querySelectorAll("#root *")].filter((node) => !node.closest(".crun-sr") && node.getClientRects().length && [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim())).map((node) => parseFloat(getComputedStyle(node).fontSize))),
          // Valor cortado (V3-UX02): texto que nao cabe na propria caixa com a
          // sobra escondida (reticencias ou overflow cortado).
          clipped: [...document.querySelectorAll("#root *")].filter((node) => {
            if (node.closest(".crun-sr") || !node.getClientRects().length) return false;
            const style = getComputedStyle(node);
            const hides = style.textOverflow === "ellipsis" || style.overflowX === "hidden" || style.overflowX === "clip";
            return hides && node.scrollWidth > node.clientWidth + 1 && (node.textContent ?? "").trim() !== "";
          }).map((node) => (node.className || node.tagName) + ": " + (node.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 40)).slice(0, 6),
          // A regiao viva (V3-UX07): quantas ha e se a lista de paradas mora
          // dentro de uma.
          liveRegions: document.querySelectorAll('[aria-live], [role="status"], [role="alert"]').length,
          // Componente indistinguivel (V3-UX09): em cada grupo de escolha, o
          // pressionado (ou a aba atual) tem de diferir do vizinho em algo que
          // o alto contraste preserva (borda, contorno, peso, sublinhado) ou,
          // fora dele, tambem no fundo.
          sameAsNeighbour: [...document.querySelectorAll('[aria-pressed="true"], [aria-current="page"]')].filter((chosen) => {
            const other = [...(chosen.parentElement?.children ?? [])].find((node) => node !== chosen && (node.getAttribute("aria-pressed") === "false" || (node.tagName === chosen.tagName && !node.hasAttribute("aria-current"))));
            if (!other) return false;
            // O peso da letra sozinho (600 x 700) nao conta: de longe, no
            // sol ou no alto contraste, ele nao separa a escolha do vizinho.
            const forced = matchMedia("(forced-colors: active)").matches;
            const look = (node) => { const s = getComputedStyle(node); return [s.borderTopColor, s.borderTopWidth, s.borderTopStyle, s.outlineStyle, s.outlineColor, s.textDecorationLine, forced ? "" : s.backgroundColor, forced || s.boxShadow === "none" ? "" : "sombra"].join("|"); };
            return look(chosen) === look(other);
          }).map((node) => (node.textContent ?? "").trim().slice(0, 20)),
          forcedColors: matchMedia("(forced-colors: active)").matches,
          // No alto contraste a sombra e o fundo somem: cartao sem borda nem
          // contorno vira texto solto, e o estado (a borda esquerda) some.
          unboundedCards: matchMedia("(forced-colors: active)").matches ? [...document.querySelectorAll(".crun-stop, .crun-card, .crun-ret")].filter((node) => { const s = getComputedStyle(node); return parseFloat(s.borderTopWidth) === 0 && s.outlineStyle === "none"; }).length : 0,
          listInLiveRegion: Boolean(document.querySelector(".crun-stops")?.closest('[aria-live], [role="status"], [role="alert"], [role="log"]')),
        })`,
      ),
    );
    facts.ax = await readAccessibilityTree(page);
    const { data } = await page.send("Page.captureScreenshot", {
      format: "jpeg",
      quality: 78,
    });
    const file = `${String(index + 1).padStart(2, "0")}-${testCase.id}-${theme === "dark" ? "escuro" : "claro"}-${viewport.width}${textScale === 1 ? "" : `-texto${Math.round(textScale * 100)}`}${context.forcedColors ? "-alto-contraste" : ""}.jpg`;
    await writeFile(join(outDir, file), Buffer.from(data, "base64"));
    return {
      id: testCase.id,
      title: testCase.title,
      theme,
      viewport,
      textScale,
      file,
      facts,
    };
  } finally {
    page.close();
    await withTimeout(
      browserCdp.send("Target.closeTarget", { targetId }),
      5_000,
      "TARGET_CLOSE",
    ).catch(() => {});
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), [
    "only",
    "out",
    "widths",
    "themes",
    "text",
    "forced-colors",
    "api-prefix",
    "dist",
    "zoom",
  ]);
  const apiPrefix = flags["api-prefix"] ?? "/api/public/v1";
  if (!["/api/public/v1", "/public/v1"].includes(apiPrefix))
    throw new Error("CAPTURE_UNSUPPORTED_API_PREFIX");
  const only = parseList(flags.only);
  const widths = parseList(flags.widths)?.map((width) => {
    const viewport = VIEWPORTS[width];
    if (!viewport) throw new Error(`CAPTURE_UNKNOWN_WIDTH: ${width}`);
    return viewport;
  });
  const themes = parseList(flags.themes);
  const textScales = (parseList(flags.text) ?? ["1"]).map(Number);
  const zoom = Number(flags.zoom ?? 1);
  if (!Number.isFinite(zoom) || zoom < 1 || zoom > 5)
    throw new Error("CAPTURE_INVALID_VISUAL_ZOOM: use --zoom=1..5");
  const outDir = resolve(
    root,
    typeof flags.out === "string" ? flags.out : DEFAULT_OUT,
  );
  const sourceDist = resolve(
    root,
    typeof flags.dist === "string" ? flags.dist : DIST,
  );
  const html = join(sourceDist, "courier.html");
  if (!existsSync(html)) {
    process.stderr.write(
      "COURIER_BUILD_MISSING: gere o build antes (pnpm --filter @restaurant-os/menu build)\n",
    );
    process.exitCode = 2;
    return;
  }
  await mkdir(outDir, { recursive: true });
  const base = JSON.parse(await readFile(FIXTURE, "utf8"));
  const selected = CASES.filter((item) => !only || only.includes(item.id));
  const unknown =
    only?.filter((id) => !CASES.some((item) => item.id === id)) ?? [];
  if (unknown.length)
    throw new Error(`CAPTURE_UNKNOWN_CASE: ${unknown.join(",")}`);
  const responders = new Map(
    selected.map((item) => [
      tokenOf(item.id),
      {
        read: () => {
          const view = item.view(structuredClone(base));
          return view ? { status: 200, body: view } : null;
        },
        // `postView` (incremento 7): o comando responde a vista DEPOIS dele.
        post: () =>
          item.post ??
          (item.postView
            ? {
                status: 200,
                body: item.postView(item.view(structuredClone(base))),
              }
            : { status: 200, body: item.view(structuredClone(base)) }),
        get: (suffix) => {
          const body = item.get?.(suffix) ?? null;
          return body ? { status: 200, body } : null;
        },
      },
    ]),
  );
  const environment = environmentInfo(root);
  const executable = resolveChromium();
  const buildTime = (await stat(html)).mtime.toISOString();
  let server = null;
  let browser = null;
  let browserCdp = null;
  let profileDirectory = null;
  let browserVersion = null;
  let artifactDirectory = null;
  let artifact = null;
  let executionError = null;
  const cleanupErrors = [];
  const results = [];
  try {
    // Pin the exact compiled artifact before opening any page. A concurrent
    // gate may rebuild menu/dist; later captures must keep the original CSS/JS.
    artifactDirectory = await mkdtemp(
      join(tmpdir(), "restaurant-os-portal-artifact-"),
    );
    const fixedDist = join(artifactDirectory, "dist");
    await cp(sourceDist, fixedDist, { recursive: true });
    const files = {};
    const copiedPaths = [];
    const collect = async (directory) => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) await collect(path);
        else if (entry.isFile()) copiedPaths.push(path);
      }
    };
    await collect(fixedDist);
    const digest = createHash("sha256");
    for (const path of copiedPaths.sort()) {
      const local = relative(fixedDist, path).split(sep).join("/");
      const bytes = await readFile(path);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      files[local] = { bytes: bytes.length, sha256 };
      digest.update(local).update("\0").update(sha256).update("\n");
    }
    const copiedHtml = await readFile(join(fixedDist, "courier.html"), "utf8");
    artifact = {
      sha256: digest.digest("hex"),
      digestDefinition:
        "SHA256 of sorted relative path, NUL, file SHA256 hex and newline for every copied file",
      build: {
        commit:
          copiedHtml.match(/name="app-commit" content="([^"]+)"/)?.[1] ?? null,
        builtAt:
          copiedHtml.match(/name="app-built-at" content="([^"]+)"/)?.[1] ??
          null,
      },
      files,
    };
    await writeFile(
      join(outDir, "artifact-manifest.json"),
      JSON.stringify(artifact, null, 2) + "\n",
    );
    const appPort = await availablePort();
    server = await serve(appPort, responders, apiPrefix, fixedDist);
    const port = await availablePort();
    profileDirectory = await mkdtemp(join(tmpdir(), "restaurant-os-portal-"));
    browser = launchChromium({
      executable,
      debuggingPort: port,
      userDataDirectory: profileDirectory,
      headful: false,
      viewport: PHONE,
    });
    const browserOutput = captureOutput(browser);
    browserVersion = await waitForBrowserJson({
      url: `http://127.0.0.1:${port}/json/version`,
      timeoutMs: 60_000,
      code: "BROWSER_NOT_READY",
      browser,
      browserOutput,
    });
    browserCdp = await CdpClient.connect(browserVersion.webSocketDebuggerUrl);
    const context = {
      browserCdp,
      port,
      origin: `http://127.0.0.1:${appPort}`,
      forcedColors: flags["forced-colors"] === true,
      zoom,
    };
    let index = 0;
    for (const testCase of selected) {
      for (const viewport of widths ?? testCase.widths ?? [PHONE]) {
        for (const theme of themes ??
          (viewport === PHONE ? ["light", "dark"] : ["light"])) {
          for (const textScale of textScales) {
            try {
              const result = await capture(
                context,
                testCase,
                theme,
                viewport,
                outDir,
                index,
                textScale,
              );
              results.push(result);
              process.stdout.write(
                `[portal] ${result.file}: ${JSON.stringify(result.facts)}\n`,
              );
            } catch (error) {
              results.push({
                id: testCase.id,
                title: testCase.title,
                theme,
                viewport,
                textScale,
                file: null,
                error: String(error?.message ?? error).slice(0, 300),
              });
              process.stdout.write(
                `[portal] ${testCase.id}/${theme}: FALHOU ${String(error?.message ?? error).slice(0, 200)}\n`,
              );
            }
            index += 1;
          }
        }
      }
    }
  } catch (error) {
    executionError = String(error?.stack ?? error);
  } finally {
    const cleanup = async (stage, action) => {
      try {
        await action();
      } catch (error) {
        cleanupErrors.push({ stage, error: String(error?.message ?? error) });
      }
    };
    await cleanup("cdp", async () => browserCdp?.close());
    await cleanup("browser", async () => {
      await stopBrowser(browser);
      if (browser && browser.exitCode === null && browser.signalCode === null)
        throw new Error("CAPTURE_BROWSER_STILL_RUNNING");
    });
    await cleanup("server", async () => {
      if (server)
        await new Promise((done, reject) =>
          server.close((error) => (error ? reject(error) : done())),
        );
    });
    for (const [stage, directory, prefix] of [
      ["profile", profileDirectory, "restaurant-os-portal-"],
      ["artifact", artifactDirectory, "restaurant-os-portal-artifact-"],
    ]) {
      if (!directory) continue;
      await cleanup(stage, async () => {
        const checked = resolve(directory);
        const within = relative(resolve(tmpdir()), checked);
        if (
          !within ||
          within.startsWith("..") ||
          isAbsolute(within) ||
          !basename(checked).startsWith(prefix)
        )
          throw new Error(`CAPTURE_UNSAFE_${stage.toUpperCase()}_CLEANUP`);
        await rm(checked, {
          recursive: true,
          force: true,
          maxRetries: 10,
          retryDelay: 250,
        });
      });
    }
  }
  const lines = [
    "# Portal do entregador — capturas",
    "",
    "Build de producao do portal (`apps/menu/dist/courier.html`) num Chromium headless real com metricas de celular, gerado por `scripts/capture-courier-portal.mjs`. A API e um duble na mesma origem que responde variacoes declaradas da fixture sintetica `apps/menu/src/courier/fixtures/run.json` (nenhum dado real de cliente). Movimento reduzido emulado para a captura ser estavel.",
    "",
    "## Ambiente",
    "",
    environmentLines(environment, {
      Chromium: `${browserVersion?.Browser ?? "?"} (${executable})`,
      "Build (dist/courier.html)": buildTime,
      "Artefato fixado a partir de": sourceDist,
      "SHA256 do manifesto do artefato copiado":
        artifact?.sha256 ?? "indisponível",
      "Zoom visual/pinch solicitado": zoom,
      "Prefixo da API sintética": apiPrefix,
    }),
    "",
    "## Capturas",
    "",
    "| # | arquivo | estado | tema | viewport | fatos lidos na pagina |",
    "| --- | --- | --- | --- | --- | --- |",
    ...results.map((item, position) => {
      const facts = item.facts
        ? `paradas ${item.facts.stops}, acoes habilitadas [${item.facts.actions.join(", ")}]${item.facts.notice ? `, aviso: "${item.facts.notice}"` : ""}${item.facts.plan ? `, banner: "${item.facts.plan}"` : ""}${item.facts.announce ? `, anunciador: "${item.facts.announce}"` : ""}${item.facts.detail ? `, bloco: "${item.facts.detail.replace(/\|/g, "/")}"` : ""}${item.facts.fold ? `, dobra (fundo em px / janela ${item.facts.fold.viewport}): endereco ${item.facts.fold.address ?? "—"}, navegar ${item.facts.fold.navigate ?? "—"}, acao ${item.facts.fold.action ?? "—"}, concluir ${item.facts.fold.deliver ?? "—"}; fonte do nome ${item.facts.fold.nameFontPx} px, do endereco ${item.facts.fold.addressFontPx} px` : ""}, fonte raiz ${item.facts.rootFontPx} px, menor fonte ${item.facts.minFontPx} px, cortados ${item.facts.clipped.length}${item.facts.clipped.length ? ` (${item.facts.clipped.join("; ").replace(/\|/g, "/")})` : ""}, regioes vivas ${item.facts.liveRegions}, lista dentro de regiao viva ${item.facts.listInLiveRegion ? "sim" : "nao"}${item.facts.forcedColors ? `, alto contraste (cartoes sem borda ${item.facts.unboundedCards})` : ""}, escolhas iguais ao vizinho ${item.facts.sameAsNeighbour.length}${item.facts.sameAsNeighbour.length ? ` (${item.facts.sameAsNeighbour.join("; ")})` : ""}, rolagem horizontal ${item.facts.horizontalOverflowPx} px, altura ${item.facts.documentHeightPx} px, erros de runtime ${item.facts.errors}${item.facts.ax ? `; arvore de acessibilidade: raizes de regiao viva ${item.facts.ax.liveRoots.length} (${item.facts.ax.liveRoots.join("; ").replace(/\|/g, "/")}), controles sem nome ${item.facts.ax.unnamed}${item.facts.ax.order.length ? `, ordem de leitura da parada da vez: ${item.facts.ax.order.join(" > ").replace(/\|/g, "/")}` : ""}` : ""}`
        : `FALHOU: ${item.error}`;
      return `| ${position + 1} | ${item.file ? `[${item.file}](${item.file})` : "—"} | ${item.title} | ${item.theme === "dark" ? "escuro" : "claro"}${item.textScale && item.textScale !== 1 ? `, texto ${Math.round(item.textScale * 100)}%` : ""} | ${item.viewport.width}x${item.viewport.height} @${item.viewport.scale}x | ${facts} |`;
    }),
    "",
    "## Fora destas capturas",
    "",
    "- Aparelho real, teclado virtual aberto, retorno do Maps/Waze, GPS e rede oscilando de verdade: exigem aparelho (bloqueado neste ambiente).",
    "- Servidor real: a leitura e os comandos vem do duble; o estado nao muda depois de um comando.",
    ...(executionError || cleanupErrors.length
      ? [
          "",
          "## Falhas da execução",
          "",
          ...(executionError
            ? [`- Execução: ${executionError.split("\n")[0]}`]
            : []),
          ...cleanupErrors.map(
            (entry) => `- Limpeza ${entry.stage}: ${entry.error}`,
          ),
        ]
      : []),
  ];
  await writeFile(join(outDir, "indice.md"), `${lines.join("\n")}\n`);
  await writeFile(
    join(outDir, "resultados.json"),
    JSON.stringify(
      {
        environment,
        buildTime,
        sourceDist,
        artifactPinned: artifact !== null,
        artifact,
        zoom,
        apiPrefix,
        results,
        executionError,
        cleanupErrors,
      },
      null,
      2,
    ) + "\n",
  );
  if (
    executionError ||
    cleanupErrors.length ||
    results.some((result) => result.error || result.facts?.errors > 0)
  )
    process.exitCode = 1;
  process.stdout.write(`\nindice: ${join(outDir, "indice.md")}\n`);
}

export { serve as serveCourierFixture, CASES as courierCaptureCases, tokenOf };

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exitCode = 1;
  });
