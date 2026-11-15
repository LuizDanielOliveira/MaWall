/**
 * GATE DE CONTA NOVA — a prova que faltava.
 *
 * Na madrugada de 15/08/2026 o primeiro tenant verdadeiramente NOVO quebrou em
 * producao com um cliente ao vivo: 500 ao salvar a planta, Caixa e Conta presas
 * em "Dados indisponiveis", conta nascendo sem os objetos do salao. Havia 4200
 * testes verdes. As jornadas rodavam todas sobre o tenant `demo`, cheio de
 * dados, e as provas de dinheiro chamavam o metodo do service em vez da rota
 * HTTP. Nenhuma prova exercitava o caminho de uma conta RECEM-NASCIDA.
 *
 * Este processo fecha essa classe. Ele:
 *
 *  1. cria um banco DESCARTAVEL, aplica as migracoes de producao e semeia o
 *     tenant `demo` — que aqui NAO e o sujeito, e o GABARITO;
 *  2. sobe a API compilada (`dist/main.js`) com ambiente moldado como producao;
 *  3. provisiona um tenant do ZERO pelo caminho REAL — `POST /api/platform/
 *     tenants`, com super-admin autenticado por login + MFA + segundo fator
 *     recente, exatamente como o painel da plataforma faz. Nenhum token e
 *     forjado, nenhum INSERT cru cria a conta;
 *  4. ativa o convite do dono e faz LOGIN como ele (`/auth/account-action/
 *     complete` + `/auth/login`), de modo que tudo o que segue roda com a
 *     autoridade que o provisionamento clonou;
 *  5. compara o KIT INICIAL da conta nova com o gabarito do seed demo, MENOS os
 *     dados de movimento — e afirma cada invariante NOS DOIS lados, para que
 *     ninguem possa enfraquecer o gabarito sem o gate perceber;
 *  6. le as superficies da conta vazia exigindo JSON valido e semantica
 *     honesta, inclusive os nulos legitimos (`/cash-registers/current` e
 *     `/shifts/current` respondem o literal JSON `null`, nunca corpo vazio);
 *  7. executa as MUTACOES principais PELA ROTA HTTP — salvar planta, abrir
 *     turno, abrir caixa, cadastrar cardapio, abrir mesa, lancar item, enviar
 *     para a cozinha, pedir e registrar pagamento;
 *  8. recusa QUALQUER 5xx em qualquer passo.
 *
 * Falha ALTA e com diagnostico: o journal HTTP completo e a cauda do log da API
 * saem no console antes do exit 1.
 */

import { spawn } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import Redis from 'ioredis';
import { Client } from 'pg';

const API_DIRECTORY = fileURLToPath(new URL('../', import.meta.url));
const MAIN_ENTRYPOINT = fileURLToPath(
  new URL('../dist/main.js', import.meta.url),
);
const RBAC_CATALOG_URL = new URL(
  '../dist/auth/rbac-catalog.js',
  import.meta.url,
);
const RBAC_CATALOG_ENTRYPOINT = fileURLToPath(RBAC_CATALOG_URL);
const LOCAL_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'postgres',
]);
const REDIS_LOCAL_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'redis',
]);
const PHASE_TIMEOUT_MS = 60_000;
const COMMAND_TIMEOUT_MS = 300_000;
const PROCESS_LOG_LIMIT = 96 * 1024;
const LABEL = '[fresh-account-gate]';

const runId = randomUUID().replaceAll('-', '');
const disposableDatabase = `mawall_test_newacct_${runId.slice(0, 20)}`;
const databaseSchema = 'public';
const queuePrefix = `mawall-fresh-account-${runId.slice(0, 20)}`;
const browserOrigin = 'http://127.0.0.1:5173';

// Identidade do operador da plataforma: e o dono da conta demo semeada, cujo
// e-mail entra em SUPER_ADMIN_EMAILS. Em producao e exatamente assim que o
// super-admin existe — um usuario real de um tenant real, listado na variavel.
const PLATFORM_ADMIN_EMAIL = 'admin@demo.com';
const PLATFORM_ADMIN_PASSWORD = 'admin123';
const DEMO_TENANT_SLUG = 'demo';

const freshTenantName = `Conta Nova ${runId.slice(0, 8)}`;
const freshOwnerEmail = `dono.${runId.slice(0, 12)}@conta-nova.test`;
// Senha do dono: conta privilegiada exige score zxcvbn >= 3. Frase de palavras
// nao relacionadas, sem parentesco com o e-mail nem com o nome da conta.
const freshOwnerPassword = `bergamota-clarinete-tempestade-marfim-${runId.slice(0, 6)}`;

const baseDatabaseUrl = requiredUrl('TEST_DATABASE_URL', [
  'postgres:',
  'postgresql:',
]);
const redisUrl = requiredUrl('REDIS_URL', ['redis:', 'rediss:']);
assertSafeDatabase(baseDatabaseUrl);
assertSafeRedis(redisUrl);
assertBuildExists();

const adminDatabaseUrl = new URL(baseDatabaseUrl);
adminDatabaseUrl.searchParams.delete('schema');
adminDatabaseUrl.searchParams.delete('options');
const isolatedDatabaseUrl = new URL(adminDatabaseUrl);
isolatedDatabaseUrl.pathname = `/${disposableDatabase}`;
isolatedDatabaseUrl.searchParams.set('schema', databaseSchema);

/** Journal de TODA chamada HTTP: e o diagnostico quando algo reprova. */
const httpJournal = [];
const assertions = [];
let apiBaseUrl = '';
let databaseCreated = false;
let adminClient;
let testClient;
let redisClient;
let apiProcess;
let proofSucceeded = false;

try {
  adminClient = new Client({ connectionString: adminDatabaseUrl.toString() });
  await withTimeout(
    adminClient.connect(),
    PHASE_TIMEOUT_MS,
    'PostgreSQL connection',
  );
  await withTimeout(
    adminClient.query(`CREATE DATABASE "${disposableDatabase}"`),
    PHASE_TIMEOUT_MS,
    'temporary database creation',
  );
  databaseCreated = true;
  console.log(`${LABEL} disposable database ${disposableDatabase} created.`);

  redisClient = new Redis(redisUrl.toString(), {
    connectTimeout: 2_000,
    enableOfflineQueue: false,
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  await withTimeout(
    redisClient.connect(),
    PHASE_TIMEOUT_MS,
    'Redis connection',
  );
  const pong = await withTimeout(
    redisClient.ping(),
    PHASE_TIMEOUT_MS,
    'Redis PING',
  );
  if (pong !== 'PONG') throw new Error(`Redis PING returned ${String(pong)}`);

  const childEnvironment = processEnvironment(isolatedDatabaseUrl, redisUrl);
  await runPnpm(
    ['exec', 'prisma', 'migrate', 'deploy'],
    childEnvironment,
    COMMAND_TIMEOUT_MS,
    'prisma migrate deploy',
  );
  console.log(`${LABEL} production migrations applied.`);

  // O GABARITO. O seed demo e o unico "mundo cheio" que o repositorio versiona;
  // ele nasce ANTES do tenant novo de proposito: a conta nova precisa nascer
  // completa num banco que ja tem vizinho, que e a condicao de producao.
  await runPnpm(
    ['exec', 'tsx', 'prisma/seed.ts', '--execute'],
    { ...childEnvironment, NODE_ENV: 'test' },
    COMMAND_TIMEOUT_MS,
    'demo seed (gabarito)',
  );
  console.log(`${LABEL} demo seed materialised as the reference kit.`);

  testClient = new Client({ connectionString: isolatedDatabaseUrl.toString() });
  await withTimeout(
    testClient.connect(),
    PHASE_TIMEOUT_MS,
    'temporary database connection',
  );

  const [apiPort] = await availablePorts(1);
  apiBaseUrl = `http://127.0.0.1:${apiPort}/api`;
  apiProcess = startApplicationProcess('api', MAIN_ENTRYPOINT, {
    ...childEnvironment,
    PORT: String(apiPort),
  });
  await waitForApiLiveness(apiPort, apiProcess);
  console.log(`${LABEL} API process is live on ${apiBaseUrl}.`);

  // ---------------------------------------------------------------------
  // 1. Super-admin autenticado pelo caminho real: login + MFA + step-up.
  // ---------------------------------------------------------------------
  const platformToken = await authenticatePlatformAdmin();
  console.log(`${LABEL} platform super-admin holds a recent second factor.`);

  // ---------------------------------------------------------------------
  // 2. Provisionamento pela ROTA de producao.
  // ---------------------------------------------------------------------
  const onboardingRunId = randomUUID();
  const provision = await call('POST', '/platform/tenants', {
    token: platformToken,
    idempotencyKey: idempotencyKey('provision'),
    body: {
      name: freshTenantName,
      ownerName: 'Dona da Conta Nova',
      ownerEmail: freshOwnerEmail,
      branchName: 'Matriz',
      onboardingRunId,
    },
    expectStatus: 201,
  });
  const tenantId = provision.json?.id;
  check(
    'provision devolve o tenant novo com identidade completa',
    typeof tenantId === 'string' &&
      tenantId.length > 0 &&
      provision.json?.replayed === false &&
      typeof provision.json?.activation?.actionUrl === 'string',
    () => JSON.stringify(provision.json),
  );
  const inviteToken = inviteTokenFrom(provision.json.activation.actionUrl);
  check(
    'convite do dono viaja com token de uso unico no fragmento',
    typeof inviteToken === 'string' && inviteToken.length >= 48,
    () => `actionUrl=${provision.json.activation.actionUrl}`,
  );
  console.log(
    `${LABEL} tenant ${tenantId} provisioned through the real route.`,
  );

  // ---------------------------------------------------------------------
  // 3. Kit inicial x gabarito do seed demo (menos movimento).
  // ---------------------------------------------------------------------
  const demoBranch = await branchOf(DEMO_TENANT_SLUG);
  const freshBranch = await branchOfTenantId(tenantId);
  const demoKit = await kitCensus(demoBranch);
  const bornKit = await kitCensus(freshBranch);
  assertKitAgainstReference(demoKit, bornKit);
  await assertFactoryRoles(freshBranch.tenantId);
  console.log(`${LABEL} starter kit matches the seeded reference.`);

  // ---------------------------------------------------------------------
  // 4. Dono ativa o convite e entra — autoridade real, sem token forjado.
  // ---------------------------------------------------------------------
  await call('POST', '/auth/account-action/complete', {
    origin: browserOrigin,
    body: { token: inviteToken, password: freshOwnerPassword },
    expectStatus: 201,
  });
  const ownerToken = await loginAccessToken(
    freshOwnerEmail,
    freshOwnerPassword,
  );
  const me = await call('GET', '/users/me', { token: ownerToken });
  check(
    'dono entra na conta nova com o cargo de fabrica',
    Array.isArray(me.json?.roles) && me.json.roles.includes('owner'),
    () => JSON.stringify(me.json?.roles ?? me.json),
  );
  console.log(`${LABEL} owner activated the invite and signed in.`);

  // ---------------------------------------------------------------------
  // 5. Leituras da conta recem-nascida: JSON valido e semantica honesta.
  // ---------------------------------------------------------------------
  const activeMap = await call('GET', '/floor-maps/active', {
    token: ownerToken,
  });
  check(
    'planta ativa responde com o mapa e seus objetos',
    typeof activeMap.json?.id === 'string' &&
      activeMap.json?.isActive === true &&
      Array.isArray(activeMap.json?.objects) &&
      activeMap.json.objects.length > 0,
    () => JSON.stringify(activeMap.json).slice(0, 400),
  );
  const linkedInResponse = activeMap.json.objects.filter(
    (object) => object.type === 'table' && typeof object.tableId === 'string',
  );
  check(
    'toda mesa da planta chega ao cliente VINCULADA ao seu objeto',
    linkedInResponse.length === bornKit.tables,
    () =>
      `objetos-mesa vinculados=${linkedInResponse.length} mesas=${bornKit.tables}`,
  );

  const tables = await call('GET', '/tables', { token: ownerToken });
  check(
    'a conta nova ja tem mesas para abrir',
    Array.isArray(tables.json) && tables.json.length === bornKit.tables,
    () => `mesas=${Array.isArray(tables.json) ? tables.json.length : 'n/a'}`,
  );

  const branchSettings = await call('GET', '/settings/branch', {
    token: ownerToken,
  });
  check(
    'a linha operacional da filial nasce com a conta',
    branchSettings.json &&
      typeof branchSettings.json === 'object' &&
      typeof branchSettings.json.timezone === 'string' &&
      typeof branchSettings.json.currency === 'string',
    () => JSON.stringify(branchSettings.json).slice(0, 300),
  );

  const stations = await call('GET', '/kitchen-stations', {
    token: ownerToken,
  });
  check(
    'estacoes de producao nascem com a conta',
    Array.isArray(stations.json) && stations.json.length >= 2,
    () => JSON.stringify(stations.json).slice(0, 300),
  );

  // O DEFEITO EXATO DA MADRUGADA: 200 com corpo VAZIO travava Caixa e Conta.
  await assertJsonNullLiteral('/cash-registers/current', ownerToken);
  await assertJsonNullLiteral('/shifts/current', ownerToken);

  const openSessions = await call('GET', '/table-sessions/open', {
    token: ownerToken,
  });
  check(
    'salao vazio responde lista vazia, nao erro',
    Array.isArray(openSessions.json) && openSessions.json.length === 0,
    () => JSON.stringify(openSessions.json).slice(0, 300),
  );
  const emptyProducts = await call('GET', '/products', { token: ownerToken });
  check(
    'cardapio vazio responde lista vazia',
    Array.isArray(emptyProducts.json) && emptyProducts.json.length === 0,
    () => JSON.stringify(emptyProducts.json).slice(0, 300),
  );
  const emptyCategories = await call('GET', '/categories', {
    token: ownerToken,
  });
  check(
    'categorias vazias respondem lista vazia',
    Array.isArray(emptyCategories.json) && emptyCategories.json.length === 0,
    () => JSON.stringify(emptyCategories.json).slice(0, 300),
  );
  const emptyTickets = await call('GET', '/kitchen/tickets', {
    token: ownerToken,
  });
  check(
    'cozinha vazia responde lista vazia',
    Array.isArray(emptyTickets.json) && emptyTickets.json.length === 0,
    () => JSON.stringify(emptyTickets.json).slice(0, 300),
  );
  await call('GET', '/cash-registers/pending-bills', { token: ownerToken });
  await call('GET', '/tenants/current', { token: ownerToken });
  console.log(`${LABEL} every read of the empty account is honest JSON.`);

  // ---------------------------------------------------------------------
  // 6. Mutacoes principais, sempre pela ROTA HTTP.
  // ---------------------------------------------------------------------
  const savedLayout = await call(
    'PUT',
    `/floor-maps/${activeMap.json.id}/layout`,
    {
      token: ownerToken,
      idempotencyKey: idempotencyKey('layout'),
      body: {
        expectedVersion: activeMap.json.version,
        data: {
          version: activeMap.json.version + 1,
          theme: 'premium-operational',
        },
        objects: activeMap.json.objects.map((object) => ({
          type: object.type,
          label: object.label ?? undefined,
          tableId: object.tableId ?? undefined,
          x: Number(object.x),
          y: Number(object.y),
          width: Number(object.width),
          height: Number(object.height),
          rotation: Number(object.rotation ?? 0),
          zIndex: Number(object.zIndex ?? 0),
        })),
      },
      expectStatus: 200,
    },
  );
  check(
    'salvar a planta avanca a versao do mapa',
    savedLayout.json?.version === activeMap.json.version + 1,
    () => JSON.stringify(savedLayout.json?.version),
  );
  const afterLayout = await kitCensus(freshBranch);
  check(
    'salvar a planta preserva o vinculo mesa <-> objeto',
    afterLayout.tablesWithoutObject === 0 &&
      afterLayout.linkedTableObjects === bornKit.tables,
    () => JSON.stringify(afterLayout),
  );

  const shift = await call('POST', '/shifts/open', {
    token: ownerToken,
    idempotencyKey: idempotencyKey('shift'),
    body: { name: 'Turno da prova' },
    expectStatus: 201,
  });
  check(
    'turno abre na conta vazia',
    typeof shift.json?.shift?.id === 'string',
    () => JSON.stringify(shift.json).slice(0, 300),
  );
  const currentShift = await call('GET', '/shifts/current', {
    token: ownerToken,
  });
  check(
    'com turno aberto a mesma leitura deixa de ser nula',
    currentShift.json?.shift?.id === shift.json.shift.id,
    () => JSON.stringify(currentShift.json).slice(0, 300),
  );

  const cashRegister = await call('POST', '/cash-registers/open', {
    token: ownerToken,
    idempotencyKey: idempotencyKey('cash'),
    body: { openingAmountCents: 20_000, note: 'Abertura da prova' },
    expectStatus: 201,
  });
  check(
    'caixa abre na conta vazia',
    typeof cashRegister.json?.cashRegister?.id === 'string' &&
      cashRegister.json.cashRegister.status === 'OPEN',
    () => JSON.stringify(cashRegister.json).slice(0, 300),
  );
  const currentRegister = await call('GET', '/cash-registers/current', {
    token: ownerToken,
  });
  check(
    'com caixa aberto a mesma leitura deixa de ser nula',
    currentRegister.json?.cashRegister?.id ===
      cashRegister.json.cashRegister.id,
    () => JSON.stringify(currentRegister.json).slice(0, 300),
  );

  const category = await call('POST', '/categories', {
    token: ownerToken,
    idempotencyKey: idempotencyKey('category'),
    body: { name: 'Pratos da prova' },
    expectStatus: 201,
  });
  const kitchenStation = stations.json.find(
    (station) => station.type === 'KITCHEN',
  );
  const product = await call('POST', '/products', {
    token: ownerToken,
    idempotencyKey: idempotencyKey('product'),
    body: {
      categoryId: category.json.id,
      kitchenStationId: kitchenStation?.id,
      name: 'Prato da prova',
      priceCents: 4_500,
    },
    expectStatus: 201,
  });
  check(
    'cardapio nasce pela rota, com preco em centavos',
    typeof product.json?.id === 'string',
    () => JSON.stringify(product.json).slice(0, 300),
  );

  const firstTable = tables.json[0];
  const session = await call('POST', '/table-sessions/open', {
    token: ownerToken,
    idempotencyKey: idempotencyKey('session'),
    body: { tableId: firstTable.id, partySize: 2 },
    expectStatus: 201,
  });
  check('mesa abre na conta nova', typeof session.json?.id === 'string', () =>
    JSON.stringify(session.json).slice(0, 300),
  );

  const order = await call('POST', '/orders', {
    token: ownerToken,
    idempotencyKey: idempotencyKey('order'),
    body: { tableSessionId: session.json.id },
    expectStatus: 201,
  });
  await call('POST', `/orders/${order.json.id}/items`, {
    token: ownerToken,
    idempotencyKey: idempotencyKey('item'),
    body: { productId: product.json.id, quantity: 2 },
    expectStatus: 201,
  });
  const sent = await call('PATCH', `/orders/${order.json.id}/send`, {
    token: ownerToken,
    idempotencyKey: idempotencyKey('send'),
    body: {},
    expectStatus: 200,
  });
  check(
    'pedido enviado sai de rascunho',
    sent.json?.status === 'IN_PREPARATION',
    () => JSON.stringify(sent.json?.status),
  );
  const tickets = await call('GET', '/kitchen/tickets', { token: ownerToken });
  check(
    'o envio materializa comanda na producao',
    Array.isArray(tickets.json) && tickets.json.length >= 1,
    () => JSON.stringify(tickets.json).slice(0, 300),
  );

  // Producao ate a entrega: sem isso a conta recusa o pedido de pagamento, e a
  // recusa e correta — a jornada da conta nova tem que atravessar a cozinha
  // inteira pela rota, nao pular para o dinheiro.
  for (const ticket of tickets.json) {
    await call('PATCH', `/kitchen/tickets/${ticket.id}/start`, {
      token: ownerToken,
      idempotencyKey: idempotencyKey(`start.${ticket.id.slice(0, 8)}`),
      body: {},
    });
    await call('PATCH', `/kitchen/tickets/${ticket.id}/ready`, {
      token: ownerToken,
      idempotencyKey: idempotencyKey(`ready.${ticket.id.slice(0, 8)}`),
      body: {},
    });
    const delivered = await call(
      'PATCH',
      `/kitchen/tickets/${ticket.id}/deliver`,
      {
        token: ownerToken,
        idempotencyKey: idempotencyKey(`deliver.${ticket.id.slice(0, 8)}`),
        body: {},
      },
    );
    check(
      'comanda percorre producao ate a entrega',
      delivered.json?.status === 'DELIVERED',
      () => JSON.stringify(delivered.json).slice(0, 300),
    );
  }

  const bill = await call('GET', `/table-sessions/${session.json.id}/bill`, {
    token: ownerToken,
  });
  // A conta aberta ja traz a taxa de servico da filial (default de 10%): e o
  // mesmo total que o pedido de pagamento trava logo abaixo.
  const BILL_TOTAL_CENTS = 9_000 + 900;
  check(
    'a conta nasce com o total do que foi lancado',
    typeof bill.json?.id === 'string' &&
      bill.json.subtotalCents === 9_000 &&
      bill.json.serviceFeeCents === 900 &&
      bill.json.totalCents === BILL_TOTAL_CENTS,
    () => JSON.stringify(bill.json).slice(0, 400),
  );
  await call('PATCH', `/bills/${bill.json.id}/request-payment`, {
    token: ownerToken,
    idempotencyKey: idempotencyKey('request-payment'),
    body: {},
    expectStatus: 200,
  });
  const payment = await call('POST', `/bills/${bill.json.id}/payments`, {
    token: ownerToken,
    idempotencyKey: idempotencyKey('payment'),
    body: { method: 'CASH', amountCents: BILL_TOTAL_CENTS },
    expectStatus: 201,
  });
  check(
    'pagamento entra pela rota HTTP e quita a conta',
    payment.status < 300,
    () => JSON.stringify(payment.json).slice(0, 400),
  );
  const paidBill = await call('GET', `/bills/${bill.json.id}`, {
    token: ownerToken,
  });
  check(
    'a conta registra o recebimento',
    Array.isArray(paidBill.json?.payments) &&
      paidBill.json.payments.length === 1 &&
      paidBill.json.paidCents === BILL_TOTAL_CENTS &&
      paidBill.json.status === 'PAID',
    () => JSON.stringify(paidBill.json).slice(0, 400),
  );
  console.log(`${LABEL} every principal mutation answered through HTTP.`);

  // ---------------------------------------------------------------------
  // 7. Nenhum 5xx em nenhum passo.
  // ---------------------------------------------------------------------
  const serverErrors = httpJournal.filter((entry) => entry.status >= 500);
  check(
    'nenhuma resposta 5xx na jornada da conta nova',
    serverErrors.length === 0,
    () =>
      serverErrors
        .map((entry) => `${entry.method} ${entry.path} -> ${entry.status}`)
        .join('; '),
  );

  proofSucceeded = true;
  console.log('');
  console.log(
    `${LABEL} OK - ${assertions.length} invariant(s) held over ${httpJournal.length} HTTP call(s).`,
  );
  console.log(`${LABEL} tenant ${tenantId} was born complete and operable.`);
} catch (error) {
  console.error('');
  console.error(
    `${LABEL} REPROVADO: ${error instanceof Error ? error.message : String(error)}`,
  );
  printHttpJournal();
  printProcessTail(apiProcess);
  process.exitCode = 1;
} finally {
  await terminateProcess(apiProcess);

  if (redisClient) {
    try {
      await withTimeout(
        deleteNamespacedRedisKeys(redisClient, queuePrefix),
        PHASE_TIMEOUT_MS,
        'namespaced Redis cleanup',
      );
    } catch (error) {
      proofSucceeded = false;
      process.exitCode = 1;
      console.error(`${LABEL} Redis cleanup failed: ${message(error)}`);
    } finally {
      redisClient.disconnect();
    }
  }

  if (testClient) {
    try {
      await withTimeout(testClient.end(), 5_000, 'temporary database cleanup');
    } catch (error) {
      proofSucceeded = false;
      process.exitCode = 1;
      console.error(
        `${LABEL} database client cleanup failed: ${message(error)}`,
      );
    }
  }
  if (databaseCreated && adminClient) {
    try {
      if (!/^mawall_test_newacct_[a-f0-9]{20}$/.test(disposableDatabase)) {
        throw new Error('Unsafe temporary database name');
      }
      await withTimeout(
        adminClient.query(
          `DROP DATABASE IF EXISTS "${disposableDatabase}" WITH (FORCE)`,
        ),
        PHASE_TIMEOUT_MS,
        'temporary database drop',
      );
    } catch (error) {
      proofSucceeded = false;
      process.exitCode = 1;
      console.error(`${LABEL} database drop failed: ${message(error)}`);
    }
  }
  if (adminClient) {
    await withTimeout(
      adminClient.end(),
      5_000,
      'PostgreSQL client cleanup',
    ).catch((error) => {
      proofSucceeded = false;
      process.exitCode = 1;
      console.error(`${LABEL} PostgreSQL cleanup failed: ${message(error)}`);
    });
  }

  if (!proofSucceeded) process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// Autenticacao real do super-admin da plataforma
// ---------------------------------------------------------------------------

/**
 * Login + cadastro do segundo fator + segundo login com fator recente. O
 * `StepUpGuard` de `POST /platform/tenants` exige `amr` com `mfa` e
 * `mfaVerifiedAt` fresco: aqui isso vem do proprio servidor, nunca de um token
 * assinado a mao pelo teste.
 *
 * O segundo fator do login final usa um CODIGO DE RECUPERACAO, e nao outro
 * TOTP, porque o TOTP recem-consumido na confirmacao trava a mesma janela de 30
 * segundos — esperar a janela seguinte so tornaria o gate mais lento sem provar
 * nada a mais.
 */
async function authenticatePlatformAdmin() {
  const firstToken = await loginAccessToken(
    PLATFORM_ADMIN_EMAIL,
    PLATFORM_ADMIN_PASSWORD,
  );
  const enrollment = await call('POST', '/auth/mfa/enrollment', {
    token: firstToken,
    body: { currentPassword: PLATFORM_ADMIN_PASSWORD },
    expectStatus: 201,
  });
  const secret = new URL(enrollment.json.otpauthUri).searchParams.get('secret');
  check(
    'cadastro do segundo fator devolve o segredo de provisionamento',
    typeof secret === 'string' && secret.length >= 16,
    () => String(enrollment.json?.otpauthUri),
  );
  const confirmed = await call('POST', '/auth/mfa/enrollment/confirm', {
    token: firstToken,
    body: { code: totpCode(secret) },
    expectStatus: 201,
  });
  const recoveryCodes = confirmed.json?.recoveryCodes;
  check(
    'confirmacao do segundo fator devolve codigos de recuperacao',
    Array.isArray(recoveryCodes) && recoveryCodes.length > 0,
    () => JSON.stringify(confirmed.json).slice(0, 200),
  );

  const challenge = await call('POST', '/auth/login', {
    origin: browserOrigin,
    body: { email: PLATFORM_ADMIN_EMAIL, password: PLATFORM_ADMIN_PASSWORD },
    expectStatus: 201,
  });
  check(
    'com segundo fator ativo o login passa a exigir o desafio',
    challenge.json?.mfaRequired === true &&
      typeof challenge.json?.challengeToken === 'string',
    () => JSON.stringify(challenge.json).slice(0, 200),
  );
  const completed = await call('POST', '/auth/mfa/login/complete', {
    origin: browserOrigin,
    body: {
      challengeToken: challenge.json.challengeToken,
      type: 'recovery',
      code: recoveryCodes[0],
    },
    expectStatus: 201,
  });
  const token = accessTokenFromSetCookie(completed.setCookie);
  check(
    'a sessao elevada volta com token de acesso',
    typeof token === 'string' && token.split('.').length === 3,
    () => JSON.stringify(completed.setCookie),
  );
  return token;
}

async function loginAccessToken(email, password) {
  const response = await call('POST', '/auth/login', {
    origin: browserOrigin,
    body: { email, password },
    expectStatus: 201,
  });
  check(
    `login de ${email} devolve sessao direta`,
    response.json?.mfaRequired === false,
    () => JSON.stringify(response.json).slice(0, 200),
  );
  const token = accessTokenFromSetCookie(response.setCookie);
  check(
    `login de ${email} instala cookie de acesso`,
    typeof token === 'string' && token.split('.').length === 3,
    () => JSON.stringify(response.setCookie),
  );
  return token;
}

function accessTokenFromSetCookie(setCookie) {
  for (const cookie of setCookie ?? []) {
    const match = /(?:^|;\s*)access_token=([^;]+)/.exec(cookie);
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

function inviteTokenFrom(actionUrl) {
  const url = new URL(actionUrl);
  return new URLSearchParams(url.hash.replace(/^#/, '')).get('token');
}

/** TOTP RFC 6238 no default do otplib do servidor: SHA-1, 6 digitos, 30s. */
function totpCode(base32Secret, at = Date.now()) {
  const key = decodeBase32(base32Secret);
  const counter = Math.floor(at / 1000 / 30);
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buffer.writeUInt32BE(counter >>> 0, 4);
  const digest = createHmac('sha1', key).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

function decodeBase32(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const normalized = value.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let accumulator = 0;
  const bytes = [];
  for (const character of normalized) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error(`Invalid base32 character ${character}`);
    accumulator = (accumulator << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((accumulator >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

// ---------------------------------------------------------------------------
// Kit inicial: censo e comparacao com o gabarito
// ---------------------------------------------------------------------------

async function branchOf(tenantSlug) {
  const result = await testClient.query(
    `SELECT b."id", b."tenantId"
       FROM "${databaseSchema}"."Branch" b
       JOIN "${databaseSchema}"."Tenant" t ON t."id" = b."tenantId"
      WHERE t."slug" = $1
      ORDER BY b."createdAt" ASC
      LIMIT 1`,
    [tenantSlug],
  );
  const branch = result.rows[0];
  if (!branch)
    throw new Error(`Reference branch for tenant ${tenantSlug} is missing`);
  return { branchId: branch.id, tenantId: branch.tenantId };
}

async function branchOfTenantId(tenantId) {
  const result = await testClient.query(
    `SELECT "id", "tenantId" FROM "${databaseSchema}"."Branch"
      WHERE "tenantId" = $1 ORDER BY "createdAt" ASC LIMIT 1`,
    [tenantId],
  );
  const branch = result.rows[0];
  if (!branch) throw new Error(`Provisioned tenant ${tenantId} has no branch`);
  return { branchId: branch.id, tenantId: branch.tenantId };
}

/**
 * Censo do KIT — e somente do kit. Pedido, conta, caixa, estoque e demais
 * dados de MOVIMENTO ficam de fora de proposito: o gabarito e "como a filial
 * nasce montada", nao "quanto o demo ja vendeu".
 */
async function kitCensus({ tenantId, branchId }) {
  const scalar = async (sql, params = [branchId]) => {
    const result = await testClient.query(sql, params);
    return Number(result.rows[0]?.value ?? 0);
  };
  const activeFloorMaps = await scalar(
    `SELECT count(*)::int AS value FROM "${databaseSchema}"."FloorMap"
      WHERE "branchId" = $1 AND "isActive" = true`,
  );
  const floorAreas = await scalar(
    `SELECT count(*)::int AS value FROM "${databaseSchema}"."FloorArea" WHERE "branchId" = $1`,
  );
  const tables = await scalar(
    `SELECT count(*)::int AS value FROM "${databaseSchema}"."RestaurantTable" WHERE "branchId" = $1`,
  );
  const tablesWithoutObject = await scalar(
    `SELECT count(*)::int AS value
       FROM "${databaseSchema}"."RestaurantTable" t
      WHERE t."branchId" = $1
        AND NOT EXISTS (
          SELECT 1 FROM "${databaseSchema}"."FloorObject" o
           WHERE o."tableId" = t."id" AND o."branchId" = t."branchId"
        )`,
  );
  const linkedTableObjects = await scalar(
    `SELECT count(*)::int AS value FROM "${databaseSchema}"."FloorObject"
      WHERE "branchId" = $1 AND "type" = 'table' AND "tableId" IS NOT NULL`,
  );
  const unlinkedTableObjects = await scalar(
    `SELECT count(*)::int AS value FROM "${databaseSchema}"."FloorObject"
      WHERE "branchId" = $1 AND "type" = 'table' AND "tableId" IS NULL`,
  );
  const objectsOutsideActiveMap = await scalar(
    `SELECT count(*)::int AS value FROM "${databaseSchema}"."FloorObject" o
      WHERE o."branchId" = $1
        AND NOT EXISTS (
          SELECT 1 FROM "${databaseSchema}"."FloorMap" m
           WHERE m."id" = o."floorMapId" AND m."isActive" = true
        )`,
  );
  const branchSettings = await scalar(
    `SELECT count(*)::int AS value FROM "${databaseSchema}"."BranchSettings" WHERE "branchId" = $1`,
  );
  const fixedTypes = (
    await testClient.query(
      `SELECT DISTINCT "type" FROM "${databaseSchema}"."FloorObject"
        WHERE "branchId" = $1 AND "tableId" IS NULL ORDER BY "type"`,
      [branchId],
    )
  ).rows.map((row) => String(row.type));
  const stationTypes = (
    await testClient.query(
      `SELECT DISTINCT "type" FROM "${databaseSchema}"."KitchenStation"
        WHERE "branchId" = $1 ORDER BY "type"`,
      [branchId],
    )
  ).rows.map((row) => String(row.type));
  const roleKeys = (
    await testClient.query(
      `SELECT "key" FROM "${databaseSchema}"."Role" WHERE "tenantId" = $1 ORDER BY "key"`,
      [tenantId],
    )
  ).rows.map((row) => String(row.key));
  const branchConfiguration = (
    await testClient.query(
      `SELECT "timezone", "currency" FROM "${databaseSchema}"."Branch" WHERE "id" = $1`,
      [branchId],
    )
  ).rows[0];

  return {
    tenantId,
    branchId,
    activeFloorMaps,
    floorAreas,
    tables,
    tablesWithoutObject,
    linkedTableObjects,
    unlinkedTableObjects,
    objectsOutsideActiveMap,
    branchSettings,
    fixedTypes,
    stationTypes,
    roleKeys,
    branchConfiguration,
  };
}

/**
 * Cada invariante e afirmada NOS DOIS lados quando o gabarito a estabelece.
 * Assim ninguem enfraquece a referencia sem o gate reprovar — um gabarito que
 * deixa de provar algo e um gabarito que parou de valer.
 *
 * `branchSettings` e a unica excecao declarada: o seed demo NAO cria a linha
 * (ela nascia sob demanda quando alguem abria uma tela), e foi exatamente por
 * isso que os verificadores de onboarding cobravam um pre-requisito inexistente
 * na conta nova. Aqui a conta provisionada precisa ser ESTRITAMENTE melhor que
 * o gabarito.
 */
function assertKitAgainstReference(reference, born) {
  const invariants = [
    {
      name: 'exatamente uma planta ativa por filial',
      value: (kit) => kit.activeFloorMaps,
      expected: 1,
      alsoInReference: true,
    },
    {
      name: 'pelo menos uma area no salao',
      value: (kit) => kit.floorAreas >= 1,
      expected: true,
      alsoInReference: true,
    },
    {
      name: 'a filial nasce com mesas',
      value: (kit) => kit.tables >= 1,
      expected: true,
      alsoInReference: true,
    },
    {
      name: 'NENHUMA mesa sem objeto de planta vinculado',
      value: (kit) => kit.tablesWithoutObject,
      expected: 0,
      alsoInReference: true,
    },
    {
      name: 'todo objeto do tipo mesa aponta para uma mesa real',
      value: (kit) => kit.unlinkedTableObjects,
      expected: 0,
      alsoInReference: true,
    },
    {
      name: 'objetos-mesa cobrem todas as mesas',
      value: (kit) => kit.linkedTableObjects === kit.tables,
      expected: true,
      alsoInReference: true,
    },
    {
      name: 'nenhum objeto orfao fora da planta ativa',
      value: (kit) => kit.objectsOutsideActiveMap,
      expected: 0,
      alsoInReference: true,
    },
    {
      name: 'pecas fixas do salao presentes (bar, cozinha, entrada)',
      value: (kit) =>
        ['bar', 'kitchen', 'entrance'].every((type) =>
          kit.fixedTypes.includes(type),
        ),
      expected: true,
      alsoInReference: true,
    },
    {
      name: 'estacoes de cozinha e bar presentes',
      value: (kit) =>
        ['KITCHEN', 'BAR'].every((type) => kit.stationTypes.includes(type)),
      expected: true,
      alsoInReference: true,
    },
    {
      name: 'filial com fuso e moeda configurados',
      value: (kit) =>
        Boolean(kit.branchConfiguration?.timezone) &&
        Boolean(kit.branchConfiguration?.currency),
      expected: true,
      alsoInReference: true,
    },
    {
      name:
        'linha operacional (BranchSettings) criada no provisionamento ' +
        '(o gabarito demo NAO a cria: aqui a conta nova e estritamente melhor)',
      value: (kit) => kit.branchSettings,
      expected: 1,
      alsoInReference: false,
    },
  ];

  const failures = [];
  for (const invariant of invariants) {
    if (invariant.alsoInReference) {
      const referenceValue = invariant.value(reference);
      if (referenceValue !== invariant.expected) {
        failures.push(
          `GABARITO deixou de provar "${invariant.name}": esperado ${JSON.stringify(
            invariant.expected,
          )}, seed demo tem ${JSON.stringify(referenceValue)}`,
        );
        continue;
      }
    }
    const bornValue = invariant.value(born);
    if (bornValue !== invariant.expected) {
      failures.push(
        `CONTA NOVA falha "${invariant.name}": esperado ${JSON.stringify(
          invariant.expected,
        )}, obtido ${JSON.stringify(bornValue)}`,
      );
    }
  }

  check(
    'kit inicial da conta nova bate com o gabarito do seed demo (sem movimento)',
    failures.length === 0,
    () =>
      `${failures.join(' | ')}\n  gabarito=${JSON.stringify(reference)}\n  conta-nova=${JSON.stringify(born)}`,
  );
}

/** Os cargos da conta nova sao os de FABRICA versionados, nao os do vizinho. */
async function assertFactoryRoles(tenantId) {
  const { SEED_ROLES } = await import(RBAC_CATALOG_URL.href);
  const expected = [...SEED_ROLES.map((role) => role.key)].sort();
  const actual = (
    await testClient.query(
      `SELECT "key" FROM "${databaseSchema}"."Role"
        WHERE "tenantId" = $1 AND "isSystem" = true ORDER BY "key"`,
      [tenantId],
    )
  ).rows.map((row) => String(row.key));
  check(
    'a conta nova recebe exatamente os cargos de fabrica versionados',
    JSON.stringify(actual) === JSON.stringify(expected),
    () =>
      `esperado=${JSON.stringify(expected)} obtido=${JSON.stringify(actual)}`,
  );
  const ownerPermissions = Number(
    (
      await testClient.query(
        `SELECT count(*)::int AS value
           FROM "${databaseSchema}"."RolePermission" rp
           JOIN "${databaseSchema}"."Role" r ON r."id" = rp."roleId"
          WHERE r."tenantId" = $1 AND r."key" = 'owner'`,
        [tenantId],
      )
    ).rows[0]?.value ?? 0,
  );
  const expectedOwner = SEED_ROLES.find((role) => role.key === 'owner');
  check(
    'o cargo de dono nasce com o catalogo completo de permissoes',
    ownerPermissions === expectedOwner.permissions.length,
    () =>
      `esperado=${expectedOwner.permissions.length} obtido=${ownerPermissions}`,
  );
}

/**
 * O 200 de corpo VAZIO era indistinguivel de resposta truncada, e o cliente
 * web (fail-closed por contrato) degradava a tela inteira. Aqui a exigencia e
 * literal: content-type JSON e o corpo `null`, exatamente.
 */
async function assertJsonNullLiteral(path, token) {
  const response = await call('GET', path, { token });
  check(
    `${path} responde o literal JSON null (nunca corpo vazio)`,
    response.text === 'null' &&
      response.json === null &&
      /application\/json/i.test(response.contentType ?? ''),
    () =>
      `status=${response.status} content-type=${response.contentType} corpo=${JSON.stringify(
        response.text,
      )}`,
  );
}

// ---------------------------------------------------------------------------
// Infra: HTTP, processo, banco
// ---------------------------------------------------------------------------

async function call(method, path, options = {}) {
  const headers = { accept: 'application/json' };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.origin) headers.origin = options.origin;
  if (options.idempotencyKey)
    headers['idempotency-key'] = options.idempotencyKey;
  if (options.body !== undefined) headers['content-type'] = 'application/json';

  const startedAt = Date.now();
  let response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method,
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    httpJournal.push({
      method,
      path,
      status: 0,
      ms: Date.now() - startedAt,
      body: message(error),
    });
    throw new Error(`${method} ${path} nao completou: ${message(error)}`);
  }

  const text = await response.text();
  let json;
  let parseError = null;
  try {
    json = text.length === 0 ? undefined : JSON.parse(text);
  } catch (error) {
    parseError = message(error);
  }
  const entry = {
    method,
    path,
    status: response.status,
    ms: Date.now() - startedAt,
    body: text.slice(0, 600),
  };
  httpJournal.push(entry);

  const expected = options.expectStatus ?? 200;
  if (response.status !== expected) {
    throw new Error(
      `${method} ${path} respondeu ${response.status} (esperado ${expected}): ${text.slice(0, 600)}`,
    );
  }
  if (parseError) {
    throw new Error(
      `${method} ${path} respondeu ${response.status} com corpo que nao e JSON (${parseError}): ${JSON.stringify(text.slice(0, 200))}`,
    );
  }
  if (text.length === 0) {
    throw new Error(
      `${method} ${path} respondeu ${response.status} com CORPO VAZIO — o cliente web fail-closed le isso como resposta truncada.`,
    );
  }

  return {
    status: response.status,
    text,
    json,
    contentType: response.headers.get('content-type'),
    setCookie: response.headers.getSetCookie?.() ?? [],
  };
}

function check(name, condition, detail) {
  assertions.push(name);
  if (condition === true) return;
  const extra = typeof detail === 'function' ? detail() : detail;
  throw new Error(`${name}\n  -> ${extra ?? 'condicao falsa'}`);
}

function idempotencyKey(scope) {
  return `fresh-account.${scope}.${runId.slice(0, 16)}`;
}

async function waitForApiLiveness(port, state) {
  let lastFailure = 'unreachable';
  await withTimeout(
    (async () => {
      for (;;) {
        assertProcessRunning(state);
        try {
          const response = await fetch(
            `http://127.0.0.1:${port}/api/health/live`,
            {
              signal: AbortSignal.timeout(1_000),
            },
          );
          if (response.ok) {
            const status = await response.json();
            if (status.status === 'ok') return status;
            lastFailure = JSON.stringify(status);
          } else {
            lastFailure = `HTTP ${response.status}`;
          }
        } catch (error) {
          lastFailure = message(error);
        }
        await delay(150);
      }
    })(),
    PHASE_TIMEOUT_MS,
    () => `API liveness (last failure: ${lastFailure})`,
  );
}

function requiredUrl(name, allowedProtocols) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a valid URL`);
  }
  if (!allowedProtocols.includes(url.protocol)) {
    throw new Error(`${name} must use ${allowedProtocols.join(' or ')}`);
  }
  return url;
}

function assertSafeDatabase(url) {
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) throw new Error('TEST_DATABASE_URL must name a database');
  const local = LOCAL_HOSTS.has(url.hostname.toLowerCase());
  const namedTestDatabase = /(^|[_-])test($|[_-])/i.test(database);
  if (!local && !namedTestDatabase) {
    throw new Error(
      'Remote TEST_DATABASE_URL must point to a database whose name contains test',
    );
  }
}

function assertSafeRedis(url) {
  if (!REDIS_LOCAL_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error(
      'REDIS_URL must point to localhost or the CI redis service for this destructive proof',
    );
  }
  if (!/^mawall-fresh-account-[a-f0-9]{20}$/.test(queuePrefix)) {
    throw new Error('Unsafe Redis queue prefix');
  }
}

function assertBuildExists() {
  for (const entrypoint of [MAIN_ENTRYPOINT, RBAC_CATALOG_ENTRYPOINT]) {
    if (!existsSync(entrypoint)) {
      throw new Error(
        `Missing ${entrypoint}. Run pnpm --filter api build before the fresh-account gate.`,
      );
    }
  }
}

/**
 * Ambiente moldado como producao. Todo ciclo de fundo fica DESLIGADO: esta
 * prova e sobre o caminho sincrono que o operador percorre, e um scheduler
 * disparando no meio so traria ruido. O prefixo BullMQ e proprio do run para
 * que a limpeza no fim nunca toque a chave de ninguem.
 */
function processEnvironment(databaseUrl, redis) {
  return {
    ...process.env,
    NODE_ENV: 'production',
    LISTEN_HOST: '127.0.0.1',
    TENANT_GUARD_MODE: 'enforce',
    DATABASE_URL: databaseUrl.toString(),
    DATABASE_POOL_SIZE: '8',
    REDIS_URL: redis.toString(),
    REDIS_HOST: redis.hostname,
    REDIS_PORT: redis.port || '6379',
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'api',
    FLEET_PROCESS_ROLE: 'api',
    BACKGROUND_JOBS_TOPOLOGY: 'lanes',
    BACKGROUND_JOBS_WORKER_LANES: '',
    BACKGROUND_JOBS_DRAIN_LEGACY: 'false',
    BACKGROUND_JOBS_QUEUE_PREFIX: queuePrefix,
    BACKGROUND_JOBS_ATTEMPTS: '1',
    PROJECTIONS_SCHEDULER_ENABLED: 'false',
    DEADLINE_MONITOR_ENABLED: 'false',
    PUBLIC_ORDER_EXPIRY_ENABLED: 'false',
    REALTIME_REDIS_ADAPTER_ENABLED: 'true',
    REALTIME_REDIS_EMITTER_ENABLED: 'true',
    OUTBOX_RELAY_ENABLED: 'false',
    WEBHOOKS_ENABLED: 'false',
    INTEGRATION_SYNC_ENABLED: 'false',
    ALERTS_ENGINE_ENABLED: 'false',
    LOAD_MONITOR_ENABLED: 'false',
    PATTERN_MONITOR_ENABLED: 'false',
    OUTCOME_MONITOR_ENABLED: 'false',
    CONSOLIDATION_MONITOR_ENABLED: 'false',
    INITIATIVE_MONITOR_ENABLED: 'false',
    INITIATIVE_ROLLOUT_ENABLED: 'false',
    READY_OVERDUE_SCAN_ENABLED: 'false',
    KAFKA_ENABLED: 'false',
    AI_MODE: 'off',
    AUTOPILOT_ENABLED: 'false',
    OTEL_ENABLED: 'false',
    HTTP_ACCESS_LOG_ENABLED: 'false',
    METRICS_ENABLED: 'false',
    // Ephemeral keys belong only to this disposable run, never the checkout.
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    MFA_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    PUBLIC_STORE_TOKEN_SECRET: randomBytes(32).toString('hex'),
    TRUST_PROXY: '127.0.0.1/32',
    CORS_ORIGIN: browserOrigin,
    FRONTEND_URL: browserOrigin,
    ANTHROPIC_API_KEY: '',
    MAPBOX_TOKEN: '',
    // A conta demo semeada e o operador da plataforma, como em producao.
    SUPER_ADMIN_EMAILS: PLATFORM_ADMIN_EMAIL,
  };
}

async function runPnpm(args, environment, timeoutMs, label) {
  const packageManagerEntrypoint = process.env.npm_execpath;
  if (!packageManagerEntrypoint) {
    throw new Error('Start the gate through pnpm so npm_execpath is available');
  }
  const javascriptEntrypoint = /\.(?:c?js|mjs)$/i.test(
    packageManagerEntrypoint,
  );
  const command = javascriptEntrypoint
    ? process.execPath
    : packageManagerEntrypoint;
  const commandArgs = javascriptEntrypoint
    ? [packageManagerEntrypoint, ...args]
    : args;
  const state = captureProcess(
    label,
    spawn(command, commandArgs, {
      cwd: API_DIRECTORY,
      env: environment,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );
  try {
    await withTimeout(waitForExit(state, true), timeoutMs, label);
  } catch (error) {
    await terminateProcess(state);
    throw error;
  }
}

function startApplicationProcess(
  label,
  entrypoint,
  environment,
  arguments_ = [],
) {
  return captureProcess(
    label,
    spawn(process.execPath, [entrypoint, ...arguments_], {
      cwd: API_DIRECTORY,
      env: environment,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );
}

function captureProcess(label, child) {
  const state = { label, child, stdout: '', stderr: '' };
  child.stdout?.on('data', (chunk) => {
    state.stdout = appendLog(state.stdout, chunk);
  });
  child.stderr?.on('data', (chunk) => {
    state.stderr = appendLog(state.stderr, chunk);
  });
  return state;
}

function appendLog(current, chunk) {
  const next = current + chunk.toString('utf8');
  return next.length > PROCESS_LOG_LIMIT
    ? next.slice(next.length - PROCESS_LOG_LIMIT)
    : next;
}

function assertProcessRunning(state) {
  if (state.child.exitCode !== null || state.child.signalCode !== null) {
    throw new Error(
      `${state.label} exited before completing the gate (${state.child.exitCode ?? state.child.signalCode})`,
    );
  }
}

function waitForExit(state, requireSuccess = false) {
  if (state.child.exitCode !== null || state.child.signalCode !== null) {
    return Promise.resolve(processExitResult(state, requireSuccess));
  }
  return new Promise((resolve, reject) => {
    state.child.once('error', reject);
    state.child.once('exit', () => {
      try {
        resolve(processExitResult(state, requireSuccess));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function processExitResult(state, requireSuccess) {
  if (requireSuccess && state.child.exitCode !== 0) {
    throw new Error(
      `${state.label} failed with exit ${String(state.child.exitCode)}\n${state.stderr || state.stdout}`,
    );
  }
  return state.child.exitCode;
}

async function terminateProcess(state) {
  if (
    !state ||
    state.child.exitCode !== null ||
    state.child.signalCode !== null
  ) {
    return;
  }
  state.child.kill('SIGTERM');
  try {
    await withTimeout(
      waitForExit(state),
      5_000,
      `${state.label} graceful shutdown`,
    );
  } catch {
    state.child.kill('SIGKILL');
    await withTimeout(
      waitForExit(state),
      5_000,
      `${state.label} forced shutdown`,
    ).catch(() => undefined);
  }
}

async function deleteNamespacedRedisKeys(client, prefix) {
  if (!/^mawall-fresh-account-[a-f0-9]{20}$/.test(prefix)) {
    throw new Error(`Refusing Redis cleanup for unsafe prefix ${prefix}`);
  }
  let cursor = '0';
  let deleted = 0;
  do {
    const [nextCursor, keys] = await client.scan(
      cursor,
      'MATCH',
      `${prefix}:*`,
      'COUNT',
      200,
    );
    cursor = nextCursor;
    if (keys.length > 0) deleted += await client.unlink(...keys);
  } while (cursor !== '0');
  const leftovers = await client.keys(`${prefix}:*`);
  if (leftovers.length > 0) {
    throw new Error(
      `Redis namespace still contains ${leftovers.length} key(s)`,
    );
  }
  console.log(`${LABEL} removed ${deleted} namespaced Redis key(s).`);
}

async function availablePorts(count) {
  const servers = [];
  try {
    for (let index = 0; index < count; index += 1) {
      const server = createServer();
      servers.push(server);
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
    }
    const ports = servers.map((server) => {
      const address = server.address();
      return typeof address === 'object' && address ? address.port : null;
    });
    if (ports.some((port) => !port) || new Set(ports).size !== count) {
      throw new Error('Unable to allocate unique gate ports');
    }
    return ports;
  } finally {
    await Promise.all(
      servers.map(
        (server) => new Promise((resolve) => server.close(() => resolve())),
      ),
    );
  }
}

function withTimeout(promise, timeoutMs, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const description = typeof label === 'function' ? label() : label;
        reject(new Error(`${description} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}

function printHttpJournal() {
  if (httpJournal.length === 0) return;
  console.error(`${LABEL} journal HTTP (${httpJournal.length} chamada(s)):`);
  for (const entry of httpJournal.slice(-30)) {
    console.error(
      `  ${String(entry.status).padStart(3)} ${entry.method.padEnd(5)} ${entry.path} (${entry.ms}ms)` +
        (entry.status >= 400 || entry.status === 0
          ? `\n      ${entry.body}`
          : ''),
    );
  }
}

/**
 * A cauda do log da API, com as linhas que EXPLICAM primeiro. O log estruturado
 * dessa aplicacao e dominado por eventos de escopo de tenant; despejar os
 * ultimos 10KB crus enterra a excecao que interessa sob centenas deles.
 */
function printProcessTail(state) {
  if (!state) return;
  const lines = [state.stdout, state.stderr]
    .filter(Boolean)
    .join('\n')
    .split(/\r?\n/)
    .filter(
      (line) =>
        line.trim().length > 0 &&
        // Ruido estrutural de toda requisicao: enterra a excecao que importa.
        !line.includes('"event":"system_scope_entered"') &&
        !line.includes('"event":"application.message"'),
    );
  if (lines.length === 0) return;
  const interesting = lines.filter((line) =>
    /"level":"(?:error|warn|fatal)"|Error|error\b|exception|UnhandledPromise/i.test(
      line,
    ),
  );
  if (interesting.length > 0) {
    console.error(`${LABEL} [${state.label} error lines]`);
    for (const line of interesting.slice(-12)) {
      console.error(`  ${line.slice(0, 1_200)}`);
    }
  }
  console.error(`${LABEL} [${state.label} last lines]`);
  for (const line of lines.slice(-8)) {
    console.error(`  ${line.slice(0, 600)}`);
  }
}

function message(error) {
  return error instanceof Error ? error.message : String(error);
}
