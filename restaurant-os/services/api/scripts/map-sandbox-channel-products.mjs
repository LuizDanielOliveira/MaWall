#!/usr/bin/env node
/**
 * Mapeia produtos de canal pendentes contra produtos locais — APENAS PARA
 * PILOTO LOCAL.
 *
 * POR QUE ISTO EXISTE E POR QUE E TEMPORARIO. A tela de mapeamento de produto
 * ainda nao existe; a de reconciliacao oferece mapear o PEDIDO, que e o modelo
 * de espelho de PDV e nao serve para marketplace (o pedido nasce no parceiro e
 * nao tem par local). Ate a tela chegar, este script faz o que ela fara.
 *
 * ALEM DISSO, o sandbox do iFood sorteia o `externalCode` de cada item a cada
 * pedido de teste — o mesmo produto aparece com um codigo novo toda vez. Em
 * producao o cardapio do cliente tem SKU estavel e o mapeamento se faz uma vez.
 * Por isso este script existe no ambiente local e nao deve virar rotina.
 *
 * A escolha do produto local e DETERMINISTICA mas ARBITRARIA: ele so pareia o
 * que esta pendente com o cardapio disponivel para destravar o piloto. Nao use
 * isso para decidir cardapio de cliente.
 */

import pg from 'pg';

/**
 * Mesma normalizacao de `productNameKey` do materializador.
 *
 * Duplicada aqui de proposito: este script roda fora do build da API e nao
 * pode importar TypeScript compilado. Se a normalizacao la mudar, esta tem
 * que mudar junto — o teste `productNameKey` guarda o formato.
 */
function nameKey(name) {
  return (
    'nome:' +
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  );
}

const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://restaurant:restaurant@localhost:5432/restaurant_os';

const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();

try {
  const connection = (
    await client.query(
      `SELECT id, "tenantId", "branchId", "executionRevision"
       FROM "IntegrationConnection"
       WHERE provider = 'ifood' AND status IN ('ACTIVE','DEGRADED')
       ORDER BY "createdAt" DESC LIMIT 1`,
    )
  ).rows[0];
  if (!connection) fail('Nenhuma conexao iFood ativa encontrada.');

  // Itens de pedidos que ainda nao viraram pedido canonico. Cancelado e
  // removido ficam de fora: nao devem virar venda.
  const pending = (
    await client.query(
      `SELECT DISTINCT ON (i->>'name') i->>'externalRef' AS ref, i->>'name' AS name
       FROM "ChannelOrderLink" l
       JOIN LATERAL (
         SELECT payload FROM "IntegrationExternalRecord" r
         WHERE r."externalId" = l."externalId"
           AND r."entityType" = 'ORDER'
           AND r.operation = 'UPSERT'
           AND r."committedAt" IS NOT NULL
         ORDER BY r."committedAt" DESC LIMIT 1
       ) m ON true,
       jsonb_array_elements(m.payload->'items') i
       WHERE l."connectionId" = $1
         AND l."orderId" IS NULL
         AND l."externalStatus" NOT IN ('CANCELLED','REMOVED_BY_SOURCE')
         AND i->>'externalRef' IS NOT NULL`,
      [connection.id],
    )
  ).rows;

  if (pending.length === 0) {
    console.log(
      'Nada pendente. Ou nao ha pedido novo, ou os pedidos abertos ja estao mapeados.\n' +
        'Se voce acabou de gerar um pedido de teste, sincronize antes de rodar isto.',
    );
    process.exit(0);
  }

  const products = (
    await client.query(
      `SELECT id, name, "kitchenStationId"
       FROM "Product"
       WHERE "tenantId" = $1 AND "branchId" = $2 AND "isActive" IS NOT FALSE
       ORDER BY "kitchenStationId" NULLS LAST, name`,
      [connection.tenantId, connection.branchId],
    )
  ).rows;
  if (products.length < pending.length) {
    fail(
      `Ha ${pending.length} produto(s) a mapear e apenas ${products.length} produto(s) no cardapio local.`,
    );
  }

  // Uma linha por produto local: o banco tem unicidade em
  // (connectionId, executionRevision, localEntityType, localEntityId), ou seja
  // um produto local so pode responder por UM codigo externo.
  await client.query(
    `DELETE FROM "IntegrationMapping"
     WHERE "connectionId" = $1 AND "externalEntityType" = 'PRODUCT'`,
    [connection.id],
  );

  for (const [index, item] of pending.entries()) {
    const product = products[index];
    await client.query(
      `INSERT INTO "IntegrationMapping"
         (id,"tenantId","branchId","connectionId","executionRevision",
          "externalEntityType","externalId","externalNameKey",
          "localEntityType","localEntityId","createdBy","updatedAt")
       VALUES (gen_random_uuid(),$1,$2,$3,$4,'PRODUCT',$5,$7,'Product',$6,'sandbox-piloto',now())`,
      [
        connection.tenantId,
        connection.branchId,
        connection.id,
        connection.executionRevision,
        item.ref,
        product.id,
        // A chave que SOBREVIVE ao sorteio de codigo do sandbox.
        nameKey(item.name),
      ],
    );
    console.log(
      `  ${item.ref}  ${item.name}\n      -> ${product.name}${product.kitchenStationId ? '' : '  (sem estacao: nao gera comanda)'}`,
    );
  }

  console.log(
    `\n${pending.length} mapeamento(s) criado(s). Sincronize de novo: a segunda passada materializa o pedido.`,
  );
} finally {
  await client.end();
}

function fail(message) {
  console.error(`FALHOU ${message}`);
  process.exit(1);
}
