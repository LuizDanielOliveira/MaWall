import { SubscriptionStatus } from '@prisma/client';
import {
  assertSubscriptionTransition,
  EXPANSION_BLOCKED_STATUSES,
  LIVE_SUBSCRIPTION_STATUSES,
  OPERATING_SUBSCRIPTION_STATUSES,
} from './commercial.types';
import {
  DUNNING_CANCELLATION_DAY,
  DUNNING_GRACE_DAYS,
  DUNNING_LIMITED_DAY,
  DUNNING_RETRY_OFFSETS_DAYS,
  DUNNING_STRONG_ALERT_DAY,
  DUNNING_SUSPENSION_DAY,
  DUNNING_SUSPENSION_NOTICE_DAY,
} from './subscription-lifecycle.service';
import { subscriptionAccess } from './subscription-access';

/*
 * A REGUA DE INADIMPLENCIA — o que ela promete, e o que aconteceria sem estes
 * casos.
 *
 * A politica aprovada em 25/08/2026 vai de D-7 a D+60 e diz, com todas as
 * letras, que em `LIMITED` (D+15) e `SUSPENSION_SCHEDULED` (D+25) "a operacao
 * continua integral: PDV, caixa, mesas, pedidos, link publico, KDS, impressao,
 * pagamentos". Um mapeamento adversarial do codigo mostrou que a implementacao
 * OBVIA faria o oposto exato disso, por seis caminhos independentes — todos
 * silenciosos, nenhum com teste vermelho.
 *
 * Estes casos existem para que a distancia entre a politica escrita e o
 * comportamento real seja medida, e nao presumida.
 */

const AGORA = new Date('2026-08-25T12:00:00.000Z');

function assinatura(overrides: {
  status: SubscriptionStatus;
  currentPeriodEnd?: Date;
  graceEndsAt?: Date | null;
}) {
  return {
    status: overrides.status,
    startsAt: new Date('2026-07-01T00:00:00.000Z'),
    currentPeriodStart: new Date('2026-07-01T00:00:00.000Z'),
    currentPeriodEnd:
      overrides.currentPeriodEnd ?? new Date('2026-09-30T00:00:00.000Z'),
    trialEndsAt: null,
    graceEndsAt:
      overrides.graceEndsAt === undefined
        ? new Date('2026-09-15T00:00:00.000Z')
        : overrides.graceEndsAt,
  };
}

describe('a regua de inadimplencia', () => {
  describe('os numeros sao os do dono, e nao os que estavam no codigo', () => {
    it('os degraus batem com a politica escrita', () => {
      // Os numeros anteriores (carencia de 7 dias, suspensao ao fim dela) nao
      // tinham dono: estavam no codigo e ninguem os decidiu. Estes foram
      // decididos, e este caso e onde a decisao vira lei executavel.
      expect(DUNNING_RETRY_OFFSETS_DAYS).toEqual([1, 3, 5]);
      expect(DUNNING_STRONG_ALERT_DAY).toBe(7);
      expect(DUNNING_LIMITED_DAY).toBe(15);
      expect(DUNNING_SUSPENSION_NOTICE_DAY).toBe(25);
      expect(DUNNING_SUSPENSION_DAY).toBe(30);
      expect(DUNNING_CANCELLATION_DAY).toBe(60);
    });

    it('a carencia termina na SUSPENSAO, e nao no primeiro degrau', () => {
      /*
       * `graceEndsAt` e lido pelo portao como o instante em que o ramo
       * `PAST_DUE` deixa de conceder acesso — ou seja, e a rede quando o
       * relogio falha. Se apontasse para D+15, uma conta cujo tick nao rodou
       * seria cortada QUINZE DIAS antes da data prometida ao restaurante, por
       * um caminho que ninguem relacionaria com o job parado.
       */
      expect(DUNNING_GRACE_DAYS).toBe(DUNNING_SUSPENSION_DAY);
    });

    it('os degraus so avancam, nunca se cruzam', () => {
      const ordem = [
        ...DUNNING_RETRY_OFFSETS_DAYS,
        DUNNING_STRONG_ALERT_DAY,
        DUNNING_LIMITED_DAY,
        DUNNING_SUSPENSION_NOTICE_DAY,
        DUNNING_SUSPENSION_DAY,
        DUNNING_CANCELLATION_DAY,
      ];
      expect(ordem).toEqual([...ordem].sort((a, b) => a - b));
    });
  });

  describe('a operacao continua — o coracao da politica', () => {
    it.each([
      SubscriptionStatus.LIMITED,
      SubscriptionStatus.SUSPENSION_SCHEDULED,
    ])('%s CONCEDE acesso', (status) => {
      /*
       * Este e O caso. Se ele ficar vermelho, o restaurante para de vender no
       * dia em que a politica manda que continue vendendo.
       */
      const acesso = subscriptionAccess(assinatura({ status }), AGORA);
      expect(acesso.effective).toBe(true);
      // E o ROTULO tem de ser proprio: cair no catch-all de 'ACTIVE' faria o
      // painel exibir uma conta saudavel a quinze dias — ou a cinco — do corte.
      expect(acesso.state).toBe(status);
    });

    it.each([
      SubscriptionStatus.LIMITED,
      SubscriptionStatus.SUSPENSION_SCHEDULED,
    ])('%s concede MESMO com o periodo vencido', (status) => {
      /*
       * A armadilha menos obvia da regua inteira.
       *
       * O ramo `PAST_DUE` ignora `currentPeriodEnd` DE PROPOSITO ("o periodo
       * pode ja ter vencido: e justamente o motivo de existir carencia"). Sem
       * ramo proprio, os degraus novos cairiam no teste de periodo la embaixo e
       * o portao fecharia por periodo vencido — cortando a operacao exatamente
       * onde a politica manda que ela continue, e por um caminho que ninguem
       * relacionaria com a promocao de D+1 para D+15.
       */
      const acesso = subscriptionAccess(
        assinatura({
          status,
          currentPeriodEnd: new Date('2026-08-01T00:00:00.000Z'),
        }),
        AGORA,
      );
      expect(acesso.effective).toBe(true);
    });

    it('SUSPENDED continua bloqueando — o corte comeca ali', () => {
      const acesso = subscriptionAccess(
        assinatura({ status: SubscriptionStatus.SUSPENDED }),
        AGORA,
      );
      expect(acesso.effective).toBe(false);
      expect(acesso.state).toBe('SUSPENDED');
    });
  });

  describe('as tres listas dizem coisas diferentes, e e por isso que sao tres', () => {
    it('VIVO e tudo que nao acabou', () => {
      expect([...LIVE_SUBSCRIPTION_STATUSES].sort()).toEqual(
        Object.values(SubscriptionStatus)
          .filter((status) => status !== SubscriptionStatus.CANCELLED)
          .sort(),
      );
    });

    it('OPERANDO exclui suspenso e cancelado, e mais nada', () => {
      // A regra para entrar nao e "esta em dia": e "a operacao continua".
      expect([...OPERATING_SUBSCRIPTION_STATUSES].sort()).toEqual(
        [
          SubscriptionStatus.TRIAL,
          SubscriptionStatus.ACTIVE,
          SubscriptionStatus.PAST_DUE,
          SubscriptionStatus.LIMITED,
          SubscriptionStatus.SUSPENSION_SCHEDULED,
        ].sort(),
      );
    });

    it('EXPANSAO bloqueada comeca em LIMITED — que e o proposito dele existir', () => {
      expect([...EXPANSION_BLOCKED_STATUSES].sort()).toEqual(
        [
          SubscriptionStatus.LIMITED,
          SubscriptionStatus.SUSPENSION_SCHEDULED,
          SubscriptionStatus.SUSPENDED,
        ].sort(),
      );
      // O ponto da separacao: `PAST_DUE` opera E expande; `LIMITED` opera e NAO
      // expande. Se as duas listas coincidissem, um dos dois estados seria
      // supérfluo.
      expect(EXPANSION_BLOCKED_STATUSES).not.toContain(
        SubscriptionStatus.PAST_DUE,
      );
      expect(OPERATING_SUBSCRIPTION_STATUSES).toContain(
        SubscriptionStatus.LIMITED,
      );
    });
  });

  describe('as transicoes da regua', () => {
    it('a regua inteira e percorrivel, degrau a degrau', () => {
      const caminho: SubscriptionStatus[] = [
        SubscriptionStatus.ACTIVE,
        SubscriptionStatus.PAST_DUE,
        SubscriptionStatus.LIMITED,
        SubscriptionStatus.SUSPENSION_SCHEDULED,
        SubscriptionStatus.SUSPENDED,
        SubscriptionStatus.CANCELLED,
      ];
      for (let i = 0; i < caminho.length - 1; i += 1) {
        expect(() =>
          assertSubscriptionTransition(caminho[i], caminho[i + 1]),
        ).not.toThrow();
      }
    });

    it('pagar volta para ACTIVE de qualquer degrau', () => {
      // O unico caminho de volta que existe, e ele existe de todos os degraus:
      // uma conta que quita em D+27 nao pode continuar limitada.
      for (const de of [
        SubscriptionStatus.PAST_DUE,
        SubscriptionStatus.LIMITED,
        SubscriptionStatus.SUSPENSION_SCHEDULED,
        SubscriptionStatus.SUSPENDED,
      ]) {
        expect(() =>
          assertSubscriptionTransition(de, SubscriptionStatus.ACTIVE),
        ).not.toThrow();
      }
    });

    it('o relogio parado nao imuniza: os pulos existem', () => {
      // Um tick que ficou horas parado tem de conseguir atravessar a regua
      // inteira, em vez de andar um degrau por minuto com o cliente ja passado
      // da data prometida.
      expect(() =>
        assertSubscriptionTransition(
          SubscriptionStatus.PAST_DUE,
          SubscriptionStatus.SUSPENSION_SCHEDULED,
        ),
      ).not.toThrow();
      expect(() =>
        assertSubscriptionTransition(
          SubscriptionStatus.LIMITED,
          SubscriptionStatus.SUSPENDED,
        ),
      ).not.toThrow();
    });

    it('a regua nao regride', () => {
      // Mesma regra que ja governava SUSPENDED: so se avanca, ou se paga.
      expect(() =>
        assertSubscriptionTransition(
          SubscriptionStatus.LIMITED,
          SubscriptionStatus.PAST_DUE,
        ),
      ).toThrow();
      expect(() =>
        assertSubscriptionTransition(
          SubscriptionStatus.SUSPENSION_SCHEDULED,
          SubscriptionStatus.LIMITED,
        ),
      ).toThrow();
    });

    it('ninguem volta para TRIAL, e CANCELLED continua terminal', () => {
      for (const de of [
        SubscriptionStatus.LIMITED,
        SubscriptionStatus.SUSPENSION_SCHEDULED,
      ]) {
        expect(() =>
          assertSubscriptionTransition(de, SubscriptionStatus.TRIAL),
        ).toThrow();
        expect(() =>
          assertSubscriptionTransition(SubscriptionStatus.CANCELLED, de),
        ).toThrow();
      }
    });
  });
});
