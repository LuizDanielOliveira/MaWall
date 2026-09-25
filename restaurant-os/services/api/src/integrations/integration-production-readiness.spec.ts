import {
  buildProductionReadiness,
  POLLING_FRESH_WINDOW_MS,
  type ReadinessItem,
  type ReadinessSnapshot,
} from './integration-production-readiness';
import {
  IFOOD_READINESS_EVIDENCE,
  findIfoodReadinessEvidence,
} from './ifood-readiness-evidence';

const NOW = new Date('2026-07-31T12:00:00.000Z');

function snapshot(
  overrides: Partial<ReadinessSnapshot> = {},
): ReadinessSnapshot {
  return {
    now: NOW,
    connection: {
      status: 'ACTIVE',
      lastSuccessfulSyncAt: new Date(NOW.getTime() - 60_000),
      lastErrorCode: null,
      commissionBps: 1_200,
      commissionBpsIfoodDelivery: 2_300,
      widgetUrl: 'https://widget.ifood.com.br/loja-1',
    },
    catalog: {
      activeMappings: 42,
      lastPublishedAt: new Date(NOW.getTime() - 3_600_000),
    },
    productsWithoutMapping: 0,
    ordersAwaitingReprocess: 0,
    finance: {
      partnerSourcedLinks: 5,
      totalLinks: 10,
      homologationHeader: false,
    },
    disputes: { open: 0 },
    webhook: {
      routeEnabled: true,
      lastReceiptAt: new Date(NOW.getTime() - 30_000),
      receipts: 12,
    },
    adapter: { cancellationReasons: true, verifyWebhookSignature: true },
    ...overrides,
  };
}

function item(result: { items: ReadinessItem[] }, key: string) {
  const found = result.items.find((entry) => entry.key === key);
  if (!found) throw new Error(`item ausente no checklist: ${key}`);
  return found;
}

describe('prontidao para producao — nucleo puro', () => {
  it('roda sem banco e sem relogio proprio', () => {
    // O retrato traz o `now`. Se o modulo lesse o relogio sozinho, o item de
    // polling seria intestavel perto da fronteira dos 5 minutos.
    const result = buildProductionReadiness(snapshot());

    expect(result.totalCount).toBe(result.items.length);
    expect(result.items.map((entry) => entry.key)).toEqual(
      Array.from(new Set(result.items.map((entry) => entry.key))),
    );
  });

  it('conta como pronto so o que esta READY', () => {
    const result = buildProductionReadiness(snapshot());

    expect(result.readyCount).toBe(
      result.items.filter((entry) => entry.status === 'READY').length,
    );
    // Este retrato nao traz provas externas nem liberacao de producao.
    expect(result.readyCount).toBeLessThan(result.totalCount);
  });

  describe('nada vira READY por omissao', () => {
    it('sem conexao apenas contagens zero observadas e header desligado ficam READY', () => {
      const result = buildProductionReadiness({
        now: NOW,
        connection: null,
        catalog: { activeMappings: 0, lastPublishedAt: null },
        productsWithoutMapping: null,
        ordersAwaitingReprocess: 0,
        finance: {
          partnerSourcedLinks: 0,
          totalLinks: 0,
          homologationHeader: false,
        },
        disputes: { open: 0 },
        webhook: { routeEnabled: false, lastReceiptAt: null, receipts: 0 },
        adapter: null,
      });

      // Contagens zero de pedidos/disputas e o header desligado sao fatos
      // observados, nao ausencia de informacao nem aprovacao da integracao.
      expect(
        result.items
          .filter((entry) => entry.status === 'READY')
          .map((entry) => entry.key),
      ).toEqual([
        'orders_awaiting_reprocess',
        'finance_homologation_header',
        'disputes_pending',
      ]);
    });

    it('sem conexao, os itens dependentes ficam BLOCKED e nao UNKNOWN', () => {
      const result = buildProductionReadiness(snapshot({ connection: null }));

      expect(item(result, 'connection_active').status).toBe('BLOCKED');
      expect(item(result, 'polling_recent').status).toBe('BLOCKED');
      expect(item(result, 'commission_configured').status).toBe('BLOCKED');
    });
  });

  describe('polling', () => {
    it('aceita leitura dentro da janela de 5 minutos', () => {
      const result = buildProductionReadiness(snapshot());

      expect(item(result, 'polling_recent').status).toBe('READY');
    });

    it('reprova assim que passa da janela', () => {
      const result = buildProductionReadiness(
        snapshot({
          connection: {
            ...snapshot().connection!,
            lastSuccessfulSyncAt: new Date(
              NOW.getTime() - POLLING_FRESH_WINDOW_MS - 1,
            ),
          },
        }),
      );

      expect(item(result, 'polling_recent').status).toBe('ACTION_REQUIRED');
    });
  });

  describe('comissao', () => {
    it('trata 0 como configuracao REAL, nao como ausencia', () => {
      // Comissao zero existe em contrato negociado. Confundi-la com "nao
      // configurada" mandaria o dono mexer numa taxa que ja esta certa.
      const result = buildProductionReadiness(
        snapshot({
          connection: { ...snapshot().connection!, commissionBps: 0 },
        }),
      );

      expect(item(result, 'commission_configured').status).toBe('READY');
      expect(item(result, 'commission_configured').evidence).toMatchObject({
        commissionBps: 0,
      });
    });

    it('reprova quando nao ha comissao informada', () => {
      const result = buildProductionReadiness(
        snapshot({
          connection: { ...snapshot().connection!, commissionBps: null },
        }),
      );

      expect(item(result, 'commission_configured').status).toBe(
        'ACTION_REQUIRED',
      );
    });
  });

  describe('produtos sem vinculo', () => {
    it('zero produtos sem vinculo aprova', () => {
      expect(
        item(buildProductionReadiness(snapshot()), 'products_unmapped').status,
      ).toBe('READY');
    });

    it('contagem impossivel vira UNKNOWN, nunca zero', () => {
      const result = buildProductionReadiness(
        snapshot({ productsWithoutMapping: null }),
      );

      expect(item(result, 'products_unmapped').status).toBe('UNKNOWN');
    });

    it('produto sem vinculo cobra acao', () => {
      const result = buildProductionReadiness(
        snapshot({ productsWithoutMapping: 3 }),
      );

      expect(item(result, 'products_unmapped').status).toBe('ACTION_REQUIRED');
      expect(item(result, 'products_unmapped').detail).toContain('3');
    });
  });

  describe('catalogo', () => {
    it('vinculo sem data de publicacao vira UNKNOWN', () => {
      // Pode ser mapeamento feito a mao; afirmar publicacao aqui seria
      // inventar um passo que ninguem observou.
      const result = buildProductionReadiness(
        snapshot({ catalog: { activeMappings: 10, lastPublishedAt: null } }),
      );

      expect(item(result, 'catalog_published').status).toBe('UNKNOWN');
    });

    it('sem vinculo nenhum, bloqueia', () => {
      const result = buildProductionReadiness(
        snapshot({ catalog: { activeMappings: 0, lastPublishedAt: null } }),
      );

      expect(item(result, 'catalog_published').status).toBe('BLOCKED');
    });
  });

  describe('financeiro', () => {
    it('so aprova com pedido realmente conciliado pelo parceiro', () => {
      const result = buildProductionReadiness(
        snapshot({
          finance: {
            partnerSourcedLinks: 0,
            totalLinks: 80,
            homologationHeader: false,
          },
        }),
      );

      expect(item(result, 'finance_reconciliation').status).toBe(
        'ACTION_REQUIRED',
      );
      expect(item(result, 'finance_reconciliation').detail).toMatch(
        /homologacao Financial/i,
      );
      expect(item(result, 'finance_reconciliation').detail).toMatch(
        /ESTIMATIVA/,
      );
    });

    it('header de homologacao ligado e ACTION_REQUIRED do sistema: o Financial responde dado sintetico', () => {
      const on = buildProductionReadiness(
        snapshot({
          finance: {
            partnerSourcedLinks: 5,
            totalLinks: 10,
            homologationHeader: true,
          },
        }),
      );
      expect(item(on, 'finance_homologation_header')).toMatchObject({
        status: 'ACTION_REQUIRED',
        owner: 'SYSTEM',
        evidence: { homologationHeader: true },
      });
      expect(item(on, 'finance_homologation_header').detail).toMatch(
        /IFOOD_FINANCIAL_HOMOLOGATION_HEADER/,
      );
      expect(item(on, 'finance_homologation_header').detail).toMatch(
        /preflight/,
      );

      // Desligado e um fato observado na configuracao: READY, como o zero de
      // disputas — e independente da conciliacao ter acontecido ou nao.
      const off = buildProductionReadiness(
        snapshot({
          finance: {
            partnerSourcedLinks: 0,
            totalLinks: 0,
            homologationHeader: false,
          },
        }),
      );
      expect(item(off, 'finance_homologation_header')).toMatchObject({
        status: 'READY',
        evidence: { homologationHeader: false },
      });
    });
  });

  describe('webhook', () => {
    it('so aprova com entrega REAL recebida', () => {
      expect(
        item(buildProductionReadiness(snapshot()), 'webhook_public_url').status,
      ).toBe('READY');
    });

    it('rota aberta e nenhuma entrega ainda e UNKNOWN, nao READY', () => {
      const result = buildProductionReadiness(
        snapshot({
          webhook: { routeEnabled: true, lastReceiptAt: null, receipts: 0 },
        }),
      );

      expect(item(result, 'webhook_public_url').status).toBe('UNKNOWN');
      expect(item(result, 'webhook_public_url').detail).toMatch(/Portal/);
    });

    it('rota fechada e problema do sistema, nao do lojista', () => {
      const result = buildProductionReadiness(
        snapshot({
          webhook: { routeEnabled: false, lastReceiptAt: null, receipts: 0 },
        }),
      );

      expect(item(result, 'webhook_public_url')).toMatchObject({
        status: 'ACTION_REQUIRED',
        owner: 'SYSTEM',
      });
    });

    it('recibo ANTIGO nao aprova a rota que esta desligada AGORA', () => {
      // A flag e lida ao vivo; com ela em `false` a porta responde 503 a todo
      // evento real do parceiro. Um READY aqui afirmaria o oposto do estado do
      // sistema justamente no item que decide a ida para producao.
      const result = buildProductionReadiness(
        snapshot({
          webhook: {
            routeEnabled: false,
            lastReceiptAt: new Date(NOW.getTime() - 30_000),
            receipts: 12,
          },
        }),
      );

      expect(item(result, 'webhook_public_url')).toMatchObject({
        status: 'ACTION_REQUIRED',
        owner: 'SYSTEM',
      });
      expect(item(result, 'webhook_public_url').status).not.toBe('READY');
    });
  });

  describe('homologacoes e Portal', () => {
    it('nao converte conexao ACTIVE em homologacao ou autorizacao', () => {
      const result = buildProductionReadiness(snapshot());

      for (const key of [
        'homologation_logistics',
        'homologation_financial',
        'client_secret_rotation',
      ]) {
        expect(item(result, key)).toMatchObject({
          status: 'ACTION_REQUIRED',
          owner: 'MERCHANT',
        });
      }
      for (const key of [
        'homologation_order',
        'ifood_application_review',
        'ifood_merchant_authorization',
      ]) {
        expect(item(result, key).status).toBe('UNKNOWN');
      }
      expect(item(result, 'ifood_runtime').status).toBe('BLOCKED');
    });

    it('cada uma entrega o passo exato, nao um "procure no Portal"', () => {
      const result = buildProductionReadiness(snapshot());

      expect(item(result, 'homologation_order').detail).toMatch(
        /ausencia de registro aqui nao significa reprovacao/,
      );
      expect(item(result, 'homologation_logistics').detail).toMatch(
        /verifyDeliveryCode/,
      );
      expect(item(result, 'homologation_logistics').detail).toMatch(/15 dias/);
      expect(item(result, 'homologation_financial').detail).toMatch(/CNPJ/);
    });
  });

  describe('aplicativo aprovado em 25/09, sem lojas autorizadas', () => {
    const observation = IFOOD_READINESS_EVIDENCE[0];
    const observedSnapshot = () =>
      snapshot({
        ifood: {
          documentaryEvidence: observation,
          declaredMerchantId: 'store-not-authorized',
          productionRuntimeEnabled: false,
          environment: 'production',
        },
      });

    it('reconhece o app aprovado e o 60/60 de Order/Events, sem liberar loja nem operacao', () => {
      const result = buildProductionReadiness(observedSnapshot());
      expect(item(result, 'homologation_order')).toMatchObject({
        status: 'READY',
        detailCode: 'approved',
        evidence: { score: 60, maximumScore: 60, scope: ['ORDER', 'EVENTS'] },
      });
      expect(item(result, 'ifood_application_review')).toMatchObject({
        status: 'READY',
        detailCode: 'approved',
        evidence: {
          applicationStatus: 'APPROVED',
          observedOn: '2026-09-25',
          credentialIdentityVerified: false,
        },
      });
      expect(item(result, 'ifood_merchant_authorization')).toMatchObject({
        status: 'BLOCKED',
        evidence: { authorizedMerchantCount: 0, merchantDocumented: false },
      });
      expect(item(result, 'ifood_runtime').status).toBe('BLOCKED');
      expect(result.readyCount).toBeLessThan(result.totalCount);
    });

    it('app em revisao segue bloqueado, com o ensaio aprovado preservado', () => {
      const base = observedSnapshot();
      const result = buildProductionReadiness({
        ...base,
        ifood: {
          ...base.ifood!,
          documentaryEvidence: {
            ...observation,
            applicationStatus: 'IN_REVIEW',
          },
        },
      });
      expect(item(result, 'ifood_application_review')).toMatchObject({
        status: 'BLOCKED',
        detailCode: 'pending',
        evidence: { applicationStatus: 'IN_REVIEW' },
      });
      expect(item(result, 'homologation_order').status).toBe('READY');
    });

    it('nao exige escopos de Catalog, Financial, Logistics ou webhook para polling Order/Events', () => {
      const result = buildProductionReadiness(observedSnapshot());
      for (const key of [
        'catalog_published',
        'finance_reconciliation',
        'homologation_logistics',
        'homologation_financial',
        'webhook_public_url',
        'widget_configured',
      ]) {
        expect(result.items.some((entry) => entry.key === key)).toBe(false);
      }
      for (const key of [
        'products_unmapped',
        'cancellation_reasons',
        'disputes_pending',
        'polling_recent',
      ]) {
        expect(result.items.some((entry) => entry.key === key)).toBe(true);
      }
      expect(result.totalCount).toBe(result.items.length);
    });

    it('app aprovado nao autoriza merchant diferente nem ativa runtime', () => {
      const base = observedSnapshot();
      const result = buildProductionReadiness({
        ...base,
        ifood: {
          ...base.ifood!,
          documentaryEvidence: {
            ...observation,
            applicationStatus: 'APPROVED',
            authorizedMerchantIds: ['another-store'],
          },
        },
      });
      expect(item(result, 'ifood_application_review').status).toBe('READY');
      expect(item(result, 'ifood_merchant_authorization').status).toBe(
        'BLOCKED',
      );
      expect(item(result, 'ifood_runtime').status).toBe('BLOCKED');
    });

    it.each([[], ['MERCHANT'], ['ORDER'], ['ORDER', 'EVENTS', 'CATALOG']])(
      'escopo incompleto ou ampliado nao herda o checklist restrito: %j',
      (...requestedModules: string[]) => {
        const base = observedSnapshot();
        const result = buildProductionReadiness({
          ...base,
          ifood: {
            ...base.ifood!,
            documentaryEvidence: { ...observation, requestedModules },
          },
        });
        expect(
          result.items.some((entry) => entry.key === 'catalog_published'),
        ).toBe(true);
        expect(item(result, 'ifood_runtime').status).toBe('BLOCKED');
      },
    );

    it('nao reaproveita a observacao de um app em outro app, segredo ou identidade ausente', () => {
      expect(findIfoodReadinessEvidence(` ${observation.clientId} `)).toBe(
        observation,
      );
      for (const input of [
        null,
        undefined,
        '',
        'other-application',
        { clientId: observation.clientId },
      ]) {
        expect(findIfoodReadinessEvidence(input)).toBeNull();
      }
      expect(observation.requestedModules).toEqual([
        'MERCHANT',
        'ORDER',
        'EVENTS',
      ]);
    });
  });

  describe('widget', () => {
    it('sem URL configurada, explica que depende do Portal', () => {
      const result = buildProductionReadiness(
        snapshot({
          connection: { ...snapshot().connection!, widgetUrl: null },
        }),
      );

      expect(item(result, 'widget_configured')).toMatchObject({
        status: 'ACTION_REQUIRED',
        owner: 'MERCHANT',
      });
      expect(item(result, 'widget_configured').detail).toMatch(/Portal/);
    });

    it.each([
      ['widget.ifood.com.br/loja-1', 'sem esquema'],
      ['http://widget.ifood.com.br/loja-1', 'http (conteudo misto)'],
      ['<iframe src="https://x"></iframe>', 'o snippet no lugar da URL'],
    ])('%s NAO aprova (%s)', (widgetUrl) => {
      // A tela so embute `https:`. Aprovar aqui o que o painel ao lado recusa
      // somaria +1 no placar de um item que a propria pagina nao renderiza.
      const result = buildProductionReadiness(
        snapshot({
          connection: { ...snapshot().connection!, widgetUrl },
        }),
      );

      expect(item(result, 'widget_configured').status).toBe('ACTION_REQUIRED');
      expect(item(result, 'widget_configured').detail).toMatch(/https/);
    });

    it('URL https valida aprova', () => {
      expect(
        item(buildProductionReadiness(snapshot()), 'widget_configured').status,
      ).toBe('READY');
    });
  });

  describe('motivos de cancelamento', () => {
    it('adapter indisponivel vira UNKNOWN', () => {
      const result = buildProductionReadiness(snapshot({ adapter: null }));

      expect(item(result, 'cancellation_reasons').status).toBe('UNKNOWN');
    });

    it('adapter sem a capacidade bloqueia', () => {
      const result = buildProductionReadiness(
        snapshot({
          adapter: {
            cancellationReasons: false,
            verifyWebhookSignature: true,
          },
        }),
      );

      expect(item(result, 'cancellation_reasons').status).toBe('BLOCKED');
    });
  });

  describe('pedidos esperando reprocessamento', () => {
    /**
     * O item nasceu de uma falha de EXPERIENCIA vivida em campo: o dono ligou a
     * conexao em "so espelhar", os primeiros pedidos entraram como espelho, ele
     * trocou para "a venda e nossa" — e aqueles pedidos ficaram parados para
     * sempre, porque o iFood nao reentrega evento ja confirmado. Nada na tela
     * dizia isso, e a conclusao natural foi "a integracao esta quebrada".
     */
    it('sem espelho parado o item fica pronto', () => {
      const result = buildProductionReadiness(snapshot());

      expect(item(result, 'orders_awaiting_reprocess').status).toBe('READY');
    });

    it('espelho parado pede acao, e a acao e desta tela', () => {
      const result = buildProductionReadiness(
        snapshot({ ordersAwaitingReprocess: 2 }),
      );
      const entry = item(result, 'orders_awaiting_reprocess');

      expect(entry.status).toBe('ACTION_REQUIRED');
      // Dono SISTEMA e nao COMERCIANTE: a saida e um clique aqui, nao uma ida
      // ao portal do parceiro. Trocar isso mandaria o dono para o lugar errado.
      expect(entry.owner).toBe('SYSTEM');
      // O texto precisa NOMEAR a saida: sem "Replay completo" escrito, o item
      // vira mais um aviso que nao diz o que fazer — que e exatamente o
      // problema que ele existe para resolver.
      expect(entry.detail).toContain('Replay completo');
      expect(entry.evidence).toEqual({ ordersAwaitingReprocess: 2 });
    });

    it('um pedido parado fala no singular', () => {
      // "1 pedidos chegaram" no item que pede confianca do dono e o tipo de
      // desleixo que faz a tela inteira parecer descuidada.
      const entry = item(
        buildProductionReadiness(snapshot({ ordersAwaitingReprocess: 1 })),
        'orders_awaiting_reprocess',
      );

      expect(entry.detail).toContain('1 pedido chegou');
      expect(entry.detail).not.toContain('pedidos chegaram');
    });
  });
});
