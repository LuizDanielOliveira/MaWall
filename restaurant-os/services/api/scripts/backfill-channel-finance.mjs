#!/usr/bin/env node
/**
 * Backfill do financeiro congelado (v2) + identidade logistica dos pedidos
 * de canal.
 *
 * POR QUE EXISTE. O financeiro (bruto, comissao estimada, taxa de pagamento,
 * taxa de entrega, liquido, prepago) e a identidade logistica (pickupCode,
 * customerPhoneLocalizer, deliveredBy) passaram a ser congelados no
 * ChannelOrderLink NA materializacao/sincronizacao. Os vinculos criados ANTES
 * dessas colunas — e os pedidos que rodaram antes de o dono configurar as
 * taxas — ficaram sem numero. A sincronizacao NAO recalcula congelado de
 * proposito (mudar a configuracao nao pode reescrever o passado em silencio);
 * este script e o caminho EXPLICITO e auditavel de recalcular: quem roda esta
 * decidindo aplicar a configuracao atual ao historico, e ve na tabela o que
 * mudou.
 *
 * COMO CALCULA. Le o espelho mais recente (IntegrationExternalRecord) de cada
 * vinculo e importa o extrator e a formula DO BUILD DA API (dist/) — o mesmo
 * codigo que a sincronizacao usa. Um segundo parser aqui divergiria do que a
 * sincronizacao grava, e a divergencia apareceria como relatorio que nao bate.
 *
 * O QUE NUNCA FAZ: tocar vinculo com financeSource='PARTNER'. Aquele numero
 * veio dos eventos financeiros REAIS do parceiro e nenhuma estimativa o
 * sobrescreve.
 *
 * IDEMPOTENTE: rodar duas vezes com a mesma configuracao produz o mesmo
 * resultado. Vinculo sem espelho utilizavel e pulado e reportado, nunca
 * zerado.
 *
 * Uso: node scripts/backfill-channel-finance.mjs        (na pasta services/api)
 */

import { createRequire } from 'node:module';
import pg from 'pg';

const require = createRequire(import.meta.url);

// Formula e extratores DO BUILD: mesma decisao que a sincronizacao toma.
let computeChannelFinance;
let readChannelFinanceRates;
let extractChannelLogisticsIdentity;
let extractChannelSchedule;
let extractChannelPaymentContext;
try {
  const materializer = require('../dist/integrations/channel-order-materializer.js');
  ({
    computeChannelFinance,
    readChannelFinanceRates,
    extractChannelLogisticsIdentity,
    extractChannelSchedule,
    extractChannelPaymentContext,
  } = materializer);
  if (
    !computeChannelFinance ||
    !readChannelFinanceRates ||
    !extractChannelLogisticsIdentity ||
    !extractChannelSchedule ||
    !extractChannelPaymentContext
  ) {
    throw new Error('exports ausentes');
  }
} catch (error) {
  console.error(
    'Nao consegui importar a formula do build da API (dist/).\n' +
      'Rode antes: pnpm --filter api build\n' +
      `Detalhe: ${error.message}`,
  );
  process.exit(1);
}

const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://restaurant@localhost:5432/restaurant_os';

const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();

const centavos = (v) =>
  v === null || v === undefined
    ? '—'
    : `R$ ${(v / 100).toFixed(2).replace('.', ',')}`;

try {
  // Taxas configuradas POR CONEXAO: cada vinculo usa as da sua conexao.
  const connections = new Map(
    (
      await client.query(`SELECT id, config FROM "IntegrationConnection"`)
    ).rows.map((row) => [row.id, readChannelFinanceRates(row.config)]),
  );

  const links = (
    await client.query(
      `SELECT id, "tenantId", "connectionId", "externalId", "merchantRef",
              "grossCents", "commissionCents", "commissionBpsApplied",
              "paymentFeeCents", "paymentFeeBpsApplied", "financeSource",
              "netCents", "deliveryFeeCents", "prepaid",
              "pickupCode", "customerPhoneLocalizer", "deliveredBy",
              "orderTiming", "scheduledTo", "preparationStartAt",
              "customerDocument", "paymentContext", "benefits"
       FROM "ChannelOrderLink"
       ORDER BY "createdAt" ASC`,
    )
  ).rows;

  if (links.length === 0) {
    console.log('Nenhum ChannelOrderLink para recalcular.');
    process.exit(0);
  }

  const tabela = [];
  let atualizados = 0;
  let inalterados = 0;
  let semEspelho = 0;
  let conciliados = 0;

  for (const link of links) {
    // Espelho mais recente COMPROMETIDO do pedido: e a ultima verdade que o
    // parceiro entregou. Payload de DELETE nao descreve dinheiro — so UPSERT.
    const mirror = (
      await client.query(
        `SELECT payload FROM "IntegrationExternalRecord"
         WHERE "tenantId" = $1 AND "connectionId" = $2
           AND "entityType" = 'ORDER' AND "externalId" = $3
           AND operation = 'UPSERT' AND "committedAt" IS NOT NULL
         ORDER BY "committedAt" DESC LIMIT 1`,
        [link.tenantId, link.connectionId, link.externalId],
      )
    ).rows[0];
    if (!mirror?.payload) {
      semEspelho += 1;
      tabela.push({
        pedido: link.externalId,
        resultado: 'SEM ESPELHO — mantido como esta',
      });
      continue;
    }

    const rates = connections.get(link.connectionId) ?? {
      commissionBps: null,
      commissionBpsIfoodDelivery: null,
      paymentFeeBps: null,
    };
    const finance = computeChannelFinance(mirror.payload, rates);
    const identity = extractChannelLogisticsIdentity(mirror.payload);
    // Homologacao onda 1: agendamento + exibicao obrigatoria congelados do
    // MESMO espelho, com os MESMOS extratores da sincronizacao.
    const schedule = extractChannelSchedule(mirror.payload);
    const paymentDetail = extractChannelPaymentContext(mirror.payload);

    // PARTNER e a verdade final do extrato: o backfill so completa a
    // identidade logistica e NAO toca em nenhum numero.
    const partnerReconciled = link.financeSource === 'PARTNER';
    if (partnerReconciled) conciliados += 1;

    const identityChanged =
      (identity.pickupCode ?? null) !== (link.pickupCode ?? null) ||
      (identity.customerPhoneLocalizer ?? null) !==
        (link.customerPhoneLocalizer ?? null) ||
      (identity.deliveredBy ?? null) !== (link.deliveredBy ?? null);

    // "So o que o espelho TROUXE": valor ausente no payload nunca apaga o que
    // um ciclo anterior congelou — a mesma regra da sincronizacao.
    const sameInstant = (a, b) =>
      (a ? a.getTime() : null) === (b ? new Date(b).getTime() : null);
    const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const homologationChanged =
      (schedule.orderTiming !== null &&
        schedule.orderTiming !== (link.orderTiming ?? null)) ||
      (schedule.scheduledTo !== null &&
        !sameInstant(schedule.scheduledTo, link.scheduledTo)) ||
      (schedule.preparationStartAt !== null &&
        !sameInstant(schedule.preparationStartAt, link.preparationStartAt)) ||
      (paymentDetail.customerDocument !== null &&
        paymentDetail.customerDocument !== (link.customerDocument ?? null)) ||
      (paymentDetail.paymentContext !== null &&
        !sameJson(paymentDetail.paymentContext, link.paymentContext)) ||
      (paymentDetail.benefits !== null &&
        !sameJson(paymentDetail.benefits, link.benefits));
    const financeChanged =
      !partnerReconciled &&
      (finance.grossCents !== link.grossCents ||
        finance.deliveryFeeCents !== link.deliveryFeeCents ||
        finance.commissionCents !== link.commissionCents ||
        finance.commissionBpsApplied !== link.commissionBpsApplied ||
        finance.paymentFeeCents !== link.paymentFeeCents ||
        finance.paymentFeeBpsApplied !== link.paymentFeeBpsApplied ||
        finance.netCents !== link.netCents ||
        finance.prepaid !== link.prepaid ||
        link.financeSource !== 'ESTIMATE');

    if (homologationChanged) {
      // Congela agendamento/pagamento/beneficios/documento SEM tocar em
      // dinheiro: e um bloco proprio para valer inclusive em link PARTNER.
      await client.query(
        `UPDATE "ChannelOrderLink"
         SET "orderTiming" = $1, "scheduledTo" = $2,
             "preparationStartAt" = $3, "customerDocument" = $4,
             "paymentContext" = $5, "benefits" = $6, "updatedAt" = NOW()
         WHERE id = $7 AND "tenantId" = $8`,
        [
          schedule.orderTiming ?? link.orderTiming,
          schedule.scheduledTo ?? link.scheduledTo,
          schedule.preparationStartAt ?? link.preparationStartAt,
          paymentDetail.customerDocument ?? link.customerDocument,
          paymentDetail.paymentContext
            ? JSON.stringify(paymentDetail.paymentContext)
            : link.paymentContext,
          paymentDetail.benefits
            ? JSON.stringify(paymentDetail.benefits)
            : link.benefits,
          link.id,
          link.tenantId,
        ],
      );
    }

    if (financeChanged || identityChanged) {
      // tenantId no WHERE por disciplina de escopo: o id ja e unico, mas
      // nenhuma escrita neste repo cruza tenant sem dizer qual e.
      if (financeChanged) {
        await client.query(
          `UPDATE "ChannelOrderLink"
           SET "grossCents" = $1, "deliveryFeeCents" = $2,
               "commissionCents" = $3, "commissionBpsApplied" = $4,
               "paymentFeeCents" = $5, "paymentFeeBpsApplied" = $6,
               "netCents" = $7, "prepaid" = $8, "financeSource" = 'ESTIMATE',
               "pickupCode" = $9, "customerPhoneLocalizer" = $10,
               "deliveredBy" = $11, "updatedAt" = NOW()
           WHERE id = $12 AND "tenantId" = $13`,
          [
            finance.grossCents,
            finance.deliveryFeeCents,
            finance.commissionCents,
            finance.commissionBpsApplied,
            finance.paymentFeeCents,
            finance.paymentFeeBpsApplied,
            finance.netCents,
            finance.prepaid,
            identity.pickupCode,
            identity.customerPhoneLocalizer,
            identity.deliveredBy,
            link.id,
            link.tenantId,
          ],
        );
      } else {
        await client.query(
          `UPDATE "ChannelOrderLink"
           SET "pickupCode" = $1, "customerPhoneLocalizer" = $2,
               "deliveredBy" = $3, "updatedAt" = NOW()
           WHERE id = $4 AND "tenantId" = $5`,
          [
            identity.pickupCode,
            identity.customerPhoneLocalizer,
            identity.deliveredBy,
            link.id,
            link.tenantId,
          ],
        );
      }
      atualizados += 1;
    } else if (homologationChanged) {
      atualizados += 1;
    } else {
      inalterados += 1;
    }

    const fonte = partnerReconciled ? 'PARTNER' : 'ESTIMATE';
    tabela.push({
      pedido: link.externalId,
      agendado:
        (schedule.orderTiming ?? link.orderTiming) === 'SCHEDULED'
          ? ((
              schedule.preparationStartAt ?? link.preparationStartAt
            )?.toISOString?.() ?? 'SCHEDULED')
          : '—',
      doc: paymentDetail.customerDocument ?? link.customerDocument ?? '—',
      cupons: (paymentDetail.benefits ?? link.benefits ?? []).length || '—',
      bruto: centavos(partnerReconciled ? link.grossCents : finance.grossCents),
      'taxa entrega': centavos(
        partnerReconciled ? link.deliveryFeeCents : finance.deliveryFeeCents,
      ),
      comissao: centavos(
        partnerReconciled ? link.commissionCents : finance.commissionCents,
      ),
      'taxa pagto': centavos(
        partnerReconciled ? link.paymentFeeCents : finance.paymentFeeCents,
      ),
      liquido: centavos(partnerReconciled ? link.netCents : finance.netCents),
      fonte,
      entrega: identity.deliveredBy ?? '—',
      coleta: identity.pickupCode ?? '—',
      resultado:
        financeChanged || identityChanged || homologationChanged
          ? partnerReconciled
            ? financeChanged
              ? 'ATUALIZADO'
              : 'LOGISTICA/AGENDA atualizadas (financeiro PARTNER preservado)'
            : 'ATUALIZADO'
          : 'ja correto',
    });
  }

  console.table(tabela);
  console.log(
    `\n${links.length} vinculos: ${atualizados} atualizados, ` +
      `${inalterados} ja corretos, ${semEspelho} sem espelho (mantidos), ` +
      `${conciliados} conciliados no parceiro (financeiro intocado).`,
  );
  if (semEspelho > 0) {
    console.log(
      'Vinculo sem espelho fica como esta de proposito: inventar zero aqui ' +
        'esconderia a taxa em vez de revelar o buraco.',
    );
  }
} finally {
  await client.end();
}
