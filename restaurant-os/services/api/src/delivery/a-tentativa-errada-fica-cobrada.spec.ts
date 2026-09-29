import { HttpException } from '@nestjs/common';

import { CourierLinkPublicController } from './courier-link-public.controller';

/**
 * A TENTATIVA ERRADA FICA COBRADA — a unica protecao real contra adivinhar
 * seis digitos.
 *
 * O teto por IP nao protege: o `CheckoutAttemptGuard` desta casa ja documenta
 * que rotacao de origem o derrota. Quem segura de verdade e o contador POR
 * ENTREGA, que mora no banco e para em cinco.
 *
 * E ele depende de uma invariante que, ate este arquivo existir, vivia so num
 * comentario: o kernel de idempotencia roda o handler DENTRO da transacao
 * dele (`idempotency.service.ts` -> `prisma.$transaction`). Se o handler
 * LANCAR a recusa, o rollback leva junto o `deliveryCodeAttempts` que o
 * servico acabou de cobrar — e o contador nunca sai de zero. Seis digitos com
 * tentativas infinitas sao mil tentativas por minuto de um script.
 *
 * Por isso a rota `/code` NAO tem a forma das tres irmas: a recusa volta como
 * VALOR ate a borda, o kernel commita (tentativa cobrada + recibo gravado) e
 * so entao o controlador a relanca, ja fora da transacao.
 *
 * O PERIGO QUE ESTE ARQUIVO EXISTE PARA IMPEDIR: alguem "arruma" o handler
 * para `() => this.links.verifyDeliveryCode(...)`, que e exatamente a forma
 * das irmas e por isso parece limpeza. A tela continua igual, os outros testes
 * continuam verdes, e a unica protecao do codigo da porta morre em silencio.
 * Se este teste ficar vermelho, foi isso que aconteceu.
 */
describe('a tentativa errada fica cobrada', () => {
  type Handler = () => Promise<unknown>;

  /**
   * O kernel de mentira, com a UNICA propriedade que importa aqui: ele roda o
   * handler dentro de uma transacao e desfaz tudo se o handler lancar.
   */
  function kernelDeMentira() {
    const recibos = new Map<string, unknown>();
    const estado = { tentativas: 0, commits: 0, rollbacks: 0 };
    const idempotency = {
      async runTransactional(opts: {
        key: string;
        handler: Handler;
        serializeResult: (r: unknown) => unknown;
        replayResult: (s: unknown) => unknown;
      }) {
        if (recibos.has(opts.key)) {
          // Retentativa do MESMO envio: rele o recibo, nao reexecuta.
          return opts.replayResult(recibos.get(opts.key));
        }
        const antes = estado.tentativas;
        try {
          const resultado = await opts.handler();
          estado.commits += 1;
          recibos.set(opts.key, opts.serializeResult(resultado));
          return resultado;
        } catch (erro) {
          // O que a transacao real faz: desfaz a escrita do handler.
          estado.tentativas = antes;
          estado.rollbacks += 1;
          throw erro;
        }
      },
    };
    return { idempotency, estado };
  }

  const corrida = {
    tenantId: 't1',
    branchId: 'b1',
    courierId: 'c1',
    linkId: 'r1',
  } as never;

  function controlador(
    verify: () => Promise<void>,
    estado: { tentativas: number },
  ) {
    const links = {
      async verifyDeliveryCode() {
        // Toda chamada COBRA uma tentativa antes de decidir — e o que o
        // servico real faz, e e o que o rollback apagaria.
        estado.tentativas += 1;
        await verify();
        // O acerto devolve o desfecho, como o servico real (3.1).
        return { ok: true, restantes: 5, outcome: 'applied' };
      },
      readRun() {
        return Promise.resolve({ corrida: 'vista inteira' });
      },
      // O envelope antigo (sem tentativa) passa pela guarda de antes do
      // recibo (V3-MIG01): primeira saida, nada a recusar.
      assertLegacyStopCommandAllowed() {
        return Promise.resolve();
      },
    };
    return links;
  }

  function recusa(code: string, status: number) {
    return new HttpException({ code, message: code, restantes: 3 }, status);
  }

  it('codigo ERRADO: o handler devolve a recusa, o kernel commita, e a tentativa sobrevive', async () => {
    const { idempotency, estado } = kernelDeMentira();
    const links = controlador(() => {
      throw recusa('DELIVERY_CODE_WRONG', 400);
    }, estado);
    const ctrl = new CourierLinkPublicController(
      links as never,
      idempotency as never,
    );

    await expect(
      ctrl.code(corrida, 'd1', { code: '111111' }, 'courier.code.aaaa1111'),
    ).rejects.toMatchObject({ status: 400 });

    // O QUE ESTE TESTE PROTEGE: commit, nao rollback. Se o handler voltar a
    // lancar, estes tres numeros viram 0 / 1 / 0 e o contador zera.
    expect(estado.commits).toBe(1);
    expect(estado.rollbacks).toBe(0);
    expect(estado.tentativas).toBe(1);
  });

  it('codigo ESGOTADO: mesma regra — travar tambem precisa ficar gravado', async () => {
    const { idempotency, estado } = kernelDeMentira();
    const links = controlador(() => {
      throw recusa('DELIVERY_CODE_LOCKED', 409);
    }, estado);
    const ctrl = new CourierLinkPublicController(
      links as never,
      idempotency as never,
    );

    await expect(
      ctrl.code(corrida, 'd1', { code: '111111' }, 'courier.code.aaaa1111'),
    ).rejects.toMatchObject({ status: 409 });
    expect(estado.commits).toBe(1);
    expect(estado.rollbacks).toBe(0);
  });

  it('a retentativa do MESMO envio nao gasta uma segunda das cinco', async () => {
    const { idempotency, estado } = kernelDeMentira();
    const links = controlador(() => {
      throw recusa('DELIVERY_CODE_WRONG', 400);
    }, estado);
    const ctrl = new CourierLinkPublicController(
      links as never,
      idempotency as never,
    );

    const envio = () =>
      ctrl.code(corrida, 'd1', { code: '111111' }, 'courier.code.mesma0001');

    await expect(envio()).rejects.toMatchObject({ status: 400 });
    await expect(envio()).rejects.toMatchObject({ status: 400 });

    // Duas chamadas HTTP, UMA tentativa: e para isso que o recibo existe.
    expect(estado.tentativas).toBe(1);
  });

  it('erro que NAO e recusa continua subindo e desfazendo a transacao', async () => {
    const { idempotency, estado } = kernelDeMentira();
    // Entrega de outro entregador: 404. Nao ha desfecho para guardar, entao a
    // transacao TEM de voltar atras e a retentativa reexecutar.
    const links = controlador(() => {
      throw new HttpException({ code: 'NOT_FOUND' }, 404);
    }, estado);
    const ctrl = new CourierLinkPublicController(
      links as never,
      idempotency as never,
    );

    await expect(
      ctrl.code(corrida, 'd1', { code: '111111' }, 'courier.code.aaaa1111'),
    ).rejects.toMatchObject({ status: 404 });
    expect(estado.rollbacks).toBe(1);
    expect(estado.commits).toBe(0);
    expect(estado.tentativas).toBe(0);
  });

  it('codigo CERTO devolve a vista inteira, para a tela trocar o campo pelo botao', async () => {
    const { idempotency, estado } = kernelDeMentira();
    const links = controlador(async () => {}, estado);
    const ctrl = new CourierLinkPublicController(
      links as never,
      idempotency as never,
    );

    const vista = await ctrl.code(
      corrida,
      'd1',
      { code: '482915' },
      'courier.code.aaaa1111',
    );
    expect(vista).toMatchObject({ corrida: 'vista inteira' });
    // E o desfecho do comando, com o alvo que foi tocado (Entregas V3 3.1).
    expect(vista).toMatchObject({
      command: {
        outcome: 'applied',
        target: { deliveryId: 'd1', runId: null, attempt: null },
      },
    });
    expect(estado.commits).toBe(1);
  });

  it('o codigo digitado NAO entra no material do recibo', async () => {
    const vistos: Record<string, unknown>[] = [];
    const idempotency = {
      runTransactional(opts: {
        request: Record<string, unknown>;
        handler: Handler;
        serializeResult: (r: unknown) => unknown;
      }) {
        vistos.push(opts.request);
        return opts.handler();
      },
    };
    const links = {
      verifyDeliveryCode() {
        return Promise.resolve({ ok: true, restantes: 5, outcome: 'applied' });
      },
      readRun() {
        return Promise.resolve({});
      },
      assertLegacyStopCommandAllowed() {
        return Promise.resolve();
      },
    };
    const ctrl = new CourierLinkPublicController(
      links as never,
      idempotency as never,
    );

    await ctrl.code(corrida, 'd1', { code: '482915' }, 'courier.code.aaaa1111');

    // O fingerprint fecha sobre a ENTREGA e o ENTREGADOR, nunca sobre os seis
    // digitos: um sha256 de seis digitos sob tenant, filial e entrega
    // conhecidos se quebra offline em segundos.
    expect(JSON.stringify(vistos)).not.toContain('482915');
    expect(vistos[0]).toMatchObject({ deliveryId: 'd1', courierId: 'c1' });
  });
});
