import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import { SubscriptionStatus } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { POS_CORE } from './capabilities';
import { EntitlementsService } from './entitlements.service';
import {
  POS_CORE_BLOCKED_CODE,
  PosCoreGate,
  type PosCoreOperation,
} from './pos-core.gate';

/*
 * A PROVA DE QUE O TRIAL VENCIDO FECHA O PDV — E DE QUE MAIS NADA FECHA.
 *
 * ESTE ARQUIVO NASCEU DESCONFIANDO DAS PROVAS ANTERIORES. As specs de
 * integracao desta casa ja escreviam `resolve(tenantId, 'pos.core', ...)` desde
 * 25/08/2026 e passavam — contra uma chave que a migracao NUNCA semeava. Elas
 * mediam o motor com a roda desconectada: `resolve` devolve `enabled: false`
 * para capability desconhecida, entao "trial vencido nao libera pos.core"
 * passava mesmo com `pos.core` inexistente, e passaria igual com `pos.corex`.
 *
 * Por isso aqui a cadeia e percorrida INTEIRA e de ponta a ponta, com o
 * `EntitlementsService` DE VERDADE por cima de um client falso: status da
 * assinatura -> `subscription-access` -> `resolveWithin` -> portao. O unico
 * duble e o Postgres. Se qualquer elo mentir, o caso vira vermelho.
 *
 * E o ultimo bloco fecha justamente o furo que enganou as provas antigas: ele
 * le a migracao no disco e exige que a chave que o CODIGO pergunta seja a chave
 * que o BANCO recebe.
 */

const AGORA = new Date('2026-08-29T13:00:00.000Z');
const ONTEM = new Date('2026-08-28T13:00:00.000Z');
const AMANHA = new Date('2026-08-30T13:00:00.000Z');

interface LinhaDePlano {
  capability: string;
  enabled: boolean;
  limit: number | null;
  config: unknown;
}

/** A linha que esta onda passou a semear: ligada, sem teto, sem dunning. */
const POS_CORE_SEMEADA: LinhaDePlano = {
  capability: POS_CORE,
  enabled: true,
  limit: null,
  config: null,
};

function assinatura(overrides: {
  status: SubscriptionStatus;
  trialEndsAt?: Date | null;
  graceEndsAt?: Date | null;
  currentPeriodEnd?: Date;
  entitlements?: LinhaDePlano[];
}) {
  return {
    id: 'sub-1',
    status: overrides.status,
    startsAt: new Date('2026-07-01T00:00:00.000Z'),
    currentPeriodStart: new Date('2026-07-01T00:00:00.000Z'),
    currentPeriodEnd: overrides.currentPeriodEnd ?? AMANHA,
    trialEndsAt: overrides.trialEndsAt ?? null,
    graceEndsAt: overrides.graceEndsAt ?? null,
    cancelledAt: null,
    createdAt: new Date('2026-07-01T00:00:00.000Z'),
    planVersion: {
      plan: { code: 'FOUNDATION_TRIAL' },
      entitlements: overrides.entitlements ?? [POS_CORE_SEMEADA],
    },
  };
}

/**
 * Client falso — so o Postgres e dublado.
 *
 * `findMany` devolve as linhas SEM aplicar o `where` de status do
 * `EntitlementsService`, e isso e de proposito: assim quem decide continua
 * sendo `isSubscriptionEffective` (o codigo real), e nao a minha emulacao do
 * filtro. Uma linha SUSPENDED chega ate o portao e e recusada pelo caminho
 * verdadeiro, nao por eu ter escondido a linha.
 */
function clientFalso(linhas: ReturnType<typeof assinatura>[]) {
  return {
    subscriptionOverride: {
      findFirst: () => Promise.resolve(null),
      findMany: () => Promise.resolve([]),
    },
    tenantSubscription: {
      findMany: () => Promise.resolve(linhas),
      findFirst: () => Promise.resolve(linhas[0] ?? null),
      count: () => Promise.resolve(linhas.length),
    },
  };
}

function portao(linhas: ReturnType<typeof assinatura>[]) {
  const db = clientFalso(linhas) as unknown as PrismaService;
  return new PosCoreGate(new EntitlementsService(db), db);
}

async function recusa(
  linhas: ReturnType<typeof assinatura>[],
  operation: PosCoreOperation = 'ORDER_OPEN',
): Promise<ForbiddenException | null> {
  try {
    await portao(linhas).assertCanStart('tenant-1', operation, AGORA);
    return null;
  } catch (erro) {
    if (erro instanceof ForbiddenException) return erro;
    throw erro;
  }
}

describe('o portao do produto (pos.core)', () => {
  describe('o furo de 25/08: trial vencido operava o PDV inteiro de graca', () => {
    it('trial VIGENTE abre pedido e caixa', async () => {
      const linhas = [
        assinatura({ status: SubscriptionStatus.TRIAL, trialEndsAt: AMANHA }),
      ];
      await expect(recusa(linhas, 'ORDER_OPEN')).resolves.toBeNull();
      await expect(recusa(linhas, 'CASH_REGISTER_OPEN')).resolves.toBeNull();
    });

    it('trial VENCIDO fecha o PDV — o defeito que esta onda existe para matar', async () => {
      /*
       * Ate esta onda, este caso era impossivel de escrever com verdade: nao
       * havia linha de `pos.core` para o plano e nenhum servico de orders,
       * bills ou cash-registers perguntava nada ao EntitlementsService. A conta
       * seguia vendendo para sempre.
       */
      const erro = await recusa([
        assinatura({ status: SubscriptionStatus.TRIAL, trialEndsAt: ONTEM }),
      ]);
      expect(erro).toBeInstanceOf(ForbiddenException);
      expect(erro?.getResponse()).toMatchObject({
        code: POS_CORE_BLOCKED_CODE,
        capability: POS_CORE,
        operation: 'ORDER_OPEN',
      });
    });

    it('a recusa diz o que CONTINUA funcionando, e nao so o que parou', async () => {
      // Mensagem que so diz "bloqueado" faz o operador achar que o sistema
      // morreu e ligar para o suporte no meio do sabado.
      const erro = await recusa([
        assinatura({ status: SubscriptionStatus.TRIAL, trialEndsAt: ONTEM }),
      ]);
      const { message } = erro?.getResponse() as { message: string };
      expect(message).toContain('fechar a conta');
      expect(message).toContain('fechar o caixa');
      expect(message).toContain('relatorios');
    });
  });

  describe('a regua de inadimplencia NAO interrompe o turno', () => {
    /*
     * A politica de 25/08/2026 promete que em PAST_DUE, LIMITED e
     * SUSPENSION_SCHEDULED "a operacao continua integral: PDV, caixa, mesas,
     * pedidos". Ligar `pos.core` sem estes tres casos era o jeito mais facil de
     * quebrar essa promessa sem ninguem notar — a conta seria cortada no D+1.
     */
    it.each([
      ['PAST_DUE dentro da carencia', SubscriptionStatus.PAST_DUE],
      ['LIMITED (D+15)', SubscriptionStatus.LIMITED],
      ['SUSPENSION_SCHEDULED (D+25)', SubscriptionStatus.SUSPENSION_SCHEDULED],
    ])('%s continua abrindo pedido e caixa', async (_nome, status) => {
      const linhas = [assinatura({ status, graceEndsAt: AMANHA })];
      await expect(recusa(linhas, 'ORDER_OPEN')).resolves.toBeNull();
      await expect(recusa(linhas, 'CASH_REGISTER_OPEN')).resolves.toBeNull();
    });

    it('LIMITED e SUSPENSION_SCHEDULED operam mesmo com o PERIODO ja vencido', async () => {
      // Um inadimplente de quinze dias tem, por definicao, `currentPeriodEnd`
      // no passado. Se o portao olhasse o periodo antes do degrau, a promessa
      // de "operacao integral" morreria exatamente em quem ela protege.
      await expect(
        recusa([
          assinatura({
            status: SubscriptionStatus.LIMITED,
            currentPeriodEnd: ONTEM,
          }),
        ]),
      ).resolves.toBeNull();
    });

    it('carencia VENCIDA fecha', async () => {
      const erro = await recusa([
        assinatura({
          status: SubscriptionStatus.PAST_DUE,
          graceEndsAt: ONTEM,
        }),
      ]);
      expect(erro).toBeInstanceOf(ForbiddenException);
    });

    it.each([
      ['SUSPENDED', SubscriptionStatus.SUSPENDED],
      ['CANCELLED', SubscriptionStatus.CANCELLED],
    ])('%s fecha', async (_nome, status) => {
      await expect(recusa([assinatura({ status })])).resolves.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('os dois casos que falham ABERTO de proposito', () => {
    it('assinatura valida com plano SEM a linha de pos.core nao derruba quem paga', async () => {
      /*
       * `resolve` devolve `enabled: false` para capability sem linha — lado
       * seguro para um modulo opcional, catastrofico para o produto. Um plano
       * cadastrado sem a chave fecharia o PDV de um cliente EM DIA, por uma
       * falha do NOSSO catalogo. O portao abre e grita no log.
       */
      const linhas = [
        assinatura({
          status: SubscriptionStatus.ACTIVE,
          entitlements: [
            {
              capability: 'feature.delivery',
              enabled: true,
              limit: null,
              config: null,
            },
          ],
        }),
      ];
      await expect(recusa(linhas)).resolves.toBeNull();
    });

    it('tenant sem assinatura ALGUMA nao e cortado — nunca houve aviso', async () => {
      // Isso e furo de provisionamento, nao inadimplencia. Ninguem recebeu os
      // trinta dias de aviso porque nunca existiu contrato para vencer, e
      // cortar aqui e exatamente o corte abrupto que a doutrina proibe.
      await expect(recusa([])).resolves.toBeNull();
    });

    it('mas pos.core DESLIGADA de proposito no plano fecha', async () => {
      // Distingue "o catalogo esqueceu" de "o dono decidiu". A segunda e uma
      // decisao e tem de valer.
      const erro = await recusa([
        assinatura({
          status: SubscriptionStatus.ACTIVE,
          entitlements: [{ ...POS_CORE_SEMEADA, enabled: false }],
        }),
      ]);
      expect(erro).toBeInstanceOf(ForbiddenException);
    });
  });

  describe('a chave que o codigo pergunta e a chave que o banco recebe', () => {
    /*
     * O BLOCO QUE AS PROVAS ANTIGAS NAO TINHAM, e cuja ausencia deixou o furo
     * vivo por quatro dias com suite verde. Sem ele, tudo acima continua
     * passando com a migracao deletada — os casos mediriam apenas "capability
     * desconhecida vem desligada".
     */
    const migracoes = join(process.cwd(), 'prisma', 'migrations');
    /*
     * COMENTARIO FORA, E ISSO JA REPROVOU UMA VEZ AQUI. As migracoes desta casa
     * sao mais prosa do que SQL, e a primeira versao deste bloco acusou
     * `dunningRestricted` na propria frase que EXPLICA por que ele nao esta
     * ligado. Uma assercao que le comentario nao mede comportamento nenhum:
     * ela passaria com o INSERT deletado e o texto intacto.
     */
    const sqlDeTodas = readdirSync(migracoes)
      .filter((nome) => /^\d{14}_/.test(nome))
      .map((nome) =>
        readFileSync(join(migracoes, nome, 'migration.sql'), 'utf8')
          .split('\n')
          .filter((linha) => !linha.trimStart().startsWith('--'))
          .join('\n'),
      );

    it('alguma migracao semeia pos.core em PlanEntitlement', () => {
      const semeia = sqlDeTodas.filter(
        (sql) =>
          sql.includes('"PlanEntitlement"') && sql.includes(`'${POS_CORE}'`),
      );
      expect(semeia.length).toBeGreaterThan(0);
    });

    it('a semente alcanca TODA PlanVersion, e nao dois planos escolhidos a mao', () => {
      /*
       * Restringir por codigo de plano deixaria qualquer outra PlanVersion sem
       * a chave — e, com o portao ligado, um plano sem a chave e um plano que
       * fecha o PDV de quem esta pagando.
       */
      const semente = sqlDeTodas.find(
        (sql) =>
          sql.includes('"PlanEntitlement"') && sql.includes(`'${POS_CORE}'`),
      );
      expect(semente).toContain('FROM "PlanVersion"');
      expect(semente).not.toMatch(/WHERE[\s\S]*"code"\s*=/);
    });

    it('a semente NAO marca pos.core como dunningRestricted', () => {
      // `dunningRestricted` desliga a capability na carencia. Em `pos.core`
      // isso derrubaria o PDV no D+1 — o oposto exato da politica.
      const semente = sqlDeTodas.find(
        (sql) =>
          sql.includes('"PlanEntitlement"') && sql.includes(`'${POS_CORE}'`),
      );
      expect(semente).not.toContain('dunningRestricted');
    });
  });
});
