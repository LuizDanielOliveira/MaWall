/**
 * Prontidao para producao do canal — NUCLEO PURO.
 *
 * Recebe um retrato ja consultado e devolve o checklist. Nao conhece Prisma,
 * Nest nem relogio proprio: o `now` entra pelo retrato. Isso existe para que o
 * defeito mais caro desta tela — dizer READY sem ter olhado — seja provavel em
 * teste de mesa, sem banco.
 *
 * Regra que vale para todo item: status sai de DADO. Quando o retrato nao sabe,
 * o item vira UNKNOWN com o motivo escrito; quando o dado existe e reprova, vira
 * ACTION_REQUIRED ou BLOCKED. Nada vira READY por omissao.
 *
 * `owner` diz QUEM resolve: SYSTEM e o que se conserta no produto (ligar a
 * conexao, publicar o catalogo, configurar a comissao); MERCHANT e o que so o
 * dono do CNPJ pode fazer no Portal do parceiro (homologacoes, rotacao de
 * segredo, Widget). Misturar os dois transformaria a tela numa lista de
 * culpados sem acao possivel.
 */

import type { IfoodReadinessEvidence } from './ifood-readiness-evidence';

export type ReadinessStatus =
  'READY' | 'BLOCKED' | 'ACTION_REQUIRED' | 'UNKNOWN';

export type ReadinessOwner = 'SYSTEM' | 'MERCHANT';

export type ReadinessItem = {
  key: string;
  title: string;
  status: ReadinessStatus;
  detail: string;
  /** Selects the state-specific translated detail; generic copy must not overwrite it. */
  detailCode?: string;
  owner: ReadinessOwner;
  evidence?: Record<string, unknown>;
};

export type ReadinessSnapshot = {
  /** Instante da leitura. Entra pelo retrato para o teste fixar o relogio. */
  now: Date;
  ifood?: {
    documentaryEvidence: IfoodReadinessEvidence | null;
    declaredMerchantId: string | null;
    productionRuntimeEnabled: boolean;
    productionAuthorized?: boolean;
    productionOrdersCapabilityEnabled?: boolean;
    environment: string;
  };
  connection: {
    status: string;
    lastSuccessfulSyncAt: Date | null;
    lastErrorCode: string | null;
    /**
     * Comissao em basis points. `null` = nao configurada; `0` e valor REAL
     * (comissao zero existe em contrato negociado) e nunca pode ser tratado
     * como ausencia — confundir os dois esconderia a taxa do dono.
     */
    commissionBps: number | null;
    commissionBpsIfoodDelivery: number | null;
    widgetUrl: string | null;
  } | null;
  catalog: {
    activeMappings: number;
    lastPublishedAt: Date | null;
  };
  /** `null` = a contagem nao pode ser feita; NUNCA vira 0. */
  productsWithoutMapping: number | null;
  /**
   * Pedidos que CHEGARAM e nao viraram venda, e que a autoridade de HOJE
   * materializaria.
   *
   * O caso real que isto existe para pegar: o dono liga a conexao em "so
   * espelhar", os primeiros pedidos entram como espelho, e depois ele troca
   * para "a venda e nossa". O iFood NAO reentrega evento ja confirmado, entao
   * aqueles pedidos ficam parados para sempre — e nada na tela dizia isso. Ele
   * conclui que a integracao esta quebrada quando ela so esta esperando um
   * reprocessamento que ninguem contou como pedir.
   *
   * Conta apenas pedido VIVO: cancelado ou concluido na origem nao deve virar
   * venda, e oferecer reprocessamento para ele mandaria o operador reabrir algo
   * que morreu de proposito.
   */
  ordersAwaitingReprocess: number;
  finance: {
    partnerSourcedLinks: number;
    totalLinks: number;
    /**
     * `IFOOD_FINANCIAL_HOMOLOGATION_HEADER=true` neste ambiente. Com ele, o
     * parceiro responde o Financial v3 com dado SINTETICO de homologacao —
     * util no sandbox, proibido em producao (o preflight recusa o deploy).
     */
    homologationHeader: boolean;
  };
  disputes: {
    open: number;
  };
  webhook: {
    /** A rota do webhook do parceiro esta habilitada neste ambiente. */
    routeEnabled: boolean;
    /** Ultima entrega REALMENTE recebida do parceiro. */
    lastReceiptAt: Date | null;
    receipts: number;
  };
  /** Capacidades lidas do adapter registrado. `null` = adapter indisponivel. */
  adapter: {
    cancellationReasons: boolean;
    verifyWebhookSignature: boolean;
  } | null;
};

/** Janela do item de polling: acima disto a fonte parou de responder. */
export const POLLING_FRESH_WINDOW_MS = 5 * 60 * 1000;

export function buildProductionReadiness(snapshot: ReadinessSnapshot): {
  items: ReadinessItem[];
  readyCount: number;
  totalCount: number;
} {
  const items: ReadinessItem[] = [
    ...ifoodApprovalItems(snapshot),
    connectionItem(snapshot),
    pollingItem(snapshot),
    catalogItem(snapshot),
    // Vem logo depois do polling e ANTES do catalogo de proposito: quando ele
    // dispara, e o unico item da lista que descreve venda ja perdida.
    stuckOrdersItem(snapshot),
    unmappedProductsItem(snapshot),
    commissionItem(snapshot),
    financeItem(snapshot),
    financeHomologationHeaderItem(snapshot),
    cancellationReasonsItem(snapshot),
    disputesItem(snapshot),
    ...homologationItems(snapshot),
    secretRotationItem(),
    webhookUrlItem(snapshot),
    widgetItem(snapshot),
  ];

  // Order/Events by polling does not require publishing a catalog, a Financial
  // grant, Logistics or a webhook. Keep those separate scopes out of its score.
  // Product mapping, disputes and order operation checks remain required.
  const requestedModules =
    snapshot.ifood?.documentaryEvidence?.requestedModules;
  const orderEventsOnly =
    requestedModules?.includes('ORDER') &&
    requestedModules.includes('EVENTS') &&
    requestedModules.every((module) =>
      ['MERCHANT', 'ORDER', 'EVENTS'].includes(module),
    );
  const scopedItems = orderEventsOnly
    ? items.filter((item) => !ORDER_EVENTS_EXCLUDED_ITEMS.has(item.key))
    : items;
  return {
    items: scopedItems,
    readyCount: scopedItems.filter((item) => item.status === 'READY').length,
    totalCount: scopedItems.length,
  };
}

const ORDER_EVENTS_EXCLUDED_ITEMS = new Set([
  'catalog_published',
  'finance_reconciliation',
  'homologation_logistics',
  'homologation_financial',
  'webhook_public_url',
  'widget_configured',
]);

function ifoodApprovalItems(snapshot: ReadinessSnapshot): ReadinessItem[] {
  const observation = snapshot.ifood?.documentaryEvidence;
  const evidence = observation
    ? {
        applicationName: observation.applicationName,
        declaredClientId: observation.clientId,
        observedOn: observation.observedOn,
        source: 'DOCUMENTARY_PORTAL_OBSERVATION',
        credentialIdentityVerified: false,
        requestedModules: observation.requestedModules,
      }
    : undefined;
  const appApproved = observation?.applicationStatus === 'APPROVED';
  const merchantId = snapshot.ifood?.declaredMerchantId;
  const documentedMerchant = Boolean(
    merchantId && observation?.authorizedMerchantIds.includes(merchantId),
  );
  return [
    {
      key: 'ifood_application_review',
      title: 'Liberacao do aplicativo no iFood',
      owner: 'MERCHANT',
      status: !observation ? 'UNKNOWN' : appApproved ? 'READY' : 'BLOCKED',
      detailCode: !observation
        ? 'unknown'
        : appApproved
          ? 'approved'
          : 'pending',
      detail: !observation
        ? 'Nao ha observacao documentada para o clientId declarado nesta conexao. Confira a identidade e o status do aplicativo no Portal do Desenvolvedor; conexao ativa nao comprova liberacao.'
        : appApproved
          ? 'A ultima observacao documentada mostra o aplicativo aprovado. A autorizacao desta loja e a ativacao do sistema continuam sendo verificacoes separadas.'
          : 'O aplicativo ainda nao tem liberacao produtiva na ultima observacao do Portal. O ensaio Order/Events aprovado e preservado; acompanhe a revisao do aplicativo, sem repetir o ensaio por causa deste aviso.',
      evidence: observation
        ? { ...evidence, applicationStatus: observation.applicationStatus }
        : undefined,
    },
    {
      key: 'ifood_merchant_authorization',
      title: 'Autorizacao desta loja no aplicativo',
      owner: 'MERCHANT',
      status: !observation
        ? 'UNKNOWN'
        : documentedMerchant
          ? 'READY'
          : 'BLOCKED',
      detailCode: !observation
        ? 'unknown'
        : documentedMerchant
          ? 'documented'
          : 'missing',
      detail: !observation
        ? 'A autorizacao desta loja pelo aplicativo ainda nao foi documentada. Ter merchantId ou uma conexao ACTIVE no MaWall nao prova a autorizacao no iFood.'
        : documentedMerchant
          ? 'Esta loja consta na ultima observacao documentada do aplicativo. Confirme o acesso com a credencial correspondente antes da ativacao; este registro nao faz chamadas ao parceiro.'
          : 'Esta loja nao consta como autorizada na ultima observacao do aplicativo. Solicite e confirme o acesso no iFood antes de receber pedidos reais.',
      evidence: observation
        ? {
            ...evidence,
            merchantDocumented: documentedMerchant,
            authorizedMerchantCount: observation.authorizedMerchantIds.length,
          }
        : undefined,
    },
    {
      key: 'ifood_runtime',
      title: 'Operacao produtiva no MaWall',
      owner: 'SYSTEM',
      status: snapshot.ifood?.productionRuntimeEnabled ? 'READY' : 'BLOCKED',
      detailCode: snapshot.ifood?.productionRuntimeEnabled
        ? 'enabled'
        : 'blocked',
      detail: snapshot.ifood?.productionRuntimeEnabled
        ? 'O ambiente de producao permite executar a integracao. Isso nao substitui a liberacao do aplicativo, a autorizacao da loja nem as provas de cada modulo.'
        : 'A operacao produtiva do iFood continua desativada neste ambiente. Homologacao, revisao do aplicativo e permissao da loja sao etapas separadas; esta tela nao liga flags nem libera comandos.',
      evidence: {
        environment: snapshot.ifood?.environment ?? 'UNKNOWN',
        productionRuntimeEnabled:
          snapshot.ifood?.productionRuntimeEnabled ?? false,
        productionAuthorized: snapshot.ifood?.productionAuthorized ?? false,
        productionOrdersCapabilityEnabled:
          snapshot.ifood?.productionOrdersCapabilityEnabled ?? false,
      },
    },
  ];
}

function connectionItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'connection_active',
    title: 'Conexao com o parceiro ativa',
    owner: 'SYSTEM' as const,
  };
  if (!snapshot.connection) {
    return {
      ...base,
      status: 'BLOCKED',
      detail:
        'Nenhuma conexao com o iFood existe nesta filial. Crie a conexao em Integracoes antes de qualquer outro passo.',
    };
  }
  const { status } = snapshot.connection;
  if (status === 'ACTIVE') {
    return {
      ...base,
      status: 'READY',
      detail: 'A conexao esta ativa.',
      evidence: { status },
    };
  }
  if (status === 'DEGRADED') {
    return {
      ...base,
      status: 'ACTION_REQUIRED',
      detail:
        'A conexao esta degradada: o parceiro respondeu com erro na ultima tentativa. Revise as credenciais em Integracoes.',
      evidence: {
        status,
        lastErrorCode: snapshot.connection.lastErrorCode,
      },
    };
  }
  return {
    ...base,
    status: 'BLOCKED',
    detail: `A conexao esta em ${status} e nao troca dados com o parceiro. Ative-a em Integracoes.`,
    evidence: { status },
  };
}

function pollingItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'polling_recent',
    title: 'Recebimento de eventos recente',
    owner: 'SYSTEM' as const,
  };
  const lastSync = snapshot.connection?.lastSuccessfulSyncAt ?? null;
  if (!lastSync) {
    return {
      ...base,
      status: 'BLOCKED',
      detail:
        'Nenhum ciclo de leitura de eventos concluiu com sucesso ate agora. Sem isso, pedidos do parceiro nao chegam.',
    };
  }
  const ageMs = snapshot.now.getTime() - lastSync.getTime();
  if (ageMs <= POLLING_FRESH_WINDOW_MS) {
    return {
      ...base,
      status: 'READY',
      detail: 'A leitura de eventos concluiu ha menos de 5 minutos.',
      evidence: { lastSuccessfulSyncAt: lastSync.toISOString(), ageMs },
    };
  }
  return {
    ...base,
    status: 'ACTION_REQUIRED',
    detail:
      'A ultima leitura de eventos passou de 5 minutos. Verifique o agendador de integracoes e as credenciais da conexao.',
    evidence: { lastSuccessfulSyncAt: lastSync.toISOString(), ageMs },
  };
}

function catalogItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'catalog_published',
    title: 'Catalogo publicado no parceiro',
    owner: 'SYSTEM' as const,
  };
  const { activeMappings, lastPublishedAt } = snapshot.catalog;
  if (activeMappings <= 0) {
    return {
      ...base,
      status: 'BLOCKED',
      detail:
        'Nenhum item esta vinculado ao cardapio do parceiro. Publique o catalogo em Integracoes.',
      evidence: { activeMappings },
    };
  }
  if (!lastPublishedAt) {
    // Ha vinculo, mas nenhum deles carrega data de publicacao: pode ser
    // mapeamento feito a mao. Dizer READY aqui afirmaria uma publicacao que
    // ninguem observou.
    return {
      ...base,
      status: 'UNKNOWN',
      detail:
        'Existem itens vinculados, mas nenhum registra data de publicacao — os vinculos podem ter sido feitos a mao. Republique o catalogo para ter a confirmacao.',
      evidence: { activeMappings },
    };
  }
  return {
    ...base,
    status: 'READY',
    detail: 'O catalogo tem itens vinculados e publicacao registrada.',
    evidence: {
      activeMappings,
      lastPublishedAt: lastPublishedAt.toISOString(),
    },
  };
}

/**
 * Pedidos que chegaram e nao viraram venda, com a autoridade de hoje dizendo
 * que deveriam.
 *
 * Este item existe por uma falha de EXPERIENCIA, nao de motor: o sistema fez a
 * coisa certa (espelhou sem materializar, porque naquele instante a autoridade
 * mandava so espelhar) e nao teve como contar que a decisao mudou depois. O
 * iFood nao reentrega evento ja confirmado, entao o pedido nao se resolve
 * sozinho — e o operador nao tem como adivinhar que a saida chama "Replay
 * completo".
 *
 * `ACTION_REQUIRED` com dono `SYSTEM`: a acao e um clique nesta tela, nao uma
 * ida ao portal do parceiro.
 */
function stuckOrdersItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'orders_awaiting_reprocess',
    title: 'Pedidos esperando reprocessamento',
    owner: 'SYSTEM' as const,
  };
  const stuck = snapshot.ordersAwaitingReprocess;
  if (stuck <= 0) {
    return {
      ...base,
      status: 'READY',
      detail:
        'Nenhum pedido espelhado ficou para tras: todo pedido que chegou virou venda ou foi encerrado na origem.',
    };
  }
  return {
    ...base,
    status: 'ACTION_REQUIRED',
    detail:
      stuck === 1
        ? '1 pedido chegou antes de a autoridade deste canal permitir abrir venda, e ficou como espelho. O parceiro nao reentrega pedido ja confirmado, entao ele nao volta sozinho: use "Replay completo" nesta tela para reprocessa-lo com a decisao atual.'
        : `${stuck} pedidos chegaram antes de a autoridade deste canal permitir abrir venda, e ficaram como espelho. O parceiro nao reentrega pedido ja confirmado, entao eles nao voltam sozinhos: use "Replay completo" nesta tela para reprocessa-los com a decisao atual.`,
    evidence: { ordersAwaitingReprocess: stuck },
  };
}

function unmappedProductsItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'products_unmapped',
    title: 'Produtos sem vinculo com o parceiro',
    owner: 'SYSTEM' as const,
  };
  const count = snapshot.productsWithoutMapping;
  if (count === null) {
    return {
      ...base,
      status: 'UNKNOWN',
      detail:
        'Nao foi possivel contar os produtos sem vinculo nesta leitura. O numero volta na proxima consulta.',
    };
  }
  if (count === 0) {
    return {
      ...base,
      status: 'READY',
      detail: 'Todo produto ativo tem vinculo com o cardapio do parceiro.',
      evidence: { productsWithoutMapping: 0 },
    };
  }
  return {
    ...base,
    status: 'ACTION_REQUIRED',
    detail: `${count} produto(s) ativo(s) sem vinculo. Pedido que chegar com um deles nao encontra o item local e cai na revisao manual.`,
    evidence: { productsWithoutMapping: count },
  };
}

function commissionItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'commission_configured',
    title: 'Comissao do canal configurada',
    owner: 'SYSTEM' as const,
  };
  if (!snapshot.connection) {
    return {
      ...base,
      status: 'BLOCKED',
      detail: 'Sem conexao nao ha onde configurar a comissao.',
    };
  }
  const { commissionBps, commissionBpsIfoodDelivery } = snapshot.connection;
  // `0` e configuracao valida e passa; so `null` reprova. O relatorio
  // financeiro depende dessa distincao.
  if (commissionBps === null) {
    return {
      ...base,
      status: 'ACTION_REQUIRED',
      detail:
        'A comissao do canal nao foi informada. Sem ela o pedido materializa sem custo estimado e o liquido do dono fica errado.',
      evidence: { commissionBps: null },
    };
  }
  return {
    ...base,
    status: 'READY',
    detail: 'A comissao esta configurada e congela em cada pedido novo.',
    evidence: { commissionBps, commissionBpsIfoodDelivery },
  };
}

function financeItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'finance_reconciliation',
    title: 'Conciliacao financeira com o parceiro',
    owner: 'MERCHANT' as const,
  };
  const { partnerSourcedLinks, totalLinks } = snapshot.finance;
  if (partnerSourcedLinks > 0) {
    return {
      ...base,
      status: 'READY',
      detail:
        'Ha pedidos com valores vindos do modulo financeiro do parceiro — a conciliacao esta funcionando.',
      evidence: { partnerSourcedLinks, totalLinks },
    };
  }
  return {
    ...base,
    status: 'ACTION_REQUIRED',
    detail:
      'Nenhum pedido trouxe valores do modulo financeiro do parceiro. Ate a homologacao Financial (CNPJ + formulario no Portal do Desenvolvedor) os valores continuam sendo ESTIMATIVA calculada pela comissao configurada.',
    evidence: { partnerSourcedLinks: 0, totalLinks },
  };
}

/**
 * O header `x-request-homologation` e o unico item em que READY sai de um
 * FATO negativo: "o ambiente NAO esta pedindo dado sintetico ao parceiro" e
 * observado na configuracao, como o zero de disputas abertas — nao e ausencia
 * de informacao. Ligado, e ACTION_REQUIRED do SISTEMA: nenhum dono de CNPJ
 * resolve isso no Portal, e o preflight de producao ja recusa o deploy.
 */
function financeHomologationHeaderItem(
  snapshot: ReadinessSnapshot,
): ReadinessItem {
  const base = {
    key: 'finance_homologation_header',
    title: 'Financeiro sem header de homologacao',
    owner: 'SYSTEM' as const,
  };
  if (snapshot.finance.homologationHeader) {
    return {
      ...base,
      status: 'ACTION_REQUIRED',
      detail:
        'IFOOD_FINANCIAL_HOMOLOGATION_HEADER esta ligado: o parceiro responde o modulo Financial com dado SINTETICO de homologacao, e comissao, repasse e conciliacao desta tela nao sao o extrato real. Desligue a variavel antes de ir a producao — o preflight recusa o deploy com ela ligada.',
      evidence: { homologationHeader: true },
    };
  }
  return {
    ...base,
    status: 'READY',
    detail:
      'O ambiente nao pede dado de homologacao ao Financial v3: o que o modulo responder e o extrato real da loja.',
    evidence: { homologationHeader: false },
  };
}

function cancellationReasonsItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'cancellation_reasons',
    title: 'Motivos de cancelamento acessiveis',
    owner: 'SYSTEM' as const,
  };
  if (!snapshot.adapter) {
    return {
      ...base,
      status: 'UNKNOWN',
      detail:
        'O adapter do parceiro nao esta disponivel nesta leitura, entao nao da para dizer se os motivos de cancelamento sao alcancaveis.',
    };
  }
  if (!snapshot.adapter.cancellationReasons) {
    return {
      ...base,
      status: 'BLOCKED',
      detail:
        'O adapter instalado nao sabe buscar os motivos de cancelamento. Cancelar pedido do canal exige motivo da lista oficial.',
    };
  }
  // O que se prova aqui e a nossa metade: a lista real e buscada ao vivo na
  // hora do cancelamento, e so ali um 403 revelaria modulo nao habilitado.
  return {
    ...base,
    status: 'READY',
    detail:
      'O adapter busca os motivos oficiais no parceiro. A lista e consultada ao vivo na tela de cancelamento.',
    evidence: { source: 'ADAPTER_CAPABILITY' },
  };
}

function disputesItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'disputes_pending',
    title: 'Disputas pendentes',
    owner: 'SYSTEM' as const,
  };
  const open = snapshot.disputes.open;
  if (open === 0) {
    return {
      ...base,
      status: 'READY',
      detail: 'Nenhuma disputa aberta esperando resposta.',
      evidence: { open: 0 },
    };
  }
  return {
    ...base,
    status: 'ACTION_REQUIRED',
    detail: `${open} disputa(s) aberta(s). Disputa sem resposta dentro do prazo e decidida a favor do cliente.`,
    evidence: { open },
  };
}

/**
 * An approved documentary run is not an approved application or store grant.
 * Missing evidence stays UNKNOWN; a local ACTIVE connection proves none of them.
 */
function homologationItems(snapshot: ReadinessSnapshot): ReadinessItem[] {
  const observation = snapshot.ifood?.documentaryEvidence;
  const report = observation?.orderEventsHomologation;
  return [
    {
      key: 'homologation_order',
      title: 'Ensaio de homologacao Order e Events',
      status: report?.status === 'APPROVED' ? 'READY' : 'UNKNOWN',
      owner: 'MERCHANT',
      detailCode: report?.status === 'APPROVED' ? 'approved' : 'unknown',
      detail:
        report?.status === 'APPROVED'
          ? 'O ensaio Order/Events desta aplicacao foi aprovado por polling. A aprovacao do ensaio nao libera outros modulos, nao encerra a revisao do aplicativo e nao autoriza restaurantes automaticamente.'
          : 'Nao ha relatorio de homologacao identificado para o aplicativo declarado nesta conexao. Confira o resultado em Homologacao no Portal do Desenvolvedor; ausencia de registro aqui nao significa reprovacao nem exige refazer um ensaio aprovado.',
      evidence: report
        ? {
            applicationName: observation?.applicationName,
            declaredClientId: observation?.clientId,
            observedOn: report.observedOn,
            score: report.score,
            maximumScore: report.maximumScore,
            transport: report.transport,
            scope: ['ORDER', 'EVENTS'],
            source: 'DOCUMENTARY_PORTAL_OBSERVATION',
          }
        : undefined,
    },
    {
      key: 'homologation_logistics',
      title: 'Homologacao do modulo Logistics',
      status: 'ACTION_REQUIRED',
      owner: 'MERCHANT',
      detail:
        'So se aplica a quem opera frota para o lojista (integradora logistica); loja com entrega propria fecha o ciclo pelo modulo Order com dispatch deliveredBy MERCHANT. Se for homologar: chamado em Suporte > Chamados > Homologacao, sessao de ~45 min com acesso remoto, ordem assignDriver > goingToOrigin > arrivedAtOrigin > dispatch > arrivedAtDestination e o codigo de entrega (verifyDeliveryCode) obrigatorio. Reprovar custa 15 dias de espera para a proxima.',
    },
    {
      key: 'homologation_financial',
      title: 'Homologacao do modulo Financial',
      status: 'ACTION_REQUIRED',
      owner: 'MERCHANT',
      detail:
        'Exige conta com CNPJ e envio do formulario no Portal do Desenvolvedor. Sem ela os repasses reais nao chegam e a conciliacao segue por estimativa.',
    },
  ];
}

function secretRotationItem(): ReadinessItem {
  return {
    key: 'client_secret_rotation',
    title: 'Rotacao do clientSecret',
    status: 'ACTION_REQUIRED',
    owner: 'MERCHANT',
    detail:
      'O clientSecret do aplicativo e rotacionado no Portal do Desenvolvedor e nao pode ser lido de volta por nenhuma API. Depois de rotacionar, atualize a credencial da conexao em Integracoes na mesma janela.',
  };
}

function webhookUrlItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'webhook_public_url',
    title: 'URL publica de webhook',
    owner: 'MERCHANT' as const,
  };
  const { routeEnabled, lastReceiptAt, receipts } = snapshot.webhook;
  // A FLAG VEM PRIMEIRO. Com a rota desligada, a porta do parceiro responde
  // 503 a todo evento real — e recibo antigo continuaria pintando o item de
  // verde, afirmando o oposto do estado do sistema justamente no item que o
  // dono usa para decidir que pode ir a producao.
  if (!routeEnabled) {
    return {
      ...base,
      status: 'ACTION_REQUIRED',
      owner: 'SYSTEM',
      detail:
        'A rota de webhook do parceiro esta desabilitada neste ambiente (IFOOD_WEBHOOK_ENABLED). O recebimento por polling continua funcionando; o webhook exige URL publica HTTPS e allowlist dos IPs do parceiro.',
      evidence: { routeEnabled: false, receipts },
    };
  }
  if (lastReceiptAt) {
    // Recibo gravado e a unica prova possivel deste item: significa que o
    // parceiro alcancou a URL e a assinatura conferiu. O retrato so conta
    // recibo da porta DO PARCEIRO — a porta generica e assinada com o nosso
    // segredo e nao prova nada sobre o cadastro no Portal.
    return {
      ...base,
      status: 'READY',
      detail:
        'O parceiro ja entregou eventos nesta URL e a assinatura conferiu.',
      evidence: { lastReceiptAt: lastReceiptAt.toISOString(), receipts },
    };
  }
  return {
    ...base,
    status: 'UNKNOWN',
    detail:
      'A rota esta habilitada, mas nenhuma entrega do parceiro chegou ainda. Nao da para saber daqui se a URL foi cadastrada no Portal do Desenvolvedor — o item confirma sozinho no primeiro evento recebido.',
    evidence: { routeEnabled: true, receipts: 0 },
  };
}

function widgetItem(snapshot: ReadinessSnapshot): ReadinessItem {
  const base = {
    key: 'widget_configured',
    title: 'Widget do parceiro configurado',
    owner: 'MERCHANT' as const,
  };
  const widgetUrl = snapshot.connection?.widgetUrl ?? null;
  if (widgetUrl && isEmbeddableWidgetUrl(widgetUrl)) {
    return {
      ...base,
      status: 'READY',
      detail: 'O Widget esta configurado e aparece na tela de Integracoes.',
      evidence: { widgetUrl },
    };
  }
  if (widgetUrl) {
    // O CRITERIO E O DA TELA. Ela so embute `https:`; aprovar aqui uma URL que
    // o painel ao lado recusa somaria +1 no placar de um item que a propria
    // pagina nao consegue renderizar — e o checklist existe justamente para
    // nao aprovar por omissao.
    return {
      ...base,
      status: 'ACTION_REQUIRED',
      detail:
        'A URL do Widget configurada nao e uma URL https valida, e a tela nao embute nada que nao seja https. Copie do Portal do Desenvolvedor o endereco completo, comecando por https://.',
      evidence: { widgetUrl, embeddable: false },
    };
  }
  return {
    ...base,
    status: 'ACTION_REQUIRED',
    detail:
      'O Widget (chat com o cliente, notificacoes e rastreio) e configurado no Portal do Desenvolvedor. Sem a URL gerada la nao ha o que embutir aqui.',
  };
}

/**
 * MESMO criterio de `ChannelWidgetSlot.isEmbeddableWidgetUrl` na interface:
 * so `https:` embute. `javascript:` viraria execucao de script na nossa
 * pagina e `http:` seria conteudo misto bloqueado pelo navegador.
 */
export function isEmbeddableWidgetUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}
