#!/usr/bin/env node
/**
 * ROTEIRO HTTP DO PRONTO PELO TEMPO NA CONTA DE TESTE LOCAL (15/11/2026).
 *
 * Cada caso [H] da matriz (plano-final.md, secao 3: grupos A, C, D, F, G, H,
 * I, J, K e M, mais o B15) leva o ID da matriz no nome e afirma nos CINCO
 * lugares da secao 4.3:
 *   1. SQL (`KitchenTicket`, `Order`, `ChannelOrderLink`,
 *      `ProviderCommandJournal`, `OperationalAlert`, `AuditLog`,
 *      `StockMovement`, `IdempotencyKey`, `BranchSettings`);
 *   2. o diario dos parceiros falsos (`GET /_sim/log`);
 *   3. o rastreio publico da loja (`GET /public/v1/s/:slug/t/:token`);
 *   4. o CODIGO exato de cada recusa;
 *   5. zero 5xx (por caso e na rodada inteira).
 *
 * VIAGEM NO TEMPO: so por SQL, sempre com `tenantId` e `branchId`, deslocando
 * pelo MESMO delta e na MESMA transacao `KitchenTicket.startedAt`,
 * `createdAt`, `readyDueAt` e `readyDeadlineAt` e `Order.sentAt` (assim
 * `dueAt - enteredAt` nao encolhe e nada vira "noPrep" ou "chegando" de
 * mentira). Toda viagem fica marcada no caso e na lista global do relatorio.
 * Pelo menos um caso por canal roda SEM viagem (A3 painel, A6 loja online,
 * A9 iFood e 99Food). A foto do G1 nunca atravessa uma viagem.
 *
 * A faixa de preparo da rodada e a RAPIDA (1 a 2 min, pela Loja); no fim a
 * faixa volta para 40 a 60 (a do roteiro de tela) e a configuracao da filial
 * volta para a inicial do conta.json.
 *
 * Uso:
 *   node test/ready-clock/cenarios-http.mjs                 (tudo)
 *   node test/ready-clock/cenarios-http.mjs --so=A3,C1,F4   (alguns)
 *   node test/ready-clock/cenarios-http.mjs --grupos=A,C
 *   node test/ready-clock/cenarios-http.mjs --paralelo=4 --g1-minutos=3
 *   node test/ready-clock/cenarios-http.mjs --lista
 *   node test/ready-clock/cenarios-http.mjs --processo      (reset, subida,
 *        montagem, roteiro e parada; e o `pnpm test:ready-clock:process`)
 *
 * Saida: relatorio.json (relatorio.mjs) e codigo 1 se algum caso falhou.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Redis from 'ioredis';
import {
  ClienteApi,
  Sessao,
  abrirBanco,
  abrirCaixa,
  codigoDe,
  conexao,
  configurarLoja,
  gravarMatrizPorSql,
} from './montar-conta.mjs';
import { ambienteBase, conferirNode, lerConta } from './reset.mjs';
import { Relatorio, imprimir } from './relatorio.mjs';

const ROTULO = '[ready-clock:http]';
const AQUI = fileURLToPath(new URL('./', import.meta.url));
const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const MINUTO = 60_000;
const TOLERANCIA_MS = 1_000;
const TIQUE_VIGIA_MS = 10_000;
const ESPERA_POLLING_IFOOD_MS = 80_000;
const ESPERA_VARREDURA_MS = 150_000;

const ARGS = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [chave, valor] = a.replace(/^--/, '').split('=');
    return [chave, valor ?? true];
  }),
);

const contexto = new AsyncLocalStorage();

/* ======================================================================== */
/* Erros de caso                                                            */
/* ======================================================================== */

class Bloqueio extends Error {}

function bloquear(motivo) {
  throw new Bloqueio(motivo);
}

/* ======================================================================== */
/* O mundo: sessoes, banco, falsos e as acoes do roteiro                    */
/* ======================================================================== */

class Mundo {
  constructor(conta, banco, relatorio) {
    this.conta = conta;
    this.banco = banco;
    this.relatorio = relatorio;
    this.cliente = new ClienteApi({
      apiUrl: conta.apiUrl,
      origem: conta.painelUrl,
      aoResponder: (entrada) => {
        const caso = contexto.getStore();
        if (!caso) return;
        caso.http.chamadas += 1;
        if (entrada.status >= 500)
          caso.http.status5xx.push(
            `${entrada.metodo} ${entrada.caminho} -> ${entrada.status}`,
          );
      },
    });
    const u = conta.usuarios;
    this.s = {};
    for (const papel of Object.keys(u))
      this.s[papel] = new Sessao(this.cliente, u[papel], papel);
    this.principal = { tenantId: conta.tenantId, branchId: conta.branchId };
    this.segunda = { tenantId: conta.tenant2Id, branchId: conta.branch2Id };
    this.faixa = { min: 1, max: 2, extra: conta.loja?.entregaExtra ?? 15 };
    this.mesasEmUso = new Set();
    this.contador = 0;
  }

  /* ----------------------------- HTTP ----------------------------------- */

  /** Chamada com repeticao em 429 (mesma chave: o recibo garante um efeito). */
  async chamar(sessao, metodo, caminho, opcoes = {}) {
    const mutacao = metodo !== 'GET';
    const chave = opcoes.chave ?? (mutacao ? `rc-${randomUUID()}` : undefined);
    for (let tentativa = 1; ; tentativa += 1) {
      const resposta = await sessao.chamar(metodo, caminho, {
        ...opcoes,
        chave,
      });
      if (resposta.status !== 429 || tentativa >= 6) return resposta;
      await esperar(1_500 * tentativa);
    }
  }

  cliente99Url() {
    return this.conta.parceiros.noventaENove.url;
  }

  async falso(caminho, corpo, metodo = 'POST') {
    const base = this.conta.parceiros.ifood.url;
    const resposta = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { 'content-type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(30_000),
    });
    const texto = await resposta.text();
    let json;
    try {
      json = texto ? JSON.parse(texto) : undefined;
    } catch {
      json = undefined;
    }
    if (resposta.status >= 400)
      throw new Error(
        `falso ${caminho}: ${resposta.status} ${texto.slice(0, 300)}`,
      );
    return json;
  }

  async logFalso(filtro = {}) {
    const q = new URLSearchParams(
      Object.entries(filtro)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, String(v)]),
    );
    const r = await this.falso(`/_sim/log?${q}`, undefined, 'GET');
    return r.chamadas || [];
  }

  /** Chamadas de um parceiro a um caminho, para um pedido externo. */
  async chamadasDoFalso(parceiro, pedidoExterno, trecho) {
    const lista = await this.logFalso({ parceiro, pedido: pedidoExterno });
    return lista.filter(
      (l) =>
        (l.tipo || 'chamada') === 'chamada' &&
        (l.caminho || '').includes(trecho),
    );
  }

  /**
   * Espera o polling consumir os eventos DESTE pedido antes de emitir o
   * proximo "por fora". Medido 16/11: com 4 casos em paralelo a fila GLOBAL
   * do falso quase nunca zera e a espera global esgotava (F16).
   */
  async esperarFilaIfood(externo, prazoMs = 60_000) {
    if (!externo) throw new Error('esperarFilaIfood: falta o pedido externo');
    await this.esperar(
      `eventos do pedido ${externo} consumidos no iFood falso`,
      async () => {
        const estado = await this.falso(
          `/_sim/estado?pedido=${encodeURIComponent(externo)}`,
          undefined,
          'GET',
        );
        return estado.eventosPendentesDoPedido === 0;
      },
      { prazoMs, intervaloMs: 1_000 },
    );
    // Eventos do iFood tem resolucao de segundo: o proximo cai no segundo seguinte.
    await esperar(1_100);
  }

  /* --------------------------- espera ----------------------------------- */

  async esperar(
    descricao,
    condicao,
    { prazoMs = 60_000, intervaloMs = 1_000 } = {},
  ) {
    const limite = Date.now() + prazoMs;
    let ultimo;
    while (Date.now() < limite) {
      ultimo = await condicao();
      if (ultimo) return ultimo;
      await esperar(intervaloMs);
    }
    const erro = new Error(`tempo esgotado (${prazoMs} ms): ${descricao}`);
    throw erro;
  }

  /* ----------------------------- SQL ------------------------------------ */

  async sql(texto, valores = []) {
    return (await this.banco.query(texto, valores)).rows;
  }

  async agoraDb() {
    const [linha] = await this.sql('SELECT now() AS agora');
    return new Date(linha.agora);
  }

  async comandas(orderId, escopo = this.principal) {
    return this.sql(
      `SELECT t."id", t."status", t."startedAt", t."createdAt", t."updatedAt", t."readyAt",
              t."readyDueAt", t."readyDeadlineAt", t."readyHow", t."readyById",
              t."readySnoozedAt", t."readySnoozedFromAt", t."changeKind", t."deliveredAt",
              s."type" AS "stationType", s."name" AS "stationName"
         FROM "KitchenTicket" t
         JOIN "KitchenStation" s ON s."id" = t."kitchenStationId" AND s."tenantId" = t."tenantId"
        WHERE t."tenantId" = $1 AND t."branchId" = $2 AND t."orderId" = $3
        ORDER BY t."createdAt", t."id"`,
      [escopo.tenantId, escopo.branchId, orderId],
    );
  }

  async vivas(orderId, escopo) {
    return (await this.comandas(orderId, escopo)).filter(
      (t) => t.status === 'OPEN' || t.status === 'IN_PREPARATION',
    );
  }

  async pedido(orderId, escopo = this.principal) {
    const [linha] = await this.sql(
      `SELECT "id", "status", "channel", "sentAt", "createdAt", "updatedAt"
         FROM "Order" WHERE "tenantId" = $1 AND "branchId" = $2 AND "id" = $3`,
      [escopo.tenantId, escopo.branchId, orderId],
    );
    return linha;
  }

  async vinculoPorExterno(externalId) {
    const [linha] = await this.sql(
      `SELECT "id", "orderId", "externalStatus", "deliveredBy", "connectionId", "externalId",
              "orderTiming", "scheduledTo", "preparationStartAt", "createdAt", "logisticsEvents"
         FROM "ChannelOrderLink"
        WHERE "tenantId" = $1 AND "branchId" = $2 AND "externalId" = $3`,
      [this.principal.tenantId, this.principal.branchId, externalId],
    );
    return linha;
  }

  async vinculo(orderId) {
    const [linha] = await this.sql(
      `SELECT "id", "orderId", "externalStatus", "deliveredBy", "connectionId", "externalId",
              "orderTiming", "scheduledTo", "preparationStartAt", "createdAt", "logisticsEvents"
         FROM "ChannelOrderLink"
        WHERE "tenantId" = $1 AND "branchId" = $2 AND "orderId" = $3`,
      [this.principal.tenantId, this.principal.branchId, orderId],
    );
    return linha;
  }

  async diario(orderId, tipo) {
    const link = await this.vinculo(orderId);
    if (!link) return [];
    return this.sql(
      `SELECT "id", "type", "status", "requestedBy", "idempotencyKey", "attempts", "lastError", "createdAt"
         FROM "ProviderCommandJournal"
        WHERE "tenantId" = $1 AND "branchId" = $2 AND "connectionId" = $3 AND "externalId" = $4
          ${tipo ? 'AND "type" = $5' : ''}
        ORDER BY "createdAt", "sequence"`,
      tipo
        ? [
            this.principal.tenantId,
            this.principal.branchId,
            link.connectionId,
            link.externalId,
            tipo,
          ]
        : [
            this.principal.tenantId,
            this.principal.branchId,
            link.connectionId,
            link.externalId,
          ],
    );
  }

  async alertas(
    orderId,
    escopo = this.principal,
    tipo = 'ORDER_READY_OVERDUE',
  ) {
    return this.sql(
      `SELECT "id", "type", "status", "severity", "metadata", "createdAt", "resolvedAt", "resolvedReason"
         FROM "OperationalAlert"
        WHERE "tenantId" = $1 AND "branchId" = $2 AND "entityId" = $3 AND "type" = $4
        ORDER BY "createdAt"`,
      [escopo.tenantId, escopo.branchId, orderId, tipo],
    );
  }

  async auditoria(entidades, acao, escopo = this.principal) {
    const lista = Array.isArray(entidades) ? entidades : [entidades];
    return this.sql(
      `SELECT "id", "action", "entity", "entityId", "userId", "metadata", "after", "createdAt"
         FROM "AuditLog"
        WHERE "tenantId" = $1 AND "branchId" = $2 AND "entityId" = ANY($3::text[]) AND "action" = $4
        ORDER BY "createdAt"`,
      [escopo.tenantId, escopo.branchId, lista, acao],
    );
  }

  async estoque(orderId) {
    return this.sql(
      `SELECT m."id", m."type", m."quantity"::float AS "quantidade", m."referenceType", m."referenceId", m."createdAt"
         FROM "StockMovement" m
        WHERE m."tenantId" = $1 AND m."branchId" = $2
          AND (m."referenceId" = $3
               OR m."referenceId" IN (SELECT i."id" FROM "OrderItem" i WHERE i."orderId" = $3)
               OR m."referenceId" IN (SELECT k."id" FROM "KitchenTicket" k WHERE k."tenantId" = $1 AND k."branchId" = $2 AND k."orderId" = $3))
        ORDER BY m."createdAt"`,
      [this.principal.tenantId, this.principal.branchId, orderId],
    );
  }

  async recibosDaChave(chave) {
    const [linha] = await this.sql(
      'SELECT count(*)::int AS n FROM "IdempotencyKey" WHERE "tenantId" = $1 AND "key" = $2',
      [this.principal.tenantId, chave],
    );
    return linha.n;
  }

  async linhasBranchSettings(escopo) {
    const [linha] = await this.sql(
      'SELECT count(*)::int AS n FROM "BranchSettings" WHERE "tenantId" = $1 AND "branchId" = $2',
      [escopo.tenantId, escopo.branchId],
    );
    return linha.n;
  }

  /* --------------------------- viagem ----------------------------------- */

  /**
   * Desloca o pedido PARA TRAS no tempo (`deltaMs` > 0 = tudo aconteceu mais
   * cedo). Mesmo delta, mesma transacao, sempre com tenantId e branchId.
   */
  async viajar(c, orderId, deltaMs, motivo, escopo = this.principal) {
    const intervalo = `${Math.round(deltaMs)} milliseconds`;
    await this.banco.query('BEGIN');
    try {
      const t = await this.banco.query(
        `UPDATE "KitchenTicket"
            SET "startedAt" = "startedAt" - $4::interval,
                "createdAt" = "createdAt" - $4::interval,
                "readyDueAt" = "readyDueAt" - $4::interval,
                "readyDeadlineAt" = "readyDeadlineAt" - $4::interval
          WHERE "tenantId" = $1 AND "branchId" = $2 AND "orderId" = $3`,
        [escopo.tenantId, escopo.branchId, orderId, intervalo],
      );
      const o = await this.banco.query(
        `UPDATE "Order" SET "sentAt" = "sentAt" - $4::interval
          WHERE "tenantId" = $1 AND "branchId" = $2 AND "id" = $3`,
        [escopo.tenantId, escopo.branchId, orderId, intervalo],
      );
      await this.banco.query('COMMIT');
      c.viajou({
        orderId,
        deltaMs: Math.round(deltaMs),
        tabelas: [
          'KitchenTicket.startedAt',
          'KitchenTicket.createdAt',
          'KitchenTicket.readyDueAt',
          'KitchenTicket.readyDeadlineAt',
          'Order.sentAt',
        ],
        linhas: { comandas: t.rowCount, pedido: o.rowCount },
        motivo,
      });
    } catch (erro) {
      await this.banco.query('ROLLBACK').catch(() => undefined);
      throw erro;
    }
  }

  /** Viagem do NASCIMENTO do vinculo e do pedido (A27: criado 30 h antes). */
  async viajarCriacao(c, orderId, deltaMs, motivo) {
    const intervalo = `${Math.round(deltaMs)} milliseconds`;
    await this.banco.query('BEGIN');
    try {
      await this.banco.query(
        `UPDATE "ChannelOrderLink" SET "createdAt" = "createdAt" - $4::interval
          WHERE "tenantId" = $1 AND "branchId" = $2 AND "orderId" = $3`,
        [this.principal.tenantId, this.principal.branchId, orderId, intervalo],
      );
      await this.banco.query(
        `UPDATE "Order" SET "createdAt" = "createdAt" - $4::interval
          WHERE "tenantId" = $1 AND "branchId" = $2 AND "id" = $3`,
        [this.principal.tenantId, this.principal.branchId, orderId, intervalo],
      );
      await this.banco.query('COMMIT');
      c.viajou({
        orderId,
        deltaMs: Math.round(deltaMs),
        tabelas: ['ChannelOrderLink.createdAt', 'Order.createdAt'],
        motivo,
      });
    } catch (erro) {
      await this.banco.query('ROLLBACK').catch(() => undefined);
      throw erro;
    }
  }

  /** Viaja ate `alvo` passar `folgaMs` (alvo = 'due' ou 'deadline'). */
  async passarDo(c, orderId, alvo, folgaMs = 5_000, escopo = this.principal) {
    const vivas = await this.vivas(orderId, escopo);
    const campo = alvo === 'due' ? 'readyDueAt' : 'readyDeadlineAt';
    const instantes = vivas
      .map((t) => t[campo])
      .filter(Boolean)
      .map((d) => new Date(d).getTime());
    if (instantes.length === 0)
      throw new Error(`pedido ${orderId} sem ${campo} para viajar`);
    const agora = (await this.agoraDb()).getTime();
    const delta = Math.max(...instantes) - agora + folgaMs;
    if (delta > 0)
      await this.viajar(
        c,
        orderId,
        delta,
        `passar do ${alvo} + ${folgaMs} ms`,
        escopo,
      );
    return delta;
  }

  /** Espera o due de verdade (casos SEM viagem). */
  async esperarDue(orderId, escopo = this.principal) {
    const vivas = await this.vivas(orderId, escopo);
    const due = Math.max(...vivas.map((t) => new Date(t.readyDueAt).getTime()));
    if (!Number.isFinite(due))
      throw new Error(`pedido ${orderId} sem readyDueAt`);
    await this.esperar(
      `due do pedido ${orderId}`,
      async () => (await this.agoraDb()).getTime() >= due + 500,
      {
        prazoMs: Math.max(5_000, due - Date.now() + 30_000),
        intervaloMs: 2_000,
      },
    );
  }

  /* ---------------------- criacao de pedidos ---------------------------- */

  /** `[['xBurger', 1], ...]` -> itens do painel (o X-Burger leva o ponto). */
  itensPainel(lista) {
    return lista.map(([chave, quantidade = 1]) => {
      const produto = this.conta.produtos[chave];
      if (!produto) throw new Error(`produto desconhecido: ${chave}`);
      const item = { productId: produto.id, quantity: quantidade };
      if (produto.complementoObrigatorio) {
        item.modifiers = [
          {
            modifierId: produto.complementoObrigatorio.opcoes[0].id,
            quantity: 1,
          },
        ];
      }
      return item;
    });
  }

  nomeCliente() {
    this.contador += 1;
    return `Cliente Teste ${String(this.contador).padStart(3, '0')}`;
  }

  async idDoPedido(resposta) {
    const id =
      resposta.json?.id ?? resposta.json?.order?.id ?? resposta.json?.orderId;
    if (!id)
      throw new Error(
        `resposta sem id de pedido: ${resposta.texto.slice(0, 300)}`,
      );
    return id;
  }

  async esperarComandas(orderId, escopo = this.principal, prazoMs = 30_000) {
    return this.esperar(
      `comandas do pedido ${orderId}`,
      async () => {
        const lista = await this.comandas(orderId, escopo);
        return lista.length > 0 ? lista : null;
      },
      { prazoMs },
    );
  }

  async painel(
    c,
    {
      canal = 'TAKEAWAY',
      itens = [['pizzaCalabresa', 1]],
      sessao = this.s.gerente,
      marca,
    } = {},
  ) {
    const resposta = await this.chamar(sessao, 'POST', '/orders/direct', {
      corpo: {
        channel: canal,
        customerName: this.nomeCliente(),
        items: this.itensPainel(itens),
        ...(marca ? { brandId: this.conta.marcas[marca].id } : {}),
      },
    });
    if (resposta.status >= 300)
      throw new Error(
        `pedido do painel recusado: ${resposta.status} ${resposta.texto.slice(0, 300)}`,
      );
    const orderId = await this.idDoPedido(resposta);
    c.pedido({
      canal: canal === 'COUNTER' ? 'balcao' : 'retirada-painel',
      orderId,
    });
    return { orderId, resposta };
  }

  async painelSegunda(c, itens = 1) {
    const resposta = await this.chamar(this.s.dono2, 'POST', '/orders/direct', {
      corpo: {
        channel: 'TAKEAWAY',
        customerName: this.nomeCliente(),
        items: [
          {
            productId: this.conta.produtos2.pizzaCalabresa.id,
            quantity: itens,
          },
        ],
      },
    });
    if (resposta.status >= 300)
      throw new Error(
        `pedido da segunda filial recusado: ${resposta.status} ${resposta.texto.slice(0, 300)}`,
      );
    const orderId = await this.idDoPedido(resposta);
    c.pedido({ canal: 'segunda-filial', orderId });
    return { orderId, resposta };
  }

  async entregaPainel(c, itens = [['pizzaCalabresa', 1]]) {
    const resposta = await this.chamar(this.s.gerente, 'POST', '/delivery', {
      corpo: {
        customerName: this.nomeCliente(),
        phone: '11999990000',
        address: 'Rua de Teste, 100 - Centro',
        lat: -23.553,
        lng: -46.635,
        outOfRangeReason: 'Conta de teste local',
        // O POST /delivery usa `qty` (DeliveryItemDto), nao `quantity`
        // (medido 16/11: 400 "items.0.property quantity should not exist").
        items: this.itensPainel(itens).map(({ quantity, ...item }) => ({
          ...item,
          qty: quantity,
        })),
      },
    });
    if (resposta.status >= 300) return { recusa: resposta };
    // O POST /delivery devolve a ENTREGA: `id` e o DeliveryOrder e o pedido
    // vem em `orderId` (medido 16/11: o `id` nao existia em "Order").
    const orderId =
      resposta.json?.orderId ??
      resposta.json?.order?.id ??
      (await this.idDoPedido(resposta));
    c.pedido({
      canal: 'entrega-painel',
      orderId,
      entregaId: resposta.json?.id ?? null,
    });
    return { orderId, resposta };
  }

  async mesaLivre(sessao) {
    const mesas = await sessao.get('/tables', { esperado: 200 });
    const abertas = await sessao.get('/table-sessions/open', { esperado: 200 });
    const ocupadas = new Set(
      (abertas.json || []).map((s) => s.tableId ?? s.table?.id),
    );
    const livre = (mesas.json || []).find(
      (m) => !ocupadas.has(m.id) && !this.mesasEmUso.has(m.id),
    );
    if (!livre) bloquear('nenhuma mesa livre na conta');
    this.mesasEmUso.add(livre.id);
    return livre;
  }

  async mesa(c, sessao, itens) {
    const mesa = await this.mesaLivre(sessao);
    const sessaoMesa = await this.chamar(
      sessao,
      'POST',
      '/table-sessions/open',
      { corpo: { tableId: mesa.id, partySize: 2 } },
    );
    if (sessaoMesa.status >= 300)
      throw new Error(
        `mesa nao abriu: ${sessaoMesa.status} ${sessaoMesa.texto.slice(0, 300)}`,
      );
    const pedido = await this.chamar(sessao, 'POST', '/orders', {
      corpo: { tableSessionId: sessaoMesa.json.id },
    });
    if (pedido.status >= 300)
      throw new Error(
        `pedido da mesa recusado: ${pedido.status} ${pedido.texto.slice(0, 300)}`,
      );
    for (const item of this.itensPainel(itens)) {
      const r = await this.chamar(
        sessao,
        'POST',
        `/orders/${pedido.json.id}/items`,
        { corpo: item },
      );
      if (r.status >= 300)
        throw new Error(
          `item da mesa recusado: ${r.status} ${r.texto.slice(0, 300)}`,
        );
    }
    const enviado = await this.chamar(
      sessao,
      'PATCH',
      `/orders/${pedido.json.id}/send`,
      { corpo: {} },
    );
    if (enviado.status >= 300)
      throw new Error(
        `envio da mesa recusado: ${enviado.status} ${enviado.texto.slice(0, 300)}`,
      );
    c.pedido({ canal: 'mesa', orderId: pedido.json.id, mesa: mesa.id });
    return { orderId: pedido.json.id, tableSessionId: sessaoMesa.json.id };
  }

  /** Pedido pelo link publico da Loja (+ aceite manual quando pedido). */
  async lojaOnline(
    c,
    { fulfillment = 'PICKUP', itens = [['pudim', 1]], aceitar = true } = {},
  ) {
    const clientRequestId = randomUUID();
    const corpo = {
      clientRequestId,
      customerName: this.nomeCliente(),
      customerPhone: `119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      items: this.itensPainel(itens).map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        ...(i.modifiers ? { modifiers: i.modifiers } : {}),
      })),
      fulfillment,
      paymentIntent: 'CASH_ON_DELIVERY',
      website: '',
      elapsedMs: 15_000,
    };
    // Teto por IP (5 pedidos em 10 min): cada pedido do roteiro sai de um IP
    // de teste diferente, pelo X-Forwarded-For que o TRUST_PROXY da conta aceita.
    const ip = `10.77.${Math.floor(this.contador / 250) % 250}.${(this.contador % 250) + 1}`;
    if (fulfillment === 'DELIVERY') {
      // A entrega exige a cotacao antes (medido 16/11: 422 "Confirme o
      // endereco de entrega antes de finalizar o pedido"). CEP no falso (o
      // preload troca ViaCEP/BrasilAPI) e pino a ~300 m da filial.
      const cotacao = await this.cliente.chamar(
        'POST',
        `/public/v1/s/${this.conta.loja.slug}/quote`,
        {
          corpo: {
            fulfillment: 'DELIVERY',
            postalCode: '01001000',
            number: '100',
            pin: { latitude: -23.553, longitude: -46.635 },
            items: corpo.items.map((i) => ({
              productId: i.productId,
              quantity: i.quantity,
            })),
          },
          chave: false,
          cabecalhos: { 'x-forwarded-for': ip },
        },
      );
      if (cotacao.status >= 300 || !cotacao.json?.quoteToken)
        return { recusa: cotacao };
      corpo.quoteToken = cotacao.json.quoteToken;
    }
    const resposta = await this.cliente.chamar(
      'POST',
      `/public/v1/s/${this.conta.loja.slug}/orders`,
      {
        corpo,
        chave: clientRequestId,
        cabecalhos: { 'x-forwarded-for': ip },
      },
    );
    if (resposta.status >= 300) return { recusa: resposta };
    const trackingToken = resposta.json?.trackingToken;
    const [ticket] = await this.sql(
      'SELECT "id", "orderId", "status" FROM "PublicOrderTicket" WHERE "tenantId" = $1 AND "branchId" = $2 AND "clientRequestId" = $3',
      [this.principal.tenantId, this.principal.branchId, clientRequestId],
    );
    if (!ticket) throw new Error('pedido do link sem PublicOrderTicket');
    let orderId = ticket.orderId;
    let aceitoEm = null;
    if (aceitar && !orderId) {
      aceitoEm = await this.agoraDb();
      const aceite = await this.chamar(
        this.s.gerente,
        'POST',
        `/v1/storefront/orders/${ticket.id}/accept`,
        {},
      );
      if (aceite.status >= 300)
        throw new Error(
          `aceite da loja recusado: ${aceite.status} ${aceite.texto.slice(0, 300)}`,
        );
      const [depois] = await this.sql(
        'SELECT "orderId" FROM "PublicOrderTicket" WHERE "tenantId" = $1 AND "branchId" = $2 AND "id" = $3',
        [this.principal.tenantId, this.principal.branchId, ticket.id],
      );
      orderId = depois?.orderId;
    }
    c.pedido({
      canal: `loja-${fulfillment.toLowerCase()}`,
      orderId,
      ticketId: ticket.id,
    });
    return { orderId, ticketId: ticket.id, trackingToken, aceitoEm };
  }

  async rastreio(token) {
    const resposta = await this.cliente.chamar(
      'GET',
      `/public/v1/s/${this.conta.loja.slug}/t/${encodeURIComponent(token)}`,
      {},
    );
    return { resposta, etapa: acharChave(resposta.json, 'journeyStep') };
  }

  /** Pedido no iFood falso -> espera o polling materializar -> aceita. */
  async ifood(
    c,
    {
      tipo = 'RETIRADA',
      itens = [['xSalada', 1]],
      agendado,
      aceitar = true,
      aceitoPeloParceiro = false,
      recuperar = false,
    } = {},
  ) {
    const criadoEm = await this.agoraDb();
    const criado = await this.falso('/_sim/ifood/orders', {
      merchantId: this.conta.vinculos.ifood.merchantId,
      tipo,
      agendado,
      aceitoPeloParceiro,
      cliente: { nome: this.nomeCliente() },
      itens: itens.map(([chave, quantidade = 1]) => {
        const p = this.conta.produtos[chave];
        return {
          externalCode: p.id,
          nome: p.nome,
          quantidade,
          precoCentavos: p.precoCentavos,
        };
      }),
    });
    let link;
    try {
      link = await this.esperar(
        `polling do iFood materializar ${criado.id}`,
        async () => {
          const l = await this.vinculoPorExterno(criado.id);
          return l?.orderId ? l : null;
        },
        { prazoMs: ESPERA_POLLING_IFOOD_MS, intervaloMs: 1_500 },
      );
    } catch (erro) {
      if (!recuperar) throw erro;
      return this.recuperarPolling(c, criado.id, criadoEm, erro);
    }
    c.pedido({
      canal: `ifood-${tipo.toLowerCase()}`,
      orderId: link.orderId,
      externo: criado.id,
    });
    if (aceitar) await this.aceitarCanal(link.orderId);
    return { orderId: link.orderId, externo: criado.id, criado };
  }

  /**
   * O pedido do iFood nao materializou: mede POR QUE (as rodadas de sincronia
   * da conexao desde a criacao, com o codigo e a mensagem gravados), descarta
   * os eventos dele no falso (como se o iFood os expirasse) e espera o polling
   * voltar a andar, para o pedido envenenado nao segurar os casos seguintes.
   * Devolve `{ naoMaterializou: true, rodadas, descartados, recuperou }`.
   */
  async recuperarPolling(c, externo, desde, erroOriginal) {
    const conexaoId = this.conta.vinculos.ifood.connectionId;
    const rodadas = await this.sql(
      `SELECT "status", "errorCode", left("errorMessage", 600) AS "mensagem",
              "received", "persisted", "createdAt"
         FROM "IntegrationSyncRun"
        WHERE "tenantId" = $1 AND "branchId" = $2 AND "connectionId" = $3
          AND "createdAt" >= $4
        ORDER BY "createdAt" DESC LIMIT 8`,
      [this.principal.tenantId, this.principal.branchId, conexaoId, desde],
    );
    const descarte = await this.falso(`/_sim/ifood/descartar/${externo}`, {});
    c.nota(
      `pedido ${externo} nao materializou (${String(erroOriginal?.message || erroOriginal).slice(0, 120)}); eventos dele descartados no falso (${descarte?.descartados ?? 0}) para o polling seguir`,
    );
    const depois = await this.agoraDb();
    let recuperou = true;
    try {
      await this.esperar(
        'polling de volta (rodada SUCCEEDED depois do descarte)',
        async () => {
          const [r] = await this.sql(
            `SELECT count(*)::int AS n FROM "IntegrationSyncRun"
              WHERE "tenantId" = $1 AND "branchId" = $2 AND "connectionId" = $3
                AND "createdAt" >= $4 AND "status" = 'SUCCEEDED'`,
            [this.principal.tenantId, this.principal.branchId, conexaoId, depois],
          );
          return r.n > 0;
        },
        { prazoMs: 180_000, intervaloMs: 2_000 },
      );
    } catch {
      recuperou = false;
    }
    return {
      naoMaterializou: true,
      externo,
      rodadas,
      descartados: descarte?.descartados ?? 0,
      recuperou,
    };
  }

  /** Pedido na 99Food falsa (webhook assinado) -> materializa -> aceita. */
  async noventaENove(
    c,
    { tipo = 'RETIRADA', itens = [['xSalada', 1]], aceitar = true } = {},
  ) {
    const criado = await this.falso('/_sim/99food/orders', {
      appShopId: this.conta.vinculos.noventaENove.appShopId,
      tipo,
      cliente: { nome: this.nomeCliente() },
      itens: itens.map(([chave, quantidade = 1]) => {
        const p = this.conta.produtos[chave];
        return {
          appItemId: p.id,
          nome: p.nome,
          quantidade,
          precoCentavos: p.precoCentavos,
        };
      }),
    });
    if (criado.webhook?.status !== 200) {
      throw new Error(
        `webhook orderNew da 99Food respondeu ${criado.webhook?.status}: ${criado.webhook?.resposta}`,
      );
    }
    const link = await this.esperar(
      `webhook da 99Food materializar ${criado.orderId}`,
      async () => {
        const l = await this.vinculoPorExterno(criado.orderId);
        return l?.orderId ? l : null;
      },
      { prazoMs: 60_000, intervaloMs: 1_000 },
    );
    c.pedido({
      canal: `99food-${tipo.toLowerCase()}`,
      orderId: link.orderId,
      externo: criado.orderId,
    });
    if (aceitar) await this.aceitarCanal(link.orderId);
    return { orderId: link.orderId, externo: criado.orderId, criado };
  }

  async aceitarCanal(orderId) {
    const r = await this.chamar(
      this.s.gerente,
      'POST',
      `/channel-orders/${orderId}/accept`,
      {},
    );
    if (r.status >= 300)
      throw new Error(
        `aceite do canal recusado: ${r.status} ${r.texto.slice(0, 300)}`,
      );
    return r;
  }

  async esperarComando(orderId, tipo, status, prazoMs = 60_000) {
    return this.esperar(
      `${tipo} ${status} do pedido ${orderId}`,
      async () => {
        const linhas = await this.diario(orderId, tipo);
        const ultima = linhas[linhas.length - 1];
        return ultima &&
          (Array.isArray(status)
            ? status.includes(ultima.status)
            : ultima.status === status)
          ? ultima
          : null;
      },
      { prazoMs, intervaloMs: 1_500 },
    );
  }

  async esperarStatusExterno(
    orderId,
    aceitos,
    prazoMs = ESPERA_POLLING_IFOOD_MS,
  ) {
    return this.esperar(
      `status externo ${aceitos.join('|')} do pedido ${orderId}`,
      async () => {
        const l = await this.vinculo(orderId);
        return l && aceitos.includes(String(l.externalStatus).toUpperCase())
          ? l
          : null;
      },
      { prazoMs, intervaloMs: 1_500 },
    );
  }

  async esperarEventoNaLinha(
    orderId,
    fullCode,
    prazoMs = ESPERA_POLLING_IFOOD_MS,
  ) {
    return this.esperar(
      `evento ${fullCode} na linha do tempo de ${orderId}`,
      async () => {
        const l = await this.vinculo(orderId);
        return JSON.stringify(l?.logisticsEvents ?? []).includes(fullCode)
          ? l
          : null;
      },
      { prazoMs, intervaloMs: 1_500 },
    );
  }

  /* ------------------------------ acoes --------------------------------- */

  async confirmar(
    sessao,
    orderId,
    { ticketIds, intent = 'DUE', via = 'card', chave, escopo } = {},
  ) {
    const ids =
      ticketIds ?? (await this.vivas(orderId, escopo)).map((t) => t.id);
    return this.chamar(sessao, 'PATCH', `/kitchen/orders/${orderId}/ready`, {
      corpo: { ticketIds: ids.length ? ids : [randomUUID()], intent, via },
      chave,
    });
  }

  async adiar(sessao, orderId, { ticketIds, chave } = {}) {
    const ids = ticketIds ?? (await this.vivas(orderId)).map((t) => t.id);
    return this.chamar(sessao, 'PATCH', `/kitchen/orders/${orderId}/snooze`, {
      corpo: { ticketIds: ids },
      chave,
    });
  }

  async desfazer(sessao, orderId, snoozeToken) {
    return this.chamar(
      sessao,
      'PATCH',
      `/kitchen/orders/${orderId}/snooze/undo`,
      { corpo: { snoozeToken } },
    );
  }

  /** Pronto POR PRACA (KDS): cozinha no /kitchen, bar no /bar. */
  async prontoPorPraca(orderId, so) {
    const respostas = [];
    for (const t of await this.vivas(orderId)) {
      const bar = t.stationType === 'BAR';
      if (so === 'cozinha' && bar) continue;
      if (so === 'bar' && !bar) continue;
      const sessao = bar ? this.s.bar : this.s.cozinha;
      const r = await this.chamar(
        sessao,
        'PATCH',
        `/${bar ? 'bar' : 'kitchen'}/tickets/${t.id}/ready`,
        { corpo: {} },
      );
      respostas.push(r);
      if (r.status >= 300)
        throw new Error(
          `pronto por praca recusado: ${r.status} ${r.texto.slice(0, 300)}`,
        );
    }
    return respostas;
  }

  async avisarCanal(sessao, orderId) {
    return this.chamar(sessao, 'POST', `/channel-orders/${orderId}/ready`, {});
  }

  async despachar(sessao, orderId) {
    return this.chamar(
      sessao,
      'POST',
      `/channel-orders/${orderId}/dispatch`,
      {},
    );
  }

  async configurar(campos) {
    const r = await this.chamar(this.s.gerente, 'PATCH', '/settings/branch', {
      corpo: campos,
    });
    if (r.status !== 200)
      throw new Error(
        `PATCH /settings/branch recusado: ${r.status} ${r.texto.slice(0, 300)}`,
      );
    return r;
  }

  async mudarFaixa(min, max) {
    await configurarLoja(this.s.gerente, min, max, this.faixa.extra);
    this.faixa = { ...this.faixa, min, max };
  }

  async relogio(sessao) {
    return this.chamar(sessao, 'GET', '/kitchen/ready-clock', {});
  }

  /* --------------------------- afirmacoes ------------------------------- */

  recusa(c, nome, resposta, status, codigo) {
    const ok =
      resposta.status === status &&
      (codigo === undefined || resposta.codigo === codigo);
    return c.afirmar(nome, ok, {
      esperado: { status, codigo },
      medido: {
        status: resposta.status,
        codigo: resposta.codigo ?? null,
        mensagem: mensagemDe(resposta.json),
      },
    });
  }

  /** due/prazo gravados = inicio + minutos (tolerancia de 1 s, secao 4.4). */
  prazoCerto(c, nome, ticket, minDue, minPrazo) {
    const inicio = new Date(ticket.startedAt ?? ticket.createdAt).getTime();
    const due = new Date(ticket.readyDueAt).getTime();
    const prazo = new Date(ticket.readyDeadlineAt).getTime();
    const erroDue = Math.abs(due - (inicio + minDue * MINUTO));
    const erroPrazo = Math.abs(prazo - (inicio + minPrazo * MINUTO));
    c.medir(`${nome}.erroDueMs`, erroDue);
    c.medir(`${nome}.erroPrazoMs`, erroPrazo);
    return c.afirmar(
      `${nome}: due = inicio + ${minDue} min e prazo = inicio + ${minPrazo} min (ate 1 s)`,
      erroDue <= TOLERANCIA_MS && erroPrazo <= TOLERANCIA_MS,
      {
        medido: {
          inicio: iso(inicio),
          due: iso(due),
          prazo: iso(prazo),
          erroDue,
          erroPrazo,
        },
      },
    );
  }
}

function iso(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function mensagemDe(json) {
  if (!json || typeof json !== 'object') return null;
  if (typeof json.message === 'string') return json.message;
  if (Array.isArray(json.message)) return json.message.join('; ');
  return null;
}

function acharChave(valor, chave, profundidade = 0) {
  if (!valor || typeof valor !== 'object' || profundidade > 6) return undefined;
  if (Object.prototype.hasOwnProperty.call(valor, chave)) return valor[chave];
  for (const filho of Object.values(valor)) {
    const achado = acharChave(filho, chave, profundidade + 1);
    if (achado !== undefined) return achado;
  }
  return undefined;
}

function idsDaLista(json) {
  const lista = Array.isArray(json)
    ? json
    : (json?.data ?? json?.items ?? json?.orders ?? []);
  return new Set(lista.map((o) => o.id));
}

/* ======================================================================== */
/* Os casos                                                                 */
/* ======================================================================== */

/**
 * `exclusivo`: casos que mudam a configuracao da filial (ou reiniciam a API)
 * rodam no fim, um de cada vez, e devolvem a configuracao no `finally`.
 */
const CASOS = [
  /* ------------------------- A. nascimento -------------------------- */
  {
    id: 'A1',
    titulo:
      'Balcao com "Balcao tambem" desligado: due e prazo nulos (E12) e confirmar da OFF_CLOCK (C8)',
    canal: 'balcao',
    exclusivo: true,
    async fn(c, m) {
      await m.configurar({ readyClockCounter: false });
      const { orderId } = await m.painel(c, {
        canal: 'COUNTER',
        itens: [['xBurger', 1]],
      });
      const t = await m.esperarComandas(orderId);
      c.medir('comandas', t.length);
      c.afirmar('a comanda nasceu', t.length >= 1, { medido: t.length });
      c.afirmar(
        'due e prazo nulos',
        t.every((x) => x.readyDueAt === null && x.readyDeadlineAt === null),
        { medido: t.map((x) => [x.readyDueAt, x.readyDeadlineAt]) },
      );
      m.recusa(
        c,
        'C8: confirmar fora do relogio',
        await m.confirmar(m.s.gerente, orderId),
        409,
        'ORDER_READY_OFF_CLOCK',
      );
    },
  },
  {
    id: 'A2',
    titulo:
      'Balcao com a chave ligada: due = inicio + min, prazo = inicio + max',
    canal: 'balcao',
    exclusivo: true,
    async fn(c, m) {
      try {
        await m.configurar({ readyClockCounter: true });
        const { orderId } = await m.painel(c, {
          canal: 'COUNTER',
          itens: [['xBurger', 1]],
        });
        const [t] = await m.esperarComandas(orderId);
        m.prazoCerto(c, 'balcao', t, m.faixa.min, m.faixa.max);
      } finally {
        await m.configurar({ readyClockCounter: false });
      }
    },
  },
  {
    id: 'A3',
    titulo:
      'Retirada do painel SEM viagem: relogio, due real, confirmar TIME_CONFIRMED, aviso NONE',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c, { itens: [['xBurger', 1]] });
      const [t] = await m.esperarComandas(orderId);
      m.prazoCerto(c, 'retirada', t, m.faixa.min, m.faixa.max);
      await m.esperarDue(orderId);
      const r = await m.confirmar(m.s.gerente, orderId);
      c.igual(
        '200 CONFIRMED',
        `${r.status} ${r.json?.outcome}`,
        '200 CONFIRMED',
      );
      c.igual('aviso ao canal NONE', r.json?.channelNotice, 'NONE');
      const depois = await m.comandas(orderId);
      c.afirmar(
        'comandas READY TIME_CONFIRMED pelo gerente',
        depois.every(
          (x) =>
            x.status === 'READY' &&
            x.readyHow === 'TIME_CONFIRMED' &&
            x.readyById === m.conta.usuarios.gerente.userId,
        ),
        { medido: depois.map((x) => [x.status, x.readyHow, x.readyById]) },
      );
      c.igual('pedido READY', (await m.pedido(orderId)).status, 'READY');
    },
  },
  {
    id: 'A4',
    titulo: 'Entrega do painel com corrida: relogio',
    canal: 'entrega-painel',
    async fn(c, m) {
      const criado = await m.entregaPainel(c);
      if (criado.recusa)
        bloquear(
          `POST /delivery respondeu ${criado.recusa.status}: ${criado.recusa.texto.slice(0, 200)}`,
        );
      const [t] = await m.esperarComandas(criado.orderId);
      m.prazoCerto(c, 'entrega', t, m.faixa.min, m.faixa.max);
    },
  },
  {
    id: 'A6',
    titulo: 'Loja online, aceite manual, SEM viagem: relogio desde o aceite',
    canal: 'loja',
    async fn(c, m) {
      const criado = await m.lojaOnline(c, { itens: [['pudim', 1]] });
      if (criado.recusa)
        bloquear(
          `pedido publico respondeu ${criado.recusa.status}: ${criado.recusa.texto.slice(0, 200)}`,
        );
      const [t] = await m.esperarComandas(criado.orderId);
      const desdeAceite =
        new Date(t.startedAt ?? t.createdAt).getTime() -
        criado.aceitoEm.getTime();
      c.medir('inicioMenosAceiteMs', desdeAceite);
      c.afirmar(
        'a comanda comeca no aceite (ate 5 s)',
        desdeAceite >= -TOLERANCIA_MS && desdeAceite <= 5_000,
        { medido: desdeAceite },
      );
      m.prazoCerto(c, 'loja', t, m.faixa.min, m.faixa.max);
      await m.esperarDue(criado.orderId);
      const r = await m.confirmar(m.s.gerente, criado.orderId);
      c.igual(
        '200 CONFIRMED sem viagem',
        `${r.status} ${r.json?.outcome}`,
        '200 CONFIRMED',
      );
      c.nota(
        '"pago antes" (Pix/cartao online) nao roda na conta local: coberto no [I]',
      );
    },
  },
  {
    id: 'A6-auto',
    titulo: 'Loja online com aceite automatico: relogio desde o aceite',
    canal: 'loja',
    exclusivo: true,
    async fn(c, m) {
      try {
        // Regra da Loja (medido 16/11): "Aceite automatico e entrega nao podem
        // ficar ligados juntos" (400). A entrega sai durante o caso e volta no
        // fim.
        const liga = await m.chamar(m.s.gerente, 'PUT', '/v1/storefront/config', {
          corpo: { autoAccept: true, acceptsDelivery: false },
        });
        c.igual('aceite automatico ligado (entrega desligada)', liga.status, 200);
        const criado = await m.lojaOnline(c, {
          itens: [['pudim', 1]],
          aceitar: false,
        });
        if (criado.recusa)
          bloquear(`pedido publico respondeu ${criado.recusa.status}`);
        const ticket = await m.esperar(
          'aceite automatico',
          async () => {
            const [x] = await m.sql(
              'SELECT "orderId" FROM "PublicOrderTicket" WHERE "tenantId" = $1 AND "branchId" = $2 AND "id" = $3',
              [m.principal.tenantId, m.principal.branchId, criado.ticketId],
            );
            return x?.orderId ? x : null;
          },
          { prazoMs: 30_000 },
        );
        const [t] = await m.esperarComandas(ticket.orderId);
        m.prazoCerto(c, 'loja-auto', t, m.faixa.min, m.faixa.max);
      } finally {
        await m.chamar(m.s.gerente, 'PUT', '/v1/storefront/config', {
          corpo: { autoAccept: false },
        });
        const volta = await m.chamar(
          m.s.gerente,
          'PUT',
          '/v1/storefront/config',
          { corpo: { acceptsDelivery: true } },
        );
        if (volta.status !== 200)
          throw new Error(
            `a entrega da Loja nao voltou: ${volta.status} ${volta.texto.slice(0, 200)}`,
          );
      }
    },
  },
  {
    id: 'A8',
    titulo: 'Mesa: due e prazo nulos; confirmar da OFF_CLOCK',
    canal: 'mesa',
    async fn(c, m) {
      const { orderId } = await m.mesa(c, m.s.garcom, [
        ['pizzaCalabresa', 1],
        ['sucoDeCaju', 1],
      ]);
      const t = await m.esperarComandas(orderId);
      c.afirmar(
        'todas as comandas da mesa sem relogio',
        t.length >= 1 &&
          t.every((x) => x.readyDueAt === null && x.readyDeadlineAt === null),
        { medido: t.map((x) => [x.stationType, x.readyDueAt]) },
      );
      m.recusa(
        c,
        'confirmar a mesa',
        await m.confirmar(m.s.gerente, orderId),
        409,
        'ORDER_READY_OFF_CLOCK',
      );
    },
  },
  {
    id: 'A9',
    titulo:
      'iFood e 99Food, aceite manual, SEM viagem: relogio desde o aceite e confirmar no due real',
    canal: 'ifood+99food',
    async fn(c, m) {
      for (const [rotulo, criar] of [
        ['ifood', () => m.ifood(c, { tipo: 'RETIRADA' })],
        ['99food', () => m.noventaENove(c, { tipo: 'RETIRADA' })],
      ]) {
        const antes = await m.agoraDb();
        const { orderId } = await criar();
        const [t] = await m.esperarComandas(orderId);
        const desdeAceite =
          new Date(t.startedAt ?? t.createdAt).getTime() - antes.getTime();
        c.medir(`${rotulo}.inicioDepoisDoAceiteMs`, desdeAceite);
        m.prazoCerto(c, rotulo, t, m.faixa.min, m.faixa.max);
        await m.esperarDue(orderId);
        const r = await m.confirmar(m.s.gerente, orderId);
        c.igual(
          `${rotulo}: 200 CONFIRMED`,
          `${r.status} ${r.json?.outcome}`,
          '200 CONFIRMED',
        );
        c.igual(
          `${rotulo}: aviso PARTNER_SWEEP (retirada)`,
          r.json?.channelNotice,
          'PARTNER_SWEEP',
        );
      }
    },
  },
  {
    id: 'A9-parceiro',
    titulo: 'iFood aceito pelo parceiro: comanda com relogio',
    canal: 'ifood',
    async fn(c, m) {
      const { orderId } = await m.ifood(c, {
        tipo: 'RETIRADA',
        aceitar: false,
        aceitoPeloParceiro: true,
      });
      const t = await m.esperar(
        'comanda do pedido aceito pelo parceiro',
        async () => {
          const l = await m.comandas(orderId);
          return l.length ? l : null;
        },
        { prazoMs: ESPERA_POLLING_IFOOD_MS },
      );
      m.prazoCerto(c, 'aceite-parceiro', t[0], m.faixa.min, m.faixa.max);
    },
  },
  {
    id: 'A11',
    titulo:
      'Agendado iFood com preparationStartAt: TAKEOUT prazo = scheduledTo; DELIVERY prazo = scheduledTo - entrega',
    canal: 'ifood',
    async fn(c, m) {
      const agora = Date.now();
      const entregaEm = new Date(agora + 30 * MINUTO).toISOString();
      const preparoEm = new Date(agora + 20_000).toISOString();
      const pedidos = {};
      for (const tipo of ['TAKEOUT', 'DELIVERY']) {
        pedidos[tipo] = await m.ifood(c, {
          tipo: 'AGENDADO',
          agendado: { tipo, entregaEm, preparoEm, comPreparo: true },
        });
      }
      for (const tipo of ['TAKEOUT', 'DELIVERY']) {
        const { orderId } = pedidos[tipo];
        const [t] = await m.esperarComandas(orderId, m.principal, 180_000);
        const link = await m.vinculo(orderId);
        const agendado = new Date(link.scheduledTo).getTime();
        const prazoEsperado =
          tipo === 'TAKEOUT' ? agendado : agendado - m.faixa.extra * MINUTO;
        const inicio = new Date(t.startedAt ?? t.createdAt).getTime();
        const dueEsperado = Math.min(
          inicio + m.faixa.min * MINUTO,
          prazoEsperado,
        );
        const erroPrazo = Math.abs(
          new Date(t.readyDeadlineAt).getTime() - prazoEsperado,
        );
        const erroDue = Math.abs(
          new Date(t.readyDueAt).getTime() - dueEsperado,
        );
        c.medir(`${tipo}.erroPrazoMs`, erroPrazo);
        c.medir(`${tipo}.erroDueMs`, erroDue);
        c.afirmar(
          `${tipo}: prazo e due do agendado (ate 1 s)`,
          erroPrazo <= TOLERANCIA_MS && erroDue <= TOLERANCIA_MS,
          {
            medido: {
              scheduledTo: link.scheduledTo,
              prazo: t.readyDeadlineAt,
              due: t.readyDueAt,
              inicio: iso(inicio),
            },
          },
        );
      }
    },
  },
  {
    id: 'A20',
    titulo: 'Sem relogio: so servico (sem comanda) e iFood salao (INDOOR)',
    canal: 'painel+ifood',
    // Exclusivo: o pedido de salao do iFood, se nao materializa, segura a
    // pagina do polling (e os pedidos de todos os casos atras dele).
    exclusivo: true,
    async fn(c, m) {
      const so = await m.painel(c, { itens: [['taxaEmbalagem', 1]] });
      await esperar(1_500);
      const t0 = await m.comandas(so.orderId);
      c.igual('so servico: nenhuma comanda', t0.length, 0);
      const r = await m.confirmar(m.s.gerente, so.orderId, {
        ticketIds: [randomUUID()],
      });
      c.igual(
        'so servico: confirmar responde 200 ALREADY_READY sem escrita',
        `${r.status} ${r.json?.outcome}`,
        '200 ALREADY_READY',
      );
      const salao = await m.ifood(c, {
        tipo: 'SALAO',
        itens: [['pizzaCalabresa', 1]],
        recuperar: true,
      });
      if (salao.naoMaterializou) {
        c.medir('salaoRodadas', salao.rodadas);
        c.medir('pollingRecuperou', salao.recuperou);
        c.afirmar('o pedido de salao do iFood materializa', false, {
          medido: salao.rodadas.slice(0, 3).map((r) => ({
            status: r.status,
            errorCode: r.errorCode,
            mensagem: r.mensagem,
          })),
        });
        return;
      }
      const t1 = await m.esperarComandas(salao.orderId);
      c.afirmar(
        'iFood salao: comanda sem relogio',
        t1.every((x) => x.readyDueAt === null && x.readyDeadlineAt === null),
        { medido: t1.map((x) => x.readyDueAt) },
      );
      c.nota(
        'UNROUTED, venda de rua e PDV externo: [I]; PDV externo tambem no F18',
      );
    },
  },
  {
    id: 'A21',
    titulo:
      'Faixa trocada no meio do turno: vivas iguais, novas pela faixa nova',
    canal: 'painel',
    exclusivo: true,
    async fn(c, m) {
      const x = await m.painel(c);
      const [antes] = await m.esperarComandas(x.orderId);
      try {
        await m.mudarFaixa(3, 5);
        const y = await m.painel(c);
        const [novo] = await m.esperarComandas(y.orderId);
        const [depois] = await m.comandas(x.orderId);
        c.afirmar(
          'a viva nao mudou',
          String(depois.readyDueAt) === String(antes.readyDueAt) &&
            String(depois.readyDeadlineAt) === String(antes.readyDeadlineAt),
          {
            medido: {
              antes: [antes.readyDueAt, antes.readyDeadlineAt],
              depois: [depois.readyDueAt, depois.readyDeadlineAt],
            },
          },
        );
        m.prazoCerto(c, 'nova', novo, 3, 5);
      } finally {
        await m.mudarFaixa(1, 2);
      }
    },
  },
  {
    id: 'A27',
    titulo:
      'Agendado iFood criado 30 h antes: varredura elege, Tela de Tudo nao mostra, aviso aponta a cozinha',
    canal: 'ifood',
    async fn(c, m) {
      const agora = Date.now();
      const p = await m.ifood(c, {
        tipo: 'AGENDADO',
        agendado: {
          tipo: 'TAKEOUT',
          entregaEm: new Date(agora + 30 * MINUTO).toISOString(),
          preparoEm: new Date(agora + 20_000).toISOString(),
          comPreparo: true,
        },
      });
      await m.viajarCriacao(
        c,
        p.orderId,
        30 * 60 * MINUTO,
        'pedido criado 30 h antes (A27)',
      );
      await m.esperarComandas(p.orderId, m.principal, 180_000);
      const desde = new Date(Date.now() - 24 * 60 * MINUTO).toISOString();
      const lista = await m.chamar(
        m.s.gerente,
        'GET',
        `/orders?status=IN_PREPARATION&from=${encodeURIComponent(desde)}&limit=200`,
        {},
      );
      c.afirmar(
        'a lista da Tela de Tudo (24 h) nao traz o pedido',
        lista.status === 200 && !idsDaLista(lista.json).has(p.orderId),
        { medido: { status: lista.status } },
      );
      await m.passarDo(c, p.orderId, 'deadline', 3_000);
      const aviso = await m.esperar(
        'aviso ORDER_READY_OVERDUE',
        async () =>
          (await m.alertas(p.orderId)).filter((a) => a.status === 'OPEN')[0],
        { prazoMs: 3 * TIQUE_VIGIA_MS },
      );
      // O alvo e calculado na leitura (operational-alerts.service.ts, targetFor).
      const contextoDoAviso = await m.chamar(
        m.s.gerente,
        'GET',
        `/operational-alerts/${aviso.id}/context`,
        {},
      );
      const central = await m.chamar(
        m.s.gerente,
        'GET',
        '/operational-alerts',
        {},
      );
      const daLista = (
        Array.isArray(central.json)
          ? central.json
          : (central.json?.data ?? central.json?.alerts ?? [])
      ).find((a) => a.id === aviso.id);
      const secao =
        acharChave(daLista?.target, 'section') ??
        acharChave(contextoDoAviso.json, 'section') ??
        acharChave(aviso.metadata, 'section');
      c.medir('alvoDoAviso', secao ?? null);
      c.igual(
        'o aviso aponta para a cozinha (section kitchen)',
        secao,
        'kitchen',
      );
      await m.prontoPorPraca(p.orderId);
      await m.esperar(
        'readyToPickup pela varredura',
        async () =>
          (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup'))
            .length >= 1,
        { prazoMs: ESPERA_VARREDURA_MS, intervaloMs: 3_000 },
      );
      await esperar(10_000);
      c.igual(
        'a varredura avisou uma vez',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        1,
      );
    },
  },
  {
    id: 'A28',
    titulo:
      'Alteracao de pedido READY: remocao sem relogio e pedido segue READY; acrescimo com plano de agora',
    canal: 'painel',
    async fn(c, m) {
      const a = await m.painel(c, {
        itens: [
          ['pizzaCalabresa', 1],
          ['batata', 1],
        ],
      });
      await m.esperarComandas(a.orderId);
      c.igual(
        'remocao: confirmar EARLY',
        (await m.confirmar(m.s.gerente, a.orderId, { intent: 'EARLY' })).status,
        200,
      );
      const remocao = await m.chamar(
        m.s.gerente,
        'POST',
        `/orders/${a.orderId}/amend`,
        {
          corpo: {
            items: m.itensPainel([['pizzaCalabresa', 1]]),
            reason: 'Cliente tirou a batata',
          },
        },
      );
      c.afirmar('remocao aceita', remocao.status < 300, {
        medido: { status: remocao.status, codigo: remocao.codigo },
      });
      const tRem = await m.comandas(a.orderId);
      const novas = tRem.filter((t) => t.changeKind);
      c.afirmar(
        'a comanda da remocao nasce sem relogio',
        novas.every((t) => t.readyDueAt === null),
        { medido: novas.map((t) => [t.changeKind, t.status, t.readyDueAt]) },
      );
      c.igual(
        'o pedido segue READY',
        (await m.pedido(a.orderId)).status,
        'READY',
      );
      await esperar(2 * TIQUE_VIGIA_MS + 2_000);
      c.igual(
        'nenhum aviso de pronto vencido',
        (await m.alertas(a.orderId)).length,
        0,
      );

      const b = await m.painel(c, { itens: [['pizzaCalabresa', 1]] });
      await m.esperarComandas(b.orderId);
      await m.confirmar(m.s.gerente, b.orderId, { intent: 'EARLY' });
      const acrescimo = await m.chamar(
        m.s.gerente,
        'POST',
        `/orders/${b.orderId}/amend`,
        {
          corpo: {
            items: m.itensPainel([
              ['pizzaCalabresa', 1],
              ['pudim', 1],
            ]),
            reason: 'Cliente pediu pudim',
          },
        },
      );
      c.afirmar('acrescimo aceito', acrescimo.status < 300, {
        medido: { status: acrescimo.status, codigo: acrescimo.codigo },
      });
      const viva = (await m.vivas(b.orderId))[0];
      c.afirmar('o acrescimo abre comanda viva', Boolean(viva), {
        medido: (await m.comandas(b.orderId)).map((t) => [
          t.status,
          t.changeKind,
        ]),
      });
      if (viva) m.prazoCerto(c, 'acrescimo', viva, m.faixa.min, m.faixa.max);
    },
  },
  {
    id: 'A29',
    titulo:
      'Filial sem linha de BranchSettings: padroes 20/40/20, a leitura nao grava, aviso em AT_DEADLINE e resolve sendo o unico pedido (H5)',
    canal: 'segunda-filial',
    async fn(c, m) {
      // Medido 16/11: com ALERTS_ENGINE_ENABLED o motor de alertas recria a
      // linha a cada varredura (10 s; alerts-engine.service.ts chama
      // ensureBranchSettings para TODA filial). A filial "sem linha" so vive
      // entre duas varreduras. Entao: apaga (SQL, tenantId e branchId), le o
      // ready-clock NA HORA e conta; a corrida com o motor (janela de ms) e
      // repetida ate 3 vezes, e so 3 de 3 com a linha reprovam a leitura.
      const apagar = async () =>
        (
          await m.banco.query(
            'DELETE FROM "BranchSettings" WHERE "tenantId" = $1 AND "branchId" = $2',
            [m.segunda.tenantId, m.segunda.branchId],
          )
        ).rowCount;
      c.medir('linhasNoInicio', await m.linhasBranchSettings(m.segunda));
      let relogio;
      let depoisDaLeitura = null;
      const tentativas = [];
      for (let i = 0; i < 3; i += 1) {
        const apagadas = await apagar();
        const antes = await m.linhasBranchSettings(m.segunda);
        relogio = await m.relogio(m.s.dono2);
        depoisDaLeitura = await m.linhasBranchSettings(m.segunda);
        tentativas.push({ apagadas, antes, depoisDaLeitura });
        if (antes === 0 && depoisDaLeitura === 0) break;
      }
      c.medir('tentativas', tentativas);
      c.nota(
        'atalho: linha de BranchSettings da segunda filial apagada por SQL (tenantId e branchId) antes de cada leitura',
      );
      c.afirmar(
        'ready-clock com os padroes',
        relogio.status === 200 &&
          relogio.json?.prepMinutes?.min === 20 &&
          relogio.json?.prepMinutes?.max === 40 &&
          relogio.json?.lateAfterMinutes === 20 &&
          relogio.json?.overdueAlert === 'AT_DEADLINE',
        { medido: relogio.json },
      );
      c.igual('ler o ready-clock nao cria a linha', depoisDaLeitura, 0);
      // Quem recria a linha sem ninguem tocar: o motor de alertas (medido).
      await apagar();
      await esperar(TIQUE_VIGIA_MS + 2_000);
      c.medir(
        'linhaRecriadaSemToqueEm12s',
        await m.linhasBranchSettings(m.segunda),
      );
      const p = await m.painelSegunda(c);
      const [t] = await m.esperarComandas(p.orderId, m.segunda);
      m.prazoCerto(c, 'padroes', t, 20, 40);
      const linhas = await m.linhasBranchSettings(m.segunda);
      c.medir('linhaDepoisDoPedidoDireto', linhas);
      if (linhas > 0) {
        c.nota(
          'o pedido direto cria a linha (ensureBranchSettings em direct-order.service.ts); o relogio usou os mesmos padroes',
        );
        await m.sql(
          'DELETE FROM "BranchSettings" WHERE "tenantId" = $1 AND "branchId" = $2',
          [m.segunda.tenantId, m.segunda.branchId],
        );
        c.nota(
          'atalho: linha apagada de novo por SQL (tenantId e branchId) para o vigia ler o COALESCE',
        );
      }
      await m.passarDo(c, p.orderId, 'deadline', 3_000, m.segunda);
      const aviso = await m.esperar(
        'aviso na filial sem linha',
        async () =>
          (await m.alertas(p.orderId, m.segunda)).find(
            (a) => a.status === 'OPEN',
          ),
        { prazoMs: 3 * TIQUE_VIGIA_MS },
      );
      c.afirmar('o aviso nasce no prazo (AT_DEADLINE)', Boolean(aviso), {
        medido: aviso?.createdAt,
      });
      const r = await m.confirmar(m.s.dono2, p.orderId, { escopo: m.segunda });
      c.igual('confirmar 200', r.status, 200);
      const resolvido = await m
        .esperar(
          'aviso resolvido sendo o unico pedido da filial',
          async () =>
            (await m.alertas(p.orderId, m.segunda)).every(
              (a) => a.status === 'RESOLVED',
            ) || null,
          { prazoMs: 3 * TIQUE_VIGIA_MS },
        )
        .catch(() => false);
      c.afirmar(
        'o aviso resolve no pronto (unico pedido da filial)',
        resolvido === true,
        {
          medido: (await m.alertas(p.orderId, m.segunda)).map((a) => a.status),
        },
      );
    },
  },

  /* --------------------------- C. confirmar --------------------------- */
  {
    id: 'C1',
    titulo: 'Confirmar todas as vivas: READY, TIME_CONFIRMED, autor, auditoria',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c, {
        itens: [
          ['xSalada', 1],
          ['sucoDeCaju', 1],
        ],
      });
      await m.esperarComandas(orderId);
      await m.passarDo(c, orderId, 'due', 3_000);
      const r = await m.confirmar(m.s.gerente, orderId);
      c.igual(
        '200 CONFIRMED',
        `${r.status} ${r.json?.outcome}`,
        '200 CONFIRMED',
      );
      const t = await m.comandas(orderId);
      c.afirmar(
        'cozinha e bar READY TIME_CONFIRMED com o autor',
        t.length === 2 &&
          t.every(
            (x) =>
              x.status === 'READY' &&
              x.readyHow === 'TIME_CONFIRMED' &&
              x.readyAt &&
              x.readyById === m.conta.usuarios.gerente.userId,
          ),
        {
          medido: t.map((x) => [
            x.stationType,
            x.status,
            x.readyHow,
            Boolean(x.readyAt),
          ]),
        },
      );
      c.afirmar(
        'a resposta traz o nome de quem confirmou',
        (r.json?.tickets || []).every(
          (x) => typeof x.readyByName === 'string' && x.readyByName.length > 0,
        ),
        { medido: (r.json?.tickets || []).map((x) => x.readyByName) },
      );
      c.igual(
        'uma auditoria do confirmar',
        (await m.auditoria(orderId, 'kitchen.order_ready_confirmed')).length,
        1,
      );
      c.igual('pedido READY', (await m.pedido(orderId)).status, 'READY');
    },
  },
  {
    id: 'C4',
    titulo: 'Ja estava pronto: ALREADY_READY sem escrita nem auditoria',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      const t = await m.esperarComandas(orderId);
      await m.confirmar(m.s.gerente, orderId, { intent: 'EARLY' });
      const antes = await m.comandas(orderId);
      const r = await m.confirmar(m.s.gerente, orderId, {
        ticketIds: t.map((x) => x.id),
      });
      c.igual(
        '200 ALREADY_READY',
        `${r.status} ${r.json?.outcome}`,
        '200 ALREADY_READY',
      );
      const depois = await m.comandas(orderId);
      c.igual(
        'nada reescrito (updatedAt igual)',
        JSON.stringify(depois.map((x) => x.updatedAt)),
        JSON.stringify(antes.map((x) => x.updatedAt)),
      );
      c.igual(
        'uma auditoria so',
        (await m.auditoria(orderId, 'kitchen.order_ready_confirmed')).length,
        1,
      );
    },
  },
  {
    id: 'C5',
    titulo: 'Cancelado antes do confirmar: 409 ORDER_READY_CANCELLED',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      const t = await m.esperarComandas(orderId);
      const anulado = await m.chamar(
        m.s.gerente,
        'POST',
        `/orders/${orderId}/void`,
        { corpo: { reason: 'Cliente desistiu (teste)' } },
      );
      c.afirmar('pedido anulado', anulado.status < 300, {
        medido: { status: anulado.status, codigo: anulado.codigo },
      });
      m.recusa(
        c,
        'confirmar o cancelado',
        await m.confirmar(m.s.gerente, orderId, {
          ticketIds: t.map((x) => x.id),
        }),
        409,
        'ORDER_READY_CANCELLED',
      );
    },
  },
  {
    id: 'C6',
    titulo: 'Acrescimo durante a espera: 409 TICKETS_CHANGED, nada gravado',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      const vistos = (await m.esperarComandas(orderId)).map((t) => t.id);
      const r0 = await m.chamar(
        m.s.gerente,
        'POST',
        `/orders/${orderId}/amend`,
        {
          corpo: {
            items: m.itensPainel([
              ['pizzaCalabresa', 1],
              ['pudim', 1],
            ]),
            reason: 'Acrescimo na espera',
          },
        },
      );
      c.afirmar('acrescimo aceito', r0.status < 300, { medido: r0.status });
      m.recusa(
        c,
        'confirmar com a lista velha',
        await m.confirmar(m.s.gerente, orderId, { ticketIds: vistos }),
        409,
        'ORDER_READY_TICKETS_CHANGED',
      );
      c.afirmar(
        'nenhuma comanda READY',
        (await m.comandas(orderId)).every((t) => t.status !== 'READY'),
        {},
      );
    },
  },
  {
    id: 'C7',
    titulo:
      'Permissoes: 403 do guarda sem as duas; 403 BAR para a cozinha; bebida pronta -> a cozinha confirma',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c, {
        itens: [
          ['xSalada', 1],
          ['sucoDeCaju', 1],
        ],
      });
      await m.esperarComandas(orderId);
      await m.passarDo(c, orderId, 'due', 3_000);
      const chave = `rc-c7-${randomUUID()}`;
      const caixa = await m.confirmar(m.s.caixaTudo, orderId, { chave });
      c.igual('Caixa da Tela de Tudo: 403', caixa.status, 403);
      c.igual(
        '403 do guarda (mensagem do PermissionGuard)',
        mensagemDe(caixa.json),
        'Permissão insuficiente',
      );
      c.igual('sem recibo de idempotencia', await m.recibosDaChave(chave), 0);
      c.igual(
        'garcom: 403',
        (await m.confirmar(m.s.garcom, orderId)).status,
        403,
      );
      const cozinha = await m.confirmar(m.s.cozinha, orderId);
      m.recusa(
        c,
        'cozinha com bebida viva',
        cozinha,
        403,
        'ORDER_READY_STATION_FORBIDDEN',
      );
      c.igual(
        'praca BAR na recusa',
        acharChave(cozinha.json, 'station'),
        'BAR',
      );
      await m.prontoPorPraca(orderId, 'bar');
      const depois = await m.confirmar(m.s.cozinha, orderId);
      c.igual(
        'bebida pronta: a cozinha confirma',
        `${depois.status} ${depois.json?.outcome}`,
        '200 CONFIRMED',
      );
    },
  },
  {
    id: 'C8',
    titulo: 'Fora do relogio (mesa): 409 ORDER_READY_OFF_CLOCK sem escrita',
    canal: 'mesa',
    async fn(c, m) {
      const { orderId } = await m.mesa(c, m.s.garcom, [['xSalada', 1]]);
      const antes = await m.esperarComandas(orderId);
      m.recusa(
        c,
        'confirmar fora do relogio',
        await m.confirmar(m.s.gerente, orderId),
        409,
        'ORDER_READY_OFF_CLOCK',
      );
      const depois = await m.comandas(orderId);
      c.igual(
        'nada reescrito',
        JSON.stringify(depois.map((t) => [t.status, t.updatedAt])),
        JSON.stringify(antes.map((t) => [t.status, t.updatedAt])),
      );
      c.igual(
        'nenhuma auditoria do confirmar',
        (await m.auditoria(orderId, 'kitchen.order_ready_confirmed')).length,
        0,
      );
    },
  },
  {
    id: 'C12',
    titulo: 'Mesma Idempotency-Key: mesma resposta; corpo diferente recusa',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      const ids = (await m.esperarComandas(orderId)).map((t) => t.id);
      await m.passarDo(c, orderId, 'due', 3_000);
      const chave = `rc-c12-${randomUUID()}`;
      const r1 = await m.confirmar(m.s.gerente, orderId, {
        ticketIds: ids,
        chave,
      });
      const r2 = await m.confirmar(m.s.gerente, orderId, {
        ticketIds: ids,
        chave,
      });
      c.igual('repeticao: mesmo status', r2.status, r1.status);
      c.igual('repeticao: mesmo desfecho', r2.json?.outcome, r1.json?.outcome);
      c.igual(
        'repeticao: mesmas comandas e readyAt',
        JSON.stringify((r2.json?.tickets || []).map((t) => [t.id, t.readyAt])),
        JSON.stringify((r1.json?.tickets || []).map((t) => [t.id, t.readyAt])),
      );
      c.igual(
        'uma auditoria',
        (await m.auditoria(orderId, 'kitchen.order_ready_confirmed')).length,
        1,
      );
      const r3 = await m.confirmar(m.s.gerente, orderId, {
        ticketIds: ids,
        chave,
        intent: 'EARLY',
      });
      c.medir('corpoDiferente', {
        status: r3.status,
        codigo: r3.codigo ?? null,
      });
      c.afirmar(
        'mesma chave com corpo diferente recusa (4xx)',
        r3.status >= 400 && r3.status < 500,
        { medido: { status: r3.status, codigo: r3.codigo } },
      );
    },
  },
  {
    id: 'C13',
    titulo: 'Outra conta: 404 ORDER_NOT_FOUND',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      const ids = (await m.esperarComandas(orderId)).map((t) => t.id);
      m.recusa(
        c,
        'dono da outra conta confirma',
        await m.confirmar(m.s.dono2, orderId, { ticketIds: ids }),
        404,
        'ORDER_NOT_FOUND',
      );
      m.recusa(
        c,
        'dono da outra conta da +5',
        await m.adiar(m.s.dono2, orderId, { ticketIds: ids }),
        404,
        'ORDER_NOT_FOUND',
      );
      c.afirmar(
        'nada mudou no pedido',
        (await m.comandas(orderId)).every(
          (t) => t.status === 'IN_PREPARATION' && !t.readySnoozedAt,
        ),
        {},
      );
    },
  },
  {
    id: 'C18',
    titulo: 'iFood com cliente pedindo cancelamento: HELD e 0 readyToPickup',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'ENTREGA_IFOOD' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.esperarFilaIfood(p.externo);
      await m.falso(`/_sim/ifood/consumer-cancel/${p.externo}`, {
        motivo: 'Cliente desistiu do pedido',
      });
      await m.esperarEventoNaLinha(
        p.orderId,
        'CONSUMER_CANCELLATION_REQUESTED',
      );
      await m.passarDo(c, p.orderId, 'due', 3_000);
      const r = await m.confirmar(m.s.gerente, p.orderId);
      c.igual('200', r.status, 200);
      c.igual('aviso HELD', r.json?.channelNotice, 'HELD');
      c.igual(
        'nenhuma linha READY_TO_PICKUP',
        (await m.diario(p.orderId, 'READY_TO_PICKUP')).length,
        0,
      );
      await esperar(20_000);
      c.igual(
        '0 readyToPickup no iFood falso',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        0,
      );
    },
  },

  /* ----------------------------- D. +5 ------------------------------- */
  {
    id: 'D1',
    titulo:
      '+5 no "deve estar pronto": due = agora + 5, status e prazo intactos; D3 segundo aparelho ALREADY_SNOOZED',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      await m.esperarComandas(orderId);
      await m.passarDo(c, orderId, 'due', 3_000);
      const [antes] = await m.vivas(orderId);
      const r = await m.adiar(m.s.gerente, orderId);
      c.igual('200 SNOOZED', `${r.status} ${r.json?.outcome}`, '200 SNOOZED');
      const [depois] = await m.comandas(orderId);
      const empurrao =
        new Date(depois.readyDueAt).getTime() -
        new Date(r.json?.serverNow).getTime();
      c.medir('dueMenosAgoraMs', empurrao);
      c.afirmar(
        'due = agora + 5 min (ate 1 s)',
        Math.abs(empurrao - 5 * MINUTO) <= TOLERANCIA_MS,
        { medido: empurrao },
      );
      c.igual(
        'readySnoozedFromAt = due anterior',
        String(depois.readySnoozedFromAt),
        String(antes.readyDueAt),
      );
      c.igual(
        'prazo intacto',
        String(depois.readyDeadlineAt),
        String(antes.readyDeadlineAt),
      );
      c.igual('status intacto', depois.status, antes.status);
      c.igual('readyAt continua nulo', depois.readyAt, null);
      c.igual(
        'uma auditoria do +5',
        (await m.auditoria(orderId, 'kitchen.order_ready_snoozed')).length,
        1,
      );
      c.igual(
        'nenhum comando ao parceiro',
        (await m.diario(orderId)).length,
        0,
      );
      const r2 = await m.adiar(m.s.gerente, orderId);
      c.igual(
        'D3: segundo +5 = ALREADY_SNOOZED',
        `${r2.status} ${r2.json?.outcome}`,
        '200 ALREADY_SNOOZED',
      );
      const [terceiro] = await m.comandas(orderId);
      c.igual(
        'D3: sem escrita',
        String(terceiro.updatedAt),
        String(depois.updatedAt),
      );
    },
  },
  {
    id: 'D3',
    titulo:
      '+5 em dois aparelhos ao mesmo tempo: um SNOOZED e um ALREADY_SNOOZED',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      await m.esperarComandas(orderId);
      await m.passarDo(c, orderId, 'due', 3_000);
      const [a, b] = await Promise.all([
        m.adiar(m.s.gerente, orderId),
        m.adiar(m.s.cozinha, orderId),
      ]);
      const desfechos = [a, b]
        .map((r) => `${r.status} ${r.json?.outcome ?? r.codigo}`)
        .sort();
      c.medir('desfechos', desfechos);
      c.afirmar(
        'um SNOOZED e um ALREADY_SNOOZED (ou CONCURRENT)',
        desfechos.includes('200 SNOOZED') &&
          desfechos.some(
            (d) =>
              d === '200 ALREADY_SNOOZED' ||
              d.includes('ORDER_READY_CONCURRENT'),
          ),
        { medido: desfechos },
      );
      c.igual(
        'uma auditoria do +5',
        (await m.auditoria(orderId, 'kitchen.order_ready_snoozed')).length,
        1,
      );
    },
  },
  {
    id: 'D4',
    titulo: 'Desfazer o +5 em 2,4 s: volta o due',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      await m.esperarComandas(orderId);
      await m.passarDo(c, orderId, 'due', 3_000);
      const [antes] = await m.vivas(orderId);
      const r = await m.adiar(m.s.gerente, orderId);
      await esperar(1_000);
      const u = await m.desfazer(m.s.gerente, orderId, r.json?.snoozeToken);
      c.igual('200 UNDONE', `${u.status} ${u.json?.outcome}`, '200 UNDONE');
      const [depois] = await m.comandas(orderId);
      c.igual(
        'due de volta',
        String(depois.readyDueAt),
        String(antes.readyDueAt),
      );
      c.afirmar(
        'campos do +5 limpos',
        depois.readySnoozedAt === null && depois.readySnoozedFromAt === null,
        { medido: [depois.readySnoozedAt, depois.readySnoozedFromAt] },
      );
      c.igual(
        'auditoria do desfazer',
        (await m.auditoria(orderId, 'kitchen.order_ready_snooze_undone'))
          .length,
        1,
      );
    },
  },

  /* --------------------------- F. canais ----------------------------- */
  {
    id: 'F1',
    titulo: 'iFood retirada: PARTNER_SWEEP e exatamente 1 readyToPickup',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'RETIRADA' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.passarDo(c, p.orderId, 'due', 3_000);
      const r = await m.confirmar(m.s.gerente, p.orderId);
      c.igual('aviso PARTNER_SWEEP', r.json?.channelNotice, 'PARTNER_SWEEP');
      await m.esperar(
        'readyToPickup da varredura',
        async () =>
          (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup'))
            .length >= 1,
        { prazoMs: ESPERA_VARREDURA_MS, intervaloMs: 3_000 },
      );
      await esperar(15_000);
      c.igual(
        'exatamente 1 readyToPickup',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        1,
      );
      const link = await m.esperarStatusExterno(p.orderId, [
        'READY',
        'RTP',
        'READY_TO_PICKUP',
      ]);
      c.medir('statusExterno', link.externalStatus);
    },
  },
  {
    id: 'F2',
    titulo:
      'iFood salao: fora do relogio; a varredura avisa no pronto por praca',
    canal: 'ifood',
    // Exclusivo pelo mesmo motivo do A20 (pedido de salao e o polling).
    exclusivo: true,
    async fn(c, m) {
      const p = await m.ifood(c, {
        tipo: 'SALAO',
        itens: [['pizzaCalabresa', 1]],
        recuperar: true,
      });
      if (p.naoMaterializou) {
        c.medir('salaoRodadas', p.rodadas);
        c.medir('pollingRecuperou', p.recuperou);
        c.afirmar('o pedido de salao do iFood materializa', false, {
          medido: p.rodadas.slice(0, 3).map((r) => ({
            status: r.status,
            errorCode: r.errorCode,
            mensagem: r.mensagem,
          })),
        });
        return;
      }
      const t = await m.esperarComandas(p.orderId);
      c.afirmar(
        'sem relogio',
        t.every((x) => x.readyDueAt === null),
        {},
      );
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.prontoPorPraca(p.orderId);
      await m.esperar(
        'readyToPickup do salao',
        async () =>
          (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup'))
            .length >= 1,
        { prazoMs: ESPERA_VARREDURA_MS, intervaloMs: 3_000 },
      );
      await esperar(10_000);
      c.igual(
        '1 readyToPickup',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        1,
      );
    },
  },
  {
    id: 'F3',
    titulo:
      'iFood com motoboy da loja: 0 chamadas no toque; 1 dispatch na saida',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'ENTREGA_LOJA' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.passarDo(c, p.orderId, 'due', 3_000);
      const r = await m.confirmar(m.s.gerente, p.orderId);
      c.igual('aviso ON_DISPATCH', r.json?.channelNotice, 'ON_DISPATCH');
      await esperar(15_000);
      c.igual(
        '0 readyToPickup',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        0,
      );
      c.igual(
        '0 dispatch antes da saida',
        (await m.chamadasDoFalso('ifood', p.externo, 'dispatch')).length,
        0,
      );
      const d = await m.despachar(m.s.gerente, p.orderId);
      c.afirmar('saida aceita', d.status < 300, {
        medido: { status: d.status, codigo: d.codigo },
      });
      await m.esperar(
        'dispatch no iFood falso',
        async () =>
          (await m.chamadasDoFalso('ifood', p.externo, 'dispatch')).length >= 1,
        { prazoMs: 60_000, intervaloMs: 2_000 },
      );
      c.igual(
        '1 dispatch',
        (await m.chamadasDoFalso('ifood', p.externo, 'dispatch')).length,
        1,
      );
    },
  },
  {
    id: 'F4',
    titulo:
      'iFood com entregador do iFood: IFOOD_COURIER_QUEUED e 1 readyToPickup na transacao do toque',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'ENTREGA_IFOOD' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.passarDo(c, p.orderId, 'due', 3_000);
      const r = await m.confirmar(m.s.gerente, p.orderId);
      c.igual(
        'aviso IFOOD_COURIER_QUEUED',
        r.json?.channelNotice,
        'IFOOD_COURIER_QUEUED',
      );
      const linhas = await m.diario(p.orderId, 'READY_TO_PICKUP');
      c.igual(
        'uma linha READY_TO_PICKUP logo depois do toque',
        linhas.length,
        1,
      );
      c.igual(
        'pedida pelo pronto confirmado',
        linhas[0]?.requestedBy,
        'pronto-confirmado',
      );
      await m.esperar(
        'readyToPickup no iFood falso',
        async () =>
          (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup'))
            .length >= 1,
        { prazoMs: 60_000, intervaloMs: 2_000 },
      );
      await esperar(10_000);
      c.igual(
        'exatamente 1 readyToPickup',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        1,
      );
    },
  },
  {
    id: 'F5',
    titulo: 'F4 com recusa 4xx: o "Avisar" reenvia (linha nova com epoch)',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'ENTREGA_IFOOD' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      // Linha do tempo real: o preparo comeca (START_PREPARATION da varredura
      // de producao) antes do pronto. Com a viagem, o confirmar caia ANTES da
      // varredura e o START_PREPARATION nascia depois do READY_TO_PICKUP
      // recusado: as duas linhas se seguravam (defeito T-1 do relatorio,
      // reproduzido a parte). Aqui o caso mede o reenvio do F5.
      await m.esperarComando(p.orderId, 'START_PREPARATION', 'SUCCEEDED');
      await m.falso('/_sim/falha', {
        parceiro: 'ifood',
        caminho: `/order/v1.0/orders/${p.externo}/readyToPickup`,
        status: 400,
        vezes: 1,
        corpo: { code: 'BadRequest', message: 'falha simulada' },
      });
      await m.passarDo(c, p.orderId, 'due', 3_000);
      c.igual(
        'aviso IFOOD_COURIER_QUEUED',
        (await m.confirmar(m.s.gerente, p.orderId)).json?.channelNotice,
        'IFOOD_COURIER_QUEUED',
      );
      const falhou = await m.esperarComando(
        p.orderId,
        'READY_TO_PICKUP',
        ['REJECTED', 'FAILED', 'ABANDONED'],
        90_000,
      );
      c.medir('statusDaFalha', falhou.status);
      const a = await m.avisarCanal(m.s.gerente, p.orderId);
      c.igual('Avisar: 202', a.status, 202);
      c.igual('Avisar: resent true', a.json?.resent, true);
      const ok = await m.esperarComando(
        p.orderId,
        'READY_TO_PICKUP',
        'SUCCEEDED',
        90_000,
      );
      const linhas = await m.diario(p.orderId, 'READY_TO_PICKUP');
      c.igual('duas linhas no diario', linhas.length, 2);
      c.afirmar(
        'chaves diferentes (epoch)',
        new Set(linhas.map((l) => l.idempotencyKey)).size === 2,
        { medido: linhas.map((l) => l.idempotencyKey) },
      );
      c.medir('ultima', ok.status);
      c.igual(
        '2 readyToPickup no falso (recusado + aceito)',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        2,
      );
    },
  },
  {
    id: 'X-H-2',
    titulo:
      'Regressao H-2: pronto recusado ANTES do START_PREPARATION; o "Avisar" e o preparo saem',
    canal: 'ifood',
    async fn(c, m) {
      // O formato do defeito pede o pronto ANTES da varredura de producao
      // (corrida de cerca de 1 s depois do aceite): ate 4 pedidos, ate o
      // START_PREPARATION nascer DEPOIS do READY_TO_PICKUP recusado.
      let p;
      let formato = false;
      let tentativas = 0;
      while (!formato && tentativas < 4) {
        tentativas += 1;
        p = await m.ifood(c, { tipo: 'ENTREGA_IFOOD' });
        await m.esperar(
          `ACCEPT_ORDER SUCCEEDED do pedido ${p.orderId}`,
          async () =>
            (await m.diario(p.orderId, 'ACCEPT_ORDER')).some(
              (l) => l.status === 'SUCCEEDED',
            ),
          { prazoMs: 60_000, intervaloMs: 50 },
        );
        await m.falso('/_sim/falha', {
          parceiro: 'ifood',
          caminho: `/order/v1.0/orders/${p.externo}/readyToPickup`,
          status: 400,
          vezes: 1,
          corpo: { code: 'BadRequest', message: 'falha simulada' },
        });
        const r = await m.confirmar(m.s.gerente, p.orderId, {
          intent: 'EARLY',
        });
        c.igual(
          `aviso IFOOD_COURIER_QUEUED (pedido ${tentativas})`,
          r.json?.channelNotice,
          'IFOOD_COURIER_QUEUED',
        );
        await m.esperarComando(
          p.orderId,
          'READY_TO_PICKUP',
          ['REJECTED', 'FAILED', 'ABANDONED'],
          90_000,
        );
        const linhas = await m.esperar(
          `START_PREPARATION no diario do pedido ${p.orderId}`,
          async () => {
            const d = await m.diario(p.orderId);
            return d.some((l) => l.type === 'START_PREPARATION') ? d : null;
          },
          { prazoMs: 60_000, intervaloMs: 1_000 },
        );
        formato =
          linhas.findIndex((l) => l.type === 'START_PREPARATION') >
          linhas.findIndex((l) => l.type === 'READY_TO_PICKUP');
      }
      c.medir('pedidosAteOFormato', tentativas);
      if (!formato)
        throw new Bloqueio(
          'em 4 pedidos o START_PREPARATION nasceu antes do pronto (corrida): o formato do H-2 nao se formou',
        );
      c.igual(
        'START_PREPARATION segurado pela recusa antes do Avisar',
        (await m.diario(p.orderId, 'START_PREPARATION'))[0]?.status,
        'PENDING',
      );
      const a = await m.avisarCanal(m.s.gerente, p.orderId);
      c.igual('Avisar: 202', a.status, 202);
      c.igual('Avisar: resent true', a.json?.resent, true);
      await m.esperar(
        'reenvio do READY_TO_PICKUP SUCCEEDED',
        async () => {
          const l = await m.diario(p.orderId, 'READY_TO_PICKUP');
          return l.length === 2 && l[1].status === 'SUCCEEDED';
        },
        { prazoMs: 90_000, intervaloMs: 1_500 },
      );
      await m.esperarComando(
        p.orderId,
        'START_PREPARATION',
        'SUCCEEDED',
        90_000,
      );
      c.medir(
        'diario',
        (await m.diario(p.orderId)).map((l) => `${l.type}:${l.status}`),
      );
      c.igual(
        '2 readyToPickup no falso (recusado + reenvio)',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        2,
      );
      c.igual(
        '1 startPreparation no falso',
        (await m.chamadasDoFalso('ifood', p.externo, 'startPreparation'))
          .length,
        1,
      );
    },
  },
  {
    id: 'F7',
    titulo:
      '99Food retirada: varredura -> /order/ready -> eco READY; nenhum "iFood"',
    canal: '99food',
    async fn(c, m) {
      const p = await m.noventaENove(c, { tipo: 'RETIRADA' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.passarDo(c, p.orderId, 'due', 3_000);
      const r = await m.confirmar(m.s.gerente, p.orderId);
      c.igual('aviso PARTNER_SWEEP', r.json?.channelNotice, 'PARTNER_SWEEP');
      c.afirmar(
        'nenhum "iFood" na resposta',
        !JSON.stringify(r.json ?? {}).includes('iFood'),
        {},
      );
      await m.esperar(
        '/order/ready na 99Food',
        async () =>
          (
            await m.chamadasDoFalso(
              '99food',
              p.externo,
              '/v1/order/order/ready',
            )
          ).length >= 1,
        { prazoMs: ESPERA_VARREDURA_MS, intervaloMs: 3_000 },
      );
      await esperar(10_000);
      c.igual(
        '1 /order/ready',
        (await m.chamadasDoFalso('99food', p.externo, '/v1/order/order/ready'))
          .length,
        1,
      );
      const link = await m.esperarStatusExterno(p.orderId, ['READY'], 45_000);
      c.igual('eco orderReady -> READY', link.externalStatus, 'READY');
    },
  },
  {
    id: 'F8',
    titulo:
      '99Food com entregador da 99Food: 0 /order/ready no confirmar, 1 no "Avisar a 99Food"; M6 eco',
    canal: '99food',
    async fn(c, m) {
      await fluxoEntregador99(c, m);
    },
  },
  {
    id: 'F9',
    titulo:
      '99Food entrega da loja: manual 409 OWN_FLEET; 1 /order/ready na saida',
    canal: '99food',
    async fn(c, m) {
      await fluxoEntregaPropria99(c, m);
    },
  },
  {
    id: 'F10',
    titulo: 'Loja online entrega: o rastreio so diz PRONTO depois do toque',
    canal: 'loja',
    async fn(c, m) {
      const criado = await m.lojaOnline(c, {
        fulfillment: 'DELIVERY',
        itens: [['pizzaCalabresa', 1]],
      });
      if (criado.recusa)
        bloquear(
          `entrega publica respondeu ${criado.recusa.status} ${criado.recusa.codigo ?? ''}: exige cotacao/endereco e localizacao da filial (${criado.recusa.texto.slice(0, 160)})`,
        );
      await m.esperarComandas(criado.orderId);
      const antes = await m.rastreio(criado.trackingToken);
      c.medir('etapaAntes', antes.etapa);
      c.afirmar(
        'antes do toque nao diz PRONTO',
        antes.etapa !== 'PRONTO' && antes.etapa !== 'PRONTO_PARA_RETIRAR',
        { medido: antes.etapa },
      );
      await m.passarDo(c, criado.orderId, 'due', 3_000);
      await m.confirmar(m.s.gerente, criado.orderId);
      const depois = await m.rastreio(criado.trackingToken);
      c.igual('depois do toque: PRONTO', depois.etapa, 'PRONTO');
    },
  },
  {
    id: 'F11',
    titulo: 'Loja online retirada: PRONTO_PARA_RETIRAR so depois do toque',
    canal: 'loja',
    async fn(c, m) {
      const criado = await m.lojaOnline(c, {
        fulfillment: 'PICKUP',
        itens: [['pudim', 1]],
      });
      if (criado.recusa)
        bloquear(`pedido publico respondeu ${criado.recusa.status}`);
      await m.esperarComandas(criado.orderId);
      const antes = await m.rastreio(criado.trackingToken);
      c.igual('rastreio responde', antes.resposta.status, 200);
      c.medir('etapaAntes', antes.etapa);
      c.afirmar('antes do toque: em preparo', antes.etapa === 'EM_PREPARO', {
        medido: antes.etapa,
      });
      await m.passarDo(c, criado.orderId, 'due', 3_000);
      await m.confirmar(m.s.gerente, criado.orderId);
      const depois = await m.rastreio(criado.trackingToken);
      c.igual(
        'depois do toque: PRONTO_PARA_RETIRAR',
        depois.etapa,
        'PRONTO_PARA_RETIRAR',
      );
    },
  },
  {
    id: 'F13',
    titulo:
      'Parceiro em RTP por fora com a comanda em preparo: NONE e 0 readyToPickup',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'RETIRADA' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.esperarFilaIfood(p.externo);
      await m.falso(`/_sim/ifood/rtp/${p.externo}`);
      await m.esperarStatusExterno(p.orderId, [
        'READY',
        'RTP',
        'READY_TO_PICKUP',
      ]);
      c.afirmar(
        'a comanda segue em preparo',
        (await m.vivas(p.orderId)).length > 0,
        {},
      );
      await m.passarDo(c, p.orderId, 'due', 3_000);
      const r = await m.confirmar(m.s.gerente, p.orderId);
      c.igual('aviso NONE', r.json?.channelNotice, 'NONE');
      await esperar(20_000);
      c.igual(
        '0 readyToPickup',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        0,
      );
      // Plano-final 3.F13 (linha 1178): "a varredura nao elege; 0
      // readyToPickup no falso". O RTP do parceiro deixa no diario a PROVA
      // dele (requestedBy 'partner-sync', SUCCEEDED, 0 tentativas, sem HTTP:
      // integration-sync.service.ts, reconcileJournalFromPartnerStatus,
      // A-12 da main); o que nao pode existir e linha pedida por nos.
      const linhasRtp = await m.diario(p.orderId, 'READY_TO_PICKUP');
      c.medir(
        'linhasReadyToPickup',
        linhasRtp.map((l) => [l.requestedBy, l.status, l.attempts]),
      );
      c.igual(
        'nenhuma linha READY_TO_PICKUP pedida pelo pronto ou pela varredura',
        linhasRtp.filter((l) => l.requestedBy !== 'partner-sync').length,
        0,
      );
    },
  },
  {
    id: 'F14',
    titulo:
      'CON sem confirmacao: comanda DELIVERED sem readyAt e o aviso resolve no tique seguinte',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'ENTREGA_IFOOD' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.passarDo(c, p.orderId, 'deadline', 3_000);
      await m.esperar(
        'aviso aberto',
        async () =>
          (await m.alertas(p.orderId)).find((a) => a.status === 'OPEN'),
        { prazoMs: 3 * TIQUE_VIGIA_MS },
      );
      await m.esperarFilaIfood(p.externo);
      await m.falso(`/_sim/ifood/con/${p.externo}`);
      const t = await m.esperar(
        'comanda DELIVERED pelo CON',
        async () => {
          const l = await m.comandas(p.orderId);
          return l.every((x) => x.status === 'DELIVERED') ? l : null;
        },
        { prazoMs: ESPERA_POLLING_IFOOD_MS },
      );
      c.afirmar(
        'DELIVERED sem readyAt',
        t.every((x) => x.readyAt === null),
        { medido: t.map((x) => [x.status, x.readyAt]) },
      );
      const inicio = Date.now();
      await m.esperar(
        'aviso resolvido',
        async () =>
          (await m.alertas(p.orderId)).every((a) => a.status === 'RESOLVED') ||
          null,
        { prazoMs: 3 * TIQUE_VIGIA_MS },
      );
      c.medir('resolveuEmMs', Date.now() - inicio);
    },
  },
  {
    id: 'F15',
    titulo: 'CAN antes, durante e depois do pronto',
    canal: 'ifood',
    async fn(c, m) {
      const antes = await m.ifood(c, { tipo: 'RETIRADA', aceitar: false });
      await m.esperarFilaIfood(antes.externo);
      await m.falso(`/_sim/ifood/can/${antes.externo}`);
      await m.esperar(
        'CAN antes do aceite',
        async () =>
          (await m.pedido(antes.orderId))?.status === 'CANCELLED' || null,
        { prazoMs: ESPERA_POLLING_IFOOD_MS },
      );
      c.igual(
        'antes: sem comanda',
        (await m.comandas(antes.orderId)).length,
        0,
      );

      const durante = await m.ifood(c, { tipo: 'RETIRADA' });
      const ids = (await m.esperarComandas(durante.orderId)).map((t) => t.id);
      await m.esperarFilaIfood(durante.externo);
      await m.falso(`/_sim/ifood/can/${durante.externo}`);
      await m.esperarStatusExterno(durante.orderId, ['CANCELLED', 'CAN']);
      m.recusa(
        c,
        'durante: confirmar 409',
        await m.confirmar(m.s.gerente, durante.orderId, { ticketIds: ids }),
        409,
        'ORDER_READY_CANCELLED',
      );

      const depois = await m.ifood(c, { tipo: 'RETIRADA' });
      await m.esperarComandas(depois.orderId);
      await m.passarDo(c, depois.orderId, 'deadline', 3_000);
      await m.esperar(
        'aviso aberto',
        async () =>
          (await m.alertas(depois.orderId)).find((a) => a.status === 'OPEN'),
        { prazoMs: 3 * TIQUE_VIGIA_MS },
      );
      await m.confirmar(m.s.gerente, depois.orderId);
      await m.esperarFilaIfood(depois.externo);
      await m.falso(`/_sim/ifood/can/${depois.externo}`);
      await m.esperar(
        'READY vira CANCELLED',
        async () =>
          (await m.pedido(depois.orderId))?.status === 'CANCELLED' || null,
        { prazoMs: ESPERA_POLLING_IFOOD_MS },
      );
      c.afirmar(
        'depois: o aviso resolveu',
        (await m.alertas(depois.orderId)).every((a) => a.status === 'RESOLVED'),
        { medido: (await m.alertas(depois.orderId)).map((a) => a.status) },
      );
    },
  },
  {
    id: 'F16',
    titulo:
      'Cliente pediu cancelamento: servidor HELD e o "Avisar" manual da 409 CANCEL_PENDING',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'RETIRADA' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.esperarFilaIfood(p.externo);
      await m.falso(`/_sim/ifood/consumer-cancel/${p.externo}`);
      await m.esperarEventoNaLinha(
        p.orderId,
        'CONSUMER_CANCELLATION_REQUESTED',
      );
      await m.passarDo(c, p.orderId, 'due', 3_000);
      c.igual(
        'confirmar: HELD',
        (await m.confirmar(m.s.gerente, p.orderId)).json?.channelNotice,
        'HELD',
      );
      m.recusa(
        c,
        'Avisar manual',
        await m.avisarCanal(m.s.gerente, p.orderId),
        409,
        'CHANNEL_READY_CANCEL_PENDING',
      );
      await esperar(20_000);
      c.igual(
        '0 readyToPickup',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        0,
      );
    },
  },
  {
    id: 'F17',
    titulo: 'Disputa depois do CON: nada muda',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'RETIRADA' });
      await m.esperarComandas(p.orderId);
      await m.confirmar(m.s.gerente, p.orderId, { intent: 'EARLY' });
      // Linha do tempo real da retirada: pronto -> a varredura avisa o iFood
      // (RTP) -> o cliente busca (CON). Medido 16/11: com o CON emitido antes
      // do readyToPickup da varredura, o RTP chegava DEPOIS no falso e a mesma
      // pagina do polling deixava o vinculo em READY (o falso aceita acao em
      // pedido concluido; o iFood real recusaria).
      await m.esperarComando(
        p.orderId,
        'READY_TO_PICKUP',
        'SUCCEEDED',
        ESPERA_VARREDURA_MS,
      );
      await m.esperarFilaIfood(p.externo);
      await m.falso(`/_sim/ifood/con/${p.externo}`);
      await m.esperarStatusExterno(p.orderId, ['CONCLUDED', 'CON']);
      const antes = await m.pedido(p.orderId);
      const comandasAntes = JSON.stringify(
        (await m.comandas(p.orderId)).map((t) => [
          t.id,
          t.status,
          t.readyAt,
          t.updatedAt,
        ]),
      );
      await m.esperarFilaIfood(p.externo);
      await m.falso(`/_sim/ifood/dispute/${p.externo}`);
      await m.esperarFilaIfood(p.externo, 90_000);
      await esperar(5_000);
      const depois = await m.pedido(p.orderId);
      c.igual('status do pedido igual', depois.status, antes.status);
      c.igual(
        'comandas iguais',
        JSON.stringify(
          (await m.comandas(p.orderId)).map((t) => [
            t.id,
            t.status,
            t.readyAt,
            t.updatedAt,
          ]),
        ),
        comandasAntes,
      );
    },
  },
  {
    id: 'F18',
    titulo:
      'PDV externo sem comanda (99Food sem comandas): fora do relogio e "Avisar" permitido',
    canal: '99food',
    exclusivo: true,
    async fn(c, m) {
      const publicId = m.conta.vinculos.noventaENove.publicId;
      const matriz = (ownsKitchenTickets, reason) =>
        m.chamar(
          m.s.dono,
          'PUT',
          `/integrations/connections/${publicId}/authority`,
          {
            corpo: {
              authorityMode: 'RESTAURANT_OS_SOR',
              ownsOrderLifecycle: true,
              ownsStockEffects: true,
              ownsKitchenTickets,
              ownsBilling: true,
              ownsFiscal: false,
              reason,
            },
          },
        );
      // Em producao a matriz da 99Food responde 404 (achado da montagem,
      // conta.atalhos): a troca vai pelo mesmo SQL da montagem, marcada.
      const porSql = async (ownsKitchenTickets, reason) => {
        const linha = await conexao(m.banco, m.conta, publicId);
        await gravarMatrizPorSql(m.banco, m.conta, linha, {
          ownsKitchenTickets,
          motivo: reason,
        });
        c.nota(
          `atalho: matriz da 99Food ownsKitchenTickets=${ownsKitchenTickets} por SQL (tenantId e branchId), o PUT respondeu 404`,
        );
      };
      try {
        await m.s.dono.elevar();
        const a = await matriz(false, 'F18: PDV externo sem comanda (teste)');
        c.medir('putMatriz', { status: a.status, mensagem: mensagemDe(a.json) });
        if (a.status === 404)
          await porSql(false, 'F18: PDV externo sem comanda (teste)');
        else if (a.status >= 300)
          bloquear(
            `matriz recusou ownsKitchenTickets=false: ${a.status} ${a.codigo ?? ''}`,
          );
        const p = await m.noventaENove(c, { tipo: 'RETIRADA' });
        await esperar(3_000);
        c.igual('sem comanda', (await m.comandas(p.orderId)).length, 0);
        const r = await m.avisarCanal(m.s.gerente, p.orderId);
        c.igual('Avisar permitido (202)', r.status, 202);
      } finally {
        const volta = await matriz(
          true,
          'F18: volta a vender com comanda (teste)',
        );
        if (volta.status === 404)
          await porSql(true, 'F18: volta a vender com comanda (teste)');
      }
    },
  },
  {
    id: 'F19',
    titulo:
      'iFood retirada com cliente pedindo cancelamento e READY pelo KDS: a varredura nao envia',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'RETIRADA' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.esperarFilaIfood(p.externo);
      await m.falso(`/_sim/ifood/consumer-cancel/${p.externo}`);
      await m.esperarEventoNaLinha(
        p.orderId,
        'CONSUMER_CANCELLATION_REQUESTED',
      );
      await m.prontoPorPraca(p.orderId);
      c.igual(
        'pedido READY pelo KDS',
        (await m.pedido(p.orderId)).status,
        'READY',
      );
      await esperar(45_000);
      c.igual(
        '0 readyToPickup',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        0,
      );
    },
  },

  /* ---------------------------- G. travas ---------------------------- */
  {
    id: 'G1',
    titulo:
      'Relogio e vigia sem toque: foto de Order, KitchenTicket e OrderItem identica',
    canal: 'painel',
    async fn(c, m) {
      const pedidos = [];
      for (let i = 0; i < 3; i += 1) pedidos.push((await m.painel(c)).orderId);
      for (const id of pedidos) await m.esperarComandas(id);
      await m.passarDo(c, pedidos[0], 'deadline', 3_000);
      await m.passarDo(c, pedidos[1], 'due', 3_000);
      // A foto comeca DEPOIS da ultima viagem e nenhuma viagem a atravessa.
      const foto = async () =>
        JSON.stringify(
          await m.sql(
            `SELECT 'o' AS t, row_to_json(o)::text AS r FROM "Order" o WHERE o."tenantId" = $1 AND o."branchId" = $2 AND o."id" = ANY($3::text[])
         UNION ALL SELECT 'k', row_to_json(k)::text FROM "KitchenTicket" k WHERE k."tenantId" = $1 AND k."branchId" = $2 AND k."orderId" = ANY($3::text[])
         UNION ALL SELECT 'i', row_to_json(i)::text FROM "OrderItem" i WHERE i."orderId" = ANY($3::text[])
         ORDER BY 1, 2`,
            [m.principal.tenantId, m.principal.branchId, pedidos],
          ),
        );
      const antes = await foto();
      const minutos = Number(ARGS['g1-minutos'] || 3);
      await esperar(minutos * MINUTO);
      const depois = await foto();
      c.medir('minutosSemToque', minutos);
      c.medir('bytesDaFoto', antes.length);
      c.afirmar('foto identica', antes === depois, {
        medido: antes === depois ? 'igual' : 'diferente',
      });
      const avisos = await m.alertas(pedidos[0]);
      c.afirmar(
        'o vigia rodou (aviso do vencido aberto)',
        avisos.some((a) => a.status === 'OPEN'),
        { medido: avisos.map((a) => a.status) },
      );
    },
  },
  {
    id: 'G2',
    titulo:
      'Passou do prazo sem confirmar: a saida da 409, a varredura nao elege, a comanda segue no passe',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'ENTREGA_LOJA' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.passarDo(c, p.orderId, 'deadline', 3_000);
      const d = await m.despachar(m.s.gerente, p.orderId);
      c.medir('saida', { status: d.status, codigo: d.codigo ?? null });
      c.igual('saida recusada com 409', d.status, 409);
      await esperar(20_000);
      c.igual(
        '0 dispatch',
        (await m.chamadasDoFalso('ifood', p.externo, 'dispatch')).length,
        0,
      );
      c.igual(
        '0 readyToPickup',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        0,
      );
      const kds = await m.chamar(m.s.cozinha, 'GET', '/kitchen/tickets', {});
      const vivas = (await m.vivas(p.orderId)).map((t) => t.id);
      const lista = Array.isArray(kds.json) ? kds.json : (kds.json?.data ?? []);
      c.afirmar(
        'a comanda continua no KDS',
        vivas.every((id) => lista.some((t) => t.id === id)),
        { medido: { vivas: vivas.length, kds: lista.length } },
      );
    },
  },
  {
    id: 'G3',
    titulo:
      '"Avisar" manual em preparo: 409 CHANNEL_READY_NOT_READY com a praca, tambem para o garcom',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'RETIRADA' });
      await m.esperarComandas(p.orderId);
      const g = await m.avisarCanal(m.s.gerente, p.orderId);
      m.recusa(c, 'gerente', g, 409, 'CHANNEL_READY_NOT_READY');
      c.afirmar(
        'a recusa traz as pracas',
        Array.isArray(acharChave(g.json, 'stations')) &&
          acharChave(g.json, 'stations').length > 0,
        { medido: acharChave(g.json, 'stations') },
      );
      m.recusa(
        c,
        'garcom',
        await m.avisarCanal(m.s.garcom, p.orderId),
        409,
        'CHANNEL_READY_NOT_READY',
      );
      c.igual(
        '0 readyToPickup',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        0,
      );
    },
  },
  {
    id: 'G8',
    titulo:
      'Passe do KDS com o bar em outra tela: 409 "Falta Bar marcar pronto antes de avisar o iFood."',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, {
        tipo: 'RETIRADA',
        itens: [
          ['xSalada', 1],
          ['sucoDeCaju', 1],
        ],
      });
      await m.esperarComandas(p.orderId);
      await m.prontoPorPraca(p.orderId, 'cozinha');
      const r = await m.avisarCanal(m.s.cozinha, p.orderId);
      m.recusa(c, 'Avisar com o bar vivo', r, 409, 'CHANNEL_READY_NOT_READY');
      const barNome =
        (await m.vivas(p.orderId)).find((t) => t.stationType === 'BAR')
          ?.stationName ?? 'Bar';
      c.igual(
        'a frase nomeia o bar',
        mensagemDe(r.json),
        `Falta ${barNome} marcar pronto antes de avisar o iFood.`,
      );
    },
  },

  /* ---------------------------- H. efeitos --------------------------- */
  {
    id: 'H1',
    titulo: 'Estoque ON_ITEM_READY: baixa so no toque e uma vez',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c, { itens: [['pizzaCalabresa', 2]] });
      await m.esperarComandas(orderId);
      c.igual(
        'nenhuma baixa antes do toque',
        (await m.estoque(orderId)).length,
        0,
      );
      await m.passarDo(c, orderId, 'due', 3_000);
      await m.confirmar(m.s.gerente, orderId);
      const depois = await m.estoque(orderId);
      const total = depois.reduce(
        (s, x) => s + Math.abs(Number(x.quantidade)),
        0,
      );
      c.medir('movimentos', depois.length);
      c.medir('quantidadeBaixada', total);
      c.igual('baixou 2 massas (2 pizzas x 1)', total, 2);
      await esperar(10_000);
      c.igual(
        'sem baixa dupla',
        (await m.estoque(orderId)).length,
        depois.length,
      );
    },
  },
  {
    id: 'H5',
    titulo:
      'Central: ORDER_READY_OVERDUE no prazo, sem DEADLINE_BREACHED/KITCHEN_TICKET_LATE, resolve no pronto',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      await m.esperarComandas(orderId);
      await m.passarDo(c, orderId, 'deadline', 2_000);
      const inicio = Date.now();
      const aviso = await m.esperar(
        'aviso aberto',
        async () => (await m.alertas(orderId)).find((a) => a.status === 'OPEN'),
        { prazoMs: 3 * TIQUE_VIGIA_MS },
      );
      c.medir('abriuEmMs', Date.now() - inicio);
      c.igual('um aviso so', (await m.alertas(orderId)).length, 1);
      c.medir('severidade', aviso.severity);
      c.igual(
        'nenhum DEADLINE_BREACHED',
        (await m.alertas(orderId, m.principal, 'DEADLINE_BREACHED')).length,
        0,
      );
      c.igual(
        'nenhum KITCHEN_TICKET_LATE',
        (await m.alertas(orderId, m.principal, 'KITCHEN_TICKET_LATE')).length,
        0,
      );
      await m.confirmar(m.s.gerente, orderId);
      await m.esperar(
        'aviso resolvido no pronto',
        async () =>
          (await m.alertas(orderId)).every((a) => a.status === 'RESOLVED') ||
          null,
        { prazoMs: 3 * TIQUE_VIGIA_MS },
      );
      c.afirmar('resolveu', true, {});
    },
  },
  {
    id: 'H7',
    titulo: 'Comanda impressa: a fila de impressao responde como antes',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      await m.esperarComandas(orderId);
      // `since` e obrigatorio (AutoPrintCandidatesQueryDto; medido 16/11: 400
      // sem ele).
      const desde = new Date(Date.now() - 10 * MINUTO).toISOString();
      const r = await m.chamar(
        m.s.gerente,
        'GET',
        `/orders/auto-print-candidates?since=${encodeURIComponent(desde)}&limit=100`,
        {},
      );
      c.igual('auto-print-candidates 200', r.status, 200);
      c.medir(
        'pedidoNovoEntreOsCandidatos',
        JSON.stringify(r.json ?? null).includes(orderId),
      );
      c.nota(
        'o conteudo da comanda impressa (ESC/POS) nao muda: medida visual fica no roteiro de tela',
      );
    },
  },
  {
    id: 'H10',
    titulo:
      'Mesa e garcom: nada muda (garcom 403 no confirmar, KDS por praca fecha a mesa)',
    canal: 'mesa',
    async fn(c, m) {
      const { orderId } = await m.mesa(c, m.s.garcom, [
        ['pizzaCalabresa', 1],
        ['sucoDeCaju', 1],
      ]);
      await m.esperarComandas(orderId);
      c.igual(
        'garcom: 403 no confirmar',
        (await m.confirmar(m.s.garcom, orderId)).status,
        403,
      );
      await m.prontoPorPraca(orderId);
      const t = await m.comandas(orderId);
      c.afirmar(
        'KDS por praca: READY com KITCHEN',
        t.every(
          (x) =>
            x.status === 'READY' &&
            (x.readyHow === 'KITCHEN' || x.readyHow === null),
        ),
        { medido: t.map((x) => [x.status, x.readyHow]) },
      );
    },
  },
  {
    id: 'H11',
    titulo: 'Pedidos "So atrasados" seguem em 20 min fixos',
    canal: 'painel',
    async fn(c, m) {
      const novo = await m.painel(c);
      const velho = await m.painel(c);
      await m.esperarComandas(novo.orderId);
      await m.esperarComandas(velho.orderId);
      await m.passarDo(c, novo.orderId, 'deadline', 3_000);
      await m.viajar(
        c,
        velho.orderId,
        25 * MINUTO,
        'sentAt 25 min atras (H11)',
      );
      const r = await m.chamar(
        m.s.gerente,
        'GET',
        '/orders?lateOnly=true&limit=200',
        {},
      );
      const ids = idsDaLista(r.json);
      c.igual(
        'o vencido ha pouco NAO e "atrasado"',
        ids.has(novo.orderId),
        false,
      );
      c.igual('o de 25 min e "atrasado"', ids.has(velho.orderId), true);
    },
  },
  {
    id: 'H13',
    titulo:
      'Filial com alertas operacionais desligados: nenhum aviso; ao desligar, os abertos resolvem',
    canal: 'painel',
    exclusivo: true,
    async fn(c, m) {
      try {
        const aberto = await m.painel(c);
        await m.esperarComandas(aberto.orderId);
        await m.passarDo(c, aberto.orderId, 'deadline', 2_000);
        await m.esperar(
          'aviso aberto com alertas ligados',
          async () =>
            (await m.alertas(aberto.orderId)).find((a) => a.status === 'OPEN'),
          { prazoMs: 3 * TIQUE_VIGIA_MS },
        );
        await m.configurar({ enableOperationalAlerts: false });
        await m.esperar(
          'ao desligar, o aberto resolve',
          async () =>
            (await m.alertas(aberto.orderId)).every(
              (a) => a.status === 'RESOLVED',
            ) || null,
          { prazoMs: 3 * TIQUE_VIGIA_MS },
        );
        c.afirmar('o aberto resolveu', true, {});
        const novo = await m.painel(c);
        await m.esperarComandas(novo.orderId);
        await m.passarDo(c, novo.orderId, 'deadline', 2_000);
        await esperar(2 * TIQUE_VIGIA_MS + 3_000);
        c.igual(
          'desligado: nenhum aviso novo',
          (await m.alertas(novo.orderId)).length,
          0,
        );
      } finally {
        await m.configurar({ enableOperationalAlerts: true });
      }
    },
  },

  /* ----------------------------- I. modos ---------------------------- */
  {
    id: 'I1',
    titulo:
      'Modo "Tenho tela": ready-clock KITCHEN_SCREEN e o confirmar continua aceito',
    canal: 'painel',
    exclusivo: true,
    async fn(c, m) {
      try {
        await m.configurar({ readyAuthority: 'KITCHEN_SCREEN' });
        c.igual(
          'ready-clock KITCHEN_SCREEN',
          (await m.relogio(m.s.gerente)).json?.authority,
          'KITCHEN_SCREEN',
        );
        const { orderId } = await m.painel(c);
        await m.esperarComandas(orderId);
        await m.passarDo(c, orderId, 'due', 3_000);
        c.igual(
          'confirmar 200',
          (await m.confirmar(m.s.gerente, orderId)).status,
          200,
        );
      } finally {
        await m.configurar({ readyAuthority: 'TIME_CONFIRM' });
      }
    },
  },
  {
    id: 'I2',
    titulo:
      'Gerente troca o modo com a Cozinha logada: a Cozinha le o modo novo sem cache',
    canal: 'painel',
    exclusivo: true,
    async fn(c, m) {
      try {
        c.igual(
          'cozinha le TIME_CONFIRM',
          (await m.relogio(m.s.cozinha)).json?.authority,
          'TIME_CONFIRM',
        );
        await m.configurar({ readyAuthority: 'KITCHEN_SCREEN' });
        c.igual(
          'cozinha le KITCHEN_SCREEN logo depois',
          (await m.relogio(m.s.cozinha)).json?.authority,
          'KITCHEN_SCREEN',
        );
        c.nota(
          'o evento kitchen.ready_clock.updated em tempo real e do roteiro de tela (dois contextos)',
        );
      } finally {
        await m.configurar({ readyAuthority: 'TIME_CONFIRM' });
      }
    },
  },
  {
    id: 'I4',
    titulo: 'Quem le o modo: Cozinha e Bar 200; Caixa de fabrica 403',
    canal: 'painel',
    async fn(c, m) {
      c.igual('cozinha 200', (await m.relogio(m.s.cozinha)).status, 200);
      c.igual('bar 200', (await m.relogio(m.s.bar)).status, 200);
      c.igual('caixa de fabrica 403', (await m.relogio(m.s.caixa)).status, 403);
      c.igual(
        'Caixa da Tela de Tudo 200 (tem order.view)',
        (await m.relogio(m.s.caixaTudo)).status,
        200,
      );
    },
  },
  {
    id: 'I5',
    titulo: '"Balcao tambem" no meio do turno: so os novos',
    canal: 'balcao',
    exclusivo: true,
    async fn(c, m) {
      try {
        await m.configurar({ readyClockCounter: false });
        const x = await m.painel(c, { canal: 'COUNTER' });
        await m.esperarComandas(x.orderId);
        await m.configurar({ readyClockCounter: true });
        const y = await m.painel(c, { canal: 'COUNTER' });
        const [ty] = await m.esperarComandas(y.orderId);
        const [tx] = await m.comandas(x.orderId);
        c.igual('o de antes segue sem relogio', tx.readyDueAt, null);
        m.prazoCerto(c, 'novo', ty, m.faixa.min, m.faixa.max);
      } finally {
        await m.configurar({ readyClockCounter: false });
      }
    },
  },
  {
    id: 'I6',
    titulo:
      'Trocar o aviso: AFTER_5 vale no tique seguinte; OFF resolve os abertos',
    canal: 'painel',
    exclusivo: true,
    async fn(c, m) {
      try {
        await m.configurar({ readyOverdueAlert: 'AFTER_5' });
        const { orderId } = await m.painel(c);
        await m.esperarComandas(orderId);
        await m.passarDo(c, orderId, 'deadline', 30_000);
        await esperar(2 * TIQUE_VIGIA_MS + 3_000);
        c.igual(
          'AFTER_5: sem aviso aos 30 s',
          (await m.alertas(orderId)).length,
          0,
        );
        await m.viajar(c, orderId, 5 * MINUTO, 'passar do prazo + 5 min (I6)');
        await m.esperar(
          'aviso no prazo + 5',
          async () =>
            (await m.alertas(orderId)).find((a) => a.status === 'OPEN'),
          { prazoMs: 3 * TIQUE_VIGIA_MS },
        );
        await m.configurar({ readyOverdueAlert: 'OFF' });
        await m.esperar(
          'OFF resolve o aberto',
          async () =>
            (await m.alertas(orderId)).every((a) => a.status === 'RESOLVED') ||
            null,
          { prazoMs: 3 * TIQUE_VIGIA_MS },
        );
        c.afirmar('resolveu com OFF', true, {});
      } finally {
        await m.configurar({ readyOverdueAlert: 'AT_DEADLINE' });
      }
    },
  },
  {
    id: 'I9',
    titulo:
      'A Loja muda a faixa com a Cozinha logada: ready-clock relido, vivas iguais',
    canal: 'loja',
    exclusivo: true,
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      const [antes] = await m.esperarComandas(orderId);
      try {
        await m.mudarFaixa(2, 3);
        const r = await m.relogio(m.s.cozinha);
        c.afirmar(
          'cozinha le a faixa nova',
          r.json?.prepMinutes?.min === 2 && r.json?.prepMinutes?.max === 3,
          { medido: r.json?.prepMinutes },
        );
        const [depois] = await m.comandas(orderId);
        c.igual(
          'a viva nao mudou',
          String(depois.readyDueAt),
          String(antes.readyDueAt),
        );
      } finally {
        await m.mudarFaixa(1, 2);
      }
    },
  },

  /* ---------------------------- J. pessoas --------------------------- */
  {
    id: 'J1',
    titulo: 'Gerente: confirma, da +5 e desfaz',
    canal: 'painel',
    async fn(c, m) {
      const a = await m.painel(c);
      await m.esperarComandas(a.orderId);
      await m.passarDo(c, a.orderId, 'due', 3_000);
      const s = await m.adiar(m.s.gerente, a.orderId);
      c.igual('+5 200', s.status, 200);
      c.igual(
        'desfazer 200',
        (await m.desfazer(m.s.gerente, a.orderId, s.json?.snoozeToken)).status,
        200,
      );
      c.igual(
        'confirmar 200',
        (await m.confirmar(m.s.gerente, a.orderId)).status,
        200,
      );
    },
  },
  {
    id: 'J2',
    titulo:
      '"Caixa da Tela de Tudo": 403 do guarda, sem recibo de idempotencia',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      await m.esperarComandas(orderId);
      const chave = `rc-j2-${randomUUID()}`;
      const r = await m.confirmar(m.s.caixaTudo, orderId, { chave });
      c.igual('confirmar 403', r.status, 403);
      c.igual(
        'mensagem do guarda',
        mensagemDe(r.json),
        'Permissão insuficiente',
      );
      c.igual('sem recibo gravado', await m.recibosDaChave(chave), 0);
      const chave2 = `rc-j2b-${randomUUID()}`;
      c.igual(
        '+5 403',
        (await m.adiar(m.s.caixaTudo, orderId, { chave: chave2 })).status,
        403,
      );
      c.igual('sem recibo do +5', await m.recibosDaChave(chave2), 0);
    },
  },
  {
    id: 'J3',
    titulo:
      'Cozinha com bebida viva: "Quem cuida do bar confirma a bebida." e 403 BAR',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c, {
        itens: [
          ['xSalada', 1],
          ['sucoDeCaju', 1],
        ],
      });
      await m.esperarComandas(orderId);
      const r = await m.confirmar(m.s.cozinha, orderId);
      m.recusa(c, 'cozinha', r, 403, 'ORDER_READY_STATION_FORBIDDEN');
      c.igual(
        'frase',
        mensagemDe(r.json),
        'Quem cuida do bar confirma a bebida.',
      );
    },
  },
  {
    id: 'J4',
    titulo: 'Garcom: 403 no confirmar; "Avisar" antes do pronto recusado',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'RETIRADA' });
      await m.esperarComandas(p.orderId);
      c.igual(
        'confirmar 403',
        (await m.confirmar(m.s.garcom, p.orderId)).status,
        403,
      );
      m.recusa(
        c,
        'Avisar em preparo',
        await m.avisarCanal(m.s.garcom, p.orderId),
        409,
        'CHANNEL_READY_NOT_READY',
      );
    },
  },
  {
    id: 'J5',
    titulo: 'Bar confirma o pedido so de bebida',
    canal: 'painel',
    async fn(c, m) {
      const { orderId } = await m.painel(c, { itens: [['sucoDeCaju', 1]] });
      const [t] = await m.esperarComandas(orderId);
      m.prazoCerto(c, 'bar (4 min do suco)', t, 4, 4);
      await m.passarDo(c, orderId, 'due', 3_000);
      const r = await m.confirmar(m.s.bar, orderId);
      c.igual(
        'bar: 200 CONFIRMED',
        `${r.status} ${r.json?.outcome}`,
        '200 CONFIRMED',
      );
    },
  },

  /* ------------------------- K. rede e tempo ------------------------- */
  {
    id: 'K6',
    titulo: 'Pico de 30 pedidos confirmados: todos 200, zero 5xx',
    canal: 'painel',
    async fn(c, m) {
      const ids = [];
      for (let i = 0; i < 30; i += 1) ids.push((await m.painel(c)).orderId);
      for (const id of ids) await m.esperarComandas(id);
      // Uma viagem por pedido, todas antes dos confirmares.
      for (const id of ids) await m.passarDo(c, id, 'due', 3_000);
      const inicio = Date.now();
      const respostas = [];
      for (let i = 0; i < ids.length; i += 10) {
        respostas.push(
          ...(await Promise.all(
            ids.slice(i, i + 10).map((id) => m.confirmar(m.s.gerente, id)),
          )),
        );
      }
      c.medir('ms', Date.now() - inicio);
      c.igual(
        '30 x 200 CONFIRMED',
        respostas.filter(
          (r) => r.status === 200 && r.json?.outcome === 'CONFIRMED',
        ).length,
        30,
      );
    },
  },
  {
    id: 'K8',
    titulo: 'Desfazer do +5 com rede lenta: aceito ate 15 s, EXPIRED depois',
    canal: 'painel',
    async fn(c, m) {
      const a = await m.painel(c);
      await m.esperarComandas(a.orderId);
      await m.passarDo(c, a.orderId, 'due', 3_000);
      const s = await m.adiar(m.s.gerente, a.orderId);
      await esperar(3_000);
      c.igual(
        'desfazer aos 3 s: UNDONE',
        (await m.desfazer(m.s.gerente, a.orderId, s.json?.snoozeToken)).json
          ?.outcome,
        'UNDONE',
      );
      const b = await m.painel(c);
      await m.esperarComandas(b.orderId);
      await m.passarDo(c, b.orderId, 'due', 3_000);
      const s2 = await m.adiar(m.s.gerente, b.orderId);
      await esperar(16_000);
      m.recusa(
        c,
        'desfazer aos 16 s',
        await m.desfazer(m.s.gerente, b.orderId, s2.json?.snoozeToken),
        409,
        'ORDER_READY_SNOOZE_UNDO_EXPIRED',
      );
    },
  },
  {
    id: 'K4',
    titulo:
      'API reiniciada no meio da espera: o reenvio com a mesma chave da um efeito so',
    canal: 'painel',
    exclusivo: true,
    ultimo: true,
    async fn(c, m) {
      const { orderId } = await m.painel(c);
      const ids = (await m.esperarComandas(orderId)).map((t) => t.id);
      await m.passarDo(c, orderId, 'due', 3_000);
      const chave = `rc-k4-${randomUUID()}`;
      const r1 = await m.confirmar(m.s.gerente, orderId, {
        ticketIds: ids,
        chave,
      });
      const reinicio = await fetch(`${m.conta.controleUrl}/api/reiniciar`, {
        method: 'POST',
        signal: AbortSignal.timeout(180_000),
      });
      const corpo = await reinicio.json().catch(() => ({}));
      c.medir('reinicioMs', corpo.duracaoMs ?? null);
      c.igual('API reiniciada', reinicio.status, 200);
      const r2 = await m.confirmar(m.s.gerente, orderId, {
        ticketIds: ids,
        chave,
      });
      c.igual(
        'mesma resposta depois do reinicio',
        `${r2.status} ${r2.json?.outcome} ${JSON.stringify((r2.json?.tickets || []).map((t) => t.readyAt))}`,
        `${r1.status} ${r1.json?.outcome} ${JSON.stringify((r1.json?.tickets || []).map((t) => t.readyAt))}`,
      );
      c.igual(
        'uma auditoria',
        (await m.auditoria(orderId, 'kitchen.order_ready_confirmed')).length,
        1,
      );
    },
  },

  /* ----------------------------- M. 99Food --------------------------- */
  {
    id: 'M3',
    titulo:
      'Cancelar pedido aceito da 99Food: motivos da 99Food e /order/cancel com o codigo',
    canal: '99food',
    async fn(c, m) {
      const p = await m.noventaENove(c, { tipo: 'RETIRADA' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      const motivos = await m.chamar(
        m.s.gerente,
        'GET',
        `/channel-orders/${p.orderId}/cancellation-reasons`,
        {},
      );
      const codigos = (
        Array.isArray(motivos.json)
          ? motivos.json
          : (motivos.json?.reasons ?? [])
      ).map((x) => String(x.code));
      c.medir('codigos', codigos);
      c.afirmar(
        'lista da 99Food (1010 e 1030 presentes)',
        codigos.includes('1010') && codigos.includes('1030'),
        { medido: codigos },
      );
      const r = await m.chamar(
        m.s.gerente,
        'POST',
        `/channel-orders/${p.orderId}/cancel`,
        {
          corpo: {
            reason: 'Loja sem condicao de preparar agora',
            cancellationCode: '1030',
          },
        },
      );
      c.afirmar('cancelamento aceito', r.status < 300, {
        medido: { status: r.status, codigo: r.codigo },
      });
      const chamada = await m.esperar(
        '/order/cancel na 99Food',
        async () =>
          (
            await m.chamadasDoFalso(
              '99food',
              p.externo,
              '/v1/order/order/cancel',
            )
          ).find((x) => x.status === 200),
        { prazoMs: 60_000, intervaloMs: 2_000 },
      );
      c.igual('reason_id 1030', Number(chamada.corpo?.reason_id), 1030);
      await m.esperar(
        'pedido CANCELLED',
        async () => (await m.pedido(p.orderId))?.status === 'CANCELLED' || null,
        { prazoMs: 45_000 },
      );
    },
  },
  {
    id: 'M4',
    titulo:
      'Entregador da 99Food: dois toques; o confirmar nunca chama /order/ready',
    canal: '99food',
    async fn(c, m) {
      await fluxoEntregador99(c, m);
    },
  },
  {
    id: 'M5',
    titulo: 'Entrega propria da 99Food: um /order/ready, na saida',
    canal: '99food',
    async fn(c, m) {
      await fluxoEntregaPropria99(c, m);
    },
  },
  {
    id: 'M6',
    titulo:
      'Eco orderReady da 99Food: o pedido sai de "Avisar a 99Food" (READY e readyNotice)',
    canal: '99food',
    async fn(c, m) {
      const p = await m.noventaENove(c, { tipo: 'ENTREGA_99' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.esperarComandas(p.orderId);
      c.igual(
        'confirmar antes do due: MANUAL',
        (await m.confirmar(m.s.gerente, p.orderId, { intent: 'EARLY' })).json
          ?.channelNotice,
        'MANUAL',
      );
      c.igual(
        '"Avisar a 99Food": 202',
        (await m.avisarCanal(m.s.gerente, p.orderId)).status,
        202,
      );
      const link = await m.esperarStatusExterno(p.orderId, ['READY'], 60_000);
      c.igual(
        'eco orderReady -> READY no vinculo',
        link.externalStatus,
        'READY',
      );
      const detalhe = await m.chamar(
        m.s.gerente,
        'GET',
        `/orders/${p.orderId}`,
        {},
      );
      const aviso = acharChave(detalhe.json, 'readyNotice');
      c.medir('readyNotice', aviso ?? null);
      c.afirmar(
        'o detalhe mostra o aviso entregue (readyNotice SUCCEEDED ou externalStatus READY)',
        aviso?.status === 'SUCCEEDED' ||
          acharChave(detalhe.json, 'externalStatus') === 'READY',
        {
          medido: {
            readyNotice: aviso ?? null,
            externalStatus: acharChave(detalhe.json, 'externalStatus') ?? null,
          },
        },
      );
    },
  },
  {
    id: 'M7',
    titulo:
      'Webhook da 99Food: assinatura errada ou ausente recusa; certa aceita',
    canal: '99food',
    async fn(c, m) {
      const p = await m.noventaENove(c, { tipo: 'RETIRADA', aceitar: false });
      c.igual('assinatura certa (orderNew): 200', p.criado.webhook.status, 200);
      const errada = await m.falso(
        `/_sim/99food/webhook-assinatura-errada/${p.externo}`,
        {},
      );
      c.igual('assinatura errada: 401', errada.webhook.status, 401);
      const ausente = await m.falso(
        `/_sim/99food/webhook-assinatura-errada/${p.externo}`,
        { assinatura: 'ausente' },
      );
      c.igual('assinatura ausente: 401', ausente.webhook.status, 401);
    },
  },
  {
    id: 'M8',
    titulo:
      'Recusar 99Food em Novos: a lista da 99Food aparece e o codigo vai; sem codigo 400',
    canal: '99food',
    async fn(c, m) {
      const p = await m.noventaENove(c, { tipo: 'RETIRADA', aceitar: false });
      const motivos = await m.chamar(
        m.s.gerente,
        'GET',
        `/channel-orders/${p.orderId}/cancellation-reasons`,
        {},
      );
      const codigos = (
        Array.isArray(motivos.json)
          ? motivos.json
          : (motivos.json?.reasons ?? [])
      ).map((x) => String(x.code));
      c.afirmar('lista da 99Food na recusa', codigos.includes('1010'), {
        medido: codigos,
      });
      m.recusa(
        c,
        'sem codigo',
        await m.chamar(
          m.s.gerente,
          'POST',
          `/channel-orders/${p.orderId}/reject`,
          { corpo: { reason: 'Item esgotado' } },
        ),
        400,
        'CHANNEL_CANCELLATION_CODE_REQUIRED',
      );
      const r = await m.chamar(
        m.s.gerente,
        'POST',
        `/channel-orders/${p.orderId}/reject`,
        { corpo: { reason: 'Item esgotado', cancellationCode: '1010' } },
      );
      c.afirmar('recusa com codigo aceita', r.status < 300, {
        medido: { status: r.status, codigo: r.codigo },
      });
      const chamada = await m.esperar(
        '/order/cancel na 99Food',
        async () =>
          (
            await m.chamadasDoFalso(
              '99food',
              p.externo,
              '/v1/order/order/cancel',
            )
          ).find((x) => x.status === 200),
        { prazoMs: 60_000, intervaloMs: 2_000 },
      );
      c.igual('reason_id 1010', Number(chamada.corpo?.reason_id), 1010);
    },
  },

  /* --------------------------- B15 (bonus) --------------------------- */
  {
    id: 'B15',
    titulo:
      'DSP do parceiro com comanda viva: o confirmar nao avisa (NONE) e 0 readyToPickup',
    canal: 'ifood',
    async fn(c, m) {
      const p = await m.ifood(c, { tipo: 'ENTREGA_IFOOD' });
      await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
      await m.esperarFilaIfood(p.externo);
      await m.falso(`/_sim/ifood/dsp/${p.externo}`);
      await m.esperarStatusExterno(p.orderId, ['DISPATCHED', 'DSP']);
      c.afirmar(
        'a comanda segue viva',
        (await m.vivas(p.orderId)).length > 0,
        {},
      );
      await m.passarDo(c, p.orderId, 'due', 3_000);
      const r = await m.confirmar(m.s.gerente, p.orderId);
      c.igual('aviso NONE', r.json?.channelNotice, 'NONE');
      await esperar(15_000);
      c.igual(
        '0 readyToPickup',
        (await m.chamadasDoFalso('ifood', p.externo, 'readyToPickup')).length,
        0,
      );
    },
  },
];

/** F8 e M4: entregador da 99Food (dois toques) + M6 (eco). */
async function fluxoEntregador99(c, m) {
  const p = await m.noventaENove(c, { tipo: 'ENTREGA_99' });
  await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
  await m.passarDo(c, p.orderId, 'due', 3_000);
  const r = await m.confirmar(m.s.gerente, p.orderId);
  c.igual('confirmar: MANUAL', r.json?.channelNotice, 'MANUAL');
  await esperar(20_000);
  c.igual(
    '0 /order/ready depois do confirmar',
    (await m.chamadasDoFalso('99food', p.externo, '/v1/order/order/ready'))
      .length,
    0,
  );
  const a = await m.avisarCanal(m.s.gerente, p.orderId);
  c.igual('"Avisar a 99Food": 202', a.status, 202);
  await m.esperar(
    '/order/ready no segundo toque',
    async () =>
      (await m.chamadasDoFalso('99food', p.externo, '/v1/order/order/ready'))
        .length >= 1,
    { prazoMs: 60_000, intervaloMs: 2_000 },
  );
  c.igual(
    '1 /order/ready',
    (await m.chamadasDoFalso('99food', p.externo, '/v1/order/order/ready'))
      .length,
    1,
  );
  const link = await m.esperarStatusExterno(p.orderId, ['READY'], 45_000);
  c.igual('M6: eco orderReady -> READY', link.externalStatus, 'READY');
}

/** F9 e M5: entrega da loja na 99Food. */
async function fluxoEntregaPropria99(c, m) {
  const p = await m.noventaENove(c, { tipo: 'ENTREGA_LOJA' });
  await m.esperarComando(p.orderId, 'ACCEPT_ORDER', 'SUCCEEDED');
  await m.passarDo(c, p.orderId, 'due', 3_000);
  c.igual(
    'confirmar: ON_DISPATCH',
    (await m.confirmar(m.s.gerente, p.orderId)).json?.channelNotice,
    'ON_DISPATCH',
  );
  m.recusa(
    c,
    '"Avisar" manual',
    await m.avisarCanal(m.s.gerente, p.orderId),
    409,
    'CHANNEL_READY_OWN_FLEET',
  );
  await esperar(10_000);
  c.igual(
    '0 /order/ready antes da saida',
    (await m.chamadasDoFalso('99food', p.externo, '/v1/order/order/ready'))
      .length,
    0,
  );
  const d = await m.despachar(m.s.gerente, p.orderId);
  c.afirmar('saida aceita', d.status < 300, {
    medido: { status: d.status, codigo: d.codigo },
  });
  await m.esperar(
    '/order/ready na saida',
    async () =>
      (await m.chamadasDoFalso('99food', p.externo, '/v1/order/order/ready'))
        .length >= 1,
    { prazoMs: 60_000, intervaloMs: 2_000 },
  );
  c.igual(
    '1 /order/ready',
    (await m.chamadasDoFalso('99food', p.externo, '/v1/order/order/ready'))
      .length,
    1,
  );
}

/* ======================================================================== */
/* Conferencias globais (secao 4.4)                                         */
/* ======================================================================== */

async function conferenciasGlobais(m, relatorio) {
  const cinco = m.cliente.cincoXX();
  relatorio.global('zero 5xx na rodada', cinco.length === 0, {
    medido: cinco.slice(0, 20),
  });

  // Aviso aberto de pedido que nao esta mais vencido, depois de 2 tiques.
  await esperar(2 * TIQUE_VIGIA_MS + 2_000);
  const abertos = await m.sql(
    `SELECT a."id", a."entityId", a."createdAt",
            (SELECT count(*)::int FROM "KitchenTicket" t
              WHERE t."tenantId" = a."tenantId" AND t."branchId" = a."branchId" AND t."orderId" = a."entityId"
                AND t."status" IN ('OPEN','IN_PREPARATION')) AS vivas,
            (SELECT o."status" FROM "Order" o WHERE o."tenantId" = a."tenantId" AND o."branchId" = a."branchId" AND o."id" = a."entityId") AS "statusPedido"
       FROM "OperationalAlert" a
      WHERE a."tenantId" = ANY($1::text[]) AND a."type" = 'ORDER_READY_OVERDUE' AND a."status" IN ('OPEN','ACKNOWLEDGED')`,
    [[m.principal.tenantId, m.segunda.tenantId]],
  );
  const indevidos = abertos.filter(
    (a) =>
      a.vivas === 0 ||
      ['READY', 'DELIVERED', 'CANCELLED'].includes(a.statusPedido),
  );
  relatorio.global(
    'nenhum aviso aberto de pedido que nao esta mais vencido (2 tiques)',
    indevidos.length === 0,
    { medido: indevidos.slice(0, 20) },
  );

  // Secao 4.4: nenhum READY_TO_PICKUP (iFood) nem /order/ready (99Food) com
  // o cancelamento do cliente ABERTO, na rodada inteira, pelo diario do falso:
  // abre no CCR (iFood) ou orderCancelApply (99Food); fecha no CCA/CCD/CAN,
  // no orderCancel ou na resposta /v1/order/apply/cancel.
  const diarioFalso = await m.logFalso({});
  const porPedido = new Map();
  for (const l of diarioFalso) {
    if (!l.pedido) continue;
    if (!porPedido.has(l.pedido)) porPedido.set(l.pedido, []);
    porPedido.get(l.pedido).push(l);
  }
  const comCancelamentoAberto = [];
  let pedidosComPedidoDeCancelamento = 0;
  for (const [pedido, linhas] of porPedido) {
    let aberto = null;
    let teve = false;
    for (const l of linhas.sort((a, b) => a.seq - b.seq)) {
      const tipo = l.tipo || 'chamada';
      const abre =
        (tipo === 'evento' && l.code === 'CCR') ||
        (tipo === 'webhook' && l.evento === 'orderCancelApply');
      const fecha =
        (tipo === 'evento' && ['CCA', 'CCD', 'CAN'].includes(l.code)) ||
        (tipo === 'webhook' && l.evento === 'orderCancel') ||
        (tipo === 'chamada' &&
          (l.caminho || '').includes('/v1/order/apply/cancel'));
      const pronto =
        tipo === 'chamada' &&
        l.metodo === 'POST' &&
        (l.acao === 'readyToPickup' ||
          (l.caminho || '').includes('/v1/order/order/ready'));
      if (abre) {
        aberto = l.seq;
        teve = true;
      } else if (fecha) aberto = null;
      else if (aberto !== null && pronto)
        comCancelamentoAberto.push({ pedido, seq: l.seq, at: l.at });
    }
    if (teve) pedidosComPedidoDeCancelamento += 1;
  }
  relatorio.global(
    'nenhum READY_TO_PICKUP nem /order/ready com cancelamento do cliente aberto (diario do falso)',
    comCancelamentoAberto.length === 0,
    {
      medido: {
        linhasNoDiario: diarioFalso.length,
        pedidosComPedidoDeCancelamento,
        violacoes: comCancelamentoAberto.slice(0, 20),
      },
    },
  );

  // DEADLINE_BREACHED / KITCHEN_TICKET_LATE em pedido do relogio.
  const ruido = await m.sql(
    `SELECT a."type", count(*)::int AS n
       FROM "OperationalAlert" a
      WHERE a."tenantId" = $1 AND a."type" IN ('DEADLINE_BREACHED', 'KITCHEN_TICKET_LATE')
        AND EXISTS (SELECT 1 FROM "KitchenTicket" t WHERE t."tenantId" = a."tenantId" AND t."orderId" = a."entityId" AND t."readyDueAt" IS NOT NULL)
      GROUP BY a."type"`,
    [m.principal.tenantId],
  );
  relatorio.global(
    'sem DEADLINE_BREACHED nem KITCHEN_TICKET_LATE em pedido do relogio',
    ruido.length === 0,
    { medido: ruido },
  );

  // Diario: comando duplicado para o mesmo pedido e tipo (fora o reenvio com epoch).
  const duplicados = await m.sql(
    `SELECT "externalId", "type", count(*)::int AS n FROM "ProviderCommandJournal"
      WHERE "tenantId" = $1 AND "type" IN ('ACCEPT_ORDER','DISPATCH_ORDER')
      GROUP BY 1, 2 HAVING count(*) > 1`,
    [m.principal.tenantId],
  );
  relatorio.global(
    'nenhum ACCEPT/DISPATCH duplicado no diario',
    duplicados.length === 0,
    { medido: duplicados },
  );

  // Logs da API: 40P01, escopo de sistema fora da lista, linhas de erro.
  const log =
    m.conta.logs?.api && existsSync(m.conta.logs.api)
      ? readFileSync(m.conta.logs.api, 'utf8')
      : '';
  relatorio.global('log da API lido', log.length > 0, {
    medido: m.conta.logs?.api ?? null,
  });
  const linhas = log.split(/\r?\n/);
  // O worker consome a fila no mesmo processo (BACKGROUND_JOBS_ROLE=all) e o
  // vigia do pronto roda a cada tique (READY_OVERDUE_SCAN_INTERVAL_MS).
  const instantesVigia = linhas
    .filter(
      (l) =>
        l.includes('"background_job_completed"') &&
        l.includes('"job":"kitchen.ready-overdue.scan"'),
    )
    .map((l) => Date.parse(/"timestamp":"([^"]+)"/.exec(l)?.[1] ?? ''))
    .filter(Number.isFinite);
  const workerPronto = linhas.some((l) =>
    l.includes('"background_worker_ready"'),
  );
  const janelaMs =
    instantesVigia.length > 1
      ? instantesVigia[instantesVigia.length - 1] - instantesVigia[0]
      : 0;
  const esperados = Math.floor(janelaMs / TIQUE_VIGIA_MS) + 1;
  const intervalos = instantesVigia
    .slice(1)
    .map((t, i) => t - instantesVigia[i]);
  relatorio.global(
    'worker no ar (background_worker_ready) e vigia do pronto a cada tique',
    workerPronto &&
      instantesVigia.length > 1 &&
      instantesVigia.length >= 0.9 * esperados,
    {
      medido: {
        workerPronto,
        execucoes: instantesVigia.length,
        esperadasNaJanela: esperados,
        janelaMin: Math.round(janelaMs / 600) / 100,
        maiorIntervaloMs: intervalos.length ? Math.max(...intervalos) : null,
      },
    },
  );
  relatorio.global('nenhum 40P01 no log', !log.includes('40P01'), {
    medido: linhas.filter((l) => l.includes('40P01')).slice(0, 5),
  });
  relatorio.global(
    'nenhum SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED',
    !log.includes('SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED'),
    {
      medido: linhas
        .filter((l) => l.includes('SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED'))
        .slice(0, 5),
    },
  );
  const erros = linhas.filter(
    (l) => /"level":"(error|fatal)"|\[ERRO\]/.test(l) && !/VAPID/i.test(l),
  );
  relatorio.global(
    'nenhuma linha de erro nova no log da API (fora o VAPID conhecido)',
    erros.length === 0,
    {
      medido: {
        quantas: erros.length,
        primeiras: erros.slice(0, 8).map((l) => l.slice(0, 400)),
      },
    },
  );

  // Jobs na fila de mortos (BullMQ: <prefixo>:<fila>:failed).
  try {
    const redis = new Redis(m.conta.redis.url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
      enableOfflineQueue: false,
    });
    await redis.connect();
    let cursor = '0';
    const falhos = [];
    do {
      const [proximo, chaves] = await redis.scan(
        cursor,
        'MATCH',
        `${m.conta.redis.prefixo}:*:failed`,
        'COUNT',
        200,
      );
      cursor = proximo;
      for (const chave of chaves) {
        const n = await redis.zcard(chave).catch(() => 0);
        if (n > 0) falhos.push({ chave, n });
      }
    } while (cursor !== '0');
    redis.disconnect();
    relatorio.global('nenhum job falho na fila (DLQ)', falhos.length === 0, {
      medido: falhos,
    });
  } catch (erro) {
    relatorio.global('fila de jobs lida', false, {
      medido: String(erro.message || erro),
    });
  }

  // URL com senha em arquivo versionado (gate do repositorio).
  const gate = await rodar(
    process.execPath,
    [join(REPO, 'scripts', 'check-fixture-credentials.mjs')],
    REPO,
  );
  relatorio.global('check-fixture-credentials verde', gate.codigo === 0, {
    medido: gate.saida.slice(-600),
  });
}

function rodar(comando, args, cwd, env = ambienteBase()) {
  return new Promise((resolve) => {
    const filho = spawn(comando, args, {
      cwd,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saida = '';
    filho.stdout.on('data', (p) => {
      saida += p;
    });
    filho.stderr.on('data', (p) => {
      saida += p;
    });
    filho.on('exit', (codigo) => resolve({ codigo, saida }));
    filho.on('error', (erro) =>
      resolve({ codigo: -1, saida: String(erro.message) }),
    );
  });
}

/* ======================================================================== */
/* Execucao                                                                 */
/* ======================================================================== */

function selecionar() {
  const so =
    typeof ARGS.so === 'string'
      ? new Set(ARGS.so.split(',').map((s) => s.trim()))
      : null;
  const grupos =
    typeof ARGS.grupos === 'string'
      ? new Set(ARGS.grupos.split(',').map((s) => s.trim().toUpperCase()))
      : null;
  return CASOS.filter(
    (caso) =>
      (!so || so.has(caso.id)) &&
      (!grupos || grupos.has(caso.id.replace(/[0-9-].*$/, ''))) &&
      !(ARGS['sem-exclusivos'] && caso.exclusivo),
  );
}

async function rodarCaso(m, relatorio, def) {
  const c = relatorio.caso(def.id, def.titulo, { canal: def.canal });
  const prazo =
    def.id === 'G1'
      ? (Number(ARGS['g1-minutos'] || 3) + 4) * MINUTO
      : 8 * MINUTO;
  console.log(`${ROTULO} -> ${def.id} ${def.titulo}`);
  // O teto do caso nao pode segurar o processo no fim: o timer e abortado e,
  // abortado, a promessa nunca resolve (sem rejeicao solta).
  const teto = new AbortController();
  const limite = esperar(prazo, undefined, { signal: teto.signal }).then(
    () => {
      throw new Error(`o caso passou de ${prazo / MINUTO} min`);
    },
    (erro) => {
      if (erro?.name === 'AbortError') return new Promise(() => {});
      throw erro;
    },
  );
  try {
    await contexto.run(c, () => Promise.race([def.fn(c, m), limite]));
    teto.abort();
    c.concluir();
  } catch (erro) {
    teto.abort();
    if (erro instanceof Bloqueio) {
      c.bloquear(erro.message);
      c.concluir();
    } else {
      c.concluir(erro);
    }
  }
  console.log(
    `${ROTULO} <- ${def.id} ${c.status}${c.erro ? ` (${String(c.erro).split('\n')[0].slice(0, 200)})` : ''}`,
  );
  relatorio.gravar();
}

async function cenarios() {
  conferirNode();
  const conta = lerConta();
  if (!conta.tenantId || !conta.vinculos)
    throw new Error('conta.json sem a conta montada: rode montar-conta.mjs');
  const vivo = await fetch(`${conta.apiUrl}/health/live`, {
    signal: AbortSignal.timeout(3_000),
  }).catch(() => null);
  if (!vivo?.ok)
    throw new Error(`API fora do ar em ${conta.apiUrl}: rode subir.mjs`);
  const banco = await abrirBanco(conta);
  const relatorio = new Relatorio({
    ambiente: {
      node: process.version,
      apiUrl: conta.apiUrl,
      tenantId: conta.tenantId,
      branchId: conta.branchId,
      paralelo: Number(ARGS.paralelo || 4),
    },
  });
  const m = new Mundo(conta, banco, relatorio);
  try {
    for (const papel of Object.keys(m.s)) {
      if (papel === 'dono' || papel === 'dono2') continue;
      await m.s[papel].entrar();
    }
    await m.s.dono2.entrar();
    // Base da rodada: caixa aberto (o aceite do link exige), faixa rapida 1 a
    // 2 min e a configuracao inicial.
    await abrirCaixa(m.s.gerente);
    await m.mudarFaixa(1, 2);
    await m.configurar(conta.configuracaoInicial);

    const escolhidos = selecionar();
    const paralelos = escolhidos.filter((d) => !d.exclusivo);
    const exclusivos = escolhidos.filter((d) => d.exclusivo && !d.ultimo);
    const ultimos = escolhidos.filter((d) => d.ultimo);
    const largura = Math.max(1, Number(ARGS.paralelo || 4));
    let proximo = 0;
    await Promise.all(
      Array.from({ length: largura }, async () => {
        while (proximo < paralelos.length) {
          const def = paralelos[proximo];
          proximo += 1;
          await rodarCaso(m, relatorio, def);
        }
      }),
    );
    for (const def of [...exclusivos, ...ultimos])
      await rodarCaso(m, relatorio, def);

    await conferenciasGlobais(m, relatorio);
  } finally {
    try {
      await m.mudarFaixa(conta.loja?.prepMin ?? 40, conta.loja?.prepMax ?? 60);
      await m.configurar(conta.configuracaoInicial);
    } catch (erro) {
      relatorio.global('configuracao devolvida no fim', false, {
        medido: String(erro.message || erro),
      });
    }
    const caminho = relatorio.gravar();
    await banco.end().catch(() => undefined);
    imprimir(relatorio.json());
    console.log(`${ROTULO} relatorio: ${caminho}`);
    const r = relatorio.resumo();
    process.exitCode = r.falhou > 0 || r.globaisReprovadas > 0 ? 1 : 0;
  }
}

/** `--processo`: reset -> subir (filho) -> montar -> cenarios -> parar. */
async function processo() {
  conferirNode();
  const passo = async (rotulo, script, args = []) => {
    console.log(`${ROTULO} [processo] ${rotulo}`);
    const r = await rodar(
      process.execPath,
      [join(AQUI, script), ...args],
      REPO,
      process.env,
    );
    process.stdout.write(r.saida);
    if (r.codigo !== 0) throw new Error(`${rotulo} falhou (${r.codigo})`);
  };
  await passo('reset', 'reset.mjs');
  console.log(`${ROTULO} [processo] subir`);
  const subida = spawn(process.execPath, [join(AQUI, 'subir.mjs')], {
    cwd: REPO,
    env: process.env,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  try {
    const limite = Date.now() + 240_000;
    for (;;) {
      if (subida.exitCode !== null)
        throw new Error(`subir.mjs saiu com ${subida.exitCode}`);
      const ok = await fetch('http://127.0.0.1:3434/estado', {
        signal: AbortSignal.timeout(1_000),
      })
        .then((r) => r.ok)
        .catch(() => false);
      if (ok) break;
      if (Date.now() > limite)
        throw new Error('a subida nao ficou pronta em 4 min');
      await esperar(1_000);
    }
    await passo('montar', 'montar-conta.mjs');
    await cenarios();
  } finally {
    await fetch('http://127.0.0.1:3434/parar', {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
    }).catch(() => undefined);
    await new Promise((ok) => {
      if (subida.exitCode !== null) return ok();
      const t = setTimeout(() => {
        subida.kill('SIGKILL');
        ok();
      }, 30_000);
      subida.once('exit', () => {
        clearTimeout(t);
        ok();
      });
      return undefined;
    });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (ARGS.lista) {
    for (const caso of CASOS)
      console.log(
        `${caso.id.padEnd(12)} ${caso.exclusivo ? '[exclusivo] ' : ''}${caso.titulo}`,
      );
  } else {
    (ARGS.processo ? processo() : cenarios()).catch((erro) => {
      console.error(
        `${ROTULO} REPROVADO: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
      if (erro?.detalhe) console.error(`  ${erro.detalhe}`);
      process.exitCode = 1;
    });
  }
}

// O roteiro de tela (`cenarios-tela.cjs`) monta os pedidos com o mesmo Mundo.
export { CASOS, codigoDe, Mundo, contexto };
