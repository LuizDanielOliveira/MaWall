import { Client } from 'pg';

/**
 * A LIMPEZA DE FIXTURE DO RECIBO DA CORRIDA — so em banco descartavel.
 *
 * `DeliveryRunReceiptRevision` e so de acrescimo: o gatilho recusa DELETE, e a
 * chave para `DeliveryRun` (e para `Tenant`) e RESTRICT. Uma suite que recolhe
 * ou fecha corrida e depois limpa o proprio tenant (`deliveryRun.deleteMany`,
 * `tenant.deleteMany`) precisa tirar as revisoes antes — pelo mesmo caminho do
 * livro do repasse (`channel-finance-ledger.integration.spec.ts`): SQL cru,
 * gatilho desligado SO dentro de uma transacao. `ALTER TABLE` e transacional:
 * nenhuma outra sessao ve o gatilho desligado, e as suites paralelas que
 * provam a recusa continuam provando.
 *
 * Leva junto o plano da corrida (`DeliveryRunPlanRevision`, Entregas V3
 * 5.2), que tambem restringe a exclusao da corrida.
 *
 * Recusa rodar fora do banco descartavel do runner (`mawall_test_*`): este
 * atalho nao pode existir em nenhum outro lugar.
 */
export async function purgeDeliveryRunReceiptRevisionsForTest(
  tenantId: string,
): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  const disposableDb = process.env.TEST_DATABASE_NAME;
  if (
    !databaseUrl ||
    !disposableDb ||
    !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
  ) {
    throw new Error(
      'A limpeza do recibo da corrida so roda no banco descartavel de teste',
    );
  }
  const url = new URL(databaseUrl);
  if (decodeURIComponent(url.pathname.replace(/^\//, '')) !== disposableDb) {
    throw new Error(
      'DATABASE_URL nao aponta para o banco descartavel desta suite',
    );
  }
  url.searchParams.delete('schema');
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `ALTER TABLE "DeliveryRunReceiptRevision" DISABLE TRIGGER "DeliveryRunReceiptRevision_append_only"`,
    );
    await client.query(
      `DELETE FROM "DeliveryRunReceiptRevision" WHERE "tenantId" = $1`,
      [tenantId],
    );
    await client.query(
      `ALTER TABLE "DeliveryRunReceiptRevision" ENABLE TRIGGER "DeliveryRunReceiptRevision_append_only"`,
    );
    /*
     * O PLANO DA CORRIDA (Entregas V3 5.2) tambem aponta para `DeliveryRun`
     * com RESTRICT, e nasce em todo despacho. Nao ha gatilho: um DELETE comum,
     * na mesma transacao, para a limpeza da corrida passar depois.
     */
    await client.query(
      `DELETE FROM "DeliveryRunPlanRevision" WHERE "tenantId" = $1`,
      [tenantId],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}
