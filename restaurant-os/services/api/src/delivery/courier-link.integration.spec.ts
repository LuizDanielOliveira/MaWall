import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CourierLinkGuard, type CourierRunRequest } from './courier-link.guard';
import {
  CourierLinkService,
  type CourierPortalView,
} from './courier-link.service';
import {
  COURIER_LINK_TTL_MS,
  COURIER_RETURN_GRACE_MS,
  courierLinkPath,
  hashRunToken,
} from './courier-run';
import { DeliveryService } from './delivery.service';

jest.setTimeout(60_000);

const ORIGIN = 'https://pedir.mawall.test';
/** O contexto de tenant do harness, partilhado com o guard construido a mao. */
let guardContext: TenantContextService;
const SEGREDO = 'segredo-de-teste-do-link-do-entregador';
/** O fuso da FILIAL do fixture. Ver o comentario em `seedRun`. */
const FUSO_DA_FILIAL = 'America/Manaus';
/** A volta medida no despacho da ULTIMA parada: 10 minutos. */
const VOLTA_SEC = 600;
const TOTAL_CENTS = 5_080;
/*
 * OS DOIS NUMEROS DO DINHEIRO NA PORTA, com o nome de cada um em voz alta.
 *
 * `cashTenderedCents` e a NOTA que o cliente vai entregar; `cashChangeCents` e
 * o troco a devolver. Confundir os dois foi um defeito real: o Portal le
 * `changeForCents` como a NOTA (`strings.ts`, `model.test.ts`) e so imprime a
 * linha quando ela supera o total — mandando o troco (R$ 19,20) numa conta de
 * R$ 50,80 a linha sumia, e o motoboy chegava na porta sem saber que precisava
 * de troco para setenta. Uma constante chamada `TROCO_PARA` guardando o troco
 * DEVOLVIDO era metade dessa confusao morando no proprio teste.
 */
const TROCO_DEVOLVIDO = 1_920;
const NOTA_DO_CLIENTE = TOTAL_CENTS + TROCO_DEVOLVIDO;

/**
 * O PORTAL DO ENTREGADOR CONTRA O POSTGRES DE VERDADE.
 *
 * Os dubles de unidade provam a forma; o que so o banco prova e a FRONTEIRA:
 * que o token vive so como hash, que o mesmo link volta no reenvio, que os
 * relatos sao first-write-wins na coluna certa e NUNCA tocam a baixa nem o
 * retorno do operador, que a entrega de outro entregador da mesma filial e o
 * mesmo 404 da inexistente, e que a Central le o relato e o atraso pelo
 * relogio do servidor.
 */
describe('o link do entregador (integracao)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  guardContext = harness.tenantContext;
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Courier link tenant',
        slug: `courier-link-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    // O recibo da corrida (Entregas V3 6.1) e so de acrescimo e RESTRICT para
    // a corrida: sai antes dela, pelo atalho que so existe no banco descartavel.
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      // Depois das paradas e antes do entregador: as duas chaves da corrida
      // sao RESTRICT (uma corrida e historico de dinheiro e de presenca).
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  // =======================================================================
  // O PAINEL: mandar, ver, revogar
  // =======================================================================

  ti(
    'manda o link: so o hash no banco, o mesmo link no reenvio, a mensagem sem PII',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links, audit } = buildServices(prisma);

      const first = await links.issue(actor(fixture), fixture.courierId);

      // O href e a origem publica + /pedir/e/<token>; a mensagem termina nele.
      const token = first.href.slice(`${ORIGIN}${courierLinkPath('')}`.length);
      expect(first.href).toBe(`${ORIGIN}${courierLinkPath(token)}`);
      expect(first.message.split('\n').at(-1)).toBe(first.href);
      expect(first.message).toContain('Cantina Integrada');
      expect(first.message).toContain(`1. ${fixture.codes[0]} · Centro`);
      expect(first.message).toContain(`2. ${fixture.codes[1]} · Jardim`);
      // Sem preco e sem nome de cliente: a mensagem circula fora do sistema.
      expect(first.message).not.toContain('Cliente');
      expect(first.message).not.toContain('50,80');
      expect(first.message).not.toContain('5080');
      expect(first.sentCount).toBe(1);
      expect(first.sentVia).toBe('WA_ME');

      // So o hash no banco, com prazo de 30 dias.
      const rows = await prisma.courierRunToken.findMany({
        where: { tenantId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].tokenHash).toBe(hashRunToken(token));
      expect(JSON.stringify(rows)).not.toContain(token);
      expect(rows[0].sentCount).toBe(1);
      expect(rows[0].sentVia).toBe('WA_ME');
      expect(rows[0].expiresAt.getTime() - rows[0].sentAt!.getTime()).toBe(
        COURIER_LINK_TTL_MS,
      );

      // O reenvio devolve o MESMO link, renova o prazo e conta o envio.
      const later = new Date(Date.now() + 60_000);
      const second = await links.issue(
        actor(fixture),
        fixture.courierId,
        'WA_ME',
        later,
      );
      expect(second.href).toBe(first.href);
      expect(second.sentCount).toBe(2);
      const renewed = await prisma.courierRunToken.findMany({
        where: { tenantId },
      });
      expect(renewed).toHaveLength(1);
      expect(renewed[0].sentCount).toBe(2);
      expect(renewed[0].expiresAt.getTime()).toBe(
        later.getTime() + COURIER_LINK_TTL_MS,
      );

      // A trilha registra o envio SEM o token nem a mensagem.
      const trilha = audit.create.mock.calls.map((call) => call[0]);
      expect(trilha.map((entry) => entry.action)).toEqual([
        'courier.link.sent',
        'courier.link.sent',
      ]);
      expect(JSON.stringify(trilha)).not.toContain(token);

      const status = await links.status(actor(fixture), fixture.courierId);
      expect(status).toMatchObject({
        active: true,
        sentCount: 2,
        sentVia: 'WA_ME',
      });
      expect(JSON.stringify(status)).not.toContain(token);
    },
  );

  ti('revogar mata o link, e o proximo envio e OUTRO token', async () => {
    const fixture = await seedRun(prisma, tenantId);
    const { links } = buildServices(prisma);
    const first = await links.issue(actor(fixture), fixture.courierId);

    const revoked = await links.revoke(actor(fixture), fixture.courierId);
    expect(revoked).toEqual({ ok: true, revoked: 1 });
    expect(await links.status(actor(fixture), fixture.courierId)).toMatchObject(
      { active: false, sentCount: 0, lastSeenAt: null },
    );

    const guard = buildGuard(prisma);
    await expect(resolve(guard, tokenOf(first.href))).rejects.toThrow(
      'Link não encontrado',
    );

    const again = await links.issue(actor(fixture), fixture.courierId);
    expect(again.href).not.toBe(first.href);
    expect(again.sentCount).toBe(1);
  });

  ti(
    'entregador de OUTRA filial e 404, e desativado nao recebe link',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links } = buildServices(prisma);
      await expect(
        links.issue(
          { ...actor(fixture), branchId: randomUUID() },
          fixture.courierId,
        ),
      ).rejects.toThrow('Entregador não encontrado');

      await prisma.courier.updateMany({
        where: { id: fixture.courierId, tenantId },
        data: { isActive: false },
      });
      await expect(
        links.issue(actor(fixture), fixture.courierId),
      ).rejects.toThrow(/desativado/);
    },
  );

  // =======================================================================
  // O PORTAL: o guard e a vista
  // =======================================================================

  ti(
    'o guard resolve o token do CAMINHO e vincula a corrida; vencido e 404',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const guard = buildGuard(prisma);

      const run = await resolve(guard, tokenOf(issued.href));
      expect(run).toMatchObject({
        tenantId,
        branchId: fixture.branchId,
        courierId: fixture.courierId,
      });
      expect(typeof run.linkId).toBe('string');

      await expect(resolve(guard, 'x'.repeat(43))).rejects.toThrow(
        'Link não encontrado',
      );
      await prisma.courierRunToken.updateMany({
        where: { tenantId },
        data: { expiresAt: new Date(Date.now() - 1) },
      });
      await expect(resolve(guard, tokenOf(issued.href))).rejects.toThrow(
        'Link não encontrado',
      );
    },
  );

  ti(
    'a vista mostra as paradas ativas com o minimo do cliente, e o historico sem PII',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));
      const now = new Date();

      const view = await links.readRun(run, now);
      if (process.env.COURIER_LINK_PRINT_VIEW === '1') {
        // Modo AJUDANTE, nunca automatico: imprime a vista real para quem vai
        // codar a tela do portal contra ela. O teste continua afirmando o mesmo.
        process.stdout.write(`${JSON.stringify(view, null, 2)}\n`);
      }

      expect(Object.keys(view)).toEqual([
        'serverNow',
        'positionFreshMinutes',
        // O que a API sabe fazer (Entregas V3 4.3): o portal novo so monta o
        // pagamento v2 quando ela o anuncia.
        'capabilities',
        'courier',
        'tracking',
        'branch',
        'run',
        // A RESERVA da proxima saida (Entregas V3 3.4): nula quando nada foi
        // atribuido a quem esta na rua.
        'reservation',
        // A ROTA ATUALIZADA PELA LOJA (Entregas V3 5.7): nula ate a loja
        // publicar uma revisao depois da saida.
        'planUpdate',
        'today',
        'period',
        'history',
        // A REVISAO que ordena a vista (Entregas V3 3.1), sempre no fim.
        'sync',
      ]);
      expect(view.serverNow).toBe(now.toISOString());
      expect(view.planUpdate).toBeNull();
      expect(view.positionFreshMinutes).toBe(3);
      expect(view.courier).toEqual({
        name: 'Joao da moto',
        status: 'ON_ROUTE',
      });
      /*
       * O FUSO DA FILIAL VAI JUNTO, e nao e enfeite.
       *
       * O total de "Hoje" e somado pelo servidor no dia civil DA FILIAL
       * (`resolveBranchDateRange`, por `deliveredAt`). Sem mandar o fuso, a
       * tela filtra a lista pelo relogio do APARELHO — e um pedido despachado
       * 23:52 e entregue 00:07 aparece como "1 entrega · R$ 8,00" logo acima
       * de "Nenhuma entrega hoje", na tela em que o motoboy confere quanto
       * ganhou. O valor sai da LINHA da filial, e por isso o fixture usa um
       * fuso que nao e o padrao da coluna.
       */
      expect(view.branch).toEqual({
        name: 'Cantina Integrada',
        phone: '+55 11 4000-0000',
        timezone: FUSO_DA_FILIAL,
        address: null,
        lat: -23.55,
        lng: -46.63,
      });
      // So as duas paradas ativas, na ordem da rota; a de ontem nao esta aqui.
      expect(view.run.stops.map((stop) => stop.code)).toEqual(
        fixture.codes.slice(0, 2),
      );
      expect(view.run.stops[0]).toEqual({
        deliveryId: fixture.deliveryIds[0],
        code: fixture.codes[0],
        sequence: 1,
        status: 'DISPATCHED',
        customerName: 'Cliente Um',
        address: 'Rua Um, 100',
        neighborhood: 'Centro',
        phone: '11999990001',
        lat: -23.52,
        lng: -46.63,
        note: null,
        dispatchedAt: expect.any(String) as unknown,
        items: [{ name: 'Burger', quantity: 2 }],
        // Dinheiro na porta: a NOTA que o cliente vai entregar e o total a receber.
        // Com a nota combinada, o recolhimento ja sabe o troco: nada a
        // declarar (`needsDeclaration` falso), e nada declarado ainda.
        payment: {
          method: 'CASH_ON_DELIVERY',
          changeForCents: NOTA_DO_CLIENTE,
          totalCents: TOTAL_CENTS,
          declared: null,
          needsDeclaration: false,
          // A PORTA INTEIRA (Entregas V3 4.2): o estado, a base que o toque
          // devolve, as formas aceitas e o que foi provado — a mesma vista da
          // Central.
          ...portaAberta(TOTAL_CENTS, 'CASH_ON_DELIVERY'),
        },
        arrivedAt: null,
        courierReportedDeliveredAt: null,
        deliveredAt: null,
        // `settled` e `requiresCode` entram na forma EXATA: o `toEqual` desta
        // parada e o contrato do que desce para o celular, e campo novo que
        // nao aparece aqui e campo que ninguem conferiu.
        settled: false,
        requiresCode: false,
        canArrive: true,
        canDeliver: true,
        // A TENTATIVA (Entregas V3): a corrida do despacho, e zero porque a
        // linha nasceu direto no banco, como uma linha legada — so o despacho
        // soma tentativas.
        attempt: { runId: fixture.runId, no: 0 },
        // AS OCORRENCIAS (Entregas V3 4.5): as da tentativa atual (nenhuma), e
        // a volta com a mercadoria que a loja autorizou (nao ha).
        incidents: [],
        returningGoods: false,
        attemptEndedAt: null,
      });
      // A segunda parada e pre-paga: nada a receber, forma sem valor — e
      // nada a declarar.
      expect(view.run.stops[1].payment).toEqual({
        method: 'PREPAID',
        changeForCents: null,
        totalCents: null,
        declared: null,
        needsDeclaration: false,
        ...portaPaga(),
      });
      expect(view.run).toMatchObject({
        remaining: 2,
        canReturn: false,
        returnDueAt: null,
        returnLate: false,
        returnedAt: null,
        courierReportedReturnAt: null,
        // A IDENTIDADE DA CORRIDA: as duas paradas na rua sao da MESMA
        // `DeliveryRun`, e a hora de saida e a dela.
        id: fixture.runId,
        dispatchedAt: fixture.dispatchedAt.toISOString(),
        legacy: false,
      });
      expect(view.reservation).toBeNull();
      // A revisao e um inteiro, lido no mesmo retrato da vista: o fixture ja
      // escreveu entregador, corrida e paradas, entao ela ja subiu.
      expect(Number.isSafeInteger(view.sync.revision)).toBe(true);
      expect(view.sync.revision).toBeGreaterThan(0);
      // O canal de mudancas existe desde o 3.6 e a vista o anuncia (ate la,
      // `null`: a tela nunca liga um canal que a API nao serve).
      expect(view.sync.channel).toBe('changes-v1');
      // O historico traz a entrega encerrada de ontem SEM nome, telefone,
      // endereco ou pagamento — so o trabalho dele.
      expect(view.history).toHaveLength(1);
      expect(typeof view.history[0].dispatchedAt).toBe('string');
      expect(typeof view.history[0].deliveredAt).toBe('string');
      expect(view.history).toMatchObject([
        {
          code: fixture.codes[2],
          neighborhood: 'Vila',
          km: 4.2,
          kmIncludesReturn: true,
          payCents: 700,
          payReason: null,
          // Entregas V3 6.7 (FIN07): a linha diz se o valor ja e o da volta
          // registrada. A de ontem voltou: calculado, e nunca "pago".
          payState: 'CALCULATED',
        },
      ]);
      const serialized =
        JSON.stringify(view.history) + JSON.stringify(view.today);
      expect(serialized).not.toContain('Cliente Tres');
      expect(serialized).not.toContain('Rua Tres');
      expect(serialized).not.toContain('11999990003');
      expect(serialized).not.toContain('payment');
      // Hoje nao ha entrega; nos 7 e 30 dias, a de ontem (fixa, R$ 7,00).
      // `estimated` (6.7, FIN07) entra na forma EXATA: quantas das entregas
      // com valor ainda nao tem a volta registrada — zero aqui, porque a de
      // ontem voltou.
      expect(view.today).toEqual({
        delivered: 0,
        reported: 0,
        estimated: 0,
        km: 0,
        /*
         * `estado: 'completo'` com zero entrega e zero centavos e a VERDADE:
         * nada foi entregue, entao nada e devido, e o sistema sabe esse numero.
         * O estado so some do lado de `cents` quando ha entrega SEM valor
         * calculado — e era ali que o portal imprimia "R$ 0,00".
         */
        pay: {
          model: 'FIXED_PER_DELIVERY',
          estado: 'completo',
          cents: 0,
          calculadas: 0,
          pendentes: 0,
          motivos: [],
        },
      });
      expect(view.period.days7).toEqual({
        delivered: 1,
        reported: 0,
        estimated: 0,
        km: 4.2,
        pay: {
          model: 'FIXED_PER_DELIVERY',
          estado: 'completo',
          cents: 700,
          calculadas: 1,
          pendentes: 0,
          motivos: [],
        },
      });
      expect(view.period.days30).toEqual(view.period.days7);

      // Abrir o portal marca o ultimo acesso.
      const row = await prisma.courierRunToken.findFirstOrThrow({
        where: { tenantId },
      });
      expect(row.lastSeenAt?.toISOString()).toBe(now.toISOString());
    },
  );

  // =======================================================================
  // OS RELATOS: chegada, entrega, retorno — nunca a baixa
  // =======================================================================

  ti(
    'cheguei relata e entreguei ENTREGA, ambos first-write-wins, e a ultima parada grava o retorno previsto',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links, announce } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));
      const [first, second] = fixture.deliveryIds;
      const t1 = new Date('2026-09-18T20:00:00.000Z');
      const t2 = new Date('2026-09-18T20:05:00.000Z');
      const t3 = new Date('2026-09-18T20:12:00.000Z');

      // Cheguei na primeira, duas vezes: a hora e a da PRIMEIRA.
      // O COMANDO devolve o desfecho; a vista e lida depois (Entregas V3 3.1).
      await expect(links.reportArrived(run, first, t1)).resolves.toEqual({
        outcome: 'applied',
      });
      const arrived = await links.readRun(run, t1);
      expect(arrived.run.stops[0]).toMatchObject({
        arrivedAt: t1.toISOString(),
        canArrive: false,
        canDeliver: true,
      });
      await expect(links.reportArrived(run, first, t2)).resolves.toEqual({
        outcome: 'already-applied',
      });
      expect(
        (await prisma.deliveryOrder.findFirstOrThrow({ where: { id: first } }))
          .arrivedAt,
      ).toEqual(t1);

      /*
       * ENTREGUEI A PRIMEIRA: O TOQUE DO MOTOBOY E A ENTREGA.
       *
       * Ate o #295 este relato nao movia `deliveredAt` nem o status — quem
       * entregava era a baixa do operador, e era isso que estas linhas
       * prendiam. O dono mudou a regra: o motoboy entrega, e ao operador cabe
       * despachar e conferir a VOLTA. A assercao segue aqui, reancorada na
       * verdade nova; o que some e o `deliveredAt: null`, que virou mentira.
       *
       * Ainda sem retorno previsto, porque ainda ha parada na rua.
       */
      await expect(links.reportDelivered(run, first, t2)).resolves.toEqual({
        outcome: 'applied',
      });
      const delivered = await links.readRun(run, t2);
      expect(delivered.run.stops[0]).toMatchObject({
        courierReportedDeliveredAt: t2.toISOString(),
        deliveredAt: t2.toISOString(),
        status: 'DELIVERED',
        canDeliver: false,
      });
      expect(delivered.run).toMatchObject({
        remaining: 1,
        canReturn: false,
        returnDueAt: null,
      });
      expect(delivered.today.reported).toBe(1);
      const afterFirst = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: first },
      });
      /*
       * A LINHA DO BANCO, e nao so a vista — e e aqui que a regra do #295 fica
       * provada onde importa: o relato do motoboy grava `deliveredAt` e
       * `DELIVERED` na coluna.
       *
       * O QUE CONTINUA INTACTO E O DINHEIRO: `settledAt` nulo e
       * `paymentStatus: PENDING`. Entregar nao e receber. Quem fecha o bolso e
       * a baixa do operador, e essa fronteira e a razao de este caso existir.
       */
      expect(afterFirst).toMatchObject({
        status: 'DELIVERED',
        courierReportedDeliveredAt: t2,
        deliveredAt: t2,
        settledAt: null,
        returnedAt: null,
        returnDueAt: null,
        paymentStatus: 'PENDING',
      });
      // A CORRIDA ainda nao tem volta prevista: ha parada na rua.
      expect(
        (
          await prisma.deliveryRun.findFirstOrThrow({
            where: { id: fixture.runId, tenantId },
          })
        ).returnDueAt,
      ).toBeNull();

      // Entreguei a segunda (a ULTIMA): retorno previsto = relato + volta medida.
      await expect(links.reportDelivered(run, second, t3)).resolves.toEqual({
        outcome: 'applied',
      });
      const last = await links.readRun(run, t3);
      expect(last.run).toMatchObject({
        remaining: 0,
        canReturn: true,
        returnDueAt: new Date(t3.getTime() + VOLTA_SEC * 1_000).toISOString(),
        returnLate: false,
      });
      const afterLast = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: second },
      });
      expect(afterLast.returnDueAt).toEqual(
        new Date(t3.getTime() + VOLTA_SEC * 1_000),
      );
      /*
       * A CORRIDA GANHA A MESMA PREVISAO (26/09/2026). E dela que o
       * recolhimento le a volta prevista; sem esta linha o painel diria "sem
       * previsao" numa corrida cuja ultima parada acabou de dizer a hora.
       */
      const corrida = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: fixture.runId, tenantId },
      });
      expect(corrida.returnDueAt).toEqual(afterLast.returnDueAt);
      // E so a previsao: nem presenca, nem relato de volta, nem recolhimento.
      expect(corrida).toMatchObject({
        courierReportedReturnAt: null,
        returnedAt: null,
        collectedAt: null,
        closedAt: null,
      });
      /*
       * A ULTIMA PARADA TAMBEM ENTREGA (regra do #295) — e o dinheiro continua
       * parado. `deliveredAt` carimbado, `settledAt` nulo: a entrega fecha no
       * dedo do motoboy, o bolso so fecha na baixa do operador.
       */
      expect(afterLast.deliveredAt).toEqual(t3);
      expect(afterLast.settledAt).toBeNull();

      // Repetir "entreguei" nao move o carimbo nem o retorno previsto.
      await expect(
        links.reportDelivered(run, second, new Date(t3.getTime() + 60_000)),
      ).resolves.toEqual({ outcome: 'already-applied' });
      const again = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: second },
      });
      expect(again.courierReportedDeliveredAt).toEqual(t3);
      // O carimbo da ENTREGA tambem e first-write-wins: com o relato fechando
      // a entrega desde o #295, um segundo toque que movesse `deliveredAt`
      // reescreveria a hora que o relatorio do dia soma.
      expect(again.deliveredAt).toEqual(t3);
      expect(again.returnDueAt).toEqual(afterLast.returnDueAt);
      expect(
        (
          await prisma.deliveryRun.findFirstOrThrow({
            where: { id: fixture.runId, tenantId },
          })
        ).returnDueAt,
      ).toEqual(afterLast.returnDueAt);

      // O entregador continua ON_ROUTE: relato nao libera ninguem.
      expect(
        (
          await prisma.courier.findFirstOrThrow({
            where: { id: fixture.courierId },
          })
        ).status,
      ).toBe('ON_ROUTE');

      // A Central foi avisada uma vez por relato efetivo, com a transicao nova.
      expect(announce.mock.calls).toEqual([
        [tenantId, fixture.branchId, first],
        [tenantId, fixture.branchId, first],
        [tenantId, fixture.branchId, second],
      ]);
    },
  );

  ti(
    'o atraso do retorno e do relogio do servidor: 10 min de folga, e a Central o ve',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links, delivery } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));
      const t = new Date('2026-09-18T20:00:00.000Z');
      await links.reportDelivered(run, fixture.deliveryIds[0], t);
      await links.reportDelivered(run, fixture.deliveryIds[1], t);
      const due = t.getTime() + VOLTA_SEC * 1_000;

      const onTime = await links.readRun(
        run,
        new Date(due + COURIER_RETURN_GRACE_MS),
      );
      expect(onTime.run.returnLate).toBe(false);
      const late = await links.readRun(
        run,
        new Date(due + COURIER_RETURN_GRACE_MS + 1),
      );
      expect(late.run.returnLate).toBe(true);

      // A Central le o mesmo relogio: relato, previsto, atraso e link vivo.
      const overview = await delivery.overview(
        tenantId,
        fixture.branchId,
        new Date(due + COURIER_RETURN_GRACE_MS + 1),
      );
      const stop = overview.deliveries.find(
        (d) => d.id === fixture.deliveryIds[1],
      );
      // O atraso e da VOLTA, e por isso ele existe mesmo com a entrega ja
      // concluida: desde o #295 o relato do motoboy fecha a entrega
      // (`DELIVERED` + `deliveredAt`), e o que continua em aberto e o retorno.
      expect(stop).toMatchObject({
        status: 'DELIVERED',
        courierReportedDeliveredAt: t.toISOString(),
        deliveredAt: t.toISOString(),
        returnDueAt: new Date(due).toISOString(),
        returnLate: true,
        courierReportedReturnAt: null,
      });
      expect(overview.stats.awaitingReturnLate).toBe(1);
      expect(
        overview.couriers.find((c) => c.id === fixture.courierId),
      ).toMatchObject({
        linkActive: true,
        position: null,
      });
      const summary = await delivery.summary(
        tenantId,
        fixture.branchId,
        new Date(due + COURIER_RETURN_GRACE_MS + 1),
      );
      expect(summary.stats.awaitingReturnLate).toBe(1);
    },
  );

  ti(
    'voltei carimba o relato em toda entrega sem retorno e NAO libera o entregador',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));
      const t = new Date('2026-09-18T20:00:00.000Z');

      // Com parada sem relato, "voltei" e contradicao.
      await expect(links.reportReturn(run, t)).rejects.toThrow(/Entreguei/);

      await links.reportDelivered(run, fixture.deliveryIds[0], t);
      await links.reportDelivered(run, fixture.deliveryIds[1], t);
      const back = new Date(t.getTime() + 8 * 60_000);
      await expect(links.reportReturn(run, back)).resolves.toEqual({
        outcome: 'applied',
      });
      const view = await links.readRun(run, back);
      expect(view.run).toMatchObject({
        canReturn: false,
        courierReportedReturnAt: back.toISOString(),
        returnedAt: null,
      });
      /*
       * AS DUAS PARADAS DA CORRIDA, pelo id.
       *
       * O filtro era `status: 'DISPATCHED'` como sinonimo de "ainda na rua".
       * Desde o #295 o relato do motoboy fecha a entrega, entao esse filtro
       * devolvia ZERO linhas e o caso passava a nao provar nada — o que este
       * teste cobra e que o "Voltei" carimba TODA entrega da corrida sem
       * retorno confirmado, e a corrida e conhecida pelos ids.
       */
      const rows = await prisma.deliveryOrder.findMany({
        where: { tenantId, id: { in: fixture.deliveryIds.slice(0, 2) } },
        orderBy: { routeSeq: 'asc' },
      });
      expect(rows.map((row) => row.courierReportedReturnAt)).toEqual([
        back,
        back,
      ]);
      expect(rows.every((row) => row.returnedAt === null)).toBe(true);
      expect(
        (
          await prisma.courier.findFirstOrThrow({
            where: { id: fixture.courierId },
          })
        ).status,
      ).toBe('ON_ROUTE');
      /*
       * A CORRIDA OUVE O "VOLTEI" (26/09/2026): e pela `DeliveryRun` que o
       * recolhimento passa a corrida de "voltando" para "na loja". Relato,
       * nunca presenca: `returnedAt` continua nulo ate alguem receber a moto.
       */
      const corrida = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: fixture.runId, tenantId },
      });
      expect(corrida).toMatchObject({
        courierReportedReturnAt: back,
        returnedAt: null,
        returnSource: null,
        collectedAt: null,
      });

      // Repetir nao move o carimbo. Mesmos ids da corrida: o filtro por
      // `DISPATCHED` devolvia lista VAZIA desde o #295, e `toEqual([])` contra
      // vazio passaria por acidente em vez de provar o first-write-wins.
      await links.reportReturn(run, new Date(back.getTime() + 60_000));
      const again = await prisma.deliveryOrder.findMany({
        where: { tenantId, id: { in: fixture.deliveryIds.slice(0, 2) } },
        orderBy: { routeSeq: 'asc' },
      });
      expect(again.map((row) => row.courierReportedReturnAt)).toEqual([
        back,
        back,
      ]);
      expect(
        (
          await prisma.deliveryRun.findFirstOrThrow({
            where: { id: fixture.runId, tenantId },
          })
        ).courierReportedReturnAt,
      ).toEqual(back);
    },
  );

  ti(
    'a declaracao do motoboy fica na linha, desce na vista e e recusada onde nao ha o que receber',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));
      const [first, second] = fixture.deliveryIds;
      const t = new Date('2026-09-26T20:00:00.000Z');

      /*
       * A PRIMEIRA PARADA E DINHEIRO COM A NOTA COMBINADA (R$ 70,00), entao a
       * tela nao pede declaracao — mas o cliente estendeu R$ 100,00, e o
       * motoboy pode dizer isso no mesmo toque. O que fica gravado e o que
       * ele DISSE; o troco e o recolhimento quem calcula, na loja.
       */
      await expect(
        links.reportDelivered(run, first, t, {
          paymentMethod: 'CASH',
          tenderedCents: 10_000,
        }),
      ).resolves.toEqual({ outcome: 'applied' });
      const view = await links.readRun(run, t);
      expect(view.run.stops[0].payment).toEqual({
        method: 'CASH_ON_DELIVERY',
        changeForCents: NOTA_DO_CLIENTE,
        totalCents: TOTAL_CENTS,
        declared: {
          method: 'CASH',
          tenderedCents: 10_000,
          at: t.toISOString(),
        },
        needsDeclaration: false,
        // O corpo LEGADO so projeta as colunas antigas: a tabela da
        // declaracao (Entregas V3 4.3) e do envelope v2.
        ...portaAberta(TOTAL_CENTS, 'CASH_ON_DELIVERY'),
      });
      const row = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: first, tenantId },
      });
      expect(row).toMatchObject({
        status: 'DELIVERED',
        deliveredAt: t,
        courierReportedDeliveredAt: t,
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredTenderedCents: 10_000,
        courierDeclaredAt: t,
        // DECLARACAO NAO E RECEBIMENTO: nada do dinheiro se mexeu.
        settledAt: null,
        paymentStatus: 'PENDING',
        amountReceivedCents: null,
      });

      // O toque repetido com OUTRA declaracao nao regrava: a primeira vale.
      await links.reportDelivered(run, first, new Date(t.getTime() + 60_000), {
        paymentMethod: 'PIX_EXTERNAL',
      });
      expect(
        await prisma.deliveryOrder.findFirstOrThrow({
          where: { id: first, tenantId },
        }),
      ).toMatchObject({
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredTenderedCents: 10_000,
        courierDeclaredAt: t,
      });

      // A SEGUNDA E PRE-PAGA: declarar ali e 400, e a linha fica intocada —
      // nem relato, nem entrega, nem declaracao.
      await expect(
        links.reportDelivered(run, second, t, {
          paymentMethod: 'DEBIT_MACHINE',
        }),
      ).rejects.toMatchObject({
        response: { code: 'COURIER_DECLARATION_NOT_ALLOWED' },
      });
      expect(
        await prisma.deliveryOrder.findFirstOrThrow({
          where: { id: second, tenantId },
        }),
      ).toMatchObject({
        status: 'DISPATCHED',
        courierReportedDeliveredAt: null,
        deliveredAt: null,
        courierDeclaredPaymentMethod: null,
        courierDeclaredTenderedCents: null,
        courierDeclaredAt: null,
      });

      // Sem declaracao o toque continua sendo a entrega, e nada nasce
      // declarado numa porta onde nao ha o que receber.
      await expect(links.reportDelivered(run, second, t)).resolves.toEqual({
        outcome: 'applied',
      });
      const semDeclaracao = await links.readRun(run, t);
      expect(
        semDeclaracao.run.stops.find((stop) => stop.deliveryId === second)
          ?.payment,
      ).toEqual({
        method: 'PREPAID',
        changeForCents: null,
        totalCents: null,
        declared: null,
        needsDeclaration: false,
        ...portaPaga(),
      });
    },
  );

  /*
   * ===================================================================
   * DUAS CORRIDAS NO MESMO DIA, E A CONFIRMACAO PARCIAL DO OPERADOR
   * ===================================================================
   *
   * Nao existe "corrida" no banco. O portal le TODA entrega nao retornada do
   * entregador, e `returnedAt` e confirmado UMA A UMA (`confirmReturn`): o
   * operador baixa as duas e confirma o retorno so de uma — isso e o NORMAL,
   * nao a excecao.
   *
   * O dia real que este caso reproduz: X e Y saem juntas, o motoboy toca
   * "Voltei", o operador baixa as duas e confirma so X. Meia hora depois a
   * loja despacha Z para o mesmo motoboy. Com Y ainda pendente e ja relatada,
   * o botao "Voltei" nao voltava para Z e a tela acusava o atraso de Y com a
   * comida de Z na mochila.
   */
  ti(
    'a parada que o operador esqueceu nao sequestra a corrida seguinte',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links, delivery } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));
      const [x, y] = fixture.deliveryIds;

      // A PRIMEIRA CORRIDA, inteira: relata as duas e diz que voltou.
      const saida = new Date('2026-09-18T19:30:00.000Z');
      await links.reportDelivered(run, x, saida);
      await links.reportDelivered(run, y, saida);
      const volta = new Date('2026-09-18T19:42:00.000Z');
      await links.reportReturn(run, volta);
      const previstoDaPrimeira = new Date(saida.getTime() + VOLTA_SEC * 1_000);

      // O OPERADOR baixa as duas (dinheiro e conta sao dele) e confirma o
      // retorno de X SO. Y fica pendente, relatada, com previsao vencida.
      await prisma.deliveryOrder.updateMany({
        where: { id: { in: [x, y] }, tenantId },
        data: {
          status: 'DELIVERED',
          deliveredAt: volta,
          settledAt: volta,
          paymentStatus: 'PAID_AT_DOOR',
          paymentMethod: 'CASH',
        },
      });
      await delivery.confirmReturn(tenantId, fixture.branchId, x, {});
      expect(
        (await prisma.deliveryOrder.findFirstOrThrow({ where: { id: y } }))
          .returnedAt,
      ).toBeNull();

      // A SEGUNDA CORRIDA: Z sai para a rua meia hora depois.
      const z = randomUUID();
      const despacho = new Date('2026-09-18T20:10:00.000Z');
      await prisma.deliveryOrder.create({
        data: {
          id: z,
          tenantId,
          branchId: fixture.branchId,
          code: `#D-${randomUUID().slice(0, 4)}`,
          customerName: 'Cliente Quatro',
          phone: '11999990004',
          addressLine: 'Rua Quatro, 400',
          neighborhood: 'Centro',
          latitude: -23.52,
          longitude: -46.63,
          items: [{ name: 'Pizza', qty: 1 }],
          totalCents: TOTAL_CENTS,
          status: 'DISPATCHED',
          courierId: fixture.courierId,
          routeSeq: 1,
          returnRouteDurationSec: VOLTA_SEC,
          dispatchedAt: despacho,
        },
      });

      // A previsao de Y ja passou de 10 minutos quando Z sai. Mesmo assim:
      const naRua = await links.readRun(run, despacho);
      expect(despacho.getTime()).toBeGreaterThan(
        previstoDaPrimeira.getTime() + COURIER_RETURN_GRACE_MS,
      );
      expect(naRua.run).toMatchObject({
        // Z esta na mochila: o botao continua fechado...
        canReturn: false,
        // ...mas a previsao e o atraso sao de Y, e Y nao e esta corrida.
        returnDueAt: null,
        returnLate: false,
        courierReportedReturnAt: null,
        returnedAt: null,
      });
      // A parada de agora e Z, e so ela tem botao. X sumiu da lista (a loja
      // fechou a volta dela). Y ate o 3.1 ficava visivel, baixada e sem nada
      // a tocar, NA MESMA LISTA de Z; desde o 3.4 (V3-RUN01) a vista mostra so
      // a saida de agora, e Y — da corrida anterior, ainda sem a volta
      // conferida — nao entra nela. Continua no banco para a loja fechar.
      const paradas = new Map(
        naRua.run.stops.map((stop) => [stop.deliveryId, stop] as const),
      );
      expect(paradas.get(z)).toMatchObject({
        status: 'DISPATCHED',
        canArrive: true,
        canDeliver: true,
      });
      expect(paradas.has(x)).toBe(false);
      expect(paradas.has(y)).toBe(false);
      expect([...paradas.keys()]).toEqual([z]);
      expect(naRua.run.remaining).toBe(1);

      // Relatou Z: o botao "Voltei" REAPARECE, com a previsao de Z.
      const relatouZ = new Date('2026-09-18T20:25:00.000Z');
      await expect(links.reportDelivered(run, z, relatouZ)).resolves.toEqual({
        outcome: 'applied',
      });
      const comZ = await links.readRun(run, relatouZ);
      expect(comZ.run).toMatchObject({
        canReturn: true,
        returnDueAt: new Date(
          relatouZ.getTime() + VOLTA_SEC * 1_000,
        ).toISOString(),
        returnLate: false,
        courierReportedReturnAt: null,
      });

      // E o "Voltei" da segunda corrida carimba SO Z — a escrita ja era certa
      // (`courierReportedReturnAt: null` no where), e continua sendo.
      const voltaDeZ = new Date('2026-09-18T20:33:00.000Z');
      await expect(links.reportReturn(run, voltaDeZ)).resolves.toEqual({
        outcome: 'applied',
      });
      const depois = await links.readRun(run, voltaDeZ);
      expect(depois.run).toMatchObject({
        canReturn: false,
        courierReportedReturnAt: voltaDeZ.toISOString(),
      });
      expect(
        (await prisma.deliveryOrder.findFirstOrThrow({ where: { id: y } }))
          .courierReportedReturnAt,
      ).toEqual(volta);
      expect(
        (await prisma.deliveryOrder.findFirstOrThrow({ where: { id: z } }))
          .courierReportedReturnAt,
      ).toEqual(voltaDeZ);
    },
  );

  ti(
    'a confirmacao do operador chega ao portal: "retorno confirmado" deixa de ser codigo morto',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links, delivery } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));
      // `confirmReturn` carimba o relogio do SERVIDOR (e do operador que ele
      // e), entao os relatos ficam ancorados no relogio real: meia hora atras.
      const t = new Date(Date.now() - 30 * 60_000);
      for (const id of fixture.deliveryIds) {
        await links.reportDelivered(run, id, t);
      }
      await links.reportReturn(run, new Date(t.getTime() + 8 * 60_000));

      // O OPERADOR baixa e confirma o retorno das DUAS.
      await prisma.deliveryOrder.updateMany({
        where: { id: { in: [...fixture.deliveryIds] }, tenantId },
        data: {
          status: 'DELIVERED',
          deliveredAt: t,
          settledAt: t,
          paymentStatus: 'PAID_AT_DOOR',
          paymentMethod: 'CASH',
        },
      });
      for (const id of fixture.deliveryIds) {
        await delivery.confirmReturn(tenantId, fixture.branchId, id, {});
      }
      const confirmadas = await prisma.deliveryOrder.findMany({
        where: { id: { in: [...fixture.deliveryIds] }, tenantId },
        select: { returnedAt: true },
      });
      const ultima = confirmadas
        .map((row) => row.returnedAt!.getTime())
        .sort((esquerda, direita) => direita - esquerda)[0];

      // A consulta de paradas so traz DELIVERED com `returnedAt` nulo: sem a
      // janela das 2 horas o campo nascia nulo e morria nulo, e o motoboy
      // nunca lia que a loja tinha fechado a volta dele.
      const view = await links.readRun(run, new Date(ultima + 60_000));
      expect(view.run.returnedAt).toBe(new Date(ultima).toISOString());
      expect(view.run).toMatchObject({
        canReturn: false,
        returnLate: false,
        stops: [],
      });
      // E nada de PII a mais: o que voltou entra so pelos carimbos da volta.
      expect(JSON.stringify(view.run)).not.toContain('Cliente Um');
      expect(JSON.stringify(view.run)).not.toContain('Rua Um');

      // Passadas as 2 horas, a tela para de falar da volta que ja acabou.
      const depois = await links.readRun(
        run,
        new Date(ultima + 3 * 60 * 60_000),
      );
      expect(depois.run.returnedAt).toBeNull();
    },
  );

  /*
   * V3-FIN07 (Entregas V3 6.7): O GANHO SEGUE A ENTREGA, NAO O ACERTO.
   *
   * Ate aqui o portal so contava — e so dava valor a — a entrega que a loja
   * ja tinha ACERTADO (`settledAt`), enquanto o relatorio da equipe paga pela
   * hora da PORTA (`deliveredAt`). Eram duas coortes para a mesma pergunta,
   * "quanto ele ganhou", e o ganho do entregador ficava refem do caixa: a
   * corrida com o acerto pendente nao aparecia no bolso dele. A coorte agora e
   * o fato fisico (`DELIVERED` com `deliveredAt` na janela), a mesma da
   * Central; o valor de cada linha e ESTIMADO ate a volta registrada e
   * CALCULADO depois — com o dinheiro ainda sem acerto. E nada diz "pago".
   */
  ti(
    'V3-FIN07: o ganho no portal segue a entrega — estimado na rua, calculado na volta com o acerto pendente, e o mesmo numero da Central',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links, delivery } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));
      const [first, second] = fixture.deliveryIds;
      // O relogio real: `confirmReturn` carimba a volta com ele.
      const t = new Date(Date.now() - 20 * 60_000);
      const semPago = (view: CourierPortalView) =>
        JSON.stringify([view.history, view.today, view.period]).match(
          /\bpago\b|PAID|transferid/gi,
        ) ?? [];
      // A Central e o portal, no MESMO instante: o mesmo dia civil da filial.
      const lado = async () => {
        const agora = new Date();
        const portal = await links.readRun(run, agora);
        const central = await delivery.courierSummary(
          tenantId,
          fixture.branchId,
          {},
          agora,
        );
        const linha = central.rows.find(
          (row) => row.courier.id === fixture.courierId,
        );
        return { portal, linha };
      };

      // NA RUA: a primeira entregue pelo toque dele, a segunda na mochila.
      await links.reportDelivered(run, first, t);
      const naRua = await links.readRun(run, new Date());
      expect(
        naRua.history.find((row) => row.deliveryId === first),
      ).toMatchObject({
        code: fixture.codes[0],
        payCents: 700,
        payReason: null,
        payState: 'ESTIMATED',
      });
      // A de ontem, acertada e com a volta: calculada.
      expect(
        naRua.history.find((row) => row.code === fixture.codes[2]),
      ).toMatchObject({ payCents: 700, payState: 'CALCULATED' });
      expect(naRua.period.days7).toMatchObject({
        delivered: 2,
        // "relatada e ainda nao acertada" continua sendo isso — e ja conta.
        reported: 1,
        estimated: 1,
        pay: { estado: 'completo', cents: 1_400, calculadas: 2 },
      });
      expect(semPago(naRua)).toEqual([]);
      const rua = await lado();
      expect(rua.portal.today.delivered).toBe(rua.linha?.delivered);
      expect(rua.portal.today.pay).toMatchObject({
        estado: rua.linha?.pay.estado,
        calculadas: rua.linha?.pay.calculadas,
        pendentes: rua.linha?.pay.pendentes,
      });
      expect(
        'cents' in rua.portal.today.pay ? rua.portal.today.pay.cents : null,
      ).toBe(
        rua.linha && 'cents' in rua.linha.pay ? rua.linha.pay.cents : null,
      );

      // A VOLTA: ele entrega a segunda (pre-paga), diz que voltou, e a loja
      // registra a volta das duas SEM acertar o dinheiro da primeira.
      await links.reportDelivered(run, second, t);
      await links.reportReturn(run, new Date(t.getTime() + 5 * 60_000));
      for (const id of fixture.deliveryIds) {
        await delivery.confirmReturn(tenantId, fixture.branchId, id, {});
      }
      const linhas = await prisma.deliveryOrder.findMany({
        where: { id: { in: [first, second] }, tenantId },
        select: { settledAt: true, returnedAt: true },
      });
      expect(linhas.map((row) => row.settledAt)).toEqual([null, null]);
      expect(linhas.every((row) => row.returnedAt !== null)).toBe(true);

      const voltou = await links.readRun(run, new Date());
      for (const id of [first, second]) {
        expect(
          voltou.history.find((row) => row.deliveryId === id),
        ).toMatchObject({ payCents: 700, payState: 'CALCULATED' });
      }
      expect(voltou.period.days7).toMatchObject({
        delivered: 3,
        estimated: 0,
        pay: { estado: 'completo', cents: 2_100, calculadas: 3 },
      });
      // A volta que a loja registrou chega ao portal com o dinheiro pendente:
      // presenca e dinheiro sao fatos separados.
      expect(voltou.run.returnedAt).not.toBeNull();
      expect(semPago(voltou)).toEqual([]);
      const casa = await lado();
      expect(casa.portal.today.delivered).toBe(casa.linha?.delivered);
      expect(
        'cents' in casa.portal.today.pay ? casa.portal.today.pay.cents : null,
      ).toBe(
        casa.linha && 'cents' in casa.linha.pay ? casa.linha.pay.cents : null,
      );
    },
  );

  ti(
    'reenviar um link REVOGADO entre a leitura e a escrita nao ressuscita o link',
    async () => {
      /*
       * A CORRIDA QUE O `where` DO UPDATE NAO VIA.
       *
       * `issue` le a linha viva e depois renova `expiresAt` nela. Entre os
       * dois passos, outro operador pode revogar (celular perdido, entregador
       * desligado). Sem `revokedAt: null` no `where`, a renovacao empurrava o
       * prazo de uma linha REVOGADA sem limpar `revokedAt`: o operador recebia
       * um link para mandar no WhatsApp e o guard respondia 404 no primeiro
       * toque do motoboy.
       *
       * A corrida e reproduzida no ponto exato: a revogacao entra DEPOIS da
       * leitura da linha viva e ANTES do update.
       */
      const fixture = await seedRun(prisma, tenantId);
      const { links } = buildServices(prisma);
      const primeiro = await links.issue(actor(fixture), fixture.courierId);
      const linha = await prisma.courierRunToken.findFirstOrThrow({
        where: { tenantId },
      });

      const original = prisma.courierRunToken.findFirst.bind(
        prisma.courierRunToken,
      );
      const espiao = jest
        .spyOn(prisma.courierRunToken, 'findFirst')
        .mockImplementation(async (args: never) => {
          const viva = await original(args);
          // O outro operador revoga AGORA, com a leitura na mao.
          await prisma.courierRunToken.updateMany({
            where: { id: linha.id, tenantId },
            data: { revokedAt: new Date(), revokedBy: 'gerente-2' },
          });
          return viva;
        });

      try {
        await expect(
          links.issue(actor(fixture), fixture.courierId),
        ).rejects.toMatchObject({
          response: { code: 'COURIER_LINK_CHANGED' },
        });
      } finally {
        espiao.mockRestore();
      }

      // A linha revogada continua revogada, e com o prazo que tinha.
      const depois = await prisma.courierRunToken.findFirstOrThrow({
        where: { id: linha.id },
      });
      expect(depois.revokedAt).not.toBeNull();
      expect(depois.expiresAt).toEqual(linha.expiresAt);
      expect(depois.sentCount).toBe(linha.sentCount);
      await expect(
        resolve(buildGuard(prisma), tokenOf(primeiro.href)),
      ).rejects.toThrow('Link não encontrado');

      // E a tentativa seguinte faz o certo: emite OUTRO token.
      const novo = await links.issue(actor(fixture), fixture.courierId);
      expect(novo.href).not.toBe(primeiro.href);
      expect(novo.sentCount).toBe(1);
    },
  );

  ti(
    'a entrega de OUTRO entregador da mesma filial e o 404 da inexistente',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));

      for (const id of [fixture.otherDeliveryId, randomUUID()]) {
        await expect(links.reportArrived(run, id)).rejects.toThrow(
          'Entrega não encontrada',
        );
        await expect(links.reportDelivered(run, id)).rejects.toThrow(
          'Entrega não encontrada',
        );
      }
      const untouched = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: fixture.otherDeliveryId },
      });
      expect(untouched.arrivedAt).toBeNull();
      expect(untouched.courierReportedDeliveredAt).toBeNull();
      // E a vista nunca lista a parada do outro.
      const view = await links.readRun(run);
      expect(view.run.stops.map((stop) => stop.deliveryId)).not.toContain(
        fixture.otherDeliveryId,
      );
    },
  );

  ti(
    'a posicao fica na linha do link, avisa a filial e so e "ao vivo" enquanto fresca',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links, delivery, realtime } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));
      const at = new Date('2026-09-18T20:00:00.000Z');

      await expect(
        links.reportPosition(run, { lat: 0, lng: 0 }, at),
      ).rejects.toThrow(/inválida/);
      /*
       * A BATIDA RESPONDE BARATO, e nao a vista inteira.
       *
       * Sao duas por minuto por entregador enquanto a pagina esta aberta; com
       * a vista, cada uma disparava `readRun` — seis consultas, tres periodos
       * sobre ate mil linhas com calculo de remuneracao por linha e mais
       * cinquenta do historico. O recibo leva `serverNow` porque o relogio que
       * decide "atrasado" e o do servidor.
       */
      const recibo = await links.reportPosition(
        run,
        { lat: -23.51, lng: -46.62 },
        at,
      );
      expect(recibo).toEqual({ ok: true, serverNow: at.toISOString() });
      const row = await prisma.courierRunToken.findFirstOrThrow({
        where: { tenantId },
      });
      expect(row).toMatchObject({
        lastLatitude: -23.51,
        lastLongitude: -46.62,
        lastPositionAt: at,
      });
      expect(realtime.emitToBranch).toHaveBeenCalledWith(
        tenantId,
        fixture.branchId,
        'courier.position',
        {
          courierId: fixture.courierId,
          lat: -23.51,
          lng: -46.62,
          at: at.toISOString(),
        },
      );

      const fresh = await delivery.overview(
        tenantId,
        fixture.branchId,
        new Date(at.getTime() + 60_000),
      );
      expect(
        fresh.couriers.find((c) => c.id === fixture.courierId),
      ).toMatchObject({
        linkActive: true,
        lastPositionAt: at.toISOString(),
        position: { lat: -23.51, lng: -46.62 },
      });
      const stale = await delivery.overview(
        tenantId,
        fixture.branchId,
        new Date(at.getTime() + 10 * 60_000),
      );
      expect(
        stale.couriers.find((c) => c.id === fixture.courierId),
      ).toMatchObject({
        lastPositionAt: at.toISOString(),
        position: null,
      });
    },
  );

  ti(
    'GPS usa captura e CAS real: chegada fora de ordem não regride o pino nem muda entregas',
    async () => {
      const fixture = await seedRun(prisma, tenantId);
      const { links, realtime } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(buildGuard(prisma), tokenOf(issued.href));
      const now = new Date();
      const newest = new Date(now.getTime() - 5_000);
      const before = await prisma.deliveryOrder.findMany({
        where: { tenantId, branchId: fixture.branchId },
        select: { id: true, status: true, settledAt: true, returnedAt: true },
        orderBy: { id: 'asc' },
      });
      await Promise.all([
        links.reportPosition(
          run,
          {
            lat: -23.51,
            lng: -46.62,
            accuracyMeters: 10,
            recordedAt: new Date(now.getTime() - 15_000).toISOString(),
          },
          now,
        ),
        links.reportPosition(
          run,
          {
            lat: -23.52,
            lng: -46.63,
            accuracyMeters: 10,
            recordedAt: newest.toISOString(),
          },
          now,
        ),
      ]);
      const row = await prisma.courierRunToken.findFirstOrThrow({
        where: { id: run.linkId, tenantId },
      });
      expect(row).toMatchObject({
        lastLatitude: -23.52,
        lastLongitude: -46.63,
        lastPositionAt: newest,
        lastSeenAt: now,
      });
      realtime.emitToBranch.mockClear();
      await expect(
        links.reportPosition(
          run,
          {
            lat: -23.5,
            lng: -46.61,
            accuracyMeters: 10,
            recordedAt: new Date(now.getTime() - 30_000).toISOString(),
          },
          now,
        ),
      ).resolves.toEqual({
        ok: true,
        serverNow: now.toISOString(),
        accepted: false,
      });
      await expect(
        links.reportPosition(
          run,
          {
            lat: -23.52,
            lng: -46.63,
            accuracyMeters: 10,
            recordedAt: newest.toISOString(),
          },
          now,
        ),
      ).resolves.toMatchObject({ accepted: false });
      expect(realtime.emitToBranch).not.toHaveBeenCalled();
      expect(
        await prisma.deliveryOrder.findMany({
          where: { tenantId, branchId: fixture.branchId },
          select: { id: true, status: true, settledAt: true, returnedAt: true },
          orderBy: { id: 'asc' },
        }),
      ).toEqual(before);

      // Authorization can change after the guard but before this write.
      await prisma.courierRunToken.updateMany({
        where: { id: run.linkId, tenantId },
        data: { revokedAt: now },
      });
      await expect(
        links.reportPosition(run, { lat: -23.53, lng: -46.64 }, now),
      ).rejects.toMatchObject({ status: 404 });
      await prisma.courierRunToken.updateMany({
        where: { id: run.linkId, tenantId },
        data: { revokedAt: null, expiresAt: now },
      });
      await expect(
        links.reportPosition(run, { lat: -23.53, lng: -46.64 }, now),
      ).rejects.toMatchObject({ status: 404 });
      expect(realtime.emitToBranch).not.toHaveBeenCalled();
    },
  );
});

// ===========================================================================
// Apoio
// ===========================================================================

type Fixture = {
  tenantId: string;
  branchId: string;
  courierId: string;
  /** Duas paradas despachadas, em ordem de rota, e a de ontem encerrada. */
  deliveryIds: [string, string];
  codes: [string, string, string];
  /** Uma entrega de OUTRO entregador da mesma filial. */
  otherDeliveryId: string;
  /**
   * A CORRIDA (`DeliveryRun`, 26/09/2026) a que as duas paradas despachadas
   * pertencem. E nela que o relato da ultima parada carimba a volta prevista
   * e o "Voltei" carimba o relato de volta. A de ontem e a do outro
   * entregador ficam SEM corrida, como toda linha anterior a esta frente.
   */
  runId: string;
  /** A saida da corrida: a mesma hora na `DeliveryRun` e nas duas paradas. */
  dispatchedAt: Date;
};

function actor(fixture: Fixture): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: fixture.tenantId,
    branchId: fixture.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

function tokenOf(href: string) {
  return href.slice(href.lastIndexOf('/') + 1);
}

function buildGuard(prisma: PrismaService) {
  // O contexto de tenant REAL do harness: o guard precisa entrar por escopo
  // de sistema e depois vincular a corrida, exatamente como em producao.
  return new CourierLinkGuard(prisma, guardContext);
}

async function resolve(guard: CourierLinkGuard, token: string) {
  const request = { params: { token } } as unknown as CourierRunRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await guard.canActivate(context);
  return request.courierRun!;
}

function buildServices(prisma: PrismaService) {
  const audit = {
    create: jest
      .fn<Promise<undefined>, [CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  };
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  };
  const delivery = new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    {} as never,
  );
  const announce = jest.spyOn(delivery, 'announceCourierReport');
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? '', {
      PUBLIC_STORE_ORIGIN: `https://storefront.up.railway.test, ${ORIGIN}`,
      PUBLIC_STORE_TOKEN_SECRET: SEGREDO,
    }),
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    delivery,
  );
  return { links, delivery, audit, realtime, announce };
}

async function seedRun(
  prisma: PrismaService,
  tenantId: string,
): Promise<Fixture> {
  const branchId = randomUUID();
  const courierId = randomUUID();
  const otherCourierId = randomUUID();
  const ids: [string, string] = [randomUUID(), randomUUID()];
  const yesterdayId = randomUUID();
  const otherDeliveryId = randomUUID();
  const orderIds = [randomUUID(), randomUUID()];
  const codes: [string, string, string] = [
    `#D-${randomUUID().slice(0, 4)}`,
    `#D-${randomUUID().slice(0, 4)}`,
    `#D-${randomUUID().slice(0, 4)}`,
  ];
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1_000);

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina Integrada',
      slug: `courier-link-branch-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
      publicStoreContactPhone: '+55 11 4000-0000',
      // Um fuso DIFERENTE do padrao da coluna, de proposito: e ele que prova
      // que a vista manda o fuso da FILIAL e nao uma constante. Manaus esta uma
      // hora atras de Sao Paulo, e os agregados nao mudam por isso — a unica
      // entrega baixada do fixture e de 24 h atras, e o comeco do dia civil
      // (qualquer que seja o fuso) esta sempre dentro dessas 24 h.
      timezone: FUSO_DA_FILIAL,
    },
  });
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: 'Joao da moto',
      phone: '11988880000',
      status: 'ON_ROUTE',
      isActive: true,
      payModel: 'FIXED_PER_DELIVERY',
      payFixedCents: 700,
    },
  });
  await prisma.courier.create({
    data: {
      id: otherCourierId,
      tenantId,
      branchId,
      name: 'Outro entregador',
      status: 'ON_ROUTE',
      isActive: true,
    },
  });
  for (const orderId of orderIds) {
    await prisma.order.create({
      data: {
        id: orderId,
        tenantId,
        branchId,
        code: `DLV-${randomUUID().slice(0, 8)}`,
        channel: 'DELIVERY',
        status: 'READY',
        createdBy: 'integration-actor',
        subtotalCents: TOTAL_CENTS,
        totalCents: TOTAL_CENTS,
      },
    });
  }
  // A primeira parada nasceu no link publico, em dinheiro com troco prometido.
  await prisma.publicOrderTicket.create({
    data: {
      tenantId,
      branchId,
      orderId: orderIds[0],
      clientRequestId: randomUUID(),
      trackingTokenHash: hashRunToken(randomUUID()),
      channel: 'DELIVERY',
      status: 'ACCEPTED',
      customerName: 'Cliente Um',
      customerPhone: '11999990001',
      paymentIntent: 'CASH_ON_DELIVERY',
      cashTenderedCents: NOTA_DO_CLIENTE,
      cashChangeCents: TROCO_DEVOLVIDO,
      itemsSnapshot: [],
      subtotalCents: TOTAL_CENTS,
      totalCents: TOTAL_CENTS,
      menuEtag: 'etag',
      expiresAt: new Date(Date.now() + 60 * 60_000),
      sourceIpHash: 'hash',
    },
  });
  const dispatched = (
    id: string,
    orderId: string | null,
    seq: number,
    customer: [string, string, string, string],
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    tenantId,
    branchId,
    orderId,
    code: codes[seq - 1],
    customerName: customer[0],
    phone: customer[1],
    addressLine: customer[2],
    neighborhood: customer[3],
    latitude: -23.52,
    longitude: -46.63,
    items: [{ name: 'Burger', qty: 2, priceCents: 2_540 }],
    totalCents: TOTAL_CENTS,
    deliveryFeeCents: 890,
    status: 'DISPATCHED' as const,
    courierId,
    routeSeq: seq,
    distanceMeters: 2_100,
    returnDistanceMeters: 2_100,
    totalTravelMeters: 4_200,
    returnRouteDurationSec: VOLTA_SEC,
    dispatchedAt: new Date(),
    ...extra,
  });
  /*
   * A CORRIDA DAS DUAS PARADAS DESPACHADAS: uma saida, o MESMO `dispatchedAt`
   * nas paradas e na linha da corrida (e assim que o despacho a grava). Criada
   * ANTES das paradas porque `DeliveryOrder.runId` e chave composta para ela.
   * Sem fundo de troco registrado (`changeFundCents` nulo): nulo e nulo.
   */
  const runId = randomUUID();
  const saida = new Date();
  await prisma.deliveryRun.create({
    data: {
      id: runId,
      tenantId,
      branchId,
      courierId,
      dispatchedAt: saida,
      dispatchedBy: 'integration-actor',
    },
  });
  await prisma.deliveryOrder.create({
    data: dispatched(
      ids[0],
      orderIds[0],
      1,
      ['Cliente Um', '11999990001', 'Rua Um, 100', 'Centro'],
      { runId, dispatchedAt: saida },
    ),
  });
  await prisma.deliveryOrder.create({
    data: dispatched(
      ids[1],
      orderIds[1],
      2,
      ['Cliente Dois', '11999990002', 'Rua Dois, 200', 'Jardim'],
      { paymentStatus: 'PREPAID', runId, dispatchedAt: saida },
    ),
  });
  // A de ontem: baixada e retornada — vai para o historico.
  await prisma.deliveryOrder.create({
    data: {
      ...dispatched(yesterdayId, null, 3, [
        'Cliente Tres',
        '11999990003',
        'Rua Tres, 300',
        'Vila',
      ]),
      status: 'DELIVERED',
      routeSeq: null,
      dispatchedAt: new Date(yesterday.getTime() - 30 * 60_000),
      deliveredAt: yesterday,
      settledAt: yesterday,
      returnedAt: new Date(yesterday.getTime() + 20 * 60_000),
      paymentStatus: 'PAID_AT_DOOR',
      paymentMethod: 'CASH',
    },
  });
  // A de outro entregador, na mesma filial.
  await prisma.deliveryOrder.create({
    data: {
      ...dispatched(otherDeliveryId, null, 1, [
        'Cliente Alheio',
        '11999990009',
        'Rua Nove, 900',
        'Centro',
      ]),
      code: `#D-${randomUUID().slice(0, 4)}`,
      courierId: otherCourierId,
    },
  });

  return {
    tenantId,
    branchId,
    courierId,
    deliveryIds: ids,
    codes,
    otherDeliveryId,
    runId,
    dispatchedAt: saida,
  };
}

function configService(
  databaseUrl: string,
  extra: Record<string, unknown> = {},
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      if (key in extra) return extra[key];
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}

/**
 * Os campos da PORTA (Entregas V3 4.2) numa parada com dinheiro a receber e
 * sem declaracao na tabela: pedido sem politica de link publico (as cinco
 * formas, D1) e nada provado.
 */
function portaAberta(dueCents: number, expected: string) {
  return {
    state: 'DUE',
    dueCents,
    expected,
    allowedMethods: [
      'CASH',
      'CREDIT_MACHINE',
      'DEBIT_MACHINE',
      'PIX_EXTERNAL',
      'VOUCHER',
    ],
    basis: { dueCents, state: 'DUE', declarationRevision: null },
    declaration: null,
    proven: { paidCents: 0, online: 'NONE' },
  };
}

/** A porta paga (`PREPAID` gravado na entrega): nada a receber nem declarar. */
function portaPaga() {
  return {
    ...portaAberta(0, 'PREPAID'),
    state: 'PAID',
    dueCents: null,
    basis: { dueCents: null, state: 'PAID', declarationRevision: null },
  };
}
