import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { PaymentTerminalsController } from './payment-terminals.controller';
import type { PaymentTerminalsService } from './payment-terminals.service';

/**
 * A PAREDE DE RELEASE DO PAREAMENTO — e por que ela precisa de prova propria.
 *
 * O QUE ACONTECEU. `TERMINAL_PAYMENTS` esta atras de BLK-TEF-001 e em producao
 * resolve `false` mesmo configurada `true`. A rota que COBRA na maquininha
 * respeitava isso desde o primeiro dia. As rotas de PAREAMENTO nao respeitavam
 * nada — e sao piores, porque tocam o aparelho: `pair` e `activate` chamam
 * `enableRemoteOrders`, um PATCH que troca o modo de operacao de uma maquininha
 * FISICA para "recebe ordem pela rede".
 *
 * O estrago de deixar isso escapar com a capacidade desligada e uma maquininha
 * que parou de funcionar do jeito normal para o lojista e que o nosso sistema
 * tambem nao pode usar — e ninguem desfaz isso remotamente: quem desfaz e
 * alguem indo ate o balcao.
 *
 * A regra ja estava escrita no repositorio, sobre o INT-01: "mesmo com
 * credencial e sync configurados, producao deve continuar sem efeito externo".
 * Bloqueio que deixa escapar efeito externo nao e bloqueio.
 *
 * A METADE QUE FICA DE FORA E TAO IMPORTANTE QUANTO. `panel` e `unpair`
 * continuam abertos de proposito: quem pareou um aparelho ANTES da parede subir
 * precisa conseguir ver e desfazer. Uma parede que tranca a porta de saida
 * junto e como se cria um estado do qual ninguem sai — e este arquivo afirma as
 * duas metades, porque so a primeira seria meia verdade.
 */
describe('parede de release do pareamento da maquininha', () => {
  const USER = {
    sub: 'u1',
    tenantId: 't1',
    branchId: 'b1',
    email: 'dono@casa.test',
    authVersion: 1,
  } as unknown as JwtPayload;

  function build(terminalPayments: 'true' | 'false', nodeEnv = 'test') {
    const terminals = {
      panel: jest.fn().mockResolvedValue({ terminals: [] }),
      discover: jest.fn().mockResolvedValue({ devices: [] }),
      pair: jest.fn().mockResolvedValue({ publicId: 'pt_1' }),
      activate: jest.fn().mockResolvedValue({ publicId: 'pt_1' }),
      unpair: jest.fn().mockResolvedValue({ ok: true }),
    };
    const controller = new PaymentTerminalsController(
      terminals as unknown as PaymentTerminalsService,
      new ConfigService({
        NODE_ENV: nodeEnv,
        TERMINAL_PAYMENTS: terminalPayments,
      }),
    );
    return { controller, terminals };
  }

  it('recusa 404 nas tres rotas que tocam o aparelho, sem chamar o servico', async () => {
    const { controller, terminals } = build('false');

    expect(() => controller.discover(USER)).toThrow(NotFoundException);
    expect(() =>
      controller.pair(USER, { deviceId: 'PAX-A910', label: 'Salao' }),
    ).toThrow(NotFoundException);
    expect(() => controller.activate(USER, 'pt_1')).toThrow(NotFoundException);

    /*
     * A recusa vem ANTES do servico, e nao depois. Um 404 devolvido depois de
     * `enableRemoteOrders` ja ter ido pela rede seria pior que nenhum: a tela
     * diria "nao existe" sobre um aparelho que acabou de mudar de modo.
     */
    expect(terminals.discover).not.toHaveBeenCalled();
    expect(terminals.pair).not.toHaveBeenCalled();
    expect(terminals.activate).not.toHaveBeenCalled();
  });

  it('deixa VER e DESFAZER passar com a parede de pe', async () => {
    const { controller, terminals } = build('false');

    await expect(controller.panel(USER)).resolves.toEqual({ terminals: [] });
    await expect(controller.unpair(USER, 'pt_1')).resolves.toEqual({
      ok: true,
    });

    expect(terminals.panel).toHaveBeenCalledTimes(1);
    expect(terminals.unpair).toHaveBeenCalledTimes(1);
  });

  it.each(['false', 'true'] as const)(
    'produção preserva o hard-off com TERMINAL_PAYMENTS=%s',
    (configured) => {
      const { controller, terminals } = build(configured, 'production');
      expect(() => controller.discover(USER)).toThrow(NotFoundException);
      expect(() =>
        controller.pair(USER, { deviceId: 'PAX-A910', label: 'Salao' }),
      ).toThrow(NotFoundException);
      expect(() => controller.activate(USER, 'pt_1')).toThrow(
        NotFoundException,
      );
      expect(terminals.discover).not.toHaveBeenCalled();
      expect(terminals.pair).not.toHaveBeenCalled();
      expect(terminals.activate).not.toHaveBeenCalled();
    },
  );

  it('com a capacidade ligada, as tres rotas chegam ao servico', async () => {
    const { controller, terminals } = build('true');

    await expect(controller.discover(USER)).resolves.toEqual({ devices: [] });
    await expect(
      controller.pair(USER, { deviceId: 'PAX-A910', label: 'Salao' }),
    ).resolves.toEqual({ publicId: 'pt_1' });
    await expect(controller.activate(USER, 'pt_1')).resolves.toEqual({
      publicId: 'pt_1',
    });

    expect(terminals.discover).toHaveBeenCalledTimes(1);
    expect(terminals.pair).toHaveBeenCalledTimes(1);
    expect(terminals.activate).toHaveBeenCalledTimes(1);
  });
});
