import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ValidationPipe } from '@nestjs/common';
import {
  CollectDeliveryRunDto,
  CompleteDeliveryDto,
  ConfirmCourierReturnDto,
  CreateDeliveryDto,
  DeliveryAddressDto,
  DeliveryConfigDto,
  DeliveryQuoteDto,
  DispatchDeliveryDto,
} from './delivery.dto';

describe('Delivery DTOs', () => {
  it('aceita um pedido válido e transforma os itens aninhados', async () => {
    const dto = plainToInstance(CreateDeliveryDto, {
      customerName: 'Marina Alves',
      phone: '11999999999',
      address: 'Rua das Flores, 123',
      items: [{ productId: 'product-1', qty: 2 }],
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  /**
   * O pino do mapa devolve o float inteiro do motor (13+ casas). Uma versão
   * anterior deste DTO limitava a 7 casas decimais e recusava esse valor com
   * "lat must be a number conforming to the specified constraints" — derrubando
   * justamente a saída que existe para quando o geocoder erra a porta.
   */
  it('aceita a coordenada com a precisao que o mapa devolve', async () => {
    const dto = plainToInstance(CreateDeliveryDto, {
      customerName: 'Marina Alves',
      address: 'Rua Augusta 900',
      lat: -23.5559123456789,
      lng: -46.6612987654321,
      items: [{ productId: 'product-1', qty: 1 }],
    });

    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('recusa coordenada fora do planeta', async () => {
    const dto = plainToInstance(CreateDeliveryDto, {
      customerName: 'Marina Alves',
      address: 'Rua Augusta 900',
      lat: -120,
      lng: -46.66,
      items: [{ productId: 'product-1', qty: 1 }],
    });

    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('rejeita quantidades abusivas ou não inteiras', async () => {
    const dto = plainToInstance(CreateDeliveryDto, {
      customerName: 'Marina Alves',
      address: 'Rua das Flores, 123',
      items: [{ productId: 'product-1', qty: 1000.5 }],
    });

    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('limita a configuração de zonas a valores operacionais seguros', async () => {
    const dto = plainToInstance(DeliveryConfigDto, {
      maxKm: 10,
      zones: [{ maxKm: 3, feeCents: -1 }],
    });

    expect(await validate(dto)).not.toHaveLength(0);
  });

  it('aceita somente uma das três rotas calculadas no despacho', async () => {
    const valid = plainToInstance(DispatchDeliveryDto, { routeIndex: 2 });
    const invalid = plainToInstance(DispatchDeliveryDto, { routeIndex: 7 });
    await expect(validate(valid)).resolves.toHaveLength(0);
    expect(await validate(invalid)).not.toHaveLength(0);
  });

  it('valida a baixa financeira feita na chegada ao cliente', async () => {
    const valid = plainToInstance(CompleteDeliveryDto, {
      paymentMethod: 'CASH',
      tenderedCents: 10000,
      proofNote: 'Recebido por Ana',
    });
    const invalidMethod = plainToInstance(CompleteDeliveryDto, {
      paymentMethod: 'PENDING',
      tenderedCents: 10000,
    });
    await expect(validate(valid)).resolves.toHaveLength(0);
    expect(await validate(invalidMethod)).not.toHaveLength(0);
  });

  /**
   * O ENSAIO DE ROTA GANHOU UM CAMPO, E A TELA DO ENDERECO DA LOJA NAO.
   *
   * `DeliveryAddressDto` e o corpo de DUAS rotas: a cotacao e `POST
   * /delivery/location`, que grava o endereco da propria filial. O pipe global
   * roda com `whitelist` e `forbidNonWhitelisted`: o que a classe declara
   * passa, o que ela nao declara e RECUSADO com 400.
   *
   * Se `courierId` tivesse sido acrescentado na classe compartilhada — o
   * atalho obvio, de uma linha — `/delivery/location` passaria a aceitar em
   * silencio um campo que ele nao le e nunca vai ler. Este teste roda o pipe
   * com a MESMA configuracao do servidor de verdade e prova que a recusa
   * continua de pe do outro lado.
   */
  it('so o ensaio aceita o entregador; o endereco da loja continua recusando', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const corpo = {
      address: 'Rua das Flores, 123',
      lat: -23.5015,
      lng: -47.4526,
      courierId: 'courier-1',
    };

    await expect(
      pipe.transform(corpo, {
        type: 'body',
        metatype: DeliveryAddressDto,
      }),
    ).rejects.toThrow();

    const aceito = (await pipe.transform(corpo, {
      type: 'body',
      metatype: DeliveryQuoteDto,
    })) as DeliveryQuoteDto;
    expect(aceito.courierId).toBe('courier-1');
    // E o que a classe de cima ja fazia continua chegando inteiro.
    expect(aceito.lat).toBe(-23.5015);
  });

  it('impede quilometragem de retorno negativa', async () => {
    const valid = plainToInstance(ConfirmCourierReturnDto, {
      actualReturnMeters: 8400,
    });
    const invalid = plainToInstance(ConfirmCourierReturnDto, {
      actualReturnMeters: -1,
    });
    await expect(validate(valid)).resolves.toHaveLength(0);
    expect(await validate(invalid)).not.toHaveLength(0);
  });

  /**
   * O FUNDO DE TROCO do despacho (26/09/2026): opcional, inteiro, nunca
   * negativo. Ausente e nulo — "a loja nao registrou fundo" —, e nao zero.
   */
  it('o fundo de troco do despacho e opcional, inteiro e nao negativo', async () => {
    const semFundo = plainToInstance(DispatchDeliveryDto, {});
    const comFundo = plainToInstance(DispatchDeliveryDto, {
      routeIndex: 0,
      changeFundCents: 3000,
    });
    const negativo = plainToInstance(DispatchDeliveryDto, {
      changeFundCents: -1,
    });
    const quebrado = plainToInstance(DispatchDeliveryDto, {
      changeFundCents: 30.5,
    });
    await expect(validate(semFundo)).resolves.toHaveLength(0);
    expect(semFundo.changeFundCents).toBeUndefined();
    await expect(validate(comFundo)).resolves.toHaveLength(0);
    expect(await validate(negativo)).not.toHaveLength(0);
    expect(await validate(quebrado)).not.toHaveLength(0);
  });

  /**
   * RECOLHER A CORRIDA: `expectedCashCents` e `number | null` e o nulo e um
   * VALOR — a tela mostrou "desconhecido" e o operador esta trazendo a
   * resolucao. O pipe roda como no servidor (whitelist + transform) para
   * provar que o nulo chega nulo, e nao vira zero nem e recusado.
   */
  it('o recolhimento aceita especie esperada nula e exige a versao do resumo', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });
    const desconhecido = (await pipe.transform(
      {
        summaryVersion: 'a'.repeat(64),
        expectedCashCents: null,
        resolutions: [
          { deliveryId: 'd-1', paymentMethod: 'CASH', tenderedCents: 10000 },
          {
            deliveryId: 'd-2',
            payments: [{ method: 'PIX_EXTERNAL', amountCents: 4000 }],
          },
        ],
      },
      { type: 'body', metatype: CollectDeliveryRunDto },
    )) as CollectDeliveryRunDto;
    expect(desconhecido.expectedCashCents).toBeNull();
    expect(desconhecido.resolutions).toHaveLength(2);

    // Sem a versao do resumo nao ha como conferir o que o operador viu.
    await expect(
      pipe.transform(
        { expectedCashCents: 10000 },
        { type: 'body', metatype: CollectDeliveryRunDto },
      ),
    ).rejects.toThrow();
    // Especie negativa e forma fora da lista da porta sao recusadas.
    await expect(
      pipe.transform(
        { summaryVersion: 'a'.repeat(64), expectedCashCents: -1 },
        { type: 'body', metatype: CollectDeliveryRunDto },
      ),
    ).rejects.toThrow();
    await expect(
      pipe.transform(
        {
          summaryVersion: 'a'.repeat(64),
          expectedCashCents: 0,
          resolutions: [{ deliveryId: 'd-1', paymentMethod: 'COURTESY' }],
        },
        { type: 'body', metatype: CollectDeliveryRunDto },
      ),
    ).rejects.toThrow();
  });
});

/**
 * AS DUAS OBSERVACOES DA ENTREGA DO PAINEL (08/11/2026): a de cada item (a
 * mesma regra do balcao, teto 140) e a livre do pedido (teto 200). O pipe roda
 * com a MESMA configuracao do servidor: o que sai daqui e o que o servico
 * recebe.
 */
describe('CreateDeliveryDto: observacoes', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const body = (extra: Record<string, unknown>, notes?: unknown) => ({
    customerName: 'Marina Alves',
    address: 'Rua das Flores, 123',
    items: [
      {
        productId: 'product-1',
        qty: 1,
        ...(notes === undefined ? {} : { notes }),
      },
    ],
    ...extra,
  });
  const run = (value: unknown) =>
    pipe.transform(value, {
      type: 'body',
      metatype: CreateDeliveryDto,
    }) as Promise<CreateDeliveryDto>;

  it('aceita as duas observacoes e as entrega aparadas', async () => {
    const dto = await run(
      body({ note: '  deixar na portaria ' }, ' sem cebola  '),
    );
    expect(dto.note).toBe('deixar na portaria');
    expect(dto.items[0].notes).toBe('sem cebola');
  });

  it.each(['', '   ', null])(
    'observacao vazia (%p) vira ausente nos dois niveis',
    async (empty) => {
      const dto = await run(body({ note: empty }, empty));
      expect(dto.note).toBeUndefined();
      expect(dto.items[0].notes).toBeUndefined();
    },
  );

  it('segura o teto da observacao do item em 140', async () => {
    await expect(run(body({}, 'a'.repeat(140)))).resolves.toBeDefined();
    await expect(run(body({}, 'a'.repeat(141)))).rejects.toThrow();
  });

  it('segura o teto da observacao da entrega em 200', async () => {
    await expect(
      run(body({ note: `  ${'b'.repeat(200)}  ` })),
    ).resolves.toBeDefined();
    await expect(run(body({ note: 'b'.repeat(201) }))).rejects.toThrow();
  });

  it('recusa observacao que nao e texto em vez de descarta-la', async () => {
    await expect(run(body({ note: 7 }))).rejects.toThrow();
    await expect(run(body({}, ['sem cebola']))).rejects.toThrow();
  });
});
