#!/usr/bin/env node
'use strict';
/**
 * PARCEIROS FALSOS DA CONTA DE TESTE DO PRONTO PELO TEMPO (15/11/2026).
 *
 * Um processo so, duas portas:
 *   - iFood falso na 3999 (Merchant API: token, polling + ack de eventos,
 *     detalhe do pedido, confirm, startPreparation, readyToPickup, dispatch,
 *     cancellationReasons, requestCancellation, decisao do cancelamento pedido
 *     pelo cliente, merchants);
 *   - 99Food falsa na 3998 (token por loja, detalhe, confirm, cancel, ready,
 *     delivered, apply/cancel, loja e cardapio) e o WEBHOOK assinado que ela
 *     manda para a API (`didi-header-sign = md5(corpo + segredo do app)`).
 *
 * O iFood falso de 05-06/11 vivia no scratchpad e se perdeu; este fica
 * versionado em `services/api/test/ready-clock/`. Os gotchas daquela rodada
 * valem aqui:
 *   - as rotas `/_sim/*` passam POR FORA da exigencia de token;
 *   - o iFood real RECUSA (400, sem evento) acao em pedido cancelado, e o falso
 *     tambem: senao o CFM tardio sobrescreve o CAN;
 *   - os eventos do iFood tem resolucao de SEGUNDO (o `createdAt` sai sem
 *     milissegundos) e o empate e decidido pela ordem da pagina;
 *   - quem injeta evento espera `eventosPendentes === 0` antes (ver
 *     `GET /_sim/estado`).
 *
 * A API de controle (`/_sim/*`, nas duas portas, mesmo estado) esta no
 * README.md desta pasta. Nada aqui fala com a internet: o unico destino de
 * saida e o webhook da 99Food, e ele so aceita endereco local.
 *
 * Variaveis (todas com padrao seguro para a conta local):
 *   FAKE_IFOOD_PORT (3999), FAKE_99FOOD_PORT (3998), FAKE_HOST (127.0.0.1)
 *   FAKE_IFOOD_CLIENT_ID / FAKE_IFOOD_CLIENT_SECRET (sem eles, aceita qualquer)
 *   FAKE_IFOOD_MERCHANT_IDS (lista separada por virgula)
 *   FAKE_99FOOD_APP_ID / FAKE_99FOOD_APP_SECRET (o segredo assina o webhook)
 *   FAKE_99FOOD_WEBHOOK_URL (http://127.0.0.1:3433/api/webhooks/providers/99food)
 */

const http = require('node:http');
const crypto = require('node:crypto');

const HOST = process.env.FAKE_HOST || '127.0.0.1';
const PORTA_IFOOD = Number(process.env.FAKE_IFOOD_PORT || 3999);
const PORTA_99 = Number(process.env.FAKE_99FOOD_PORT || 3998);
const IFOOD_CLIENT_ID = process.env.FAKE_IFOOD_CLIENT_ID || '';
const IFOOD_CLIENT_SECRET = process.env.FAKE_IFOOD_CLIENT_SECRET || '';
const APP_ID_99 = process.env.FAKE_99FOOD_APP_ID || '';
const APP_SECRET_99 = process.env.FAKE_99FOOD_APP_SECRET || '';
const WEBHOOK_99 =
  process.env.FAKE_99FOOD_WEBHOOK_URL ||
  'http://127.0.0.1:3433/api/webhooks/providers/99food';
const LIMITE_LOG = 20_000;
const LIMITE_CORPO = 2 * 1024 * 1024;

const HOSTS_LOCAIS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
if (!HOSTS_LOCAIS.has(HOST)) {
  throw new Error('fake-parceiros: so escuta em endereco local');
}
if (!HOSTS_LOCAIS.has(new URL(WEBHOOK_99).hostname)) {
  throw new Error(
    'fake-parceiros: o webhook da 99Food so vai para endereco local',
  );
}

/** Motivos do iFood (o real devolve `cancelCodeId` + `description`). */
const MOTIVOS_IFOOD = [
  { cancelCodeId: '501', description: 'PROBLEMAS DE SISTEMA' },
  { cancelCodeId: '502', description: 'PEDIDO EM DUPLICIDADE' },
  { cancelCodeId: '503', description: 'ITEM INDISPONIVEL' },
  { cancelCodeId: '504', description: 'RESTAURANTE SEM MOTOBOY' },
  { cancelCodeId: '505', description: 'CARDAPIO DESATUALIZADO' },
  { cancelCodeId: '506', description: 'PEDIDO FORA DA AREA DE ENTREGA' },
  { cancelCodeId: '509', description: 'DIFICULDADES INTERNAS DO RESTAURANTE' },
];

/** `reason_id` aceitos pela 99Food (`/v1/order/order/cancel`). */
const MOTIVOS_99 = [
  1010, 1020, 1030, 1040, 1050, 1060, 1070, 1071, 1072, 1073, 1074, 1080,
];

/* ------------------------------------------------------------------------ */
/* Estado                                                                   */
/* ------------------------------------------------------------------------ */

const estado = {
  seq: 0,
  log: [],
  falhas: [],
  ifood: {
    merchants: new Map(),
    tokens: new Set(),
    pedidos: new Map(),
    /** Fila de eventos ainda sem ack, na ordem de emissao. */
    pendentes: [],
    /** Ultimo segundo usado por pedido: dois eventos do mesmo pedido nunca empatam. */
    ultimoSegundo: new Map(),
    recusarCancelamento: new Set(),
  },
  noventaENove: {
    lojas: new Map(),
    tokens: new Map(),
    pedidos: new Map(),
    webhooks: [],
  },
};

for (const id of String(process.env.FAKE_IFOOD_MERCHANT_IDS || '')
  .split(',')
  .map((v) => v.trim())
  .filter(Boolean)) {
  estado.ifood.merchants.set(id, {
    id,
    name: `Loja de teste ${id.slice(0, 8)}`,
  });
}

function registrar(entrada) {
  estado.seq += 1;
  const linha = { seq: estado.seq, at: new Date().toISOString(), ...entrada };
  estado.log.push(linha);
  if (estado.log.length > LIMITE_LOG)
    estado.log.splice(0, estado.log.length - LIMITE_LOG);
  return linha;
}

/* ------------------------------------------------------------------------ */
/* Utilitarios HTTP                                                         */
/* ------------------------------------------------------------------------ */

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    const partes = [];
    let total = 0;
    req.on('data', (parte) => {
      total += parte.length;
      if (total > LIMITE_CORPO) {
        reject(new Error('corpo grande demais'));
        req.destroy();
        return;
      }
      partes.push(parte);
    });
    req.on('end', () => resolve(Buffer.concat(partes).toString('utf8')));
    req.on('error', reject);
  });
}

function responder(res, status, corpo, cabecalhos = {}) {
  if (status === 204 || corpo === undefined) {
    res.writeHead(status, cabecalhos);
    res.end();
    return '';
  }
  const texto = typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(texto),
    ...cabecalhos,
  });
  res.end(texto);
  return texto;
}

/**
 * JSON.parse que nao arredonda inteiro longo: a API manda `order_id` de 19
 * digitos como NUMERO (o adaptador escreve os digitos crus). Inteiro com 16
 * digitos ou mais vira texto antes do parse, fora de strings.
 */
function parseJsonSeguro(texto) {
  if (!texto) return null;
  let saida = '';
  let i = 0;
  while (i < texto.length) {
    const c = texto[i];
    if (c === '"') {
      const inicio = i;
      i += 1;
      while (i < texto.length && texto[i] !== '"')
        i += texto[i] === '\\' ? 2 : 1;
      i += 1;
      saida += texto.slice(inicio, i);
      continue;
    }
    if (c === '-' || (c >= '0' && c <= '9')) {
      const inicio = i;
      if (c === '-') i += 1;
      const inicioDigitos = i;
      while (i < texto.length && texto[i] >= '0' && texto[i] <= '9') i += 1;
      const prox = texto[i];
      if (prox === '.' || prox === 'e' || prox === 'E') {
        while (i < texto.length && /[0-9eE+\-.]/.test(texto[i])) i += 1;
        saida += texto.slice(inicio, i);
        continue;
      }
      const token = texto.slice(inicio, i);
      saida += i - inicioDigitos >= 16 ? `"${token}"` : token;
      continue;
    }
    saida += c;
    i += 1;
  }
  return JSON.parse(saida);
}

function lerJson(texto) {
  try {
    return parseJsonSeguro(texto);
  } catch {
    return null;
  }
}

function segundoIso(ms) {
  return new Date(Math.floor(ms / 1000) * 1000)
    .toISOString()
    .replace('.000Z', 'Z');
}

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function reais(centavos) {
  return Math.round(Number(centavos || 0)) / 100;
}

function idNumerico() {
  // 19 digitos, como o order_id da 99Food (fora da faixa segura do Number).
  const corpo =
    crypto.randomInt(100_000_000, 999_999_999).toString() +
    crypto.randomInt(1_000_000_000, 9_999_999_999).toString();
  return `5${corpo}`.slice(0, 19);
}

/* ------------------------------------------------------------------------ */
/* Falhas injetaveis                                                        */
/* ------------------------------------------------------------------------ */

/**
 * `{ parceiro: 'ifood'|'99food', caminho: 'readyToPickup' | '/regex/',
 *    metodo?, status?, vezes, atrasoMs?, corpo? }`
 * Casa por substring do caminho (ou regex entre barras). `vezes` desce a cada
 * uso; com 0 a falha sai da lista.
 */
function falhaPara(parceiro, metodo, caminho) {
  for (const falha of estado.falhas) {
    if (falha.parceiro !== parceiro) continue;
    if (falha.metodo && falha.metodo.toUpperCase() !== metodo) continue;
    const casa =
      falha.caminho.startsWith('/') &&
      falha.caminho.endsWith('/') &&
      falha.caminho.length > 2
        ? new RegExp(falha.caminho.slice(1, -1)).test(caminho)
        : caminho.includes(falha.caminho);
    if (!casa) continue;
    falha.vezes -= 1;
    if (falha.vezes <= 0) estado.falhas.splice(estado.falhas.indexOf(falha), 1);
    return falha;
  }
  return null;
}

/* ------------------------------------------------------------------------ */
/* iFood                                                                    */
/* ------------------------------------------------------------------------ */

const EVENTO_IFOOD = {
  PLC: 'PLACED',
  CFM: 'CONFIRMED',
  RTP: 'READY_TO_PICKUP',
  DSP: 'DISPATCHED',
  CON: 'CONCLUDED',
  CAN: 'CANCELLED',
  CCR: 'CONSUMER_CANCELLATION_REQUESTED',
  CCA: 'CONSUMER_CANCELLATION_ACCEPTED',
  CCD: 'CONSUMER_CANCELLATION_DENIED',
  CRF: 'CANCELLATION_REQUEST_FAILED',
  HSD: 'HANDSHAKE_DISPUTE',
};

function emitirIfood(pedido, code, extra = {}) {
  const agora = Date.now();
  let segundo = Math.floor(agora / 1000);
  const anterior = estado.ifood.ultimoSegundo.get(pedido.id);
  // Dois eventos do mesmo pedido no mesmo segundo empatariam (o iFood decide
  // pela ordem da pagina). O falso nunca gera o empate: o segundo seguinte.
  if (anterior !== undefined && segundo <= anterior) segundo = anterior + 1;
  estado.ifood.ultimoSegundo.set(pedido.id, segundo);
  const evento = {
    id: crypto.randomUUID(),
    code,
    fullCode: extra.fullCode || EVENTO_IFOOD[code] || code,
    orderId: pedido.id,
    merchantId: pedido.merchant.id,
    createdAt: segundoIso(segundo * 1000),
    ...(extra.metadata ? { metadata: extra.metadata } : {}),
  };
  estado.ifood.pendentes.push(evento);
  registrar({
    parceiro: 'ifood',
    tipo: 'evento',
    pedido: pedido.id,
    code,
    fullCode: evento.fullCode,
  });
  return evento;
}

function statusPorEvento(pedido, code) {
  const mapa = {
    CFM: 'CONFIRMED',
    RTP: 'READY_TO_PICKUP',
    DSP: 'DISPATCHED',
    CON: 'CONCLUDED',
    CAN: 'CANCELLED',
  };
  if (mapa[code]) pedido.orderStatus = mapa[code];
}

function novoPedidoIfood(corpo) {
  const merchantId = corpo.merchantId || [...estado.ifood.merchants.keys()][0];
  if (!merchantId) throw new Error('nenhum merchant cadastrado no iFood falso');
  const tipo = String(corpo.tipo || 'RETIRADA').toUpperCase();
  const agora = Date.now();
  const itens =
    Array.isArray(corpo.itens) && corpo.itens.length > 0
      ? corpo.itens
      : [
          {
            externalCode: 'SEM-CODIGO',
            nome: 'Item de teste',
            quantidade: 1,
            precoCentavos: 1000,
          },
        ];
  const items = itens.map((item, index) => {
    const quantidade = Number(item.quantidade || 1);
    const unit = reais(item.precoCentavos);
    return {
      index: index + 1,
      id: crypto.randomUUID(),
      externalCode: item.externalCode,
      name: item.nome || 'Item',
      quantity: quantidade,
      unit: 'UN',
      unitPrice: unit,
      price: unit,
      optionsPrice: 0,
      totalPrice: Math.round(unit * quantidade * 100) / 100,
      options: [],
      ...(item.observacao ? { observations: item.observacao } : {}),
    };
  });
  const subTotal =
    Math.round(items.reduce((s, i) => s + i.totalPrice, 0) * 100) / 100;
  const entrega =
    tipo.startsWith('ENTREGA') ||
    (tipo === 'AGENDADO' && corpo.agendado?.tipo !== 'TAKEOUT');
  const deliveryFee = entrega ? 5 : 0;
  const orderAmount = Math.round((subTotal + deliveryFee) * 100) / 100;
  const id = corpo.id || crypto.randomUUID();
  const displayId = String(crypto.randomInt(1000, 9999));
  const cliente = corpo.cliente || {};
  const pedido = {
    id,
    displayId,
    createdAt: corpo.createdAt || segundoIso(agora),
    orderType: entrega ? 'DELIVERY' : tipo === 'SALAO' ? 'INDOOR' : 'TAKEOUT',
    orderTiming: tipo === 'AGENDADO' ? 'SCHEDULED' : 'IMMEDIATE',
    salesChannel: 'IFOOD',
    category: 'FOOD',
    merchant: {
      id: merchantId,
      name: estado.ifood.merchants.get(merchantId)?.name || 'Loja de teste',
    },
    customer: {
      id: crypto.randomUUID(),
      name: cliente.nome || 'Cliente Teste',
      phone: {
        number: cliente.telefone || '0800 000 0000',
        localizer: '12345678',
        localizerExpiration: segundoIso(agora + 6 * 3600_000),
      },
      documentNumber: null,
    },
    items,
    total: {
      subTotal,
      deliveryFee,
      benefits: 0,
      additionalFees: 0,
      orderAmount,
    },
    payments: {
      prepaid: orderAmount,
      pending: 0,
      methods: [
        {
          method: 'CREDIT',
          type: 'ONLINE',
          value: orderAmount,
          prepaid: true,
          currency: 'BRL',
        },
      ],
    },
    extraInfo: corpo.observacao || null,
    orderStatus: 'PLACED',
  };
  if (entrega) {
    pedido.delivery = {
      mode: 'DEFAULT',
      deliveredBy:
        tipo === 'ENTREGA_LOJA' || corpo.agendado?.entregaLoja
          ? 'MERCHANT'
          : 'IFOOD',
      deliveryDateTime: segundoIso(agora + 45 * 60_000),
      pickupCode: String(crypto.randomInt(1000, 9999)),
      deliveryAddress: {
        formattedAddress: 'Rua de Teste, 100',
        streetName: 'Rua de Teste',
        streetNumber: '100',
        neighborhood: 'Centro',
        city: 'Cidade Teste',
        state: 'SP',
        postalCode: '01000000',
        coordinates: { latitude: -23.55, longitude: -46.63 },
      },
    };
  } else if (tipo === 'SALAO') {
    pedido.indoor = {
      mode: 'DEFAULT',
      table: String(corpo.mesa || '7'),
      deliveryDateTime: segundoIso(agora + 30 * 60_000),
    };
  } else {
    pedido.takeout = {
      mode: 'DEFAULT',
      takeoutDateTime: segundoIso(agora + 30 * 60_000),
    };
  }
  if (tipo === 'AGENDADO') {
    const ag = corpo.agendado || {};
    const inicio = ag.entregaEm
      ? Date.parse(ag.entregaEm)
      : agora + 60 * 60_000;
    pedido.schedule = {
      deliveryDateTimeStart: segundoIso(inicio),
      deliveryDateTimeEnd: segundoIso(inicio + 30 * 60_000),
    };
    if (ag.tipo === 'TAKEOUT') {
      pedido.orderType = 'TAKEOUT';
      delete pedido.delivery;
      pedido.takeout = { mode: 'DEFAULT', takeoutDateTime: segundoIso(inicio) };
      pedido.total.deliveryFee = 0;
    }
    if (ag.comPreparo !== false) {
      const preparo = ag.preparoEm
        ? Date.parse(ag.preparoEm)
        : inicio - 40 * 60_000;
      pedido.preparationStartDateTime = segundoIso(preparo);
    }
  }
  estado.ifood.pedidos.set(id, pedido);
  emitirIfood(pedido, 'PLC');
  if (corpo.aceitoPeloParceiro) {
    pedido.orderStatus = 'CONFIRMED';
    emitirIfood(pedido, 'CFM');
  }
  return pedido;
}

function cancelado(pedido) {
  return pedido.orderStatus === 'CANCELLED';
}

async function rotaIfood(req, res, url, texto) {
  const caminho = url.pathname;
  const metodo = req.method;
  const corpo = texto ? lerJson(texto) : null;
  const base = {
    parceiro: 'ifood',
    metodo,
    caminho,
    consulta: url.search || undefined,
  };

  if (metodo === 'POST' && caminho === '/authentication/v1.0/oauth/token') {
    const form = new URLSearchParams(texto || '');
    const clientId = form.get('clientId') || form.get('client_id') || '';
    const clientSecret =
      form.get('clientSecret') || form.get('client_secret') || '';
    const confere =
      !IFOOD_CLIENT_ID ||
      (clientId === IFOOD_CLIENT_ID && clientSecret === IFOOD_CLIENT_SECRET);
    if (!confere) {
      registrar({ ...base, status: 401 });
      return responder(res, 401, {
        code: 'Unauthorized',
        message: 'invalid client',
      });
    }
    const token = `falso-ifood-${crypto.randomBytes(12).toString('hex')}`;
    estado.ifood.tokens.add(token);
    registrar({ ...base, status: 200 });
    return responder(res, 200, {
      accessToken: token,
      type: 'bearer',
      expiresIn: 21600,
    });
  }

  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!estado.ifood.tokens.has(token)) {
    registrar({ ...base, status: 401 });
    return responder(res, 401, {
      code: 'Unauthorized',
      message: 'token invalido',
    });
  }

  if (metodo === 'GET' && caminho === '/merchant/v1.0/merchants') {
    registrar({ ...base, status: 200 });
    return responder(
      res,
      200,
      [...estado.ifood.merchants.values()].map((m) => ({
        id: m.id,
        name: m.name,
        corporateName: m.name,
      })),
    );
  }
  const merchant = /^\/merchant\/v1\.0\/merchants\/([^/]+)(\/.*)?$/.exec(
    caminho,
  );
  if (merchant) {
    const id = decodeURIComponent(merchant[1]);
    const resto = merchant[2] || '';
    if (!estado.ifood.merchants.has(id)) {
      registrar({ ...base, status: 404 });
      return responder(res, 404, { code: 'NotFound' });
    }
    registrar({ ...base, status: 200 });
    if (resto === '/status')
      return responder(res, 200, [
        {
          operation: 'delivery',
          salesChannel: 'IFOOD',
          available: true,
          state: 'OK',
          validations: [],
        },
      ]);
    if (resto === '/interruptions') return responder(res, 200, []);
    if (resto === '/opening-hours')
      return responder(res, 200, { storeId: id, shifts: [] });
    return responder(res, 200, {
      id,
      name: estado.ifood.merchants.get(id).name,
    });
  }

  if (metodo === 'GET' && caminho === '/events/v1.0/events:polling') {
    const merchants = String(req.headers['x-polling-merchants'] || '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    const lista = estado.ifood.pendentes
      .filter((e) => merchants.length === 0 || merchants.includes(e.merchantId))
      .slice(0, 100);
    registrar({
      ...base,
      status: lista.length ? 200 : 204,
      eventos: lista.length,
    });
    return lista.length ? responder(res, 200, lista) : responder(res, 204);
  }
  if (metodo === 'POST' && caminho === '/events/v1.0/events/acknowledgment') {
    const ids = new Set(
      (Array.isArray(corpo) ? corpo : []).map((e) => e && e.id).filter(Boolean),
    );
    const antes = estado.ifood.pendentes.length;
    estado.ifood.pendentes = estado.ifood.pendentes.filter(
      (e) => !ids.has(e.id),
    );
    registrar({
      ...base,
      status: 202,
      ack: antes - estado.ifood.pendentes.length,
    });
    return responder(res, 202, undefined);
  }

  const ordem = /^\/order\/v1\.0\/orders\/([^/]+)(?:\/([A-Za-z]+))?$/.exec(
    caminho,
  );
  if (ordem) {
    const id = decodeURIComponent(ordem[1]);
    const acao = ordem[2] || '';
    const pedido = estado.ifood.pedidos.get(id);
    const comPedido = { ...base, pedido: id, acao: acao || 'detail' };
    if (!pedido) {
      registrar({ ...comPedido, status: 404 });
      return responder(res, 404, {
        code: 'NotFound',
        message: 'order not found',
      });
    }
    if (metodo === 'GET' && !acao) {
      registrar({ ...comPedido, status: 200 });
      const { orderStatus, ...detalhe } = pedido;
      return responder(res, 200, { ...detalhe, orderStatus });
    }
    if (metodo === 'GET' && acao === 'cancellationReasons') {
      registrar({ ...comPedido, status: cancelado(pedido) ? 204 : 200 });
      return cancelado(pedido)
        ? responder(res, 204)
        : responder(res, 200, MOTIVOS_IFOOD);
    }
    if (metodo === 'GET' && acao === 'tracking') {
      registrar({ ...comPedido, status: 404 });
      return responder(res, 404, { code: 'NotFound' });
    }
    if (metodo === 'POST') {
      if (
        ['confirm', 'startPreparation', 'readyToPickup', 'dispatch'].includes(
          acao,
        )
      ) {
        if (cancelado(pedido)) {
          // O iFood real recusa e NAO emite evento (gotcha de 06/11).
          registrar({ ...comPedido, status: 400, corpo: corpo || undefined });
          return responder(res, 400, {
            code: 'BadRequest',
            message: 'Order is cancelled',
          });
        }
        registrar({ ...comPedido, status: 202, corpo: corpo || undefined });
        if (acao === 'confirm') {
          statusPorEvento(pedido, 'CFM');
          emitirIfood(pedido, 'CFM');
        }
        if (acao === 'readyToPickup') {
          statusPorEvento(pedido, 'RTP');
          emitirIfood(pedido, 'RTP');
        }
        if (acao === 'dispatch') {
          statusPorEvento(pedido, 'DSP');
          emitirIfood(pedido, 'DSP');
        }
        return responder(res, 202, undefined);
      }
      if (acao === 'requestCancellation') {
        if (cancelado(pedido)) {
          registrar({ ...comPedido, status: 400, corpo: corpo || undefined });
          return responder(res, 400, {
            code: 'BadRequest',
            message: 'Order is cancelled',
          });
        }
        const codigo = corpo && (corpo.cancellationCode || corpo.reason);
        if (!codigo) {
          registrar({ ...comPedido, status: 400, corpo: corpo || undefined });
          return responder(res, 400, {
            code: 'BadRequest',
            message: 'Field cancellationCode is required',
          });
        }
        registrar({ ...comPedido, status: 202, corpo: corpo || undefined });
        if (estado.ifood.recusarCancelamento.has(id)) {
          emitirIfood(pedido, 'CRF', {
            metadata: { CANCEL_CODE: String(codigo) },
          });
        } else {
          statusPorEvento(pedido, 'CAN');
          emitirIfood(pedido, 'CAN', {
            metadata: {
              CANCEL_CODE: String(codigo),
              CANCEL_ORIGIN: 'MERCHANT',
            },
          });
        }
        return responder(res, 202, undefined);
      }
      if (acao === 'acceptCancellation' || acao === 'denyCancellation') {
        if (
          !pedido.cancelamentoCliente ||
          pedido.cancelamentoCliente.decidido
        ) {
          registrar({ ...comPedido, status: 409 });
          return responder(res, 409, {
            code: 'Conflict',
            message: 'cancellation already decided',
          });
        }
        pedido.cancelamentoCliente.decidido = acao;
        registrar({ ...comPedido, status: 202 });
        if (acao === 'acceptCancellation') {
          emitirIfood(pedido, 'CCA');
          statusPorEvento(pedido, 'CAN');
          emitirIfood(pedido, 'CAN', {
            metadata: { CANCEL_ORIGIN: 'CONSUMER' },
          });
        } else {
          emitirIfood(pedido, 'CCD');
        }
        return responder(res, 202, undefined);
      }
      if (acao === 'validatePickupCode' || acao === 'verifyDeliveryCode') {
        registrar({ ...comPedido, status: 200 });
        return responder(res, 200, { success: true });
      }
    }
    registrar({ ...comPedido, status: 404 });
    return responder(res, 404, { code: 'NotFound' });
  }

  const disputa =
    /^\/order\/v1\.0\/disputes\/([^/]+)\/(accept|reject|alternatives\/[^/]+)$/.exec(
      caminho,
    );
  if (disputa && metodo === 'POST') {
    registrar({ ...base, disputa: disputa[1], status: 202 });
    return responder(res, 202, undefined);
  }

  // Gestao (catalogo, avaliacoes, financeiro): o roteiro do pronto nao usa;
  // responde vazio e fica no diario para quem quiser medir o ruido.
  if (metodo === 'GET' && /^\/(catalog|review|financial)\//.test(caminho)) {
    registrar({ ...base, status: 200, gestao: true });
    return responder(res, 200, []);
  }
  registrar({ ...base, status: 404 });
  return responder(res, 404, { code: 'NotFound' });
}

/* ------------------------------------------------------------------------ */
/* 99Food                                                                   */
/* ------------------------------------------------------------------------ */

function ok99(data) {
  return {
    errno: 0,
    errmsg: 'ok',
    requestId: crypto.randomBytes(8).toString('hex'),
    data: data ?? null,
  };
}

function erro99(errno, errmsg) {
  return {
    errno,
    errmsg,
    requestId: crypto.randomBytes(8).toString('hex'),
    data: null,
  };
}

function tokenDaLoja(appShopId) {
  let atual = estado.noventaENove.tokens.get(appShopId);
  if (!atual) {
    atual = {
      token: `falso-99-${crypto.randomBytes(12).toString('hex')}`,
      expira: Math.floor(Date.now() / 1000) + 7 * 86400,
    };
    estado.noventaENove.tokens.set(appShopId, atual);
  }
  return atual;
}

function lojaDoToken(token) {
  for (const [loja, valor] of estado.noventaENove.tokens)
    if (valor.token === token) return loja;
  return null;
}

function novoPedido99(corpo) {
  const appShopId = corpo.appShopId || [...estado.noventaENove.lojas.keys()][0];
  if (!appShopId) throw new Error('nenhuma loja cadastrada na 99Food falsa');
  const tipo = String(corpo.tipo || 'RETIRADA').toUpperCase();
  if (tipo === 'AGENDADO') throw new Error('a 99Food nao tem agendado mapeado');
  const deliveryType = tipo === 'RETIRADA' ? 0 : tipo === 'ENTREGA_99' ? 1 : 2;
  const itens =
    Array.isArray(corpo.itens) && corpo.itens.length > 0
      ? corpo.itens
      : [
          {
            appItemId: 'SEM-CODIGO',
            nome: 'Item de teste',
            quantidade: 1,
            precoCentavos: 1000,
          },
        ];
  const orderItems = itens.map((item) => {
    const quantidade = Number(item.quantidade || 1);
    const preco = Math.round(Number(item.precoCentavos || 0));
    return {
      app_item_id: item.appItemId,
      name: item.nome || 'Item',
      amount: quantidade,
      sku_price: preco,
      total_price: preco * quantidade,
      remark: item.observacao || '',
      sub_item_list: [],
    };
  });
  const orderPrice = orderItems.reduce((s, i) => s + i.total_price, 0);
  const deliveryPrice = deliveryType === 0 ? 0 : 500;
  const orderId = corpo.orderId || idNumerico();
  const cliente = corpo.cliente || {};
  const agora = Math.floor(Date.now() / 1000);
  const info = {
    order_id: orderId,
    order_index: crypto.randomInt(100, 999),
    create_time: agora,
    status: 100,
    delivery_type: deliveryType,
    fulfillment_mode: deliveryType === 0 ? 1 : 2,
    pay_type: 1,
    pay_method: 1,
    pay_channel: 212,
    remark: corpo.observacao || '',
    takeaway_code:
      deliveryType === 0 ? String(crypto.randomInt(1000, 9999)) : '',
    handover_code:
      deliveryType === 1 ? String(crypto.randomInt(1000, 9999)) : '',
    expected_cook_eta: agora + 20 * 60,
    price: {
      order_price: orderPrice,
      delivery_price: deliveryPrice,
      ...(deliveryType === 2 ? { real_price: orderPrice + deliveryPrice } : {}),
      customer_need_paying_money: 0,
      items_discount: 0,
      delivery_discount: 0,
      others_fees: {},
    },
    receive_address: {
      name: cliente.nome || 'Cliente Teste',
      virtual_phone_number: cliente.telefone || '0800 000 0000',
      locator: '1234',
      formatted_address: 'Rua de Teste, 200',
      street_name: 'Rua de Teste',
      street_number: '200',
      district: 'Centro',
      city: 'Cidade Teste',
      state: 'SP',
      postal_code: '01000000',
      poi_lat: -23.551,
      poi_lng: -46.631,
    },
    order_items: orderItems,
  };
  const pedido = { orderId, appShopId, info, status: 'NOVO' };
  estado.noventaENove.pedidos.set(orderId, pedido);
  return pedido;
}

/**
 * Manda um evento ASSINADO para a API. `assinatura: 'errada'` troca o MD5;
 * `'ausente'` nao manda o cabecalho. Repete ate 3 vezes em 503 (a 99Food real
 * reenvia ate receber o ack).
 */
async function webhook99(appShopId, type, data, opcoes = {}) {
  const envelope = {
    app_id: APP_ID_99 || '0',
    app_shop_id: appShopId,
    type,
    timestamp: Math.floor(Date.now() / 1000),
    data,
  };
  const corpo = JSON.stringify(envelope);
  const assinaturaCerta = crypto
    .createHash('md5')
    .update(corpo, 'utf8')
    .update(APP_SECRET_99, 'utf8')
    .digest('hex');
  const assinatura =
    opcoes.assinatura === 'errada'
      ? crypto.createHash('md5').update(`${corpo}x`).digest('hex')
      : assinaturaCerta;
  const tentativas = [];
  for (let tentativa = 1; tentativa <= 3; tentativa += 1) {
    let status = 0;
    let resposta = '';
    try {
      const headers = {
        'content-type': 'application/json',
        'user-agent': 'fake-99food/1',
      };
      if (opcoes.assinatura !== 'ausente')
        headers['didi-header-sign'] = assinatura;
      const r = await fetch(WEBHOOK_99, {
        method: 'POST',
        headers,
        body: corpo,
        signal: AbortSignal.timeout(8_000),
      });
      status = r.status;
      resposta = (await r.text()).slice(0, 300);
    } catch (erro) {
      resposta = String(erro && erro.message ? erro.message : erro).slice(
        0,
        200,
      );
    }
    tentativas.push({ tentativa, status, resposta });
    if (status !== 503 || opcoes.assinatura === 'errada') break;
    await esperar(2_000);
  }
  const ultimo = tentativas[tentativas.length - 1];
  const linha = registrar({
    parceiro: '99food',
    tipo: 'webhook',
    evento: type,
    pedido: data && data.order_id ? String(data.order_id) : undefined,
    // O apply_id separa o LEMBRETE (mesmo id) de um pedido novo (H2-1).
    applyId: data && data.apply_id ? String(data.apply_id) : undefined,
    assinatura: opcoes.assinatura || 'certa',
    status: ultimo.status,
    resposta: ultimo.resposta,
    tentativas: tentativas.length,
  });
  estado.noventaENove.webhooks.push(linha);
  return { status: ultimo.status, resposta: ultimo.resposta, tentativas };
}

function ecoAssincrono99(pedido, type, extra = {}) {
  // A 99Food responde a chamada e manda o eco logo depois, em outra conexao.
  setTimeout(() => {
    webhook99(pedido.appShopId, type, {
      order_id: pedido.orderId,
      ...extra,
    }).catch(() => undefined);
  }, 300).unref?.();
}

async function rota99(req, res, url, texto) {
  const caminho = url.pathname;
  const metodo = req.method;
  const params =
    metodo === 'GET'
      ? Object.fromEntries(url.searchParams.entries())
      : lerJson(texto) || {};
  const pedidoId =
    params.order_id !== undefined ? String(params.order_id) : undefined;
  const base = { parceiro: '99food', metodo, caminho, pedido: pedidoId };

  if (
    caminho === '/v1/auth/authtoken/get' ||
    caminho === '/v1/auth/authtoken/refresh'
  ) {
    const q = Object.fromEntries(url.searchParams.entries());
    const confere =
      (!APP_ID_99 || q.app_id === APP_ID_99) &&
      (!APP_SECRET_99 || q.app_secret === APP_SECRET_99);
    if (!confere || !q.app_shop_id) {
      registrar({
        parceiro: '99food',
        metodo,
        caminho,
        status: 200,
        errno: 10002,
      });
      return responder(res, 200, erro99(10002, 'invalid app credentials'));
    }
    if (caminho.endsWith('/refresh')) {
      estado.noventaENove.tokens.delete(q.app_shop_id);
      tokenDaLoja(q.app_shop_id);
      registrar({
        parceiro: '99food',
        metodo,
        caminho,
        status: 200,
        loja: q.app_shop_id,
      });
      return responder(res, 200, ok99(null));
    }
    const atual = tokenDaLoja(q.app_shop_id);
    registrar({
      parceiro: '99food',
      metodo,
      caminho,
      status: 200,
      loja: q.app_shop_id,
    });
    return responder(
      res,
      200,
      ok99({ auth_token: atual.token, token_expiration_time: atual.expira }),
    );
  }

  if (caminho === '/v1/auth/authorizationpage/getUrl') {
    registrar({ ...base, status: 200 });
    return responder(
      res,
      200,
      ok99({ url: 'https://autorizacao-falsa.invalid/99food' }),
    );
  }

  const loja = lojaDoToken(String(params.auth_token || ''));
  if (!loja) {
    registrar({ ...base, status: 200, errno: 10100 });
    return responder(res, 200, erro99(10100, 'auth token invalid'));
  }
  const corpoSemToken = { ...params };
  delete corpoSemToken.auth_token;
  const pedido = pedidoId ? estado.noventaENove.pedidos.get(pedidoId) : null;

  if (caminho.startsWith('/v1/order/')) {
    if (!pedido) {
      registrar({ ...base, status: 200, errno: 30404, corpo: corpoSemToken });
      return responder(res, 200, erro99(30404, 'order not found'));
    }
    if (caminho === '/v1/order/order/detail') {
      registrar({ ...base, status: 200, corpo: corpoSemToken });
      return responder(res, 200, ok99({ order_info: pedido.info }));
    }
    const fechado =
      pedido.status === 'CANCELADO' || pedido.status === 'FINALIZADO';
    if (fechado && caminho !== '/v1/order/apply/refund') {
      registrar({ ...base, status: 200, errno: 30001, corpo: corpoSemToken });
      return responder(res, 200, erro99(30001, 'order status not allowed'));
    }
    if (caminho === '/v1/order/order/confirm') {
      pedido.status = 'CONFIRMADO';
      registrar({ ...base, status: 200, corpo: corpoSemToken });
      ecoAssincrono99(pedido, 'orderConfirm');
      return responder(res, 200, ok99(null));
    }
    if (caminho === '/v1/order/order/cancel') {
      const motivo = Number(params.reason_id);
      if (!MOTIVOS_99.includes(motivo)) {
        registrar({ ...base, status: 200, errno: 10003, corpo: corpoSemToken });
        return responder(res, 200, erro99(10003, 'reason_id invalid'));
      }
      pedido.status = 'CANCELADO';
      registrar({ ...base, status: 200, corpo: corpoSemToken });
      ecoAssincrono99(pedido, 'orderCancel', { reason_id: motivo });
      return responder(res, 200, ok99(null));
    }
    if (caminho === '/v1/order/order/ready') {
      pedido.status = 'PRONTO';
      registrar({ ...base, status: 200, corpo: corpoSemToken });
      ecoAssincrono99(pedido, 'orderReady');
      return responder(res, 200, ok99(null));
    }
    if (caminho === '/v1/order/order/delivered') {
      pedido.status = 'FINALIZADO';
      registrar({ ...base, status: 200, corpo: corpoSemToken });
      ecoAssincrono99(pedido, 'orderFinish');
      return responder(res, 200, ok99(null));
    }
    if (caminho === '/v1/order/apply/cancel') {
      const concorda = params.agree === true || params.agree === 'true';
      registrar({ ...base, status: 200, corpo: corpoSemToken });
      if (concorda) {
        pedido.status = 'CANCELADO';
        ecoAssincrono99(pedido, 'orderCancel', { reason: 'cliente' });
      }
      return responder(res, 200, ok99(null));
    }
    if (
      caminho === '/v1/order/apply/refund' ||
      caminho === '/v1/order/selfdelivery/verifyDeliveryCode'
    ) {
      registrar({ ...base, status: 200, corpo: corpoSemToken });
      return responder(res, 200, ok99(null));
    }
  }

  if (caminho === '/v1/shop/shop/detail') {
    registrar({ ...base, status: 200 });
    return responder(
      res,
      200,
      ok99({
        app_shop_id: loja,
        shop_name: 'Loja de teste',
        sub_biz_status: 1,
        biz_status: 1,
      }),
    );
  }
  if (
    caminho === '/v1/shop/shop/setStatus' ||
    caminho === '/v1/shop/apply/set'
  ) {
    registrar({ ...base, status: 200, corpo: corpoSemToken });
    return responder(res, 200, ok99(null));
  }
  if (caminho === '/v1/item/item/uploadV2') {
    registrar({ ...base, status: 200, cardapio: true });
    return responder(
      res,
      200,
      ok99({ task_id: `tarefa-${crypto.randomBytes(4).toString('hex')}` }),
    );
  }
  if (caminho === '/v1/item/item/getMenuTaskInfo') {
    registrar({ ...base, status: 200 });
    return responder(res, 200, ok99({ status: 2, status_desc: 'success' }));
  }
  registrar({ ...base, status: 404 });
  return responder(res, 404, { errno: 404, errmsg: 'not found' });
}

/* ------------------------------------------------------------------------ */
/* Controle /_sim/*                                                         */
/* ------------------------------------------------------------------------ */

function resumoEstado(pedido) {
  return {
    eventosPendentes: estado.ifood.pendentes.length,
    ...(pedido
      ? {
          eventosPendentesDoPedido: estado.ifood.pendentes.filter(
            (e) => e.orderId === pedido,
          ).length,
        }
      : {}),
    eventosPendentesPorMerchant: estado.ifood.pendentes.reduce((acc, e) => {
      acc[e.merchantId] = (acc[e.merchantId] || 0) + 1;
      return acc;
    }, {}),
    pedidosIfood: estado.ifood.pedidos.size,
    pedidos99: estado.noventaENove.pedidos.size,
    merchants: [...estado.ifood.merchants.keys()],
    lojas99: [...estado.noventaENove.lojas.keys()],
    falhas: estado.falhas,
    chamadas: estado.log.length,
    ultimoSeq: estado.seq,
  };
}

async function rotaControle(req, res, url, texto) {
  const caminho = url.pathname;
  const metodo = req.method;
  const corpo = (texto ? lerJson(texto) : null) || {};
  const q = url.searchParams;

  if (metodo === 'GET' && caminho === '/_sim/saude')
    return responder(res, 200, { ok: true });
  if (metodo === 'GET' && caminho === '/_sim/estado')
    return responder(res, 200, resumoEstado(q.get('pedido') || undefined));
  if (metodo === 'GET' && caminho === '/_sim/log') {
    const desde = Number(q.get('desde') || 0);
    const parceiro = q.get('parceiro');
    const pedido = q.get('pedido');
    const trecho = q.get('caminho');
    const tipo = q.get('tipo');
    const chamadas = estado.log.filter(
      (l) =>
        l.seq > desde &&
        (!parceiro || l.parceiro === parceiro) &&
        (!pedido || l.pedido === pedido) &&
        (!trecho ||
          (l.caminho || '').includes(trecho) ||
          (l.evento || '') === trecho) &&
        (!tipo || (l.tipo || 'chamada') === tipo),
    );
    return responder(res, 200, { ...resumoEstado(), chamadas });
  }
  if (metodo === 'POST' && caminho === '/_sim/reset') {
    estado.log = [];
    estado.falhas = [];
    estado.ifood.pedidos.clear();
    estado.ifood.pendentes = [];
    estado.ifood.ultimoSegundo.clear();
    estado.ifood.recusarCancelamento.clear();
    estado.noventaENove.pedidos.clear();
    estado.noventaENove.webhooks = [];
    return responder(res, 200, { ok: true, ...resumoEstado() });
  }
  if (caminho === '/_sim/falha') {
    if (metodo === 'DELETE') {
      estado.falhas = [];
      return responder(res, 200, { ok: true });
    }
    if (metodo === 'POST') {
      if (!corpo.parceiro || !corpo.caminho)
        return responder(res, 400, {
          erro: 'parceiro e caminho sao obrigatorios',
        });
      const falha = {
        parceiro: corpo.parceiro === '99' ? '99food' : corpo.parceiro,
        caminho: String(corpo.caminho),
        metodo: corpo.metodo ? String(corpo.metodo) : undefined,
        status: corpo.status === undefined ? undefined : Number(corpo.status),
        vezes: Number(corpo.vezes || 1),
        atrasoMs: Number(corpo.atrasoMs || 0),
        corpo: corpo.corpo,
      };
      estado.falhas.push(falha);
      return responder(res, 200, { ok: true, falha });
    }
  }

  // ---------------- iFood ----------------
  if (metodo === 'POST' && caminho === '/_sim/ifood/merchants') {
    const id = String(corpo.id || crypto.randomUUID());
    estado.ifood.merchants.set(id, {
      id,
      name: corpo.nome || `Loja de teste ${id.slice(0, 8)}`,
    });
    return responder(res, 200, { ok: true, id });
  }
  if (metodo === 'POST' && caminho === '/_sim/ifood/orders') {
    try {
      const pedido = novoPedidoIfood(corpo);
      return responder(res, 200, {
        id: pedido.id,
        displayId: pedido.displayId,
        orderType: pedido.orderType,
        orderTiming: pedido.orderTiming,
        deliveredBy: pedido.delivery?.deliveredBy ?? null,
        merchantId: pedido.merchant.id,
        schedule: pedido.schedule ?? null,
        preparationStartDateTime: pedido.preparationStartDateTime ?? null,
      });
    } catch (erro) {
      return responder(res, 400, { erro: String(erro.message || erro) });
    }
  }
  const pedidoIfood = /^\/_sim\/ifood\/orders\/([^/]+)$/.exec(caminho);
  if (metodo === 'GET' && pedidoIfood) {
    const pedido = estado.ifood.pedidos.get(decodeURIComponent(pedidoIfood[1]));
    return pedido
      ? responder(res, 200, pedido)
      : responder(res, 404, { erro: 'pedido nao existe' });
  }
  // Descarta os eventos pendentes (sem ack) de UM pedido, como se o iFood os
  // tivesse expirado. Existe para o roteiro se recuperar de um evento que a
  // API nunca consegue processar (medido 16/11: o pedido de salao derruba a
  // pagina inteira do polling e segura os pedidos de todos atras dele).
  const descartar = /^\/_sim\/ifood\/descartar\/([^/]+)$/.exec(caminho);
  if (metodo === 'POST' && descartar) {
    const id = decodeURIComponent(descartar[1]);
    const antes = estado.ifood.pendentes.length;
    estado.ifood.pendentes = estado.ifood.pendentes.filter(
      (e) => e.orderId !== id,
    );
    const descartados = antes - estado.ifood.pendentes.length;
    registrar({
      parceiro: 'ifood',
      tipo: 'controle',
      pedido: id,
      caminho,
      descartados,
    });
    return responder(res, 200, { ok: true, descartados });
  }
  const acaoIfood =
    /^\/_sim\/ifood\/(can|dsp|con|rtp|cfm|consumer-cancel|dispute|recusar-cancelamento)\/([^/]+)$/.exec(
      caminho,
    );
  if (metodo === 'POST' && acaoIfood) {
    const [, acao, idCru] = acaoIfood;
    const id = decodeURIComponent(idCru);
    const pedido = estado.ifood.pedidos.get(id);
    if (!pedido) return responder(res, 404, { erro: 'pedido nao existe' });
    let evento = null;
    if (acao === 'recusar-cancelamento') {
      estado.ifood.recusarCancelamento.add(id);
      return responder(res, 200, { ok: true });
    }
    if (acao === 'can') {
      statusPorEvento(pedido, 'CAN');
      evento = emitirIfood(pedido, 'CAN', {
        metadata: {
          CANCEL_ORIGIN: corpo.origem || 'IFOOD',
          CANCEL_CODE: corpo.codigo || '902',
        },
      });
    }
    if (acao === 'dsp') {
      statusPorEvento(pedido, 'DSP');
      evento = emitirIfood(pedido, 'DSP');
    }
    if (acao === 'con') {
      statusPorEvento(pedido, 'CON');
      evento = emitirIfood(pedido, 'CON');
    }
    if (acao === 'rtp') {
      statusPorEvento(pedido, 'RTP');
      evento = emitirIfood(pedido, 'RTP');
    }
    if (acao === 'cfm') {
      statusPorEvento(pedido, 'CFM');
      evento = emitirIfood(pedido, 'CFM');
    }
    if (acao === 'consumer-cancel') {
      pedido.cancelamentoCliente = {
        pedidoEm: new Date().toISOString(),
        decidido: null,
      };
      const expira = corpo.expiraEmMs
        ? new Date(Date.now() + Number(corpo.expiraEmMs)).toISOString()
        : undefined;
      evento = emitirIfood(pedido, 'CCR', {
        metadata: {
          CANCEL_CODE: String(corpo.codigo || '501'),
          CANCEL_REASON: corpo.motivo || 'Cliente desistiu do pedido',
          CANCEL_STAGE: corpo.estagio || 'PREPARING',
          ...(expira ? { EXPIRES_AT: expira } : {}),
        },
      });
    }
    if (acao === 'dispute') {
      evento = emitirIfood(pedido, 'HSD', {
        metadata: {
          disputeId: crypto.randomUUID(),
          action: corpo.acao || 'REFUND',
          message: corpo.mensagem || 'Disputa de teste',
          expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        },
      });
    }
    return responder(res, 200, { ok: true, evento });
  }
  if (metodo === 'POST' && caminho === '/_sim/ifood/eventos') {
    const pedido = estado.ifood.pedidos.get(String(corpo.orderId || ''));
    if (!pedido || !corpo.code)
      return responder(res, 400, {
        erro: 'orderId existente e code sao obrigatorios',
      });
    if (corpo.code in { CFM: 1, RTP: 1, DSP: 1, CON: 1, CAN: 1 })
      statusPorEvento(pedido, corpo.code);
    const evento = emitirIfood(pedido, String(corpo.code), {
      fullCode: corpo.fullCode,
      metadata: corpo.metadata,
    });
    return responder(res, 200, { ok: true, evento });
  }

  // ---------------- 99Food ----------------
  if (metodo === 'POST' && caminho === '/_sim/99food/lojas') {
    const appShopId = String(corpo.appShopId || '');
    if (!appShopId)
      return responder(res, 400, { erro: 'appShopId obrigatorio' });
    estado.noventaENove.lojas.set(appShopId, {
      appShopId,
      nome: corpo.nome || 'Loja de teste',
    });
    return responder(res, 200, { ok: true, appShopId });
  }
  if (metodo === 'POST' && caminho === '/_sim/99food/orders') {
    let pedido;
    try {
      pedido = novoPedido99(corpo);
    } catch (erro) {
      return responder(res, 400, { erro: String(erro.message || erro) });
    }
    const webhook = await webhook99(pedido.appShopId, 'orderNew', {
      order_id: pedido.orderId,
      order_info: pedido.info,
    });
    return responder(res, 200, {
      orderId: pedido.orderId,
      appShopId: pedido.appShopId,
      deliveryType: pedido.info.delivery_type,
      webhook,
    });
  }
  const acao99 =
    /^\/_sim\/99food\/(cancel|finish|ready|confirm|cancel-apply|refund-apply)\/([0-9]+)$/.exec(
      caminho,
    );
  if (metodo === 'POST' && acao99) {
    const [, acao, id] = acao99;
    const pedido = estado.noventaENove.pedidos.get(id);
    if (!pedido) return responder(res, 404, { erro: 'pedido nao existe' });
    const tipos = {
      cancel: 'orderCancel',
      finish: 'orderFinish',
      ready: 'orderReady',
      confirm: 'orderConfirm',
      'cancel-apply': 'orderCancelApply',
      'refund-apply': 'orderRefundApply',
    };
    const extra = {};
    if (acao === 'cancel') pedido.status = 'CANCELADO';
    if (acao === 'finish') pedido.status = 'FINALIZADO';
    if (acao === 'cancel-apply' || acao === 'refund-apply') {
      extra.apply_id =
        corpo.applyId || String(crypto.randomInt(100_000, 999_999));
      extra.apply_reason = corpo.motivo || 'Cliente desistiu do pedido';
    }
    const webhook = await webhook99(pedido.appShopId, tipos[acao], {
      order_id: pedido.orderId,
      ...extra,
    });
    return responder(res, 200, { ok: true, webhook, ...extra });
  }
  if (metodo === 'POST' && caminho === '/_sim/99food/webhook') {
    const appShopId = String(
      corpo.appShopId || [...estado.noventaENove.lojas.keys()][0] || '',
    );
    const webhook = await webhook99(
      appShopId,
      String(corpo.type || 'orderConfirm'),
      corpo.data || {},
      { assinatura: corpo.assinatura || 'certa' },
    );
    return responder(res, 200, { ok: true, webhook });
  }
  const errada = /^\/_sim\/99food\/webhook-assinatura-errada\/([0-9]+)$/.exec(
    caminho,
  );
  if (metodo === 'POST' && errada) {
    const pedido = estado.noventaENove.pedidos.get(errada[1]);
    if (!pedido) return responder(res, 404, { erro: 'pedido nao existe' });
    const webhook = await webhook99(
      pedido.appShopId,
      corpo.type || 'orderConfirm',
      { order_id: pedido.orderId },
      { assinatura: corpo.assinatura === 'ausente' ? 'ausente' : 'errada' },
    );
    return responder(res, 200, { ok: true, webhook });
  }
  const pedido99 = /^\/_sim\/99food\/orders\/([0-9]+)$/.exec(caminho);
  if (metodo === 'GET' && pedido99) {
    const pedido = estado.noventaENove.pedidos.get(pedido99[1]);
    return pedido
      ? responder(res, 200, pedido)
      : responder(res, 404, { erro: 'pedido nao existe' });
  }
  return responder(res, 404, {
    erro: 'rota de controle desconhecida',
    caminho,
  });
}

/* ------------------------------------------------------------------------ */
/* Servidores                                                               */
/* ------------------------------------------------------------------------ */

function servidor(parceiro, rota) {
  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || HOST}`);
    } catch {
      return responder(res, 400, { erro: 'url invalida' });
    }
    try {
      const texto = await lerCorpo(req);
      // `/_sim/*` fica por fora do token e das falhas injetadas.
      if (url.pathname.startsWith('/_sim/'))
        return await rotaControle(req, res, url, texto);
      // CEP falso (ViaCEP e BrasilAPI trocados pelo preload): um endereco
      // fixo de Sao Paulo para todo CEP; a coordenada vem do pino da cotacao.
      const cep =
        /^\/ws\/(\d{8})\/json\/?$/.exec(url.pathname) ||
        /^\/api\/cep\/v1\/(\d{8})$/.exec(url.pathname);
      if (req.method === 'GET' && cep) {
        registrar({ parceiro: 'cep', metodo: 'GET', caminho: url.pathname, status: 200 });
        return url.pathname.startsWith('/ws/')
          ? responder(res, 200, {
              cep: `${cep[1].slice(0, 5)}-${cep[1].slice(5)}`,
              logradouro: 'Praca da Se',
              bairro: 'Se',
              localidade: 'Sao Paulo',
              uf: 'SP',
              ibge: '3550308',
            })
          : responder(res, 200, {
              cep: cep[1],
              street: 'Praca da Se',
              neighborhood: 'Se',
              city: 'Sao Paulo',
              state: 'SP',
            });
      }
      const falha = falhaPara(parceiro, req.method, url.pathname);
      if (falha && falha.atrasoMs) await esperar(falha.atrasoMs);
      if (falha && falha.status !== undefined) {
        registrar({
          parceiro,
          metodo: req.method,
          caminho: url.pathname,
          status: falha.status,
          falhaInjetada: true,
          pedido: pedidoDoCaminho(url.pathname, texto),
        });
        return responder(
          res,
          falha.status,
          falha.corpo ?? {
            code: 'Simulado',
            message: 'falha injetada pelo roteiro',
          },
        );
      }
      return await rota(req, res, url, texto);
    } catch (erro) {
      registrar({
        parceiro,
        metodo: req.method,
        caminho: url.pathname,
        status: 500,
        erro: String(erro && erro.message ? erro.message : erro),
      });
      if (!res.headersSent)
        return responder(res, 500, { erro: 'falha interna do falso' });
      res.end();
    }
    return undefined;
  });
}

function pedidoDoCaminho(caminho, texto) {
  const ifood = /^\/order\/v1\.0\/orders\/([^/]+)/.exec(caminho);
  if (ifood) return decodeURIComponent(ifood[1]);
  const corpo = lerJson(texto);
  if (corpo && corpo.order_id !== undefined) return String(corpo.order_id);
  return undefined;
}

const servidores = [
  servidor('ifood', rotaIfood).listen(PORTA_IFOOD, HOST, () => {
    console.log(
      `[fake-parceiros] iFood falso em http://${HOST}:${PORTA_IFOOD}`,
    );
  }),
  servidor('99food', rota99).listen(PORTA_99, HOST, () => {
    console.log(
      `[fake-parceiros] 99Food falsa em http://${HOST}:${PORTA_99} (webhook -> ${WEBHOOK_99})`,
    );
  }),
];

function encerrar() {
  for (const s of servidores) s.close();
  setTimeout(() => process.exit(0), 200).unref();
}
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);
