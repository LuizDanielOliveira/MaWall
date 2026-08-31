import { TenantLifecycleStatus } from '@prisma/client';
import {
  channelPollingBlock,
  channelPollingVerdict,
  channelStoreAutoCloseArmed,
  channelStoreClosureWindow,
  CHANNEL_STORE_AUTO_CLOSE_ENV,
  CHANNEL_STORE_CLOSURE_DESCRIPTION,
  CHANNEL_STORE_CLOSURE_MINUTES,
  planChannelStoreClosure,
  readChannelStoreClosure,
  type ChannelStoreClosureRecord,
} from './channel-account-quiesce';

/*
 * =============================================================================
 * O NUCLEO PURO DOS DOIS ITENS DO IFOOD (30/08/2026)
 * =============================================================================
 *
 * (A) a loja continua ABERTA no parceiro depois de a conta ser cortada, e o
 *     consumidor segue pedindo comida que ninguem vai fazer;
 * (B) a corrida de polling continua GASTANDO o orcamento de requisicoes do
 *     aplicativo — compartilhado por todos os clientes — para uma conta que a
 *     plataforma cortou.
 *
 * Tudo aqui e decisao pura: nenhuma chamada ao parceiro, nenhum banco, nenhum
 * relogio proprio. O que toca o mundo (kill switch, adapter, pendencia) e
 * provado no `integration-sync.service.spec.ts`, contra o mesmo plano.
 */

const NOW_MS = Date.parse('2026-08-30T12:00:00.000Z');

describe('channelPollingBlock — o eixo administrativo, e o desconhecido', () => {
  /*
   * O CONTROLE. Sem ele, "SUSPENDED bloqueia" seria tautologia: uma funcao que
   * devolvesse bloqueio para TUDO passaria naquele teste e destruiria a frota.
   */
  it('conta ACTIVE nao bloqueia (a funcao nao e um carimbo de bloqueio)', () => {
    expect(channelPollingBlock(TenantLifecycleStatus.ACTIVE)).toBeNull();
  });

  it.each([
    [TenantLifecycleStatus.SUSPENDED, 'SUSPENDED'],
    [TenantLifecycleStatus.INACTIVE, 'INACTIVE'],
    [TenantLifecycleStatus.ANONYMIZED, 'ANONYMIZED'],
  ])('degrau %s bloqueia e nomeia o estado', (status, expected) => {
    expect(channelPollingBlock(status)).toEqual({ accountState: expected });
  });

  /*
   * A ASSIMETRIA DELIBERADA em relacao ao portao do storefront, que falha
   * FECHADO no desconhecido. La o custo do fail-closed e recusar um pedido;
   * aqui seria tirar do ar uma loja saudavel — e a leitura que alimenta esta
   * funcao e um MAPA montado de um `findMany` em lote, cujo erro de montagem
   * devolveria "desconhecido" para a frota INTEIRA de uma vez.
   */
  it('tenant nao resolvido no lote vale POLL, nunca silencio', () => {
    expect(channelPollingBlock(undefined)).toBeNull();
  });
});

describe('channelPollingVerdict — POLL, DRAIN e QUIESCE', () => {
  const bloqueada = { accountState: 'SUSPENDED' as const };

  it('conta saudavel: POLL, com qualquer numero de pedidos em voo', () => {
    expect(channelPollingVerdict(null, 0)).toEqual({ action: 'POLL' });
    expect(channelPollingVerdict(null, 7)).toEqual({ action: 'POLL' });
  });

  it('conta cortada e nada em voo: QUIESCE — o polling para', () => {
    expect(channelPollingVerdict(bloqueada, 0)).toEqual({
      action: 'QUIESCE',
      accountState: 'SUSPENDED',
    });
  });

  /*
   * "Recusa o NOVO, nunca abandona o que ja existe." O polling e o canal por
   * onde chegam CAN, CON e CFM dos pedidos JA materializados: parar com pedido
   * em voo deixaria a conta aberta, o insumo fora do estoque e o estorno sem
   * abrir — em silencio.
   */
  it('conta cortada COM pedido em voo: DRAIN — o polling continua', () => {
    expect(channelPollingVerdict(bloqueada, 3)).toEqual({
      action: 'DRAIN',
      accountState: 'SUSPENDED',
      inFlight: 3,
    });
  });

  it('contagem impossivel (NaN, negativa) tambem DRENA: na duvida, gasta a chamada', () => {
    expect(channelPollingVerdict(bloqueada, Number.NaN).action).toBe('DRAIN');
    expect(channelPollingVerdict(bloqueada, -1).action).toBe('DRAIN');
  });
});

describe('channelStoreAutoCloseArmed — a chave do dono nasce desligada', () => {
  it('ambiente sem a chave: desarmado', () => {
    expect(channelStoreAutoCloseArmed({})).toBe(false);
  });

  /*
   * `Boolean('false')` e `true`. Uma variavel de ambiente que chega como a
   * string "false" nao pode ligar uma acao que fecha a loja de um cliente.
   */
  it.each(['false', 'FALSE', 'True', '1', 'sim', ''])(
    'valor %p NAO arma',
    (value) => {
      expect(
        channelStoreAutoCloseArmed({ [CHANNEL_STORE_AUTO_CLOSE_ENV]: value }),
      ).toBe(false);
    },
  );

  it('so o literal "true" arma (com espaco em volta tolerado)', () => {
    expect(
      channelStoreAutoCloseArmed({ [CHANNEL_STORE_AUTO_CLOSE_ENV]: 'true' }),
    ).toBe(true);
    expect(
      channelStoreAutoCloseArmed({ [CHANNEL_STORE_AUTO_CLOSE_ENV]: ' true ' }),
    ).toBe(true);
  });
});

describe('planChannelStoreClosure — fechar a loja e uma acao sobre a receita de outra pessoa', () => {
  const base = {
    blocked: true,
    armed: false,
    mayCommandProvider: true,
    adapterSupportsInterruption: true,
    closedByUs: null as ChannelStoreClosureRecord | null,
    nowMs: NOW_MS,
  };
  const nossaPausa: ChannelStoreClosureRecord = {
    interruptionId: 'int-1',
    expiresAtMs: NOW_MS + 60_000,
  };

  it('conta saudavel e loja intocada: nada a fazer', () => {
    expect(planChannelStoreClosure({ ...base, blocked: false })).toEqual({
      action: 'NONE',
      reason: 'ACCOUNT_HEALTHY',
    });
  });

  /*
   * O PADRAO. Nao ha nenhum precedente nesta casa de acao automatica para fora
   * sobre a receita de um cliente: `pollingIntervalSecondsFor` recusa recuar
   * sozinho, `REQUEST_DRIVER` recusa retentativa automatica,
   * `REPORT_GOING_TO_ORIGIN` existe sem gatilho, o `TenantLifecycleService`
   * exige step-up e motivo escrito, e o proprio portao de conta declara que
   * "NAO ENFILEIRA CANCELAMENTO NO PARCEIRO".
   */
  it('conta cortada e chave desligada: OFERECE, nao fecha', () => {
    expect(planChannelStoreClosure(base)).toEqual({
      action: 'OFFER',
      reason: 'NOT_ARMED',
    });
  });

  it('conta cortada e chave ARMADA: fecha, com a janela maxima do parceiro', () => {
    expect(planChannelStoreClosure({ ...base, armed: true })).toEqual({
      action: 'CLOSE',
      description: CHANNEL_STORE_CLOSURE_DESCRIPTION,
      minutes: CHANNEL_STORE_CLOSURE_MINUTES,
    });
    // 7 dias e o TETO do parceiro, e ele e escolhido por aritmetica de
    // politica: a janela maxima e a que produz MENOS escritas no endpoint
    // medido `interruptions` para cobrir o mesmo periodo de suspensao.
    expect(CHANNEL_STORE_CLOSURE_MINUTES).toBe(10_080);
  });

  it('o motivo visivel no Portal do Parceiro nao conta a vida comercial do cliente', () => {
    expect(CHANNEL_STORE_CLOSURE_DESCRIPTION).not.toMatch(
      /suspens|assinatur|inadimpl|conta/i,
    );
  });

  it('chave armada mas kill switch nega COMMAND_PROVIDER: volta a OFERECER', () => {
    expect(
      planChannelStoreClosure({
        ...base,
        armed: true,
        mayCommandProvider: false,
      }),
    ).toEqual({ action: 'OFFER', reason: 'PROVIDER_COMMANDS_BLOCKED' });
  });

  /*
   * Um clique que sempre falha e pior que nenhum botao — a mesma razao pela
   * qual o painel esconde "Reabrir agora" numa pausa `reopenable:false`.
   */
  it('provedor sem instrumento de pausa nao gera nem oferta', () => {
    expect(
      planChannelStoreClosure({
        ...base,
        armed: true,
        adapterSupportsInterruption: false,
      }),
    ).toEqual({ action: 'NONE', reason: 'ADAPTER_UNSUPPORTED' });
  });

  /*
   * A REGRA DE NAO BRIGAR COM A MAO DO OPERADOR. Se ele (ou o suporte do
   * parceiro) remover a nossa pausa, NAO re-fechamos dentro da janela. Sem
   * esta regra existiria um laco de POST contra um DELETE humano — escrita
   * recorrente num endpoint que a politica mede em 2%, contra o aplicativo
   * inteiro.
   */
  it('ja fechamos e a janela ainda vale: nada — nem com a chave armada', () => {
    expect(
      planChannelStoreClosure({
        ...base,
        armed: true,
        closedByUs: nossaPausa,
      }),
    ).toEqual({ action: 'NONE', reason: 'ALREADY_CLOSED' });
  });

  it('janela vencida: renova (a pausa do parceiro expira em 7 dias)', () => {
    expect(
      planChannelStoreClosure({
        ...base,
        armed: true,
        closedByUs: { interruptionId: 'int-1', expiresAtMs: NOW_MS - 1 },
      }).action,
    ).toBe('CLOSE');
  });

  /*
   * A VOLTA E OBRIGATORIA E NAO DEPENDE DA CHAVE. `SUSPENDED` reverte com um
   * clique; uma loja que ficasse fechada depois da reativacao seria receita
   * perdida por uma decisao NOSSA. Desarmar a chave nao pode deixar uma loja
   * fechada para sempre.
   */
  it('conta reativada: REABRE a pausa que criamos, mesmo com a chave desligada', () => {
    expect(
      planChannelStoreClosure({
        ...base,
        blocked: false,
        armed: false,
        closedByUs: nossaPausa,
      }),
    ).toEqual({ action: 'REOPEN', interruptionId: 'int-1' });
  });

  it('reabertura barrada pelo kill switch nao vira oferta: a pausa expira sozinha', () => {
    expect(
      planChannelStoreClosure({
        ...base,
        blocked: false,
        closedByUs: nossaPausa,
        mayCommandProvider: false,
      }),
    ).toEqual({ action: 'NONE', reason: 'PROVIDER_COMMANDS_BLOCKED' });
  });
});

describe('readChannelStoreClosure — o id da pausa e a unica forma de reabrir', () => {
  it('registro integro volta inteiro', () => {
    expect(
      readChannelStoreClosure({ interruptionId: 'int-9', expiresAtMs: 42 }),
    ).toEqual({ interruptionId: 'int-9', expiresAtMs: 42 });
  });

  /*
   * Registro ilegivel vale "nao fechamos": no maximo uma pausa nova daqui a 7
   * dias, e NUNCA uma reabertura com um id inventado.
   */
  it.each([
    null,
    undefined,
    'texto',
    [],
    {},
    { interruptionId: '', expiresAtMs: 1 },
    { interruptionId: 'int-1' },
    { interruptionId: 'int-1', expiresAtMs: 'amanha' },
    { interruptionId: 'int-1', expiresAtMs: Number.NaN },
  ])('valor %p nao vira registro', (value) => {
    expect(readChannelStoreClosure(value)).toBeNull();
  });
});

describe('channelStoreClosureWindow', () => {
  it('a janela sai em ISO e o vencimento bate com os minutos pedidos', () => {
    expect(channelStoreClosureWindow(NOW_MS, 10)).toEqual({
      start: '2026-08-30T12:00:00.000Z',
      end: '2026-08-30T12:10:00.000Z',
      expiresAtMs: NOW_MS + 600_000,
    });
  });

  it('sem minutos explicitos usa o teto do parceiro', () => {
    expect(channelStoreClosureWindow(NOW_MS).expiresAtMs).toBe(
      NOW_MS + CHANNEL_STORE_CLOSURE_MINUTES * 60_000,
    );
  });
});
