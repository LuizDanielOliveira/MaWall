import type { ConfigService } from '@nestjs/config';
import type { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import {
  CheckoutAttemptGuardService,
  PublicCheckoutAttemptsExceededException,
  type CheckoutScope,
} from './checkout-attempt-guard.service';
import { MemoryQuoteQuotaStore } from '../common/quota-window.store';

/**
 * ANTIFRAUDE DO PAGAMENTO NO LINK PÚBLICO — o teto por origem e o detector de
 * recusa em série.
 *
 * As duas contagens usam o MESMO contador da cota de cotação
 * (`MemoryQuoteQuotaStore` aqui, o de Redis em produção), e os testes usam o
 * contador de verdade em vez de um dublê. É de propósito: metade do que este
 * serviço afirma é sobre COMO ele lê o contador — em especial que o patamar do
 * detector se lê em `used` e não em `allowed` —, e um dublê que devolve o que
 * o teste quiser não prova nada sobre essa leitura.
 */

const LOJA: CheckoutScope = { tenantId: 'tenant-1', branchId: 'branch-1' };
const OUTRA_LOJA: CheckoutScope = {
  tenantId: 'tenant-1',
  branchId: 'branch-2',
};

type PressaoDeCartao = {
  scope: CheckoutScope;
  observed: { declines: number; windowMs: number; resetInMs: number };
};

function montar() {
  const avisos: PressaoDeCartao[] = [];

  const signals = {
    cardTestingSuspected: jest.fn(
      (scope: CheckoutScope, observed: PressaoDeCartao['observed']) => {
        avisos.push({ scope, observed });
      },
    ),
  } as unknown as PublicStorefrontSignalsService;

  const config = {
    get: (key: string) =>
      key === 'PUBLIC_STORE_TOKEN_SECRET' ? 'sal-de-teste' : undefined,
  } as unknown as ConfigService;

  const store = new MemoryQuoteQuotaStore();
  const guard = new CheckoutAttemptGuardService(store, signals, config);

  return { guard, avisos, signals, store };
}

describe('teto de tentativas de pagamento por origem', () => {
  it('deixa passar as quatro primeiras tentativas da mesma origem', async () => {
    // Quatro cabe em quem erra o CVV e depois troca de cartao. Apertar mais
    // transformaria o cliente legitimo em vitima da defesa.
    const { guard } = montar();

    for (let i = 0; i < 4; i += 1) {
      await expect(
        guard.assertWithinAttempts(LOJA, '203.0.113.7'),
      ).resolves.toBeUndefined();
    }
  });

  it('recusa a quinta com 429 e um tempo de espera util', async () => {
    const { guard } = montar();
    for (let i = 0; i < 4; i += 1) {
      await guard.assertWithinAttempts(LOJA, '203.0.113.7');
    }

    const erro = await guard
      .assertWithinAttempts(LOJA, '203.0.113.7')
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(PublicCheckoutAttemptsExceededException);
    const recusa = erro as PublicCheckoutAttemptsExceededException;
    expect(recusa.getStatus()).toBe(429);
    // 429 e nao 503: o problema e a TAXA DESTA ORIGEM, e nao a loja sem
    // capacidade. Trocar os dois mandaria o cliente esperar pela loja quando e
    // ele quem precisa parar.
    expect(recusa.retryAfterSeconds).toBeGreaterThan(0);
    // Nunca zero: zero devolveria o cliente direto para a mesma recusa.
    expect((recusa.getResponse() as { code: string }).code).toBe(
      'PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED',
    );
  });

  it('origens diferentes nao dividem o teto', async () => {
    // Sem isto, uma loja movimentada fecharia o pagamento online para todo
    // mundo assim que quatro clientes distintos pagassem — a defesa viraria a
    // maior causa de venda perdida do dia.
    const { guard } = montar();
    for (let i = 0; i < 4; i += 1) {
      await guard.assertWithinAttempts(LOJA, '203.0.113.7');
    }

    await expect(
      guard.assertWithinAttempts(LOJA, '198.51.100.9'),
    ).resolves.toBeUndefined();
  });

  it('IPv6 que gira o endereco dentro do MESMO /64 continua sendo a mesma origem (seg m10)', async () => {
    // Quem testa cartao pela rede movel ganha um endereco temporario novo a
    // cada tentativa; contado por /128, cada uma nasceria com o teto zerado.
    const { guard } = montar();
    for (let i = 0; i < 4; i += 1) {
      await guard.assertWithinAttempts(LOJA, `2804:1b3:a:b::${i + 1}`);
    }

    await expect(
      guard.assertWithinAttempts(LOJA, '2804:1b3:a:b:ffff:eeee:dddd:cccc'),
    ).rejects.toBeInstanceOf(PublicCheckoutAttemptsExceededException);
    // O /64 vizinho e outra linha.
    await expect(
      guard.assertWithinAttempts(LOJA, '2804:1b3:a:c::1'),
    ).resolves.toBeUndefined();
  });

  it('a mesma origem em lojas diferentes conta separado', async () => {
    // O sal do hash inclui a filial: alem de separar os tetos, isso impede
    // correlacionar o mesmo visitante entre lojas a partir das chaves do Redis.
    const { guard } = montar();
    for (let i = 0; i < 4; i += 1) {
      await guard.assertWithinAttempts(LOJA, '203.0.113.7');
    }

    await expect(
      guard.assertWithinAttempts(OUTRA_LOJA, '203.0.113.7'),
    ).resolves.toBeUndefined();
  });

  it('o IP nao aparece em claro na chave do contador', async () => {
    // IP e dado pessoal sob a LGPD. Reconhecer um repetidor nao exige guardar o
    // endereco de ninguem — e a chave do Redis e um lugar de onde dado vaza sem
    // que ninguem perceba.
    const { guard, store } = montar();
    const reserve = jest.spyOn(store, 'reserve');

    await guard.assertWithinAttempts(LOJA, '203.0.113.7');

    const chave = reserve.mock.calls[0]?.[0] ?? '';
    expect(chave).not.toContain('203.0.113.7');
    expect(chave).toContain(LOJA.branchId);
  });

  it('o teto por origem NAO dispara alerta — a defesa nao vira arma', async () => {
    /*
     * A licao do AF3, aplicada onde ela ainda nao tinha sido. Um contador POR
     * ORIGEM pode somar as proprias tentativas recusadas porque so fecha a
     * porta para quem esta batendo nela. O que ele nao pode fazer e acordar o
     * operador: senao bastaria um robo barato disparar de um IP para encher a
     * central de alerta e esconder o resto.
     */
    const { guard, avisos } = montar();

    for (let i = 0; i < 12; i += 1) {
      await guard.assertWithinAttempts(LOJA, '203.0.113.7').catch(() => {});
    }

    expect(avisos).toHaveLength(0);
  });
});

describe('detector de recusa em serie (teste de cartao)', () => {
  it('fica calado nas quatro primeiras recusas da loja', async () => {
    // Loja normal recusa cartao de vez em quando (limite estourado, cartao
    // vencido). Alertar nisso ensinaria o operador a ignorar o alerta, que e o
    // unico jeito de perder um alerta para sempre.
    const { guard, avisos } = montar();

    for (let i = 0; i < 4; i += 1) {
      await guard.recordOnlinePaymentDecline(LOJA);
    }

    expect(avisos).toHaveLength(0);
  });

  it('dispara EXATAMENTE na quinta recusa, e nao na sexta', async () => {
    /*
     * O erro de um que este teste prende: `reserve` so incrementa enquanto
     * cabe, entao na chamada que ATINGE o patamar ele ainda responde
     * `allowed: true`, e so a seguinte vem recusada. Um detector que olhasse
     * `allowed` dispararia na SEXTA recusa de um patamar de cinco — sem que
     * nenhum teste do contador ficasse vermelho, porque o contador esta certo.
     */
    const { guard, avisos } = montar();

    for (let i = 0; i < 4; i += 1) {
      await guard.recordOnlinePaymentDecline(LOJA);
    }
    expect(avisos).toHaveLength(0);

    await guard.recordOnlinePaymentDecline(LOJA);

    expect(avisos).toHaveLength(1);
    expect(avisos[0]?.observed.declines).toBe(5);
  });

  it('leva o escopo da loja e a janela observada para o alerta', async () => {
    const { guard, avisos } = montar();
    for (let i = 0; i < 5; i += 1) {
      await guard.recordOnlinePaymentDecline(LOJA);
    }

    expect(avisos[0]?.scope).toEqual(LOJA);
    expect(avisos[0]?.observed.windowMs).toBe(600_000);
    // `resetInMs` sai da MESMA reserva que decidiu: e ele que permite ao motor
    // de varredura, em outro processo, resolver o alerta sozinho quando a
    // janela passar.
    expect(avisos[0]?.observed.resetInMs).toBeGreaterThan(0);
  });

  it('continua avisando enquanto o ataque durar', async () => {
    // Depois do patamar a reserva passa a ser negada, e `used` fica cravado no
    // teto. O detector precisa seguir emitindo — quem decide nao repetir a
    // escrita e a trava de uma por minuto do servico de alertas, e nao este.
    const { guard, avisos } = montar();

    for (let i = 0; i < 8; i += 1) {
      await guard.recordOnlinePaymentDecline(LOJA);
    }

    expect(avisos.length).toBeGreaterThan(1);
  });

  it('recusas de lojas diferentes nao se somam', async () => {
    // Somar entre filiais faria uma plataforma com muitas lojas pequenas
    // disparar alerta sem que nenhuma delas estivesse sob ataque — e mandaria o
    // alerta para o dono errado.
    const { guard, avisos } = montar();

    for (let i = 0; i < 4; i += 1) {
      await guard.recordOnlinePaymentDecline(LOJA);
      await guard.recordOnlinePaymentDecline(OUTRA_LOJA);
    }

    expect(avisos).toHaveLength(0);
  });

  it('nunca lanca, mesmo com o contador quebrado', async () => {
    /*
     * Este metodo roda no caminho que esta respondendo ao cliente sobre uma
     * cobranca. Perder o alerta e ruim; perder a venda por causa do alerta e
     * pior.
     */
    const { guard, store, avisos } = montar();
    jest
      .spyOn(store, 'reserve')
      .mockRejectedValue(new Error('redis fora do ar'));

    await expect(
      guard.recordOnlinePaymentDecline(LOJA),
    ).resolves.toBeUndefined();
    expect(avisos).toHaveLength(0);
  });

  it('nao lanca quando o proprio aviso quebra', async () => {
    // O canal de alerta e escrita em banco. Se ele falhar, quem nao pode pagar
    // a conta e o pagamento que estava sendo processado.
    const { guard, signals } = montar();
    (signals.cardTestingSuspected as unknown as jest.Mock).mockImplementation(
      () => {
        throw new Error('central indisponivel');
      },
    );

    for (let i = 0; i < 4; i += 1) {
      await guard.recordOnlinePaymentDecline(LOJA);
    }

    await expect(
      guard.recordOnlinePaymentDecline(LOJA),
    ).resolves.toBeUndefined();
  });
});
