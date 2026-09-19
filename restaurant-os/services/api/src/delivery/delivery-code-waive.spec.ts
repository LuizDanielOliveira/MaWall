import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { DeliveryStatus } from '@prisma/client';
import { WaiveDeliveryCodeDto } from './delivery.dto';
import { DeliveryService } from './delivery.service';

/**
 * A LOJA LIBERA A ENTREGA PRESA NA RUA — com dono, hora e motivo.
 *
 * O codigo da porta so tem duas saidas: o motoboy acerta, ou a loja libera.
 * Quando o cliente nao consegue chegar ao numero (celular sem bateria, sem
 * internet, pedido feito por outra pessoa) ou quando as cinco tentativas
 * acabam, esta e a unica porta — e ela precisa ser um ATO REGISTRADO, nao um
 * codigo que cede sozinho.
 *
 * O QUE ESTE SPEC PROTEGE DE VERDADE sao duas coisas que uma implementacao
 * "simples" (um `update` direto) perde sem fazer barulho:
 *
 *   1. O CAS UNICO. Dois tablets liberando no mesmo minuto tem de resolver em
 *      UMA escrita: a segunda vira 409 em vez de reescrever autor, hora e
 *      motivo por cima de quem decidiu primeiro. A trilha precisa dizer o nome
 *      de quem assumiu a entrega, nao o do ultimo que clicou.
 *   2. O SEGREDO DA PORTA. O valor do codigo nao pode aparecer na metadata da
 *      auditoria, nem no aviso de tempo real, nem na consulta — um codigo
 *      gravado na trilha sobrevive a entrega que ele deveria provar.
 */

type AnyRecord = Record<string, any>;

interface EscritaPrisma {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

/**
 * A leitura e a linha da trilha chegam TIPADAS ao teste, capturadas por
 * closure. Ler `mock.calls[0][0]` devolveria `any`, e cada acesso viraria
 * divida no orcamento de lint da API — divida que sai do teto de todo mundo
 * por causa de um spec.
 */
interface LeituraPrisma {
  select?: Record<string, unknown>;
}

interface LinhaDaTrilha {
  userId?: string;
  action: string;
  entity: string;
  entityId: string;
  metadata: Record<string, unknown>;
}

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY_ID = 'delivery-1';
const COURIER_ID = 'courier-1';
const MOTIVO = 'Cliente sem bateria no celular, confirmado por telefone';

/** O numero que NUNCA pode sair deste arquivo para lugar nenhum. */
const CODIGO_DA_PORTA = '482915';

interface CenarioOpcoes {
  /** Existe a entrega? `false` derruba a leitura de preflight. */
  existe?: boolean;
  /** Quantas linhas o CAS afetou. Zero = nada pendente para liberar. */
  liberadas?: number;
  status?: DeliveryStatus;
  codeReason?: string | null;
  attempts?: number;
}

function cenario(options: CenarioOpcoes = {}) {
  /*
   * A LINHA DO BANCO TEM O CODIGO — e e por isso que ela esta aqui inteira.
   *
   * O `findFirst` do servico escolhe o que ler; o mock devolve a linha toda de
   * proposito, para que "o codigo nao vazou" seja uma prova sobre o CODIGO do
   * servico e nao sobre a generosidade do fixture.
   */
  const delivery = {
    id: DELIVERY_ID,
    tenantId: TENANT,
    branchId: BRANCH,
    status: options.status ?? DeliveryStatus.DISPATCHED,
    courierId: COURIER_ID,
    deliveryCode: CODIGO_DA_PORTA,
    deliveryCodeReason: options.codeReason ?? 'VALOR_ALTO',
    deliveryCodeAttempts: options.attempts ?? 5,
    deliveryCodeVerifiedAt: null,
    deliveryCodeWaivedAt: null,
  };
  const escritas: EscritaPrisma[] = [];
  const leituras: LeituraPrisma[] = [];
  const findFirst = jest.fn((args: LeituraPrisma) => {
    leituras.push(args);
    return Promise.resolve(options.existe === false ? null : delivery);
  });
  const updateMany = jest.fn((args: EscritaPrisma) => {
    escritas.push(args);
    return Promise.resolve({ count: options.liberadas ?? 1 });
  });
  const prisma: AnyRecord = {
    deliveryOrder: { findFirst, updateMany },
  };
  const trilha: LinhaDaTrilha[] = [];
  const create = jest.fn((linha: LinhaDaTrilha) => {
    trilha.push(linha);
    return Promise.resolve(undefined);
  });
  const audit: AnyRecord = {
    create,
    createWithin: jest.fn().mockResolvedValue(undefined),
  };
  const avisos: unknown[][] = [];
  const emitToBranch = jest.fn((...args: unknown[]) => {
    avisos.push(args);
  });
  const service = new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    { emitToBranch } as never,
    {} as never,
  );
  return {
    service,
    create,
    trilha,
    emitToBranch,
    avisos,
    escritas,
    leituras,
    updateMany,
  };
}

describe('liberar a entrega sem o codigo da porta', () => {
  it('grava quando, quem e por que, e avisa a Central', async () => {
    const h = cenario();

    const resultado = await h.service.waiveDeliveryCode(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      { reason: MOTIVO },
      'gerente-1',
    );

    const escrita = h.escritas[0];
    /*
     * O CAS INTEIRO. `deliveryCodeWaivedAt: null` e o que faz a segunda
     * liberacao simultanea perder; os outros dois dizem que so ha o que
     * liberar onde ha codigo que ninguem conferiu.
     */
    expect(escrita.where).toEqual({
      id: DELIVERY_ID,
      tenantId: TENANT,
      branchId: BRANCH,
      deliveryCode: { not: null },
      deliveryCodeVerifiedAt: null,
      deliveryCodeWaivedAt: null,
    });
    expect(escrita.data).toMatchObject({
      deliveryCodeWaivedBy: 'gerente-1',
      deliveryCodeWaiveReason: MOTIVO,
      version: { increment: 1 },
    });
    expect(escrita.data.deliveryCodeWaivedAt).toBeInstanceOf(Date);
    // A liberacao nao confere nada: `deliveryCodeVerifiedAt` continua nulo, e
    // "liberada" e "conferida" seguem sendo fatos diferentes na trilha.
    expect(escrita.data).not.toHaveProperty('deliveryCodeVerifiedAt');

    expect(h.trilha).toHaveLength(1);
    expect(h.trilha[0]).toMatchObject({
      userId: 'gerente-1',
      action: 'delivery.code_waived',
      entity: 'DeliveryOrder',
      entityId: DELIVERY_ID,
    });
    expect(h.trilha[0].metadata).toMatchObject({
      reason: MOTIVO,
      previousStatus: 'DISPATCHED',
      codeReason: 'VALOR_ALTO',
      attemptsUsed: 5,
    });
    expect(h.emitToBranch).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      'delivery.updated',
      { deliveryOrderId: DELIVERY_ID, transition: 'code_waived' },
    );
    expect(resultado).toMatchObject({
      ok: true,
      deliveryId: DELIVERY_ID,
      reason: MOTIVO,
    });
    expect(Date.parse(resultado.waivedAt)).not.toBeNaN();
  });

  /*
   * A SEGUNDA LIBERACAO SIMULTANEA PERDE — e perder aqui e o comportamento
   * correto. Se ela gravasse, o autor e o motivo da trilha passariam a ser os
   * do ultimo clique, e a pessoa que de fato assumiu a entrega sumiria do
   * registro.
   */
  it('recusa com 409 quando a entrega ja foi liberada', async () => {
    const h = cenario({ liberadas: 0 });

    await expect(
      h.service.waiveDeliveryCode(
        TENANT,
        BRANCH,
        DELIVERY_ID,
        { reason: MOTIVO },
        'atendente-1',
      ),
    ).rejects.toMatchObject({
      response: { code: 'DELIVERY_CODE_NOT_PENDING' },
    });
    // Nada de trilha nem de aviso para um ato que nao aconteceu.
    expect(h.create).not.toHaveBeenCalled();
    expect(h.emitToBranch).not.toHaveBeenCalled();
  });

  /*
   * NAO HA O QUE LIBERAR numa entrega que nunca exigiu codigo, ou cujo codigo
   * o motoboy ja acertou. O CAS responde pelos tres casos com a mesma recusa:
   * do lado de quem clicou o resultado e o mesmo, e detalhar qual dos tres foi
   * contaria, para quem so tem o id, se aquela corrida tinha codigo.
   */
  it('recusa com 409 quando nao ha codigo pendente', async () => {
    const h = cenario({ liberadas: 0, codeReason: null });

    const erro = await h.service
      .waiveDeliveryCode(TENANT, BRANCH, DELIVERY_ID, { reason: MOTIVO })
      .catch((e: unknown) => e);

    expect(erro).toBeInstanceOf(ConflictException);
    expect((erro as ConflictException).getStatus()).toBe(409);
    expect((erro as ConflictException).getResponse()).toMatchObject({
      code: 'DELIVERY_CODE_NOT_PENDING',
    });
  });

  /*
   * O DTO SOZINHO NAO FECHA O BRANCO: `@MinLength(3)` conta caracteres, e
   * espaco e caractere. "   " passa pela validacao e chegaria ao banco como ""
   * depois do `trim` — uma liberacao sem explicacao com cara de explicada.
   */
  it('recusa motivo que e so espaco, que o DTO deixa passar', async () => {
    const h = cenario();

    await expect(
      h.service.waiveDeliveryCode(
        TENANT,
        BRANCH,
        DELIVERY_ID,
        { reason: '   ' },
        'gerente-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  /**
   * O VALOR DO CODIGO NAO ENTRA NA TRILHA, NEM NO AVISO, NEM NA CONSULTA.
   *
   * A prova e sobre o texto INTEIRO de tudo que o servico produziu: metadata,
   * payload do socket, `where`, `data` e ate o `select` da leitura. Uma
   * asercao campo a campo envelheceria no dia em que alguem acrescentasse um
   * campo novo; esta nao.
   */
  it('nunca escreve o valor do codigo na metadata da auditoria', async () => {
    const h = cenario();

    await h.service.waiveDeliveryCode(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      { reason: MOTIVO },
      'gerente-1',
    );

    expect(JSON.stringify(h.trilha)).not.toContain(CODIGO_DA_PORTA);
    expect(JSON.stringify(h.avisos)).not.toContain(CODIGO_DA_PORTA);
    expect(JSON.stringify(h.escritas)).not.toContain(CODIGO_DA_PORTA);
    // A leitura nem PEDE a coluna do codigo: o que a consulta nao traz nao
    // pode vazar para o log de ninguem.
    expect(h.leituras[0].select).not.toHaveProperty('deliveryCode');
  });
});

describe('WaiveDeliveryCodeDto', () => {
  const validar = (reason: unknown) =>
    validate(plainToInstance(WaiveDeliveryCodeDto, { reason }));

  it('aceita um motivo escrito', async () => {
    await expect(validar(MOTIVO)).resolves.toHaveLength(0);
  });

  it('recusa motivo vazio: motivo em branco nao e motivo', async () => {
    expect(await validar('')).not.toHaveLength(0);
    expect(await validar('ok')).not.toHaveLength(0);
    expect(await validar(undefined)).not.toHaveLength(0);
  });

  it('recusa o motivo que vira parede de texto', async () => {
    expect(await validar('x'.repeat(201))).not.toHaveLength(0);
  });
});
